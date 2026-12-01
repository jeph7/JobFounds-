import crypto from 'node:crypto';
import { GoogleGenAI, Type } from '@google/genai';
import {
  type AutoApplyRunRecord,
  type AutoApplySettingsRecord,
  buildExcludedCompanyMatcher,
  createAutoApplyRun,
  createNotification,
  getAutoApplySettings,
  getUserWorkspaceData,
  hasUserAppliedToOffer,
  listAllActiveCareerJobs,
  listCompanies,
  listHrContacts,
  listOpenEmployerJobs,
  upsertAutoApplySettings,
  upsertProfileAnalysis,
  writeAuditLog,
} from './serverEngineDb.ts';
import {
  DuplicateApplicationError,
  detectScamRedFlags,
  submitRealApplication,
} from './serverApplicationEngine.ts';
import { getUserEntitlements } from './serverBillingEngine.ts';
import { fetchAggregatedLiveJobFeeds } from './serverJobFeeds.ts';
import { getResendConfigStatus } from './serverWorkerEngine.ts';
import { type VerifiedAuthUser, clampStr, sanitizeHttpUrl } from './serverSecurity.ts';

const MODEL = 'gemini-4-hydrogen';

export interface ProfileCompletenessField {
  key: string;
  section: 'professional' | 'education' | 'languages' | 'preferences' | 'motivations';
  labelFr: string;
  labelEn: string;
  required: boolean;
  filled: boolean;
}

export interface ProfileCompletenessReport {
  completionPercent: number;
  mandatoryTotal: number;
  mandatoryFilled: number;
  optionalTotal: number;
  optionalFilled: number;
  isMandatoryComplete: boolean;
  completionMessageFr: string;
  completionMessageEn: string;
  missingMandatoryKeys: string[];
  missingOptionalKeys: string[];
  fields: ProfileCompletenessField[];
}

export interface ProfileAnalysisResult {
  analyzedAt: string;
  aiEnriched: boolean;
  completeness: ProfileCompletenessReport;
  cvAssessment: string;
  experienceSummary: string;
  identifiedSkills: string[];
  educationAndLanguagesSummary: string;
  compatibleSectors: string[];
  mobilityAndAuthorizationAssessment: string;
  preferencesAndMotivationsSummary: string;
  matchingProfile: {
    targetRole: string;
    seniorityLevel: string;
    coreSkills: string[];
    languages: string[];
    preferredCountries: string[];
    workModes: string[];
    contractTypes: string[];
    workAuthorization: string;
    availability: string;
    minSalaryAnnualUsd: number;
    nineCriteriaWeights: Array<{ criterion: string; status: 'strong' | 'partial' | 'missing'; note: string }>;
  };
  recommendations: string[];
}

function hasText(val: unknown): boolean {
  return typeof val === 'string' && val.trim().length > 0;
}

function hasList(val: unknown): boolean {
  return Array.isArray(val) && val.some((item) => {
    if (typeof item === 'string') return item.trim().length > 0;
    if (item && typeof item === 'object') {
      return Object.values(item).some((v) => typeof v === 'string' && v.trim().length > 0);
    }
    return false;
  });
}

/**
 * Evaluates all Mandatory vs Optional professional profile fields on the server.
 */
export function evaluateProfileCompleteness(profile: Record<string, any> | null | undefined): ProfileCompletenessReport {
  const p = profile && typeof profile === 'object' ? profile : {};
  const fields: ProfileCompletenessField[] = [
    // Informations professionnelles
    {
      key: 'currentTitle',
      section: 'professional',
      labelFr: 'Poste actuel ou dernier poste occupé',
      labelEn: 'Current or last job title',
      required: true,
      filled: hasText(p.currentTitle),
    },
    {
      key: 'targetRole',
      section: 'professional',
      labelFr: 'Métier recherché',
      labelEn: 'Target role',
      required: true,
      filled: hasText(p.targetRole) || hasText(p.currentTitle),
    },
    {
      key: 'targetSectors',
      section: 'professional',
      labelFr: 'Secteurs d’activité souhaités',
      labelEn: 'Target industries',
      required: true,
      filled: hasList(p.targetSectors),
    },
    {
      key: 'yearsExperience',
      section: 'professional',
      labelFr: 'Nombre d’années d’expérience',
      labelEn: 'Years of experience',
      required: true,
      filled: typeof p.yearsExperience === 'number' && Number.isFinite(p.yearsExperience) && p.yearsExperience >= 0,
    },
    {
      key: 'skills',
      section: 'professional',
      labelFr: 'Compétences techniques et professionnelles',
      labelEn: 'Technical and professional skills',
      required: true,
      filled: hasList(p.skills),
    },
    {
      key: 'previousExperiencesSummary',
      section: 'professional',
      labelFr: 'Expériences professionnelles précédentes',
      labelEn: 'Previous work experiences',
      required: false,
      filled: hasText(p.previousExperiencesSummary),
    },
    {
      key: 'responsibilities',
      section: 'professional',
      labelFr: 'Responsabilités exercées',
      labelEn: 'Key responsibilities held',
      required: false,
      filled: hasText(p.responsibilities),
    },
    // Formation
    {
      key: 'highestDegree',
      section: 'education',
      labelFr: 'Niveau d’études et diplômes obtenus',
      labelEn: 'Education level and degrees obtained',
      required: true,
      filled: hasText(p.highestDegree) || hasText(p.educationLevel),
    },
    {
      key: 'institutions',
      section: 'education',
      labelFr: 'Établissements fréquentés',
      labelEn: 'Institutions attended',
      required: false,
      filled: hasList(p.institutions) || hasText(p.institutions),
    },
    {
      key: 'certifications',
      section: 'education',
      labelFr: 'Certifications',
      labelEn: 'Certifications',
      required: false,
      filled: hasList(p.certifications),
    },
    {
      key: 'complementaryTraining',
      section: 'education',
      labelFr: 'Formations complémentaires',
      labelEn: 'Complementary training',
      required: false,
      filled: hasText(p.complementaryTraining),
    },
    // Langues
    {
      key: 'languages',
      section: 'languages',
      labelFr: 'Langues parlées et niveau de maîtrise',
      labelEn: 'Languages spoken and proficiency',
      required: true,
      filled: hasList(p.languageProficiencies) || hasList(p.languages),
    },
    // Préférences professionnelles
    {
      key: 'preferredCountries',
      section: 'preferences',
      labelFr: 'Pays dans lesquels vous souhaitez travailler',
      labelEn: 'Preferred countries to work in',
      required: true,
      filled: hasList(p.preferredCountries),
    },
    {
      key: 'preferredWorkModes',
      section: 'preferences',
      labelFr: 'Mode de travail (présentiel, hybride, télétravail)',
      labelEn: 'Work mode (on-site, hybrid, remote)',
      required: true,
      filled: hasList(p.preferredWorkModes),
    },
    {
      key: 'contractTypes',
      section: 'preferences',
      labelFr: 'Types de contrats recherchés',
      labelEn: 'Desired contract types',
      required: true,
      filled: hasList(p.contractTypes),
    },
    {
      key: 'availability',
      section: 'preferences',
      labelFr: 'Disponibilité',
      labelEn: 'Availability',
      required: true,
      filled: hasText(p.availability),
    },
    {
      key: 'workAuthorization',
      section: 'preferences',
      labelFr: 'Mobilité internationale et autorisation de travail',
      labelEn: 'International mobility and work authorization',
      required: true,
      filled: hasText(p.workAuthorization),
    },
    {
      key: 'minSalaryAnnualUsd',
      section: 'preferences',
      labelFr: 'Salaire minimum souhaité',
      labelEn: 'Minimum desired salary',
      required: false,
      filled: typeof p.minSalaryAnnualUsd === 'number' && p.minSalaryAnnualUsd > 0,
    },
    // Motivations et intérêts
    {
      key: 'motivations',
      section: 'motivations',
      labelFr: 'Motivations professionnelles',
      labelEn: 'Professional motivations',
      required: false,
      filled: hasText(p.motivations),
    },
    {
      key: 'careerGoals',
      section: 'motivations',
      labelFr: 'Objectifs de carrière',
      labelEn: 'Career goals',
      required: false,
      filled: hasText(p.careerGoals),
    },
    {
      key: 'interests',
      section: 'motivations',
      labelFr: 'Domaines d’intérêt',
      labelEn: 'Areas of interest',
      required: false,
      filled: hasList(p.interests) || hasText(p.interests),
    },
    {
      key: 'preferredCompanyTypes',
      section: 'motivations',
      labelFr: 'Types d’entreprises recherchés',
      labelEn: 'Preferred company types',
      required: false,
      filled: hasList(p.preferredCompanyTypes) || hasText(p.preferredCompanyTypes),
    },
    {
      key: 'desiredWorkEnvironment',
      section: 'motivations',
      labelFr: 'Environnement de travail souhaité',
      labelEn: 'Desired work environment',
      required: false,
      filled: hasText(p.desiredWorkEnvironment),
    },
  ];

  const mandatoryFields = fields.filter((f) => f.required);
  const optionalFields = fields.filter((f) => !f.required);
  const mandatoryFilled = mandatoryFields.filter((f) => f.filled).length;
  const optionalFilled = optionalFields.filter((f) => f.filled).length;

  // Weight mandatory fields as 80% and optional fields as 20% so hitting all mandatory fields shows >= 80%
  // and clearly declares completion of mandatory profile.
  const mandatoryRatio = mandatoryFields.length ? mandatoryFilled / mandatoryFields.length : 1;
  const optionalRatio = optionalFields.length ? optionalFilled / optionalFields.length : 1;
  const completionPercent = Math.round(mandatoryRatio * 80 + optionalRatio * 20);
  const isMandatoryComplete = mandatoryFilled === mandatoryFields.length;

  return {
    completionPercent,
    mandatoryTotal: mandatoryFields.length,
    mandatoryFilled,
    optionalTotal: optionalFields.length,
    optionalFilled,
    isMandatoryComplete,
    completionMessageFr: isMandatoryComplete
      ? 'Votre profil professionnel est complet.'
      : `Complétez les ${mandatoryFields.length - mandatoryFilled} champ(s) obligatoire(s) restant(s).`,
    completionMessageEn: isMandatoryComplete
      ? 'Your professional profile is complete.'
      : `Complete the remaining ${mandatoryFields.length - mandatoryFilled} mandatory field(s).`,
    missingMandatoryKeys: mandatoryFields.filter((f) => !f.filled).map((f) => f.key),
    missingOptionalKeys: optionalFields.filter((f) => !f.filled).map((f) => f.key),
    fields,
  };
}

function getAiClientOrNull(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'JOBFOUNDS/1.0',
      },
    },
  });
}

function parseJsonSafe<T>(raw: string | undefined): T | null {
  const txt = (raw || '').trim();
  if (!txt) return null;
  try {
    return JSON.parse(txt) as T;
  } catch {
    const m = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (m?.[1]) {
      try {
        return JSON.parse(m[1].trim()) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Automatic 8-dimension professional profile analysis & 9-criteria matching profile construction.
 * Works deterministically for every completed profile and enriches deeply with Gemini when allowed (Premium) and configured.
 */
export async function analyzeCandidateProfile(params: {
  uid: string;
  profile: Record<string, any>;
  cv?: Record<string, any> | null;
  lang?: string;
  allowDeepAi?: boolean;
}): Promise<ProfileAnalysisResult> {
  const p = params.profile || {};
  const cv = params.cv || null;
  const completeness = evaluateProfileCompleteness(p);

  const yearsExp = typeof p.yearsExperience === 'number' ? p.yearsExperience : 0;
  const seniorityLevel =
    yearsExp >= 8
      ? 'Senior / Direction'
      : yearsExp >= 4
        ? 'Confirmé / Senior'
        : yearsExp >= 2
          ? 'Intermédiaire'
          : 'Junior / Débutant';

  const skills = Array.from(
    new Set([
      ...(Array.isArray(p.skills) ? p.skills : []),
      ...(Array.isArray(cv?.skills) ? cv.skills : []),
    ].map((s) => clampStr(s, 60)).filter(Boolean))
  ).slice(0, 30);

  const languages = Array.isArray(p.languageProficiencies) && p.languageProficiencies.length > 0
    ? p.languageProficiencies.map((lp: any) =>
        lp?.level ? `${clampStr(lp.language, 40)} (${clampStr(lp.level, 30)})` : clampStr(lp.language, 40)
      )
    : Array.isArray(p.languages)
      ? p.languages.map((l: any) => clampStr(l, 40)).filter(Boolean)
      : [];

  const targetSectors = Array.isArray(p.targetSectors)
    ? p.targetSectors.map((s: any) => clampStr(s, 60)).filter(Boolean)
    : [];
  const preferredCountries = Array.isArray(p.preferredCountries)
    ? p.preferredCountries.map((s: any) => clampStr(s, 60)).filter(Boolean)
    : [];
  const workModes = Array.isArray(p.preferredWorkModes)
    ? p.preferredWorkModes.map((s: any) => clampStr(s, 30)).filter(Boolean)
    : [];
  const contractTypes = Array.isArray(p.contractTypes)
    ? p.contractTypes.map((s: any) => clampStr(s, 30)).filter(Boolean)
    : [];

  const targetRole = clampStr(p.targetRole || p.currentTitle || cv?.headline || 'Poste à préciser', 140);
  const workAuth = clampStr(p.workAuthorization || '', 160);
  const availability = clampStr(p.availability || '', 100);
  const minSalary = typeof p.minSalaryAnnualUsd === 'number' ? p.minSalaryAnnualUsd : 0;

  const cvExperienceCount = Array.isArray(cv?.experiences) ? cv.experiences.length : 0;
  const cvEducationCount = Array.isArray(cv?.education) ? cv.education.length : 0;

  const nineCriteriaWeights: ProfileAnalysisResult['matchingProfile']['nineCriteriaWeights'] = [
    {
      criterion: 'Compétences',
      status: skills.length >= 4 ? 'strong' : skills.length > 0 ? 'partial' : 'missing',
      note: skills.length ? `${skills.length} compétence(s) vérifiée(s) : ${skills.slice(0, 5).join(', ')}` : 'Ajoutez vos compétences clés',
    },
    {
      criterion: 'Expérience professionnelle',
      status: hasText(p.currentTitle) && yearsExp >= 0 ? 'strong' : 'missing',
      note: `${yearsExp} an(s) d’expérience — ${clampStr(p.currentTitle || targetRole, 90)}`,
    },
    {
      criterion: 'Formation et diplômes',
      status: hasText(p.highestDegree) || hasText(p.educationLevel) ? 'strong' : 'missing',
      note: clampStr(p.highestDegree || p.educationLevel || 'Diplôme non renseigné', 120),
    },
    {
      criterion: 'Langues',
      status: languages.length >= 2 ? 'strong' : languages.length === 1 ? 'partial' : 'missing',
      note: languages.length ? languages.join(', ') : 'Aucune langue renseignée',
    },
    {
      criterion: 'Localisation et mobilité',
      status: preferredCountries.length > 0 && workModes.length > 0 ? 'strong' : 'partial',
      note: `${preferredCountries.join(', ') || 'Pays non défini'} · ${workModes.join('/') || 'Mode non défini'}${p.relocationReady ? ' · Mobilité internationale ouverte' : ''}`,
    },
    {
      criterion: 'Autorisation de travail et visa',
      status: workAuth ? 'strong' : 'missing',
      note: workAuth || 'Statut d’autorisation de travail à préciser',
    },
    {
      criterion: 'Disponibilité',
      status: availability ? 'strong' : 'missing',
      note: availability || 'Disponibilité à renseigner',
    },
    {
      criterion: 'Prétentions salariales',
      status: minSalary > 0 ? 'strong' : 'partial',
      note: minSalary > 0 ? `Seuil minimum : ${minSalary.toLocaleString('fr-FR')} $/an` : 'Facultatif — aucun seuil restrictif défini',
    },
    {
      criterion: 'Fiabilité des sources d’offres',
      status: 'strong',
      note: 'Priorité aux offres vérifiées (ATS officiels, employeurs directs JOBFOUNDS et flux publics contrôlés)',
    },
  ];

  let result: ProfileAnalysisResult = {
    analyzedAt: new Date().toISOString(),
    aiEnriched: false,
    completeness,
    cvAssessment: cv
      ? `CV structuré détecté (« ${clampStr(cv.versionName || cv.fullName || 'CV principal', 80)} ») avec ${cvExperienceCount} expérience(s), ${cvEducationCount} formation(s) et ${skills.length} compétence(s).`
      : 'Aucun fichier CV importé pour le moment : l’analyse s’appuie sur les données réelles de votre profil professionnel.',
    experienceSummary: `${seniorityLevel} (${yearsExp} an(s) d’expérience) — poste actuel/récent : ${clampStr(p.currentTitle || 'non précisé', 100)}, poste visé : ${targetRole}.`,
    identifiedSkills: skills,
    educationAndLanguagesSummary: `Formation : ${clampStr(p.highestDegree || p.educationLevel || 'Non renseignée', 120)}${hasList(p.certifications) ? ` · Certifications : ${(p.certifications as string[]).slice(0, 4).join(', ')}` : ''}. Langues : ${languages.join(', ') || 'Non renseignées'}.`,
    compatibleSectors: targetSectors.length > 0 ? targetSectors : ['À définir selon votre métier visé'],
    mobilityAndAuthorizationAssessment: `Pays ciblés : ${preferredCountries.join(', ') || 'Non renseignés'} · Modes : ${workModes.join(', ') || 'Non renseignés'} · Autorisation de travail : ${workAuth || 'Non renseignée'}.`,
    preferencesAndMotivationsSummary: [
      contractTypes.length ? `Contrats : ${contractTypes.join(', ')}` : '',
      availability ? `Disponibilité : ${availability}` : '',
      hasText(p.careerGoals) ? `Objectifs : ${clampStr(p.careerGoals, 180)}` : '',
      hasText(p.motivations) ? `Motivations : ${clampStr(p.motivations, 180)}` : '',
    ]
      .filter(Boolean)
      .join(' · ') || 'Préférences de base enregistrées ; vous pouvez compléter vos motivations facultatives à tout moment.',
    matchingProfile: {
      targetRole,
      seniorityLevel,
      coreSkills: skills.slice(0, 15),
      languages,
      preferredCountries,
      workModes,
      contractTypes,
      workAuthorization: workAuth,
      availability,
      minSalaryAnnualUsd: minSalary,
      nineCriteriaWeights,
    },
    recommendations: [
      ...(skills.length < 5 ? ['Ajoutez 5 à 10 compétences techniques ou métier exactes issues de votre expérience réelle pour affiner le matching.'] : []),
      ...(!hasText(p.careerGoals) ? ['Précisez vos objectifs de carrière et types d’entreprises souhaités (facultatif) pour prioriser les meilleures opportunités.'] : []),
      ...(workAuth ? [] : ['Indiquez clairement votre autorisation de travail ou besoin de visa pour éviter les candidatures non éligibles.']),
      'Les candidatures automatiques et recommandations utiliseront exclusivement vos informations vérifiées sans rien inventer.',
    ],
  };

  // Optional deep AI synthesis for Premium users when GEMINI_API_KEY is configured
  const ai = params.allowDeepAi ? getAiClientOrNull() : null;
  if (ai && completeness.mandatoryFilled >= 4) {
    try {
      const outputLang = params.lang === 'fr' ? 'French' : 'English';
      const response = await ai.models.generateContent({
        model: MODEL,
        contents: `Analyze this real candidate profile and CV strictly without inventing any skill, degree, or employer. Respond in ${outputLang}.
Provide concise, actionable, factual assessments for all 8 dimensions of the candidate's professional profile.

PROFILE:
${JSON.stringify(p).slice(0, 6000)}

CV:
${JSON.stringify(cv || {}).slice(0, 6000)}`,
        config: {
          systemInstruction:
            'You are a strict executive career analyst for JOBFOUNDS. Never fabricate skills, diplomas, or employers. Keep each field concise (1-3 factual sentences).',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              cvAssessment: { type: Type.STRING },
              experienceSummary: { type: Type.STRING },
              educationAndLanguagesSummary: { type: Type.STRING },
              compatibleSectors: { type: Type.ARRAY, items: { type: Type.STRING } },
              mobilityAndAuthorizationAssessment: { type: Type.STRING },
              preferencesAndMotivationsSummary: { type: Type.STRING },
              recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'cvAssessment',
              'experienceSummary',
              'educationAndLanguagesSummary',
              'compatibleSectors',
              'mobilityAndAuthorizationAssessment',
              'preferencesAndMotivationsSummary',
              'recommendations',
            ],
          },
        },
      });
      const parsed = parseJsonSafe<any>(response.text);
      if (parsed) {
        result = {
          ...result,
          aiEnriched: true,
          cvAssessment: clampStr(parsed.cvAssessment, 500) || result.cvAssessment,
          experienceSummary: clampStr(parsed.experienceSummary, 500) || result.experienceSummary,
          educationAndLanguagesSummary:
            clampStr(parsed.educationAndLanguagesSummary, 500) || result.educationAndLanguagesSummary,
          compatibleSectors:
            Array.isArray(parsed.compatibleSectors) && parsed.compatibleSectors.length > 0
              ? parsed.compatibleSectors.map((s: any) => clampStr(s, 60)).filter(Boolean).slice(0, 8)
              : result.compatibleSectors,
          mobilityAndAuthorizationAssessment:
            clampStr(parsed.mobilityAndAuthorizationAssessment, 500) ||
            result.mobilityAndAuthorizationAssessment,
          preferencesAndMotivationsSummary:
            clampStr(parsed.preferencesAndMotivationsSummary, 500) ||
            result.preferencesAndMotivationsSummary,
          recommendations:
            Array.isArray(parsed.recommendations) && parsed.recommendations.length > 0
              ? parsed.recommendations.map((s: any) => clampStr(s, 260)).filter(Boolean).slice(0, 6)
              : result.recommendations,
        };
      }
    } catch {
      // Keep deterministic analysis intact if Gemini is temporarily unavailable
    }
  }

  const profileHash = crypto
    .createHash('sha256')
    .update(JSON.stringify({ p, cvTitle: cv?.headline, cvSkills: cv?.skills }))
    .digest('hex')
    .slice(0, 24);

  upsertProfileAnalysis({
    uid: params.uid,
    profileHash,
    analysis: result,
    completionPercent: completeness.completionPercent,
    mandatoryComplete: completeness.isMandatoryComplete,
  });

  return result;
}

// =============================================================================
// 9-CRITERIA COMPATIBILITY SCORING & HONEST AUTO-APPLY BATCH ENGINE
// =============================================================================

interface NormalizedCandidateOffer {
  id: string;
  companyId?: string;
  recruiterId?: string;
  companyName: string;
  roleTitle: string;
  country: string;
  city: string;
  workMode: 'Remote' | 'Hybrid' | 'On-site';
  contractType: string;
  experienceLevel: string;
  degreeRequired: string;
  salaryRange: string;
  salaryMinAnnualUsd?: number;
  languages: string[];
  skills: string[];
  description: string;
  publishedDate: string;
  applicationDeadline?: string;
  officialUrl: string;
  sourceName: string;
  verificationStatus: 'Verified' | 'Partially Verified' | 'Unverified';
  visaSponsorship?: string;
  channel: 'jobfounds_direct' | 'resend_email' | 'official_portal';
  recipientEmail?: string;
}

function normalizeTokenList(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  return items.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean);
}

function normalizeLang(raw: string): string {
  const t = raw.toLowerCase();
  if (/fr|fran[cç]ais|french/.test(t)) return 'french';
  if (/en|anglais|english/.test(t)) return 'english';
  if (/es|espagnol|spanish/.test(t)) return 'spanish';
  if (/de|allemand|german/.test(t)) return 'german';
  if (/pt|portugais|portuguese/.test(t)) return 'portuguese';
  if (/ar|arabe|arabic/.test(t)) return 'arabic';
  if (/ht|cr[eé]ole|creole/.test(t)) return 'creole';
  return t.split(/[\s(-]/)[0] || t;
}

function scoreOfferAgainstNineCriteria(
  profile: Record<string, any>,
  offer: NormalizedCandidateOffer
): {
  score: number;
  eligible: boolean;
  blockReason: string;
  matchedSkills: string[];
  breakdown: Record<string, number>;
} {
  const candSkills = normalizeTokenList(profile.skills);
  const offerSkills = normalizeTokenList(offer.skills);
  const combinedOfferText = `${offer.roleTitle} ${offer.description} ${offerSkills.join(' ')}`.toLowerCase();
  const targetRoleWords = `${profile.targetRole || ''} ${profile.currentTitle || ''}`
    .toLowerCase()
    .split(/[^a-z0-9+#]+/)
    .filter((w) => w.length >= 3);

  // 1. Skills
  const matchedSkills = offerSkills.filter((os) =>
    candSkills.some((cs) => cs === os || cs.includes(os) || os.includes(cs))
  );
  const textMatchedSkills = candSkills.filter((cs) => cs.length >= 2 && combinedOfferText.includes(cs));
  const uniqueMatched = Array.from(new Set([...matchedSkills, ...textMatchedSkills]));
  const skillsScore =
    offerSkills.length > 0
      ? Math.min(100, Math.round((uniqueMatched.length / Math.min(offerSkills.length, 5)) * 100))
      : uniqueMatched.length > 0
        ? Math.min(95, 50 + uniqueMatched.length * 15)
        : 45;

  // 2. Experience & Role alignment
  const yearsExp = typeof profile.yearsExperience === 'number' ? profile.yearsExperience : 0;
  const titleHits = targetRoleWords.filter((w) => combinedOfferText.includes(w)).length;
  const isSeniorOffer = /\b(senior|staff|lead|principal|director|head of|vp|architect)\b/i.test(
    `${offer.roleTitle} ${offer.experienceLevel}`
  );
  const isJuniorOffer = /\b(junior|entry|intern|stage|graduate)\b/i.test(
    `${offer.roleTitle} ${offer.experienceLevel}`
  );
  let expScore = 50 + titleHits * 18;
  if (isSeniorOffer) expScore += yearsExp >= 5 ? 18 : yearsExp >= 3 ? 4 : -22;
  else if (isJuniorOffer) expScore += yearsExp <= 3 ? 16 : 6;
  else if (yearsExp >= 2) expScore += 14;
  expScore = Math.max(15, Math.min(100, expScore));

  // 3. Education
  const degLow = `${profile.highestDegree || ''} ${profile.educationLevel || ''}`.toLowerCase();
  const reqDegLow = (offer.degreeRequired || '').toLowerCase();
  let educationScore = 80;
  if (/phd|doctorat/.test(reqDegLow) && !/phd|doctorat/.test(degLow)) {
    educationScore = 40;
  } else if (/master|bac\+5|mba|ing[eé]nieur/.test(reqDegLow) && !/master|bac\+5|mba|ing[eé]nieur|phd|doctorat/.test(degLow)) {
    educationScore = 58;
  } else if (degLow) {
    educationScore = 92;
  }

  // 4. Languages
  const candLangsRaw = [
    ...(Array.isArray(profile.languages) ? profile.languages : []),
    ...(Array.isArray(profile.languageProficiencies)
      ? profile.languageProficiencies.map((l: any) => l?.language)
      : []),
  ];
  const candLangs = Array.from(new Set(normalizeTokenList(candLangsRaw).map(normalizeLang)));
  const offerLangs = Array.from(new Set(normalizeTokenList(offer.languages).map(normalizeLang)));
  let languagesScore = 78;
  if (offerLangs.length > 0 && candLangs.length > 0) {
    const matchedL = offerLangs.filter((l) => candLangs.includes(l));
    if (matchedL.length === offerLangs.length) languagesScore = 98;
    else if (matchedL.length > 0) languagesScore = 82;
    else languagesScore = 30;
  }

  // 5. Location, Mobility & Work Mode
  const candCountries = normalizeTokenList(profile.preferredCountries);
  const candModes = normalizeTokenList(profile.preferredWorkModes);
  const offerCountryLow = (offer.country || '').toLowerCase();
  const offerModeLow = (offer.workMode || '').toLowerCase();
  const modeMatch = candModes.length === 0 || candModes.includes(offerModeLow);
  const countryMatch =
    candCountries.length === 0 ||
    offerCountryLow.includes('international') ||
    offerCountryLow.includes('worldwide') ||
    candCountries.some((c) => offerCountryLow.includes(c) || c.includes(offerCountryLow));

  let locationScore = 70;
  if (offerModeLow === 'remote' && modeMatch) {
    locationScore = countryMatch ? 98 : 88;
  } else if (countryMatch && modeMatch) {
    locationScore = 95;
  } else if (countryMatch) {
    locationScore = 76;
  } else if (profile.relocationReady) {
    locationScore = 68;
  } else {
    locationScore = 25;
  }

  // 6. Work Authorization & Visa Compatibility (Strict eligibility guardrail)
  const workAuthLow = (profile.workAuthorization || '').toLowerCase();
  const visaTextLow = `${offer.visaSponsorship || ''} ${offer.description}`.toLowerCase();
  const explicitlyNoVisa =
    /\b(no visa sponsorship|unable to sponsor|must be authorized to work without sponsorship|us citizen only|clearance required|sans parrainage)\b/i.test(
      visaTextLow
    );
  const needsVisa = /\b(visa|sponsor|besoin de permis|need sponsorship|requires sponsorship)\b/i.test(
    workAuthLow
  );
  let workAuthorizationScore = 80;
  let visaBlocked = false;
  if (needsVisa && explicitlyNoVisa && !countryMatch) {
    workAuthorizationScore = 15;
    visaBlocked = true;
  } else if (needsVisa && explicitlyNoVisa && offerModeLow !== 'remote') {
    workAuthorizationScore = 20;
    visaBlocked = true;
  } else if (workAuthLow) {
    workAuthorizationScore = 88;
  }

  // 7. Availability
  const availLow = (profile.availability || '').toLowerCase();
  const availabilityScore = !availLow
    ? 72
    : /imm[eé]diat|immediate|asap|disponible|1 mois|1 month|2 weeks/.test(availLow)
      ? 95
      : 80;

  // 8. Salary
  const minSalary = typeof profile.minSalaryAnnualUsd === 'number' ? profile.minSalaryAnnualUsd : 0;
  let salaryScore = 82;
  if (minSalary > 0 && typeof offer.salaryMinAnnualUsd === 'number' && offer.salaryMinAnnualUsd > 0) {
    if (offer.salaryMinAnnualUsd >= minSalary) salaryScore = 96;
    else if (offer.salaryMinAnnualUsd >= minSalary * 0.85) salaryScore = 76;
    else salaryScore = 35;
  }

  // 9. Source reliability
  const reliabilityScore =
    offer.verificationStatus === 'Verified'
      ? 98
      : offer.verificationStatus === 'Partially Verified'
        ? 80
        : 45;

  const score = Math.round(
    skillsScore * 0.27 +
      expScore * 0.17 +
      locationScore * 0.15 +
      languagesScore * 0.10 +
      educationScore * 0.08 +
      workAuthorizationScore * 0.08 +
      availabilityScore * 0.05 +
      salaryScore * 0.05 +
      reliabilityScore * 0.05
  );

  // Strict guardrails: never apply if visa incompatible, unverified source, major language/location clash, or zero role/skill alignment
  let eligible = true;
  let blockReason = '';
  if (visaBlocked) {
    eligible = false;
    blockReason = 'Incompatibilité visa / autorisation de travail détectée sur cette offre.';
  } else if (offer.verificationStatus === 'Unverified') {
    eligible = false;
    blockReason = 'Source non vérifiée : candidature automatique exclue par sécurité.';
  } else if (languagesScore < 40) {
    eligible = false;
    blockReason = 'Langues requises non alignées avec votre profil.';
  } else if (locationScore < 35) {
    eligible = false;
    blockReason = 'Localisation ou mode de travail incompatible avec vos préférences.';
  } else if (offerSkills.length > 0 && uniqueMatched.length === 0 && titleHits === 0) {
    eligible = false;
    blockReason = 'Aucune compétence ni intitulé clé aligné avec votre profil réel.';
  } else if (salaryScore < 40) {
    eligible = false;
    blockReason = 'Salaire annoncé inférieur à votre seuil minimum.';
  }

  return {
    score: Math.min(99, Math.max(10, score)),
    eligible,
    blockReason,
    matchedSkills: uniqueMatched.slice(0, 8),
    breakdown: {
      skillsScore,
      expScore,
      educationScore,
      languagesScore,
      locationScore,
      workAuthorizationScore,
      availabilityScore,
      salaryScore,
      reliabilityScore,
    },
  };
}

function buildTruthfulAutoCoverLetter(params: {
  candidateName: string;
  profile: Record<string, any>;
  offer: NormalizedCandidateOffer;
  matchedSkills: string[];
}): string {
  const p = params.profile;
  const years = typeof p.yearsExperience === 'number' ? p.yearsExperience : 0;
  const currentRole = clampStr(p.currentTitle || p.targetRole || 'Professionnel', 100);
  const degree = clampStr(p.highestDegree || p.educationLevel || '', 120);
  const skillsLine =
    params.matchedSkills.length > 0
      ? params.matchedSkills.join(', ')
      : Array.isArray(p.skills)
        ? p.skills.slice(0, 6).join(', ')
        : '';
  const availability = clampStr(p.availability || 'à convenir', 80);

  return [
    `Bonjour l’équipe recrutement de ${params.offer.companyName},`,
    '',
    `Je vous soumets ma candidature pour le poste de ${params.offer.roleTitle}.`,
    `Fort(e) de ${years} an(s) d’expérience en tant que ${currentRole}${degree ? ` et titulaire de ${degree}` : ''}, mon parcours correspond aux attentes principales de ce poste.`,
    skillsLine ? `Compétences directement mobilisables : ${skillsLine}.` : '',
    p.workAuthorization ? `Autorisation de travail / mobilité : ${clampStr(p.workAuthorization, 120)}.` : '',
    `Disponibilité : ${availability}.`,
    '',
    'Je reste à votre disposition pour échanger sur mes expériences réelles et ma contribution possible au sein de votre équipe.',
    '',
    'Cordialement,',
    params.candidateName,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Runs a full honest auto-apply sweep across ALL live real offers (direct employer jobs + ATS + public feeds).
 * No arbitrary cap of 5 or 10 offers. Enforces Premium entitlement, explicit consent, 9-criteria compatibility,
 * duplicate prevention, and real transmission proof.
 */
export async function runCandidateAutoApplyBatch(params: {
  authUser: VerifiedAuthUser;
  profileOverride?: Record<string, any>;
  cvOverride?: Record<string, any> | null;
  includeLiveFeeds?: boolean;
}): Promise<{
  run: AutoApplyRunRecord;
  settings: AutoApplySettingsRecord;
}> {
  const entitlements = getUserEntitlements(params.authUser);
  if (!entitlements.isPremium) {
    throw new Error('PREMIUM_REQUIRED: Les candidatures automatiques sont réservées au Plan Premium (29,99 $ / mois).');
  }

  const settings = getAutoApplySettings(params.authUser.uid);
  if (!settings.consentGranted || !settings.enabled) {
    throw new Error(
      'CONSENT_REQUIRED: Activez la candidature automatique et confirmez votre autorisation explicite avant de lancer une recherche automatique.'
    );
  }

  const workspace = getUserWorkspaceData(params.authUser.uid);
  const profile =
    params.profileOverride && Object.keys(params.profileOverride).length > 0
      ? params.profileOverride
      : workspace?.profile || {};
  const primaryCv =
    params.cvOverride || (Array.isArray(workspace?.cvs) && workspace.cvs.length > 0 ? workspace.cvs[0] : null);

  const completeness = evaluateProfileCompleteness(profile);
  if (!completeness.isMandatoryComplete) {
    throw new Error(
      `PROFILE_INCOMPLETE: Complétez d’abord tous les champs obligatoires de votre profil (${completeness.mandatoryFilled}/${completeness.mandatoryTotal}) avant d’activer les candidatures automatiques.`
    );
  }

  const candidateName = clampStr(
    primaryCv?.fullName || profile.fullName || params.authUser.email || 'Candidat JOBFOUNDS',
    120
  );
  const candidateEmail = params.authUser.email || '';
  const resendReady = getResendConfigStatus().ready;

  // 1. Gather ALL real active offers across all integrated channels (no arbitrary 5/10 limit)
  const isCompanyExcluded = buildExcludedCompanyMatcher(params.authUser.uid);
  const offers: NormalizedCandidateOffer[] = [];
  const seenKeys = new Set<string>();

  // 1A. Open JOBFOUNDS direct employer jobs (can be transmitted directly with real DB proof)
  const directJobs = listOpenEmployerJobs(200);
  for (const job of directJobs) {
    if (isCompanyExcluded(job.companyName, job.companyWebsite)) continue;
    if (detectScamRedFlags(`${job.title} ${job.description}`).length > 0) continue;
    const key = `${job.companyName.toLowerCase().trim()}::${job.title.toLowerCase().trim()}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    offers.push({
      id: job.id,
      recruiterId: job.recruiterId,
      companyName: job.companyName,
      roleTitle: job.title,
      country: job.country,
      city: job.city,
      workMode: job.workMode,
      contractType: job.contractType,
      experienceLevel: job.experienceLevel,
      degreeRequired: job.degreeRequired,
      salaryRange: job.salaryRange,
      languages: job.languages,
      skills: job.skills,
      description: job.description,
      publishedDate: job.createdAt.slice(0, 10),
      officialUrl: job.companyWebsite || `https://jobfounds.com/#employer-job-${job.id}`,
      sourceName: 'JOBFOUNDS Employeur Direct',
      verificationStatus: 'Verified',
      visaSponsorship: job.visaSponsorship,
      channel: 'jobfounds_direct',
    });
  }

  // 1B. Active ATS career jobs monitored in SQLite
  const companies = listCompanies({ limit: 200 });
  const companyMap = new Map(companies.map((c) => [c.id, c]));
  const contacts = listHrContacts({ limit: 300 });
  const emailByCompany = new Map<string, string>();
  for (const c of contacts) {
    if (c.publicEmail && c.mxVerified && !emailByCompany.has(c.companyId)) {
      emailByCompany.set(c.companyId, c.publicEmail);
    }
  }

  const atsJobs = listAllActiveCareerJobs(500);
  for (const aj of atsJobs) {
    const company = companyMap.get(aj.companyId);
    if (!company) continue;
    if (isCompanyExcluded(company.officialName, company.officialWebsite || aj.url)) continue;
    const officialUrl = sanitizeHttpUrl(aj.url) || sanitizeHttpUrl(company.careersUrl);
    if (!officialUrl) continue;
    const key = `${company.officialName.toLowerCase().trim()}::${aj.title.toLowerCase().trim()}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    const verifiedEmail = emailByCompany.get(company.id) || '';
    const canEmail = Boolean(settings.allowVerifiedEmail && resendReady && verifiedEmail);
    offers.push({
      id: aj.id,
      companyId: company.id,
      companyName: company.officialName,
      roleTitle: aj.title,
      country: aj.country || company.country || 'International',
      city: aj.location || company.location || 'Remote',
      workMode: aj.workMode || 'Hybrid',
      contractType: aj.contractType || 'Full-time',
      experienceLevel: 'Mid-Senior',
      degreeRequired: 'Non spécifié',
      salaryRange: 'Non communiqué',
      languages: ['English', 'French'],
      skills: aj.skills.length ? aj.skills : company.frequentSkills,
      description: `${aj.title} — ${aj.department} (${company.sector})`,
      publishedDate: aj.firstSeenAt.slice(0, 10),
      applicationDeadline: aj.applicationDeadline,
      officialUrl,
      sourceName: `ATS Officiel (${aj.atsSource})`,
      verificationStatus: 'Verified',
      channel: canEmail ? 'resend_email' : 'official_portal',
      recipientEmail: canEmail ? verifiedEmail : undefined,
    });
  }

  // 1C. Live public job feeds (all matching active offers)
  if (params.includeLiveFeeds !== false) {
    try {
      const feedRes = await fetchAggregatedLiveJobFeeds({
        country: Array.isArray(profile.preferredCountries) ? profile.preferredCountries.join(',') : '',
      });
      for (const fj of feedRes.jobs) {
        if (!fj.sourceUrl) continue;
        if (isCompanyExcluded(fj.company, fj.sourceUrl)) continue;
        const key = `${fj.company.toLowerCase().trim()}::${fj.title.toLowerCase().trim()}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        offers.push({
          id: fj.id,
          companyId: fj.companyId,
          companyName: fj.company,
          roleTitle: fj.title,
          country: fj.country,
          city: fj.city,
          workMode: fj.workMode,
          contractType: fj.contractType,
          experienceLevel: fj.experienceLevel,
          degreeRequired: fj.degreeRequired,
          salaryRange: fj.salaryRange,
          salaryMinAnnualUsd: fj.salaryMinAnnualUsd,
          languages: fj.languages,
          skills: fj.skills,
          description: fj.description,
          publishedDate: fj.publishedDate,
          applicationDeadline: fj.applicationDeadline,
          officialUrl: fj.sourceUrl,
          sourceName: fj.sourceName,
          verificationStatus: fj.verificationStatus,
          visaSponsorship: fj.visaSponsorship,
          channel: 'official_portal',
        });
      }
    } catch {
      // Continue with direct & ATS jobs if public feeds are momentarily unreachable
    }
  }

  const autoQuotaRemaining =
    entitlements.isAdmin || !entitlements.quotas
      ? null
      : entitlements.quotas.remainingAuto;

  let compatibleFound = 0;
  let transmittedCount = 0;
  let manualRequiredCount = 0;
  let skippedCount = 0;
  let duplicatesPrevented = 0;
  let autoQuotaConsumedThisRun = 0;
  const summary: AutoApplyRunRecord['summary'] = [];

  for (const offer of offers) {
    // Check deadline expiration
    if (offer.applicationDeadline) {
      const dl = Date.parse(offer.applicationDeadline);
      if (Number.isFinite(dl) && dl < Date.now() - 12 * 3600_000) {
        skippedCount++;
        continue;
      }
    }

    const evaluation = scoreOfferAgainstNineCriteria(profile, offer);
    if (!evaluation.eligible || evaluation.score < settings.minMatchScore) {
      skippedCount++;
      continue;
    }

    compatibleFound++;

    // Strict duplicate check BEFORE submission
    const dup = hasUserAppliedToOffer({
      userId: params.authUser.uid,
      companyName: offer.companyName,
      roleTitle: offer.roleTitle,
      officialUrl: offer.officialUrl,
    });
    if (dup.duplicate) {
      duplicatesPrevented++;
      summary.push({
        companyName: offer.companyName,
        roleTitle: offer.roleTitle,
        officialUrl: offer.officialUrl,
        publishedDate: offer.publishedDate,
        score: evaluation.score,
        outcome: 'duplicate_prevented',
        channel: offer.channel,
        reason: 'Doublon évité : candidature déjà existante pour cette offre.',
        submissionId: dup.existingId,
        stage: 'Compatibilité vérifiée',
      });
      continue;
    }

    if (
      autoQuotaRemaining !== null &&
      autoQuotaConsumedThisRun >= autoQuotaRemaining
    ) {
      skippedCount++;
      summary.push({
        companyName: offer.companyName,
        roleTitle: offer.roleTitle,
        officialUrl: offer.officialUrl,
        publishedDate: offer.publishedDate,
        score: evaluation.score,
        outcome: 'quota_reached',
        channel: offer.channel,
        reason: 'Monthly auto-apply quota reached for your current plan. Remaining compatible offers paused cleanly.',
        stage: 'Quota reached',
      });
      continue;
    }

    const coverLetter = buildTruthfulAutoCoverLetter({
      candidateName,
      profile,
      offer,
      matchedSkills: evaluation.matchedSkills,
    });

    if (offer.channel === 'jobfounds_direct' && settings.allowDirectPortal) {
      try {
        const submitted = await submitRealApplication({
          userId: params.authUser.uid,
          recruiterId: offer.recruiterId,
          candidateName,
          candidateEmail,
          companyId: offer.companyId,
          companyName: offer.companyName,
          roleTitle: offer.roleTitle,
          opportunityType: 'published_job',
          classification: 'confirmed_job',
          channel: 'jobfounds_direct',
          officialUrl: offer.officialUrl,
          subject: `Application — ${offer.roleTitle} (${candidateName})`,
          coverLetter,
          cvVersionName: clampStr(primaryCv?.versionName || 'CV Profil JOBFOUNDS', 100),
          attachments: [],
          explicitAuthorization: true,
          submissionSource: 'auto_apply',
        });
        transmittedCount++;
        autoQuotaConsumedThisRun++;
        summary.push({
          companyName: offer.companyName,
          roleTitle: offer.roleTitle,
          officialUrl: offer.officialUrl,
          publishedDate: offer.publishedDate,
          score: evaluation.score,
          outcome: 'transmitted',
          channel: 'jobfounds_direct',
          reason: 'Application transmitted directly to the employer on JOBFOUNDS with verifiable receipt.',
          submissionId: submitted.submission.id,
          proofId: submitted.submission.id,
          stage: 'Application transmitted',
        });
      } catch (err) {
        if (err instanceof DuplicateApplicationError) {
          duplicatesPrevented++;
        } else {
          skippedCount++;
        }
      }
      continue;
    }

    if (offer.channel === 'resend_email' && offer.recipientEmail && settings.allowVerifiedEmail && resendReady) {
      try {
        const submitted = await submitRealApplication({
          userId: params.authUser.uid,
          candidateName,
          candidateEmail,
          companyId: offer.companyId,
          companyName: offer.companyName,
          roleTitle: offer.roleTitle,
          opportunityType: 'published_job',
          classification: 'confirmed_job',
          channel: 'resend_email',
          recipientEmail: offer.recipientEmail,
          officialUrl: offer.officialUrl,
          subject: `Application — ${offer.roleTitle} (${candidateName})`,
          coverLetter,
          cvVersionName: clampStr(primaryCv?.versionName || 'CV Profil JOBFOUNDS', 100),
          attachments: [],
          explicitAuthorization: true,
          submissionSource: 'auto_apply',
        });
        if (submitted.transmitted) {
          transmittedCount++;
          autoQuotaConsumedThisRun++;
          summary.push({
            companyName: offer.companyName,
            roleTitle: offer.roleTitle,
            officialUrl: offer.officialUrl,
            publishedDate: offer.publishedDate,
            score: evaluation.score,
            outcome: 'transmitted',
            channel: 'resend_email',
            reason: `Transmitted via verified corporate email (${offer.recipientEmail}) with Resend delivery proof.`,
            submissionId: submitted.submission.id,
            proofId: submitted.submission.providerMessageId || submitted.submission.id,
            stage: 'Application transmitted',
          });
        } else {
          skippedCount++;
        }
      } catch {
        skippedCount++;
      }
      continue;
    }

    // External employer portal requiring manual submission — NEVER bypass CAPTCHA/antibot or fake transmission!
    if (settings.queueManualPortals) {
      try {
        const prepared = await submitRealApplication({
          userId: params.authUser.uid,
          candidateName,
          candidateEmail,
          companyId: offer.companyId,
          companyName: offer.companyName,
          roleTitle: offer.roleTitle,
          opportunityType: 'published_job',
          classification: 'confirmed_job',
          channel: 'official_portal',
          officialUrl: offer.officialUrl,
          subject: `Application — ${offer.roleTitle} (${candidateName})`,
          coverLetter,
          cvVersionName: clampStr(primaryCv?.versionName || 'CV Profil JOBFOUNDS', 100),
          attachments: [],
          explicitAuthorization: true,
          submissionSource: 'auto_apply',
        });
        manualRequiredCount++;
        autoQuotaConsumedThisRun++;
        summary.push({
          companyName: offer.companyName,
          roleTitle: offer.roleTitle,
          officialUrl: offer.officialUrl,
          publishedDate: offer.publishedDate,
          score: evaluation.score,
          outcome: 'manual_portal_required',
          channel: 'official_portal',
          reason:
            'Action required: external employer portal detected. Dossier prepared for your final submission on the official careers page (zero fake submission).',
          submissionId: prepared.submission.id,
          stage: 'Action required',
        });
      } catch (err) {
        if (err instanceof DuplicateApplicationError) {
          duplicatesPrevented++;
        } else {
          skippedCount++;
        }
      }
    } else {
      skippedCount++;
    }
  }

  const run = createAutoApplyRun({
    uid: params.authUser.uid,
    status: 'completed',
    offersScanned: offers.length,
    compatibleFound,
    transmittedCount,
    manualRequiredCount,
    skippedCount,
    duplicatesPrevented,
    summary,
  });

  const updatedSettings = upsertAutoApplySettings({
    uid: params.authUser.uid,
    lastRunAt: run.completedAt,
    addSent: transmittedCount,
    addManualQueued: manualRequiredCount,
    addSkipped: skippedCount,
  });

  createNotification({
    uid: params.authUser.uid,
    type: 'new_job',
    title: `Recherche automatique terminée : ${compatibleFound} offre(s) compatible(s)`,
    body: `${offers.length} offre(s) analysée(s) · ${transmittedCount} transmise(s) avec preuve · ${manualRequiredCount} préparée(s) pour validation sur portail officiel · ${duplicatesPrevented} doublon(s) évité(s).`,
    channelStatus: { inApp: true, emailSent: false, pushReady: false },
    dedupKey: `auto_apply_run_${run.id}`,
  });

  writeAuditLog({
    actorUid: params.authUser.uid,
    actorEmail: params.authUser.email,
    actorRole: 'user',
    action: 'auto_apply.batch_completed',
    targetType: 'auto_apply_run',
    targetId: run.id,
    details: {
      offersScanned: offers.length,
      compatibleFound,
      transmittedCount,
      manualRequiredCount,
      duplicatesPrevented,
    },
  });

  return { run, settings: updatedSettings };
}
