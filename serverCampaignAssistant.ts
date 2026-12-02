import { GoogleGenAI, Type } from '@google/genai';
import {
  getDailyAiUsageSummary,
  getUserWorkspaceData,
  listUserExcludedCompanies,
  logAiUsage,
} from './serverEngineDb.ts';
import { clampStr } from './serverSecurity.ts';

const MODEL = 'gemini-3.5-flash';
const FALLBACK_MODEL = 'gemini-3.5-flash-lite';

export type AssistantStepId =
  | 'profession'
  | 'job_titles'
  | 'experience'
  | 'skills'
  | 'countries'
  | 'work_mode'
  | 'contract_type'
  | 'salary'
  | 'languages'
  | 'visa'
  | 'domain_specific'
  | 'exclusions_and_essentials'
  | 'completed';

export interface CampaignAssistantState {
  step: AssistantStepId;
  profession: string;
  proposedTitles: string[];
  jobTitles: string[];
  experienceLevel: string;
  skills: string[];
  countries: string[];
  cities: string[];
  workModes: string[];
  contractTypes: string[];
  salaryMin: number;
  salaryMax: number;
  languages: string[];
  visaSponsorshipRequired: boolean;
  visaPreference: 'required' | 'preferred' | 'not_needed';
  domainSpecificKey: string;
  domainSpecificAnswer: string;
  excludedCompanies: string[];
  essentialCriteria: string[];
  sectors: string[];
  cvVersionId: string;
  cvVersionName: string;
}

export interface CampaignAssistantQuestion {
  step: AssistantStepId;
  stepNumber: number;
  totalSteps: number;
  assistantMessage: string;
  helperText?: string;
  inputMode: 'single_choice' | 'multi_choice' | 'text_and_chips' | 'salary_range' | 'summary_ready';
  options: Array<{ value: string; label: string; recommended?: boolean }>;
  allowCustomText: boolean;
  allowSkip: boolean;
  placeholder?: string;
}

export interface CampaignSearchSheet {
  name: string;
  professions: string[];
  jobTitles: string[];
  sectors: string[];
  skills: string[];
  countries: string[];
  cities: string[];
  workModes: string[];
  contractTypes: string[];
  salaryMin: number;
  salaryMax: number;
  experienceLevel: string;
  languages: string[];
  essentialCriteria: string[];
  visaSponsorshipRequired: boolean;
  excludedCompanies: string[];
  minMatchScore: number;
  cvVersionId: string;
  cvVersionName: string;
  conversationSummary: string;
}

interface ProfessionProfile {
  domainKey: 'tech' | 'data' | 'healthcare' | 'finance' | 'marketing' | 'sales' | 'logistics' | 'engineering' | 'hr' | 'legal' | 'hospitality' | 'general';
  sectors: string[];
  relatedTitlesFr: string[];
  relatedTitlesEn: string[];
  defaultSkills: string[];
}

function getAiClientOrNull(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'JOBFOUNDS/1.0' } },
  });
}

function normalizeStr(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function dedupeClean(items: string[], max = 25): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = clampStr(String(raw || '').trim(), 100);
    if (!clean) continue;
    const key = normalizeStr(clean);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}

function parseListAnswer(raw: string | string[] | undefined): string[] {
  if (Array.isArray(raw)) {
    return dedupeClean(raw.map(String), 25);
  }
  if (!raw) return [];
  return dedupeClean(
    String(raw)
      .split(/[,;\n/|]+/)
      .map((s) => s.trim())
      .filter(Boolean),
    25
  );
}

function detectProfessionProfile(profession: string, cvText = ''): ProfessionProfile {
  const hay = normalizeStr(`${profession} ${cvText}`);
  if (/(infirm|medecin|docteur|pharmac|sante|nurse|doctor|healthcare|medical|clinique|soignant|aide.soignant|biolog)/.test(hay)) {
    return {
      domainKey: 'healthcare',
      sectors: ['Healthcare & Biotech'],
      relatedTitlesFr: ['Infirmier / Infirmière DE', 'Infirmier coordinateur', 'Cadre de santé', 'Chargé de recherche clinique', 'Praticien hospitalier'],
      relatedTitlesEn: ['Registered Nurse', 'Clinical Care Coordinator', 'Healthcare Specialist', 'Clinical Research Associate', 'Medical Practitioner'],
      defaultSkills: ['Soins cliniques', 'Dossier patient informatisé', 'Protocoles d’hygiène', 'Coordination médicale', 'Urgences'],
    };
  }
  if (/(chauffeur|conducteur|livreur|logist|supply|entrepot|transport|magasinier|cariste|driver|warehouse|fleet)/.test(hay)) {
    return {
      domainKey: 'logistics',
      sectors: ['Logistics & Supply Chain'],
      relatedTitlesFr: ['Chauffeur poids lourd / SPL', 'Conducteur livreur', 'Responsable logistique', 'Coordinateur Supply Chain', 'Gestionnaire de stocks'],
      relatedTitlesEn: ['Logistics Coordinator', 'Supply Chain Specialist', 'Warehouse Operations Lead', 'Commercial Driver', 'Fleet Manager'],
      defaultSkills: ['Gestion de stocks', 'WMS / ERP', 'Planification transport', 'Sécurité routière', 'Chaîne logistique'],
    };
  }
  if (/(comptab|financ|audit|controle de gestion|tresor|banque|accountant|financial|cpa|analyst financ|risk)/.test(hay)) {
    return {
      domainKey: 'finance',
      sectors: ['FinTech & Banking', 'Consulting & Professional Services'],
      relatedTitlesFr: ['Comptable général', 'Contrôleur de gestion', 'Analyste financier', 'Auditeur financier', 'Responsable administratif et financier'],
      relatedTitlesEn: ['Financial Analyst', 'Senior Accountant', 'Financial Controller', 'External Auditor', 'Treasury Analyst'],
      defaultSkills: ['IFRS / Normes comptables', 'Excel avancé', 'SAP / Sage', 'Consolidation', 'Budget & Reporting', 'Audit financier'],
    };
  }
  if (/(data|machine learning|ia|ai |scientist|analyste de donnees|bi |analytics|business intelligence)/.test(hay)) {
    return {
      domainKey: 'data',
      sectors: ['Artificial Intelligence & Data', 'Technology & SaaS'],
      relatedTitlesFr: ['Data Analyst', 'Data Scientist', 'Data Engineer', 'Analytics Engineer', 'Consultant BI'],
      relatedTitlesEn: ['Data Analyst', 'Data Scientist', 'Data Engineer', 'Analytics Engineer', 'ML Engineer'],
      defaultSkills: ['Python', 'SQL', 'Power BI', 'Tableau', 'dbt', 'Machine Learning', 'Statistics'],
    };
  }
  if (/(developp|software|frontend|backend|fullstack|devops|sre|cloud|cyber|informat|web|mobile|architecte si|tech|engineer|programmeur)/.test(hay)) {
    return {
      domainKey: 'tech',
      sectors: ['Technology & SaaS', 'Cloud & DevOps'],
      relatedTitlesFr: ['Développeur Full-Stack', 'Ingénieur Logiciel Backend', 'Développeur Frontend', 'Ingénieur DevOps / Cloud', 'Lead Developer'],
      relatedTitlesEn: ['Full-Stack Software Engineer', 'Backend Engineer', 'Frontend Engineer', 'DevOps / Cloud Engineer', 'Tech Lead'],
      defaultSkills: ['TypeScript', 'React', 'Node.js', 'Python', 'SQL', 'Docker', 'AWS', 'Git'],
    };
  }
  if (/(marketing|communication|seo|sea|growth|brand|social media|community|content|digital)/.test(hay)) {
    return {
      domainKey: 'marketing',
      sectors: ['Media & Creative Tech', 'E-Commerce & Retail'],
      relatedTitlesFr: ['Chef de projet marketing digital', 'Growth Marketer', 'Traffic Manager / SEO-SEA', 'Responsable communication', 'Brand Manager'],
      relatedTitlesEn: ['Digital Marketing Manager', 'Growth Marketing Lead', 'Performance Marketing Specialist', 'Brand Manager', 'Content Strategist'],
      defaultSkills: ['SEO / SEA', 'Google Analytics 4', 'Meta & Google Ads', 'CRM / Emailing', 'Content Strategy', 'Copywriting'],
    };
  }
  if (/(commercial|vente|sales|business develop|account executive|account manager|negociat|b2b|b2c)/.test(hay)) {
    return {
      domainKey: 'sales',
      sectors: ['Technology & SaaS', 'Consulting & Professional Services'],
      relatedTitlesFr: ['Business Developer B2B', 'Account Executive', 'Ingénieur commercial', 'Responsable grands comptes', 'Customer Success Manager'],
      relatedTitlesEn: ['Account Executive', 'Business Development Manager', 'Enterprise Sales Representative', 'Key Account Manager', 'Customer Success Manager'],
      defaultSkills: ['Prospection B2B', 'Négociation', 'Salesforce / HubSpot', 'Gestion de pipeline', 'Closing', 'Relation client'],
    };
  }
  if (/(rh|ressources humaines|recrut|talent|paie|human resources|hr |people)/.test(hay)) {
    return {
      domainKey: 'hr',
      sectors: ['Consulting & Professional Services', 'Technology & SaaS'],
      relatedTitlesFr: ['Chargé de recrutement', 'Talent Acquisition Specialist', 'HR Business Partner', 'Gestionnaire de paie', 'Responsable RH'],
      relatedTitlesEn: ['Talent Acquisition Specialist', 'HR Business Partner', 'Technical Recruiter', 'People Operations Manager', 'HR Generalist'],
      defaultSkills: ['Recrutement', 'Sourcing', 'Droit du travail', 'SIRH', 'Onboarding', 'Gestion de la paie'],
    };
  }
  if (/(jurist|avocat|droit|legal|compliance|conformit|notaire)/.test(hay)) {
    return {
      domainKey: 'legal',
      sectors: ['Consulting & Professional Services', 'FinTech & Banking'],
      relatedTitlesFr: ['Juriste d’entreprise', 'Juriste contrats & affaires', 'Compliance Officer', 'Data Protection Officer (DPO)', 'Juriste droit social'],
      relatedTitlesEn: ['Corporate Legal Counsel', 'Commercial Contracts Counsel', 'Compliance Manager', 'Privacy Counsel', 'Legal Operations Specialist'],
      defaultSkills: ['Droit des contrats', 'Conformité / RGPD', 'Droit des sociétés', 'Négociation juridique', 'Veille réglementaire'],
    };
  }
  if (/(hotel|restaur|cuisine|chef|serveur|reception|tourisme|hospitality|barista)/.test(hay)) {
    return {
      domainKey: 'hospitality',
      sectors: ['Hospitality & Travel'],
      relatedTitlesFr: ['Réceptionniste hôtellerie', 'Chef de rang / Maître d’hôtel', 'Directeur d’exploitation hôtelier', 'Chef de partie', 'Responsable accueil & événements'],
      relatedTitlesEn: ['Hotel Front Desk Manager', 'Hospitality Operations Lead', 'Food & Beverage Manager', 'Guest Relations Specialist', 'Event Coordinator'],
      defaultSkills: ['Accueil client', 'PMS Hôtellerie (Opera)', 'Gestion d’équipe', 'Normes HACCP', 'Service multilingue'],
    };
  }
  if (/(genie civil|mecanique|electri|industr|btp|chantier|qualite|production|ingenieur)/.test(hay)) {
    return {
      domainKey: 'engineering',
      sectors: ['Manufacturing & Engineering', 'Energy & CleanTech'],
      relatedTitlesFr: ['Ingénieur projet industriel', 'Ingénieur mécanique / électrique', 'Ingénieur qualité / méthodes', 'Conducteur de travaux', 'Chef de projet BTP'],
      relatedTitlesEn: ['Project Engineer', 'Mechanical / Electrical Engineer', 'Quality & Process Engineer', 'Site Operations Manager', 'Industrial Engineer'],
      defaultSkills: ['Gestion de projet', 'AutoCAD / SolidWorks', 'Lean / Six Sigma', 'Normes ISO', 'Sécurité industrielle'],
    };
  }
  return {
    domainKey: 'general',
    sectors: ['Consulting & Professional Services'],
    relatedTitlesFr: [profession || 'Chef de projet', 'Coordinateur opérationnel', 'Chargé de mission', 'Consultant métier', 'Responsable d’équipe'],
    relatedTitlesEn: [profession || 'Project Manager', 'Operations Coordinator', 'Business Specialist', 'Team Lead', 'Operations Manager'],
    defaultSkills: ['Gestion de projet', 'Communication', 'Analyse', 'Organisation', 'Suite Office / Google Workspace'],
  };
}

async function proposeRelatedJobTitlesWithAi(params: {
  userId: string;
  profession: string;
  cvHeadline: string;
  cvSkills: string[];
  lang: 'fr' | 'en';
  fallbackTitles: string[];
}): Promise<string[]> {
  const ai = getAiClientOrNull();
  const budget = getDailyAiUsageSummary();
  if (!ai || !budget.withinBudget) {
    return dedupeClean([params.profession, ...params.fallbackTitles], 6);
  }
  const started = Date.now();
  const promptText = `Profession du candidat : "${params.profession}"
Titre CV actuel : "${params.cvHeadline || 'Non renseigné'}"
Compétences connues : ${params.cvSkills.slice(0, 10).join(', ') || 'Non renseignées'}
Langue de réponse : ${params.lang === 'fr' ? 'Français' : 'English'}

Propose exactement 5 intitulés de postes réels, précis et directement liés à ce métier (incluant le métier exact saisi et ses variantes recherchées par les recruteurs). N'invente jamais un métier hors-sujet.`;
  const reqConfig = {
    responseMimeType: 'application/json' as const,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        titles: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
      },
      required: ['titles'],
    },
  };
  try {
    let usedModel = MODEL;
    let response;
    try {
      response = await ai.models.generateContent({
        model: MODEL,
        contents: promptText,
        config: reqConfig,
      });
    } catch {
      usedModel = FALLBACK_MODEL;
      response = await ai.models.generateContent({
        model: FALLBACK_MODEL,
        contents: promptText,
        config: reqConfig,
      });
    }
    const parsed = JSON.parse(response.text || '{}') as { titles?: string[] };
    logAiUsage({
      uid: params.userId,
      endpoint: 'campaign:assistant_titles',
      model: usedModel,
      promptTokens: 250,
      outputTokens: 120,
      status: 'ok',
      latencyMs: Date.now() - started,
    });
    const titles = Array.isArray(parsed.titles) ? parsed.titles : [];
    if (titles.length >= 2) {
      return dedupeClean([params.profession, ...titles], 6);
    }
  } catch {
    logAiUsage({
      uid: params.userId,
      endpoint: 'campaign:assistant_titles',
      model: MODEL,
      status: 'error',
      latencyMs: Date.now() - started,
    });
  }
  return dedupeClean([params.profession, ...params.fallbackTitles], 6);
}

function getAdaptiveDomainQuestion(
  domainKey: ProfessionProfile['domainKey'],
  lang: 'fr' | 'en'
): {
  key: string;
  message: string;
  helper: string;
  options: Array<{ value: string; label: string }>;
} | null {
  const isFr = lang === 'fr';
  switch (domainKey) {
    case 'healthcare':
      return {
        key: 'healthcare_licensing',
        message: isFr
          ? 'Disposez-vous d’une inscription à l’ordre / diplôme d’État reconnu dans le pays visé ou recherchez-vous aussi des postes en équivalence ?'
          : 'Do you hold active professional licensing / registration in your target country, or are you open to equivalency roles?',
        helper: isFr
          ? 'Question adaptée au secteur santé pour filtrer uniquement les postes accessibles.'
          : 'Tailored healthcare question to ensure accurate regulatory fit.',
        options: [
          { value: 'Diplôme / Ordre déjà validé', label: isFr ? 'Diplôme / Ordre déjà validé' : 'Active license in target country' },
          { value: 'Équivalence en cours', label: isFr ? 'Équivalence en cours' : 'Equivalency in progress' },
          { value: 'Postes hors-ordre / recherche clinique', label: isFr ? 'Postes hors-ordre / recherche clinique' : 'Non-licensed / clinical research roles' },
        ],
      };
    case 'logistics':
      return {
        key: 'logistics_permits',
        message: isFr
          ? 'Quels permis ou habilitations détenez-vous pour vos postes en logistique / transport ?'
          : 'Which driving permits or warehouse certifications do you currently hold?',
        helper: isFr
          ? 'Permet d’éviter les offres exigeant un permis que vous n’avez pas.'
          : 'Helps exclude listings requiring permits you do not hold.',
        options: [
          { value: 'Permis B', label: 'Permis B' },
          { value: 'Permis C / CE (Poids lourd)', label: isFr ? 'Permis C / CE (Poids lourd)' : 'Commercial Truck License (CDL / C / CE)' },
          { value: 'CACES / Cariste', label: isFr ? 'CACES / Habilitation entrepôt' : 'Forklift / Warehouse certified' },
          { value: 'Poste bureau / coordination uniquement', label: isFr ? 'Coordination / bureau uniquement' : 'Office / planning only' },
        ],
      };
    case 'finance':
    case 'legal':
      return {
        key: 'regulatory_certifications',
        message: isFr
          ? 'Avez-vous une certification ou un référentiel clé à privilégier dans vos offres (IFRS, CFA, CPA, Barreau, RGPD…) ?'
          : 'Do you have key certifications or frameworks to prioritize (IFRS, CFA, CPA, Bar admission, GDPR)?',
        helper: isFr
          ? 'Optionnel — améliore la précision des postes financiers ou juridiques.'
          : 'Optional — improves precision for finance and legal roles.',
        options: [
          { value: 'IFRS / US GAAP', label: 'IFRS / US GAAP' },
          { value: 'DSCG / CPA / CFA', label: 'DSCG / CPA / CFA' },
          { value: 'Conformité / AMF / RGPD', label: isFr ? 'Conformité / AMF / RGPD' : 'Compliance / GDPR / Regulatory' },
          { value: 'Aucune exigence particulière', label: isFr ? 'Aucune exigence particulière' : 'No specific requirement' },
        ],
      };
    case 'tech':
    case 'data':
      return {
        key: 'tech_environment',
        message: isFr
          ? 'Quel type d’environnement technique ou d’entreprise vous correspond le mieux ?'
          : 'What type of technical environment or company stage fits you best?',
        helper: isFr
          ? 'Permet de prioriser les entreprises dont la culture technique vous correspond.'
          : 'Helps prioritize companies matching your preferred engineering culture.',
        options: [
          { value: 'Startup / Scale-up produit', label: isFr ? 'Startup / Scale-up produit' : 'Product Startup / Scale-up' },
          { value: 'Grand groupe / Entreprise internationale', label: isFr ? 'Grand groupe international' : 'Global Enterprise' },
          { value: 'ESN / Cabinet de conseil', label: isFr ? 'ESN / Cabinet de conseil' : 'Consulting / Agency' },
          { value: 'Tous types d’entreprises', label: isFr ? 'Tous types d’entreprises' : 'Open to all company sizes' },
        ],
      };
    default:
      return null;
  }
}

export function createInitialAssistantState(userId: string): {
  state: CampaignAssistantState;
  cvContext: {
    hasCv: boolean;
    cvVersionId: string;
    cvVersionName: string;
    cvHeadline: string;
    cvSkills: string[];
    cvLanguages: string[];
    profileCountries: string[];
    yearsExperience: number;
    existingExclusions: string[];
  };
} {
  const workspace = getUserWorkspaceData(userId);
  const profile = (workspace?.profile || {}) as Record<string, any>;
  const cvs = Array.isArray(workspace?.cvs) ? workspace.cvs : [];
  const primaryCv = cvs[0] || null;
  const existingExclusions = listUserExcludedCompanies(userId).map((e) => e.companyName);

  const cvSkills = dedupeClean([
    ...(Array.isArray(primaryCv?.skills) ? primaryCv.skills : []),
    ...(Array.isArray(profile.skills) ? profile.skills : []),
  ], 20);
  const cvLanguages = dedupeClean([
    ...(Array.isArray(primaryCv?.languages) ? primaryCv.languages : []),
    ...(Array.isArray(profile.languages) ? profile.languages : []),
  ], 10);
  const cvHeadline = clampStr(primaryCv?.headline || profile.currentTitle || '', 120);
  const profileCountries = dedupeClean(
    Array.isArray(profile.preferredCountries) ? profile.preferredCountries : [],
    10
  );
  const yearsExperience = typeof profile.yearsExperience === 'number' ? profile.yearsExperience : 0;

  return {
    state: {
      step: 'profession',
      profession: '',
      proposedTitles: [],
      jobTitles: [],
      experienceLevel: '',
      skills: [],
      countries: [],
      cities: [],
      workModes: [],
      contractTypes: [],
      salaryMin: 0,
      salaryMax: 0,
      languages: [],
      visaSponsorshipRequired: false,
      visaPreference: 'not_needed',
      domainSpecificKey: '',
      domainSpecificAnswer: '',
      excludedCompanies: existingExclusions,
      essentialCriteria: ['country', 'workMode'],
      sectors: [],
      cvVersionId: primaryCv?.id || '',
      cvVersionName: primaryCv?.versionName || primaryCv?.headline || '',
    },
    cvContext: {
      hasCv: Boolean(primaryCv),
      cvVersionId: primaryCv?.id || '',
      cvVersionName: primaryCv?.versionName || primaryCv?.headline || '',
      cvHeadline,
      cvSkills,
      cvLanguages,
      profileCountries,
      yearsExperience,
      existingExclusions,
    },
  };
}

function buildQuestionForStep(params: {
  state: CampaignAssistantState;
  cvContext: ReturnType<typeof createInitialAssistantState>['cvContext'];
  lang: 'fr' | 'en';
  ackPrefix?: string;
}): CampaignAssistantQuestion {
  const { state, cvContext, lang, ackPrefix } = params;
  const isFr = lang === 'fr';
  const profProfile = detectProfessionProfile(state.profession, `${cvContext.cvHeadline} ${cvContext.cvSkills.join(' ')}`);
  const hasDomainStep = Boolean(getAdaptiveDomainQuestion(profProfile.domainKey, lang));
  const totalSteps = hasDomainStep ? 12 : 11;
  const prefix = ackPrefix ? `${ackPrefix}\n\n` : '';

  switch (state.step) {
    case 'profession': {
      const quickProfessions = isFr
        ? [
            ...(cvContext.cvHeadline ? [{ value: cvContext.cvHeadline, label: `${cvContext.cvHeadline} (depuis votre CV)`, recommended: true }] : []),
            { value: 'Développeur Full-Stack / Logiciel', label: 'Développeur / Ingénieur Logiciel' },
            { value: 'Data Analyst / Data Scientist', label: 'Data / Intelligence Artificielle' },
            { value: 'Chef de projet / Product Manager', label: 'Chef de projet / Product' },
            { value: 'Comptable / Analyste financier', label: 'Finance / Comptabilité' },
            { value: 'Marketing digital / Communication', label: 'Marketing / Communication' },
            { value: 'Commercial B2B / Business Developer', label: 'Commercial / Ventes' },
            { value: 'Infirmier / Professionnel de santé', label: 'Santé / Médical' },
            { value: 'Logistique / Supply Chain / Transport', label: 'Logistique / Transport' },
          ]
        : [
            ...(cvContext.cvHeadline ? [{ value: cvContext.cvHeadline, label: `${cvContext.cvHeadline} (from your CV)`, recommended: true }] : []),
            { value: 'Software Engineer', label: 'Software Engineer / Developer' },
            { value: 'Data Analyst / Scientist', label: 'Data / AI' },
            { value: 'Product / Project Manager', label: 'Product / Project Manager' },
            { value: 'Accountant / Financial Analyst', label: 'Finance / Accounting' },
            { value: 'Digital Marketing Manager', label: 'Marketing / Communications' },
            { value: 'Business Developer / Sales', label: 'Sales / Account Executive' },
            { value: 'Healthcare / Nursing Specialist', label: 'Healthcare / Nursing' },
            { value: 'Logistics / Supply Chain', label: 'Logistics / Supply Chain' },
          ];
      return {
        step: 'profession',
        stepNumber: 1,
        totalSteps,
        assistantMessage: isFr
          ? `${prefix}Bonjour ! Je vais vous aider à créer une campagne ultra-ciblée en quelques questions simples.\n\nPour commencer, quel est votre métier principal ou le domaine que vous visez ?`
          : `${prefix}Hello! I will help you build a high-precision job campaign through a few simple questions.\n\nFirst, what is your primary profession or target field?`,
        helperText: cvContext.hasCv
          ? isFr
            ? `Votre CV « ${cvContext.cvVersionName || 'Principal'} » est déjà connecté pour vous faire gagner du temps.`
            : `Your CV "${cvContext.cvVersionName || 'Primary'}" is connected to pre-suggest relevant details.`
          : undefined,
        inputMode: 'text_and_chips',
        options: quickProfessions.slice(0, 8),
        allowCustomText: true,
        allowSkip: false,
        placeholder: isFr ? 'Ex. Infirmière DE, Développeur Node.js, Comptable…' : 'e.g., Registered Nurse, Node.js Developer, Accountant…',
      };
    }

    case 'job_titles': {
      const titles = state.proposedTitles.length > 0
        ? state.proposedTitles
        : dedupeClean([state.profession, ...(isFr ? profProfile.relatedTitlesFr : profProfile.relatedTitlesEn)], 6);
      return {
        step: 'job_titles',
        stepNumber: 2,
        totalSteps,
        assistantMessage: isFr
          ? `${prefix}Parfait pour « ${state.profession} ». Voici des intitulés de postes proches que nos moteurs peuvent cibler. Sélectionnez uniquement ceux que vous validez (ou ajoutez les vôtres) — je n’ajouterai jamais un poste sans votre accord :`
          : `${prefix}Great choice for "${state.profession}". Here are closely related job titles our engines can target. Select only the ones you approve (or type your own) — nothing is added without your confirmation:`,
        inputMode: 'multi_choice',
        options: titles.map((t, idx) => ({ value: t, label: t, recommended: idx < 3 })),
        allowCustomText: true,
        allowSkip: false,
        placeholder: isFr ? 'Ajouter un autre intitulé exact (optionnel)…' : 'Add another exact job title (optional)…',
      };
    }

    case 'experience': {
      const suggested =
        cvContext.yearsExperience >= 10
          ? 'Plus de 10 ans'
          : cvContext.yearsExperience >= 5
            ? '5 à 10 ans'
            : cvContext.yearsExperience >= 2
              ? '2 à 5 ans'
              : cvContext.yearsExperience > 0
                ? 'Moins de 2 ans'
                : 'Débutant';
      const opts = isFr
        ? [
            { value: 'Débutant', label: 'Débutant (premier emploi / sortie d’études)', recommended: suggested === 'Débutant' },
            { value: 'Moins de 2 ans', label: 'Moins de 2 ans', recommended: suggested === 'Moins de 2 ans' },
            { value: '2 à 5 ans', label: '2 à 5 ans', recommended: suggested === '2 à 5 ans' },
            { value: '5 à 10 ans', label: '5 à 10 ans', recommended: suggested === '5 à 10 ans' },
            { value: 'Plus de 10 ans', label: 'Plus de 10 ans (Senior / Direction)', recommended: suggested === 'Plus de 10 ans' },
          ]
        : [
            { value: 'Débutant', label: 'Entry level / Graduate', recommended: suggested === 'Débutant' },
            { value: 'Moins de 2 ans', label: 'Less than 2 years', recommended: suggested === 'Moins de 2 ans' },
            { value: '2 à 5 ans', label: '2 to 5 years', recommended: suggested === '2 à 5 ans' },
            { value: '5 à 10 ans', label: '5 to 10 years', recommended: suggested === '5 à 10 ans' },
            { value: 'Plus de 10 ans', label: '10+ years (Senior / Executive)', recommended: suggested === 'Plus de 10 ans' },
          ];
      return {
        step: 'experience',
        stepNumber: 3,
        totalSteps,
        assistantMessage: isFr
          ? `${prefix}Quel est votre niveau d’expérience actuel dans ce métier ?`
          : `${prefix}What is your current level of experience in this field?`,
        inputMode: 'single_choice',
        options: opts,
        allowCustomText: false,
        allowSkip: false,
      };
    }

    case 'skills': {
      const suggestedSkills = dedupeClean(
        [...cvContext.cvSkills, ...profProfile.defaultSkills],
        12
      );
      return {
        step: 'skills',
        stepNumber: 4,
        totalSteps,
        assistantMessage: isFr
          ? `${prefix}Quelles sont vos compétences principales à mettre en avant pour filtrer les offres ?${
              cvContext.cvSkills.length > 0 ? ' (J’ai pré-identifié celles de votre CV ci-dessous.)' : ''
            }`
          : `${prefix}Which key skills should we prioritize when matching jobs?${
              cvContext.cvSkills.length > 0 ? ' (Pre-suggested from your CV below.)' : ''
            }`,
        inputMode: 'multi_choice',
        options: suggestedSkills.map((sk) => ({
          value: sk,
          label: sk,
          recommended: cvContext.cvSkills.some((c) => normalizeStr(c) === normalizeStr(sk)),
        })),
        allowCustomText: true,
        allowSkip: false,
        placeholder: isFr ? 'Ajouter des compétences séparées par des virgules…' : 'Add skills separated by commas…',
      };
    }

    case 'countries': {
      const countryOptions = [
        ...(cvContext.profileCountries.map((c) => ({ value: c, label: c, recommended: true }))),
        { value: 'France', label: 'France' },
        { value: 'Canada', label: 'Canada' },
        { value: 'Suisse', label: isFr ? 'Suisse' : 'Switzerland' },
        { value: 'Belgique', label: isFr ? 'Belgique' : 'Belgium' },
        { value: 'United States', label: isFr ? 'États-Unis' : 'United States' },
        { value: 'United Kingdom', label: isFr ? 'Royaume-Uni' : 'United Kingdom' },
        { value: 'Germany', label: isFr ? 'Allemagne' : 'Germany' },
        { value: 'International', label: isFr ? 'International / Tous pays' : 'International / Worldwide' },
      ];
      const uniqueOpts = countryOptions.filter(
        (opt, idx, arr) => arr.findIndex((x) => normalizeStr(x.value) === normalizeStr(opt.value)) === idx
      );
      return {
        step: 'countries',
        stepNumber: 5,
        totalSteps,
        assistantMessage: isFr
          ? `${prefix}Dans quel(s) pays souhaitez-vous travailler ? Vous pouvez choisir un pays, plusieurs pays ou l’international.`
          : `${prefix}Which country or countries do you want to work in? Select one, multiple, or International.`,
        inputMode: 'multi_choice',
        options: uniqueOpts.slice(0, 9),
        allowCustomText: true,
        allowSkip: false,
        placeholder: isFr ? 'Autre pays ou ville (ex. Luxembourg, Maroc, Paris)…' : 'Other country or city (e.g., Netherlands, Dubai)…',
      };
    }

    case 'work_mode':
      return {
        step: 'work_mode',
        stepNumber: 6,
        totalSteps,
        assistantMessage: isFr
          ? `${prefix}Quel mode de travail préférez-vous ?`
          : `${prefix}Which work mode do you prefer?`,
        inputMode: 'multi_choice',
        options: isFr
          ? [
              { value: 'Remote', label: 'Télétravail (100% Remote)', recommended: true },
              { value: 'Hybrid', label: 'Hybride', recommended: true },
              { value: 'On-site', label: 'Présentiel sur site' },
            ]
          : [
              { value: 'Remote', label: 'Remote (100%)', recommended: true },
              { value: 'Hybrid', label: 'Hybrid', recommended: true },
              { value: 'On-site', label: 'On-site' },
            ],
        allowCustomText: false,
        allowSkip: false,
      };

    case 'contract_type':
      return {
        step: 'contract_type',
        stepNumber: 7,
        totalSteps,
        assistantMessage: isFr
          ? `${prefix}Quel(s) type(s) de contrat recherchez-vous ?`
          : `${prefix}What contract type(s) are you looking for?`,
        inputMode: 'multi_choice',
        options: isFr
          ? [
              { value: 'Full-time', label: 'CDI / Temps plein', recommended: true },
              { value: 'Contract', label: 'CDD / Mission' },
              { value: 'Freelance', label: 'Freelance / Indépendant' },
              { value: 'Internship', label: 'Stage / Alternance' },
              { value: 'Part-time', label: 'Temps partiel' },
              { value: 'Temporary', label: 'Temporaire / Intérim' },
            ]
          : [
              { value: 'Full-time', label: 'Full-time / Permanent', recommended: true },
              { value: 'Contract', label: 'Fixed-term Contract' },
              { value: 'Freelance', label: 'Freelance / Independent' },
              { value: 'Internship', label: 'Internship' },
              { value: 'Part-time', label: 'Part-time' },
              { value: 'Temporary', label: 'Temporary' },
            ],
        allowCustomText: false,
        allowSkip: false,
      };

    case 'salary':
      return {
        step: 'salary',
        stepNumber: 8,
        totalSteps,
        assistantMessage: isFr
          ? `${prefix}Avez-vous une fourchette de salaire annuel brut souhaitée ? (Optionnel — vous pouvez passer cette étape si vous préférez rester ouvert.)`
          : `${prefix}Do you have a target annual salary range? (Optional — you can skip this step to stay open.)`,
        inputMode: 'salary_range',
        options: isFr
          ? [
              { value: '30000-45000', label: '30 000 – 45 000 / an' },
              { value: '45000-65000', label: '45 000 – 65 000 / an' },
              { value: '65000-90000', label: '65 000 – 90 000 / an' },
              { value: '90000-140000', label: '90 000 – 140 000+ / an' },
            ]
          : [
              { value: '35000-55000', label: '35k – 55k / year' },
              { value: '55000-85000', label: '55k – 85k / year' },
              { value: '85000-120000', label: '85k – 120k / year' },
              { value: '120000-180000', label: '120k – 180k+ / year' },
            ],
        allowCustomText: false,
        allowSkip: true,
      };

    case 'languages': {
      const defaults = dedupeClean([...cvContext.cvLanguages, 'Français', 'Anglais', 'Espagnol', 'Allemand', 'Arabe', 'Portugais'], 8);
      return {
        step: 'languages',
        stepNumber: 9,
        totalSteps,
        assistantMessage: isFr
          ? `${prefix}Quelles langues maîtrisez-vous dans un contexte professionnel ?`
          : `${prefix}Which languages do you speak professionally?`,
        inputMode: 'multi_choice',
        options: defaults.map((l) => ({
          value: l,
          label: l,
          recommended: cvContext.cvLanguages.some((c) => normalizeStr(c) === normalizeStr(l)),
        })),
        allowCustomText: true,
        allowSkip: false,
        placeholder: isFr ? 'Autre langue (ex. Créole, Italien, Néerlandais)…' : 'Other language…',
      };
    }

    case 'visa':
      return {
        step: 'visa',
        stepNumber: 10,
        totalSteps,
        assistantMessage: isFr
          ? `${prefix}Avez-vous besoin d’un parrainage visa / relocalisation internationale pour les pays ciblés ?`
          : `${prefix}Do you require visa sponsorship or international relocation support for your target countries?`,
        inputMode: 'single_choice',
        options: isFr
          ? [
              { value: 'not_needed', label: 'Non, j’ai déjà l’autorisation de travail / télétravail', recommended: true },
              { value: 'preferred', label: 'Préférable mais pas bloquant' },
              { value: 'required', label: 'Oui, parrainage visa indispensable' },
            ]
          : [
              { value: 'not_needed', label: 'No, already authorized to work / remote', recommended: true },
              { value: 'preferred', label: 'Preferred but not mandatory' },
              { value: 'required', label: 'Yes, visa sponsorship is required' },
            ],
        allowCustomText: false,
        allowSkip: false,
      };

    case 'domain_specific': {
      const adaptive = getAdaptiveDomainQuestion(profProfile.domainKey, lang);
      if (adaptive) {
        return {
          step: 'domain_specific',
          stepNumber: 11,
          totalSteps,
          assistantMessage: `${prefix}${adaptive.message}`,
          helperText: adaptive.helper,
          inputMode: 'text_and_chips',
          options: adaptive.options,
          allowCustomText: true,
          allowSkip: true,
          placeholder: isFr ? 'Précisez librement ou passez…' : 'Specify freely or skip…',
        };
      }
      // Fallback straight to exclusions
      return buildQuestionForStep({
        state: { ...state, step: 'exclusions_and_essentials' },
        cvContext,
        lang,
        ackPrefix,
      });
    }

    case 'exclusions_and_essentials':
      return {
        step: 'exclusions_and_essentials',
        stepNumber: totalSteps,
        totalSteps,
        assistantMessage: isFr
          ? `${prefix}Dernière étape : y a-t-il des entreprises à exclure absolument (ex. votre employeur actuel) ? Vous pourrez ensuite relire et ajuster votre Fiche de recherche complète avant de lancer la campagne.`
          : `${prefix}Final step: are there any companies you want to strictly exclude (e.g., your current employer)? Next, you will review your full Professional Search Sheet before launching.`,
        helperText:
          state.excludedCompanies.length > 0
            ? isFr
              ? `Déjà exclues sur votre compte : ${state.excludedCompanies.join(', ')}`
              : `Already excluded on your account: ${state.excludedCompanies.join(', ')}`
            : undefined,
        inputMode: 'text_and_chips',
        options: isFr
          ? [{ value: '__NONE__', label: 'Aucune entreprise supplémentaire à exclure', recommended: true }]
          : [{ value: '__NONE__', label: 'No additional companies to exclude', recommended: true }],
        allowCustomText: true,
        allowSkip: true,
        placeholder: isFr ? 'Ex. Capgemini, Mon Employeur Actuel…' : 'e.g., Current Employer Inc…',
      };

    case 'completed':
    default:
      return {
        step: 'completed',
        stepNumber: totalSteps,
        totalSteps,
        assistantMessage: isFr
          ? `${prefix}Parfait ! Votre Fiche de recherche professionnelle est prête. Vérifiez chaque critère, ajustez les critères essentiels (éliminatoires) et choisissez votre CV avant de lancer le double moteur.`
          : `${prefix}All set! Your Professional Search Sheet is ready. Review every criterion, confirm dealbreakers, and pick your CV version before launching the dual engine.`,
        inputMode: 'summary_ready',
        options: [],
        allowCustomText: false,
        allowSkip: false,
      };
  }
}

export function synthesizeCampaignSearchSheet(params: {
  userId: string;
  state: CampaignAssistantState;
  lang: 'fr' | 'en';
}): CampaignSearchSheet {
  const { state, lang } = params;
  const isFr = lang === 'fr';
  const profProfile = detectProfessionProfile(state.profession, state.skills.join(' '));
  const cleanProfession = clampStr(state.profession || state.jobTitles[0] || (isFr ? 'Recherche ciblée' : 'Targeted Search'), 100);
  const jobTitles = dedupeClean(state.jobTitles.length > 0 ? state.jobTitles : [cleanProfession], 10);
  const countries = dedupeClean(
    state.countries.filter((c) => normalizeStr(c) !== 'international'),
    15
  );
  const workModes = dedupeClean(state.workModes.length > 0 ? state.workModes : ['Remote', 'Hybrid'], 5);
  const contractTypes = dedupeClean(state.contractTypes.length > 0 ? state.contractTypes : ['Full-time'], 6);
  const skills = dedupeClean(state.skills.length > 0 ? state.skills : profProfile.defaultSkills.slice(0, 5), 25);
  const languages = dedupeClean(state.languages.length > 0 ? state.languages : [isFr ? 'Français' : 'English'], 10);
  const sectors = dedupeClean(state.sectors.length > 0 ? state.sectors : profProfile.sectors, 8);

  const essentialCriteria = new Set<string>(state.essentialCriteria || []);
  if (countries.length > 0) essentialCriteria.add('country');
  if (workModes.length === 1) essentialCriteria.add('workMode');
  if (state.visaSponsorshipRequired) essentialCriteria.add('visa');

  const geoLabel = countries.length > 0 ? countries.slice(0, 2).join(' / ') : (isFr ? 'International' : 'International');
  const campaignName = clampStr(`${jobTitles[0] || cleanProfession} · ${geoLabel}`, 140);

  const summaryParts = [
    `${isFr ? 'Métier' : 'Profession'}: ${cleanProfession}`,
    `${isFr ? 'Postes validés' : 'Approved titles'}: ${jobTitles.join(', ')}`,
    state.experienceLevel ? `${isFr ? 'Expérience' : 'Experience'}: ${state.experienceLevel}` : '',
    `${isFr ? 'Zone' : 'Location'}: ${geoLabel} (${workModes.join(', ')})`,
    `${isFr ? 'Contrat' : 'Contract'}: ${contractTypes.join(', ')}`,
    state.salaryMin > 0 ? `${isFr ? 'Salaire cible' : 'Target salary'}: ${state.salaryMin}${state.salaryMax ? `–${state.salaryMax}` : '+'}` : '',
    state.visaSponsorshipRequired ? (isFr ? 'Parrainage visa indispensable' : 'Visa sponsorship required') : '',
    state.domainSpecificAnswer ? `${isFr ? 'Spécificité métier' : 'Domain note'}: ${state.domainSpecificAnswer}` : '',
  ].filter(Boolean);

  return {
    name: campaignName,
    professions: [cleanProfession],
    jobTitles,
    sectors,
    skills,
    countries,
    cities: dedupeClean(state.cities || [], 15),
    workModes,
    contractTypes,
    salaryMin: Math.max(0, Number(state.salaryMin) || 0),
    salaryMax: Math.max(0, Number(state.salaryMax) || 0),
    experienceLevel: state.experienceLevel || '2 à 5 ans',
    languages,
    essentialCriteria: Array.from(essentialCriteria),
    visaSponsorshipRequired: Boolean(state.visaSponsorshipRequired),
    excludedCompanies: dedupeClean(state.excludedCompanies || [], 100),
    minMatchScore: 70,
    cvVersionId: state.cvVersionId || '',
    cvVersionName: state.cvVersionName || '',
    conversationSummary: clampStr(summaryParts.join(' · '), 1000),
  };
}

export async function processCampaignAssistantTurn(params: {
  userId: string;
  state?: Partial<CampaignAssistantState> | null;
  answer?: {
    text?: string;
    selected?: string[];
    salaryMin?: number;
    salaryMax?: number;
    skipped?: boolean;
  } | null;
  lang?: 'fr' | 'en';
}): Promise<{
  state: CampaignAssistantState;
  question: CampaignAssistantQuestion;
  searchSheet: CampaignSearchSheet | null;
}> {
  const lang: 'fr' | 'en' = params.lang === 'en' ? 'en' : 'fr';
  const isFr = lang === 'fr';
  const init = createInitialAssistantState(params.userId);
  const state: CampaignAssistantState = {
    ...init.state,
    ...(params.state || {}),
  };

  // Initial turn (no user answer yet)
  if (!params.answer) {
    const question = buildQuestionForStep({
      state,
      cvContext: init.cvContext,
      lang,
    });
    return { state, question, searchSheet: null };
  }

  const ans = params.answer;
  const selected = Array.isArray(ans.selected) ? ans.selected.map((s) => String(s).trim()).filter(Boolean) : [];
  const customList = parseListAnswer(ans.text);
  const combined = dedupeClean([...selected, ...customList], 25);
  let ack = '';

  switch (state.step) {
    case 'profession': {
      const chosen = clampStr(combined[0] || ans.text?.trim() || init.cvContext.cvHeadline || '', 120);
      if (!chosen) {
        return {
          state,
          question: buildQuestionForStep({
            state,
            cvContext: init.cvContext,
            lang,
            ackPrefix: isFr ? 'Indiquez ou choisissez votre métier principal pour continuer.' : 'Please select or type your main profession to continue.',
          }),
          searchSheet: null,
        };
      }
      state.profession = chosen;
      const profProfile = detectProfessionProfile(chosen, `${init.cvContext.cvHeadline} ${init.cvContext.cvSkills.join(' ')}`);
      state.sectors = profProfile.sectors;
      state.proposedTitles = await proposeRelatedJobTitlesWithAi({
        userId: params.userId,
        profession: chosen,
        cvHeadline: init.cvContext.cvHeadline,
        cvSkills: init.cvContext.cvSkills,
        lang,
        fallbackTitles: isFr ? profProfile.relatedTitlesFr : profProfile.relatedTitlesEn,
      });
      state.step = 'job_titles';
      break;
    }

    case 'job_titles': {
      const approved = dedupeClean(combined.length > 0 ? combined : [state.profession], 10);
      state.jobTitles = approved;
      ack = isFr
        ? `Postes validés : ${approved.join(', ')}.`
        : `Approved job titles: ${approved.join(', ')}.`;
      state.step = 'experience';
      break;
    }

    case 'experience': {
      const exp = clampStr(combined[0] || '2 à 5 ans', 80);
      state.experienceLevel = exp;
      ack = isFr ? `Expérience enregistrée : ${exp}.` : `Experience saved: ${exp}.`;
      state.step = 'skills';
      break;
    }

    case 'skills': {
      const sk = dedupeClean(combined.length > 0 ? combined : init.cvContext.cvSkills, 25);
      state.skills = sk;
      ack = sk.length > 0
        ? isFr
          ? `${sk.length} compétence(s) clé(s) retenue(s).`
          : `${sk.length} core skill(s) saved.`
        : '';
      state.step = 'countries';
      break;
    }

    case 'countries': {
      const picked = combined.length > 0 ? combined : ['International'];
      const hasInternational = picked.some((p) => normalizeStr(p).includes('international') || normalizeStr(p).includes('worldwide'));
      state.countries = hasInternational
        ? picked.filter((p) => !normalizeStr(p).includes('international') && !normalizeStr(p).includes('worldwide'))
        : picked;
      ack = isFr
        ? `Zone ciblée : ${state.countries.length > 0 ? state.countries.join(', ') : 'International'}.`
        : `Target region: ${state.countries.length > 0 ? state.countries.join(', ') : 'International'}.`;
      state.step = 'work_mode';
      break;
    }

    case 'work_mode': {
      const modes = combined.filter((m) => ['Remote', 'Hybrid', 'On-site'].includes(m));
      state.workModes = modes.length > 0 ? modes : ['Remote', 'Hybrid'];
      ack = isFr ? `Mode de travail : ${state.workModes.join(', ')}.` : `Work mode: ${state.workModes.join(', ')}.`;
      state.step = 'contract_type';
      break;
    }

    case 'contract_type': {
      state.contractTypes = combined.length > 0 ? combined : ['Full-time'];
      ack = isFr ? `Contrat : ${state.contractTypes.join(', ')}.` : `Contract: ${state.contractTypes.join(', ')}.`;
      state.step = 'salary';
      break;
    }

    case 'salary': {
      if (!ans.skipped) {
        if (typeof ans.salaryMin === 'number' && ans.salaryMin > 0) {
          state.salaryMin = Math.round(ans.salaryMin);
          state.salaryMax = typeof ans.salaryMax === 'number' && ans.salaryMax >= ans.salaryMin ? Math.round(ans.salaryMax) : 0;
        } else if (selected[0] && /^\d+-\d+$/.test(selected[0])) {
          const [lo, hi] = selected[0].split('-').map(Number);
          state.salaryMin = lo || 0;
          state.salaryMax = hi || 0;
        }
      }
      ack = state.salaryMin > 0
        ? isFr
          ? `Fourchette salariale notée (${state.salaryMin.toLocaleString('fr-FR')}${state.salaryMax ? ` – ${state.salaryMax.toLocaleString('fr-FR')}` : '+'}).`
          : `Target salary saved (${state.salaryMin.toLocaleString('en-US')}${state.salaryMax ? ` – ${state.salaryMax.toLocaleString('en-US')}` : '+'}).`
        : isFr
          ? 'Aucun filtre salarial strict appliqué.'
          : 'No strict salary filter applied.';
      state.step = 'languages';
      break;
    }

    case 'languages': {
      state.languages = combined.length > 0 ? combined : [isFr ? 'Français' : 'English'];
      ack = isFr ? `Langues : ${state.languages.join(', ')}.` : `Languages: ${state.languages.join(', ')}.`;
      state.step = 'visa';
      break;
    }

    case 'visa': {
      const pref = selected[0] || ans.text?.trim() || 'not_needed';
      state.visaPreference = pref === 'required' || pref === 'preferred' ? pref : 'not_needed';
      state.visaSponsorshipRequired = state.visaPreference === 'required';
      const profProfile = detectProfessionProfile(state.profession, state.skills.join(' '));
      const adaptive = getAdaptiveDomainQuestion(profProfile.domainKey, lang);
      if (adaptive) {
        state.domainSpecificKey = adaptive.key;
        state.step = 'domain_specific';
      } else {
        state.step = 'exclusions_and_essentials';
      }
      break;
    }

    case 'domain_specific': {
      if (!ans.skipped && combined.length > 0) {
        state.domainSpecificAnswer = combined.join(', ');
      }
      state.step = 'exclusions_and_essentials';
      break;
    }

    case 'exclusions_and_essentials': {
      if (!ans.skipped) {
        const extraExclusions = combined.filter((v) => v !== '__NONE__');
        state.excludedCompanies = dedupeClean([...state.excludedCompanies, ...extraExclusions], 100);
      }
      state.step = 'completed';
      break;
    }

    case 'completed':
      break;
  }

  const question = buildQuestionForStep({
    state,
    cvContext: init.cvContext,
    lang,
    ackPrefix: ack,
  });

  const searchSheet =
    state.step === 'completed'
      ? synthesizeCampaignSearchSheet({ userId: params.userId, state, lang })
      : null;

  return { state, question, searchSheet };
}
