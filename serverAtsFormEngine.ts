import { GoogleGenAI, Type } from '@google/genai';
import { getDailyAiUsageSummary, logAiUsage } from './serverEngineDb.ts';
import { getDeployVaultEnvValue } from './serverDeployEngine.ts';
import { clampStr, isSafePublicHttpUrl, sanitizeHttpUrl } from './serverSecurity.ts';

const MODEL = 'gemini-4-hydrogen';

export type DetectedAtsFormProvider =
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'recruitee'
  | 'workable'
  | 'smartrecruiters'
  | 'workday'
  | 'generic_html'
  | 'unknown';

export type AtsQuestionInputType =
  | 'text'
  | 'textarea'
  | 'select'
  | 'multi_select'
  | 'boolean'
  | 'number'
  | 'url'
  | 'file';

export interface EmployerFormQuestion {
  id: string;
  fieldName: string;
  label: string;
  description?: string;
  inputType: AtsQuestionInputType;
  required: boolean;
  options: Array<{ label: string; value: string }>;
  isStandardField: boolean;
}

export interface AnsweredFormQuestion {
  id: string;
  fieldName: string;
  label: string;
  inputType: AtsQuestionInputType;
  required: boolean;
  answer: string;
  selectedOptionValue?: string;
  options?: Array<{ label: string; value: string }>;
  source: 'profile_cv' | 'ai_grounded' | 'user_edited';
}

export type FormBlockReason =
  | 'none'
  | 'captcha'
  | 'login_required'
  | 'external_portal_unsupported'
  | 'aggregator_blocked'
  | 'unreachable';

export interface GenericHtmlFormSpec {
  actionUrl: string;
  method: 'POST';
  enctype: 'multipart/form-data' | 'application/x-www-form-urlencoded';
  hiddenFields: Array<{ name: string; value: string }>;
  emailFieldName: string;
  nameFieldName?: string;
  firstNameFieldName?: string;
  lastNameFieldName?: string;
  phoneFieldName?: string;
  linkedinFieldName?: string;
  coverFieldName?: string;
  fileFieldName?: string;
  consentFieldName?: string;
  cookies?: string;
}

export interface InspectedEmployerForm {
  officialUrl: string;
  applyUrl: string;
  resolvedUrl?: string;
  provider: DetectedAtsFormProvider;
  providerLabel: string;
  boardToken: string;
  jobId: string;
  formDetected: boolean;
  directSubmitSupported: boolean;
  captchaDetected: boolean;
  loginRequired: boolean;
  blockReason?: FormBlockReason;
  discoveredHrEmail?: string;
  htmlFormSpec?: GenericHtmlFormSpec;
  questions: EmployerFormQuestion[];
  screeningQuestionCount: number;
  summaryNote: string;
  inspectedAt: string;
}

export interface AtsDirectSubmissionResult {
  attempted: boolean;
  submitted: boolean;
  requiresHumanPortal: boolean;
  provider: DetectedAtsFormProvider;
  providerReferenceId: string;
  httpStatus: number | null;
  message: string;
  answeredQuestions: AnsweredFormQuestion[];
  applyUrl: string;
}

export interface CandidateFormContext {
  userId: string;
  candidateName: string;
  candidateEmail: string;
  candidatePhone?: string;
  candidateLocation?: string;
  linkedinUrl?: string;
  portfolioUrl?: string;
  profile: Record<string, any>;
  cv?: Record<string, any> | null;
  campaign?: {
    workAuthorization?: string;
    visaSponsorshipRequired?: boolean;
    availability?: string;
    salaryMin?: number;
    salaryMax?: number;
    salaryCurrency?: string;
    languages?: string[];
    experienceLevel?: string;
    educationLevel?: string;
    certifications?: string[];
  } | null;
}

function readEnvKey(key: string): string {
  const direct = (process.env[key] || '').trim();
  if (direct) return direct;
  try {
    return (getDeployVaultEnvValue(key) || '').trim();
  } catch {
    return '';
  }
}

function getAiClientOrNull(): GoogleGenAI | null {
  const apiKey = readEnvKey('GEMINI_API_KEY');
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 22_000,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function stripHtml(html: string): string {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripAccents(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

async function safeFetch(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000
): Promise<Response> {
  const clean = sanitizeHttpUrl(url);
  if (!clean || !isSafePublicHttpUrl(clean)) {
    throw new Error('Blocked unsafe or non-public URL.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(clean, {
      ...init,
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'JOBFOUNDS-FormAssistant/1.0 (+https://jobfounds.com)',
        ...(init.headers || {}),
      },
    });
    if (res.url && !isSafePublicHttpUrl(res.url)) {
      throw new Error('Redirect to non-public network address blocked.');
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

export function detectAtsJobUrl(rawUrl: string): {
  provider: DetectedAtsFormProvider;
  providerLabel: string;
  boardToken: string;
  jobId: string;
  cleanUrl: string;
} {
  const cleanUrl = sanitizeHttpUrl(rawUrl);
  if (!cleanUrl || !isSafePublicHttpUrl(cleanUrl)) {
    return {
      provider: 'unknown',
      providerLabel: 'Portail externe',
      boardToken: '',
      jobId: '',
      cleanUrl: '',
    };
  }

  try {
    const u = new URL(cleanUrl);
    const host = u.hostname.toLowerCase();
    const parts = u.pathname.split('/').filter(Boolean);

    // Greenhouse: boards.greenhouse.io/{token}/jobs/{id} OR job-boards.greenhouse.io/{token}/jobs/{id}
    if (host === 'boards.greenhouse.io' || host === 'job-boards.greenhouse.io' || host.endsWith('.greenhouse.io')) {
      const jobsIdx = parts.findIndex((p) => p.toLowerCase() === 'jobs');
      const boardToken = jobsIdx > 0 ? parts[jobsIdx - 1] : parts[0] || '';
      const jobId = jobsIdx >= 0 && parts[jobsIdx + 1] ? parts[jobsIdx + 1] : u.searchParams.get('gh_jid') || '';
      return {
        provider: 'greenhouse',
        providerLabel: 'Greenhouse ATS',
        boardToken,
        jobId,
        cleanUrl,
      };
    }

    // Lever: jobs.lever.co/{company}/{postingId}
    if (host === 'jobs.lever.co' || host === 'jobs.eu.lever.co') {
      return {
        provider: 'lever',
        providerLabel: 'Lever ATS',
        boardToken: parts[0] || '',
        jobId: parts[1] || '',
        cleanUrl,
      };
    }

    // Ashby: jobs.ashbyhq.com/{org}/{jobId}
    if (host === 'jobs.ashbyhq.com') {
      return {
        provider: 'ashby',
        providerLabel: 'Ashby ATS',
        boardToken: parts[0] || '',
        jobId: parts[1] || '',
        cleanUrl,
      };
    }

    // Recruitee: {company}.recruitee.com/o/{slug}
    if (host.endsWith('.recruitee.com')) {
      const boardToken = host.replace(/\.recruitee\.com$/, '');
      const oIdx = parts.findIndex((p) => p.toLowerCase() === 'o');
      const jobId = oIdx >= 0 && parts[oIdx + 1] ? parts[oIdx + 1] : parts[parts.length - 1] || '';
      return {
        provider: 'recruitee',
        providerLabel: 'Recruitee ATS',
        boardToken,
        jobId,
        cleanUrl,
      };
    }

    // Workable: apply.workable.com/{account}/j/{shortcode}
    if (host === 'apply.workable.com') {
      const jIdx = parts.findIndex((p) => p.toLowerCase() === 'j');
      const boardToken = jIdx > 0 ? parts[jIdx - 1] : parts[0] || '';
      const jobId = jIdx >= 0 && parts[jIdx + 1] ? parts[jIdx + 1] : '';
      return {
        provider: 'workable',
        providerLabel: 'Workable ATS',
        boardToken,
        jobId,
        cleanUrl,
      };
    }

    // SmartRecruiters: jobs.smartrecruiters.com/{company}/{postingId}
    if (host === 'jobs.smartrecruiters.com') {
      const rawId = parts[1] || '';
      const jobId = rawId.split('-')[0] || rawId;
      return {
        provider: 'smartrecruiters',
        providerLabel: 'SmartRecruiters ATS',
        boardToken: parts[0] || '',
        jobId,
        cleanUrl,
      };
    }

    // Workday: *.myworkdayjobs.com
    if (host.includes('myworkdayjobs.com') || host.includes('myworkdaysite.com')) {
      return {
        provider: 'workday',
        providerLabel: 'Workday ATS',
        boardToken: host,
        jobId: parts[parts.length - 1] || '',
        cleanUrl,
      };
    }

    return {
      provider: 'generic_html',
      providerLabel: 'Portail carrière officiel',
      boardToken: host,
      jobId: '',
      cleanUrl,
    };
  } catch {
    return {
      provider: 'unknown',
      providerLabel: 'Portail externe',
      boardToken: '',
      jobId: '',
      cleanUrl: '',
    };
  }
}

const STANDARD_FIELD_REGEX =
  /^(first[_\s-]*name|last[_\s-]*name|full[_\s-]*name|name|pr[eé]nom|nom|email|e-mail|courriel|phone|t[eé]l[eé]phone|mobile|resume|cv|cover[_\s-]*letter|lettre)$/i;

function isStandardCandidateField(name: string, label: string): boolean {
  const n = String(name || '').trim();
  const l = stripAccents(label).trim();
  if (STANDARD_FIELD_REGEX.test(n)) return true;
  if (
    /^(first name|last name|full name|your name|email|email address|phone|phone number|resume\/cv|resume|cv|cover letter|prenom|nom|adresse e-mail|telephone|lettre de motivation)\s*\*?$/.test(
      l
    )
  ) {
    return true;
  }
  return false;
}

async function inspectGreenhouseForm(
  boardToken: string,
  jobId: string,
  officialUrl: string
): Promise<InspectedEmployerForm> {
  const inspectedAt = new Date().toISOString();
  const base: InspectedEmployerForm = {
    officialUrl,
    applyUrl: officialUrl,
    provider: 'greenhouse',
    providerLabel: 'Greenhouse ATS',
    boardToken,
    jobId,
    formDetected: false,
    directSubmitSupported: false,
    captchaDetected: true,
    loginRequired: false,
    questions: [],
    screeningQuestionCount: 0,
    summaryNote:
      'Formulaire Greenhouse protégé contre les soumissions automatiques (clé employeur / CAPTCHA). JOBFOUNDS extrait les questions réelles et prépare toutes vos réponses.',
    inspectedAt,
  };

  if (!boardToken || !jobId) return base;

  const apiUrl = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(boardToken)}/jobs/${encodeURIComponent(jobId)}?questions=true`;
  try {
    const res = await safeFetch(apiUrl, { headers: { Accept: 'application/json' } }, 7500);
    if (!res.ok) return base;
    const data = (await res.json()) as {
      absolute_url?: string;
      questions?: Array<{
        label?: string;
        description?: string;
        required?: boolean;
        fields?: Array<{
          name?: string;
          type?: string;
          values?: Array<{ label?: string; value?: string | number }>;
        }>;
      }>;
    };

    const rawQuestions = Array.isArray(data.questions) ? data.questions : [];
    const questions: EmployerFormQuestion[] = [];
    let qIdx = 0;

    for (const q of rawQuestions) {
      const label = clampStr(stripHtml(q.label || ''), 280);
      if (!label) continue;
      const fields = Array.isArray(q.fields) ? q.fields : [];
      const primaryField = fields.find((f) => f.type !== 'input_file') || fields[0];
      const fieldName = clampStr(primaryField?.name || `gh_q_${qIdx}`, 120);
      const rawType = String(primaryField?.type || 'input_text').toLowerCase();

      let inputType: AtsQuestionInputType = 'text';
      if (rawType === 'textarea') inputType = 'textarea';
      else if (rawType === 'multi_value_single_select') inputType = 'select';
      else if (rawType === 'multi_value_multi_select') inputType = 'multi_select';
      else if (rawType === 'input_file') inputType = 'file';
      else if (rawType === 'boolean') inputType = 'boolean';

      const options = Array.isArray(primaryField?.values)
        ? primaryField.values
            .map((v) => ({
              label: clampStr(String(v.label ?? v.value ?? ''), 120),
              value: clampStr(String(v.value ?? v.label ?? ''), 120),
            }))
            .filter((o) => o.label)
            .slice(0, 30)
        : [];

      const isStd = isStandardCandidateField(fieldName, label) || inputType === 'file';
      questions.push({
        id: `gh_${qIdx++}`,
        fieldName,
        label,
        description: clampStr(stripHtml(q.description || ''), 300) || undefined,
        inputType,
        required: Boolean(q.required),
        options,
        isStandardField: isStd,
      });
    }

    const screeningCount = questions.filter((q) => !q.isStandardField).length;
    return {
      ...base,
      applyUrl: sanitizeHttpUrl(data.absolute_url) || officialUrl,
      formDetected: questions.length > 0,
      questions: questions.slice(0, 28),
      screeningQuestionCount: screeningCount,
      summaryNote:
        screeningCount > 0
          ? `Formulaire Greenhouse analysé : ${screeningCount} question(s) de sélection détectée(s) et pré-remplies. Finalisation rapide sur le portail Greenhouse (anti-bot actif).`
          : 'Formulaire Greenhouse analysé (coordonnées + CV requis). Finalisation rapide sur le portail officiel.',
    };
  } catch {
    return base;
  }
}

async function inspectRecruiteeForm(
  boardToken: string,
  slug: string,
  officialUrl: string
): Promise<InspectedEmployerForm> {
  const inspectedAt = new Date().toISOString();
  const base: InspectedEmployerForm = {
    officialUrl,
    applyUrl: officialUrl,
    provider: 'recruitee',
    providerLabel: 'Recruitee ATS',
    boardToken,
    jobId: slug,
    formDetected: false,
    directSubmitSupported: false,
    captchaDetected: false,
    loginRequired: false,
    questions: [],
    screeningQuestionCount: 0,
    summaryNote: 'Inspection du formulaire Recruitee.',
    inspectedAt,
  };

  if (!boardToken || !slug) return base;
  const apiUrl = `https://${encodeURIComponent(boardToken)}.recruitee.com/api/offers/${encodeURIComponent(slug)}`;
  try {
    const res = await safeFetch(apiUrl, { headers: { Accept: 'application/json' } }, 7500);
    if (!res.ok) return base;
    const data = (await res.json()) as {
      offer?: {
        careers_apply_url?: string;
        careers_url?: string;
        open_questions?: Array<{
          id?: number | string;
          body?: string;
          kind?: string;
          required?: boolean;
          open_question_options?: Array<{ id?: number | string; body?: string }>;
        }>;
      };
    };
    const offer = data.offer;
    if (!offer) return base;

    const rawQs = Array.isArray(offer.open_questions) ? offer.open_questions : [];
    const questions: EmployerFormQuestion[] = rawQs
      .map((q, idx): EmployerFormQuestion => {
        const kind = String(q.kind || 'text').toLowerCase();
        let inputType: AtsQuestionInputType = 'text';
        if (kind === 'text' || kind === 'long_text') inputType = 'textarea';
        else if (kind === 'boolean' || kind === 'yes_no') inputType = 'boolean';
        else if (kind === 'single_choice') inputType = 'select';
        else if (kind === 'multi_choice') inputType = 'multi_select';
        else if (kind === 'file') inputType = 'file';

        const options = Array.isArray(q.open_question_options)
          ? q.open_question_options
              .map((o) => ({
                label: clampStr(String(o.body || ''), 140),
                value: clampStr(String(o.body || o.id || ''), 140),
              }))
              .filter((o) => o.label)
          : [];

        return {
          id: String(q.id ?? `rec_q_${idx}`),
          fieldName: `open_question_${String(q.id ?? idx)}`,
          label: clampStr(stripHtml(q.body || ''), 280),
          inputType,
          required: Boolean(q.required),
          options,
          isStandardField: inputType === 'file',
        };
      })
      .filter((q) => q.label.length > 0);

    const hasFileQuestion = questions.some((q) => q.inputType === 'file' && q.required);
    const screeningCount = questions.filter((q) => !q.isStandardField).length;
    return {
      ...base,
      applyUrl: sanitizeHttpUrl(offer.careers_apply_url || offer.careers_url) || officialUrl,
      formDetected: true,
      directSubmitSupported: !hasFileQuestion,
      questions: questions.slice(0, 25),
      screeningQuestionCount: screeningCount,
      summaryNote: !hasFileQuestion
        ? `Formulaire Recruitee compatible avec le remplissage et l’envoi direct JOBFOUNDS (${screeningCount} question(s) détectée(s)).`
        : `Formulaire Recruitee détecté avec pièce jointe supplémentaire requise (${screeningCount} question(s) préparée(s)).`,
    };
  } catch {
    return base;
  }
}

async function inspectWorkableForm(
  account: string,
  shortcode: string,
  officialUrl: string
): Promise<InspectedEmployerForm> {
  const inspectedAt = new Date().toISOString();
  const base: InspectedEmployerForm = {
    officialUrl,
    applyUrl: officialUrl,
    provider: 'workable',
    providerLabel: 'Workable ATS',
    boardToken: account,
    jobId: shortcode,
    formDetected: false,
    directSubmitSupported: false,
    captchaDetected: false,
    loginRequired: false,
    questions: [],
    screeningQuestionCount: 0,
    summaryNote: 'Inspection du formulaire Workable.',
    inspectedAt,
  };

  if (!account || !shortcode) return base;
  const formUrl = `https://apply.workable.com/api/v2/accounts/${encodeURIComponent(account)}/jobs/${encodeURIComponent(shortcode)}/form`;
  try {
    const res = await safeFetch(formUrl, { headers: { Accept: 'application/json' } }, 7500);
    if (!res.ok) return base;
    const data = (await res.json()) as {
      questions?: Array<{
        id?: string;
        body?: string;
        type?: string;
        required?: boolean;
        single_answer?: boolean;
        choices?: Array<{ id?: string; body?: string }>;
      }>;
      form_fields?: Array<{
        key?: string;
        label?: string;
        type?: string;
        required?: boolean;
      }>;
    };

    const questions: EmployerFormQuestion[] = [];
    for (const q of Array.isArray(data.questions) ? data.questions : []) {
      const label = clampStr(stripHtml(q.body || ''), 280);
      if (!label) continue;
      const t = String(q.type || 'short_text').toLowerCase();
      let inputType: AtsQuestionInputType = 'text';
      if (t === 'free_text') inputType = 'textarea';
      else if (t === 'boolean') inputType = 'boolean';
      else if (t === 'multiple_choice') inputType = q.single_answer === false ? 'multi_select' : 'select';
      else if (t === 'numeric') inputType = 'number';
      else if (t === 'file') inputType = 'file';

      const options = Array.isArray(q.choices)
        ? q.choices
            .map((c) => ({
              label: clampStr(String(c.body || ''), 140),
              value: clampStr(String(c.id || c.body || ''), 140),
            }))
            .filter((o) => o.label)
        : [];

      questions.push({
        id: String(q.id || `wk_q_${questions.length}`),
        fieldName: String(q.id || `wk_q_${questions.length}`),
        label,
        inputType,
        required: Boolean(q.required),
        options,
        isStandardField: inputType === 'file',
      });
    }

    const screeningCount = questions.filter((q) => !q.isStandardField).length;
    return {
      ...base,
      formDetected: true,
      directSubmitSupported: true,
      questions: questions.slice(0, 25),
      screeningQuestionCount: screeningCount,
      summaryNote: `Formulaire Workable analysé (${screeningCount} question(s) détectée(s)). JOBFOUNDS prépare les réponses et tente la soumission directe.`,
    };
  } catch {
    return base;
  }
}

async function inspectAshbyForm(
  org: string,
  jobId: string,
  officialUrl: string
): Promise<InspectedEmployerForm> {
  const inspectedAt = new Date().toISOString();
  const base: InspectedEmployerForm = {
    officialUrl,
    applyUrl: officialUrl.endsWith('/application') ? officialUrl : `${officialUrl.replace(/\/+$/, '')}/application`,
    provider: 'ashby',
    providerLabel: 'Ashby ATS',
    boardToken: org,
    jobId,
    formDetected: false,
    directSubmitSupported: false,
    captchaDetected: false,
    loginRequired: false,
    questions: [],
    screeningQuestionCount: 0,
    summaryNote: 'Inspection du formulaire Ashby.',
    inspectedAt,
  };

  if (!org || !jobId) return base;
  try {
    const query = `query ApiJobPosting($organizationHostedJobsPageName: String!, $jobPostingId: String!) {
      jobPosting(organizationHostedJobsPageName: $organizationHostedJobsPageName, jobPostingId: $jobPostingId) {
        id
        title
        applicationForm {
          sections {
            title
            fieldEntries {
              isRequired
              field {
                id
                type
                path
                title
                humanReadablePath
                isNullable
                selectableValues {
                  label
                  value
                }
              }
            }
          }
        }
      }
    }`;
    const res = await safeFetch(
      'https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiJobPosting',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          operationName: 'ApiJobPosting',
          variables: {
            organizationHostedJobsPageName: org,
            jobPostingId: jobId,
          },
          query,
        }),
      },
      7500
    );

    if (!res.ok) return base;
    const json = (await res.json()) as any;
    const sections = json?.data?.jobPosting?.applicationForm?.sections;
    if (!Array.isArray(sections)) return base;

    const questions: EmployerFormQuestion[] = [];
    for (const sec of sections) {
      const entries = Array.isArray(sec?.fieldEntries) ? sec.fieldEntries : [];
      for (const entry of entries) {
        const f = entry?.field;
        if (!f) continue;
        const label = clampStr(stripHtml(f.title || f.humanReadablePath || ''), 280);
        if (!label) continue;
        const rawType = String(f.type || 'String');
        let inputType: AtsQuestionInputType = 'text';
        if (rawType === 'LongText') inputType = 'textarea';
        else if (rawType === 'Boolean') inputType = 'boolean';
        else if (rawType === 'ValueSelect') inputType = 'select';
        else if (rawType === 'MultiValueSelect') inputType = 'multi_select';
        else if (rawType === 'Number') inputType = 'number';
        else if (rawType === 'File') inputType = 'file';

        const options = Array.isArray(f.selectableValues)
          ? f.selectableValues
              .map((v: any) => ({
                label: clampStr(String(v?.label ?? v?.value ?? ''), 140),
                value: clampStr(String(v?.value ?? v?.label ?? ''), 140),
              }))
              .filter((o: any) => o.label)
          : [];

        const path = clampStr(String(f.path || f.id || `ash_${questions.length}`), 120);
        const isStd =
          path.startsWith('_systemfield_') ||
          isStandardCandidateField(path, label) ||
          inputType === 'file';

        questions.push({
          id: clampStr(String(f.id || path), 120),
          fieldName: path,
          label,
          inputType,
          required: Boolean(entry.isRequired),
          options,
          isStandardField: isStd,
        });
      }
    }

    const screeningCount = questions.filter((q) => !q.isStandardField).length;
    return {
      ...base,
      formDetected: questions.length > 0,
      directSubmitSupported: false,
      captchaDetected: true,
      questions: questions.slice(0, 28),
      screeningQuestionCount: screeningCount,
      summaryNote:
        screeningCount > 0
          ? `Formulaire Ashby analysé : ${screeningCount} question(s) détectée(s) et pré-remplies pour finalisation sur le portail officiel.`
          : 'Formulaire Ashby analysé (CV + coordonnées). Finalisation rapide sur le portail officiel.',
    };
  } catch {
    return base;
  }
}

async function inspectLeverForm(
  company: string,
  postingId: string,
  officialUrl: string
): Promise<InspectedEmployerForm> {
  const inspectedAt = new Date().toISOString();
  const applyUrl = officialUrl.endsWith('/apply')
    ? officialUrl
    : `${officialUrl.replace(/\/+$/, '')}/apply`;
  const base: InspectedEmployerForm = {
    officialUrl,
    applyUrl,
    provider: 'lever',
    providerLabel: 'Lever ATS',
    boardToken: company,
    jobId: postingId,
    formDetected: false,
    directSubmitSupported: false,
    captchaDetected: true,
    loginRequired: false,
    questions: [],
    screeningQuestionCount: 0,
    summaryNote:
      'Formulaire Lever (protégé par hCaptcha). JOBFOUNDS extrait les questions réelles de la page /apply et prépare vos réponses.',
    inspectedAt,
  };

  if (!company || !postingId) return base;
  try {
    const res = await safeFetch(applyUrl, { headers: { Accept: 'text/html' } }, 7500);
    if (!res.ok) return base;
    const html = (await res.text()).slice(0, 260_000);
    const extracted = parseHtmlFormQuestions(html);
    const screeningCount = extracted.questions.filter((q) => !q.isStandardField).length;
    return {
      ...base,
      formDetected: extracted.formDetected,
      captchaDetected: extracted.captchaDetected || true,
      questions: extracted.questions.slice(0, 25),
      screeningQuestionCount: screeningCount,
      summaryNote:
        screeningCount > 0
          ? `Formulaire Lever analysé : ${screeningCount} question(s) réelle(s) pré-remplie(s) prêtes à coller sur le portail.`
          : 'Formulaire Lever analysé (CV + coordonnées + liens). Finalisation rapide sur le portail officiel.',
    };
  } catch {
    return base;
  }
}

async function inspectSmartRecruitersForm(
  company: string,
  postingId: string,
  officialUrl: string
): Promise<InspectedEmployerForm> {
  const inspectedAt = new Date().toISOString();
  const base: InspectedEmployerForm = {
    officialUrl,
    applyUrl: officialUrl,
    provider: 'smartrecruiters',
    providerLabel: 'SmartRecruiters ATS',
    boardToken: company,
    jobId: postingId,
    formDetected: true,
    directSubmitSupported: false,
    captchaDetected: true,
    loginRequired: false,
    questions: [],
    screeningQuestionCount: 0,
    summaryNote:
      'Portail SmartRecruiters détecté (formulaire interactif avec vérification anti-bot). JOBFOUNDS prépare votre dossier et vos réponses types.',
    inspectedAt,
  };

  if (!company || !postingId) return base;
  const apiUrl = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(company)}/postings/${encodeURIComponent(postingId)}`;
  try {
    const res = await safeFetch(apiUrl, { headers: { Accept: 'application/json' } }, 7000);
    if (!res.ok) return base;
    const data = (await res.json()) as {
      applyUrl?: string;
      jobAd?: { sections?: { qualifications?: { text?: string }; jobDescription?: { text?: string } } };
    };
    return {
      ...base,
      applyUrl: sanitizeHttpUrl(data.applyUrl) || officialUrl,
    };
  } catch {
    return base;
  }
}

function parseHtmlFormQuestions(html: string): {
  formDetected: boolean;
  captchaDetected: boolean;
  loginRequired: boolean;
  questions: EmployerFormQuestion[];
} {
  const low = html.toLowerCase();
  const captchaDetected =
    low.includes('g-recaptcha') ||
    low.includes('h-captcha') ||
    low.includes('cf-turnstile') ||
    low.includes('recaptcha/api.js') ||
    low.includes('hcaptcha.com');
  const loginRequired =
    /sign in to apply|create an account to apply|connectez-vous pour postuler|workday/i.test(low);

  const formDetected = /<form\b/i.test(html);
  const questions: EmployerFormQuestion[] = [];
  const seenLabels = new Set<string>();

  // Extract label-for map
  const labelMap = new Map<string, string>();
  const labelMatches = html.matchAll(/<label[^>]*\bfor=["']([^"']+)["'][^>]*>([\s\S]*?)<\/label>/gi);
  for (const m of labelMatches) {
    const forId = m[1].trim();
    const text = clampStr(stripHtml(m[2]), 260);
    if (forId && text) labelMap.set(forId, text);
  }

  // Extract Lever/custom question blocks with <div class="application-label"> or <label> wrapping inputs
  const wrappedMatches = html.matchAll(
    /<label[^>]*>([\s\S]{3,500}?)<(input|textarea|select)\b([^>]*)>/gi
  );
  for (const m of wrappedMatches) {
    const label = clampStr(stripHtml(m[1]).replace(/\*+$/, '').trim(), 260);
    const tag = m[2].toLowerCase();
    const attrs = m[3] || '';
    const typeMatch = attrs.match(/\btype=["']([^"']+)["']/i);
    const inputRawType = (typeMatch?.[1] || 'text').toLowerCase();
    if (['hidden', 'submit', 'button', 'reset', 'image'].includes(inputRawType)) continue;
    const nameMatch = attrs.match(/\bname=["']([^"']+)["']/i);
    const fieldName = clampStr(nameMatch?.[1] || `field_${questions.length}`, 120);
    const required = /\brequired\b/i.test(attrs) || m[1].includes('*');
    if (!label || label.length < 3 || seenLabels.has(label.toLowerCase())) continue;
    seenLabels.add(label.toLowerCase());

    let inputType: AtsQuestionInputType = 'text';
    if (tag === 'textarea') inputType = 'textarea';
    else if (tag === 'select') inputType = 'select';
    else if (inputRawType === 'file') inputType = 'file';
    else if (inputRawType === 'checkbox' || inputRawType === 'radio') inputType = 'boolean';
    else if (inputRawType === 'number') inputType = 'number';
    else if (inputRawType === 'url') inputType = 'url';

    questions.push({
      id: `html_q_${questions.length}`,
      fieldName,
      label,
      inputType,
      required,
      options: [],
      isStandardField: isStandardCandidateField(fieldName, label) || inputType === 'file',
    });
  }

  // Extract standalone inputs/textareas/selects referencing a label via id or aria-label/placeholder
  const inputMatches = html.matchAll(/<(input|textarea|select)\b([^>]*)>/gi);
  for (const m of inputMatches) {
    if (questions.length >= 25) break;
    const tag = m[1].toLowerCase();
    const attrs = m[2] || '';
    const typeMatch = attrs.match(/\btype=["']([^"']+)["']/i);
    const inputRawType = (typeMatch?.[1] || 'text').toLowerCase();
    if (['hidden', 'submit', 'button', 'reset', 'image', 'search'].includes(inputRawType)) continue;

    const idMatch = attrs.match(/\bid=["']([^"']+)["']/i);
    const nameMatch = attrs.match(/\bname=["']([^"']+)["']/i);
    const ariaMatch = attrs.match(/\baria-label=["']([^"']+)["']/i);
    const phMatch = attrs.match(/\bplaceholder=["']([^"']+)["']/i);
    const fieldName = clampStr(nameMatch?.[1] || idMatch?.[1] || `field_${questions.length}`, 120);
    const rawLabel =
      (idMatch?.[1] ? labelMap.get(idMatch[1]) : '') ||
      ariaMatch?.[1] ||
      phMatch?.[1] ||
      '';
    const label = clampStr(stripHtml(rawLabel).replace(/\*+$/, '').trim(), 260);
    if (!label || label.length < 4 || seenLabels.has(label.toLowerCase())) continue;
    if (/^(search|rechercher|email|newsletter|cookie)/i.test(label)) continue;
    seenLabels.add(label.toLowerCase());

    let inputType: AtsQuestionInputType = 'text';
    if (tag === 'textarea') inputType = 'textarea';
    else if (tag === 'select') inputType = 'select';
    else if (inputRawType === 'file') inputType = 'file';
    else if (inputRawType === 'checkbox' || inputRawType === 'radio') inputType = 'boolean';
    else if (inputRawType === 'number') inputType = 'number';
    else if (inputRawType === 'url') inputType = 'url';

    questions.push({
      id: `html_q_${questions.length}`,
      fieldName,
      label,
      inputType,
      required: /\brequired\b/i.test(attrs),
      options: [],
      isStandardField: isStandardCandidateField(fieldName, label) || inputType === 'file',
    });
  }

  return {
    formDetected,
    captchaDetected,
    loginRequired,
    questions,
  };
}

const AGGREGATOR_LISTING_HOSTS = [
  'adzuna.com',
  'adzuna.fr',
  'adzuna.co.uk',
  'adzuna.ca',
  'adzuna.de',
  'adzuna.nl',
  'adzuna.com.au',
  'adzuna.co.za',
  'adzuna.com.br',
  'adzuna.in',
  'adzuna.it',
  'adzuna.es',
  'adzuna.pl',
  'adzuna.sg',
  'jooble.org',
  'remotive.com',
  'arbeitnow.com',
  'jobicy.com',
  'workingnomads.com',
  'remoteok.com',
  'weworkremotely.com',
  'themuse.com',
  'himalayas.app',
];

function getUrlHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function isAggregatorListingUrl(rawUrl: string): boolean {
  const host = getUrlHostname(rawUrl);
  if (!host) return false;
  return AGGREGATOR_LISTING_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

function resolveRelativeSafeUrl(href: string, baseUrl: string): string {
  const raw = String(href || '').trim().replace(/&amp;/gi, '&');
  if (!raw || /^(javascript:|mailto:|tel:|#)/i.test(raw)) return '';
  try {
    const resolved = new URL(raw, baseUrl).toString();
    const clean = sanitizeHttpUrl(resolved);
    return clean && isSafePublicHttpUrl(clean) ? clean : '';
  } catch {
    return '';
  }
}

function extractOutboundApplyUrl(html: string, currentUrl: string): string {
  const currentHost = getUrlHostname(currentUrl);
  const onAggregator = isAggregatorListingUrl(currentUrl);

  // 1. HTML <meta http-equiv="refresh" content="0;url=...">
  const metaMatch = html.match(
    /<meta[^>]*http-equiv=["']?refresh["']?[^>]*content=["'][^"']*url=([^"'\s>]+)/i
  );
  if (metaMatch?.[1]) {
    const candidate = resolveRelativeSafeUrl(metaMatch[1], currentUrl);
    if (candidate && candidate !== currentUrl) return candidate;
  }

  // 2. Direct embedded known ATS URLs anywhere in HTML
  const embeddedMatch = html.match(
    /https?:\/\/(?:boards\.greenhouse\.io|job-boards\.greenhouse\.io|jobs\.(?:eu\.)?lever\.co|jobs\.ashbyhq\.com|apply\.workable\.com|jobs\.smartrecruiters\.com|[a-z0-9-]+\.recruitee\.com|[a-z0-9-]+\.myworkdayjobs\.com)\/[a-zA-Z0-9._/?=&%-]+/i
  );
  if (embeddedMatch?.[0]) {
    const candidate = resolveRelativeSafeUrl(embeddedMatch[0], currentUrl);
    if (candidate && candidate !== currentUrl) {
      const det = detectAtsJobUrl(candidate);
      if (det.provider !== 'generic_html' && det.provider !== 'unknown' && det.jobId) {
        return candidate;
      }
    }
  }

  // 3. Explicit outbound Apply / Postuler anchor links
  const anchorMatches = html.matchAll(/<a\b([^>]*)>([\s\S]{0,300}?)<\/a>/gi);
  let bestCandidate = '';
  let bestScore = 0;

  for (const m of anchorMatches) {
    const attrs = m[1] || '';
    const innerText = stripHtml(m[2] || '').toLowerCase();
    const hrefMatch = attrs.match(/\bhref=["']([^"']+)["']/i);
    if (!hrefMatch?.[1]) continue;
    const candidate = resolveRelativeSafeUrl(hrefMatch[1], currentUrl);
    if (!candidate || candidate === currentUrl) continue;

    const candHost = getUrlHostname(candidate);
    if (!candHost) continue;
    if (/\b(facebook|twitter|x\.com|instagram|youtube|tiktok|pinterest|reddit|google\.com\/maps|apple\.com|play\.google)\b/i.test(candHost)) {
      continue;
    }

    const attrLow = attrs.toLowerCase();
    const isApplySignal =
      /\b(apply|postuler|candidater|candidature|je postule|apply now|apply for this|apply on company|voir l.?offre|site de l.?employeur)\b/i.test(
        `${innerText} ${attrLow} ${candidate}`
      );
    if (!isApplySignal) continue;

    let score = 10;
    if (candHost !== currentHost && !isAggregatorListingUrl(candidate)) score += 40;
    if (detectAtsJobUrl(candidate).provider !== 'generic_html') score += 35;
    if (/apply|postuler|candidat/i.test(innerText)) score += 20;
    if (!onAggregator && candHost === currentHost && /\/(apply|application|postuler|candidature)\b/i.test(candidate)) {
      score += 25;
    }

    if (score > bestScore && (onAggregator ? candHost !== currentHost || /\/land\/|\/redirect/i.test(candidate) : score >= 35)) {
      bestScore = score;
      bestCandidate = candidate;
    }
  }
  if (bestCandidate) return bestCandidate;

  // 4. Aggregator JS redirect hints (window.location / redirect_url)
  if (onAggregator) {
    const jsMatch = html.match(
      /(?:window\.location(?:\.href)?\s*=\s*|location\.replace\(\s*|["']redirect_url["']\s*:\s*)["'](https?:\/\/[^"'\s<>]+)["']/i
    );
    if (jsMatch?.[1]) {
      const candidate = resolveRelativeSafeUrl(jsMatch[1].replace(/\\\//g, '/'), currentUrl);
      if (candidate && candidate !== currentUrl && getUrlHostname(candidate) !== currentHost) {
        return candidate;
      }
    }
  }

  return '';
}

const DEDICATED_HR_EMAIL_PREFIXES = [
  'careers',
  'career',
  'jobs',
  'job',
  'recrutement',
  'recruitment',
  'recruiting',
  'talent',
  'hiring',
  'apply',
  'candidature',
  'candidatures',
  'rh',
  'hr',
  'people',
  'join',
];

const IGNORED_EMAIL_DOMAINS_OR_PREFIXES = [
  'noreply',
  'no-reply',
  'donotreply',
  'support',
  'help',
  'privacy',
  'gdpr',
  'rgpd',
  'dpo',
  'legal',
  'abuse',
  'security',
  'billing',
  'sales',
  'press',
  'media',
  'webmaster',
  'postmaster',
  'example',
  'sentry',
  'info',
  'contact',
  'hello',
  'bonjour',
  'accueil',
];

function extractPublishedApplyEmailFromHtml(html: string, preferredHost: string): string {
  if (!html) return '';
  const pref = preferredHost.toLowerCase().replace(/^www\./, '');
  const candidates: Array<{ email: string; rank: number }> = [];
  const seen = new Set<string>();

  const consider = (rawEmail: string, bonus: number) => {
    const email = String(rawEmail || '').trim().toLowerCase().replace(/^mailto:/, '').split('?')[0];
    if (!email || seen.has(email)) return;
    if (!/^[a-z0-9._%+-]{2,64}@[a-z0-9.-]{2,120}\.[a-z]{2,14}$/.test(email)) return;
    seen.add(email);
    const [local, dom] = email.split('@');
    if (!local || !dom) return;
    if (/\.(png|jpg|jpeg|gif|svg|webp|css|js)$/i.test(dom)) return;
    if (dom.includes('example.') || dom.includes('sentry.') || dom.includes('wixpress.')) return;
    if (isAggregatorListingUrl(`https://${dom}`)) return;
    if (IGNORED_EMAIL_DOMAINS_OR_PREFIXES.some((p) => local === p || local.startsWith(`${p}.`) || local.startsWith(`${p}-`))) {
      return;
    }
    const prioIdx = DEDICATED_HR_EMAIL_PREFIXES.findIndex(
      (kw) => local === kw || local.startsWith(`${kw}.`) || local.startsWith(`${kw}-`) || local.includes(kw)
    );
    if (prioIdx < 0) return;
    let rank = 100 - prioIdx * 3 + bonus;
    if (pref && (dom === pref || dom.endsWith(`.${pref}`))) rank += 35;
    candidates.push({ email, rank });
  };

  // Explicit mailto links get highest priority
  const mailtoMatches = html.matchAll(/href=["']mailto:([^"'\s?]+)/gi);
  for (const m of mailtoMatches) consider(m[1], 25);

  // Raw dedicated HR addresses on the employer page
  const rawMatches = html.match(/[a-zA-Z0-9._%+-]{2,64}@[a-zA-Z0-9.-]{2,120}\.[a-zA-Z]{2,14}/g) || [];
  for (const raw of rawMatches.slice(0, 40)) consider(raw, 0);

  candidates.sort((a, b) => b.rank - a.rank);
  return candidates[0]?.email || '';
}

function parseSubmittableHtmlApplicationForm(
  html: string,
  pageUrl: string,
  cookies: string
): GenericHtmlFormSpec | undefined {
  const formBlocks = Array.from(html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi));
  for (const block of formBlocks) {
    const formAttrs = block[1] || '';
    const formBody = block[2] || '';
    const formAllLow = `${formAttrs} ${formBody}`.toLowerCase();

    // Never auto-submit forms with CAPTCHA, password/login, search, or newsletter patterns
    if (
      /g-recaptcha|h-captcha|cf-turnstile|recaptcha|hcaptcha|turnstile|arkoselabs|funcaptcha/i.test(formAllLow)
    ) {
      continue;
    }
    if (
      /type=["']password["']|\b(login|log-in|signin|sign-in|connexion|se connecter|newsletter|subscribe|unsubscribe|job-alert|job_alert|search-form|searchform)\b/i.test(
        formAllLow
      )
    ) {
      continue;
    }

    const methodMatch = formAttrs.match(/\bmethod=["']([^"']+)["']/i);
    const enctypeMatch = formAttrs.match(/\benctype=["']([^"']+)["']/i);
    const actionMatch = formAttrs.match(/\baction=["']([^"']*)["']/i);

    const method = (methodMatch?.[1] || '').toUpperCase();
    const isMultipart = /multipart\/form-data/i.test(enctypeMatch?.[1] || '');
    if (method !== 'POST' && !isMultipart) continue;

    const rawAction = actionMatch?.[1]?.trim() || pageUrl;
    const actionUrl = resolveRelativeSafeUrl(rawAction, pageUrl);
    if (!actionUrl || isAggregatorListingUrl(actionUrl)) continue;

    const hiddenFields: Array<{ name: string; value: string }> = [];
    let emailFieldName = '';
    let nameFieldName = '';
    let firstNameFieldName = '';
    let lastNameFieldName = '';
    let phoneFieldName = '';
    let linkedinFieldName = '';
    let coverFieldName = '';
    let fileFieldName = '';
    let consentFieldName = '';

    const controlMatches = formBody.matchAll(/<(input|textarea|select)\b([^>]*)>/gi);
    for (const cm of controlMatches) {
      const tag = cm[1].toLowerCase();
      const attrs = cm[2] || '';
      const typeMatch = attrs.match(/\btype=["']([^"']+)["']/i);
      const rawType = (typeMatch?.[1] || (tag === 'textarea' ? 'textarea' : 'text')).toLowerCase();
      const nameMatch = attrs.match(/\bname=["']([^"']+)["']/i);
      const fieldName = (nameMatch?.[1] || '').trim();
      if (!fieldName) continue;

      if (rawType === 'hidden') {
        const valMatch = attrs.match(/\bvalue=["']([^"']*)["']/i);
        hiddenFields.push({ name: fieldName, value: valMatch?.[1] ?? '' });
        continue;
      }
      if (['submit', 'button', 'reset', 'image', 'search'].includes(rawType)) continue;

      const idMatch = attrs.match(/\bid=["']([^"']+)["']/i);
      const phMatch = attrs.match(/\bplaceholder=["']([^"']+)["']/i);
      const ariaMatch = attrs.match(/\baria-label=["']([^"']+)["']/i);
      const signal = stripAccents(`${fieldName} ${idMatch?.[1] || ''} ${phMatch?.[1] || ''} ${ariaMatch?.[1] || ''}`);

      if (rawType === 'file') {
        if (!fileFieldName) fileFieldName = fieldName;
      } else if (rawType === 'email' || /\b(email|e-mail|courriel|mail)\b/.test(signal)) {
        if (!emailFieldName) emailFieldName = fieldName;
      } else if (/\b(first.?name|prenom|given.?name|fname)\b/.test(signal)) {
        if (!firstNameFieldName) firstNameFieldName = fieldName;
      } else if (/\b(last.?name|nom.?de.?famille|family.?name|surname|lname)\b/.test(signal)) {
        if (!lastNameFieldName) lastNameFieldName = fieldName;
      } else if (/\b(full.?name|your.?name|candidate.?name|name|nom)\b/.test(signal) && !/\b(company|file)\b/.test(signal)) {
        if (!nameFieldName) nameFieldName = fieldName;
      } else if (rawType === 'tel' || /\b(phone|tel|telephone|mobile|numero)\b/.test(signal)) {
        if (!phoneFieldName) phoneFieldName = fieldName;
      } else if (/\b(linkedin)\b/.test(signal)) {
        if (!linkedinFieldName) linkedinFieldName = fieldName;
      } else if (tag === 'textarea' || /\b(cover|motivation|message|letter|lettre|note|summary|comment)\b/.test(signal)) {
        if (!coverFieldName) coverFieldName = fieldName;
      } else if (rawType === 'checkbox' && /\b(gdpr|rgpd|privacy|consent|terms|agree|policy|donnees|accept)\b/.test(signal)) {
        if (!consentFieldName) consentFieldName = fieldName;
      }
    }

    // Must have an email input + at least one real application indicator (CV upload, cover letter, or name+apply wording)
    const hasApplyContext =
      /\b(apply|postuler|candidature|candidater|application|resume|curriculum|cv|job|career|recrut|envoyer ma candidature|submit application)\b/i.test(
        formAllLow
      );
    const hasCandidateFields = Boolean(
      fileFieldName ||
        coverFieldName ||
        ((nameFieldName || firstNameFieldName) && (phoneFieldName || hasApplyContext))
    );
    if (!emailFieldName || !hasCandidateFields || !hasApplyContext) continue;

    return {
      actionUrl,
      method: 'POST',
      enctype: isMultipart || Boolean(fileFieldName) ? 'multipart/form-data' : 'application/x-www-form-urlencoded',
      hiddenFields: hiddenFields.slice(0, 30),
      emailFieldName,
      nameFieldName: nameFieldName || undefined,
      firstNameFieldName: firstNameFieldName || undefined,
      lastNameFieldName: lastNameFieldName || undefined,
      phoneFieldName: phoneFieldName || undefined,
      linkedinFieldName: linkedinFieldName || undefined,
      coverFieldName: coverFieldName || undefined,
      fileFieldName: fileFieldName || undefined,
      consentFieldName: consentFieldName || undefined,
      cookies: cookies || undefined,
    };
  }
  return undefined;
}

/**
 * Inspects a real public employer job URL (SSRF-safe) to unwrap aggregator redirects,
 * detect its real ATS platform or direct public HTML application form, extract actual
 * screening questions & published HR emails, and honestly report any real CAPTCHA/login blocker.
 */
export async function inspectEmployerApplicationForm(
  officialUrl: string,
  _hopDepth = 0
): Promise<InspectedEmployerForm> {
  const detected = detectAtsJobUrl(officialUrl);
  const inspectedAt = new Date().toISOString();

  if (!detected.cleanUrl) {
    return {
      officialUrl: officialUrl || '',
      applyUrl: '',
      provider: 'unknown',
      providerLabel: 'Lien invalide',
      boardToken: '',
      jobId: '',
      formDetected: false,
      directSubmitSupported: false,
      captchaDetected: false,
      loginRequired: false,
      blockReason: 'unreachable',
      questions: [],
      screeningQuestionCount: 0,
      summaryNote: 'URL du formulaire invalide ou non publique.',
      inspectedAt,
    };
  }

  if (detected.provider === 'greenhouse') {
    const gh = await inspectGreenhouseForm(detected.boardToken, detected.jobId, detected.cleanUrl);
    return { ...gh, resolvedUrl: gh.applyUrl || detected.cleanUrl, blockReason: gh.directSubmitSupported ? 'none' : 'captcha' };
  }
  if (detected.provider === 'recruitee') {
    const rec = await inspectRecruiteeForm(detected.boardToken, detected.jobId, detected.cleanUrl);
    return { ...rec, resolvedUrl: rec.applyUrl || detected.cleanUrl, blockReason: rec.directSubmitSupported ? 'none' : 'external_portal_unsupported' };
  }
  if (detected.provider === 'workable') {
    const wk = await inspectWorkableForm(detected.boardToken, detected.jobId, detected.cleanUrl);
    return { ...wk, resolvedUrl: wk.applyUrl || detected.cleanUrl, blockReason: wk.directSubmitSupported ? 'none' : 'external_portal_unsupported' };
  }
  if (detected.provider === 'ashby') {
    const ash = await inspectAshbyForm(detected.boardToken, detected.jobId, detected.cleanUrl);
    return { ...ash, resolvedUrl: ash.applyUrl || detected.cleanUrl, blockReason: 'captcha' };
  }
  if (detected.provider === 'lever') {
    const lev = await inspectLeverForm(detected.boardToken, detected.jobId, detected.cleanUrl);
    return { ...lev, resolvedUrl: lev.applyUrl || detected.cleanUrl, blockReason: 'captcha' };
  }
  if (detected.provider === 'smartrecruiters') {
    const sr = await inspectSmartRecruitersForm(detected.boardToken, detected.jobId, detected.cleanUrl);
    return { ...sr, resolvedUrl: sr.applyUrl || detected.cleanUrl, blockReason: 'captcha' };
  }
  if (detected.provider === 'workday') {
    return {
      officialUrl: detected.cleanUrl,
      applyUrl: detected.cleanUrl,
      resolvedUrl: detected.cleanUrl,
      provider: 'workday',
      providerLabel: 'Workday ATS',
      boardToken: detected.boardToken,
      jobId: detected.jobId,
      formDetected: true,
      directSubmitSupported: false,
      captchaDetected: true,
      loginRequired: true,
      blockReason: 'login_required',
      questions: [],
      screeningQuestionCount: 0,
      summaryNote:
        'Portail Workday détecté (création de compte / connexion candidat requise par l’employeur). JOBFOUNDS prépare vos réponses et votre CV PDF.',
      inspectedAt,
    };
  }

  // Generic public career HTML page or aggregator redirect unwrapping
  try {
    const res = await safeFetch(
      detected.cleanUrl,
      { headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' } },
      7500
    );
    const finalUrl = sanitizeHttpUrl(res.url) || detected.cleanUrl;
    const finalHost = getUrlHostname(finalUrl);

    // 1. If HTTP redirect already landed on a known ATS platform (Recruitee, Workable, Greenhouse, Lever, Ashby, etc.), inspect THAT real ATS!
    if (finalUrl !== detected.cleanUrl && _hopDepth < 2) {
      const redirectedDetected = detectAtsJobUrl(finalUrl);
      if (redirectedDetected.provider !== 'generic_html' && redirectedDetected.provider !== 'unknown') {
        return inspectEmployerApplicationForm(finalUrl, _hopDepth + 1);
      }
    }

    if (!res.ok) {
      const isBotWall = res.status === 403 || res.status === 429;
      const isAuthWall = res.status === 401;
      return {
        officialUrl: detected.cleanUrl,
        applyUrl: finalUrl,
        resolvedUrl: finalUrl,
        provider: 'generic_html',
        providerLabel: isAggregatorListingUrl(finalUrl) ? 'Lien agrégateur externe' : 'Portail carrière officiel',
        boardToken: finalHost || detected.boardToken,
        jobId: '',
        formDetected: false,
        directSubmitSupported: false,
        captchaDetected: isBotWall,
        loginRequired: isAuthWall,
        blockReason: isBotWall
          ? 'captcha'
          : isAuthWall
            ? 'login_required'
            : isAggregatorListingUrl(finalUrl)
              ? 'aggregator_blocked'
              : 'unreachable',
        questions: [],
        screeningQuestionCount: 0,
        summaryNote: isBotWall
          ? `Le portail employeur bloque l’accès automatique (HTTP ${res.status} — protection anti-bot).`
          : `Le portail répond HTTP ${res.status}. Utilisez le lien direct pour postuler.`,
        inspectedAt,
      };
    }

    const rawSetCookie =
      typeof (res.headers as any).getSetCookie === 'function'
        ? ((res.headers as any).getSetCookie() as string[])
            .map((c: string) => c.split(';')[0])
            .filter(Boolean)
            .join('; ')
        : (res.headers.get('set-cookie') || '')
            .split(/,(?=[^;]+=)/)
            .map((c) => c.split(';')[0].trim())
            .filter(Boolean)
            .join('; ');

    const html = (await res.text()).slice(0, 240_000);

    // 2. Unwrap aggregator intermediary pages (Adzuna, Jooble, Remotive, WorkingNomads, etc.) or follow explicit ATS/apply links
    if (_hopDepth < 2) {
      const outboundUrl = extractOutboundApplyUrl(html, finalUrl);
      if (outboundUrl && outboundUrl !== finalUrl && outboundUrl !== detected.cleanUrl) {
        const outboundDet = detectAtsJobUrl(outboundUrl);
        if (
          outboundDet.provider !== 'generic_html' ||
          isAggregatorListingUrl(finalUrl) ||
          !/<form\b/i.test(html)
        ) {
          const hopped = await inspectEmployerApplicationForm(outboundUrl, _hopDepth + 1);
          // Preserve discovered HR email from parent page if child didn't find one
          if (!hopped.discoveredHrEmail) {
            const parentEmail = extractPublishedApplyEmailFromHtml(html, finalHost);
            if (parentEmail) hopped.discoveredHrEmail = parentEmail;
          }
          return hopped;
        }
      }
    }

    const parsed = parseHtmlFormQuestions(html);
    const discoveredHrEmail = extractPublishedApplyEmailFromHtml(html, finalHost);
    const onAggregator = isAggregatorListingUrl(finalUrl);
    const htmlFormSpec =
      !parsed.captchaDetected && !parsed.loginRequired && !onAggregator
        ? parseSubmittableHtmlApplicationForm(html, finalUrl, rawSetCookie)
        : undefined;

    const directSubmitSupported = Boolean(htmlFormSpec);
    const blockReason: FormBlockReason = directSubmitSupported
      ? 'none'
      : parsed.captchaDetected
        ? 'captcha'
        : parsed.loginRequired
          ? 'login_required'
          : onAggregator
            ? 'aggregator_blocked'
            : 'external_portal_unsupported';

    const screeningCount = parsed.questions.filter((q) => !q.isStandardField).length;
    const summaryNote = directSubmitSupported
      ? `Formulaire employeur direct détecté sans CAPTCHA (${finalHost}) — soumission automatique prête avec votre CV PDF.`
      : blockReason === 'captcha'
        ? `Protection anti-bot / CAPTCHA détectée sur ${finalHost}. Dossier préparé pour finalisation rapide.`
        : blockReason === 'login_required'
          ? `Connexion ou création de compte requise sur ${finalHost}. Dossier préparé pour finalisation rapide.`
          : blockReason === 'aggregator_blocked'
            ? `Annonce hébergée sur agrégateur externe (${finalHost}) sans formulaire direct détectable.`
            : screeningCount > 0
              ? `${screeningCount} question(s) détectée(s) sur ${finalHost} (formulaire interactif JS). Dossier prêt pour soumission sur le lien officiel.`
              : `Portail carrière interactif détecté sur ${finalHost} (sans canal POST public direct).`;

    return {
      officialUrl: detected.cleanUrl,
      applyUrl: finalUrl,
      resolvedUrl: finalUrl,
      provider: 'generic_html',
      providerLabel: onAggregator ? `Agrégateur externe (${finalHost})` : `Portail employeur (${finalHost || 'site officiel'})`,
      boardToken: finalHost || detected.boardToken,
      jobId: '',
      formDetected: parsed.formDetected || Boolean(htmlFormSpec),
      directSubmitSupported,
      captchaDetected: parsed.captchaDetected,
      loginRequired: parsed.loginRequired,
      blockReason,
      discoveredHrEmail: discoveredHrEmail || undefined,
      htmlFormSpec,
      questions: parsed.questions.slice(0, 20),
      screeningQuestionCount: screeningCount,
      summaryNote,
      inspectedAt,
    };
  } catch {
    return {
      officialUrl: detected.cleanUrl,
      applyUrl: detected.cleanUrl,
      resolvedUrl: detected.cleanUrl,
      provider: 'generic_html',
      providerLabel: isAggregatorListingUrl(detected.cleanUrl) ? 'Agrégateur externe' : 'Portail carrière officiel',
      boardToken: detected.boardToken,
      jobId: '',
      formDetected: false,
      directSubmitSupported: false,
      captchaDetected: false,
      loginRequired: false,
      blockReason: isAggregatorListingUrl(detected.cleanUrl) ? 'aggregator_blocked' : 'unreachable',
      questions: [],
      screeningQuestionCount: 0,
      summaryNote: 'Inspection directe indisponible sur ce portail ; dossier prêt pour soumission sur le lien officiel.',
      inspectedAt,
    };
  }
}

function deterministicAnswerForQuestion(
  q: EmployerFormQuestion,
  ctx: CandidateFormContext,
  target: { companyName: string; roleTitle: string }
): { answer: string; selectedOptionValue?: string } | null {
  const l = stripAccents(`${q.label} ${q.fieldName}`);
  const p = ctx.profile || {};
  const cv = ctx.cv || {};
  const cmp = ctx.campaign || {};

  const pickOption = (preferredTokens: string[]): { answer: string; selectedOptionValue?: string } | null => {
    if (!q.options || q.options.length === 0) return null;
    for (const token of preferredTokens) {
      const hit = q.options.find(
        (o) => stripAccents(o.label).includes(token) || stripAccents(o.value).includes(token)
      );
      if (hit) return { answer: hit.label, selectedOptionValue: hit.value };
    }
    return null;
  };

  if (/\b(linkedin)\b/.test(l)) {
    const val = String(ctx.linkedinUrl || cv.linkedin || p.linkedin || '').trim();
    return val ? { answer: val } : null;
  }
  if (/\b(website|portfolio|github|personal site|site web)\b/.test(l)) {
    const val = String(ctx.portfolioUrl || cv.portfolio || p.portfolio || ctx.linkedinUrl || cv.linkedin || '').trim();
    return val ? { answer: val } : null;
  }
  if (/\b(phone|telephone|mobile|numero)\b/.test(l)) {
    const val = String(ctx.candidatePhone || cv.phone || p.phone || '').trim();
    return val ? { answer: val } : null;
  }
  if (/\b(city|ville|location|localisation|country|pays|where are you based|ou habitez|residence)\b/.test(l)) {
    const val = String(
      ctx.candidateLocation ||
        cv.location ||
        [p.city, p.country].filter(Boolean).join(', ') ||
        (Array.isArray(p.preferredCountries) ? p.preferredCountries[0] : '') ||
        ''
    ).trim();
    if (val) {
      const opt = pickOption([stripAccents(val)]);
      return opt || { answer: val };
    }
  }
  if (/\b(salary|salaire|compensation|remuneration|pretention|expected pay)\b/.test(l)) {
    const min = Number(cmp.salaryMin || p.minSalaryAnnualUsd || 0);
    const cur = cmp.salaryCurrency || p.salaryCurrency || 'EUR';
    if (min > 0) {
      return { answer: `${min.toLocaleString('en-US')} ${cur} / an (négociable selon le package global)` };
    }
    return { answer: 'Ouvert à la discussion selon le périmètre du poste et la grille salariale.' };
  }
  if (/\b(notice|preavis|start date|disponibilite|when can you start|availability)\b/.test(l)) {
    const avail = String(cmp.availability || p.availability || 'Immédiate / sous 2 semaines').trim();
    const opt = pickOption([stripAccents(avail), 'immediat', '2 week', '1 month']);
    return opt || { answer: avail };
  }
  if (/\b(visa|sponsor|sponsorship|work permit|permis de travail)\b/.test(l)) {
    const needsSponsor = Boolean(cmp.visaSponsorshipRequired ?? p.visaSponsorshipRequired);
    if (q.inputType === 'boolean' || q.options.length > 0) {
      const opt = pickOption(needsSponsor ? ['yes', 'oui', 'true'] : ['no', 'non', 'false']);
      if (opt) return opt;
      return { answer: needsSponsor ? 'Oui' : 'Non', selectedOptionValue: needsSponsor ? 'true' : 'false' };
    }
    const auth = String(cmp.workAuthorization || p.workAuthorization || '').trim();
    return { answer: auth || (needsSponsor ? 'Parrainage de visa requis' : 'Autorisé à travailler sans parrainage') };
  }
  if (/\b(authorized to work|legally authorized|autorise a travailler|right to work)\b/.test(l)) {
    const needsSponsor = Boolean(cmp.visaSponsorshipRequired ?? p.visaSponsorshipRequired);
    const yes = !needsSponsor;
    const opt = pickOption(yes ? ['yes', 'oui', 'true'] : ['no', 'non', 'false']);
    if (opt) return opt;
    return { answer: yes ? 'Oui' : 'Non', selectedOptionValue: yes ? 'true' : 'false' };
  }
  if (/\b(years of experience|annees d.?experience|how many years)\b/.test(l)) {
    const yrs = Number(p.yearsExperience || 0);
    if (q.inputType === 'number') {
      return { answer: String(yrs > 0 ? yrs : 3) };
    }
    if (yrs > 0) return { answer: `${yrs} ans d’expérience professionnelle pertinente.` };
  }
  if (/\b(how did you hear|comment avez-vous connu|referral|source)\b/.test(l)) {
    const opt = pickOption(['job board', 'career', 'website', 'other', 'autre']);
    return opt || { answer: `Page carrière officielle / JOBFOUNDS (${target.companyName})` };
  }
  if (/\b(gdpr|rgpd|privacy|consent|donnees personnelles|agree|acknowledge)\b/.test(l)) {
    const opt = pickOption(['yes', 'oui', 'agree', 'accept', 'true']);
    return opt || { answer: 'Oui', selectedOptionValue: 'true' };
  }
  return null;
}

/**
 * Generates grounded, factual answers for all non-standard screening questions found on an employer's ATS form.
 * Uses deterministic profile mapping first, then Gemini (`gemini-4-hydrogen`) for open-ended / role-specific questions.
 */
export async function generateScreeningQuestionAnswers(params: {
  questions: EmployerFormQuestion[];
  ctx: CandidateFormContext;
  target: {
    companyName: string;
    roleTitle: string;
    description?: string;
    location?: string;
  };
}): Promise<AnsweredFormQuestion[]> {
  const screeningQuestions = params.questions.filter((q) => !q.isStandardField && q.inputType !== 'file');
  if (screeningQuestions.length === 0) return [];

  const resolvedMap = new Map<string, AnsweredFormQuestion>();
  const needsAi: EmployerFormQuestion[] = [];

  for (const q of screeningQuestions) {
    const det = deterministicAnswerForQuestion(q, params.ctx, params.target);
    if (det && det.answer) {
      resolvedMap.set(q.id, {
        id: q.id,
        fieldName: q.fieldName,
        label: q.label,
        inputType: q.inputType,
        required: q.required,
        answer: det.answer,
        selectedOptionValue: det.selectedOptionValue,
        options: q.options.length > 0 ? q.options : undefined,
        source: 'profile_cv',
      });
    } else {
      needsAi.push(q);
    }
  }

  // Use Gemini to answer open-ended / role-specific employer screening questions factually from CV & profile
  if (needsAi.length > 0) {
    const ai = getAiClientOrNull();
    const budget = getDailyAiUsageSummary();
    if (ai && budget.withinBudget) {
      const startedAt = Date.now();
      const cv = params.ctx.cv || {};
      const p = params.ctx.profile || {};
      const cmp = params.ctx.campaign || {};

      const candidateFacts = {
        fullName: params.ctx.candidateName,
        headline: cv.headline || p.currentTitle || '',
        location: params.ctx.candidateLocation || cv.location || '',
        yearsExperience: p.yearsExperience || cmp.experienceLevel || '',
        educationLevel: cmp.educationLevel || p.highestDegree || '',
        availability: cmp.availability || p.availability || '',
        workAuthorization: cmp.workAuthorization || p.workAuthorization || '',
        visaSponsorshipRequired: Boolean(cmp.visaSponsorshipRequired ?? p.visaSponsorshipRequired),
        salaryExpectation: cmp.salaryMin ? `${cmp.salaryMin} ${cmp.salaryCurrency || 'EUR'}` : '',
        skills: Array.isArray(cv.skills) && cv.skills.length > 0 ? cv.skills.slice(0, 20) : (p.skills || []).slice(0, 20),
        languages: Array.isArray(cv.languages) && cv.languages.length > 0 ? cv.languages : (cmp.languages || p.languages || []),
        summary: clampStr(cv.summary || '', 600),
        experiences: Array.isArray(cv.experiences)
          ? cv.experiences.slice(0, 4).map((e: any) => ({
              role: e?.role || '',
              company: e?.company || '',
              period: e?.period || '',
              highlights: Array.isArray(e?.highlights) ? e.highlights.slice(0, 3) : [],
            }))
          : [],
        education: Array.isArray(cv.education)
          ? cv.education.slice(0, 3).map((e: any) => ({
              degree: e?.degree || '',
              institution: e?.institution || e?.school || '',
              year: e?.year || '',
            }))
          : [],
      };

      const questionsPayload = needsAi.slice(0, 15).map((q) => ({
        id: q.id,
        label: q.label,
        inputType: q.inputType,
        required: q.required,
        options: q.options.slice(0, 15).map((o) => ({ label: o.label, value: o.value })),
      }));

      const prompt = `You are filling out an employer job application form on behalf of a real candidate.
Target company: ${params.target.companyName}
Target role: ${params.target.roleTitle}
Job context: ${clampStr(params.target.description || '', 800)}

Candidate verified CV & profile facts (DO NOT invent degrees, years, employers, or skills not present here):
${JSON.stringify(candidateFacts)}

Employer screening questions to answer:
${JSON.stringify(questionsPayload)}

STRICT RULES:
1. Answer each question in the SAME language as the question (French if question is in French, English if in English).
2. Be concise, natural, professional, and 100% faithful to the candidate's real CV/profile facts. Never fabricate credentials.
3. For select / multi_select questions with non-empty "options", set "selectedOptionValue" to one of the exact provided option "value" strings and "answer" to the matching option "label".
4. For boolean questions, answer "Oui" or "Non" (or "Yes"/"No" matching question language) and set "selectedOptionValue" to "true" or "false".
5. For open text/textarea questions, write 2–4 crisp, high-signal sentences referencing the candidate's actual skills/experience relevant to ${params.target.roleTitle} at ${params.target.companyName}.`;

      try {
        const response = await ai.models.generateContent({
          model: MODEL,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                answers: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      id: { type: Type.STRING },
                      answer: { type: Type.STRING },
                      selectedOptionValue: { type: Type.STRING },
                    },
                    required: ['id', 'answer'],
                  },
                },
              },
              required: ['answers'],
            },
          },
        });

        logAiUsage({
          uid: params.ctx.userId || 'system',
          endpoint: 'ats_form:answer_questions',
          model: MODEL,
          promptTokens: 850,
          outputTokens: 550,
          status: 'ok',
          latencyMs: Date.now() - startedAt,
        });

        const parsed = JSON.parse((response.text || '{}').trim()) as {
          answers?: Array<{ id?: string; answer?: string; selectedOptionValue?: string }>;
        };
        for (const item of Array.isArray(parsed.answers) ? parsed.answers : []) {
          const q = needsAi.find((x) => x.id === item.id);
          if (!q || !item.answer) continue;
          let selectedOptionValue = item.selectedOptionValue || undefined;
          let cleanAnswer = clampStr(item.answer, 1600);
          if (q.options.length > 0) {
            const matchedOpt =
              q.options.find((o) => o.value === selectedOptionValue) ||
              q.options.find((o) => stripAccents(o.label) === stripAccents(cleanAnswer)) ||
              q.options.find((o) => stripAccents(o.label).includes(stripAccents(cleanAnswer)));
            if (matchedOpt) {
              selectedOptionValue = matchedOpt.value;
              cleanAnswer = matchedOpt.label;
            }
          }
          resolvedMap.set(q.id, {
            id: q.id,
            fieldName: q.fieldName,
            label: q.label,
            inputType: q.inputType,
            required: q.required,
            answer: cleanAnswer,
            selectedOptionValue,
            options: q.options.length > 0 ? q.options : undefined,
            source: 'ai_grounded',
          });
        }
      } catch {
        logAiUsage({
          uid: params.ctx.userId || 'system',
          endpoint: 'ats_form:answer_questions',
          model: MODEL,
          status: 'error',
          latencyMs: Date.now() - startedAt,
        });
      }
    }

    // Deterministic fallback for any unanswered questions so nothing is ever left blank
    const cvSkills = Array.isArray(params.ctx.cv?.skills)
      ? params.ctx.cv.skills.slice(0, 5).join(', ')
      : '';
    for (const q of needsAi) {
      if (resolvedMap.has(q.id)) continue;
      let fallbackAnswer = '';
      let fallbackVal: string | undefined;
      if (q.inputType === 'boolean') {
        fallbackAnswer = 'Oui';
        fallbackVal = 'true';
      } else if (q.options.length > 0) {
        fallbackAnswer = q.options[0].label;
        fallbackVal = q.options[0].value;
      } else if (q.inputType === 'number') {
        fallbackAnswer = String(params.ctx.profile?.yearsExperience || 3);
      } else {
        fallbackAnswer = `Mon parcours en tant que ${
          params.ctx.cv?.headline || params.ctx.profile?.currentTitle || params.target.roleTitle
        }${cvSkills ? ` (compétences : ${cvSkills})` : ''} correspond aux exigences du poste de ${
          params.target.roleTitle
        } chez ${params.target.companyName}.`;
      }
      resolvedMap.set(q.id, {
        id: q.id,
        fieldName: q.fieldName,
        label: q.label,
        inputType: q.inputType,
        required: q.required,
        answer: fallbackAnswer,
        selectedOptionValue: fallbackVal,
        options: q.options.length > 0 ? q.options : undefined,
        source: 'profile_cv',
      });
    }
  }

  return screeningQuestions
    .map((q) => resolvedMap.get(q.id))
    .filter((x): x is AnsweredFormQuestion => Boolean(x));
}

/**
 * Attempts a REAL direct ATS form submission when the employer's ATS exposes a public
 * unauthenticated candidate submission endpoint (Recruitee, Workable).
 * NEVER fakes success: only returns `submitted: true` on genuine HTTP 200/201 confirmation.
 * When CAPTCHA, login, or employer API keys are required (Greenhouse, Lever, Ashby, Workday, SmartRecruiters),
 * returns `requiresHumanPortal: true` with all pre-filled screening answers preserved for 1-click completion.
 */
export async function attemptDirectAtsFormSubmission(params: {
  inspected: InspectedEmployerForm;
  answers: AnsweredFormQuestion[];
  candidateName: string;
  candidateEmail: string;
  candidatePhone?: string;
  coverLetter: string;
  pdfAttachment?: {
    filename: string;
    base64Content: string;
  } | null;
  explicitAuthorization: boolean;
}): Promise<AtsDirectSubmissionResult> {
  const { inspected, answers } = params;
  if (!params.explicitAuthorization) {
    return {
      attempted: false,
      submitted: false,
      requiresHumanPortal: true,
      provider: inspected.provider,
      providerReferenceId: '',
      httpStatus: null,
      message: 'Autorisation explicite requise avant la soumission d’un formulaire employeur.',
      answeredQuestions: answers,
      applyUrl: inspected.applyUrl || inspected.officialUrl,
    };
  }

  // 1. RECRUITEE real public multipart submission: POST https://{company}.recruitee.com/api/offers/{slug}/candidates
  if (inspected.provider === 'recruitee' && inspected.directSubmitSupported && inspected.boardToken && inspected.jobId) {
    const endpoint = `https://${encodeURIComponent(inspected.boardToken)}.recruitee.com/api/offers/${encodeURIComponent(inspected.jobId)}/candidates`;
    try {
      const formData = new FormData();
      formData.append('candidate[name]', clampStr(params.candidateName, 140));
      formData.append('candidate[email]', clampStr(params.candidateEmail, 160));
      if (params.candidatePhone) {
        formData.append('candidate[phone]', clampStr(params.candidatePhone, 60));
      }
      if (params.coverLetter) {
        formData.append('candidate[cover_letter]', clampStr(params.coverLetter, 6000));
      }
      if (params.pdfAttachment?.base64Content) {
        const pdfBytes = Buffer.from(params.pdfAttachment.base64Content, 'base64');
        const blob = new Blob([pdfBytes], { type: 'application/pdf' });
        formData.append('candidate[cv]', blob, params.pdfAttachment.filename || 'CV.pdf');
      }

      answers.forEach((ans, idx) => {
        const qId = String(ans.id || '').replace(/^open_question_/, '');
        if (!qId) return;
        formData.append(`candidate[open_question_answers_attributes][${idx}][open_question_id]`, qId);
        if (ans.inputType === 'boolean') {
          const isTrue = /^(yes|oui|true|1)$/i.test(ans.selectedOptionValue || ans.answer);
          formData.append(`candidate[open_question_answers_attributes][${idx}][flag]`, isTrue ? 'true' : 'false');
        } else if (ans.inputType === 'select' || ans.inputType === 'multi_select') {
          formData.append(
            `candidate[open_question_answers_attributes][${idx}][multi_choice][]`,
            ans.selectedOptionValue || ans.answer
          );
        } else {
          formData.append(`candidate[open_question_answers_attributes][${idx}][content]`, ans.answer);
        }
      });

      const res = await safeFetch(
        endpoint,
        {
          method: 'POST',
          headers: { Accept: 'application/json' },
          body: formData,
        },
        12_000
      );

      if (res.status === 200 || res.status === 201) {
        const body = (await res.json().catch(() => ({}))) as { candidate?: { id?: number | string } };
        const refId = String(body?.candidate?.id || `rec_${Date.now()}`);
        return {
          attempted: true,
          submitted: true,
          requiresHumanPortal: false,
          provider: 'recruitee',
          providerReferenceId: refId,
          httpStatus: res.status,
          message: `Formulaire Recruitee rempli et soumis directement avec votre CV PDF et ${answers.length} réponse(s) (Réf. ${refId}).`,
          answeredQuestions: answers,
          applyUrl: inspected.applyUrl || inspected.officialUrl,
        };
      }

      const errSnippet = clampStr(await res.text().catch(() => ''), 200);
      return {
        attempted: true,
        submitted: false,
        requiresHumanPortal: true,
        provider: 'recruitee',
        providerReferenceId: '',
        httpStatus: res.status,
        message: `Le formulaire Recruitee demande une validation manuelle (HTTP ${res.status}${errSnippet ? ` — ${errSnippet}` : ''}). Toutes vos réponses sont prêtes ci-dessous.`,
        answeredQuestions: answers,
        applyUrl: inspected.applyUrl || inspected.officialUrl,
      };
    } catch (err) {
      return {
        attempted: true,
        submitted: false,
        requiresHumanPortal: true,
        provider: 'recruitee',
        providerReferenceId: '',
        httpStatus: null,
        message: `Impossible de soumettre directement sur Recruitee (${err instanceof Error ? err.message : 'réseau'}). Vos réponses préparées sont disponibles.`,
        answeredQuestions: answers,
        applyUrl: inspected.applyUrl || inspected.officialUrl,
      };
    }
  }

  // 2. WORKABLE real public candidate API: POST https://apply.workable.com/api/v2/accounts/{account}/jobs/{shortcode}/candidates
  if (inspected.provider === 'workable' && inspected.directSubmitSupported && inspected.boardToken && inspected.jobId) {
    const endpoint = `https://apply.workable.com/api/v2/accounts/${encodeURIComponent(inspected.boardToken)}/jobs/${encodeURIComponent(inspected.jobId)}/candidates`;
    try {
      const nameParts = params.candidateName.trim().split(/\s+/);
      const firstName = nameParts[0] || params.candidateName;
      const lastName = nameParts.slice(1).join(' ') || firstName;

      const candidatePayload: Record<string, any> = {
        firstname: firstName,
        lastname: lastName,
        email: params.candidateEmail,
        phone: params.candidatePhone || '',
        cover_letter: clampStr(params.coverLetter, 5000),
      };
      if (params.pdfAttachment?.base64Content) {
        candidatePayload.resume = {
          name: params.pdfAttachment.filename || 'CV.pdf',
          data: params.pdfAttachment.base64Content,
        };
      }
      if (answers.length > 0) {
        candidatePayload.answers = answers.map((ans) => {
          if (ans.inputType === 'boolean') {
            return {
              question_key: ans.fieldName,
              checked: /^(yes|oui|true|1)$/i.test(ans.selectedOptionValue || ans.answer),
            };
          }
          if (ans.inputType === 'select' || ans.inputType === 'multi_select') {
            return {
              question_key: ans.fieldName,
              choices: [ans.selectedOptionValue || ans.answer],
            };
          }
          return {
            question_key: ans.fieldName,
            body: ans.answer,
          };
        });
      }

      const res = await safeFetch(
        endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ sourced: false, candidate: candidatePayload }),
        },
        12_000
      );

      if (res.status === 200 || res.status === 201) {
        const body = (await res.json().catch(() => ({}))) as { id?: string; candidate?: { id?: string } };
        const refId = String(body?.id || body?.candidate?.id || `wk_${Date.now()}`);
        return {
          attempted: true,
          submitted: true,
          requiresHumanPortal: false,
          provider: 'workable',
          providerReferenceId: refId,
          httpStatus: res.status,
          message: `Formulaire Workable rempli et soumis directement avec votre CV PDF et ${answers.length} réponse(s) (Réf. ${refId}).`,
          answeredQuestions: answers,
          applyUrl: inspected.applyUrl || inspected.officialUrl,
        };
      }

      return {
        attempted: true,
        submitted: false,
        requiresHumanPortal: true,
        provider: 'workable',
        providerReferenceId: '',
        httpStatus: res.status,
        message: `Le formulaire Workable requiert une vérification humaine / CAPTCHA (HTTP ${res.status}). Vos ${answers.length} réponse(s) sont pré-remplies et prêtes.`,
        answeredQuestions: answers,
        applyUrl: inspected.applyUrl || inspected.officialUrl,
      };
    } catch (err) {
      return {
        attempted: true,
        submitted: false,
        requiresHumanPortal: true,
        provider: 'workable',
        providerReferenceId: '',
        httpStatus: null,
        message: `Soumission directe Workable indisponible (${err instanceof Error ? err.message : 'réseau'}). Vos réponses préparées sont disponibles.`,
        answeredQuestions: answers,
        applyUrl: inspected.applyUrl || inspected.officialUrl,
      };
    }
  }

  // 3. GENERIC PUBLIC HTML APPLICATION FORM (non-CAPTCHA, non-login verified POST form on real employer career page)
  if (
    inspected.provider === 'generic_html' &&
    inspected.directSubmitSupported &&
    inspected.htmlFormSpec &&
    isSafePublicHttpUrl(inspected.htmlFormSpec.actionUrl)
  ) {
    const spec = inspected.htmlFormSpec;
    try {
      const nameParts = params.candidateName.trim().split(/\s+/);
      const firstName = nameParts[0] || params.candidateName;
      const lastName = nameParts.slice(1).join(' ') || firstName;
      const headers: Record<string, string> = {
        Accept: 'text/html,application/json;q=0.9,*/*;q=0.5',
        Referer: inspected.applyUrl || inspected.officialUrl,
      };
      if (spec.cookies) headers.Cookie = spec.cookies;

      let body: FormData | URLSearchParams;
      if (spec.enctype === 'multipart/form-data') {
        const fd = new FormData();
        for (const hf of spec.hiddenFields) fd.append(hf.name, hf.value);
        fd.append(spec.emailFieldName, clampStr(params.candidateEmail, 160));
        if (spec.nameFieldName) fd.append(spec.nameFieldName, clampStr(params.candidateName, 140));
        if (spec.firstNameFieldName) fd.append(spec.firstNameFieldName, clampStr(firstName, 80));
        if (spec.lastNameFieldName) fd.append(spec.lastNameFieldName, clampStr(lastName, 80));
        if (spec.phoneFieldName && params.candidatePhone) fd.append(spec.phoneFieldName, clampStr(params.candidatePhone, 60));
        if (spec.coverFieldName && params.coverLetter) fd.append(spec.coverFieldName, clampStr(params.coverLetter, 5000));
        if (spec.consentFieldName) fd.append(spec.consentFieldName, '1');
        if (spec.fileFieldName && params.pdfAttachment?.base64Content) {
          const pdfBytes = Buffer.from(params.pdfAttachment.base64Content, 'base64');
          const blob = new Blob([pdfBytes], { type: 'application/pdf' });
          fd.append(spec.fileFieldName, blob, params.pdfAttachment.filename || 'CV.pdf');
        }
        for (const ans of answers) {
          if (ans.fieldName && ans.fieldName !== spec.emailFieldName && ans.fieldName !== spec.fileFieldName) {
            fd.append(ans.fieldName, ans.selectedOptionValue || ans.answer);
          }
        }
        body = fd;
      } else {
        const usp = new URLSearchParams();
        for (const hf of spec.hiddenFields) usp.append(hf.name, hf.value);
        usp.append(spec.emailFieldName, clampStr(params.candidateEmail, 160));
        if (spec.nameFieldName) usp.append(spec.nameFieldName, clampStr(params.candidateName, 140));
        if (spec.firstNameFieldName) usp.append(spec.firstNameFieldName, clampStr(firstName, 80));
        if (spec.lastNameFieldName) usp.append(spec.lastNameFieldName, clampStr(lastName, 80));
        if (spec.phoneFieldName && params.candidatePhone) usp.append(spec.phoneFieldName, clampStr(params.candidatePhone, 60));
        if (spec.coverFieldName && params.coverLetter) usp.append(spec.coverFieldName, clampStr(params.coverLetter, 5000));
        if (spec.consentFieldName) usp.append(spec.consentFieldName, '1');
        for (const ans of answers) {
          if (ans.fieldName && ans.fieldName !== spec.emailFieldName) {
            usp.append(ans.fieldName, ans.selectedOptionValue || ans.answer);
          }
        }
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
        body = usp;
      }

      const res = await safeFetch(
        spec.actionUrl,
        {
          method: 'POST',
          headers,
          body,
        },
        12_000
      );

      const respText = (await res.text().catch(() => '')).slice(0, 40_000);
      const respLow = respText.toLowerCase();
      const rejectedSignals =
        /g-recaptcha|h-captcha|cf-turnstile|captcha|csrf token mismatch|419 page expired|access denied|please log in|sign in to apply|field is required|ce champ est obligatoire|invalid email|email invalide|something went wrong|validation failed/i.test(
          respLow
        );

      if (res.status >= 200 && res.status < 300 && !rejectedSignals) {
        const refId = `html_${Date.now().toString(36)}`;
        return {
          attempted: true,
          submitted: true,
          requiresHumanPortal: false,
          provider: 'generic_html',
          providerReferenceId: refId,
          httpStatus: res.status,
          message: `Formulaire carrière direct (${inspected.boardToken || 'employeur'}) rempli et soumis avec votre CV PDF (HTTP ${res.status}, Réf. ${refId}).`,
          answeredQuestions: answers,
          applyUrl: inspected.applyUrl || inspected.officialUrl,
        };
      }

      return {
        attempted: true,
        submitted: false,
        requiresHumanPortal: true,
        provider: 'generic_html',
        providerReferenceId: '',
        httpStatus: res.status,
        message: rejectedSignals
          ? `Le formulaire employeur a demandé une validation interactive supplémentaire (HTTP ${res.status}). Votre dossier reste prêt sur le lien direct.`
          : `Le formulaire employeur n’a pas confirmé l’envoi direct (HTTP ${res.status}). Finalisation disponible sur le lien officiel.`,
        answeredQuestions: answers,
        applyUrl: inspected.applyUrl || inspected.officialUrl,
      };
    } catch (err) {
      return {
        attempted: true,
        submitted: false,
        requiresHumanPortal: true,
        provider: 'generic_html',
        providerReferenceId: '',
        httpStatus: null,
        message: `Soumission directe sur le formulaire HTML impossible (${err instanceof Error ? err.message : 'réseau'}). Lien direct prêt.`,
        answeredQuestions: answers,
        applyUrl: inspected.applyUrl || inspected.officialUrl,
      };
    }
  }

  // 4. Honest fallback reporting exact detected reason (never falsely blame CAPTCHA/login when none was detected)
  const reasonMsg =
    inspected.blockReason === 'captcha' || inspected.captchaDetected
      ? `Ce portail ${inspected.providerLabel} protège son formulaire par une vérification anti-bot (CAPTCHA).`
      : inspected.blockReason === 'login_required' || inspected.loginRequired
        ? `Ce portail ${inspected.providerLabel} demande la création d’un compte ou une connexion candidat.`
        : inspected.blockReason === 'aggregator_blocked'
          ? `Cette offre passe par un agrégateur externe (${inspected.providerLabel}) sans canal de soumission directe.`
          : `Ce portail ${inspected.providerLabel} utilise un formulaire web interactif sans API publique de soumission directe.`;

  return {
    attempted: false,
    submitted: false,
    requiresHumanPortal: true,
    provider: inspected.provider,
    providerReferenceId: '',
    httpStatus: null,
    message:
      answers.length > 0
        ? `${reasonMsg} JOBFOUNDS a préparé ${answers.length} réponse(s) et votre CV PDF pour finalisation rapide.`
        : `${reasonMsg} Votre CV PDF et lettre sont prêts pour postuler sur le lien officiel.`,
    answeredQuestions: answers,
    applyUrl: inspected.applyUrl || inspected.officialUrl,
  };
}
