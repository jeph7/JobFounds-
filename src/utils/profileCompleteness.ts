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
 * Checks whether a CV document contains real, substantive candidate information
 * (excluding empty placeholders or legacy "CV sans titre" blank drafts).
 */
export function hasSubstantiveRegisteredCv(cv: CvDocument | null | undefined): boolean {
  if (!cv) return false;
  let signals = 0;
  if (cv.fullName?.trim() && cv.fullName.trim().length >= 2) signals += 1;
  if (cv.headline?.trim() && cv.headline.trim().length >= 3) signals += 1;
  if (cv.email?.trim() || cv.phone?.trim()) signals += 1;
  if (cv.summary?.trim() && cv.summary.trim().length >= 15) signals += 1;
  if (
    Array.isArray(cv.experiences) &&
    cv.experiences.some(
      (e) =>
        Boolean(e?.role?.trim() || e?.company?.trim()) ||
        (Array.isArray(e?.highlights) && e.highlights.some((h) => Boolean(h?.trim())))
    )
  ) {
    signals += 2;
  }
  if (
    Array.isArray(cv.education) &&
    cv.education.some((e) => Boolean(e?.degree?.trim() || e?.institution?.trim()))
  ) {
    signals += 1;
  }
  if (Array.isArray(cv.skills) && cv.skills.some((s) => Boolean(s?.trim()))) signals += 1;
  if (Array.isArray(cv.softSkills) && cv.softSkills.some((s) => Boolean(s?.trim()))) signals += 1;
  if (Array.isArray(cv.languages) && cv.languages.some((l) => Boolean(l?.trim()))) signals += 1;
  if (
    Array.isArray(cv.certifications) &&
    cv.certifications.some((c: any) =>
      typeof c === 'string' ? Boolean(c.trim()) : Boolean(c?.name?.trim())
    )
  ) {
    signals += 1;
  }
  if (
    Array.isArray(cv.projects) &&
    cv.projects.some((p) => Boolean(p?.name?.trim() || p?.description?.trim()))
  ) {
    signals += 1;
  }
  if (cv.otherInfo?.trim() && cv.otherInfo.trim().length >= 15) signals += 1;
  return signals >= 2;
}

export function hasAnyRegisteredCv(cvs: CvDocument[] | null | undefined): boolean {
  return Array.isArray(cvs) && cvs.some((cv) => hasSubstantiveRegisteredCv(cv));
}

function deriveExperienceLevelFromYears(years: number): string {
  if (years <= 1) return 'Débutant / Junior (0–1 an)';
  if (years <= 3) return 'Junior (2–3 ans)';
  if (years <= 6) return 'Confirmé (4–6 ans)';
  if (years <= 10) return 'Senior (7–10 ans)';
  return 'Expert / Direction (10+ ans)';
}

/**
 * Automatically updates ALL corresponding fields of CandidateProfile from an imported CV
 * (identity, contacts, location, headline, roles, bio, experience, education, skills,
 * languages, certifications, and projects) while preserving search preferences not present on a CV.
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

  if (cv.fullName?.trim()) {
    next.fullName = cv.fullName.trim();
    detected.push('fullName');
  }

  if (cv.phone?.trim()) {
    next.phone = cv.phone.trim();
    detected.push('phone');
  }

  if (cv.linkedin?.trim()) {
    next.linkedin = cv.linkedin.trim();
    detected.push('linkedin');
  }

  if (cv.location?.trim()) {
    const loc = cv.location.trim();
    const parts = loc
      .split(/(?:[,/|·]|\s+[-–—]\s+)/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length >= 2) {
      next.city = parts[0];
      next.originCountry = parts[parts.length - 1];
    } else {
      next.city = loc;
      next.originCountry = loc;
    }
    detected.push('location');
  }

  if (cv.summary?.trim()) {
    next.bio = cv.summary.trim();
    detected.push('bio');
  }

  const latestExpRole = cv.experiences?.[0]?.role?.trim() || '';
  const detectedCurrentTitle = latestExpRole || cv.headline?.trim() || '';
  if (detectedCurrentTitle) {
    next.currentTitle = detectedCurrentTitle;
    detected.push('currentTitle');
  }

  const primaryTarget = cv.headline?.trim() || latestExpRole || '';
  if (primaryTarget) {
    next.targetRole = primaryTarget;
    detected.push('targetRole');
  }

  const derivedRoles = Array.from(
    new Set(
      [
        cv.headline?.trim() || '',
        ...(Array.isArray(cv.experiences) ? cv.experiences.map((e) => e?.role?.trim() || '') : []),
      ].filter(Boolean)
    )
  ).slice(0, 6);
  if (derivedRoles.length > 0) {
    next.targetRoles = derivedRoles;
    detected.push('targetRoles');
  }

  const estYears = estimateYearsFromExperiences(cv);
  if (estYears !== null) {
    next.yearsExperience = estYears;
    next.experienceLevel = deriveExperienceLevelFromYears(estYears);
    detected.push('yearsExperience');
  }

  if (Array.isArray(cv.experiences) && cv.experiences.length > 0) {
    const expSummary = cv.experiences
      .map((e) => [e.role, e.company ? `— ${e.company}` : '', e.period ? `(${e.period})` : ''].filter(Boolean).join(' '))
      .filter(Boolean)
      .join('\n');
    if (expSummary) {
      next.previousExperiencesSummary = expSummary;
      detected.push('previousExperiencesSummary');
    }
    const respSummary = cv.experiences
      .flatMap((e) => e.highlights || [])
      .map((h) => h.trim())
      .filter(Boolean)
      .slice(0, 8)
      .join(' • ');
    if (respSummary) {
      next.responsibilities = respSummary;
      detected.push('responsibilities');
    }
  }

  const combinedSkills = Array.from(
    new Set(
      [
        ...(Array.isArray(cv.skills) ? cv.skills : []),
        ...(Array.isArray(cv.softSkills) ? cv.softSkills : []),
      ]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
    )
  );
  if (combinedSkills.length > 0) {
    next.skills = combinedSkills;
    detected.push('skills');
  }

  if (Array.isArray(cv.education) && cv.education.length > 0) {
    const topDeg = cv.education[0]?.degree?.trim() || '';
    if (topDeg) {
      next.highestDegree = topDeg;
      next.educationLevel = topDeg;
      detected.push('highestDegree');
    }
    const insts = Array.from(
      new Set(cv.education.map((e) => e?.institution?.trim() || '').filter(Boolean))
    );
    if (insts.length > 0) {
      next.institutions = insts;
      detected.push('institutions');
    }
  }

  if (Array.isArray(cv.languages) && cv.languages.length > 0) {
    const cleanLangs = Array.from(new Set(cv.languages.map((l) => String(l || '').trim()).filter(Boolean)));
    if (cleanLangs.length > 0) {
      const profs = cleanLangs.map((raw) => {
        const m = raw.match(/^([^(–-]+?)(?:\s*[(–-]\s*([^)]+)\)?)?$/);
        return {
          language: (m?.[1] || raw).trim(),
          level: (m?.[2] || 'Professionnel').trim(),
        };
      });
      next.languages = Array.from(new Set(profs.map((p) => p.language).filter(Boolean)));
      next.languageProficiencies = profs;
      detected.push('languages');
    }
  }

  if (Array.isArray(cv.certifications) && cv.certifications.length > 0) {
    const certs = Array.from(
      new Set(
        cv.certifications
          .map((c: any) => {
            if (typeof c === 'string') return c.trim();
            return [c?.name?.trim(), c?.issuer?.trim() ? `(${c.issuer.trim()})` : '']
              .filter(Boolean)
              .join(' ');
          })
          .filter(Boolean)
      )
    );
    if (certs.length > 0) {
      next.certifications = certs;
      detected.push('certifications');
    }
  }

  const projectLines = Array.isArray(cv.projects)
    ? cv.projects
        .map((p) => [p?.name?.trim(), p?.description?.trim()].filter(Boolean).join(' : '))
        .filter(Boolean)
    : [];
  const extraTraining = [...projectLines, cv.otherInfo?.trim() || ''].filter(Boolean).join('\n');
  if (extraTraining) {
    next.complementaryTraining = extraTraining;
    detected.push('complementaryTraining');
  }

  return { mergedProfile: next, detectedFromCvKeys: detected };
}

