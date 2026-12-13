import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import type { Request, Response } from 'express';
import {
  type ApplicationDeliveryStatus,
  type ApplicationSubmissionChannel,
  type ApplicationSubmissionRecord,
  type NeedClassification,
  type StoredFormQuestionAnswer,
  createApplicationSubmission,
  createNotification,
  hasUserAppliedToOffer,
  isSourceEnabled,
  recordEmailTrackingEvent,
  recordSourceCall,
} from './serverEngineDb.ts';
import {
  type AnsweredFormQuestion,
  type InspectedEmployerForm,
  attemptDirectAtsFormSubmission,
  inspectEmployerApplicationForm,
} from './serverAtsFormEngine.ts';
import { verifyCorporateDomainMx } from './serverWorkerEngine.ts';
import { getDeployVaultEnvValue } from './serverDeployEngine.ts';
import { clampStr, isSafePublicHttpUrl, sanitizeHttpUrl } from './serverSecurity.ts';

function readAppEnv(key: string): string {
  const direct = (process.env[key] || '').trim();
  if (direct) return direct;
  try {
    return (getDeployVaultEnvValue(key) || '').trim();
  } catch {
    return '';
  }
}

function isPlausibleFromEmail(value: string): boolean {
  if (!value) return false;
  const angleMatch = value.match(/<([^>]+)>/);
  const clean = (angleMatch ? angleMatch[1] : value).trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
}

export function getResendFromEmail(): string {
  const primary = readAppEnv('RESEND_FROM_EMAIL');
  if (isPlausibleFromEmail(primary)) return primary;
  const fallback = readAppEnv('NOTIFICATION_FROM_EMAIL');
  if (isPlausibleFromEmail(fallback)) return fallback;
  return '';
}

export interface ResendDomainDiagnostics {
  apiKeyConfigured: boolean;
  fromEmailConfigured: boolean;
  fromEmail: string;
  senderDomain: string;
  ready: boolean;
  dnsSpfDetected: boolean;
  dnsDmarcDetected: boolean;
  resendDomainStatus: 'verified' | 'pending' | 'not_found' | 'unconfigured' | 'check_failed';
  notes: string[];
}

export async function verifyResendDomainStatus(): Promise<ResendDomainDiagnostics> {
  const apiKey = readAppEnv('RESEND_API_KEY');
  const fromEmail = getResendFromEmail();
  const angleMatch = fromEmail.match(/<([^>]+)>/);
  const cleanAddr = (angleMatch ? angleMatch[1] : fromEmail).trim().toLowerCase();
  const senderDomain = cleanAddr.includes('@') ? cleanAddr.split('@')[1] : '';
  const notes: string[] = [];

  if (!apiKey) notes.push('Variable RESEND_API_KEY absente de l’environnement serveur.');
  if (!fromEmail) {
    notes.push('Variable RESEND_FROM_EMAIL (ou NOTIFICATION_FROM_EMAIL) absente.');
  }

  let dnsSpfDetected = false;
  let dnsDmarcDetected = false;
  if (senderDomain) {
    try {
      const txt = await dns.resolveTxt(senderDomain);
      dnsSpfDetected = txt.some((parts) => parts.join('').toLowerCase().includes('v=spf1'));
    } catch {
      dnsSpfDetected = false;
    }
    try {
      const dmarcTxt = await dns.resolveTxt(`_dmarc.${senderDomain}`);
      dnsDmarcDetected = dmarcTxt.some((parts) => parts.join('').toLowerCase().includes('v=dmarc1'));
    } catch {
      dnsDmarcDetected = false;
    }
    if (!dnsSpfDetected) notes.push(`Aucun enregistrement DNS SPF détecté sur ${senderDomain}.`);
    if (!dnsDmarcDetected) notes.push(`Aucun enregistrement DNS DMARC détecté sur _dmarc.${senderDomain}.`);
  }

  let resendDomainStatus: ResendDomainDiagnostics['resendDomainStatus'] = 'unconfigured';
  if (apiKey && senderDomain) {
    try {
      const res = await fetch('https://api.resend.com/domains', {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as { data?: Array<{ name?: string; status?: string }> };
        const matched = (body.data || []).find(
          (d) => String(d.name || '').toLowerCase() === senderDomain
        );
        if (!matched) {
          resendDomainStatus = 'not_found';
          notes.push(`Le domaine ${senderDomain} n’est pas encore ajouté dans votre compte Resend.`);
        } else if (String(matched.status || '').toLowerCase() === 'verified') {
          resendDomainStatus = 'verified';
        } else {
          resendDomainStatus = 'pending';
          notes.push(`Statut du domaine ${senderDomain} sur Resend : ${matched.status || 'en attente'}.`);
        }
      } else {
        resendDomainStatus = 'check_failed';
        notes.push(`Impossible de vérifier les domaines Resend (HTTP ${res.status}).`);
      }
    } catch (err) {
      resendDomainStatus = 'check_failed';
      notes.push(`Erreur réseau lors du contrôle Resend : ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return {
    apiKeyConfigured: Boolean(apiKey),
    fromEmailConfigured: Boolean(fromEmail),
    fromEmail,
    senderDomain,
    ready: Boolean(apiKey && fromEmail),
    dnsSpfDetected,
    dnsDmarcDetected,
    resendDomainStatus,
    notes,
  };
}

export interface LiveJobAvailabilityResult {
  url: string;
  finalUrl: string;
  available: boolean;
  status: 'available' | 'expired' | 'unreachable' | 'unverifiable';
  httpStatus: number | null;
  applicationDeadline: string;
  warnings: string[];
  checkedAt: string;
}

export interface ApplicationAttachmentPayload {
  filename: string;
  contentType: string;
  base64Content: string;
}

export interface SubmitRealApplicationInput {
  userId: string;
  recruiterId?: string;
  candidateName: string;
  candidateEmail: string;
  candidatePhone?: string;
  candidateLinkedin?: string;
  applicationId?: string;
  companyId?: string;
  companyName: string;
  roleTitle: string;
  opportunityType: 'published_job' | 'hidden_opportunity';
  classification?: NeedClassification | '';
  channel: ApplicationSubmissionChannel;
  recipientEmail?: string;
  recipientName?: string;
  officialUrl?: string;
  subject: string;
  coverLetter: string;
  cvVersionName?: string;
  attachments?: ApplicationAttachmentPayload[];
  formAnswers?: AnsweredFormQuestion[];
  inspectedForm?: InspectedEmployerForm | null;
  explicitAuthorization: boolean;
  submissionSource?: 'manual' | 'auto_apply';
}

export interface SubmitRealApplicationResult {
  submission: ApplicationSubmissionRecord;
  transmitted: boolean;
  deliveryStatus: ApplicationDeliveryStatus;
  message: string;
  nextStepUrl?: string;
  mxVerified?: boolean;
  requiresHumanPortal?: boolean;
  answeredQuestions?: StoredFormQuestionAnswer[];
  availabilityCheck?: LiveJobAvailabilityResult | null;
}

function toStoredFormAnswers(answers?: AnsweredFormQuestion[]): StoredFormQuestionAnswer[] {
  if (!Array.isArray(answers) || answers.length === 0) return [];
  return answers.map((a) => ({
    questionId: a.id || (a as any).questionId || '',
    label: a.label || '',
    answer: a.answer || '',
    required: Boolean(a.required),
    source: a.source || 'profile_cv',
  }));
}

export class DuplicateApplicationError extends Error {
  public readonly statusCode = 409;
  public readonly code = 'DUPLICATE_APPLICATION';
  public readonly existingId?: string;
  public readonly existingStatus?: string;

  constructor(message: string, existingId?: string, existingStatus?: string) {
    super(message);
    this.name = 'DuplicateApplicationError';
    this.existingId = existingId;
    this.existingStatus = existingStatus;
  }
}

export class QuotaExceededError extends Error {
  public readonly statusCode = 403;
  public readonly code = 'QUOTA_EXCEEDED';
  public readonly used: number;
  public readonly limit: number;
  public readonly planId: string;

  constructor(message: string, used: number, limit: number, planId: string) {
    super(message);
    this.name = 'QuotaExceededError';
    this.used = used;
    this.limit = limit;
    this.planId = planId;
  }
}

const CLOSED_JOB_PATTERNS: RegExp[] = [
  /no longer accepting applications/i,
  /this (job|position|role|posting) (has been|is) (closed|filled|expired|removed)/i,
  /position (has been )?filled/i,
  /job (not found|has expired|is no longer available)/i,
  /offre (expirée|pourvue|clôturée|n'est plus disponible)/i,
  /poste (pourvu|clôturé|n'est plus disponible)/i,
  /cette annonce n'est plus (en ligne|disponible)/i,
  /la oferta ha expirado/i,
  /stelle ist nicht mehr verfügbar/i,
];

const FRAUD_RED_FLAG_PATTERNS: Array<{ regex: RegExp; warning: string }> = [
  {
    regex: /(pay|send|wire|transfer).{0,35}(registration fee|application fee|training fee|deposit|crypto|bitcoin|western union|moneygram)/i,
    warning: 'Alerte sécurité : mention potentielle de frais demandés au candidat.',
  },
  {
    regex: /(frais d'inscription|frais de dossier|paiement requis|envoyer de l'argent).{0,40}(candidat|recrutement|poste)/i,
    warning: 'Alerte sécurité : mention potentielle de frais demandés au candidat.',
  },
  {
    regex: /(interview|apply|contact).{0,25}(only on telegram|via whatsapp only|telegram only)/i,
    warning: 'Alerte sécurité : canal de recrutement inhabituel (messagerie uniquement).',
  },
];

const ALLOWED_ATTACHMENT_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'text/plain',
  'text/html',
]);

const MAX_ATTACHMENTS = 3;
const MAX_SINGLE_ATTACHMENT_BYTES = 4 * 1024 * 1024; // 4 MB decoded per file
const MAX_TOTAL_ATTACHMENTS_BYTES = 9 * 1024 * 1024; // 9 MB total

function sanitizeFilename(raw: string, fallback = 'document.pdf'): string {
  const cleaned = String(raw || '')
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 120);
  return cleaned.length >= 3 ? cleaned : fallback;
}

function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function detectScamRedFlags(text: string): string[] {
  const content = String(text || '');
  if (!content) return [];
  const warnings: string[] = [];
  for (const rule of FRAUD_RED_FLAG_PATTERNS) {
    if (rule.regex.test(content)) {
      warnings.push(rule.warning);
    }
  }
  return warnings;
}

function extractValidThroughFromHtml(html: string): string {
  const matches = html.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );
  for (const m of matches) {
    try {
      const parsed = JSON.parse(m[1].trim());
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed['@graph'])
          ? parsed['@graph']
          : [parsed];
      for (const item of list) {
        if (
          item &&
          (item['@type'] === 'JobPosting' ||
            (Array.isArray(item['@type']) && item['@type'].includes('JobPosting')))
        ) {
          if (typeof item.validThrough === 'string' && item.validThrough.trim()) {
            return item.validThrough.trim().slice(0, 30);
          }
        }
      }
    } catch {
      // ignore invalid JSON-LD
    }
  }
  return '';
}

/**
 * Performs a real, SSRF-safe live HTTP availability check on a job posting URL.
 * Checks HTTP status, Schema.org validThrough deadline, closed-posting text markers, and fraud indicators.
 */
export async function checkLiveJobAvailability(rawUrl: string): Promise<LiveJobAvailabilityResult> {
  const checkedAt = new Date().toISOString();
  const cleanUrl = sanitizeHttpUrl(rawUrl);
  if (!cleanUrl || !isSafePublicHttpUrl(cleanUrl)) {
    return {
      url: rawUrl || '',
      finalUrl: '',
      available: false,
      status: 'unreachable',
      httpStatus: null,
      applicationDeadline: '',
      warnings: ['URL invalide ou non publique (bloquée par la politique de sécurité).'],
      checkedAt,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(cleanUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'JOBFOUNDS-AvailabilityVerifier/1.0 (+https://jobfounds.com)',
        Accept: 'text/html,application/json;q=0.9,*/*;q=0.5',
      },
    });

    const finalUrl = sanitizeHttpUrl(res.url) || cleanUrl;
    if (!isSafePublicHttpUrl(finalUrl)) {
      return {
        url: cleanUrl,
        finalUrl: '',
        available: false,
        status: 'unreachable',
        httpStatus: res.status,
        applicationDeadline: '',
        warnings: ['Redirection vers une adresse réseau non publique bloquée.'],
        checkedAt,
      };
    }

    if (res.status === 404 || res.status === 410) {
      return {
        url: cleanUrl,
        finalUrl,
        available: false,
        status: 'expired',
        httpStatus: res.status,
        applicationDeadline: '',
        warnings: [`La page officielle répond HTTP ${res.status} : l’offre semble retirée ou expirée.`],
        checkedAt,
      };
    }

    if (res.status === 401 || res.status === 403 || res.status === 429) {
      return {
        url: cleanUrl,
        finalUrl,
        available: true,
        status: 'unverifiable',
        httpStatus: res.status,
        applicationDeadline: '',
        warnings: [
          `Le portail employeur protège l’accès automatisé (HTTP ${res.status}). Ouvrez le lien officiel pour confirmer la disponibilité en direct.`,
        ],
        checkedAt,
      };
    }

    if (!res.ok) {
      return {
        url: cleanUrl,
        finalUrl,
        available: false,
        status: 'unreachable',
        httpStatus: res.status,
        applicationDeadline: '',
        warnings: [`Réponse serveur inattendue (HTTP ${res.status}).`],
        checkedAt,
      };
    }

    const html = (await res.text()).slice(0, 260_000);
    const plain = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ');

    const deadline = extractValidThroughFromHtml(html);
    const warnings = detectScamRedFlags(plain);

    // Check explicit deadline expiration
    if (deadline) {
      const parsedDeadline = Date.parse(deadline);
      if (!Number.isNaN(parsedDeadline) && parsedDeadline < Date.now() - 86_400_000) {
        warnings.push(`Date limite dépassée (${deadline.slice(0, 10)}).`);
        return {
          url: cleanUrl,
          finalUrl,
          available: false,
          status: 'expired',
          httpStatus: res.status,
          applicationDeadline: deadline.slice(0, 10),
          warnings,
          checkedAt,
        };
      }
    }

    // Check explicit closed-job indicators in page body
    const isClosed = CLOSED_JOB_PATTERNS.some((rx) => rx.test(plain));
    if (isClosed) {
      warnings.push('Le texte de la page indique que le poste est clôturé ou n’accepte plus de candidatures.');
      return {
        url: cleanUrl,
        finalUrl,
        available: false,
        status: 'expired',
        httpStatus: res.status,
        applicationDeadline: deadline ? deadline.slice(0, 10) : '',
        warnings,
        checkedAt,
      };
    }

    return {
      url: cleanUrl,
      finalUrl,
      available: true,
      status: 'available',
      httpStatus: res.status,
      applicationDeadline: deadline ? deadline.slice(0, 10) : '',
      warnings,
      checkedAt,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      url: cleanUrl,
      finalUrl: cleanUrl,
      available: false,
      status: 'unreachable',
      httpStatus: null,
      applicationDeadline: '',
      warnings: [
        isAbort
          ? 'Délai dépassé lors de la vérification du portail officiel.'
          : 'Impossible de joindre le portail employeur depuis le serveur.',
      ],
      checkedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

function validateAndSanitizeAttachments(rawAttachments?: ApplicationAttachmentPayload[]): {
  resendAttachments: Array<{ filename: string; content: string; content_type: string }>;
  metadata: Array<{ filename: string; contentType: string; sizeBytes: number }>;
} {
  if (!Array.isArray(rawAttachments) || rawAttachments.length === 0) {
    return { resendAttachments: [], metadata: [] };
  }
  if (rawAttachments.length > MAX_ATTACHMENTS) {
    throw new Error(`Maximum ${MAX_ATTACHMENTS} pièces jointes autorisées par candidature.`);
  }

  const resendAttachments: Array<{ filename: string; content: string; content_type: string }> = [];
  const metadata: Array<{ filename: string; contentType: string; sizeBytes: number }> = [];
  let totalBytes = 0;

  for (const att of rawAttachments) {
    const contentType = String(att.contentType || 'application/octet-stream').trim().toLowerCase();
    if (!ALLOWED_ATTACHMENT_MIMES.has(contentType)) {
      throw new Error(
        `Format de pièce jointe non autorisé (${contentType}). Formats acceptés : PDF, DOCX, DOC, TXT.`
      );
    }
    const cleanBase64 = String(att.base64Content || '')
      .replace(/^data:[^;]+;base64,/i, '')
      .replace(/\s+/g, '');
    if (!cleanBase64 || !/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
      throw new Error(`Contenu base64 invalide pour la pièce jointe "${att.filename || 'document'}".`);
    }
    const decoded = Buffer.from(cleanBase64, 'base64');
    if (decoded.length === 0) {
      throw new Error(`La pièce jointe "${att.filename || 'document'}" est vide.`);
    }
    if (decoded.length > MAX_SINGLE_ATTACHMENT_BYTES) {
      throw new Error(
        `La pièce jointe "${att.filename}" dépasse la limite de 4 Mo.`
      );
    }
    totalBytes += decoded.length;
    if (totalBytes > MAX_TOTAL_ATTACHMENTS_BYTES) {
      throw new Error('La taille totale des pièces jointes dépasse 9 Mo.');
    }

    const safeName = sanitizeFilename(att.filename);
    resendAttachments.push({
      filename: safeName,
      content: cleanBase64,
      content_type: contentType,
    });
    metadata.push({
      filename: safeName,
      contentType,
      sizeBytes: decoded.length,
    });
  }

  return { resendAttachments, metadata };
}

function getPublicTrackingOrigin(): string {
  const raw = (process.env.APP_URL || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return '';
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local')) return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

function buildApplicationEmailHtml(params: {
  candidateName: string;
  candidateEmail: string;
  companyName: string;
  roleTitle: string;
  opportunityType: 'published_job' | 'hidden_opportunity';
  coverLetter: string;
  attachmentsCount: number;
  trackingPixelUrl?: string;
}): string {
  const safeBody = escapeHtml(params.coverLetter).replace(/\n/g, '<br />');
  const headerBadge =
    params.opportunityType === 'hidden_opportunity'
      ? 'Targeted Spontaneous Application'
      : 'Professional Application';
  const pixelImg =
    params.trackingPixelUrl && params.trackingPixelUrl.startsWith('https://')
      ? `<img src="${escapeHtml(params.trackingPixelUrl)}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px;opacity:0;" />`
      : '';
  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#F8FAFC;font-family:Inter,Segoe UI,Arial,sans-serif;color:#0F172A;">
    <table width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:10px;overflow:hidden;">
      <tr>
        <td style="background:#06132F;padding:18px 24px;color:#FFFFFF;">
          <div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#93C5FD;">${headerBadge}</div>
          <div style="font-size:17px;font-weight:700;margin-top:4px;">${escapeHtml(params.roleTitle)} — ${escapeHtml(params.companyName)}</div>
        </td>
      </tr>
      <tr>
        <td style="padding:24px;font-size:14px;line-height:1.65;color:#1E293B;">
          ${safeBody}
        </td>
      </tr>
      <tr>
        <td style="padding:16px 24px;background:#F8FAFC;border-top:1px solid #E2E8F0;font-size:12px;color:#475569;">
          <div><strong>Candidate:</strong> ${escapeHtml(params.candidateName)} (${escapeHtml(params.candidateEmail)})</div>
          ${params.attachmentsCount > 0 ? `<div style="margin-top:4px;"><strong>Attachments:</strong> ${params.attachmentsCount} file(s) attached to this email.</div>` : ''}
          <div style="margin-top:8px;font-size:11px;color:#64748B;">Sent with the candidate's explicit authorization via JOBFOUNDS. To reply directly to the candidate, simply reply to this email (Reply-To set to ${escapeHtml(params.candidateEmail)}).</div>
        </td>
      </tr>
    </table>
    ${pixelImg}
  </body>
</html>`;
}

/**
 * Executes a real, honest application submission across 3 supported channels:
 * 1. `resend_email`: Real Resend API transmission with DNS MX domain check & base64 attachments.
 *    ONLY marks transmitted=true when Resend returns HTTP 2xx + messageId.
 * 2. `official_portal`: Verifies live URL availability, records an `awaiting_portal_confirmation` handoff
 *    (NEVER marks as "Application Sent" until the candidate explicitly confirms submission on the employer form).
 * 3. `jobfounds_direct`: Direct employer portal submission for jobs published on JOBFOUNDS.
 */
export async function submitRealApplication(
  input: SubmitRealApplicationInput
): Promise<SubmitRealApplicationResult> {
  if (!input.explicitAuthorization) {
    throw new Error(
      'Votre autorisation explicite est obligatoire avant toute transmission de candidature.'
    );
  }

  const authorizationTimestamp = new Date().toISOString();
  const { resendAttachments, metadata } = validateAndSanitizeAttachments(input.attachments);
  const companyName = clampStr(input.companyName, 160);
  const roleTitle = clampStr(input.roleTitle, 180);
  const subject =
    clampStr(input.subject, 240) || `Candidature — ${roleTitle} (${input.candidateName})`;
  const coverLetter = clampStr(input.coverLetter, 10_000);
  if (!companyName || !roleTitle) {
    throw new Error('Le nom de l’entreprise et l’intitulé du poste sont requis.');
  }

  // Strict server-side duplicate prevention: never apply twice to the same company/role or official URL
  const dupCheck = hasUserAppliedToOffer({
    userId: input.userId,
    companyName,
    roleTitle,
    officialUrl: input.officialUrl,
  });
  if (dupCheck.duplicate) {
    throw new DuplicateApplicationError(
      `Vous avez déjà enregistré ou transmis une candidature pour « ${roleTitle} » chez ${companyName}. Les doublons sont automatiquement bloqués.`,
      dupCheck.existingId,
      dupCheck.existingStatus
    );
  }

  // CHANNEL 1: Direct verified corporate email via Resend
  if (input.channel === 'resend_email') {
    const recipientEmail = String(input.recipientEmail || '').trim().toLowerCase();
    if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(recipientEmail)) {
      throw new Error('Une adresse e-mail professionnelle valide du recruteur est requise.');
    }

    const domain = recipientEmail.split('@')[1] || '';
    const mx = await verifyCorporateDomainMx(domain);
    if (!mx.verified) {
      const failedSub = createApplicationSubmission({
        userId: input.userId,
        applicationId: input.applicationId,
        companyId: input.companyId,
        companyName,
        roleTitle,
        opportunityType: input.opportunityType,
        classification: input.classification,
        channel: 'resend_email',
        recipientEmail,
        recipientName: input.recipientName,
        officialUrl: input.officialUrl,
        subject,
        coverLetterPreview: coverLetter.slice(0, 1000),
        cvVersionName: input.cvVersionName,
        attachments: metadata,
        explicitAuthorization: true,
        authorizationTimestamp,
        transmitted: false,
        deliveryStatus: 'failed',
        errorMessage: `Le domaine ${domain} ne possède aucun enregistrement DNS MX valide.`,
      });
      return {
        submission: failedSub,
        transmitted: false,
        deliveryStatus: 'failed',
        mxVerified: false,
        message: `Envoi annulé : le domaine e-mail « ${domain} » n’a pas pu être vérifié via DNS MX. Aucune candidature n’a été envoyée.`,
      };
    }

    const apiKey = readAppEnv('RESEND_API_KEY');
    const fromEmail = getResendFromEmail();
    if (!apiKey || !fromEmail) {
      const failedSub = createApplicationSubmission({
        userId: input.userId,
        applicationId: input.applicationId,
        companyId: input.companyId,
        companyName,
        roleTitle,
        opportunityType: input.opportunityType,
        classification: input.classification,
        channel: 'resend_email',
        recipientEmail,
        recipientName: input.recipientName,
        officialUrl: input.officialUrl,
        subject,
        coverLetterPreview: coverLetter.slice(0, 1000),
        cvVersionName: input.cvVersionName,
        attachments: metadata,
        explicitAuthorization: true,
        authorizationTimestamp,
        transmitted: false,
        deliveryStatus: 'failed',
        errorMessage: 'Relais e-mail transactionnel (Resend) non configuré sur le serveur.',
      });
      return {
        submission: failedSub,
        transmitted: false,
        deliveryStatus: 'failed',
        mxVerified: true,
        message:
          'Le relais e-mail serveur (Resend) n’est pas configuré. Aucune candidature n’a été envoyée ; utilisez le portail officiel de l’employeur.',
      };
    }

    if (!isSourceEnabled('resend_email')) {
      throw new Error('Le service d’envoi e-mail est momentanément suspendu par l’administrateur.');
    }

    try {
      const trackingToken = crypto.randomBytes(24).toString('hex');
      const trackingOrigin = getPublicTrackingOrigin();
      const trackingPixelUrl = trackingOrigin
        ? `${trackingOrigin}/api/track/email-open/${trackingToken}.gif`
        : '';

      const payload: Record<string, any> = {
        from: fromEmail,
        to: [recipientEmail],
        reply_to: input.candidateEmail || undefined,
        subject,
        text: `${coverLetter}\n\n---\n${input.candidateName}\n${input.candidateEmail}`,
        html: buildApplicationEmailHtml({
          candidateName: input.candidateName,
          candidateEmail: input.candidateEmail,
          companyName,
          roleTitle,
          opportunityType: input.opportunityType,
          coverLetter,
          attachmentsCount: resendAttachments.length,
          trackingPixelUrl,
        }),
        tags: [
          { name: 'source', value: 'jobfounds' },
          { name: 'channel', value: 'application' },
        ],
      };
      if (resendAttachments.length > 0) {
        payload.attachments = resendAttachments;
      }

      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errText = (await res.text()).slice(0, 260);
        recordSourceCall('resend_email', false, `HTTP ${res.status}: ${errText}`);
        const failedSub = createApplicationSubmission({
          userId: input.userId,
          candidateName: input.candidateName,
          candidateEmail: input.candidateEmail,
          applicationId: input.applicationId,
          companyId: input.companyId,
          companyName,
          roleTitle,
          opportunityType: input.opportunityType,
          classification: input.classification,
          channel: 'resend_email',
          recipientEmail,
          recipientName: input.recipientName,
          officialUrl: input.officialUrl,
          subject,
          coverLetterPreview: coverLetter.slice(0, 1000),
          cvVersionName: input.cvVersionName,
          attachments: metadata,
          explicitAuthorization: true,
          authorizationTimestamp,
          transmitted: false,
          deliveryStatus: 'failed',
          errorMessage: `Resend HTTP ${res.status}: ${errText}`,
        });
        return {
          submission: failedSub,
          transmitted: false,
          deliveryStatus: 'failed',
          mxVerified: true,
          message: `Échec de transmission e-mail (HTTP ${res.status}). Aucune candidature n’a été envoyée.`,
        };
      }

      const resBody = (await res.json().catch(() => ({}))) as { id?: string };
      const messageId = clampStr(resBody.id || '', 160);
      recordSourceCall('resend_email', true);

      const sentSub = createApplicationSubmission({
        userId: input.userId,
        candidateName: input.candidateName,
        candidateEmail: input.candidateEmail,
        applicationId: input.applicationId,
        companyId: input.companyId,
        companyName,
        roleTitle,
        opportunityType: input.opportunityType,
        classification: input.classification,
        channel: 'resend_email',
        recipientEmail,
        recipientName: input.recipientName,
        officialUrl: input.officialUrl,
        subject,
        coverLetterPreview: coverLetter.slice(0, 1000),
        coverLetterFull: coverLetter,
        cvVersionName: input.cvVersionName,
        attachments: metadata,
        formAnswers: toStoredFormAnswers(input.formAnswers),
        explicitAuthorization: true,
        authorizationTimestamp,
        transmitted: true,
        deliveryStatus: 'transmitted_email',
        providerMessageId: messageId,
        trackingToken,
        submissionSource: input.submissionSource,
      });

      createNotification({
        uid: input.userId,
        type: 'application_update',
        title: `Candidature transmise par e-mail : ${roleTitle}`,
        body: `Votre dossier pour ${roleTitle} chez ${companyName} a été réellement transmis à ${recipientEmail}${messageId ? ` (Réf. ${messageId})` : ''}.`,
        companyId: input.companyId || '',
        companyName,
        classification: 'confirmed_job',
        channelStatus: { inApp: true, emailSent: true, pushReady: false },
        dedupKey: `email_app_${sentSub.id}`,
      });

      return {
        submission: sentSub,
        transmitted: true,
        deliveryStatus: 'transmitted_email',
        mxVerified: true,
        message: `Candidature réellement transmise par e-mail à ${recipientEmail}${messageId ? ` (Réf. ${messageId})` : ''}.`,
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      recordSourceCall('resend_email', false, errMsg);
      const failedSub = createApplicationSubmission({
        userId: input.userId,
        candidateName: input.candidateName,
        candidateEmail: input.candidateEmail,
        applicationId: input.applicationId,
        companyId: input.companyId,
        companyName,
        roleTitle,
        opportunityType: input.opportunityType,
        classification: input.classification,
        channel: 'resend_email',
        recipientEmail,
        recipientName: input.recipientName,
        officialUrl: input.officialUrl,
        subject,
        coverLetterPreview: coverLetter.slice(0, 1000),
        cvVersionName: input.cvVersionName,
        attachments: metadata,
        explicitAuthorization: true,
        authorizationTimestamp,
        transmitted: false,
        deliveryStatus: 'failed',
        errorMessage: errMsg,
      });
      return {
        submission: failedSub,
        transmitted: false,
        deliveryStatus: 'failed',
        mxVerified: true,
        message: `Erreur réseau lors de l’envoi e-mail : ${errMsg}. Aucune candidature n’a été envoyée.`,
      };
    }
  }

  // CHANNEL 2: Direct JOBFOUNDS Employer Portal (for jobs published directly by employers on JOBFOUNDS)
  if (input.channel === 'jobfounds_direct') {
    const recruiterId = clampStr(input.recruiterId || '', 128);
    const directAttachmentsData = resendAttachments.map((a) => ({
      filename: a.filename,
      contentType: a.content_type,
      base64Content: a.content,
    }));
    const directSub = createApplicationSubmission({
      userId: input.userId,
      recruiterId,
      candidateName: input.candidateName,
      candidateEmail: input.candidateEmail,
      applicationId: input.applicationId,
      companyId: input.companyId,
      companyName,
      roleTitle,
      opportunityType: input.opportunityType,
      classification: input.classification,
      channel: 'jobfounds_direct',
      recipientName: input.recipientName || `Équipe Recrutement · ${companyName}`,
      officialUrl: input.officialUrl,
      subject,
      coverLetterPreview: coverLetter.slice(0, 1000),
      coverLetterFull: coverLetter,
      cvVersionName: input.cvVersionName,
      attachments: metadata,
      attachmentsData: directAttachmentsData,
      explicitAuthorization: true,
      authorizationTimestamp,
      transmitted: true,
      deliveryStatus: 'transmitted_jobfounds_portal',
      providerMessageId: `jf_portal_${Date.now()}`,
      submissionSource: input.submissionSource,
    });

    if (recruiterId) {
      createNotification({
        uid: recruiterId,
        type: 'application_update',
        title: `Nouvelle candidature directe : ${roleTitle}`,
        body: `${input.candidateName} (${input.candidateEmail || 'Candidat vérifié'}) a postulé pour ${roleTitle} chez ${companyName}${metadata.length > 0 ? ` avec ${metadata.length} pièce(s) jointe(s).` : '.'}`,
        companyId: input.companyId || '',
        companyName,
        classification: 'confirmed_job',
        channelStatus: { inApp: true, emailSent: false, pushReady: false },
        dedupKey: `direct_app_${directSub.id}`,
      });
    }

    return {
      submission: directSub,
      transmitted: true,
      deliveryStatus: 'transmitted_jobfounds_portal',
      message: `Candidature transmise directement dans l’espace employeur de ${companyName} sur JOBFOUNDS.`,
    };
  }

  // CHANNEL 2B: Direct Public ATS Form Submission (Recruitee / Workable public apply APIs)
  // CRITICAL HONESTY RULE: Only marks `transmitted_ats_form` on real HTTP 200/201 from the ATS.
  // For CAPTCHA/login-protected ATS (Greenhouse, Lever, Ashby, Workday, SmartRecruiters),
  // records `awaiting_portal_confirmation` with all pre-filled screening answers saved for 1-click completion.
  if (input.channel === 'ats_form') {
    const officialUrl = sanitizeHttpUrl(input.officialUrl);
    if (!officialUrl || !isSafePublicHttpUrl(officialUrl)) {
      throw new Error('Aucun lien officiel valide vers le formulaire ATS de l’employeur n’est disponible.');
    }

    const inspected = input.inspectedForm || (await inspectEmployerApplicationForm(officialUrl));
    const answers = Array.isArray(input.formAnswers) ? input.formAnswers : [];
    const primaryAttachment = resendAttachments[0];

    const atsResult = await attemptDirectAtsFormSubmission({
      inspected,
      answers,
      candidateName: input.candidateName,
      candidateEmail: input.candidateEmail,
      candidatePhone: input.candidatePhone,
      coverLetter,
      pdfAttachment: primaryAttachment
        ? {
            filename: primaryAttachment.filename,
            base64Content: primaryAttachment.content,
          }
        : null,
      explicitAuthorization: true,
    });

    const storedAnswers = toStoredFormAnswers(answers);

    if (atsResult.submitted) {
      const atsSub = createApplicationSubmission({
        userId: input.userId,
        candidateName: input.candidateName,
        candidateEmail: input.candidateEmail,
        applicationId: input.applicationId,
        companyId: input.companyId,
        companyName,
        roleTitle,
        opportunityType: input.opportunityType,
        classification: input.classification,
        channel: 'ats_form',
        recipientName: `${inspected.providerLabel} · ${companyName}`,
        officialUrl: atsResult.applyUrl || officialUrl,
        subject,
        coverLetterPreview: coverLetter.slice(0, 1000),
        coverLetterFull: coverLetter,
        cvVersionName: input.cvVersionName,
        attachments: metadata,
        formAnswers: storedAnswers,
        explicitAuthorization: true,
        authorizationTimestamp,
        transmitted: true,
        deliveryStatus: 'transmitted_ats_form',
        providerMessageId: atsResult.providerReferenceId || `ats_${inspected.provider}_${Date.now()}`,
        submissionSource: input.submissionSource,
      });

      createNotification({
        uid: input.userId,
        type: 'application_update',
        title: `Formulaire employeur soumis : ${roleTitle}`,
        body: `Votre CV et vos réponses (${storedAnswers.length} question(s)) ont été transmis directement via le formulaire ${inspected.providerLabel} de ${companyName}.`,
        companyId: input.companyId || '',
        companyName,
        classification: 'confirmed_job',
        channelStatus: { inApp: true, emailSent: false, pushReady: false },
        dedupKey: `ats_form_${atsSub.id}`,
      });

      return {
        submission: atsSub,
        transmitted: true,
        deliveryStatus: 'transmitted_ats_form',
        requiresHumanPortal: false,
        answeredQuestions: storedAnswers,
        nextStepUrl: atsResult.applyUrl || officialUrl,
        message: atsResult.message,
      };
    }

    const handoffSub = createApplicationSubmission({
      userId: input.userId,
      candidateName: input.candidateName,
      candidateEmail: input.candidateEmail,
      applicationId: input.applicationId,
      companyId: input.companyId,
      companyName,
      roleTitle,
      opportunityType: input.opportunityType,
      classification: input.classification,
      channel: 'official_portal',
      recipientName: `${inspected.providerLabel} · ${companyName}`,
      officialUrl: atsResult.applyUrl || officialUrl,
      subject,
      coverLetterPreview: coverLetter.slice(0, 1000),
      coverLetterFull: coverLetter,
      cvVersionName: input.cvVersionName,
      attachments: metadata,
      formAnswers: storedAnswers,
      explicitAuthorization: true,
      authorizationTimestamp,
      transmitted: false,
      deliveryStatus: 'awaiting_portal_confirmation',
      errorMessage: atsResult.requiresHumanPortal ? '' : atsResult.message,
      submissionSource: input.submissionSource,
    });

    return {
      submission: handoffSub,
      transmitted: false,
      deliveryStatus: 'awaiting_portal_confirmation',
      requiresHumanPortal: true,
      answeredQuestions: storedAnswers,
      nextStepUrl: atsResult.applyUrl || officialUrl,
      message: atsResult.message,
    };
  }

  // CHANNEL 3: Official Employer Portal / ATS Handoff
  // CRITICAL HONESTY RULE: Never mark transmitted=true here! Record `awaiting_portal_confirmation`
  // until the candidate actually submits on the employer's official form and confirms.
  const officialUrl = sanitizeHttpUrl(input.officialUrl);
  if (!officialUrl || !isSafePublicHttpUrl(officialUrl)) {
    throw new Error(
      'Aucun lien officiel valide vers le portail de candidature de l’employeur n’est disponible.'
    );
  }

  const availabilityCheck = await checkLiveJobAvailability(officialUrl);
  if (availabilityCheck.status === 'expired') {
    const failedSub = createApplicationSubmission({
      userId: input.userId,
      candidateName: input.candidateName,
      candidateEmail: input.candidateEmail,
      applicationId: input.applicationId,
      companyId: input.companyId,
      companyName,
      roleTitle,
      opportunityType: input.opportunityType,
      classification: input.classification,
      channel: 'official_portal',
      recipientName: input.recipientName,
      officialUrl,
      subject,
      coverLetterPreview: coverLetter.slice(0, 1000),
      cvVersionName: input.cvVersionName,
      attachments: metadata,
      explicitAuthorization: true,
      authorizationTimestamp,
      transmitted: false,
      deliveryStatus: 'failed',
      errorMessage: availabilityCheck.warnings.join(' ') || 'Offre expirée ou retirée.',
    });
    return {
      submission: failedSub,
      transmitted: false,
      deliveryStatus: 'failed',
      availabilityCheck,
      message:
        availabilityCheck.warnings[0] ||
        'Cette offre semble expirée ou retirée du portail officiel.',
    };
  }

  const handoffSub = createApplicationSubmission({
    userId: input.userId,
    candidateName: input.candidateName,
    candidateEmail: input.candidateEmail,
    applicationId: input.applicationId,
    companyId: input.companyId,
    companyName,
    roleTitle,
    opportunityType: input.opportunityType,
    classification: input.classification,
    channel: 'official_portal',
    recipientName: input.recipientName,
    officialUrl: availabilityCheck.finalUrl || officialUrl,
    subject,
    coverLetterPreview: coverLetter.slice(0, 1000),
    coverLetterFull: coverLetter,
    cvVersionName: input.cvVersionName,
    attachments: metadata,
    formAnswers: toStoredFormAnswers(input.formAnswers),
    explicitAuthorization: true,
    authorizationTimestamp,
    transmitted: false,
    deliveryStatus: 'awaiting_portal_confirmation',
    submissionSource: input.submissionSource,
  });

  return {
    submission: handoffSub,
    transmitted: false,
    deliveryStatus: 'awaiting_portal_confirmation',
    nextStepUrl: availabilityCheck.finalUrl || officialUrl,
    availabilityCheck,
    message:
      'Dossier prêt. Ouvrez le formulaire officiel de l’employeur pour soumettre votre candidature, puis confirmez l’envoi une fois terminé.',
  };
}

// =============================================================================
// REAL EMAIL OPEN & DELIVERY TRACKING (RESEND SVIX WEBHOOK + 1x1 PIXEL)
// =============================================================================

const TRANSPARENT_1X1_GIF = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64'
);

const RESEND_WEBHOOK_TOLERANCE_SECONDS = 300; // ±5 minutes replay protection

/**
 * Verifies Resend's official Svix webhook signature (`svix-id`, `svix-timestamp`, `svix-signature`).
 * Supports standard Svix secrets (`whsec_<base64>`) as well as raw shared secrets.
 */
export function verifyResendWebhookSignature(params: {
  rawBody: Buffer | string;
  svixId: string;
  svixTimestamp: string;
  svixSignature: string;
  secret: string;
  nowMs?: number;
}): { valid: boolean; reason?: string } {
  const { rawBody, svixId, svixTimestamp, svixSignature, secret } = params;
  const cleanSecret = (secret || '').trim();
  if (!cleanSecret) return { valid: false, reason: 'Webhook secret not configured' };
  if (!svixId || !svixTimestamp || !svixSignature) {
    return { valid: false, reason: 'Missing required Svix signature headers' };
  }

  const tsNum = Number(svixTimestamp);
  if (!Number.isFinite(tsNum) || tsNum <= 0) {
    return { valid: false, reason: 'Invalid Svix timestamp' };
  }
  const nowSeconds = Math.floor((params.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSeconds - tsNum) > RESEND_WEBHOOK_TOLERANCE_SECONDS) {
    return { valid: false, reason: 'Webhook timestamp outside tolerance window' };
  }

  const secretKeyBytes = cleanSecret.startsWith('whsec_')
    ? Buffer.from(cleanSecret.slice('whsec_'.length), 'base64')
    : Buffer.from(cleanSecret, 'utf8');
  if (secretKeyBytes.length === 0) {
    return { valid: false, reason: 'Malformed webhook secret' };
  }

  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  const signedPayload = `${svixId}.${svixTimestamp}.${bodyStr}`;
  const expectedB64 = crypto
    .createHmac('sha256', secretKeyBytes)
    .update(signedPayload, 'utf8')
    .digest('base64');
  const expectedBuf = Buffer.from(expectedB64, 'utf8');

  // Svix header can contain multiple space-separated entries like "v1,<b64> v1,<b64>"
  const candidates = svixSignature
    .trim()
    .split(/\s+/)
    .map((entry) => entry.trim())
    .filter(Boolean);

  for (const entry of candidates) {
    const commaIdx = entry.indexOf(',');
    if (commaIdx <= 0) continue;
    const version = entry.slice(0, commaIdx).trim();
    const sig = entry.slice(commaIdx + 1).trim();
    if (version !== 'v1' || !sig) continue;
    const sigBuf = Buffer.from(sig, 'utf8');
    if (sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return { valid: true };
    }
  }

  return { valid: false, reason: 'Signature mismatch' };
}

/**
 * Express handler for `POST /api/webhooks/resend` (mounted with `express.raw({ type: 'application/json' })`).
 * Fails closed (503) if `RESEND_WEBHOOK_SECRET` is unset and rejects invalid signatures with 401.
 */
export function createResendWebhookHandler() {
  return (req: Request, res: Response) => {
    const secret = (process.env.RESEND_WEBHOOK_SECRET || '').trim();
    if (!secret) {
      return res.status(503).json({
        error: 'RESEND_WEBHOOK_SECRET is not configured on the server.',
      });
    }

    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : typeof req.body === 'string'
        ? Buffer.from(req.body, 'utf8')
        : null;

    if (!rawBody || rawBody.length === 0) {
      return res.status(400).json({ error: 'Empty webhook payload.' });
    }

    const svixId = String(req.headers['svix-id'] || '').trim();
    const svixTimestamp = String(req.headers['svix-timestamp'] || '').trim();
    const svixSignature = String(req.headers['svix-signature'] || '').trim();

    const verified = verifyResendWebhookSignature({
      rawBody,
      svixId,
      svixTimestamp,
      svixSignature,
      secret,
    });
    if (!verified.valid) {
      return res.status(401).json({ error: verified.reason || 'Invalid webhook signature.' });
    }

    let event: any;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).json({ error: 'Invalid JSON payload.' });
    }

    const rawType = String(event?.type || '').trim().toLowerCase();
    const data = event?.data && typeof event.data === 'object' ? event.data : {};
    const emailId = clampStr(String(data.email_id || data.id || ''), 160);
    const occurredAt = typeof event?.created_at === 'string' ? event.created_at : undefined;

    if (!emailId) {
      return res.status(200).json({ received: true, ignored: true, reason: 'missing_email_id' });
    }

    let mappedType:
      | 'sent'
      | 'delivered'
      | 'delivery_delayed'
      | 'opened'
      | 'clicked'
      | 'bounced'
      | 'complained'
      | null = null;
    let detail = '';
    if (rawType === 'email.sent') {
      mappedType = 'sent';
    } else if (rawType === 'email.delivered') {
      mappedType = 'delivered';
    } else if (rawType === 'email.delivery_delayed') {
      mappedType = 'delivery_delayed';
      detail = clampStr(String(data?.reason || data?.message || ''), 240);
    } else if (rawType === 'email.opened') {
      mappedType = 'opened';
    } else if (rawType === 'email.clicked') {
      mappedType = 'clicked';
      const clickedLink = typeof data?.click?.link === 'string' ? data.click.link : '';
      if (clickedLink) detail = clampStr(clickedLink, 180);
    } else if (rawType === 'email.bounced') {
      mappedType = 'bounced';
      detail = clampStr(String(data?.bounce?.message || data?.bounce?.type || ''), 240);
    } else if (rawType === 'email.complained') {
      mappedType = 'complained';
    }

    if (!mappedType) {
      return res.status(200).json({ received: true, ignored: true, eventType: rawType });
    }

    const result = recordEmailTrackingEvent({
      providerMessageId: emailId,
      eventType: mappedType,
      source: 'resend_webhook',
      occurredAt,
      detail,
    });

    return res.status(200).json({
      received: true,
      eventType: mappedType,
      matched: result.matched,
      firstOpen: result.firstOpen,
    });
  };
}

const EMAIL_SCANNER_UA_PATTERN =
  /(proofpoint|barracuda|mimecast|symantec|sophos|trendmicro|fortimail|ironport|fireeye|messagelabs|defender|safelinks|urlscan|virustotal|curl\/|wget\/|python-requests|go-http-client|headlesschrome|phantomjs|bot\b|crawler|spider)/i;

export function isLikelyCorporateEmailScanner(userAgent: string): boolean {
  const ua = String(userAgent || '').trim();
  if (!ua) return true;
  // Gmail proxies real user opens through GoogleImageProxy — allow it
  if (/GoogleImageProxy/i.test(ua)) return false;
  return EMAIL_SCANNER_UA_PATTERN.test(ua);
}

/**
 * Express handler for `GET /api/track/email-open/:token.gif`.
 * Validates a 48-char opaque hex token (192 bits of entropy), filters out known automated
 * corporate email security scanners & instant (< 25s) prefetch hits, records genuine opens,
 * and always returns a 1x1 transparent GIF with no-store headers.
 */
export function createEmailOpenPixelHandler() {
  return (req: Request, res: Response) => {
    const rawParam = String(req.params?.token || '').trim().toLowerCase();
    const token = rawParam.endsWith('.gif') ? rawParam.slice(0, -4) : rawParam;
    const ua = String(req.headers['user-agent'] || '');

    if (/^[a-f0-9]{48}$/.test(token) && !isLikelyCorporateEmailScanner(ua)) {
      try {
        recordEmailTrackingEvent({
          trackingToken: token,
          eventType: 'opened',
          source: 'tracking_pixel',
          minElapsedSecondsForPixel: 25,
        });
      } catch (err) {
        console.warn('[EmailTrack] Pixel recording error:', err instanceof Error ? err.message : err);
      }
    }

    res.setHeader('Content-Type', 'image/gif');
    res.setHeader('Content-Length', String(TRANSPARENT_1X1_GIF.length));
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    return res.status(200).end(TRANSPARENT_1X1_GIF);
  };
}

function escapePortalEmailHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface CandidatePortalActionEmailParams {
  toEmail: string;
  candidateName: string;
  candidatePhone?: string;
  candidateLinkedin?: string;
  candidateLocation?: string;
  companyName: string;
  roleTitle: string;
  location?: string;
  providerLabel?: string;
  blockReason?: 'captcha' | 'login_required' | 'external_portal_unsupported' | 'aggregator_blocked' | 'unreachable';
  officialUrl: string;
  coverLetter: string;
  formAnswers: Array<{ label: string; answer: string }>;
  cvAttachment?: {
    filename: string;
    base64Content: string;
  };
}

/**
 * Emails the candidate directly when an employer portal requires creating a candidate account,
 * logging in, or solving an anti-bot CAPTCHA. Attaches the tailored PDF CV, includes the direct
 * official application link, and provides the cover letter + pre-filled screening answers.
 */
export async function sendCandidatePortalActionEmail(
  params: CandidatePortalActionEmailParams
): Promise<{ sent: boolean; messageId?: string; reason?: string }> {
  const toEmail = String(params.toEmail || '').trim().toLowerCase();
  if (!toEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(toEmail)) {
    return { sent: false, reason: 'Adresse e-mail candidat invalide ou absente.' };
  }

  const apiKey = readAppEnv('RESEND_API_KEY');
  const fromEmail = getResendFromEmail();
  if (!apiKey || !fromEmail) {
    return { sent: false, reason: 'Relais e-mail Resend non configuré sur le serveur.' };
  }
  if (!isSourceEnabled('resend_email')) {
    return { sent: false, reason: 'Service e-mail momentanément suspendu par l’administrateur.' };
  }

  const safeUrl = isSafePublicHttpUrl(params.officialUrl) ? sanitizeHttpUrl(params.officialUrl) : '';
  const safeCompany = clampStr(params.companyName, 140) || 'Entreprise';
  const safeRole = clampStr(params.roleTitle, 160) || 'Poste ciblé';
  const safeProvider = clampStr(params.providerLabel || 'Portail officiel employeur', 80);
  const safeName = clampStr(params.candidateName, 120) || 'Candidat';
  const safeCover = clampStr(params.coverLetter, 4500);
  const answers = (params.formAnswers || []).slice(0, 12);

  const reason = params.blockReason || 'external_portal_unsupported';
  const subject =
    reason === 'captcha'
      ? `Vérification CAPTCHA requise : finalisez votre candidature — ${safeRole} (${safeCompany})`
      : reason === 'login_required'
        ? `Compte employeur requis : finalisez votre candidature — ${safeRole} (${safeCompany})`
        : `Portail externe : finalisez votre candidature — ${safeRole} (${safeCompany})`;

  const reasonSentenceHtml =
    reason === 'captcha'
      ? `Ce portail (<strong>${escapePortalEmailHtml(safeProvider)}</strong>) protège son formulaire par une <strong>vérification anti-bot (CAPTCHA)</strong> qui nécessite une validation humaine.`
      : reason === 'login_required'
        ? `Ce portail (<strong>${escapePortalEmailHtml(safeProvider)}</strong>) demande de <strong>créer un compte candidat</strong> ou de vous connecter sur le site officiel de l’employeur.`
        : `Ce portail (<strong>${escapePortalEmailHtml(safeProvider)}</strong>) utilise un <strong>formulaire web interactif</strong> sans canal de soumission directe automatique.`;

  const reasonSentenceText =
    reason === 'captcha'
      ? `Ce portail (${safeProvider}) protège son formulaire par une vérification anti-bot (CAPTCHA) qui nécessite une validation humaine.`
      : reason === 'login_required'
        ? `Ce portail (${safeProvider}) demande de créer un compte candidat ou de vous connecter sur le site officiel de l'employeur.`
        : `Ce portail (${safeProvider}) utilise un formulaire web interactif sans canal de soumission directe automatique.`;

  const ctaLabel =
    reason === 'login_required'
      ? 'Ouvrir l’offre &amp; créer mon compte employeur →'
      : reason === 'captcha'
        ? 'Ouvrir l’offre &amp; valider le CAPTCHA →'
        : 'Ouvrir directement l’offre pour postuler →';

  const infoLines: Array<{ label: string; value: string }> = [
    { label: 'Nom complet', value: safeName },
    { label: 'E-mail', value: toEmail },
  ];
  if (params.candidatePhone) infoLines.push({ label: 'Téléphone', value: clampStr(params.candidatePhone, 60) });
  if (params.candidateLocation) infoLines.push({ label: 'Localisation', value: clampStr(params.candidateLocation, 120) });
  if (params.candidateLinkedin) infoLines.push({ label: 'LinkedIn', value: clampStr(params.candidateLinkedin, 180) });

  const answersHtml =
    answers.length > 0
      ? `<div style="margin:20px 0;padding:16px;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;">
          <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#1D4ED8;margin-bottom:10px;">Réponses préparées pour le formulaire (${answers.length})</div>
          ${answers
            .map(
              (qa) =>
                `<div style="margin-bottom:10px;padding-bottom:10px;border-bottom:1px solid #E2E8F0;">
                  <div style="font-size:13px;font-weight:700;color:#0F172A;">${escapePortalEmailHtml(qa.label)}</div>
                  <div style="font-size:13px;color:#334155;margin-top:4px;white-space:pre-line;">${escapePortalEmailHtml(qa.answer)}</div>
                </div>`
            )
            .join('')}
        </div>`
      : '';

  const ctaHtml = safeUrl
    ? `<div style="margin:22px 0;text-align:center;">
        <a href="${escapePortalEmailHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background:#1D4ED8;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:14px;padding:13px 24px;border-radius:10px;">
          ${ctaLabel}
        </a>
        <div style="margin-top:8px;font-size:11px;color:#64748B;word-break:break-all;">
          Lien direct : <a href="${escapePortalEmailHtml(safeUrl)}" style="color:#1D4ED8;">${escapePortalEmailHtml(safeUrl)}</a>
        </div>
      </div>`
    : '';

  const html = `<!doctype html>
<html lang="fr">
  <body style="margin:0;padding:24px;background-color:#F4F8FC;font-family:Inter,Segoe UI,Arial,sans-serif;color:#0F172A;">
    <table width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;margin:0 auto;background:#FFFFFF;border:1px solid #DCE6F2;border-radius:14px;overflow:hidden;">
      <tr>
        <td style="background:#0B1220;padding:20px 26px;color:#FFFFFF;">
          <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#93C5FD;font-weight:700;">JOBFOUNDS · Campagne Job-Boost</div>
          <div style="font-size:19px;font-weight:800;margin-top:6px;">${escapePortalEmailHtml(safeRole)}</div>
          <div style="font-size:13px;color:#CBD5E1;margin-top:3px;">${escapePortalEmailHtml(safeCompany)}${params.location ? ` · ${escapePortalEmailHtml(params.location)}` : ''}</div>
        </td>
      </tr>
      <tr>
        <td style="padding:24px 26px;font-size:14px;line-height:1.65;color:#1E293B;">
          <p style="margin:0 0 12px;">Bonjour <strong>${escapePortalEmailHtml(safeName)}</strong>,</p>
          <p style="margin:0 0 14px;">
            Votre campagne JOBFOUNDS a identifié cette offre pertinente chez <strong>${escapePortalEmailHtml(safeCompany)}</strong>.
            ${reasonSentenceHtml}
          </p>
          <p style="margin:0 0 16px;">
            Pour vous faire gagner du temps, nous avons joint votre <strong>CV PDF adapté en pièce jointe</strong> et préparé ci-dessous vos informations ainsi que votre lettre prête à coller :
          </p>
          ${ctaHtml}
          <div style="margin:18px 0;padding:14px 16px;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;">
            <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#0F172A;margin-bottom:8px;">Vos informations prêtes à renseigner</div>
            ${infoLines
              .map(
                (item) =>
                  `<div style="font-size:13px;margin:3px 0;"><strong>${escapePortalEmailHtml(item.label)} :</strong> ${escapePortalEmailHtml(item.value)}</div>`
              )
              .join('')}
            ${
              params.cvAttachment?.filename
                ? `<div style="font-size:13px;margin-top:8px;color:#047857;font-weight:600;">Pièce jointe prête à téléverser : ${escapePortalEmailHtml(params.cvAttachment.filename)}</div>`
                : ''
            }
          </div>
          ${answersHtml}
          <div style="margin:18px 0;padding:14px 16px;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:10px;">
            <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#0F172A;margin-bottom:8px;">Lettre / Message de candidature prêt à copier</div>
            <div style="font-size:13px;color:#334155;white-space:pre-line;">${escapePortalEmailHtml(safeCover)}</div>
          </div>
          <p style="margin:16px 0 0;font-size:12px;color:#64748B;">
            Votre campagne continue automatiquement en arrière-plan sur les autres entreprises (1 envoi toutes les 2 minutes), même si vous fermez votre téléphone.
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const textParts = [
    `Bonjour ${safeName},`,
    '',
    `Offre identifiée par votre campagne JOBFOUNDS : ${safeRole} chez ${safeCompany}.`,
    reasonSentenceText,
    '',
    safeUrl ? `Lien direct de l'offre : ${safeUrl}` : '',
    params.cvAttachment?.filename ? `CV PDF joint à cet e-mail : ${params.cvAttachment.filename}` : '',
    '',
    '--- Vos informations ---',
    ...infoLines.map((i) => `${i.label} : ${i.value}`),
    ...(answers.length > 0
      ? ['', '--- Réponses préparées ---', ...answers.map((qa) => `Q: ${qa.label}\nR: ${qa.answer}`)]
      : []),
    '',
    '--- Lettre prête à coller ---',
    safeCover,
  ].filter((line) => line !== undefined);

  const payload: Record<string, any> = {
    from: fromEmail,
    to: [toEmail],
    subject,
    html,
    text: textParts.join('\n'),
    tags: [
      { name: 'source', value: 'jobfounds' },
      { name: 'channel', value: 'portal_handoff' },
    ],
  };

  if (params.cvAttachment?.filename && params.cvAttachment?.base64Content) {
    payload.attachments = [
      {
        filename: params.cvAttachment.filename,
        content: params.cvAttachment.base64Content,
      },
    ];
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errText = (await res.text().catch(() => '')).slice(0, 220);
      recordSourceCall('resend_email', false, `portal_handoff HTTP ${res.status}: ${errText}`);
      return { sent: false, reason: `HTTP ${res.status}` };
    }
    const body = (await res.json().catch(() => ({}))) as { id?: string };
    recordSourceCall('resend_email', true, 'portal_handoff_sent');
    return { sent: true, messageId: body.id || undefined };
  } catch (err) {
    return { sent: false, reason: err instanceof Error ? err.message : 'Erreur réseau Resend' };
  } finally {
    clearTimeout(timer);
  }
}
