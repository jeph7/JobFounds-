import React, { useMemo, useReducer } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Ban,
  Check,
  Loader2,
  Plus,
  Rocket,
  Save,
  X,
} from 'lucide-react';
import {
  CandidateProfile,
  ContractType,
  CvDocument,
  Lang,
  WorkMode,
} from '../types';
import {
  CampaignPayloadInput,
  CampaignRecord,
  UserExcludedCompanyRecord,
} from '../utils/api';

export interface CampaignFormSubmission {
  campaignPayload: CampaignPayloadInput;
  profileUpdate: CandidateProfile;
}

interface CampaignFormProps {
  lang: Lang;
  profile: CandidateProfile;
  cvVersions: CvDocument[];
  activeCvId: string;
  globalExclusions: UserExcludedCompanyRecord[];
  editingCampaign: CampaignRecord | null;
  canUseAutoCampaign: boolean;
  submitting: boolean;
  onCancel: () => void;
  onUpgradePlan?: () => void;
  onSubmit: (submission: CampaignFormSubmission, launchImmediately: boolean) => Promise<void>;
}

const SITUATION_OPTIONS = [
  {
    value: 'En recherche active d’emploi',
    labelFr: 'En recherche active d’emploi',
    labelEn: 'Actively looking for a job',
  },
  {
    value: 'En poste — recherche active',
    labelFr: 'En poste — recherche active',
    labelEn: 'Employed — actively looking',
  },
  {
    value: 'En poste — à l’écoute d’opportunités',
    labelFr: 'En poste — à l’écoute d’opportunités',
    labelEn: 'Employed — open to opportunities',
  },
  {
    value: 'Étudiant / Jeune diplômé',
    labelFr: 'Étudiant / Jeune diplômé',
    labelEn: 'Student / Recent graduate',
  },
  {
    value: 'Freelance / Indépendant',
    labelFr: 'Freelance / Indépendant',
    labelEn: 'Freelance / Independent',
  },
  {
    value: 'En reconversion professionnelle',
    labelFr: 'En reconversion professionnelle',
    labelEn: 'Career transition',
  },
];

const EXPERIENCE_OPTIONS = [
  { value: 'Débutant (< 2 ans)', labelFr: 'Débutant (moins de 2 ans)', labelEn: 'Entry-level (< 2 years)', defaultYears: 1 },
  { value: 'Intermédiaire (2 à 5 ans)', labelFr: 'Intermédiaire (2 à 5 ans)', labelEn: 'Mid-level (2–5 years)', defaultYears: 3 },
  { value: 'Confirmé (5 à 10 ans)', labelFr: 'Confirmé (5 à 10 ans)', labelEn: 'Experienced (5–10 years)', defaultYears: 7 },
  { value: 'Senior (plus de 10 ans)', labelFr: 'Senior (plus de 10 ans)', labelEn: 'Senior (10+ years)', defaultYears: 12 },
  { value: 'Direction / Executive', labelFr: 'Direction / Executive', labelEn: 'Leadership / Executive', defaultYears: 15 },
];

const EDUCATION_OPTIONS = [
  { value: 'Bac / Diplôme secondaire', labelFr: 'Bac / Diplôme secondaire', labelEn: 'High school / Secondary' },
  { value: 'Bac+2 (BTS / DUT / DEC)', labelFr: 'Bac+2 (BTS / DUT / DEC)', labelEn: 'Associate / 2-year degree' },
  { value: 'Licence / Bachelor (Bac+3)', labelFr: 'Licence / Bachelor (Bac+3)', labelEn: 'Bachelor’s degree' },
  { value: 'Master / Ingénieur (Bac+5)', labelFr: 'Master / Ingénieur (Bac+5)', labelEn: 'Master’s / Engineering degree' },
  { value: 'Doctorat / PhD', labelFr: 'Doctorat / PhD', labelEn: 'Doctorate / PhD' },
  { value: 'Formation professionnelle / Autodidacte', labelFr: 'Formation professionnelle / Autodidacte', labelEn: 'Vocational training / Self-taught' },
];

const MOBILITY_OPTIONS = [
  { value: 'Locale uniquement', labelFr: 'Locale uniquement', labelEn: 'Local only' },
  { value: 'Régionale', labelFr: 'Régionale', labelEn: 'Regional' },
  { value: 'Nationale', labelFr: 'Nationale', labelEn: 'National' },
  { value: 'Internationale', labelFr: 'Internationale', labelEn: 'International relocation' },
  { value: 'Télétravail intégral', labelFr: 'Télétravail intégral', labelEn: 'Fully remote' },
];

const AVAILABILITY_OPTIONS = [
  { value: 'Immédiate', labelFr: 'Immédiate', labelEn: 'Immediate' },
  { value: 'Sous 2 semaines', labelFr: 'Sous 2 semaines', labelEn: 'Within 2 weeks' },
  { value: 'Préavis 1 mois', labelFr: 'Préavis 1 mois', labelEn: '1 month notice' },
  { value: 'Préavis 2 à 3 mois', labelFr: 'Préavis 2 à 3 mois', labelEn: '2–3 months notice' },
  { value: 'Dans plus de 3 mois', labelFr: 'Dans plus de 3 mois', labelEn: 'More than 3 months' },
];

const VISA_NEEDS_OPTIONS = [
  {
    value: 'Autorisé à travailler sans parrainage de visa',
    labelFr: 'Autorisé à travailler sans parrainage de visa',
    labelEn: 'Authorized to work — no visa sponsorship needed',
    requiresSponsorship: false,
  },
  {
    value: 'Permis de travail valide dans le pays ciblé',
    labelFr: 'Permis de travail valide dans le pays ciblé',
    labelEn: 'Valid work permit in target country',
    requiresSponsorship: false,
  },
  {
    value: 'Parrainage de visa requis',
    labelFr: 'Parrainage de visa requis auprès de l’employeur',
    labelEn: 'Employer visa sponsorship required',
    requiresSponsorship: true,
  },
  {
    value: 'Relocalisation internationale avec permis à organiser',
    labelFr: 'Relocalisation internationale (permis / visa à prévoir)',
    labelEn: 'International relocation (work permit / visa required)',
    requiresSponsorship: true,
  },
  {
    value: 'Citoyenneté / Résidence UE ou Espace Schengen',
    labelFr: 'Citoyenneté / Résidence UE ou Espace Schengen',
    labelEn: 'EU / Schengen citizenship or residency',
    requiresSponsorship: false,
  },
];

const WORK_MODE_OPTIONS: Array<{ value: WorkMode; labelFr: string; labelEn: string }> = [
  { value: 'Remote', labelFr: 'Télétravail', labelEn: 'Remote' },
  { value: 'Hybrid', labelFr: 'Hybride', labelEn: 'Hybrid' },
  { value: 'On-site', labelFr: 'Sur place', labelEn: 'On-site' },
];

const CONTRACT_OPTIONS: Array<{ value: ContractType; labelFr: string; labelEn: string }> = [
  { value: 'Full-time', labelFr: 'CDI / Temps plein', labelEn: 'Full-time' },
  { value: 'Contract', labelFr: 'CDD / Mission', labelEn: 'Contract' },
  { value: 'Freelance', labelFr: 'Freelance', labelEn: 'Freelance' },
  { value: 'Internship', labelFr: 'Stage / Alternance', labelEn: 'Internship' },
  { value: 'Part-time', labelFr: 'Temps partiel', labelEn: 'Part-time' },
];

const LANGUAGE_CHOICES = [
  'Français',
  'Anglais',
  'Espagnol',
  'Allemand',
  'Portugais',
  'Italien',
  'Arabe',
  'Néerlandais',
  'Créole',
  'Mandarin',
];

const SECTOR_CHOICES: Array<{ value: string; labelFr: string; labelEn: string }> = [
  { value: 'Healthcare & Medical', labelFr: 'Santé & Médical', labelEn: 'Healthcare & Medical' },
  { value: 'Agriculture & Food', labelFr: 'Agriculture & Agroalimentaire', labelEn: 'Agriculture & Food' },
  { value: 'Civil Engineering & Construction', labelFr: 'Génie civil & BTP', labelEn: 'Civil Engineering & Construction' },
  { value: 'Education & Teaching', labelFr: 'Éducation & Enseignement', labelEn: 'Education & Teaching' },
  { value: 'NGO & International Organizations', labelFr: 'ONG & Organisations', labelEn: 'NGO & Organizations' },
  { value: 'Finance & Accounting', labelFr: 'Finance & Comptabilité', labelEn: 'Finance & Accounting' },
  { value: 'Legal & Law', labelFr: 'Droit & Juridique', labelEn: 'Legal & Law' },
  { value: 'Logistics & Supply Chain', labelFr: 'Logistique & Transport', labelEn: 'Logistics & Supply Chain' },
  { value: 'Hospitality & Services', labelFr: 'Hôtellerie & Restauration', labelEn: 'Hospitality & Services' },
  { value: 'Manufacturing & Engineering', labelFr: 'Industrie & Ingénierie', labelEn: 'Manufacturing & Engineering' },
  { value: 'Sales & Retail', labelFr: 'Commerce & Vente', labelEn: 'Sales & Retail' },
  { value: 'Energy & Environment', labelFr: 'Énergie & Environnement', labelEn: 'Energy & Environment' },
  { value: 'Public Administration', labelFr: 'Administration & Public', labelEn: 'Public Administration' },
  { value: 'Human Resources', labelFr: 'Ressources humaines', labelEn: 'Human Resources' },
  { value: 'Media & Communication', labelFr: 'Communication & Médias', labelEn: 'Media & Communication' },
  { value: 'Technology & IT', labelFr: 'Informatique & Tech', labelEn: 'Technology & IT' },
];

const CURRENCY_OPTIONS = ['EUR', 'USD', 'CAD', 'GBP', 'CHF'];

type StepIndex = 0 | 1 | 2 | 3;

interface FormState {
  step: StepIndex;
  name: string;
  currentSituation: string;
  professionsText: string;
  targetRoles: string[];
  targetRoleDraft: string;
  experienceLevel: string;
  yearsExperience: string;
  skills: string[];
  skillDraft: string;
  educationLevel: string;
  certifications: string[];
  certificationDraft: string;
  languages: string[];
  customLanguageDraft: string;
  sectors: string[];
  customSectorDraft: string;
  countries: string[];
  countryDraft: string;
  cities: string[];
  cityDraft: string;
  mobility: string;
  radiusKm: number;
  workModes: WorkMode[];
  contractTypes: ContractType[];
  salaryMin: string;
  salaryMax: string;
  salaryCurrency: string;
  availability: string;
  workAuthorization: string;
  visaSponsorshipRequired: boolean;
  targetCompanies: string[];
  targetCompanyDraft: string;
  excludedCompanies: string[];
  excludedDraft: string;
  cvVersionId: string;
  emailSignature: string;
  errors: Record<string, string>;
  bannerError: string | null;
}

type ListFieldKey =
  | 'targetRoles'
  | 'skills'
  | 'certifications'
  | 'languages'
  | 'sectors'
  | 'countries'
  | 'cities'
  | 'targetCompanies'
  | 'excludedCompanies';

type ScalarFieldKey =
  | 'name'
  | 'currentSituation'
  | 'professionsText'
  | 'targetRoleDraft'
  | 'experienceLevel'
  | 'yearsExperience'
  | 'skillDraft'
  | 'educationLevel'
  | 'certificationDraft'
  | 'customLanguageDraft'
  | 'customSectorDraft'
  | 'countryDraft'
  | 'cityDraft'
  | 'mobility'
  | 'radiusKm'
  | 'salaryMin'
  | 'salaryMax'
  | 'salaryCurrency'
  | 'availability'
  | 'workAuthorization'
  | 'visaSponsorshipRequired'
  | 'targetCompanyDraft'
  | 'excludedDraft'
  | 'cvVersionId'
  | 'emailSignature';

type FormAction =
  | { type: 'SET_STEP'; step: StepIndex }
  | { type: 'SET_FIELD'; field: ScalarFieldKey; value: string | number | boolean }
  | { type: 'SET_VISA_OPTION'; workAuthorization: string; visaSponsorshipRequired: boolean }
  | { type: 'SET_EXPERIENCE_LEVEL'; experienceLevel: string; defaultYears?: number }
  | { type: 'TOGGLE_WORK_MODE'; mode: WorkMode }
  | { type: 'TOGGLE_CONTRACT_TYPE'; contract: ContractType }
  | { type: 'TOGGLE_LIST_ITEM'; field: ListFieldKey; value: string }
  | { type: 'ADD_LIST_ITEMS'; field: ListFieldKey; raw: string; draftField?: ScalarFieldKey }
  | { type: 'REMOVE_LIST_ITEM'; field: ListFieldKey; value: string }
  | { type: 'SET_ERRORS'; errors: Record<string, string>; bannerError: string | null }
  | { type: 'CLEAR_ERRORS' };

function splitTokens(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

function dedupeStrings(items: Array<string | undefined | null>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = (item || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function inferExperienceLevelFromYears(years: number): string {
  if (!Number.isFinite(years) || years <= 0) return '';
  if (years < 2) return 'Débutant (< 2 ans)';
  if (years <= 5) return 'Intermédiaire (2 à 5 ans)';
  if (years <= 10) return 'Confirmé (5 à 10 ans)';
  return 'Senior (plus de 10 ans)';
}

function inferYearsFromExperienceLevel(level: string, fallback: number): number {
  const matched = EXPERIENCE_OPTIONS.find((opt) => opt.value === level);
  return matched ? matched.defaultYears : Math.max(0, Math.round(fallback || 0));
}

function createInitialFormState(
  profile: CandidateProfile,
  editingCampaign: CampaignRecord | null,
  activeCvId: string,
  cvVersions: CvDocument[]
): FormState {
  const profileRoles = dedupeStrings([
    ...(profile.targetRoles || []),
    profile.targetRole,
    profile.currentTitle,
  ]);
  const initialTargetRoles = editingCampaign
    ? dedupeStrings(editingCampaign.jobTitles || [])
    : profileRoles;

  const initialProfessions = editingCampaign
    ? dedupeStrings(editingCampaign.professions || [])
    : dedupeStrings([profile.currentTitle]);

  const initialWorkModes = (
    editingCampaign?.workModes && editingCampaign.workModes.length > 0
      ? editingCampaign.workModes
      : profile.preferredWorkModes || []
  ).filter((m): m is WorkMode => m === 'Remote' || m === 'Hybrid' || m === 'On-site');

  const initialContracts = (
    editingCampaign?.contractTypes && editingCampaign.contractTypes.length > 0
      ? editingCampaign.contractTypes
      : profile.preferredContracts || []
  ).filter(
    (c): c is ContractType =>
      c === 'Full-time' ||
      c === 'Part-time' ||
      c === 'Contract' ||
      c === 'Internship' ||
      c === 'Freelance'
  );

  const initialExperienceLevel =
    editingCampaign?.experienceLevel ||
    profile.experienceLevel ||
    inferExperienceLevelFromYears(profile.yearsExperience);

  const initialYears =
    profile.yearsExperience > 0
      ? String(profile.yearsExperience)
      : initialExperienceLevel
        ? String(inferYearsFromExperienceLevel(initialExperienceLevel, 0))
        : '';

  const initialWorkAuth =
    editingCampaign?.workAuthorization || profile.workAuthorization || '';
  const initialVisaRequired =
    editingCampaign !== null
      ? Boolean(editingCampaign.visaSponsorshipRequired)
      : Boolean(profile.visaSponsorshipRequired) ||
        /parrainage|sponsor|visa/i.test(initialWorkAuth);

  const defaultCampaignName =
    editingCampaign?.name ||
    (initialTargetRoles[0]
      ? [initialTargetRoles[0], (profile.preferredCountries || [])[0] || initialWorkModes[0] || '']
          .filter(Boolean)
          .join(' — ')
      : '');

  const extraProfile = profile as CandidateProfile & { email?: string };
  const sigLines = [profile.fullName?.trim() || '', extraProfile.email?.trim() || ''].filter(Boolean);

  return {
    step: 0,
    name: defaultCampaignName,
    currentSituation: editingCampaign?.currentSituation || profile.currentSituation || '',
    professionsText: initialProfessions.join(', '),
    targetRoles: initialTargetRoles,
    targetRoleDraft: '',
    experienceLevel: initialExperienceLevel,
    yearsExperience: initialYears,
    skills: editingCampaign ? dedupeStrings(editingCampaign.skills || []) : dedupeStrings(profile.skills || []),
    skillDraft: '',
    educationLevel: editingCampaign?.educationLevel || profile.educationLevel || profile.highestDegree || '',
    certifications: editingCampaign
      ? dedupeStrings(editingCampaign.certifications || [])
      : dedupeStrings(profile.certifications || []),
    certificationDraft: '',
    languages: editingCampaign
      ? dedupeStrings(editingCampaign.languages || [])
      : dedupeStrings(profile.languages || []),
    customLanguageDraft: '',
    sectors: editingCampaign
      ? dedupeStrings(editingCampaign.sectors || [])
      : dedupeStrings(profile.targetSectors || []),
    customSectorDraft: '',
    countries: editingCampaign
      ? dedupeStrings(editingCampaign.countries || [])
      : dedupeStrings(profile.preferredCountries || []),
    countryDraft: '',
    cities: editingCampaign
      ? dedupeStrings(editingCampaign.cities || [])
      : dedupeStrings(profile.preferredCities || []),
    cityDraft: '',
    mobility: editingCampaign?.mobility || profile.mobility || (profile.relocationReady ? 'Internationale' : ''),
    radiusKm: editingCampaign?.radiusKm ?? 50,
    workModes: initialWorkModes,
    contractTypes: initialContracts,
    salaryMin: editingCampaign?.salaryMin
      ? String(editingCampaign.salaryMin)
      : profile.minSalaryAnnualUsd
        ? String(profile.minSalaryAnnualUsd)
        : '',
    salaryMax: editingCampaign?.salaryMax ? String(editingCampaign.salaryMax) : '',
    salaryCurrency: editingCampaign?.salaryCurrency || profile.salaryCurrency || 'EUR',
    availability: editingCampaign?.availability || profile.availability || '',
    workAuthorization: initialWorkAuth,
    visaSponsorshipRequired: initialVisaRequired,
    targetCompanies: editingCampaign ? dedupeStrings(editingCampaign.targetCompanies || []) : [],
    targetCompanyDraft: '',
    excludedCompanies: editingCampaign ? dedupeStrings(editingCampaign.excludedCompanies || []) : [],
    excludedDraft: '',
    cvVersionId: editingCampaign?.cvVersionId || activeCvId || cvVersions[0]?.id || '',
    emailSignature:
      editingCampaign?.emailSignature ||
      (sigLines.length > 0 ? `Cordialement,\n${sigLines.join('\n')}` : ''),
    errors: {},
    bannerError: null,
  };
}

function campaignProfileReducer(state: FormState, action: FormAction): FormState {
  switch (action.type) {
    case 'SET_STEP':
      return { ...state, step: action.step, bannerError: null };

    case 'SET_FIELD': {
      const nextErrors = { ...state.errors };
      delete nextErrors[action.field];
      return {
        ...state,
        [action.field]: action.value,
        errors: nextErrors,
        bannerError: null,
      };
    }

    case 'SET_EXPERIENCE_LEVEL': {
      const nextErrors = { ...state.errors };
      delete nextErrors.experienceLevel;
      const shouldFillYears =
        !state.yearsExperience.trim() && typeof action.defaultYears === 'number';
      return {
        ...state,
        experienceLevel: action.experienceLevel,
        yearsExperience: shouldFillYears ? String(action.defaultYears) : state.yearsExperience,
        errors: nextErrors,
        bannerError: null,
      };
    }

    case 'SET_VISA_OPTION': {
      const nextErrors = { ...state.errors };
      delete nextErrors.workAuthorization;
      return {
        ...state,
        workAuthorization: action.workAuthorization,
        visaSponsorshipRequired: action.visaSponsorshipRequired,
        errors: nextErrors,
        bannerError: null,
      };
    }

    case 'TOGGLE_WORK_MODE': {
      const exists = state.workModes.includes(action.mode);
      const next = exists
        ? state.workModes.filter((m) => m !== action.mode)
        : [...state.workModes, action.mode];
      const nextErrors = { ...state.errors };
      delete nextErrors.workModes;
      delete nextErrors.locations;
      return { ...state, workModes: next, errors: nextErrors, bannerError: null };
    }

    case 'TOGGLE_CONTRACT_TYPE': {
      const exists = state.contractTypes.includes(action.contract);
      const next = exists
        ? state.contractTypes.filter((c) => c !== action.contract)
        : [...state.contractTypes, action.contract];
      const nextErrors = { ...state.errors };
      delete nextErrors.contractTypes;
      return { ...state, contractTypes: next, errors: nextErrors, bannerError: null };
    }

    case 'TOGGLE_LIST_ITEM': {
      const current = state[action.field];
      const exists = current.some((item) => item.toLowerCase() === action.value.toLowerCase());
      const next = exists
        ? current.filter((item) => item.toLowerCase() !== action.value.toLowerCase())
        : [...current, action.value];
      const nextErrors = { ...state.errors };
      delete nextErrors[action.field];
      return { ...state, [action.field]: next, errors: nextErrors, bannerError: null };
    }

    case 'ADD_LIST_ITEMS': {
      const tokens = splitTokens(action.raw);
      if (tokens.length === 0) {
        return action.draftField ? { ...state, [action.draftField]: '' } : state;
      }
      const merged = dedupeStrings([...state[action.field], ...tokens]);
      const nextErrors = { ...state.errors };
      delete nextErrors[action.field];
      if (action.field === 'countries' || action.field === 'cities') {
        delete nextErrors.locations;
      }
      return {
        ...state,
        [action.field]: merged,
        ...(action.draftField ? { [action.draftField]: '' } : {}),
        errors: nextErrors,
        bannerError: null,
      };
    }

    case 'REMOVE_LIST_ITEM': {
      const next = state[action.field].filter(
        (item) => item.toLowerCase() !== action.value.toLowerCase()
      );
      return { ...state, [action.field]: next };
    }

    case 'SET_ERRORS':
      return { ...state, errors: action.errors, bannerError: action.bannerError };

    case 'CLEAR_ERRORS':
      return { ...state, errors: {}, bannerError: null };

    default:
      return state;
  }
}

export function CampaignForm({
  lang,
  profile,
  cvVersions,
  activeCvId,
  globalExclusions,
  editingCampaign,
  canUseAutoCampaign,
  submitting,
  onCancel,
  onSubmit,
}: CampaignFormProps) {
  const isFr = lang === 'fr';
  const isEditing = Boolean(editingCampaign);

  const [state, dispatch] = useReducer(
    campaignProfileReducer,
    undefined,
    () => createInitialFormState(profile, editingCampaign, activeCvId, cvVersions)
  );

  const selectedCv = useMemo(
    () => cvVersions.find((c) => c.id === state.cvVersionId) || null,
    [cvVersions, state.cvVersionId]
  );

  const stepsMeta: Array<{
    index: StepIndex;
    num: string;
    titleFr: string;
    titleEn: string;
    subtitleFr: string;
    subtitleEn: string;
  }> = [
    {
      index: 0,
      num: '01',
      titleFr: 'Situation & Postes',
      titleEn: 'Status & Roles',
      subtitleFr: 'Situation actuelle, postes visés et expérience',
      subtitleEn: 'Current status, target roles & experience',
    },
    {
      index: 1,
      num: '02',
      titleFr: 'Compétences & Langues',
      titleEn: 'Skills & Languages',
      subtitleFr: 'Compétences clés, qualifications et langues maîtrisées',
      subtitleEn: 'Core skills, qualifications & languages',
    },
    {
      index: 2,
      num: '03',
      titleFr: 'Localisation & Visa',
      titleEn: 'Location & Visa',
      subtitleFr: 'Zones souhaitées, mode de travail, contrat et visa',
      subtitleEn: 'Target locations, work mode, contract & visa',
    },
    {
      index: 3,
      num: '04',
      titleFr: 'CV & Validation',
      titleEn: 'CV & Review',
      subtitleFr: 'CV lié, préférences finales et enregistrement du profil',
      subtitleEn: 'Linked CV, final preferences & profile sync',
    },
  ];

  // Combine finalized list + any uncommitted draft text so pressing "Continuer" never drops typed entries
  const effectiveLists = useMemo(
    () => ({
      professions: splitTokens(state.professionsText),
      targetRoles: dedupeStrings([...state.targetRoles, ...splitTokens(state.targetRoleDraft)]),
      skills: dedupeStrings([...state.skills, ...splitTokens(state.skillDraft)]),
      certifications: dedupeStrings([
        ...state.certifications,
        ...splitTokens(state.certificationDraft),
      ]),
      languages: dedupeStrings([...state.languages, ...splitTokens(state.customLanguageDraft)]),
      sectors: dedupeStrings([...state.sectors, ...splitTokens(state.customSectorDraft)]),
      countries: dedupeStrings([...state.countries, ...splitTokens(state.countryDraft)]),
      cities: dedupeStrings([...state.cities, ...splitTokens(state.cityDraft)]),
      targetCompanies: dedupeStrings([
        ...state.targetCompanies,
        ...splitTokens(state.targetCompanyDraft),
      ]),
      excludedCompanies: dedupeStrings([
        ...state.excludedCompanies,
        ...splitTokens(state.excludedDraft),
      ]),
    }),
    [state]
  );

  const flushDraftsForStep = (stepIdx: StepIndex) => {
    if (stepIdx === 0) {
      if (state.targetRoleDraft.trim()) {
        dispatch({
          type: 'ADD_LIST_ITEMS',
          field: 'targetRoles',
          raw: state.targetRoleDraft,
          draftField: 'targetRoleDraft',
        });
      }
    } else if (stepIdx === 1) {
      if (state.skillDraft.trim()) {
        dispatch({
          type: 'ADD_LIST_ITEMS',
          field: 'skills',
          raw: state.skillDraft,
          draftField: 'skillDraft',
        });
      }
      if (state.certificationDraft.trim()) {
        dispatch({
          type: 'ADD_LIST_ITEMS',
          field: 'certifications',
          raw: state.certificationDraft,
          draftField: 'certificationDraft',
        });
      }
      if (state.customLanguageDraft.trim()) {
        dispatch({
          type: 'ADD_LIST_ITEMS',
          field: 'languages',
          raw: state.customLanguageDraft,
          draftField: 'customLanguageDraft',
        });
      }
      if (state.customSectorDraft.trim()) {
        dispatch({
          type: 'ADD_LIST_ITEMS',
          field: 'sectors',
          raw: state.customSectorDraft,
          draftField: 'customSectorDraft',
        });
      }
    } else if (stepIdx === 2) {
      if (state.countryDraft.trim()) {
        dispatch({
          type: 'ADD_LIST_ITEMS',
          field: 'countries',
          raw: state.countryDraft,
          draftField: 'countryDraft',
        });
      }
      if (state.cityDraft.trim()) {
        dispatch({
          type: 'ADD_LIST_ITEMS',
          field: 'cities',
          raw: state.cityDraft,
          draftField: 'cityDraft',
        });
      }
    } else if (stepIdx === 3) {
      if (state.targetCompanyDraft.trim()) {
        dispatch({
          type: 'ADD_LIST_ITEMS',
          field: 'targetCompanies',
          raw: state.targetCompanyDraft,
          draftField: 'targetCompanyDraft',
        });
      }
      if (state.excludedDraft.trim()) {
        dispatch({
          type: 'ADD_LIST_ITEMS',
          field: 'excludedCompanies',
          raw: state.excludedDraft,
          draftField: 'excludedDraft',
        });
      }
    }
  };

  const validateStep = (targetStep: StepIndex): { errors: Record<string, string>; banner: string | null } => {
    const errors: Record<string, string> = {};

    if (targetStep === 0) {
      if (state.name.trim().length < 2) {
        errors.name = isFr
          ? 'Saisissez un nom de campagne (2 caractères minimum).'
          : 'Enter a campaign name (at least 2 characters).';
      }
      if (!state.currentSituation) {
        errors.currentSituation = isFr
          ? 'Sélectionnez votre situation professionnelle actuelle.'
          : 'Select your current professional situation.';
      }
      if (effectiveLists.targetRoles.length === 0) {
        errors.targetRoles = isFr
          ? 'Ajoutez au moins un poste visé.'
          : 'Add at least one target job title.';
      }
      if (!state.experienceLevel) {
        errors.experienceLevel = isFr
          ? 'Sélectionnez votre niveau d’expérience.'
          : 'Select your experience level.';
      }
    }

    if (targetStep === 1) {
      if (effectiveLists.skills.length === 0) {
        errors.skills = isFr
          ? 'Ajoutez au moins une compétence clé.'
          : 'Add at least one key skill.';
      }
      if (!state.educationLevel) {
        errors.educationLevel = isFr
          ? 'Sélectionnez votre niveau de qualification.'
          : 'Select your qualification level.';
      }
      if (effectiveLists.languages.length === 0) {
        errors.languages = isFr
          ? 'Sélectionnez au moins une langue maîtrisée.'
          : 'Select at least one spoken language.';
      }
    }

    if (targetStep === 2) {
      if (
        effectiveLists.countries.length === 0 &&
        effectiveLists.cities.length === 0 &&
        !state.workModes.includes('Remote')
      ) {
        errors.locations = isFr
          ? 'Indiquez au moins un pays, une ville ou sélectionnez le télétravail.'
          : 'Specify at least one country, city, or select Remote.';
      }
      if (state.workModes.length === 0) {
        errors.workModes = isFr
          ? 'Sélectionnez au moins un mode de travail.'
          : 'Select at least one work mode.';
      }
      if (state.contractTypes.length === 0) {
        errors.contractTypes = isFr
          ? 'Sélectionnez au moins un type de contrat.'
          : 'Select at least one contract type.';
      }
      if (!state.workAuthorization) {
        errors.workAuthorization = isFr
          ? 'Précisez votre situation vis-à-vis du visa / permis de travail.'
          : 'Specify your visa / work authorization needs.';
      }
      const parsedMin = state.salaryMin.trim() ? Math.max(0, Math.round(Number(state.salaryMin))) : 0;
      const parsedMax = state.salaryMax.trim() ? Math.max(0, Math.round(Number(state.salaryMax))) : 0;
      if (parsedMin > 0 && parsedMax > 0 && parsedMax < parsedMin) {
        errors.salaryMax = isFr
          ? 'Le salaire maximum doit être supérieur ou égal au minimum.'
          : 'Maximum salary must be greater than or equal to minimum salary.';
      }
    }

    const firstMsg = Object.values(errors)[0] || null;
    return { errors, banner: firstMsg };
  };

  const handleNextStep = () => {
    flushDraftsForStep(state.step);
    const { errors, banner } = validateStep(state.step);
    if (banner) {
      dispatch({ type: 'SET_ERRORS', errors, bannerError: banner });
      return;
    }
    dispatch({ type: 'CLEAR_ERRORS' });
    dispatch({ type: 'SET_STEP', step: (state.step < 3 ? state.step + 1 : 3) as StepIndex });
  };

  const handlePrevStep = () => {
    flushDraftsForStep(state.step);
    dispatch({ type: 'CLEAR_ERRORS' });
    dispatch({ type: 'SET_STEP', step: (state.step > 0 ? state.step - 1 : 0) as StepIndex });
  };

  const handleJumpStep = (target: StepIndex) => {
    flushDraftsForStep(state.step);
    if (target > state.step) {
      for (let i = state.step; i < target; i++) {
        const { errors, banner } = validateStep(i as StepIndex);
        if (banner) {
          dispatch({ type: 'SET_STEP', step: i as StepIndex });
          dispatch({ type: 'SET_ERRORS', errors, bannerError: banner });
          return;
        }
      }
    }
    dispatch({ type: 'CLEAR_ERRORS' });
    dispatch({ type: 'SET_STEP', step: target });
  };

  const handleValidateAndSubmit = async (launchImmediately: boolean) => {
    flushDraftsForStep(state.step);

    // Validate all required steps before saving to Firestore & launching
    for (const s of [0, 1, 2] as StepIndex[]) {
      const { errors, banner } = validateStep(s);
      if (banner) {
        dispatch({ type: 'SET_STEP', step: s });
        dispatch({ type: 'SET_ERRORS', errors, bannerError: banner });
        return;
      }
    }

    dispatch({ type: 'CLEAR_ERRORS' });

    const parsedMin = state.salaryMin.trim() ? Math.max(0, Math.round(Number(state.salaryMin))) : 0;
    const parsedMax = state.salaryMax.trim() ? Math.max(0, Math.round(Number(state.salaryMax))) : 0;
    const parsedYears = state.yearsExperience.trim()
      ? Math.min(60, Math.max(0, Math.round(Number(state.yearsExperience) || 0)))
      : inferYearsFromExperienceLevel(state.experienceLevel, profile.yearsExperience);

    const primaryRole = effectiveLists.targetRoles[0] || effectiveLists.professions[0] || profile.currentTitle;

    const campaignPayload: CampaignPayloadInput = {
      name: state.name.trim(),
      status: launchImmediately ? 'active' : isEditing ? editingCampaign!.status : 'draft',
      currentSituation: state.currentSituation,
      professions:
        effectiveLists.professions.length > 0
          ? effectiveLists.professions
          : effectiveLists.targetRoles.slice(0, 3),
      jobTitles: effectiveLists.targetRoles,
      experienceLevel: state.experienceLevel,
      skills: effectiveLists.skills,
      educationLevel: state.educationLevel,
      certifications: effectiveLists.certifications,
      countries: effectiveLists.countries,
      cities: effectiveLists.cities,
      mobility: state.mobility,
      radiusKm: Number.isFinite(state.radiusKm) ? Math.max(0, Math.min(500, state.radiusKm)) : 50,
      workModes: state.workModes,
      contractTypes: state.contractTypes,
      salaryMin: Number.isFinite(parsedMin) ? parsedMin : 0,
      salaryMax: Number.isFinite(parsedMax) ? parsedMax : 0,
      salaryCurrency: state.salaryCurrency || 'EUR',
      languages: effectiveLists.languages,
      availability: state.availability,
      workAuthorization: state.workAuthorization,
      visaSponsorshipRequired: state.visaSponsorshipRequired,
      sectors: effectiveLists.sectors,
      targetCompanies: effectiveLists.targetCompanies,
      excludedCompanies: effectiveLists.excludedCompanies,
      cvVersionId: selectedCv?.id || state.cvVersionId || '',
      cvVersionName: selectedCv?.versionName || editingCampaign?.cvVersionName || '',
      emailSignature: state.emailSignature.trim(),
      autoApplyEnabled: canUseAutoCampaign,
      consentGranted: true,
      minMatchScore: editingCampaign?.minMatchScore ?? 70,
    };

    // Build complete merged CandidateProfile for Firestore persistence
    const profileUpdate: CandidateProfile = {
      ...profile,
      currentSituation: state.currentSituation,
      currentTitle: primaryRole || profile.currentTitle,
      targetRole: primaryRole || profile.targetRole,
      targetRoles: effectiveLists.targetRoles,
      experienceLevel: state.experienceLevel,
      yearsExperience: parsedYears,
      skills: effectiveLists.skills,
      educationLevel: state.educationLevel,
      highestDegree: state.educationLevel || profile.highestDegree,
      certifications: effectiveLists.certifications,
      languages: effectiveLists.languages,
      preferredCountries: effectiveLists.countries,
      preferredCities: effectiveLists.cities,
      mobility: state.mobility,
      relocationReady:
        state.mobility === 'Internationale' ||
        state.visaSponsorshipRequired ||
        Boolean(profile.relocationReady),
      preferredWorkModes: state.workModes,
      preferredContracts: state.contractTypes,
      contractTypes: state.contractTypes,
      minSalaryAnnualUsd: Number.isFinite(parsedMin) && parsedMin > 0 ? parsedMin : profile.minSalaryAnnualUsd,
      salaryCurrency: state.salaryCurrency || profile.salaryCurrency || 'EUR',
      availability: state.availability || profile.availability,
      workAuthorization: state.workAuthorization,
      visaSponsorshipRequired: state.visaSponsorshipRequired,
      targetSectors: effectiveLists.sectors.length > 0 ? effectiveLists.sectors : profile.targetSectors,
      onboardingCompletedAt: profile.onboardingCompletedAt || new Date().toISOString(),
    };

    await onSubmit({ campaignPayload, profileUpdate }, launchImmediately);
  };

  const currentStepMeta = stepsMeta[state.step];
  const progressPercent = ((state.step + 1) / stepsMeta.length) * 100;

  const inputBase =
    'w-full px-3.5 py-2.5 text-sm border rounded-xl bg-white text-jf-navy placeholder:text-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-jf-blue/30 focus:border-jf-blue transition-colors';

  return (
    <section
      aria-label={isFr ? 'Configuration de campagne et profil professionnel' : 'Campaign and professional profile setup'}
      className="max-w-4xl mx-auto space-y-5"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 hover:text-jf-navy transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{isFr ? 'Retour à Job-Boost' : 'Back to Job-Boost'}</span>
        </button>

        <span className="text-xs font-semibold text-jf-blue tabular-nums whitespace-nowrap shrink-0">
          {isFr ? `Étape ${state.step + 1} / ${stepsMeta.length}` : `Step ${state.step + 1} / ${stepsMeta.length}`}
        </span>
      </div>

      {/* Main Single-Elevation Form Container */}
      <div className="bg-white border border-jf-border rounded-2xl overflow-hidden">
        {/* Stepper Header */}
        <div className="px-6 sm:px-8 pt-6 pb-5 border-b border-jf-border bg-jf-ice/60 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <h2 className="font-display text-xl sm:text-2xl font-bold text-jf-navy tracking-tight">
                {currentStepMeta.num}. {isFr ? currentStepMeta.titleFr : currentStepMeta.titleEn}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600">
                {isFr ? currentStepMeta.subtitleFr : currentStepMeta.subtitleEn}
              </p>
            </div>

            <button
              type="button"
              onClick={onCancel}
              disabled={submitting}
              className="p-2 text-slate-400 hover:text-jf-navy rounded-xl hover:bg-white transition-colors cursor-pointer shrink-0"
              aria-label={isFr ? 'Fermer' : 'Close'}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Progress Line */}
          <div className="w-full h-1.5 rounded-full bg-jf-sky/70 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-[#4F46E5] transition-all duration-200"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          {/* 4 Step Tabs */}
          <nav aria-label={isFr ? 'Étapes du formulaire' : 'Form steps'} className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            {stepsMeta.map((item) => {
              const isCurrent = state.step === item.index;
              const isCompleted = state.step > item.index;
              return (
                <button
                  key={item.index}
                  type="button"
                  onClick={() => handleJumpStep(item.index)}
                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                    isCurrent
                      ? 'bg-white border-jf-blue text-jf-navy'
                      : isCompleted
                        ? 'bg-jf-soft/70 border-jf-sky text-jf-navy hover:bg-white'
                        : 'bg-white/60 border-jf-border text-slate-500 hover:bg-white hover:text-jf-navy'
                  }`}
                >
                  <span
                    className={`w-6 h-6 rounded-lg flex items-center justify-center text-[11px] font-bold tabular-nums shrink-0 ${
                      isCurrent
                        ? 'bg-jf-blue text-white'
                        : isCompleted
                          ? 'bg-jf-navy text-white'
                          : 'bg-jf-ice text-slate-500 border border-jf-border'
                    }`}
                  >
                    {isCompleted ? <Check className="w-3.5 h-3.5" /> : item.num}
                  </span>
                  <span
                    className={`text-xs truncate ${
                      isCurrent || isCompleted ? 'font-semibold text-jf-navy' : 'font-medium text-slate-600'
                    }`}
                  >
                    {isFr ? item.titleFr : item.titleEn}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Form Body */}
        <div className="p-6 sm:p-8 space-y-6">
          {state.bannerError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{state.bannerError}</span>
            </div>
          )}

          {/* STEP 01: SITUATION ACTUELLE, POSTES VISÉS & EXPÉRIENCE */}
          {state.step === 0 && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Nom de la campagne *' : 'Campaign name *'}
                  </span>
                  <input
                    type="text"
                    value={state.name}
                    onChange={(e) => dispatch({ type: 'SET_FIELD', field: 'name', value: e.target.value })}
                    placeholder={isFr ? 'Ex. Recherche poste — Canada / France' : 'e.g. Target Role — Canada / Europe'}
                    className={`${inputBase} ${state.errors.name ? 'border-rose-400' : 'border-jf-border'}`}
                  />
                  {state.errors.name && <p className="text-[11px] text-rose-600">{state.errors.name}</p>}
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Situation actuelle *' : 'Current situation *'}
                  </span>
                  <select
                    value={state.currentSituation}
                    onChange={(e) =>
                      dispatch({ type: 'SET_FIELD', field: 'currentSituation', value: e.target.value })
                    }
                    className={`${inputBase} ${state.errors.currentSituation ? 'border-rose-400' : 'border-jf-border'}`}
                  >
                    <option value="">{isFr ? 'Sélectionner votre situation…' : 'Select your situation…'}</option>
                    {SITUATION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {isFr ? opt.labelFr : opt.labelEn}
                      </option>
                    ))}
                  </select>
                  {state.errors.currentSituation && (
                    <p className="text-[11px] text-rose-600">{state.errors.currentSituation}</p>
                  )}
                </label>
              </div>

              {/* Postes visés (structured multi-item list) */}
              <div className="space-y-2">
                <label htmlFor="target-roles-input" className="text-xs font-semibold text-jf-navy block">
                  {isFr ? 'Postes visés *' : 'Target roles *'}
                </label>
                <div className="flex gap-2">
                  <input
                    id="target-roles-input"
                    type="text"
                    value={state.targetRoleDraft}
                    onChange={(e) =>
                      dispatch({ type: 'SET_FIELD', field: 'targetRoleDraft', value: e.target.value })
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault();
                        dispatch({
                          type: 'ADD_LIST_ITEMS',
                          field: 'targetRoles',
                          raw: state.targetRoleDraft,
                          draftField: 'targetRoleDraft',
                        });
                      }
                    }}
                    placeholder={
                      isFr
                        ? 'Saisir un ou plusieurs postes… (Entrée pour ajouter)'
                        : 'Enter one or more job titles… (Press Enter to add)'
                    }
                    className={`flex-1 ${inputBase} ${state.errors.targetRoles ? 'border-rose-400' : 'border-jf-border'}`}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: 'ADD_LIST_ITEMS',
                        field: 'targetRoles',
                        raw: state.targetRoleDraft,
                        draftField: 'targetRoleDraft',
                      })
                    }
                    className="px-4 py-2.5 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:bg-jf-soft rounded-xl inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Ajouter' : 'Add'}</span>
                  </button>
                </div>
                {state.targetRoles.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {state.targetRoles.map((role) => (
                      <button
                        key={role}
                        type="button"
                        onClick={() => dispatch({ type: 'REMOVE_LIST_ITEM', field: 'targetRoles', value: role })}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-jf-soft border border-jf-sky text-xs font-medium text-jf-navy hover:border-jf-blue cursor-pointer"
                      >
                        <span>{role}</span>
                        <X className="w-3 h-3 text-slate-500" />
                      </button>
                    ))}
                  </div>
                )}
                {state.errors.targetRoles && (
                  <p className="text-[11px] text-rose-600">{state.errors.targetRoles}</p>
                )}
              </div>

              {/* Expérience & Domaine */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Niveau d’expérience *' : 'Experience level *'}
                  </span>
                  <select
                    value={state.experienceLevel}
                    onChange={(e) => {
                      const val = e.target.value;
                      const matched = EXPERIENCE_OPTIONS.find((opt) => opt.value === val);
                      dispatch({
                        type: 'SET_EXPERIENCE_LEVEL',
                        experienceLevel: val,
                        defaultYears: matched?.defaultYears,
                      });
                    }}
                    className={`${inputBase} ${state.errors.experienceLevel ? 'border-rose-400' : 'border-jf-border'}`}
                  >
                    <option value="">{isFr ? 'Sélectionner un niveau…' : 'Select level…'}</option>
                    {EXPERIENCE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {isFr ? opt.labelFr : opt.labelEn}
                      </option>
                    ))}
                  </select>
                  {state.errors.experienceLevel && (
                    <p className="text-[11px] text-rose-600">{state.errors.experienceLevel}</p>
                  )}
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Années d’expérience' : 'Years of experience'}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={state.yearsExperience}
                    onChange={(e) =>
                      dispatch({ type: 'SET_FIELD', field: 'yearsExperience', value: e.target.value })
                    }
                    placeholder="5"
                    className={`${inputBase} border-jf-border tabular-nums`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Métier / Domaine (facultatif)' : 'Profession / Field (optional)'}
                  </span>
                  <input
                    type="text"
                    value={state.professionsText}
                    onChange={(e) =>
                      dispatch({ type: 'SET_FIELD', field: 'professionsText', value: e.target.value })
                    }
                    placeholder={isFr ? 'Votre métier ou spécialité…' : 'Your profession or specialty…'}
                    className={`${inputBase} border-jf-border`}
                  />
                </label>
              </div>
            </div>
          )}

          {/* STEP 02: COMPÉTENCES, QUALIFICATIONS & LANGUES MAÎTRISÉES */}
          {state.step === 1 && (
            <div className="space-y-6">
              {/* Compétences */}
              <div className="space-y-2">
                <label htmlFor="skills-input" className="text-xs font-semibold text-jf-navy block">
                  {isFr ? 'Compétences techniques et professionnelles *' : 'Technical & professional skills *'}
                </label>
                <div className="flex gap-2">
                  <input
                    id="skills-input"
                    type="text"
                    value={state.skillDraft}
                    onChange={(e) => dispatch({ type: 'SET_FIELD', field: 'skillDraft', value: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault();
                        dispatch({
                          type: 'ADD_LIST_ITEMS',
                          field: 'skills',
                          raw: state.skillDraft,
                          draftField: 'skillDraft',
                        });
                      }
                    }}
                    placeholder={
                      isFr
                        ? 'Saisir vos compétences clés… (séparées par virgules)'
                        : 'Enter your key skills… (comma-separated)'
                    }
                    className={`flex-1 ${inputBase} ${state.errors.skills ? 'border-rose-400' : 'border-jf-border'}`}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: 'ADD_LIST_ITEMS',
                        field: 'skills',
                        raw: state.skillDraft,
                        draftField: 'skillDraft',
                      })
                    }
                    className="px-4 py-2.5 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:bg-jf-soft rounded-xl inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Ajouter' : 'Add'}</span>
                  </button>
                </div>
                {state.skills.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {state.skills.map((skill) => (
                      <button
                        key={skill}
                        type="button"
                        onClick={() => dispatch({ type: 'REMOVE_LIST_ITEM', field: 'skills', value: skill })}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-jf-soft border border-jf-sky text-xs font-medium text-jf-navy hover:border-jf-blue cursor-pointer"
                      >
                        <span>{skill}</span>
                        <X className="w-3 h-3 text-slate-500" />
                      </button>
                    ))}
                  </div>
                )}
                {state.errors.skills && <p className="text-[11px] text-rose-600">{state.errors.skills}</p>}
              </div>

              {/* Qualifications & Certifications */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Qualifications / Diplôme le plus élevé *' : 'Qualifications / Highest degree *'}
                  </span>
                  <select
                    value={state.educationLevel}
                    onChange={(e) =>
                      dispatch({ type: 'SET_FIELD', field: 'educationLevel', value: e.target.value })
                    }
                    className={`${inputBase} ${state.errors.educationLevel ? 'border-rose-400' : 'border-jf-border'}`}
                  >
                    <option value="">{isFr ? 'Sélectionner une qualification…' : 'Select qualification…'}</option>
                    {EDUCATION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {isFr ? opt.labelFr : opt.labelEn}
                      </option>
                    ))}
                  </select>
                  {state.errors.educationLevel && (
                    <p className="text-[11px] text-rose-600">{state.errors.educationLevel}</p>
                  )}
                </label>

                <div className="space-y-1.5">
                  <label htmlFor="certs-input" className="text-xs font-semibold text-jf-navy block">
                    {isFr ? 'Certifications professionnelles (facultatif)' : 'Professional certifications (optional)'}
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="certs-input"
                      type="text"
                      value={state.certificationDraft}
                      onChange={(e) =>
                        dispatch({ type: 'SET_FIELD', field: 'certificationDraft', value: e.target.value })
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ',') {
                          e.preventDefault();
                          dispatch({
                            type: 'ADD_LIST_ITEMS',
                            field: 'certifications',
                            raw: state.certificationDraft,
                            draftField: 'certificationDraft',
                          });
                        }
                      }}
                      placeholder={isFr ? 'Ajouter une certification ou licence…' : 'Add a certification or license…'}
                      className={`flex-1 ${inputBase} border-jf-border`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        dispatch({
                          type: 'ADD_LIST_ITEMS',
                          field: 'certifications',
                          raw: state.certificationDraft,
                          draftField: 'certificationDraft',
                        })
                      }
                      className="px-3.5 py-2.5 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:bg-jf-soft rounded-xl cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {state.certifications.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {state.certifications.map((cert) => (
                        <button
                          key={cert}
                          type="button"
                          onClick={() =>
                            dispatch({ type: 'REMOVE_LIST_ITEM', field: 'certifications', value: cert })
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-jf-ice border border-jf-border text-xs text-jf-navy cursor-pointer"
                        >
                          <span>{cert}</span>
                          <X className="w-3 h-3 text-slate-400" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Langues maîtrisées */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <span className="text-xs font-semibold text-jf-navy block">
                  {isFr ? 'Langues maîtrisées *' : 'Languages spoken *'}
                </span>
                <div className="flex flex-wrap gap-2">
                  {LANGUAGE_CHOICES.map((language) => {
                    const active = state.languages.some(
                      (l) => l.toLowerCase() === language.toLowerCase()
                    );
                    return (
                      <button
                        key={language}
                        type="button"
                        onClick={() =>
                          dispatch({ type: 'TOGGLE_LIST_ITEM', field: 'languages', value: language })
                        }
                        className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-jf-navy text-white border-jf-navy'
                            : 'bg-white text-slate-700 border-jf-border hover:border-jf-blue hover:bg-jf-soft/40'
                        }`}
                      >
                        {language}
                      </button>
                    );
                  })}
                  {state.languages
                    .filter((l) => !LANGUAGE_CHOICES.some((c) => c.toLowerCase() === l.toLowerCase()))
                    .map((custom) => (
                      <button
                        key={custom}
                        type="button"
                        onClick={() =>
                          dispatch({ type: 'REMOVE_LIST_ITEM', field: 'languages', value: custom })
                        }
                        className="px-3 py-2 rounded-xl text-xs font-semibold bg-jf-navy text-white border border-jf-navy cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <span>{custom}</span>
                        <X className="w-3 h-3" />
                      </button>
                    ))}
                </div>
                <div className="flex gap-2 max-w-sm">
                  <input
                    type="text"
                    value={state.customLanguageDraft}
                    onChange={(e) =>
                      dispatch({ type: 'SET_FIELD', field: 'customLanguageDraft', value: e.target.value })
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        dispatch({
                          type: 'ADD_LIST_ITEMS',
                          field: 'languages',
                          raw: state.customLanguageDraft,
                          draftField: 'customLanguageDraft',
                        });
                      }
                    }}
                    placeholder={isFr ? 'Ajouter une autre langue…' : 'Add another language…'}
                    className="flex-1 px-3 py-2 text-xs border border-jf-border rounded-xl bg-white focus:outline-none focus:border-jf-blue"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: 'ADD_LIST_ITEMS',
                        field: 'languages',
                        raw: state.customLanguageDraft,
                        draftField: 'customLanguageDraft',
                      })
                    }
                    className="px-3 py-2 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:bg-jf-soft rounded-xl inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Ajouter' : 'Add'}</span>
                  </button>
                </div>
                {state.errors.languages && (
                  <p className="text-[11px] text-rose-600">{state.errors.languages}</p>
                )}
              </div>

              {/* Secteurs (facultatif) */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <span className="text-xs font-semibold text-jf-navy block">
                  {isFr ? 'Secteurs d’activité (facultatif)' : 'Target sectors (optional)'}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {SECTOR_CHOICES.map((sector) => {
                    const active = state.sectors.some(
                      (s) => s.toLowerCase() === sector.value.toLowerCase()
                    );
                    return (
                      <button
                        key={sector.value}
                        type="button"
                        onClick={() =>
                          dispatch({ type: 'TOGGLE_LIST_ITEM', field: 'sectors', value: sector.value })
                        }
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-jf-blue text-white border-jf-blue'
                            : 'bg-white text-slate-600 border-jf-border hover:border-jf-blue hover:bg-jf-soft/40'
                        }`}
                      >
                        {isFr ? sector.labelFr : sector.labelEn}
                      </button>
                    );
                  })}
                  {state.sectors
                    .filter((s) => !SECTOR_CHOICES.some((c) => c.value.toLowerCase() === s.toLowerCase()))
                    .map((custom) => (
                      <button
                        key={custom}
                        type="button"
                        onClick={() =>
                          dispatch({ type: 'REMOVE_LIST_ITEM', field: 'sectors', value: custom })
                        }
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-jf-blue text-white border border-jf-blue cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <span>{custom}</span>
                        <X className="w-3 h-3" />
                      </button>
                    ))}
                </div>
                <div className="flex gap-2 max-w-sm">
                  <input
                    type="text"
                    value={state.customSectorDraft}
                    onChange={(e) =>
                      dispatch({ type: 'SET_FIELD', field: 'customSectorDraft', value: e.target.value })
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault();
                        dispatch({
                          type: 'ADD_LIST_ITEMS',
                          field: 'sectors',
                          raw: state.customSectorDraft,
                          draftField: 'customSectorDraft',
                        });
                      }
                    }}
                    placeholder={isFr ? 'Ajouter un autre secteur…' : 'Add another sector…'}
                    className="flex-1 px-3 py-2 text-xs border border-jf-border rounded-xl bg-white focus:outline-none focus:border-jf-blue"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: 'ADD_LIST_ITEMS',
                        field: 'sectors',
                        raw: state.customSectorDraft,
                        draftField: 'customSectorDraft',
                      })
                    }
                    className="px-3 py-2 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:bg-jf-soft rounded-xl inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Ajouter' : 'Add'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 03: LOCALISATIONS SOUHAITÉES, MODE DE TRAVAIL, CONTRATS & VISA */}
          {state.step === 2 && (
            <div className="space-y-6">
              {/* Localisations souhaitées */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="space-y-2">
                  <label htmlFor="countries-input" className="text-xs font-semibold text-jf-navy block">
                    {isFr ? 'Pays souhaités *' : 'Target countries *'}
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="countries-input"
                      type="text"
                      value={state.countryDraft}
                      onChange={(e) =>
                        dispatch({ type: 'SET_FIELD', field: 'countryDraft', value: e.target.value })
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ',') {
                          e.preventDefault();
                          dispatch({
                            type: 'ADD_LIST_ITEMS',
                            field: 'countries',
                            raw: state.countryDraft,
                            draftField: 'countryDraft',
                          });
                        }
                      }}
                      placeholder={isFr ? 'Ex. France, Canada, Suisse…' : 'e.g. France, Canada, UK…'}
                      className={`flex-1 ${inputBase} ${state.errors.locations ? 'border-rose-400' : 'border-jf-border'}`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        dispatch({
                          type: 'ADD_LIST_ITEMS',
                          field: 'countries',
                          raw: state.countryDraft,
                          draftField: 'countryDraft',
                        })
                      }
                      className="px-3.5 py-2.5 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:bg-jf-soft rounded-xl cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {state.countries.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {state.countries.map((country) => (
                        <button
                          key={country}
                          type="button"
                          onClick={() =>
                            dispatch({ type: 'REMOVE_LIST_ITEM', field: 'countries', value: country })
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-jf-soft border border-jf-sky text-xs font-medium text-jf-navy cursor-pointer"
                        >
                          <span>{country}</span>
                          <X className="w-3 h-3 text-slate-500" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <label htmlFor="cities-input" className="text-xs font-semibold text-jf-navy block">
                    {isFr ? 'Villes souhaitées (facultatif)' : 'Preferred cities (optional)'}
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="cities-input"
                      type="text"
                      value={state.cityDraft}
                      onChange={(e) =>
                        dispatch({ type: 'SET_FIELD', field: 'cityDraft', value: e.target.value })
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ',') {
                          e.preventDefault();
                          dispatch({
                            type: 'ADD_LIST_ITEMS',
                            field: 'cities',
                            raw: state.cityDraft,
                            draftField: 'cityDraft',
                          });
                        }
                      }}
                      placeholder={isFr ? 'Ex. Paris, Montréal, Genève…' : 'e.g. Paris, Montreal, London…'}
                      className={`flex-1 ${inputBase} border-jf-border`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        dispatch({
                          type: 'ADD_LIST_ITEMS',
                          field: 'cities',
                          raw: state.cityDraft,
                          draftField: 'cityDraft',
                        })
                      }
                      className="px-3.5 py-2.5 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:bg-jf-soft rounded-xl cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {state.cities.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {state.cities.map((city) => (
                        <button
                          key={city}
                          type="button"
                          onClick={() => dispatch({ type: 'REMOVE_LIST_ITEM', field: 'cities', value: city })}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-jf-ice border border-jf-border text-xs text-jf-navy cursor-pointer"
                        >
                          <span>{city}</span>
                          <X className="w-3 h-3 text-slate-400" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              {state.errors.locations && (
                <p className="text-[11px] text-rose-600 -mt-3">{state.errors.locations}</p>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Mobilité géographique' : 'Geographic mobility'}
                  </span>
                  <select
                    value={state.mobility}
                    onChange={(e) => dispatch({ type: 'SET_FIELD', field: 'mobility', value: e.target.value })}
                    className={`${inputBase} border-jf-border`}
                  >
                    <option value="">{isFr ? 'Sélectionner votre mobilité…' : 'Select mobility…'}</option>
                    {MOBILITY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {isFr ? opt.labelFr : opt.labelEn}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Rayon autour des villes (km)' : 'Search radius around cities (km)'}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    value={state.radiusKm}
                    onChange={(e) =>
                      dispatch({ type: 'SET_FIELD', field: 'radiusKm', value: Number(e.target.value || 0) })
                    }
                    className={`${inputBase} border-jf-border tabular-nums`}
                  />
                </label>
              </div>

              {/* Mode de travail & Types de contrat */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 border-t border-slate-100">
                <div className="space-y-2">
                  <span className="text-xs font-semibold text-jf-navy block">
                    {isFr ? 'Mode de travail *' : 'Work mode *'}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {WORK_MODE_OPTIONS.map((mode) => {
                      const active = state.workModes.includes(mode.value);
                      return (
                        <button
                          key={mode.value}
                          type="button"
                          onClick={() => dispatch({ type: 'TOGGLE_WORK_MODE', mode: mode.value })}
                          className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-jf-blue text-white border-jf-blue'
                              : 'bg-white text-slate-700 border-jf-border hover:border-jf-blue hover:bg-jf-soft/40'
                          }`}
                        >
                          {isFr ? mode.labelFr : mode.labelEn}
                        </button>
                      );
                    })}
                  </div>
                  {state.errors.workModes && (
                    <p className="text-[11px] text-rose-600">{state.errors.workModes}</p>
                  )}
                </div>

                <div className="space-y-2">
                  <span className="text-xs font-semibold text-jf-navy block">
                    {isFr ? 'Types de contrat *' : 'Contract types *'}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {CONTRACT_OPTIONS.map((ct) => {
                      const active = state.contractTypes.includes(ct.value);
                      return (
                        <button
                          key={ct.value}
                          type="button"
                          onClick={() => dispatch({ type: 'TOGGLE_CONTRACT_TYPE', contract: ct.value })}
                          className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-jf-navy text-white border-jf-navy'
                              : 'bg-white text-slate-700 border-jf-border hover:border-jf-blue hover:bg-jf-soft/40'
                          }`}
                        >
                          {isFr ? ct.labelFr : ct.labelEn}
                        </button>
                      );
                    })}
                  </div>
                  {state.errors.contractTypes && (
                    <p className="text-[11px] text-rose-600">{state.errors.contractTypes}</p>
                  )}
                </div>
              </div>

              {/* Besoins en matière de visa & Disponibilité */}
              <div className="space-y-4 pt-2 border-t border-slate-100">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-jf-navy">
                      {isFr ? 'Besoins en matière de visa / autorisation de travail *' : 'Visa & work authorization needs *'}
                    </span>
                    <select
                      value={state.workAuthorization}
                      onChange={(e) => {
                        const val = e.target.value;
                        const matched = VISA_NEEDS_OPTIONS.find((opt) => opt.value === val);
                        dispatch({
                          type: 'SET_VISA_OPTION',
                          workAuthorization: val,
                          visaSponsorshipRequired: matched
                            ? matched.requiresSponsorship
                            : state.visaSponsorshipRequired,
                        });
                      }}
                      className={`${inputBase} ${state.errors.workAuthorization ? 'border-rose-400' : 'border-jf-border'}`}
                    >
                      <option value="">{isFr ? 'Sélectionner votre situation visa…' : 'Select visa status…'}</option>
                      {VISA_NEEDS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {isFr ? opt.labelFr : opt.labelEn}
                        </option>
                      ))}
                    </select>
                    {state.errors.workAuthorization && (
                      <p className="text-[11px] text-rose-600">{state.errors.workAuthorization}</p>
                    )}
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-jf-navy">
                      {isFr ? 'Disponibilité' : 'Availability'}
                    </span>
                    <select
                      value={state.availability}
                      onChange={(e) =>
                        dispatch({ type: 'SET_FIELD', field: 'availability', value: e.target.value })
                      }
                      className={`${inputBase} border-jf-border`}
                    >
                      <option value="">{isFr ? 'Sélectionner votre disponibilité…' : 'Select availability…'}</option>
                      {AVAILABILITY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {isFr ? opt.labelFr : opt.labelEn}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-jf-ice border border-jf-border cursor-pointer">
                  <input
                    type="checkbox"
                    checked={state.visaSponsorshipRequired}
                    onChange={(e) =>
                      dispatch({
                        type: 'SET_FIELD',
                        field: 'visaSponsorshipRequired',
                        value: e.target.checked,
                      })
                    }
                    className="mt-0.5 accent-jf-blue"
                  />
                  <span className="text-xs text-jf-navy font-medium">
                    {isFr
                      ? 'J’ai besoin d’un parrainage de visa / permis de travail pour les postes ciblés.'
                      : 'I require visa / work permit sponsorship for my target roles.'}
                  </span>
                </label>
              </div>

              {/* Rémunération (facultatif) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Salaire minimum (annuel)' : 'Min salary (annual)'}
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={state.salaryMin}
                    onChange={(e) => dispatch({ type: 'SET_FIELD', field: 'salaryMin', value: e.target.value })}
                    placeholder="45000"
                    className={`${inputBase} border-jf-border tabular-nums`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Salaire cible / max (annuel)' : 'Target / max salary (annual)'}
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={state.salaryMax}
                    onChange={(e) => dispatch({ type: 'SET_FIELD', field: 'salaryMax', value: e.target.value })}
                    placeholder="65000"
                    className={`${inputBase} ${state.errors.salaryMax ? 'border-rose-400' : 'border-jf-border'} tabular-nums`}
                  />
                  {state.errors.salaryMax && (
                    <p className="text-[11px] text-rose-600">{state.errors.salaryMax}</p>
                  )}
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Devise' : 'Currency'}
                  </span>
                  <select
                    value={state.salaryCurrency}
                    onChange={(e) =>
                      dispatch({ type: 'SET_FIELD', field: 'salaryCurrency', value: e.target.value })
                    }
                    className={`${inputBase} border-jf-border`}
                  >
                    {CURRENCY_OPTIONS.map((cur) => (
                      <option key={cur} value={cur}>
                        {cur}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          )}

          {/* STEP 04: CV, EXCLUSIONS & RÉCAPITULATIF */}
          {state.step === 3 && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'CV associé à cette campagne' : 'CV linked to this campaign'}
                  </span>
                  <select
                    value={state.cvVersionId}
                    onChange={(e) =>
                      dispatch({ type: 'SET_FIELD', field: 'cvVersionId', value: e.target.value })
                    }
                    className={`${inputBase} border-jf-border`}
                  >
                    <option value="">{isFr ? 'Aucun CV sélectionné' : 'No CV selected'}</option>
                    {cvVersions.map((cv) => (
                      <option key={cv.id} value={cv.id}>
                        {cv.versionName || cv.fullName || cv.id}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="space-y-1.5">
                  <label htmlFor="target-companies-input" className="text-xs font-semibold text-jf-navy block">
                    {isFr ? 'Entreprises prioritaires (facultatif)' : 'Priority companies (optional)'}
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="target-companies-input"
                      type="text"
                      value={state.targetCompanyDraft}
                      onChange={(e) =>
                        dispatch({ type: 'SET_FIELD', field: 'targetCompanyDraft', value: e.target.value })
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ',') {
                          e.preventDefault();
                          dispatch({
                            type: 'ADD_LIST_ITEMS',
                            field: 'targetCompanies',
                            raw: state.targetCompanyDraft,
                            draftField: 'targetCompanyDraft',
                          });
                        }
                      }}
                      placeholder={isFr ? 'Ex. Stripe, Doctolib, Capgemini…' : 'e.g. Stripe, Shopify…'}
                      className={`flex-1 ${inputBase} border-jf-border`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        dispatch({
                          type: 'ADD_LIST_ITEMS',
                          field: 'targetCompanies',
                          raw: state.targetCompanyDraft,
                          draftField: 'targetCompanyDraft',
                        })
                      }
                      className="px-3.5 py-2.5 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:bg-jf-soft rounded-xl cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {state.targetCompanies.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {state.targetCompanies.map((comp) => (
                        <button
                          key={comp}
                          type="button"
                          onClick={() =>
                            dispatch({ type: 'REMOVE_LIST_ITEM', field: 'targetCompanies', value: comp })
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-jf-ice border border-jf-border text-xs text-jf-navy cursor-pointer"
                        >
                          <span>{comp}</span>
                          <X className="w-3 h-3 text-slate-400" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Entreprises à exclure */}
              <div className="space-y-2">
                <label htmlFor="excluded-companies-input" className="text-xs font-semibold text-jf-navy block">
                  {isFr ? 'Entreprises à exclure (facultatif)' : 'Companies to exclude (optional)'}
                </label>
                <div className="flex gap-2">
                  <input
                    id="excluded-companies-input"
                    type="text"
                    value={state.excludedDraft}
                    onChange={(e) =>
                      dispatch({ type: 'SET_FIELD', field: 'excludedDraft', value: e.target.value })
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        dispatch({
                          type: 'ADD_LIST_ITEMS',
                          field: 'excludedCompanies',
                          raw: state.excludedDraft,
                          draftField: 'excludedDraft',
                        });
                      }
                    }}
                    placeholder={isFr ? 'Nom d’une entreprise à ignorer…' : 'Company name to skip…'}
                    className={`flex-1 ${inputBase} border-jf-border`}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: 'ADD_LIST_ITEMS',
                        field: 'excludedCompanies',
                        raw: state.excludedDraft,
                        draftField: 'excludedDraft',
                      })
                    }
                    className="px-3.5 py-2.5 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:bg-jf-soft rounded-xl inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Exclure' : 'Exclude'}</span>
                  </button>
                </div>
                {(state.excludedCompanies.length > 0 || globalExclusions.length > 0) && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {state.excludedCompanies.map((company) => (
                      <button
                        key={company}
                        type="button"
                        onClick={() =>
                          dispatch({ type: 'REMOVE_LIST_ITEM', field: 'excludedCompanies', value: company })
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 cursor-pointer"
                      >
                        <span>{company}</span>
                        <X className="w-3 h-3" />
                      </button>
                    ))}
                    {globalExclusions.map((ex) => (
                      <span
                        key={ex.id}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-jf-ice border border-jf-border text-xs text-slate-600"
                      >
                        <span>{ex.companyName}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Signature e-mail */}
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-jf-navy">
                  {isFr ? 'Signature de candidature' : 'Application signature'}
                </span>
                <textarea
                  rows={2}
                  value={state.emailSignature}
                  onChange={(e) =>
                    dispatch({ type: 'SET_FIELD', field: 'emailSignature', value: e.target.value })
                  }
                  className={`${inputBase} border-jf-border`}
                />
              </label>

              {/* Récapitulatif structuré du profil enregistré */}
              <div className="pt-4 border-t border-slate-100 space-y-3">
                <h3 className="text-xs font-bold text-jf-navy">
                  {isFr ? 'Récapitulatif enregistré dans votre profil candidat' : 'Summary saved to your candidate profile'}
                </h3>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2.5 text-xs">
                  <div className="flex justify-between gap-3 py-1.5 border-b border-slate-100">
                    <dt className="text-slate-500 shrink-0">{isFr ? 'Situation actuelle' : 'Current status'}</dt>
                    <dd className="font-semibold text-jf-navy text-right truncate">{state.currentSituation || '—'}</dd>
                  </div>
                  <div className="flex justify-between gap-3 py-1.5 border-b border-slate-100">
                    <dt className="text-slate-500 shrink-0">{isFr ? 'Postes visés' : 'Target roles'}</dt>
                    <dd className="font-semibold text-jf-navy text-right truncate">
                      {effectiveLists.targetRoles.join(', ') || '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3 py-1.5 border-b border-slate-100">
                    <dt className="text-slate-500 shrink-0">{isFr ? 'Expérience' : 'Experience'}</dt>
                    <dd className="font-semibold text-jf-navy text-right truncate tabular-nums">
                      {[
                        state.experienceLevel,
                        state.yearsExperience ? `${state.yearsExperience} ans` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3 py-1.5 border-b border-slate-100">
                    <dt className="text-slate-500 shrink-0">{isFr ? 'Qualifications' : 'Qualifications'}</dt>
                    <dd className="font-semibold text-jf-navy text-right truncate">{state.educationLevel || '—'}</dd>
                  </div>
                  <div className="flex justify-between gap-3 py-1.5 border-b border-slate-100">
                    <dt className="text-slate-500 shrink-0">{isFr ? 'Compétences' : 'Skills'}</dt>
                    <dd className="font-semibold text-jf-navy text-right truncate">
                      {effectiveLists.skills.slice(0, 5).join(', ') || '—'}
                      {effectiveLists.skills.length > 5 ? ` (+${effectiveLists.skills.length - 5})` : ''}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3 py-1.5 border-b border-slate-100">
                    <dt className="text-slate-500 shrink-0">{isFr ? 'Langues' : 'Languages'}</dt>
                    <dd className="font-semibold text-jf-navy text-right truncate">
                      {effectiveLists.languages.join(', ') || '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3 py-1.5 border-b border-slate-100">
                    <dt className="text-slate-500 shrink-0">{isFr ? 'Localisations' : 'Locations'}</dt>
                    <dd className="font-semibold text-jf-navy text-right truncate">
                      {[effectiveLists.countries.join(', '), effectiveLists.cities.join(', ')]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3 py-1.5 border-b border-slate-100">
                    <dt className="text-slate-500 shrink-0">{isFr ? 'Mode & Contrat' : 'Mode & Contract'}</dt>
                    <dd className="font-semibold text-jf-navy text-right truncate">
                      {[state.workModes.join(', '), state.contractTypes.join(', ')]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3 py-1.5 border-b border-slate-100 sm:col-span-2">
                    <dt className="text-slate-500 shrink-0">{isFr ? 'Besoins visa' : 'Visa needs'}</dt>
                    <dd className="font-semibold text-jf-navy text-right truncate">
                      {state.workAuthorization || '—'}
                      {state.visaSponsorshipRequired
                        ? isFr
                          ? ' · Parrainage requis'
                          : ' · Sponsorship required'
                        : ''}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          )}

          {/* Footer Navigation Controls */}
          <div className="pt-5 border-t border-jf-border flex flex-wrap items-center justify-between gap-3">
            <div>
              {state.step === 0 ? (
                <button
                  type="button"
                  onClick={onCancel}
                  disabled={submitting}
                  className="px-4 py-2.5 text-xs font-semibold text-slate-600 hover:text-jf-navy bg-white border border-jf-border rounded-xl cursor-pointer whitespace-nowrap"
                >
                  {isFr ? 'Annuler' : 'Cancel'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handlePrevStep}
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-jf-navy bg-white border border-jf-border hover:bg-jf-ice rounded-xl cursor-pointer whitespace-nowrap"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{isFr ? 'Précédent' : 'Previous'}</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {state.step < 3 ? (
                <button
                  type="button"
                  onClick={handleNextStep}
                  disabled={submitting}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white gop-grad-btn rounded-xl cursor-pointer whitespace-nowrap"
                >
                  <span>{isFr ? 'Continuer' : 'Continue'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleValidateAndSubmit(false)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:bg-jf-soft rounded-xl cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    <span>{isFr ? 'Enregistrer en brouillon' : 'Save as draft'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleValidateAndSubmit(true)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white gop-grad-btn rounded-xl cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Rocket className="w-4 h-4" />}
                    <span>
                      {isEditing
                        ? isFr
                          ? 'Mettre à jour et relancer'
                          : 'Update & launch'
                        : isFr
                          ? 'Enregistrer et lancer'
                          : 'Save & launch'}
                    </span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
