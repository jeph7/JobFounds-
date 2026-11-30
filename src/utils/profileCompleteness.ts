import { CandidateProfile, CvDocument } from '../types';

export interface ProfileFieldCheck {
  key: string;
  section: 'professional' | 'education' | 'languages' | 'preferences' | 'motivations';
  labelFr: string;
  labelEn: string;
  required: boolean;
  filled: boolean;
}

export interface ProfileCompletenessSummary {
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
  fields: ProfileFieldCheck[];
}

function hasText(v: unknown): boolean {
  return typeof v === 'string' && v.trim().length > 0;
}

function hasList(v: unknown): boolean {
  return (
    Array.isArray(v) &&
    v.some((item) => {
      if (typeof item === 'string') return item.trim().length > 0;
      if (item && typeof item === 'object') {
        return Object.values(item).some((x) => typeof x === 'string' && x.trim().length > 0);
      }
      return false;
    })
  );
}

/**
 * Mirrors server-side Mandatory vs Optional profile evaluation cleanly in the UI.
 */
export function evaluateFrontendProfileCompleteness(
  profile: CandidateProfile | null | undefined
): ProfileCompletenessSummary {
  const p = profile || ({} as CandidateProfile);
  const contracts = p.contractTypes?.length ? p.contractTypes : p.preferredContracts;
  const fields: ProfileFieldCheck[] = [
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
      labelEn: 'Target sectors',
      required: true,
      filled: hasList(p.targetSectors),
    },
    {
      key: 'yearsExperience',
      section: 'professional',
      labelFr: 'Nombre d’années d’expérience',
      labelEn: 'Years of experience',
      required: true,
      filled:
        typeof p.yearsExperience === 'number' &&
        Number.isFinite(p.yearsExperience) &&
        p.yearsExperience >= 0 &&
        (hasText(p.currentTitle) || p.yearsExperience > 0 || Boolean(p.onboardingCompletedAt)),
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
      labelEn: 'Previous professional experiences',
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
      labelEn: 'Education level & diplomas',
      required: true,
      filled: hasText(p.highestDegree) || hasText(p.educationLevel),
    },
    {
      key: 'institutions',
      section: 'education',
      labelFr: 'Établissements fréquentés',
      labelEn: 'Institutions attended',
      required: false,
      filled: hasList(p.institutions),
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
      labelEn: 'Languages spoken & proficiency level',
      required: true,
      filled: hasList(p.languageProficiencies) || hasList(p.languages),
    },
    // Préférences professionnelles
    {
      key: 'preferredCountries',
      section: 'preferences',
      labelFr: 'Pays dans lesquels vous souhaitez travailler',
      labelEn: 'Countries where you want to work',
      required: true,
      filled: hasList(p.preferredCountries),
    },
    {
      key: 'preferredWorkModes',
      section: 'preferences',
      labelFr: 'Mode de travail (présentiel, hybride ou télétravail)',
      labelEn: 'Work mode (on-site, hybrid, or remote)',
      required: true,
      filled: hasList(p.preferredWorkModes),
    },
    {
      key: 'contractTypes',
      section: 'preferences',
      labelFr: 'Types de contrats recherchés',
      labelEn: 'Desired contract types',
      required: true,
      filled: hasList(contracts),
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
      labelEn: 'International mobility & work authorization',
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
      filled: hasList(p.interests),
    },
    {
      key: 'preferredCompanyTypes',
      section: 'motivations',
      labelFr: 'Types d’entreprises recherchés',
      labelEn: 'Preferred company types',
      required: false,
      filled: hasList(p.preferredCompanyTypes),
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
      : `Il reste ${mandatoryFields.length - mandatoryFilled} champ(s) obligatoire(s) à renseigner.`,
    completionMessageEn: isMandatoryComplete
      ? 'Your professional profile is complete.'
      : `${mandatoryFields.length - mandatoryFilled} mandatory field(s) remaining.`,
    missingMandatoryKeys: mandatoryFields.filter((f) => !f.filled).map((f) => f.key),
    missingOptionalKeys: optionalFields.filter((f) => !f.filled).map((f) => f.key),
    fields,
  };
}

function estimateYearsFromExperiences(cv: CvDocument): number | null {
  const years: number[] = [];
  for (const exp of cv.experiences || []) {
    const matches = (exp.period || '').match(/\b(19\d{2}|20\d{2})\b/g);
    if (matches) {
      for (const m of matches) {
        const y = Number(m);
        if (y >= 1970 && y <= new Date().getFullYear() + 1) years.push(y);
      }
    }
  }
  if (years.length === 0) return null;
  const minY = Math.min(...years);
  const hasPresent = (cv.experiences || []).some((e) =>
    /present|présent|actuel|current|aujourd/i.test(e.period || '')
  );
  const maxY = hasPresent ? new Date().getFullYear() : Math.max(...years);
  return Math.max(0, Math.min(45, maxY - minY));
}

/**
 * Intelligently merges extracted facts from an imported CV into CandidateProfile
 * without overwriting fields already entered by the user, and returns which keys were detected in the CV
 * so the onboarding wizard NEVER asks redundantly for already-known data.
 */
export function extractProfileFieldsFromCv(
  cv: CvDocument,
  currentProfile: CandidateProfile
): {
  mergedProfile: CandidateProfile;
  detectedFromCvKeys: string[];
} {
  const detected: string[] = [];
  const next: CandidateProfile = { ...currentProfile };

  if (cv.fullName?.trim() && !next.fullName?.trim()) {
    next.fullName = cv.fullName.trim();
  }

  const latestExpRole = cv.experiences?.[0]?.role?.trim() || '';
  const detectedCurrentTitle = latestExpRole || cv.headline?.trim() || '';
  if (detectedCurrentTitle) {
    detected.push('currentTitle');
    if (!next.currentTitle?.trim()) next.currentTitle = detectedCurrentTitle;
  }

  if (cv.headline?.trim()) {
    detected.push('targetRole');
    if (!next.targetRole?.trim()) next.targetRole = cv.headline.trim();
  }

  const estYears = estimateYearsFromExperiences(cv);
  if (estYears !== null) {
    detected.push('yearsExperience');
    if (!next.yearsExperience || next.yearsExperience === 0) {
      next.yearsExperience = estYears;
    }
  }

  if (Array.isArray(cv.experiences) && cv.experiences.length > 0) {
    const expSummary = cv.experiences
      .map((e) => `${e.role} — ${e.company} (${e.period})`)
      .filter(Boolean)
      .join('\n');
    if (expSummary) {
      detected.push('previousExperiencesSummary');
      if (!next.previousExperiencesSummary?.trim()) {
        next.previousExperiencesSummary = expSummary;
      }
    }
    const respSummary = cv.experiences
      .flatMap((e) => e.highlights || [])
      .filter(Boolean)
      .slice(0, 6)
      .join(' • ');
    if (respSummary) {
      detected.push('responsibilities');
      if (!next.responsibilities?.trim()) {
        next.responsibilities = respSummary;
      }
    }
  }

  if (Array.isArray(cv.skills) && cv.skills.length > 0) {
    detected.push('skills');
    next.skills = Array.from(new Set([...(next.skills || []), ...cv.skills.filter(Boolean)]));
  }

  if (Array.isArray(cv.education) && cv.education.length > 0) {
    const topDeg = cv.education[0]?.degree?.trim() || '';
    if (topDeg) {
      detected.push('highestDegree');
      if (!next.highestDegree?.trim()) next.highestDegree = topDeg;
      if (!next.educationLevel?.trim()) next.educationLevel = topDeg;
    }
    const insts = cv.education.map((e) => e.institution?.trim()).filter(Boolean);
    if (insts.length > 0) {
      detected.push('institutions');
      next.institutions = Array.from(new Set([...(next.institutions || []), ...insts]));
    }
  }

  if (Array.isArray(cv.languages) && cv.languages.length > 0) {
    detected.push('languages');
    next.languages = Array.from(new Set([...(next.languages || []), ...cv.languages.filter(Boolean)]));
    if (!next.languageProficiencies || next.languageProficiencies.length === 0) {
      next.languageProficiencies = cv.languages.map((raw) => {
        const m = raw.match(/^([^(–-]+?)(?:\s*[(–-]\s*([^)]+)\)?)?$/);
        return {
          language: (m?.[1] || raw).trim(),
          level: (m?.[2] || 'Professionnel').trim(),
        };
      });
    }
  }

  if (cv.location?.trim() && !next.originCountry?.trim()) {
    next.originCountry = cv.location.trim();
  }

  return { mergedProfile: next, detectedFromCvKeys: detected };
}
