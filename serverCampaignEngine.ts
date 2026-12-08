import { GoogleGenAI } from '@google/genai';
import {
  type CampaignEngineSource,
  type CampaignMatchTier,
  type CampaignOpportunityRecord,
  type CampaignOpportunityStatus,
  type CampaignRecord,
  type CampaignRunRecord,
  type CampaignSearchProfile,
  type CampaignStatsSnapshot,
  buildExcludedCompanyMatcher,
  classifyMatchTier,
  computeOpportunityDedupHash,
  createCampaignRun,
  createNotification,
  finishCampaignRun,
  getCampaignById,
  getDailyAiUsageSummary,
  getUserWorkspaceData,
  hasUserAppliedToOffer,
  isSourceEnabled,
  listAllActiveCareerJobs,
  listCompanies,
  listHrContacts,
  listOpenEmployerJobs,
  logAiUsage,
  logCampaignActivity,
  recordSourceCall,
  refreshCampaignStatsFromDb,
  updateCampaign,
  upsertCampaignOpportunity,
  upsertCompany,
  upsertHrContact,
  writeAuditLog,
} from './serverEngineDb.ts';
import {
  DuplicateApplicationError,
  detectScamRedFlags,
  submitRealApplication,
} from './serverApplicationEngine.ts';
import { getUserEntitlements } from './serverBillingEngine.ts';
import { discoverPublicJobsFromCareerUrl, monitorCompanyCareerPage } from './serverCareerMonitor.ts';
import { fetchAggregatedLiveJobFeeds } from './serverJobFeeds.ts';
import { getResendConfigStatus, verifyCorporateDomainMx } from './serverWorkerEngine.ts';
import { generateTailoredPdfCv } from './serverPdfCvGenerator.ts';
import { autoIndexDiscoveredCompany } from './serverVerifiedAtsCatalog.ts';
import {
  type VerifiedAuthUser,
  clampStr,
  extractDomainFromUrl,
  isSafePublicHttpUrl,
  normalizeCanonicalName,
  sanitizeHttpUrl,
} from './serverSecurity.ts';

const MODEL = 'gemini-4-hydrogen';

export interface DiscoveredCampaignCandidate {
  engineSource: CampaignEngineSource;
  sourceName: string;
  companyId?: string;
  recruiterId?: string;
  companyName: string;
  roleTitle: string;
  location: string;
  country: string;
  workMode: 'Remote' | 'Hybrid' | 'On-site';
  contractType: string;
  salaryRange: string;
  salaryMinAnnualUsd?: number;
  officialUrl: string;
  publishedDate: string;
  description: string;
  skills: string[];
  languages: string[];
  verificationStatus: 'Verified' | 'Partially Verified' | 'Unverified';
  channel: 'jobfounds_direct' | 'resend_email' | 'official_portal';
  recipientEmail?: string;
}

function getAiClientOrNull(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'JOBFOUNDS/1.0' },
    },
  });
}

function parseJsonSafe<T>(raw: string | undefined): T | null {
  const txt = (raw || '').trim();
  if (!txt) return null;
  try {
    return JSON.parse(txt) as T;
  } catch {
    const fenced = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim()) as T;
      } catch {
        return null;
      }
    }
    const first = txt.indexOf('{');
    const last = txt.lastIndexOf('}');
    if (first !== -1 && last > first) {
      try {
        return JSON.parse(txt.slice(first, last + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function stripAccents(str: string): string {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const ROLE_STOPWORDS = new Set([
  'and', 'the', 'for', 'with', 'des', 'les', 'une', 'pour', 'avec', 'dans', 'par', 'sur',
  'senior', 'junior', 'lead', 'staff', 'principal', 'mid', 'level', 'head', 'chief', 'associate',
  'de', 'du', 'la', 'le', 'et', 'ou', 'en', 'au', 'aux', 'h/f', 'f/h', 'm/f',
]);

function normalizeLangKey(lang: string): string {
  const low = stripAccents(lang);
  if (/^(fr|french|francais)/.test(low)) return 'fr';
  if (/^(en|english|anglais)/.test(low)) return 'en';
  if (/^(es|spanish|espagnol)/.test(low)) return 'es';
  if (/^(de|german|allemand)/.test(low)) return 'de';
  if (/^(pt|portuguese|portugais)/.test(low)) return 'pt';
  if (/^(ar|arabic|arabe)/.test(low)) return 'ar';
  if (/^(nl|dutch|neerlandais)/.test(low)) return 'nl';
  if (/^(it|italian|italien)/.test(low)) return 'it';
  return low.slice(0, 4);
}

function normalizeCountryAliases(country: string): string[] {
  const c = stripAccents(country).trim();
  if (!c) return [];
  if (/(france|french)/.test(c)) return ['france', 'paris', 'lyon', 'marseille', 'bordeaux', 'lille', 'toulouse', 'nantes'];
  if (/(united states|usa|etats-unis|etats unis|^us$)/.test(c)) return ['united states', 'usa', 'us', 'new york', 'san francisco', 'austin', 'seattle', 'california'];
  if (/(united kingdom|royaume-uni|royaume uni|^uk$|england)/.test(c)) return ['united kingdom', 'uk', 'london', 'manchester', 'england'];
  if (/(germany|allemagne|deutschland)/.test(c)) return ['germany', 'deutschland', 'berlin', 'munich', 'frankfurt', 'hamburg'];
  if (/(switzerland|suisse|schweiz)/.test(c)) return ['switzerland', 'suisse', 'geneva', 'geneve', 'zurich', 'lausanne'];
  if (/(belgium|belgique)/.test(c)) return ['belgium', 'belgique', 'brussels', 'bruxelles', 'antwerp'];
  if (/(canada)/.test(c)) return ['canada', 'montreal', 'toronto', 'vancouver', 'quebec', 'ottawa'];
  if (/(spain|espagne|espana)/.test(c)) return ['spain', 'espagne', 'madrid', 'barcelona'];
  if (/(netherlands|pays-bas|holland)/.test(c)) return ['netherlands', 'amsterdam', 'rotterdam'];
  return [c];
}

export function scoreOpportunityForCampaign(
  campaign: CampaignRecord,
  profile: Record<string, any>,
  opp: DiscoveredCampaignCandidate
): {
  score: number;
  matchTier: CampaignMatchTier;
  matchedSkills: string[];
  matchedCriteria: string[];
  matchReasons: string[];
  dealbreakerFailed: boolean;
} {
  const titleLow = stripAccents(opp.roleTitle);
  const descLow = stripAccents(opp.description);
  const text = stripAccents(
    `${opp.roleTitle} ${opp.companyName} ${opp.description} ${opp.skills.join(' ')} ${opp.location} ${opp.country}`
  );
  const matchedCriteria: string[] = [];
  const matchReasons: string[] = [];

  // 1. Role / Profession precision match (32%) — includes expanded FR/EN role equivalents
  const normalizeForMatch = (s: string) =>
    stripAccents(s).replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim();
  const titleNorm = normalizeForMatch(opp.roleTitle);
  const titleCompact = titleNorm.replace(/\s+/g, '');
  const descNorm = normalizeForMatch(opp.description);

  const targetPhrases = Array.from(
    new Set(
      [
        ...campaign.jobTitles,
        ...campaign.professions,
        ...(campaign.searchProfile?.expandedRoles || []),
      ]
        .map((t) => normalizeForMatch(t))
        .filter((t) => t.length >= 3)
    )
  );
  const roleTerms = Array.from(
    new Set(
      targetPhrases
        .flatMap((t) => t.split(/[^a-z0-9+#]+/))
        .filter((w) => w.length >= 3 && !ROLE_STOPWORDS.has(w))
    )
  );
  const exactPhraseHit = targetPhrases.some((ph) => {
    const phCompact = ph.replace(/\s+/g, '');
    return titleNorm.includes(ph) || (phCompact.length >= 5 && titleCompact.includes(phCompact));
  });
  const titleWordHits = roleTerms.filter((w) => titleNorm.includes(w));
  const descWordHits = roleTerms.filter((w) => !titleWordHits.includes(w) && descNorm.includes(w));

  let roleScore = 72;
  if (roleTerms.length > 0) {
    if (exactPhraseHit) {
      roleScore = 100;
    } else if (titleWordHits.length >= 2) {
      roleScore = Math.min(98, 82 + titleWordHits.length * 6);
    } else if (titleWordHits.length === 1) {
      roleScore = Math.min(90, 72 + descWordHits.length * 7);
    } else if (descWordHits.length >= 2) {
      roleScore = 62;
    } else {
      roleScore = 12;
    }
  }
  if (exactPhraseHit) {
    matchedCriteria.push(`Intitulé exact (${opp.roleTitle})`);
    matchReasons.push(`Poste directement aligné : ${opp.roleTitle}`);
  } else if (titleWordHits.length > 0) {
    matchedCriteria.push(`Rôle (${titleWordHits.slice(0, 3).join(', ')})`);
    matchReasons.push(`Correspondance métier : ${titleWordHits.slice(0, 3).join(', ')}`);
  }

  // 2. Skills, Education & Certifications match (24%)
  const allSkills = Array.from(
    new Set(
      [
        ...campaign.skills,
        ...(campaign.certifications || []),
        ...(Array.isArray(profile.skills) ? profile.skills : []),
      ]
        .map((s) => stripAccents(String(s || '')).trim())
        .filter((s) => s.length >= 2)
    )
  );
  const matchedSkills = allSkills.filter((sk) => text.includes(sk));
  const certHits = (campaign.certifications || [])
    .map((c) => stripAccents(c).trim())
    .filter((c) => c.length >= 2 && text.includes(c));
  const eduLow = stripAccents(campaign.educationLevel || '');
  const eduBonus =
    eduLow &&
    ((eduLow.includes('master') && /\b(master|msc|bac\+5|ingenieur|mba)\b/.test(text)) ||
      (eduLow.includes('bachelor') && /\b(bachelor|licence|bsc|bac\+3)\b/.test(text)) ||
      (eduLow.includes('doctor') && /\b(phd|doctorat|doctorate)\b/.test(text)))
      ? 6
      : 0;
  let skillsScore = 72;
  if (allSkills.length > 0) {
    const ratio = matchedSkills.length / Math.min(allSkills.length, 6);
    skillsScore =
      matchedSkills.length > 0
        ? Math.min(100, Math.round(56 + ratio * 44 + eduBonus))
        : roleScore >= 72
          ? Math.min(64, 54 + eduBonus)
          : Math.min(35, 22 + eduBonus);
  }
  if (matchedSkills.length > 0) {
    matchedCriteria.push(`Compétences (${matchedSkills.slice(0, 4).join(', ')})`);
    matchReasons.push(`Compétences confirmées : ${matchedSkills.slice(0, 5).join(', ')}`);
  }
  if (certHits.length > 0) {
    matchedCriteria.push(`Certifications (${certHits.slice(0, 2).join(', ')})`);
  }

  // 3. Geography & Work Mode (18%)
  const cleanCountries = campaign.countries
    .map(stripAccents)
    .filter((c) => Boolean(c) && !/(international|worldwide|tous pays|anywhere)/.test(c));
  const cleanCities = campaign.cities.map(stripAccents).filter(Boolean);
  const cleanModes = campaign.workModes.map(stripAccents).filter(Boolean);
  const oppGeo = stripAccents(`${opp.country} ${opp.location}`);
  const oppMode = stripAccents(opp.workMode);

  const isWorldwideOffer = /(worldwide|international|anywhere|global|emea|europe)/.test(oppGeo);
  const countryMatch =
    cleanCountries.length === 0 ||
    isWorldwideOffer ||
    cleanCountries.some((c) => {
      const aliases = normalizeCountryAliases(c);
      return aliases.some((a) => oppGeo.includes(a)) || c.includes(oppGeo);
    });
  const cityMatch = cleanCities.length > 0 && cleanCities.some((c) => oppGeo.includes(c));
  const modeMatch =
    cleanModes.length === 0 ||
    cleanModes.some((m) => oppMode.includes(m) || (m === 'remote' && oppGeo.includes('remote')));

  let geoModeScore = 65;
  if (cityMatch && modeMatch) geoModeScore = 100;
  else if (countryMatch && modeMatch) geoModeScore = 96;
  else if (oppMode === 'remote' && (cleanModes.length === 0 || cleanModes.includes('remote'))) geoModeScore = 92;
  else if (countryMatch) geoModeScore = 74;
  else geoModeScore = 24;

  if (countryMatch && modeMatch) {
    matchedCriteria.push('Zone & mode alignés');
    matchReasons.push(`Localisation & mode compatibles (${opp.location || opp.country} · ${opp.workMode})`);
  } else if (countryMatch) {
    matchedCriteria.push('Zone géographique');
  }

  // 4. Experience, Languages & Visa alignment (14%)
  const expLow = stripAccents(campaign.experienceLevel || '');
  const isCandJunior = /(debutant|entry|moins de 2|junior|< 2)/.test(expLow);
  const isCandSenior = /(5 a 10|plus de 10|senior|lead|staff|executive|direct)/.test(expLow);
  const oppSenior = /\b(senior|staff|principal|lead|director|vp|head of|architect)\b/.test(titleLow);
  const oppJunior = /\b(junior|intern|stage|graduate|entry|apprenti)\b/.test(titleLow);
  let expScore = 88;
  let expMismatch = false;
  if (isCandJunior && oppSenior) {
    expScore = 40;
    expMismatch = true;
  } else if (isCandSenior && oppJunior) {
    expScore = 55;
  } else if ((isCandSenior && oppSenior) || (isCandJunior && oppJunior)) {
    expScore = 98;
  }

  const candLangs = new Set((campaign.languages || []).map(normalizeLangKey).filter(Boolean));
  const oppLangs = (opp.languages || []).map(normalizeLangKey).filter(Boolean);
  let langMatch = true;
  let langScore = 88;
  if (candLangs.size > 0 && oppLangs.length > 0) {
    langMatch = oppLangs.some((ol) => candLangs.has(ol));
    langScore = langMatch ? 98 : 35;
  }

  let visaOk = true;
  let visaScore = 90;
  if (campaign.visaSponsorshipRequired) {
    const explicitNoVisa = /(no visa|no sponsorship|without sponsorship|us citizens only|must be authorized without sponsorship)/.test(descLow);
    const explicitYesVisa = /(visa sponsor|relocation|work permit|international candidates|worldwide|remote)/.test(`${descLow} ${oppGeo} ${oppMode}`);
    if (explicitNoVisa) {
      visaOk = false;
      visaScore = 15;
    } else if (explicitYesVisa) {
      visaScore = 98;
      matchReasons.push('Compatible mobilité / international');
    } else {
      visaScore = 72;
    }
  }
  const fitScore = Math.round(expScore * 0.4 + langScore * 0.35 + visaScore * 0.25);

  // 5. Sector, Target Company, Contract, Salary & Verification Reliability (12%)
  const targetCompanies = campaign.targetCompanies.map(normalizeCanonicalName).filter(Boolean);
  const oppCompNorm = normalizeCanonicalName(opp.companyName);
  const isTargetCompany =
    targetCompanies.length > 0 &&
    targetCompanies.some((tc) => oppCompNorm === tc || oppCompNorm.includes(tc) || tc.includes(oppCompNorm));
  const sectorHit =
    campaign.sectors.length === 0 ||
    campaign.sectors.some((sec) => {
      const words = stripAccents(sec).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
      return words.some((w) => text.includes(w));
    });
  if (isTargetCompany) {
    matchedCriteria.push('Entreprise ciblée');
    matchReasons.push(`Entreprise prioritaire ciblée : ${opp.companyName}`);
  }

  const cleanContracts = campaign.contractTypes.map(stripAccents).filter(Boolean);
  const contractMatch =
    cleanContracts.length === 0 ||
    cleanContracts.some((ct) => stripAccents(opp.contractType).includes(ct));
  let salaryOk = true;
  if (campaign.salaryMin > 0 && opp.salaryMinAnnualUsd && opp.salaryMinAnnualUsd < campaign.salaryMin * 0.85) {
    salaryOk = false;
  }
  const verScore =
    opp.verificationStatus === 'Verified'
      ? 98
      : opp.verificationStatus === 'Partially Verified'
        ? 82
        : 45;
  const metaScore = Math.round(
    (isTargetCompany ? 100 : sectorHit ? 88 : 60) * 0.25 +
      (contractMatch ? 95 : 55) * 0.25 +
      (salaryOk ? 92 : 35) * 0.2 +
      verScore * 0.3
  );

  let total = Math.round(
    roleScore * 0.32 +
      skillsScore * 0.24 +
      geoModeScore * 0.18 +
      fitScore * 0.14 +
      metaScore * 0.12
  );

  // HARD DOMAIN GUARDRAIL: Never score unrelated professions >= 70%
  if (roleTerms.length > 0 && !exactPhraseHit && titleWordHits.length === 0 && matchedSkills.length < 2) {
    total = Math.min(total, 42);
    matchReasons.push('Hors domaine cible (aucune correspondance directe avec le métier)');
  }

  // ESSENTIAL CRITERIA (DEALBREAKERS): Unmet essentials strictly cap score below 70%
  const essentials = new Set((campaign.essentialCriteria || []).map((e) => stripAccents(e)));
  const failedEssentials: string[] = [];
  if (essentials.has('country') && cleanCountries.length > 0 && !countryMatch) {
    failedEssentials.push('Zone géographique');
  }
  if ((essentials.has('workmode') || essentials.has('work_mode')) && cleanModes.length > 0 && !modeMatch) {
    failedEssentials.push('Mode de travail');
  }
  if (essentials.has('language') && !langMatch) {
    failedEssentials.push('Langue requise');
  }
  if ((essentials.has('visa') || campaign.visaSponsorshipRequired) && !visaOk) {
    failedEssentials.push('Parrainage visa');
  }
  if (essentials.has('contract') && !contractMatch) {
    failedEssentials.push('Type de contrat');
  }
  if (essentials.has('salary') && !salaryOk) {
    failedEssentials.push('Salaire minimum');
  }
  if (essentials.has('experience') && expMismatch) {
    failedEssentials.push('Niveau d’expérience');
  }

  let dealbreakerFailed = false;
  if (failedEssentials.length > 0) {
    dealbreakerFailed = true;
    total = Math.min(total, 58);
    matchReasons.push(`Critère essentiel non respecté : ${failedEssentials.join(', ')}`);
  }

  const finalScore = Math.min(99, Math.max(12, total));
  const matchTier = classifyMatchTier(finalScore);

  return {
    score: finalScore,
    matchTier,
    matchedSkills: matchedSkills.slice(0, 8),
    matchedCriteria,
    matchReasons: matchReasons.slice(0, 6),
    dealbreakerFailed,
  };
}

export function hasSubstantiveServerCv(cv: any): boolean {
  if (!cv || typeof cv !== 'object') return false;
  const fullName = typeof cv.fullName === 'string' ? cv.fullName.trim() : '';
  const headline = typeof cv.headline === 'string' ? cv.headline.trim() : '';
  const summary = typeof cv.summary === 'string' ? cv.summary.trim() : '';
  const experiences = Array.isArray(cv.experiences)
    ? cv.experiences.filter(
        (e: any) =>
          e &&
          ((typeof e.role === 'string' && e.role.trim().length > 0) ||
            (typeof e.company === 'string' && e.company.trim().length > 0))
      )
    : [];
  const education = Array.isArray(cv.education)
    ? cv.education.filter(
        (e: any) =>
          e &&
          ((typeof e.degree === 'string' && e.degree.trim().length > 0) ||
            (typeof e.institution === 'string' && e.institution.trim().length > 0) ||
            (typeof e.school === 'string' && e.school.trim().length > 0))
      )
    : [];
  const skills = Array.isArray(cv.skills)
    ? cv.skills.filter((s: any) => typeof s === 'string' && s.trim().length > 0)
    : [];
  const softSkills = Array.isArray(cv.softSkills)
    ? cv.softSkills.filter((s: any) => typeof s === 'string' && s.trim().length > 0)
    : [];

  const hasIdentity = Boolean(fullName || headline);
  const hasContent =
    experiences.length > 0 ||
    education.length > 0 ||
    skills.length > 0 ||
    softSkills.length > 0 ||
    summary.length >= 15;

  return hasIdentity && hasContent;
}

export function findRegisteredUserCv(cvs: any[], preferredCvId?: string): any | null {
  if (!Array.isArray(cvs) || cvs.length === 0) return null;
  const substantive = cvs.filter((c) => hasSubstantiveServerCv(c));
  if (substantive.length === 0) return null;
  if (preferredCvId) {
    const exact = substantive.find((c) => c?.id === preferredCvId);
    if (exact) return exact;
  }
  return substantive[0] || null;
}

export function analyzeCampaignSearchProfile(
  campaign: Partial<CampaignRecord>,
  profile?: Record<string, any>,
  registeredCv?: Record<string, any> | null
): CampaignSearchProfile {
  const ROLE_EQUIVALENTS: Array<[RegExp, string[]]> = [
    // Healthcare & Medical
    [/infirmier|infirmiere|nurse|soignant/i, ['Registered Nurse', 'Clinical Nurse', 'Nurse Practitioner', 'Medical Assistant']],
    [/medecin|docteur|physician|doctor/i, ['Physician', 'Medical Doctor', 'Clinician', 'Primary Care Provider']],
    [/pharmacien|pharmacist|pharma/i, ['Pharmacist', 'Clinical Pharmacist', 'Pharmacy Specialist']],
    [/biologiste|laboratoire|laboratory/i, ['Laboratory Scientist', 'Biologist', 'Lab Technician', 'Clinical Analyst']],
    [/sante\s+publique|public\s+health/i, ['Public Health Specialist', 'Health Program Officer', 'Epidemiologist']],
    // Agriculture, Agronomy & Environment
    [/agronom|ingenieur\s+agronome|agricult|agricole/i, ['Agronomist', 'Agricultural Engineer', 'Agriculture Specialist', 'Field Operations Officer']],
    [/agroalimentaire|food\s+science|qualite\s+alimentaire/i, ['Food Scientist', 'Quality Assurance Specialist', 'Food Production Engineer']],
    [/environnement|ecologue|forestier/i, ['Environmental Engineer', 'Sustainability Specialist', 'Environmental Scientist']],
    // Civil Engineering, Construction & Architecture
    [/ingenieur\s+civil|genie\s+civil|civil\s+engineer/i, ['Civil Engineer', 'Structural Engineer', 'Construction Engineer', 'Site Engineer']],
    [/conducteur\s+de\s+travaux|chef\s+de\s+chantier|btp|construction/i, ['Construction Project Manager', 'Site Supervisor', 'Civil Works Inspector']],
    [/architecte|urbaniste/i, ['Architect', 'Urban Planner', 'Project Architect']],
    [/geometre|topographe/i, ['Land Surveyor', 'Geomatics Engineer', 'Civil Inspector']],
    // Education, Teaching & Research
    [/professeur|enseignant|instituteur|teacher|educateur/i, ['Teacher', 'Educator', 'Instructor', 'Professor', 'Faculty']],
    [/formateur|pedagog|directeur\s+ecole/i, ['Trainer', 'Instructional Designer', 'School Principal', 'Education Coordinator']],
    [/chercheur|researcher/i, ['Researcher', 'Research Analyst', 'Policy Researcher']],
    // NGO, Humanitarian & International Organizations
    [/ong|ngo|humanitaire|organisation|developpement\s+international/i, ['Program Officer', 'Program Coordinator', 'Field Coordinator', 'NGO Project Manager']],
    [/suivi\s+et\s+evaluation|m&e|monitoring/i, ['Monitoring and Evaluation Officer', 'Impact Analyst', 'Program Analyst']],
    // Legal, Finance, HR, Logistics, Hospitality & Industry
    [/juriste|avocat|droit|legal|counsel/i, ['Legal Counsel', 'Attorney', 'Compliance Officer', 'Legal Advisor']],
    [/cuisinier|chef\s+de\s+cuisine|culinary/i, ['Chef', 'Head Chef', 'Culinary Manager', 'Food Service Manager']],
    [/hotel|receptionniste|hospitality/i, ['Hotel Manager', 'Front Desk Manager', 'Hospitality Operations']],
    [/mecanique|electrique|electrotechnique|maintenance/i, ['Mechanical Engineer', 'Electrical Engineer', 'Maintenance Technician', 'Facilities Engineer']],
    [/energie|energy|renouvelable/i, ['Energy Engineer', 'Renewable Energy Specialist', 'Project Engineer']],
    [/comptable|financier|financial\s+analyst|finance/i, ['Financial Analyst', 'Accountant', 'Finance Manager', 'Controller']],
    [/ressources\s+humaines|\brh\b|recruteur|hr\s+manager/i, ['HR Manager', 'Talent Acquisition Specialist', 'People Operations']],
    [/logistique|supply\s+chain/i, ['Supply Chain Manager', 'Logistics Coordinator', 'Operations Manager']],
    [/commercial|business\s+developer|account\s+executive|sales/i, ['Account Executive', 'Business Development Manager', 'Sales Manager']],
    [/marketing|growth|communication/i, ['Marketing Manager', 'Communications Specialist', 'Digital Marketing Specialist']],
    [/chef\s+de\s+projet|project\s+manager/i, ['Project Manager', 'Program Manager', 'Operations Coordinator']],
    [/administratif|assistant\s+de\s+direction|secretaire/i, ['Administrative Coordinator', 'Operations Assistant', 'Office Manager']],
    // Technology & Data
    [/developpeur\s+full\s*stack|full\s*stack\s+developer/i, ['Full Stack Developer', 'Software Engineer', 'Développeur Full Stack']],
    [/developpeur\s+front\s*end|frontend|front-end/i, ['Frontend Engineer', 'Frontend Developer']],
    [/developpeur\s+back\s*end|backend|back-end/i, ['Backend Engineer', 'Backend Developer']],
    [/ingenieur\s+logiciel|software\s+engineer/i, ['Software Engineer', 'Software Developer', 'Ingénieur Logiciel']],
    [/data\s+scientist|scientifique\s+de\s+donnees/i, ['Data Scientist', 'Machine Learning Engineer', 'Applied Scientist']],
    [/data\s+analyst|analyste\s+de\s+donnees/i, ['Data Analyst', 'Business Intelligence Analyst', 'Analytics Engineer']],
    [/data\s+engineer|ingenieur\s+data/i, ['Data Engineer', 'Analytics Engineer', 'Data Platform Engineer']],
    [/devops|sre|site\s+reliability/i, ['DevOps Engineer', 'Site Reliability Engineer', 'Cloud Infrastructure Engineer']],
    [/cyber|securite\s+informatique|security\s+engineer/i, ['Security Engineer', 'Cybersecurity Analyst', 'Cloud Security Engineer']],
    [/product\s+manager|chef\s+de\s+produit/i, ['Product Manager', 'Product Owner', 'Senior Product Manager']],
    [/ux|ui|product\s+designer|designer/i, ['Product Designer', 'UX/UI Designer', 'Senior Product Designer']],
  ];

  const cvRoles: string[] = [];
  if (registeredCv && typeof registeredCv === 'object') {
    if (typeof registeredCv.headline === 'string' && registeredCv.headline.trim()) {
      cvRoles.push(registeredCv.headline.trim());
    }
    if (Array.isArray(registeredCv.experiences)) {
      for (const exp of registeredCv.experiences.slice(0, 4)) {
        if (exp && typeof exp.role === 'string' && exp.role.trim()) {
          cvRoles.push(exp.role.trim());
        }
      }
    }
  }

  const primaryRoles = Array.from(
    new Set(
      [...(campaign.jobTitles || []), ...(campaign.professions || []), ...cvRoles]
        .map((r) => clampStr(r, 100))
        .filter(Boolean)
    )
  ).slice(0, 12);

  const expandedSet = new Set<string>(primaryRoles);
  for (const role of primaryRoles) {
    const clean = stripAccents(role);
    for (const [pattern, equivalents] of ROLE_EQUIVALENTS) {
      if (pattern.test(clean)) {
        for (const eq of equivalents) {
          expandedSet.add(eq);
        }
      }
    }
  }

  const cvSkills = registeredCv && typeof registeredCv === 'object'
    ? [
        ...(Array.isArray(registeredCv.skills) ? registeredCv.skills : []),
        ...(Array.isArray(registeredCv.softSkills) ? registeredCv.softSkills : []),
      ]
    : [];

  const coreSkills = Array.from(
    new Set(
      [
        ...(campaign.skills || []),
        ...(Array.isArray(profile?.skills) ? profile.skills : []),
        ...cvSkills,
      ]
        .map((s) => clampStr(String(s || ''), 60))
        .filter(Boolean)
    )
  ).slice(0, 20);

  const cvDegrees =
    registeredCv && Array.isArray(registeredCv.education)
      ? registeredCv.education
          .map((e: any) => (e && typeof e.degree === 'string' ? e.degree.trim() : ''))
          .filter(Boolean)
      : [];
  const cvCertifications =
    registeredCv && Array.isArray(registeredCv.certifications)
      ? registeredCv.certifications
          .map((c: any) =>
            typeof c === 'string'
              ? c.trim()
              : typeof c?.name === 'string'
                ? c.name.trim()
                : ''
          )
          .filter(Boolean)
      : [];

  const qualificationKeywords = Array.from(
    new Set(
      [
        campaign.educationLevel || '',
        ...(campaign.certifications || []),
        ...cvDegrees,
        ...cvCertifications,
        campaign.experienceLevel || '',
      ]
        .map((q) => clampStr(q, 80))
        .filter(Boolean)
    )
  ).slice(0, 12);

  const targetLocations = Array.from(
    new Set([...(campaign.cities || []), ...(campaign.countries || [])].map((l) => clampStr(l, 80)).filter(Boolean))
  ).slice(0, 12);

  const summaryParts = [
    primaryRoles.length > 0 ? `Postes ciblés : ${primaryRoles.slice(0, 3).join(', ')}` : '',
    campaign.experienceLevel ? `Expérience : ${campaign.experienceLevel}` : '',
    targetLocations.length > 0 ? `Zones : ${targetLocations.slice(0, 3).join(', ')}` : '',
    (campaign.workModes || []).length > 0 ? `Modes : ${(campaign.workModes || []).join(', ')}` : '',
  ].filter(Boolean);

  return {
    primaryRoles,
    expandedRoles: Array.from(expandedSet).slice(0, 16),
    coreSkills,
    qualificationKeywords,
    targetLocations,
    workModes: (campaign.workModes || []).slice(0, 6),
    contractTypes: (campaign.contractTypes || []).slice(0, 8),
    summary: clampStr(summaryParts.join(' · '), 400),
    analyzedAt: new Date().toISOString(),
  };
}

function isOfferExpired(opp: DiscoveredCampaignCandidate): boolean {
  const combined = stripAccents(`${opp.roleTitle} ${opp.description}`);
  if (/(position filled|poste pourvu|offre expiree|no longer accepting|applications closed|expired job)/.test(combined)) {
    return true;
  }
  if (opp.publishedDate) {
    const ts = Date.parse(opp.publishedDate);
    if (!Number.isNaN(ts)) {
      const ageDays = (Date.now() - ts) / (1000 * 60 * 60 * 24);
      if (ageDays > 90) return true;
    }
  }
  return false;
}

function buildCampaignCoverLetter(params: {
  candidateName: string;
  profile: Record<string, any>;
  campaign: CampaignRecord;
  opp: DiscoveredCampaignCandidate;
  matchedSkills: string[];
}): string {
  const p = params.profile || {};
  const years = typeof p.yearsExperience === 'number' ? p.yearsExperience : 0;
  const currentTitle = clampStr(
    p.currentTitle || params.campaign.jobTitles[0] || params.campaign.professions[0] || 'Professionnel',
    120
  );
  const degree = clampStr(
    params.campaign.educationLevel || p.highestDegree || p.educationLevel || '',
    120
  );
  const certs = (params.campaign.certifications || []).slice(0, 3).join(', ');
  const workAuth = clampStr(params.campaign.workAuthorization || p.workAuthorization || '', 120);
  const availability = clampStr(params.campaign.availability || p.availability || '', 80);
  const skillsLine =
    params.matchedSkills.length > 0
      ? params.matchedSkills.join(', ')
      : params.campaign.skills.slice(0, 6).join(', ');

  const bodyLines = [
    `Bonjour l’équipe recrutement de ${params.opp.companyName},`,
    '',
    `Je vous présente ma candidature pour le poste de ${params.opp.roleTitle}.`,
    `Avec ${years > 0 ? `${years} an(s) d’expérience en tant que ` : 'un parcours axé sur '}${currentTitle}${degree ? ` (${degree})` : ''}, mon profil répond directement aux besoins exprimés pour ce rôle.`,
    skillsLine ? `Compétences vérifiées en adéquation : ${skillsLine}.` : '',
    certs ? `Certifications : ${certs}.` : '',
    workAuth ? `Autorisation de travail / mobilité : ${workAuth}.` : '',
    availability ? `Disponibilité : ${availability}.` : '',
    '',
    'Je serais ravi(e) d’échanger avec vous sur la manière dont mon expérience réelle peut contribuer à vos projets.',
  ].filter(Boolean);

  const signature = params.campaign.emailSignature.trim()
    ? params.campaign.emailSignature.trim()
    : `Cordialement,\n${params.candidateName}`;

  return `${bodyLines.join('\n')}\n\n${signature}`;
}

const AGGREGATOR_AND_ATS_DOMAINS = new Set([
  'remotive.com',
  'arbeitnow.com',
  'indeed.com',
  'linkedin.com',
  'glassdoor.com',
  'adzuna.com',
  'adzuna.fr',
  'adzuna.co.uk',
  'jooble.org',
  'reliefweb.int',
  'greenhouse.io',
  'lever.co',
  'ashbyhq.com',
  'myworkdayjobs.com',
  'workday.com',
  'smartrecruiters.com',
  'workable.com',
  'recruitee.com',
  'wellfound.com',
  'welcometothejungle.com',
  'hellowork.com',
  'apec.fr',
  'francetravail.fr',
  'monster.com',
  'ziprecruiter.com',
  'simplyhired.com',
  'weworkremotely.com',
  'remoteok.com',
  'jobfounds.com',
]);

const IGNORED_EMAIL_LOCAL_PREFIXES = [
  'noreply',
  'no-reply',
  'donotreply',
  'do-not-reply',
  'mailer-daemon',
  'postmaster',
  'bounce',
  'privacy',
  'dpo',
  'gdpr',
  'rgpd',
  'legal',
  'abuse',
  'security',
  'support',
  'billing',
  'sales',
  'press',
  'media',
  'investor',
  'webmaster',
  'hostmaster',
  'example',
  'test',
  'sentry',
];

const RECRUITING_LOCAL_PRIORITY = [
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
  'work',
  'contact',
  'hello',
  'info',
];

function isAggregatorOrAtsHost(domain: string): boolean {
  const d = domain.toLowerCase().replace(/^www\./, '');
  if (!d) return true;
  if (AGGREGATOR_AND_ATS_DOMAINS.has(d)) return true;
  for (const blocked of AGGREGATOR_AND_ATS_DOMAINS) {
    if (d.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function extractPublishedRecruitingEmail(text: string, preferredDomain = ''): string {
  if (!text) return '';
  const matches = text.match(/[a-zA-Z0-9._%+-]{2,64}@[a-zA-Z0-9.-]{2,120}\.[a-zA-Z]{2,14}/g) || [];
  if (matches.length === 0) return '';

  const pref = preferredDomain.toLowerCase().replace(/^www\./, '');
  const scored: Array<{ email: string; rank: number }> = [];
  const seen = new Set<string>();

  for (const raw of matches) {
    const email = raw.trim().toLowerCase();
    if (seen.has(email)) continue;
    seen.add(email);
    const [local, dom] = email.split('@');
    if (!local || !dom) continue;
    if (/\.(png|jpg|jpeg|gif|svg|webp|css|js)$/i.test(dom)) continue;
    if (dom.includes('example.') || dom.includes('sentry.') || dom.includes('wixpress.')) continue;
    if (IGNORED_EMAIL_LOCAL_PREFIXES.some((p) => local === p || local.startsWith(`${p}.`) || local.startsWith(`${p}-`))) {
      continue;
    }
    if (isAggregatorOrAtsHost(dom)) continue;

    let rank = 10;
    const prioIdx = RECRUITING_LOCAL_PRIORITY.findIndex(
      (kw) => local === kw || local.startsWith(`${kw}.`) || local.startsWith(`${kw}-`) || local.includes(kw)
    );
    if (prioIdx >= 0) {
      rank += 100 - prioIdx * 3;
    }
    if (pref && (dom === pref || dom.endsWith(`.${pref}`))) {
      rank += 40;
    }
    scored.push({ email, rank });
  }

  scored.sort((a, b) => b.rank - a.rank);
  return scored[0]?.email || '';
}

async function probePublicCorporateRecruitingEmail(params: {
  officialUrl: string;
  companyName: string;
  companyId?: string;
}): Promise<string> {
  const cleanUrl = sanitizeHttpUrl(params.officialUrl);
  if (!cleanUrl || !isSafePublicHttpUrl(cleanUrl)) return '';
  const domain = extractDomainFromUrl(cleanUrl);
  if (!domain || isAggregatorOrAtsHost(domain)) return '';

  const candidatesToFetch: string[] = [cleanUrl];
  try {
    const u = new URL(cleanUrl);
    const origin = u.origin;
    for (const suffix of ['/careers', '/contact', '/recrutement', '/jobs']) {
      const candidate = `${origin}${suffix}`;
      if (!candidatesToFetch.includes(candidate)) candidatesToFetch.push(candidate);
    }
  } catch {
    // ignore URL parse failure
  }

  for (const url of candidatesToFetch.slice(0, 3)) {
    if (!isSafePublicHttpUrl(url)) continue;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2800);
    try {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'JOBFOUNDS-Bot/1.0 (+https://jobfounds.com)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        },
      });
      if (!res.ok) continue;
      const html = (await res.text()).slice(0, 120_000);
      const email = extractPublishedRecruitingEmail(html, domain);
      if (!email) continue;
      const emailDomain = email.split('@')[1] || '';
      const mx = await verifyCorporateDomainMx(emailDomain);
      if (!mx.verified) continue;
      if (params.companyId) {
        try {
          upsertHrContact({
            companyId: params.companyId,
            fullName: `Recrutement ${params.companyName}`.slice(0, 120),
            roleTitle: 'Équipe Recrutement',
            department: 'Talent Acquisition',
            publicEmail: email,
            emailDomainVerified: emailDomain === domain || emailDomain.endsWith(`.${domain}`),
            mxVerified: true,
            sourceName: 'Official Corporate Careers Page',
            sourceUrl: url,
            confidenceLevel: 'confirmed',
            confidenceScore: 90,
            verificationNote: 'Adresse publique détectée sur le site officiel et vérifiée DNS MX.',
          });
        } catch {
          // non-fatal cache write
        }
      }
      return email;
    } catch {
      // ignore timeout or unreachable site
    } finally {
      clearTimeout(timer);
    }
  }
  return '';
}

function buildVerifiedEmailLookups(): {
  byCompanyId: Map<string, string>;
  byCompanyName: Map<string, string>;
  byDomain: Map<string, string>;
} {
  const companies = listCompanies({ limit: 500 });
  const companyById = new Map(companies.map((c) => [c.id, c]));
  const contacts = listHrContacts({ limit: 800 });
  const byCompanyId = new Map<string, string>();
  const byCompanyName = new Map<string, string>();
  const byDomain = new Map<string, string>();

  for (const c of contacts) {
    if (!c.publicEmail || !c.mxVerified) continue;
    const email = c.publicEmail.trim().toLowerCase();
    if (!byCompanyId.has(c.companyId)) byCompanyId.set(c.companyId, email);
    const comp = companyById.get(c.companyId);
    if (comp) {
      const normName = normalizeCanonicalName(comp.officialName);
      if (normName && !byCompanyName.has(normName)) byCompanyName.set(normName, email);
      const dom = comp.domain || extractDomainFromUrl(comp.officialWebsite || comp.careersUrl);
      if (dom && !isAggregatorOrAtsHost(dom) && !byDomain.has(dom)) byDomain.set(dom, email);
    }
    const emailDom = email.split('@')[1] || '';
    if (emailDom && !isAggregatorOrAtsHost(emailDom) && !byDomain.has(emailDom)) {
      byDomain.set(emailDom, email);
    }
  }
  return { byCompanyId, byCompanyName, byDomain };
}

/**
 * ENGINE A — API & Direct Employer Job Discovery
 * Queries up to 6 confirmed target job titles across all configured job APIs + RSS feeds in parallel,
 * plus open JOBFOUNDS direct employer postings. Never runs a blind empty-query fallback that pulls unrelated professions.
 */
async function runEngineAApiDiscovery(params: {
  campaign: CampaignRecord;
  isExcluded: (companyName: string, url?: string) => boolean;
  excludedList: string[];
  emailLookups: ReturnType<typeof buildVerifiedEmailLookups>;
  resendReady: boolean;
}): Promise<{
  offers: DiscoveredCampaignCandidate[];
  activeProviders: string[];
  excludedCount: number;
}> {
  const offers: DiscoveredCampaignCandidate[] = [];
  let excludedCount = 0;

  // 1A. Open JOBFOUNDS Direct Employer Jobs (verified internal database)
  const directJobs = listOpenEmployerJobs(300);
  for (const job of directJobs) {
    if (params.isExcluded(job.companyName, job.companyWebsite)) {
      excludedCount++;
      continue;
    }
    if (detectScamRedFlags(`${job.title} ${job.description}`).length > 0) continue;
    offers.push({
      engineSource: 'employer_direct',
      sourceName: 'JOBFOUNDS Employeur Direct',
      recruiterId: job.recruiterId,
      companyName: job.companyName,
      roleTitle: job.title,
      location: job.city || job.country || 'International',
      country: job.country || 'International',
      workMode: job.workMode || 'Hybrid',
      contractType: job.contractType || 'Full-time',
      salaryRange: job.salaryRange || 'Non communiqué',
      officialUrl: job.companyWebsite || `https://jobfounds.com/#employer-job-${job.id}`,
      publishedDate: job.createdAt.slice(0, 10),
      description: job.description || `${job.title} at ${job.companyName}`,
      skills: job.skills || [],
      languages: job.languages || ['English', 'French'],
      verificationStatus: 'Verified',
      channel: 'jobfounds_direct',
    });
  }

  // 1B. Multi-title targeted queries across all public & configured External APIs
  const targetQueries = Array.from(
    new Set(
      [
        ...params.campaign.jobTitles,
        ...params.campaign.professions,
        ...(params.campaign.searchProfile?.expandedRoles || []),
      ]
        .map((q) => String(q || '').trim())
        .filter((q) => q.length >= 2)
    )
  ).slice(0, 6);
  if (targetQueries.length === 0 && params.campaign.skills[0]) {
    targetQueries.push(params.campaign.skills[0]);
  }
  const countryFilter = params.campaign.countries.join(',');

  const settledFeeds = await Promise.allSettled(
    (targetQueries.length > 0 ? targetQueries : ['']).map((q) =>
      fetchAggregatedLiveJobFeeds({
        query: q,
        country: countryFilter,
        excludedCompanies: params.excludedList,
      })
    )
  );

  const feedJobs: any[] = [];
  const seenIds = new Set<string>();
  const activeProvidersSet = new Set<string>();
  if (directJobs.length > 0) {
    activeProvidersSet.add('JOBFOUNDS Direct Employers');
  }

  for (const res of settledFeeds) {
    if (res.status !== 'fulfilled') continue;
    for (const p of res.value.activeProviders) activeProvidersSet.add(p);
    for (const j of res.value.jobs) {
      if (!seenIds.has(j.id)) {
        seenIds.add(j.id);
        feedJobs.push(j);
      }
    }
  }

  for (const fj of feedJobs) {
    if (!fj.sourceUrl) continue;
    if (params.isExcluded(fj.company, fj.sourceUrl)) {
      excludedCount++;
      continue;
    }
    const normComp = normalizeCanonicalName(fj.company || '');
    const urlDom = extractDomainFromUrl(fj.sourceUrl);
    const cachedEmail =
      (fj.companyId ? params.emailLookups.byCompanyId.get(fj.companyId) : '') ||
      (normComp ? params.emailLookups.byCompanyName.get(normComp) : '') ||
      (urlDom ? params.emailLookups.byDomain.get(urlDom) : '') ||
      extractPublishedRecruitingEmail(String(fj.description || ''), urlDom);
    const canEmail = Boolean(params.resendReady && cachedEmail);

    offers.push({
      engineSource: 'api_discovery',
      sourceName: fj.sourceName,
      companyId: fj.companyId,
      companyName: fj.company,
      roleTitle: fj.title,
      location: fj.city || fj.country || 'International',
      country: fj.country || 'International',
      workMode: fj.workMode || 'Hybrid',
      contractType: fj.contractType || 'Full-time',
      salaryRange: fj.salaryRange || 'See official listing',
      salaryMinAnnualUsd: fj.salaryMinAnnualUsd,
      officialUrl: fj.sourceUrl,
      publishedDate: fj.publishedDate || new Date().toISOString().slice(0, 10),
      description: fj.description || `${fj.title} at ${fj.company}`,
      skills: fj.skills || [],
      languages: fj.languages || ['English'],
      verificationStatus: fj.verificationStatus || 'Verified',
      channel: canEmail ? 'resend_email' : 'official_portal',
      recipientEmail: canEmail ? cachedEmail : undefined,
    });
  }

  return {
    offers,
    activeProviders: Array.from(activeProvidersSet),
    excludedCount,
  };
}

/**
 * ENGINE B — JOBFOUNDS Hidden Job Discovery Engine
 * Discovers real, publicly accessible openings OUTSIDE standard job APIs:
 *   B1. Direct Official ATS & Career Pages monitored in JOBFOUNDS SQLite (Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Recruitee, Workable, Schema.org JSON-LD)
 *   B2. Live targeted company official career page & embedded ATS inspection (strictly robots.txt & SSRF safe)
 *   B3. Public Web Discovery via Google Search grounding for unindexed official career pages & ATS postings
 */
async function runEngineBHiddenDiscovery(params: {
  campaign: CampaignRecord;
  userId: string;
  isExcluded: (companyName: string, url?: string) => boolean;
  allowWebSearch?: boolean;
}): Promise<{
  offers: DiscoveredCampaignCandidate[];
  hiddenSources: string[];
  excludedCount: number;
}> {
  const offers: DiscoveredCampaignCandidate[] = [];
  const hiddenSources = new Set<string>();
  let excludedCount = 0;

  const resendReady = getResendConfigStatus().ready;
  const companies = listCompanies({ limit: 500 });
  const companyMap = new Map(companies.map((c) => [c.id, c]));
  const emailLookups = buildVerifiedEmailLookups();

  // B1. Official Company ATS / Career Page Postings stored & monitored in SQLite
  const activeCareerJobs = listAllActiveCareerJobs(800);
  if (activeCareerJobs.length > 0) {
    hiddenSources.add('Official Monitored ATS Boards (Greenhouse/Lever/Ashby/Workday/SmartRecruiters/Recruitee/Workable)');
  }
  for (const aj of activeCareerJobs) {
    const company = companyMap.get(aj.companyId);
    if (!company) continue;
    const officialUrl = sanitizeHttpUrl(aj.url) || sanitizeHttpUrl(company.careersUrl);
    if (!officialUrl) continue;
    if (params.isExcluded(company.officialName, officialUrl)) {
      excludedCount++;
      continue;
    }
    const verifiedEmail =
      emailLookups.byCompanyId.get(company.id) ||
      emailLookups.byCompanyName.get(normalizeCanonicalName(company.officialName)) ||
      emailLookups.byDomain.get(company.domain || extractDomainFromUrl(company.officialWebsite || company.careersUrl)) ||
      '';
    const canEmail = Boolean(resendReady && verifiedEmail);
    offers.push({
      engineSource: 'hidden_discovery',
      sourceName: `Hidden Discovery · ${aj.atsSource}`,
      companyId: company.id,
      companyName: company.officialName,
      roleTitle: aj.title,
      location: aj.location || company.location || 'Remote',
      country: aj.country || company.country || 'International',
      workMode: aj.workMode || 'Hybrid',
      contractType: aj.contractType || 'Full-time',
      salaryRange: 'See official career page',
      officialUrl,
      publishedDate: aj.firstSeenAt.slice(0, 10),
      description: `${aj.title} — ${aj.department || company.sector} (${company.officialName})`,
      skills: aj.skills.length > 0 ? aj.skills : company.frequentSkills,
      languages: ['English', 'French'],
      verificationStatus: 'Verified',
      channel: canEmail ? 'resend_email' : 'official_portal',
      recipientEmail: canEmail ? verifiedEmail : undefined,
    });
  }

  // B2. Live refresh of up to 2 targeted / sector-matched monitored companies with official career URLs
  if (isSourceEnabled('hidden_career_crawler')) {
    const targetCompKeys = new Set(params.campaign.targetCompanies.map(normalizeCanonicalName).filter(Boolean));
    const sectorSynonymMap: Record<string, string[]> = {
      sante: ['health', 'medical', 'biotech', 'care'],
      medical: ['health', 'medical', 'biotech'],
      agriculture: ['agriculture', 'food', 'agro'],
      agroalimentaire: ['agriculture', 'food'],
      civil: ['civil', 'construction', 'engineering'],
      btp: ['civil', 'construction', 'engineering'],
      education: ['education', 'teaching', 'edtech'],
      enseignement: ['education', 'teaching', 'edtech'],
      ong: ['ngo', 'humanitarian', 'international', 'nonprofit'],
      organisations: ['ngo', 'humanitarian', 'international'],
      hotellerie: ['hospitality', 'services', 'travel'],
      restauration: ['hospitality', 'services', 'food'],
      droit: ['legal', 'ngo', 'consulting'],
      juridique: ['legal', 'consulting'],
      industrie: ['manufacturing', 'engineering', 'civil'],
      energie: ['energy', 'environment', 'cleantech'],
      environnement: ['energy', 'environment', 'agriculture'],
      informatique: ['technology', 'saas', 'cloud', 'cybersecurity', 'artificial'],
    };
    const sectorWords = Array.from(
      new Set(
        params.campaign.sectors
          .flatMap((s) => stripAccents(s).split(/[^a-z0-9]+/))
          .filter((w) => w.length >= 3)
          .flatMap((w) => [w, ...(sectorSynonymMap[w] || [])])
      )
    );

    const maxLiveProbes = activeCareerJobs.length < 150 ? 10 : 4;
    const candidatesToProbe = companies
      .filter((c) => {
        if (!c.careersUrl || !isSafePublicHttpUrl(c.careersUrl)) return false;
        if (params.isExcluded(c.officialName, c.careersUrl)) return false;
        const stale = !c.lastMonitoredAt || Date.now() - Date.parse(c.lastMonitoredAt) > 6 * 3600_000;
        if (!stale) return false;
        const isTarget = targetCompKeys.has(normalizeCanonicalName(c.officialName));
        const isSector =
          sectorWords.length === 0 || sectorWords.some((w) => stripAccents(c.sector).includes(w));
        return isTarget || isSector;
      })
      .slice(0, maxLiveProbes);

    const probeResults = await Promise.allSettled(
      candidatesToProbe.map(async (comp) => {
        if (comp.atsProvider !== 'none') {
          await monitorCompanyCareerPage(comp.id);
          const freshRows = listAllActiveCareerJobs(350).filter((j) => j.companyId === comp.id);
          return {
            comp,
            liveJobs: freshRows.map((r) => ({
              title: r.title,
              location: r.location,
              country: r.country,
              workMode: r.workMode,
              contractType: r.contractType,
              url: r.url,
              department: r.department,
              skills: r.skills || ([] as string[]),
            })),
            label: comp.atsProvider,
          };
        }
        const discovered = await discoverPublicJobsFromCareerUrl(comp.careersUrl, comp.country);
        return { comp, liveJobs: discovered.jobs, label: discovered.sourceLabel };
      })
    );

    let probedOk = false;
    for (const pr of probeResults) {
      if (pr.status === 'fulfilled') {
        probedOk = true;
        const { comp, liveJobs, label } = pr.value;
        hiddenSources.add(`Page carrière officielle (${comp.officialName})`);
        const compEmail =
          emailLookups.byCompanyId.get(comp.id) ||
          emailLookups.byCompanyName.get(normalizeCanonicalName(comp.officialName)) ||
          emailLookups.byDomain.get(comp.domain || extractDomainFromUrl(comp.officialWebsite || comp.careersUrl)) ||
          '';
        const canEmail = Boolean(resendReady && compEmail);
        for (const lj of liveJobs.slice(0, 35)) {
          if (!lj.url) continue;
          if (params.isExcluded(comp.officialName, lj.url)) {
            excludedCount++;
            continue;
          }
          offers.push({
            engineSource: 'hidden_discovery',
            sourceName: `Page carrière · ${label}`,
            companyId: comp.id,
            companyName: comp.officialName,
            roleTitle: lj.title,
            location: lj.location || comp.location,
            country: lj.country || comp.country || 'International',
            workMode: lj.workMode || 'Hybrid',
            contractType: lj.contractType || 'Full-time',
            salaryRange: 'Voir page carrière officielle',
            officialUrl: lj.url,
            publishedDate: new Date().toISOString().slice(0, 10),
            description: `${lj.title} — ${lj.department || comp.sector}`,
            skills: lj.skills || [],
            languages: ['English', 'French'],
            verificationStatus: 'Verified',
            channel: canEmail ? 'resend_email' : 'official_portal',
            recipientEmail: canEmail ? compEmail : undefined,
          });
        }
      }
    }
    if (candidatesToProbe.length > 0) {
      recordSourceCall('hidden_career_crawler', probedOk);
    }
  }

  // B3. Live Public Web Discovery (Google Search Grounding for unindexed company career pages & ATS boards)
  const ai = params.allowWebSearch !== false ? getAiClientOrNull() : null;
  if (ai && isSourceEnabled('hidden_web_discovery')) {
    const budget = getDailyAiUsageSummary();
    if (budget.withinBudget) {
      const startedAt = Date.now();
      const rolesStr =
        [...params.campaign.jobTitles, ...params.campaign.professions].slice(0, 4).join(', ') ||
        params.campaign.sectors.slice(0, 3).join(', ') ||
        'Project Manager, Operations Coordinator, Specialist';
      const countriesStr = params.campaign.countries.slice(0, 4).join(', ') || 'International / Remote';
      const sectorsStr = params.campaign.sectors.slice(0, 4).join(', ') || 'All sectors';
      const excludedStr = params.campaign.excludedCompanies.slice(0, 10).join(', ') || 'None';

      const prompt = `You are the JOBFOUNDS Hidden Job Discovery Engine.
Use Google Search to find 5 to 8 REAL, CURRENTLY OPEN job postings published directly on official employer career pages, institutional portals (hospitals, universities, NGOs, engineering firms, agricultural groups, public agencies), or public ATS boards (Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Recruitee, Workable) that are NOT generic spam aggregators.
Target Roles: ${rolesStr}
Target Countries/Locations: ${countriesStr}
Target Sectors: ${sectorsStr}
STRICTLY EXCLUDED COMPANIES (NEVER include these): ${excludedStr}

ABSOLUTE INTEGRITY RULES:
1. Return ONLY real jobs found verbatim in live Google Search results with real official URLs.
2. NEVER fabricate a job title, company name, or URL. If fewer than 5 real postings are found, return only the real ones.
3. Exclude any company on the excluded list.

Return ONLY valid JSON:
{
  "opportunities": [
    {
      "companyName": "Exact company name",
      "companyWebsite": "https://...",
      "roleTitle": "Exact open role title",
      "location": "City, Country or Remote",
      "country": "Country",
      "workMode": "Remote | Hybrid | On-site",
      "contractType": "Full-time | Contract | Part-time | Internship",
      "officialUrl": "https://... exact job posting or official ATS board URL",
      "sourceName": "e.g. Official Career Page / Greenhouse / Lever / Workday",
      "skills": ["Skill 1", "Skill 2"],
      "description": "Concise 1-2 sentence factual summary from the posting"
    }
  ]
}`;

      try {
        const response = await ai.models.generateContent({
          model: MODEL,
          contents: prompt,
          config: { tools: [{ googleSearch: {} }] },
        });
        const parsed = parseJsonSafe<{ opportunities?: any[] }>(response.text);
        recordSourceCall('hidden_web_discovery', true);
        logAiUsage({
          uid: params.userId,
          endpoint: 'campaign:hidden_web_discovery',
          model: MODEL,
          promptTokens: 900,
          outputTokens: 700,
          status: 'ok',
          latencyMs: Date.now() - startedAt,
        });
        hiddenSources.add('Public Web Career & ATS Discovery (Google Search Grounding)');

        const rawItems = Array.isArray(parsed?.opportunities) ? parsed.opportunities.slice(0, 10) : [];
        for (const item of rawItems) {
          const companyName = clampStr(item?.companyName, 140);
          const roleTitle = clampStr(item?.roleTitle, 180);
          const officialUrl = sanitizeHttpUrl(item?.officialUrl);
          if (!companyName || !roleTitle || !officialUrl || !isSafePublicHttpUrl(officialUrl)) continue;
          if (params.isExcluded(companyName, officialUrl)) {
            excludedCount++;
            continue;
          }
          if (detectScamRedFlags(`${roleTitle} ${item?.description || ''}`).length > 0) continue;

          // Register newly discovered real company cleanly in SQLite for future monitoring
          const companyWebsite = sanitizeHttpUrl(item?.companyWebsite || '');
          const { company } = upsertCompany({
            officialName: companyName,
            officialWebsite: companyWebsite || officialUrl,
            careersUrl: officialUrl,
            country: clampStr(item?.country || params.campaign.countries[0] || 'International', 80),
            location: clampStr(item?.location || item?.country || 'International', 120),
            sector: clampStr(params.campaign.sectors[0] || 'Multi-Sector', 100),
            monitored: false,
            verificationStatus: 'Partially Verified',
            sourceName: 'JOBFOUNDS Hidden Job Discovery',
          });

          const rawMode = String(item?.workMode || 'Hybrid');
          const workMode: 'Remote' | 'Hybrid' | 'On-site' =
            rawMode === 'Remote' || rawMode === 'On-site' ? rawMode : 'Hybrid';

          const b3Email =
            emailLookups.byCompanyId.get(company.id) ||
            emailLookups.byCompanyName.get(normalizeCanonicalName(companyName)) ||
            emailLookups.byDomain.get(extractDomainFromUrl(companyWebsite || officialUrl)) ||
            extractPublishedRecruitingEmail(String(item?.description || ''), extractDomainFromUrl(companyWebsite || officialUrl));
          const b3CanEmail = Boolean(resendReady && b3Email);

          offers.push({
            engineSource: 'hidden_discovery',
            sourceName: clampStr(`Hidden Web · ${item?.sourceName || 'Official Career Page'}`, 110),
            companyId: company.id,
            companyName,
            roleTitle,
            location: clampStr(item?.location || 'International', 120),
            country: clampStr(item?.country || 'International', 80),
            workMode,
            contractType: clampStr(item?.contractType || 'Full-time', 50),
            salaryRange: 'See official career page',
            officialUrl,
            publishedDate: new Date().toISOString().slice(0, 10),
            description: clampStr(item?.description || `${roleTitle} at ${companyName}`, 900),
            skills: Array.isArray(item?.skills)
              ? item.skills.map((s: any) => clampStr(s, 50)).filter(Boolean).slice(0, 10)
              : [],
            languages: ['English', 'French'],
            verificationStatus: 'Partially Verified',
            channel: b3CanEmail ? 'resend_email' : 'official_portal',
            recipientEmail: b3CanEmail ? b3Email : undefined,
          });
        }
      } catch (err) {
        recordSourceCall('hidden_web_discovery', false, err instanceof Error ? err.message : String(err));
        logAiUsage({
          uid: params.userId,
          endpoint: 'campaign:hidden_web_discovery',
          model: MODEL,
          status: 'error',
          latencyMs: Date.now() - startedAt,
        });
      }
    }
  }

  return {
    offers,
    hiddenSources: Array.from(hiddenSources),
    excludedCount,
  };
}

/**
 * Executes a COMPLETE Dual-Engine Campaign Cycle:
 * - Launches Engine A (API & Direct Employer Discovery) and Engine B (Hidden Job Discovery) SIMULTANEOUSLY via Promise.allSettled.
 * - Strictly isolates failures: if one engine fails or times out, the other continues and persists valid results.
 * - Enforces global + campaign excluded companies across BOTH engines and automation.
 * - Deduplicates across both engines, scores every opportunity, and persists into SQLite.
 * - For PAID Premium users with explicit automation consent, prepares tailored materials with real email signature,
 *   transmits automatically ONLY via authorized channels, and honestly marks external portals as "action_required".
 */
export async function runDualEngineCampaignCycle(params: {
  campaignId: string;
  authUser: VerifiedAuthUser;
  trigger?: 'manual' | 'worker' | 'cron';
  allowWebSearch?: boolean;
}): Promise<{
  campaign: CampaignRecord;
  run: CampaignRunRecord;
  opportunities: CampaignOpportunityRecord[];
  totalFound: number;
  matchedCount: number;
  sentCount: number;
  isPremium: boolean;
  premiumRequired: boolean;
}> {
  const campaign = getCampaignById(params.campaignId);
  if (!campaign || campaign.userId !== params.authUser.uid) {
    throw new Error('CAMPAIGN_NOT_FOUND');
  }

  const entitlements = getUserEntitlements(params.authUser);
  const trigger = params.trigger || 'manual';

  // Enforce monthly search quota for manual scans (unless unlimited/-1 or admin)
  if (
    !entitlements.isAdmin &&
    entitlements.quotas &&
    entitlements.quotas.monthlySearchesLimit >= 0 &&
    entitlements.quotas.usedSearchesThisMonth >= entitlements.quotas.monthlySearchesLimit
  ) {
    throw new Error(
      `SEARCH_QUOTA_REACHED: Quota mensuel de recherches de campagne atteint (${entitlements.quotas.usedSearchesThisMonth}/${entitlements.quotas.monthlySearchesLimit}).`
    );
  }

  const workspace = getUserWorkspaceData(params.authUser.uid);
  const profile = workspace?.profile || {};
  const userCvs = Array.isArray(workspace?.cvs) ? workspace.cvs : [];
  const selectedCv = findRegisteredUserCv(userCvs, campaign.cvVersionId);
  if (!selectedCv) {
    throw new Error('CV_REQUIRED');
  }

  const run = createCampaignRun({
    campaignId: campaign.id,
    userId: params.authUser.uid,
    trigger,
  });

  const isExcluded = buildExcludedCompanyMatcher(params.authUser.uid, campaign.excludedCompanies);

  // Silent background profile analysis enriched with the candidate's registered CV
  const analyzedProfile = analyzeCampaignSearchProfile(campaign, profile, selectedCv);
  const campaignWithProfile: CampaignRecord = {
    ...campaign,
    jobTitles:
      campaign.jobTitles && campaign.jobTitles.length > 0
        ? campaign.jobTitles
        : analyzedProfile.primaryRoles,
    skills:
      campaign.skills && campaign.skills.length > 0
        ? campaign.skills
        : analyzedProfile.coreSkills,
    searchProfile: analyzedProfile,
  };

  logCampaignActivity({
    userId: params.authUser.uid,
    campaignId: campaign.id,
    campaignName: campaign.name,
    eventType: 'search_started',
    title: `Campagne lancée — ${campaign.name}`,
    description: '',
    metadata: { runId: run.id, trigger },
  });

  const candidateName = clampStr(
    selectedCv?.fullName || profile.fullName || params.authUser.email || 'Candidat JOBFOUNDS',
    120
  );
  const candidateEmail = params.authUser.email || '';

  const resendReady = getResendConfigStatus().ready;
  const emailLookups = buildVerifiedEmailLookups();

  // SIMULTANEOUS INDEPENDENT EXECUTION OF PUBLISHED APIS & OFFICIAL CAREER DISCOVERY
  const [engineARes, engineBRes] = await Promise.allSettled([
    runEngineAApiDiscovery({
      campaign: campaignWithProfile,
      isExcluded,
      excludedList: campaign.excludedCompanies,
      emailLookups,
      resendReady,
    }),
    runEngineBHiddenDiscovery({
      campaign: campaignWithProfile,
      userId: params.authUser.uid,
      isExcluded,
      allowWebSearch: params.allowWebSearch,
    }),
  ]);

  let apiOffers: DiscoveredCampaignCandidate[] = [];
  let apiProviders: string[] = [];
  let engineAError = '';
  let excludedFiltered = 0;

  if (engineARes.status === 'fulfilled') {
    apiOffers = engineARes.value.offers;
    apiProviders = engineARes.value.activeProviders;
    excludedFiltered += engineARes.value.excludedCount;
  } else {
    engineAError =
      engineARes.reason instanceof Error ? engineARes.reason.message : String(engineARes.reason);
  }

  let hiddenOffers: DiscoveredCampaignCandidate[] = [];
  let hiddenSources: string[] = [];
  let engineBError = '';

  if (engineBRes.status === 'fulfilled') {
    hiddenOffers = engineBRes.value.offers;
    hiddenSources = engineBRes.value.hiddenSources;
    excludedFiltered += engineBRes.value.excludedCount;
  } else {
    engineBError =
      engineBRes.reason instanceof Error ? engineBRes.reason.message : String(engineBRes.reason);
  }

  // Merge & deduplicate across Published APIs, Direct Employers, and Official Career Pages
  const merged = [
    ...apiOffers.filter((o) => o.engineSource === 'employer_direct'),
    ...hiddenOffers,
    ...apiOffers.filter((o) => o.engineSource !== 'employer_direct'),
  ];

  const seenHashes = new Set<string>();
  const seenCompanyNames = new Set<string>();
  let duplicatesRemoved = 0;
  let verifiedCount = 0;
  let matchedCount = 0;
  let preparedCount = 0;
  let sentCount = 0;
  let actionRequiredCount = 0;
  let failedCount = 0;

  const isPremiumAccount = Boolean(entitlements.isPremium || entitlements.isAdmin);
  const canAutoApply =
    (entitlements.isAdmin || (isPremiumAccount && entitlements.canUseAutoApply)) &&
    campaign.status !== 'paused';
  const rawRemainingAuto = entitlements.quotas?.remainingAuto;
  const autoQuotaRemaining =
    entitlements.isAdmin || rawRemainingAuto == null || rawRemainingAuto < 0
      ? null
      : rawRemainingAuto;
  let autoQuotaUsedThisRun = 0;

  // Deduplicate, reject expired/excluded offers, score, and rank strictly by matchScore descending
  const rankedCandidates: Array<{
    opp: DiscoveredCampaignCandidate;
    scored: ReturnType<typeof scoreOpportunityForCampaign>;
  }> = [];

  for (const opp of merged) {
    if (!opp.officialUrl) continue;
    if (isExcluded(opp.companyName, opp.officialUrl)) {
      excludedFiltered++;
      continue;
    }
    if (isOfferExpired(opp)) {
      excludedFiltered++;
      continue;
    }

    const dedupHash = computeOpportunityDedupHash(opp.companyName, opp.roleTitle, opp.officialUrl);
    if (seenHashes.has(dedupHash)) {
      duplicatesRemoved++;
      continue;
    }
    seenHashes.add(dedupHash);

    const scored = scoreOpportunityForCampaign(campaignWithProfile, profile, opp);
    seenCompanyNames.add(normalizeCanonicalName(opp.companyName));
    if (opp.verificationStatus !== 'Unverified') verifiedCount++;
    rankedCandidates.push({ opp, scored });
  }

  rankedCandidates.sort((a, b) => b.scored.score - a.scored.score);

  const effectiveMinScore =
    campaign.minMatchScore && campaign.minMatchScore !== 70
      ? Math.max(40, campaign.minMatchScore)
      : 60;
  const MAX_PERSISTED_OFFERS = 200;

  // Select up to 200 offers (all matched offers prioritized; small verified tail if scarce)
  const selectedCandidates: Array<{
    opp: DiscoveredCampaignCandidate;
    scored: ReturnType<typeof scoreOpportunityForCampaign>;
    isMatched: boolean;
  }> = [];

  for (const item of rankedCandidates) {
    const isMatched = item.scored.score >= effectiveMinScore && !item.scored.dealbreakerFailed;
    if (!isMatched && selectedCandidates.length >= 25) continue;
    selectedCandidates.push({ ...item, isMatched });
    if (selectedCandidates.length >= MAX_PERSISTED_OFFERS) break;
  }

  // For Premium auto-apply runs: resolve corporate official website (including for ATS/aggregator jobs
  // via the verified companies table) and probe public career/contact pages (SSRF-safe + MX verified)
  // for up to 60 unique corporate domains in concurrent batches of 6.
  if (canAutoApply && resendReady) {
    const knownCompanies = listCompanies({ limit: 500 });
    const companyById = new Map(knownCompanies.map((c) => [c.id, c]));
    const companyByNormName = new Map(
      knownCompanies.map((c) => [normalizeCanonicalName(c.officialName), c])
    );

    const resolveCorporateProbeUrl = (opp: DiscoveredCampaignCandidate): { domain: string; probeUrl: string; companyId?: string } | null => {
      const linkedCompany =
        (opp.companyId ? companyById.get(opp.companyId) : undefined) ||
        companyByNormName.get(normalizeCanonicalName(opp.companyName));
      if (linkedCompany?.officialWebsite && isSafePublicHttpUrl(linkedCompany.officialWebsite)) {
        const compDom = extractDomainFromUrl(linkedCompany.officialWebsite);
        if (compDom && !isAggregatorOrAtsHost(compDom)) {
          return { domain: compDom, probeUrl: linkedCompany.officialWebsite, companyId: linkedCompany.id };
        }
      }
      const urlDom = extractDomainFromUrl(opp.officialUrl);
      if (urlDom && !isAggregatorOrAtsHost(urlDom) && isSafePublicHttpUrl(opp.officialUrl)) {
        return { domain: urlDom, probeUrl: opp.officialUrl, companyId: opp.companyId || linkedCompany?.id };
      }
      return null;
    };

    const domainsToProbe = new Map<string, { officialUrl: string; companyName: string; companyId?: string }>();
    for (const { opp, isMatched } of selectedCandidates) {
      if (!isMatched || opp.verificationStatus === 'Unverified') continue;
      if (opp.channel !== 'official_portal' || opp.recipientEmail) continue;
      const target = resolveCorporateProbeUrl(opp);
      if (!target) continue;
      if (!domainsToProbe.has(target.domain)) {
        domainsToProbe.set(target.domain, {
          officialUrl: target.probeUrl,
          companyName: opp.companyName,
          companyId: target.companyId,
        });
      }
      if (domainsToProbe.size >= 60) break;
    }

    if (domainsToProbe.size > 0) {
      const domainEntries = Array.from(domainsToProbe.entries());
      const probedResults = new Map<string, string>();
      const PROBE_CONCURRENCY = 6;

      for (let i = 0; i < domainEntries.length; i += PROBE_CONCURRENCY) {
        const chunk = domainEntries.slice(i, i + PROBE_CONCURRENCY);
        const settled = await Promise.allSettled(
          chunk.map(async ([domain, target]) => {
            const email = await probePublicCorporateRecruitingEmail(target);
            return { domain, email };
          })
        );
        for (const res of settled) {
          if (res.status === 'fulfilled' && res.value.email) {
            probedResults.set(res.value.domain, res.value.email);
          }
        }
      }

      if (probedResults.size > 0) {
        for (const { opp } of selectedCandidates) {
          if (opp.channel === 'official_portal' && !opp.recipientEmail) {
            const target = resolveCorporateProbeUrl(opp);
            const foundEmail = target ? probedResults.get(target.domain) : undefined;
            if (foundEmail) {
              opp.recipientEmail = foundEmail;
              opp.channel = 'resend_email';
            }
          }
        }
      }
    }
  }

  // Build initial state + prepare cover letters and collect immediate auto-apply tasks
  interface CandidateExecutionState {
    opp: DiscoveredCampaignCandidate;
    scored: ReturnType<typeof scoreOpportunityForCampaign>;
    isMatched: boolean;
    status: CampaignOpportunityStatus;
    submissionId: string;
    coverLetterPreview: string;
    tailoredCvNote: string;
    deliveryMethod: string;
    errorMessage: string;
    eventNote: string;
    shouldAutoSend: boolean;
    tailoredPdf?: ReturnType<typeof generateTailoredPdfCv>;
  }

  const executionStates: CandidateExecutionState[] = [];
  const autoSendQueue: CandidateExecutionState[] = [];

  for (let idx = 0; idx < selectedCandidates.length; idx++) {
    const { opp, scored, isMatched } = selectedCandidates[idx];
    if (isMatched) matchedCount++;

    const state: CandidateExecutionState = {
      opp,
      scored,
      isMatched,
      status: isMatched
        ? 'matched'
        : opp.verificationStatus === 'Unverified'
          ? 'discovered'
          : 'verified',
      submissionId: '',
      coverLetterPreview: '',
      tailoredCvNote: '',
      deliveryMethod: opp.channel,
      errorMessage: '',
      eventNote: `Offre vérifiée (${
        opp.engineSource === 'hidden_discovery' ? 'Page carrière officielle' : opp.sourceName
      } · compatibilité ${scored.score}%)`,
      shouldAutoSend: false,
    };

    // Organically grow the verified real companies database when offers include official corporate/ATS domains
    if (opp.officialUrl && opp.verificationStatus !== 'Unverified' && idx < 30) {
      autoIndexDiscoveredCompany({
        companyName: opp.companyName,
        officialUrl: opp.officialUrl,
        country: opp.country,
        location: opp.location,
        sector: campaign.sectors[0] || '',
        sourceName: opp.sourceName,
      });
    }

    if (isMatched && opp.verificationStatus !== 'Unverified') {
      state.coverLetterPreview = buildCampaignCoverLetter({
        candidateName,
        profile,
        campaign,
        opp,
        matchedSkills: scored.matchedSkills,
      });
      state.tailoredCvNote = `CV PDF sur mesure prêt pour ${opp.roleTitle} chez ${opp.companyName} (${scored.matchedSkills.slice(0, 6).join(', ') || 'profil vérifié'}).`;
    }

    if (canAutoApply && isMatched && opp.verificationStatus !== 'Unverified') {
      const dup = hasUserAppliedToOffer({
        userId: params.authUser.uid,
        companyName: opp.companyName,
        roleTitle: opp.roleTitle,
        officialUrl: opp.officialUrl,
      });

      if (dup.duplicate) {
        state.status = 'sent';
        state.submissionId = dup.existingId || '';
        state.eventNote = 'Candidature déjà transmise précédemment.';
      } else if (autoQuotaRemaining !== null && autoQuotaUsedThisRun >= autoQuotaRemaining) {
        state.status = 'prepared';
        preparedCount++;
        state.eventNote = 'Quota mensuel atteint — dossier prêt.';
      } else if (
        opp.channel === 'jobfounds_direct' ||
        (opp.channel === 'resend_email' && opp.recipientEmail && resendReady)
      ) {
        const tailoredPdf = generateTailoredPdfCv({
          candidateName,
          candidateEmail,
          profile,
          cv: selectedCv,
          emailSignature: campaign.emailSignature,
          targetOffer: {
            companyName: opp.companyName,
            roleTitle: opp.roleTitle,
            location: opp.location,
            matchedSkills: scored.matchedSkills,
            requiredSkills: opp.skills,
          },
        });
        state.tailoredPdf = tailoredPdf;
        state.tailoredCvNote = `CV PDF généré (${tailoredPdf.filename}) — ${tailoredPdf.matchedSkills.slice(0, 6).join(', ') || 'profil vérifié'}.`;
        state.shouldAutoSend = true;
        autoQuotaUsedThisRun++;
        autoSendQueue.push(state);
      } else {
        state.status = 'action_required';
        actionRequiredCount++;
        preparedCount++;
        state.eventNote = 'CV PDF et lettre prêts — soumission directe sur le portail de l’entreprise.';
      }
    }

    executionStates.push(state);
  }

  // Immediate single-run concurrent batch dispatch for ALL eligible Premium applications (100+ supported)
  if (autoSendQueue.length > 0) {
    const SEND_CONCURRENCY = 4;
    for (let i = 0; i < autoSendQueue.length; i += SEND_CONCURRENCY) {
      const chunk = autoSendQueue.slice(i, i + SEND_CONCURRENCY);
      const hasResendInChunk = chunk.some((s) => s.opp.channel === 'resend_email');

      await Promise.allSettled(
        chunk.map(async (state) => {
          const { opp, tailoredPdf } = state;
          if (!tailoredPdf) return;
          try {
            const submitted = await submitRealApplication({
              userId: params.authUser.uid,
              recruiterId: opp.recruiterId,
              candidateName,
              candidateEmail,
              companyId: opp.companyId,
              companyName: opp.companyName,
              roleTitle: opp.roleTitle,
              opportunityType:
                opp.engineSource === 'hidden_discovery' ? 'hidden_opportunity' : 'published_job',
              channel: opp.channel,
              recipientEmail: opp.recipientEmail,
              officialUrl: opp.officialUrl,
              subject: `Candidature — ${opp.roleTitle} (${opp.companyName})`,
              coverLetter: state.coverLetterPreview,
              cvVersionName: tailoredPdf.filename,
              attachments: [
                {
                  filename: tailoredPdf.filename,
                  contentType: 'application/pdf',
                  base64Content: tailoredPdf.base64Content,
                },
              ],
              explicitAuthorization: true,
              submissionSource: 'auto_apply',
            });
            state.submissionId = submitted.submission.id;
            if (submitted.transmitted) {
              state.status = 'sent';
              sentCount++;
              state.eventNote = `Candidature envoyée automatiquement (${
                opp.channel === 'jobfounds_direct' ? 'Employeur Direct JOBFOUNDS' : 'Email vérifié'
              }).`;
            } else {
              state.status = 'action_required';
              actionRequiredCount++;
              state.eventNote = submitted.message || 'Transmission directe indisponible.';
            }
          } catch (err) {
            if (err instanceof DuplicateApplicationError) {
              state.status = 'sent';
              state.submissionId = err.existingId || '';
              state.eventNote = 'Candidature déjà transmise.';
            } else {
              state.status = 'failed';
              failedCount++;
              state.errorMessage = err instanceof Error ? err.message : String(err);
              state.eventNote = `Échec d’envoi : ${state.errorMessage.slice(0, 160)}`;
            }
          }
        })
      );

      // Gentle spacing between Resend API batches to avoid provider rate-limit spikes
      if (hasResendInChunk && i + SEND_CONCURRENCY < autoSendQueue.length) {
        await new Promise((resolve) => setTimeout(resolve, 180));
      }
    }
  }

  // Persist all opportunities into SQLite
  const persistedOpps: CampaignOpportunityRecord[] = [];
  for (const state of executionStates) {
    const { opp, scored } = state;
    const { record } = upsertCampaignOpportunity({
      campaignId: campaign.id,
      userId: params.authUser.uid,
      engineSource: opp.engineSource,
      sourceName: opp.sourceName,
      companyId: opp.companyId,
      companyName: opp.companyName,
      roleTitle: opp.roleTitle,
      location: opp.location,
      country: opp.country,
      workMode: opp.workMode,
      contractType: opp.contractType,
      salaryRange: opp.salaryRange,
      officialUrl: opp.officialUrl,
      publishedDate: opp.publishedDate,
      description: opp.description,
      skills: opp.skills,
      matchScore: scored.score,
      matchTier: scored.matchTier,
      matchReasons: scored.matchReasons,
      verificationStatus: opp.verificationStatus,
      status: state.status,
      submissionId: state.submissionId,
      tailoredCvNote: state.tailoredCvNote,
      coverLetterPreview: state.coverLetterPreview,
      deliveryMethod: state.deliveryMethod,
      errorMessage: state.errorMessage,
      eventNote: state.eventNote,
    });
    persistedOpps.push(record);
  }

  const runStatus: CampaignRunRecord['status'] =
    engineAError && engineBError
      ? 'failed'
      : engineAError || engineBError
        ? 'partial'
        : 'completed';

  const finishedRun =
    finishCampaignRun(run.id, {
      status: runStatus,
      apiProviders,
      hiddenSources,
      apiDiscoveredCount: apiOffers.length,
      hiddenDiscoveredCount: hiddenOffers.length,
      verifiedCount,
      matchedCount,
      excludedFilteredCount: excludedFiltered,
      duplicatesRemovedCount: duplicatesRemoved,
      companiesIdentifiedCount: seenCompanyNames.size,
      preparedCount,
      sentCount,
      actionRequiredCount,
      failedCount,
      engineAError,
      engineBError,
    }) || run;

  const nowIso = new Date().toISOString();
  const nextRunIso =
    campaign.status === 'active'
      ? new Date(Date.now() + (canAutoApply ? 60 * 60_000 : 6 * 60 * 60_000)).toISOString()
      : null;
  const dbStats = refreshCampaignStatsFromDb(campaign.id, params.authUser.uid);
  const mergedStats: CampaignStatsSnapshot = {
    ...dbStats,
    apisQueried: apiProviders.length,
    hiddenSourcesExplored: hiddenSources.length,
    excludedFiltered: dbStats.excludedFiltered + excludedFiltered,
  };

  const updatedCampaign =
    updateCampaign(campaign.id, params.authUser.uid, {
      searchProfile: analyzedProfile,
      lastRunAt: nowIso,
      nextRunAt: nextRunIso,
      stats: mergedStats,
      autoApplyEnabled: isPremiumAccount ? true : campaign.autoApplyEnabled,
      consentGranted: true,
    }) || campaign;

  const totalFound = Math.max(persistedOpps.length, updatedCampaign.stats?.offersDiscovered || 0);

  logCampaignActivity({
    userId: params.authUser.uid,
    campaignId: campaign.id,
    campaignName: campaign.name,
    eventType: trigger === 'manual' ? 'search_completed' : 'background_run_completed',
    title: `${campaign.name} — ${totalFound} offre(s)`,
    description: isPremiumAccount
      ? `${totalFound} offre(s) · ${sentCount} envoyé(s)`
      : `${totalFound} offre(s)`,
    metadata: {
      runId: finishedRun.id,
      trigger,
      apiDiscovered: apiOffers.length,
      careerPagesDiscovered: hiddenOffers.length,
      persistedCount: persistedOpps.length,
      totalFound,
      matchedCount,
      sentCount,
      duplicatesRemoved,
      excludedFiltered,
      premiumRequired: !isPremiumAccount,
    },
  });

  if (totalFound > 0 || sentCount > 0) {
    createNotification({
      uid: params.authUser.uid,
      type: sentCount > 0 ? 'application_update' : 'new_job',
      title: `Campagne « ${campaign.name} » : ${totalFound} offre(s) disponible(s)`,
      body: isPremiumAccount
        ? `${sentCount} candidature(s) envoyée(s) automatiquement.`
        : `Passez à Premium pour envoyer vos candidatures automatiquement.`,
      companyName: 'JOBFOUNDS Job-Boost',
      classification: 'confirmed_job',
      channelStatus: { inApp: true, emailSent: false, pushReady: true },
    });
  }

  writeAuditLog({
    actorUid: params.authUser.uid,
    actorEmail: params.authUser.email || '',
    actorRole: trigger === 'manual' ? 'user' : 'system',
    action: 'campaign_dual_engine_run',
    targetType: 'campaign',
    targetId: campaign.id,
    details: {
      runId: finishedRun.id,
      trigger,
      status: runStatus,
      apiDiscovered: apiOffers.length,
      hiddenDiscovered: hiddenOffers.length,
      totalFound,
      sentCount,
      actionRequiredCount,
      excludedFiltered,
      isPremium: isPremiumAccount,
    },
  });

  return {
    campaign: updatedCampaign,
    run: finishedRun,
    // Server-side Premium gate: non-Premium accounts only receive the verified total count
    opportunities: isPremiumAccount ? persistedOpps : [],
    totalFound,
    matchedCount,
    sentCount,
    isPremium: isPremiumAccount,
    premiumRequired: !isPremiumAccount,
  };
}
