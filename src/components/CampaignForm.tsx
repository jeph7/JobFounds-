import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Ban,
  Briefcase,
  Check,
  FileText,
  Globe,
  GraduationCap,
  Loader2,
  Lock,
  Plus,
  Rocket,
  Save,
  ShieldCheck,
  X,
} from 'lucide-react';
import { CandidateProfile, CvDocument, Lang } from '../types';
import {
  CampaignPayloadInput,
  CampaignRecord,
  UserExcludedCompanyRecord,
} from '../utils/api';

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
  onUpgradePlan: () => void;
  onSubmit: (payload: CampaignPayloadInput, launchImmediately: boolean) => Promise<void>;
}

const SITUATION_OPTIONS = [
  { value: 'En recherche active d’emploi', labelFr: 'En recherche active d’emploi', labelEn: 'Actively looking for a job' },
  { value: 'En poste — recherche active', labelFr: 'En poste — recherche active', labelEn: 'Employed — actively looking' },
  { value: 'En poste — à l’écoute d’opportunités', labelFr: 'En poste — à l’écoute d’opportunités', labelEn: 'Employed — open to opportunities' },
  { value: 'Étudiant / Jeune diplômé', labelFr: 'Étudiant / Jeune diplômé', labelEn: 'Student / Recent graduate' },
  { value: 'Freelance / Indépendant', labelFr: 'Freelance / Indépendant', labelEn: 'Freelance / Independent' },
  { value: 'En reconversion professionnelle', labelFr: 'En reconversion professionnelle', labelEn: 'Career transition' },
];

const EXPERIENCE_OPTIONS = [
  { value: 'Débutant (< 2 ans)', labelFr: 'Débutant (moins de 2 ans)', labelEn: 'Entry-level (< 2 years)' },
  { value: 'Intermédiaire (2 à 5 ans)', labelFr: 'Intermédiaire (2 à 5 ans)', labelEn: 'Mid-level (2–5 years)' },
  { value: 'Confirmé (5 à 10 ans)', labelFr: 'Confirmé (5 à 10 ans)', labelEn: 'Experienced (5–10 years)' },
  { value: 'Senior (plus de 10 ans)', labelFr: 'Senior (plus de 10 ans)', labelEn: 'Senior (10+ years)' },
  { value: 'Direction / Executive', labelFr: 'Direction / Executive', labelEn: 'Leadership / Executive' },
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

const WORK_AUTH_OPTIONS = [
  { value: 'Autorisé à travailler sans restriction', labelFr: 'Autorisé à travailler sans restriction', labelEn: 'Authorized to work without restriction' },
  { value: 'Permis de travail valide', labelFr: 'Permis de travail valide', labelEn: 'Valid work permit' },
  { value: 'Parrainage de visa requis', labelFr: 'Parrainage de visa requis', labelEn: 'Visa sponsorship required' },
  { value: 'Citoyenneté / Résidence UE', labelFr: 'Citoyenneté / Résidence UE', labelEn: 'EU citizenship / residency' },
  { value: 'Mobilité internationale ouverte', labelFr: 'Mobilité internationale ouverte', labelEn: 'Open to international work permit' },
];

const WORK_MODE_OPTIONS = [
  { value: 'Remote', labelFr: 'Télétravail (Remote)', labelEn: 'Remote' },
  { value: 'Hybrid', labelFr: 'Hybride', labelEn: 'Hybrid' },
  { value: 'On-site', labelFr: 'Sur place', labelEn: 'On-site' },
];

const CONTRACT_OPTIONS = [
  { value: 'Full-time', labelFr: 'CDI / Temps plein', labelEn: 'Full-time / Permanent' },
  { value: 'Contract', labelFr: 'CDD / Mission', labelEn: 'Contract / Fixed-term' },
  { value: 'Freelance', labelFr: 'Freelance / Indépendant', labelEn: 'Freelance' },
  { value: 'Internship', labelFr: 'Stage / Alternance', labelEn: 'Internship / Apprenticeship' },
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

const SECTOR_CHOICES = [
  'Technology & SaaS',
  'FinTech & Banking',
  'Artificial Intelligence & Data',
  'Cloud & DevOps',
  'Cybersecurity',
  'E-Commerce & Retail',
  'Healthcare & Biotech',
  'Consulting & Professional Services',
  'Logistics & Supply Chain',
  'Energy & CleanTech',
  'Manufacturing & Engineering',
  'Education & EdTech',
  'Media & Creative Tech',
  'Hospitality & Travel',
  'Telecommunications',
  'Humanitarian & NGO',
];

const CURRENCY_OPTIONS = ['EUR', 'USD', 'CAD', 'GBP', 'CHF'];

function parseCsvList(input: string): string[] {
  return Array.from(
    new Set(
      input
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

type StepIndex = 0 | 1 | 2 | 3;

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
  onUpgradePlan,
  onSubmit,
}: CampaignFormProps) {
  const isFr = lang === 'fr';
  const isEditing = Boolean(editingCampaign);

  const [step, setStep] = useState<StepIndex>(0);
  const [name, setName] = useState(editingCampaign?.name || '');
  const [currentSituation, setCurrentSituation] = useState(editingCampaign?.currentSituation || '');
  const [professionsInput, setProfessionsInput] = useState(
    (editingCampaign?.professions || []).join(', ')
  );
  const [jobTitlesInput, setJobTitlesInput] = useState(
    (editingCampaign?.jobTitles || []).join(', ')
  );
  const [experienceLevel, setExperienceLevel] = useState(editingCampaign?.experienceLevel || '');
  const [skillsInput, setSkillsInput] = useState((editingCampaign?.skills || []).join(', '));
  const [educationLevel, setEducationLevel] = useState(editingCampaign?.educationLevel || '');
  const [certificationsInput, setCertificationsInput] = useState(
    (editingCampaign?.certifications || []).join(', ')
  );
  const [countriesInput, setCountriesInput] = useState(
    (editingCampaign?.countries || []).join(', ')
  );
  const [citiesInput, setCitiesInput] = useState((editingCampaign?.cities || []).join(', '));
  const [mobility, setMobility] = useState(editingCampaign?.mobility || '');
  const [radiusKm, setRadiusKm] = useState<number>(editingCampaign?.radiusKm ?? 50);
  const [workModes, setWorkModes] = useState<string[]>(editingCampaign?.workModes || []);
  const [contractTypes, setContractTypes] = useState<string[]>(editingCampaign?.contractTypes || []);
  const [salaryMin, setSalaryMin] = useState<string>(
    editingCampaign?.salaryMin ? String(editingCampaign.salaryMin) : ''
  );
  const [salaryMax, setSalaryMax] = useState<string>(
    editingCampaign?.salaryMax ? String(editingCampaign.salaryMax) : ''
  );
  const [salaryCurrency, setSalaryCurrency] = useState(editingCampaign?.salaryCurrency || 'EUR');
  const [selectedLanguages, setSelectedLanguages] = useState<string[]>(
    editingCampaign?.languages || []
  );
  const [customLanguageInput, setCustomLanguageInput] = useState('');
  const [availability, setAvailability] = useState(editingCampaign?.availability || '');
  const [workAuthorization, setWorkAuthorization] = useState(
    editingCampaign?.workAuthorization || ''
  );
  const [visaSponsorshipRequired, setVisaSponsorshipRequired] = useState<boolean>(
    Boolean(editingCampaign?.visaSponsorshipRequired)
  );
  const [sectors, setSectors] = useState<string[]>(editingCampaign?.sectors || []);
  const [targetCompaniesInput, setTargetCompaniesInput] = useState(
    (editingCampaign?.targetCompanies || []).join(', ')
  );
  const [excludedCompanies, setExcludedCompanies] = useState<string[]>(
    editingCampaign?.excludedCompanies || []
  );
  const [excludedDraft, setExcludedDraft] = useState('');
  const [cvVersionId, setCvVersionId] = useState(
    editingCampaign?.cvVersionId || activeCvId || cvVersions[0]?.id || ''
  );
  const [emailSignature, setEmailSignature] = useState(() => {
    if (editingCampaign?.emailSignature) return editingCampaign.emailSignature;
    const extra = profile as CandidateProfile & { email?: string; phone?: string };
    const lines = [profile.fullName?.trim() || '', extra.email?.trim() || ''].filter(Boolean);
    return lines.length > 0 ? `Cordialement,\n${lines.join('\n')}` : '';
  });
  const [autoApplyEnabled, setAutoApplyEnabled] = useState<boolean>(
    Boolean(editingCampaign?.autoApplyEnabled && canUseAutoCampaign)
  );
  const [consentGranted, setConsentGranted] = useState<boolean>(
    Boolean(editingCampaign?.consentGranted)
  );
  const [validationError, setValidationError] = useState<string | null>(null);

  const selectedCv = useMemo(
    () => cvVersions.find((c) => c.id === cvVersionId) || null,
    [cvVersions, cvVersionId]
  );

  const stepsMeta: Array<{
    index: StepIndex;
    titleFr: string;
    titleEn: string;
    subtitleFr: string;
    subtitleEn: string;
    icon: typeof Briefcase;
  }> = [
    {
      index: 0,
      titleFr: 'Profil & Métier',
      titleEn: 'Profile & Role',
      subtitleFr: 'Situation actuelle et postes ciblés',
      subtitleEn: 'Current status and target roles',
      icon: Briefcase,
    },
    {
      index: 1,
      titleFr: 'Compétences & Diplômes',
      titleEn: 'Skills & Education',
      subtitleFr: 'Compétences, formation, langues',
      subtitleEn: 'Skills, education, languages',
      icon: GraduationCap,
    },
    {
      index: 2,
      titleFr: 'Localisation & Conditions',
      titleEn: 'Location & Terms',
      subtitleFr: 'Pays, mode de travail, contrat, salaire',
      subtitleEn: 'Countries, work mode, contract, pay',
      icon: Globe,
    },
    {
      index: 3,
      titleFr: 'CV & Lancement',
      titleEn: 'CV & Launch',
      subtitleFr: 'CV associé, exclusions et validation',
      subtitleEn: 'Linked CV, exclusions & review',
      icon: FileText,
    },
  ];

  const toggleItem = (list: string[], value: string, setter: (next: string[]) => void) => {
    if (list.includes(value)) {
      setter(list.filter((item) => item !== value));
    } else {
      setter([...list, value]);
    }
  };

  const addCustomLanguage = () => {
    const clean = customLanguageInput.trim();
    if (!clean) return;
    if (!selectedLanguages.includes(clean)) {
      setSelectedLanguages([...selectedLanguages, clean]);
    }
    setCustomLanguageInput('');
  };

  const addExcludedCompany = () => {
    const clean = excludedDraft.trim();
    if (!clean) return;
    if (!excludedCompanies.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      setExcludedCompanies([...excludedCompanies, clean]);
    }
    setExcludedDraft('');
  };

  const validateStep = (targetStep: StepIndex): string | null => {
    if (targetStep === 0) {
      const cleanName = name.trim();
      const jobTitles = parseCsvList(jobTitlesInput);
      const professions = parseCsvList(professionsInput);
      if (cleanName.length < 2) {
        return isFr
          ? 'Veuillez saisir un nom de campagne (au moins 2 caractères).'
          : 'Please enter a campaign name (at least 2 characters).';
      }
      if (jobTitles.length === 0 && professions.length === 0) {
        return isFr
          ? 'Indiquez au moins un métier ou un intitulé de poste recherché.'
          : 'Please enter at least one target profession or job title.';
      }
    }
    if (targetStep === 2) {
      const parsedMin = salaryMin.trim() ? Math.max(0, Math.round(Number(salaryMin))) : 0;
      const parsedMax = salaryMax.trim() ? Math.max(0, Math.round(Number(salaryMax))) : 0;
      if (parsedMin > 0 && parsedMax > 0 && parsedMax < parsedMin) {
        return isFr
          ? 'La rémunération maximale doit être supérieure ou égale au minimum souhaité.'
          : 'Maximum salary must be greater than or equal to minimum salary.';
      }
    }
    return null;
  };

  const handleNextStep = () => {
    const err = validateStep(step);
    if (err) {
      setValidationError(err);
      return;
    }
    setValidationError(null);
    setStep((prev) => (prev < 3 ? ((prev + 1) as StepIndex) : prev));
  };

  const handlePrevStep = () => {
    setValidationError(null);
    setStep((prev) => (prev > 0 ? ((prev - 1) as StepIndex) : prev));
  };

  const handleJumpStep = (target: StepIndex) => {
    if (target > step) {
      for (let i = step; i < target; i++) {
        const err = validateStep(i as StepIndex);
        if (err) {
          setValidationError(err);
          return;
        }
      }
    }
    setValidationError(null);
    setStep(target);
  };

  const handleValidateAndSubmit = async (launchImmediately: boolean) => {
    setValidationError(null);
    const cleanName = name.trim();
    const jobTitles = parseCsvList(jobTitlesInput);
    const professions = parseCsvList(professionsInput);
    const skills = parseCsvList(skillsInput);
    const countries = parseCsvList(countriesInput);
    const cities = parseCsvList(citiesInput);
    const certifications = parseCsvList(certificationsInput);
    const targetCompanies = parseCsvList(targetCompaniesInput);

    if (cleanName.length < 2) {
      setStep(0);
      setValidationError(
        isFr
          ? 'Veuillez saisir un nom de campagne (au moins 2 caractères).'
          : 'Please enter a campaign name (at least 2 characters).'
      );
      return;
    }

    if (jobTitles.length === 0 && professions.length === 0) {
      setStep(0);
      setValidationError(
        isFr
          ? 'Indiquez au moins un métier ou un intitulé de poste recherché.'
          : 'Please enter at least one target profession or job title.'
      );
      return;
    }

    if (launchImmediately && !currentSituation) {
      setStep(0);
      setValidationError(
        isFr
          ? 'Sélectionnez votre situation professionnelle actuelle avant de lancer la campagne.'
          : 'Please select your current professional situation before launching.'
      );
      return;
    }

    if (launchImmediately && countries.length === 0 && workModes.length === 0) {
      setStep(2);
      setValidationError(
        isFr
          ? 'Indiquez au moins un pays recherché ou un mode de travail (Télétravail, Hybride, Sur place).'
          : 'Please specify at least one target country or work mode.'
      );
      return;
    }

    const parsedMin = salaryMin.trim() ? Math.max(0, Math.round(Number(salaryMin))) : 0;
    const parsedMax = salaryMax.trim() ? Math.max(0, Math.round(Number(salaryMax))) : 0;
    if (parsedMin > 0 && parsedMax > 0 && parsedMax < parsedMin) {
      setStep(2);
      setValidationError(
        isFr
          ? 'La rémunération maximale doit être supérieure ou égale au minimum souhaité.'
          : 'Maximum salary must be greater than or equal to minimum salary.'
      );
      return;
    }

    if (autoApplyEnabled && !canUseAutoCampaign) {
      setStep(3);
      setValidationError(
        isFr
          ? 'L’envoi automatisé nécessite un abonnement Premium.'
          : 'Automated sending requires a Premium plan.'
      );
      return;
    }

    if (autoApplyEnabled && !consentGranted) {
      setStep(3);
      setValidationError(
        isFr
          ? 'Cochez la case de consentement explicite pour activer l’envoi automatisé.'
          : 'Please confirm explicit consent before enabling automated sending.'
      );
      return;
    }

    const payload: CampaignPayloadInput = {
      name: cleanName,
      status: launchImmediately ? 'active' : isEditing ? editingCampaign!.status : 'draft',
      currentSituation,
      professions,
      jobTitles,
      experienceLevel,
      skills,
      educationLevel,
      certifications,
      countries,
      cities,
      mobility,
      radiusKm: Number.isFinite(radiusKm) ? Math.max(0, Math.min(500, radiusKm)) : 50,
      workModes,
      contractTypes,
      salaryMin: Number.isFinite(parsedMin) ? parsedMin : 0,
      salaryMax: Number.isFinite(parsedMax) ? parsedMax : 0,
      salaryCurrency,
      languages: selectedLanguages,
      availability,
      workAuthorization,
      visaSponsorshipRequired,
      sectors,
      targetCompanies,
      excludedCompanies,
      cvVersionId: selectedCv?.id || cvVersionId || '',
      cvVersionName: selectedCv?.versionName || editingCampaign?.cvVersionName || '',
      emailSignature: emailSignature.trim(),
      autoApplyEnabled: Boolean(autoApplyEnabled && canUseAutoCampaign),
      consentGranted: Boolean(autoApplyEnabled && consentGranted),
      minMatchScore: editingCampaign?.minMatchScore ?? 70,
    };

    await onSubmit(payload, launchImmediately);
  };

  const currentStepMeta = stepsMeta[step];
  const progressPercent = ((step + 1) / stepsMeta.length) * 100;

  return (
    <section
      aria-label={isFr ? 'Création de campagne multi-étapes' : 'Multi-step campaign creation'}
      className="max-w-4xl mx-auto space-y-6"
    >
      {/* Clean top back bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 hover:text-jf-navy transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{isFr ? 'Retour à Mes campagnes Job-Boost' : 'Back to My Job-Boost Campaigns'}</span>
        </button>
        <span className="text-xs font-semibold text-jf-blue tabular-nums">
          {isFr ? `Étape ${step + 1} sur ${stepsMeta.length}` : `Step ${step + 1} of ${stepsMeta.length}`}
        </span>
      </div>

      {/* Main Wizard Card */}
      <div className="bg-white border border-jf-border rounded-2xl shadow-[0_12px_32px_-16px_rgba(11,18,32,0.12)] overflow-hidden">
        {/* Progress Header */}
        <div className="px-6 sm:px-8 pt-6 pb-5 border-b border-jf-border bg-jf-ice/70 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-jf-blue">
                {isEditing
                  ? isFr
                    ? 'MODIFICATION DE CAMPAGNE'
                    : 'EDIT CAMPAIGN'
                  : isFr
                    ? 'NOUVELLE CAMPAGNE JOB-BOOST'
                    : 'NEW JOB-BOOST CAMPAIGN'}
              </p>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-jf-navy mt-0.5">
                {isFr ? currentStepMeta.titleFr : currentStepMeta.titleEn}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {isFr ? currentStepMeta.subtitleFr : currentStepMeta.subtitleEn}
              </p>
            </div>
            <button
              type="button"
              onClick={onCancel}
              disabled={submitting}
              className="self-start sm:self-center p-2 text-slate-400 hover:text-jf-navy rounded-xl hover:bg-white transition-colors cursor-pointer"
              aria-label={isFr ? 'Fermer' : 'Close'}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Progress Bar */}
          <div className="w-full h-1.5 rounded-full bg-jf-sky/70 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-[#4F46E5] transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          {/* 4 Step Tabs */}
          <nav aria-label="Étapes du formulaire" className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            {stepsMeta.map((item) => {
              const Icon = item.icon;
              const isCurrent = step === item.index;
              const isCompleted = step > item.index;
              return (
                <button
                  key={item.index}
                  type="button"
                  onClick={() => handleJumpStep(item.index)}
                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                    isCurrent
                      ? 'bg-white border-jf-blue shadow-xs'
                      : isCompleted
                        ? 'bg-jf-soft/70 border-jf-sky text-jf-navy hover:bg-white'
                        : 'bg-white/60 border-jf-border text-slate-500 hover:bg-white hover:text-jf-navy'
                  }`}
                >
                  <span
                    className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                      isCurrent
                        ? 'bg-jf-blue text-white'
                        : isCompleted
                          ? 'bg-jf-navy text-white'
                          : 'bg-jf-ice text-slate-500 border border-jf-border'
                    }`}
                  >
                    {isCompleted ? <Check className="w-3.5 h-3.5" /> : <Icon className="w-3.5 h-3.5" />}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      {isFr ? `Étape ${item.index + 1}` : `Step ${item.index + 1}`}
                    </div>
                    <div
                      className={`text-xs truncate ${
                        isCurrent || isCompleted ? 'font-bold text-jf-navy' : 'font-medium text-slate-600'
                      }`}
                    >
                      {isFr ? item.titleFr : item.titleEn}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Step Body */}
        <div className="p-6 sm:p-8 space-y-6">
          {validationError && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{validationError}</span>
            </div>
          )}

          {/* STEP 1: PROFILE & TARGET ROLE */}
          {step === 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-jf-navy">
                  {isFr ? 'Nom de la campagne *' : 'Campaign name *'}
                </span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={isFr ? 'Ex. Développeur Full-Stack — France / Remote' : 'e.g. Full-Stack Engineer — Europe / Remote'}
                  className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-jf-navy">
                  {isFr ? 'Situation professionnelle actuelle *' : 'Current professional situation *'}
                </span>
                <select
                  value={currentSituation}
                  onChange={(e) => setCurrentSituation(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                >
                  <option value="">{isFr ? 'Sélectionner votre situation…' : 'Select your situation…'}</option>
                  {SITUATION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {isFr ? opt.labelFr : opt.labelEn}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-jf-navy">
                  {isFr ? 'Profession et métier recherché' : 'Profession / Career field'}
                </span>
                <input
                  type="text"
                  value={professionsInput}
                  onChange={(e) => setProfessionsInput(e.target.value)}
                  placeholder={isFr ? 'Ex. Ingénierie logicielle, Finance, Marketing…' : 'e.g. Software Engineering, Finance, Marketing…'}
                  className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-jf-navy">
                  {isFr ? 'Expérience professionnelle' : 'Experience level'}
                </span>
                <select
                  value={experienceLevel}
                  onChange={(e) => setExperienceLevel(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                >
                  <option value="">{isFr ? 'Sélectionner votre niveau…' : 'Select experience level…'}</option>
                  {EXPERIENCE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {isFr ? opt.labelFr : opt.labelEn}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5 md:col-span-2">
                <span className="text-xs font-semibold text-jf-navy">
                  {isFr ? 'Intitulés précis des postes recherchés * (séparés par virgules)' : 'Exact target job titles * (comma-separated)'}
                </span>
                <input
                  type="text"
                  value={jobTitlesInput}
                  onChange={(e) => setJobTitlesInput(e.target.value)}
                  placeholder={
                    isFr
                      ? 'Ex. Développeur Full-Stack, Ingénieur Node.js, Frontend React…'
                      : 'e.g. Full-Stack Developer, Node.js Engineer, React Frontend…'
                  }
                  className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                />
              </label>
            </div>
          )}

          {/* STEP 2: SKILLS, EDUCATION, CERTIFICATIONS & LANGUAGES */}
          {step === 1 && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <label className="block space-y-1.5 md:col-span-2">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Compétences techniques et professionnelles (séparées par virgules)' : 'Technical & professional skills (comma-separated)'}
                  </span>
                  <textarea
                    rows={3}
                    value={skillsInput}
                    onChange={(e) => setSkillsInput(e.target.value)}
                    placeholder={isFr ? 'Ex. TypeScript, React, Node.js, SQL, Gestion de projet, Excel…' : 'e.g. TypeScript, React, Node.js, SQL, Project Management…'}
                    className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Formation et qualifications' : 'Education & qualifications'}
                  </span>
                  <select
                    value={educationLevel}
                    onChange={(e) => setEducationLevel(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                  >
                    <option value="">{isFr ? 'Sélectionner un niveau…' : 'Select education level…'}</option>
                    {EDUCATION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {isFr ? opt.labelFr : opt.labelEn}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Certifications éventuelles' : 'Certifications (optional)'}
                  </span>
                  <input
                    type="text"
                    value={certificationsInput}
                    onChange={(e) => setCertificationsInput(e.target.value)}
                    placeholder={isFr ? 'Ex. AWS Solutions Architect, PMP, TOEIC…' : 'e.g. AWS Solutions Architect, PMP, CISSP…'}
                    className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                  />
                </label>
              </div>

              {/* Languages */}
              <div className="space-y-2.5">
                <span className="text-xs font-semibold text-jf-navy block">
                  {isFr ? 'Langues maîtrisées' : 'Languages spoken'}
                </span>
                <div className="flex flex-wrap gap-2">
                  {LANGUAGE_CHOICES.map((language) => {
                    const active = selectedLanguages.includes(language);
                    return (
                      <button
                        key={language}
                        type="button"
                        onClick={() => toggleItem(selectedLanguages, language, setSelectedLanguages)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                          active
                            ? 'bg-jf-navy text-white border-jf-navy'
                            : 'bg-white text-slate-700 border-jf-border hover:border-jf-blue hover:bg-jf-soft/40'
                        }`}
                      >
                        {language}
                      </button>
                    );
                  })}
                  {selectedLanguages
                    .filter((l) => !LANGUAGE_CHOICES.includes(l))
                    .map((custom) => (
                      <button
                        key={custom}
                        type="button"
                        onClick={() => toggleItem(selectedLanguages, custom, setSelectedLanguages)}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium bg-jf-navy text-white border border-jf-navy cursor-pointer inline-flex items-center gap-1"
                      >
                        <span>{custom}</span>
                        <X className="w-3 h-3" />
                      </button>
                    ))}
                </div>
                <div className="flex gap-2 max-w-sm">
                  <input
                    type="text"
                    value={customLanguageInput}
                    onChange={(e) => setCustomLanguageInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addCustomLanguage();
                      }
                    }}
                    placeholder={isFr ? 'Ajouter une autre langue…' : 'Add another language…'}
                    className="flex-1 px-3 py-1.5 text-xs border border-jf-border rounded-lg bg-white focus:outline-none focus:border-jf-blue"
                  />
                  <button
                    type="button"
                    onClick={addCustomLanguage}
                    className="px-3 py-1.5 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:bg-jf-soft rounded-lg inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Ajouter' : 'Add'}</span>
                  </button>
                </div>
              </div>

              {/* Target Sectors */}
              <div className="space-y-2.5">
                <span className="text-xs font-semibold text-jf-navy block">
                  {isFr ? 'Secteurs d’activité (facultatif)' : 'Target sectors (optional)'}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {SECTOR_CHOICES.map((sector) => {
                    const active = sectors.includes(sector);
                    return (
                      <button
                        key={sector}
                        type="button"
                        onClick={() => toggleItem(sectors, sector, setSectors)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                          active
                            ? 'bg-jf-blue text-white border-jf-blue'
                            : 'bg-white text-slate-600 border-jf-border hover:border-jf-blue hover:bg-jf-soft/40'
                        }`}
                      >
                        {sector}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: LOCATION, WORK MODE, CONTRACT, SALARY & WORK AUTHORIZATION */}
          {step === 2 && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Pays recherchés (séparés par virgules)' : 'Target countries (comma-separated)'}
                  </span>
                  <input
                    type="text"
                    value={countriesInput}
                    onChange={(e) => setCountriesInput(e.target.value)}
                    placeholder={isFr ? 'Ex. France, Canada, Suisse, Belgique…' : 'e.g. France, Canada, Germany, UK…'}
                    className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Villes recherchées (séparées par virgules)' : 'Target cities (comma-separated)'}
                  </span>
                  <input
                    type="text"
                    value={citiesInput}
                    onChange={(e) => setCitiesInput(e.target.value)}
                    placeholder={isFr ? 'Ex. Paris, Lyon, Montréal, Genève…' : 'e.g. Paris, Montreal, Berlin, London…'}
                    className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Mobilité géographique' : 'Geographic mobility'}
                  </span>
                  <select
                    value={mobility}
                    onChange={(e) => setMobility(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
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
                    value={radiusKm}
                    onChange={(e) => setRadiusKm(Number(e.target.value || 0))}
                    className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                  />
                </label>
              </div>

              {/* Work Modes & Contracts */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="space-y-2">
                  <span className="text-xs font-semibold text-jf-navy block">
                    {isFr ? 'Mode de travail souhaité' : 'Preferred work mode'}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {WORK_MODE_OPTIONS.map((mode) => {
                      const active = workModes.includes(mode.value);
                      return (
                        <button
                          key={mode.value}
                          type="button"
                          onClick={() => toggleItem(workModes, mode.value, setWorkModes)}
                          className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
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
                </div>

                <div className="space-y-2">
                  <span className="text-xs font-semibold text-jf-navy block">
                    {isFr ? 'Types de contrats recherchés' : 'Contract types'}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {CONTRACT_OPTIONS.map((ct) => {
                      const active = contractTypes.includes(ct.value);
                      return (
                        <button
                          key={ct.value}
                          type="button"
                          onClick={() => toggleItem(contractTypes, ct.value, setContractTypes)}
                          className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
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
                </div>
              </div>

              {/* Salary & Availability */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Salaire minimum souhaité (annuel)' : 'Desired min salary (annual)'}
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={salaryMin}
                    onChange={(e) => setSalaryMin(e.target.value)}
                    placeholder="45000"
                    className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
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
                    value={salaryMax}
                    onChange={(e) => setSalaryMax(e.target.value)}
                    placeholder="65000"
                    className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Devise' : 'Currency'}
                  </span>
                  <select
                    value={salaryCurrency}
                    onChange={(e) => setSalaryCurrency(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                  >
                    {CURRENCY_OPTIONS.map((cur) => (
                      <option key={cur} value={cur}>
                        {cur}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Disponibilité' : 'Availability'}
                  </span>
                  <select
                    value={availability}
                    onChange={(e) => setAvailability(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                  >
                    <option value="">{isFr ? 'Sélectionner votre disponibilité…' : 'Select availability…'}</option>
                    {AVAILABILITY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {isFr ? opt.labelFr : opt.labelEn}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Autorisation de travail' : 'Work authorization'}
                  </span>
                  <select
                    value={workAuthorization}
                    onChange={(e) => setWorkAuthorization(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                  >
                    <option value="">{isFr ? 'Sélectionner votre statut…' : 'Select status…'}</option>
                    {WORK_AUTH_OPTIONS.map((opt) => (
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
                  checked={visaSponsorshipRequired}
                  onChange={(e) => setVisaSponsorshipRequired(e.target.checked)}
                  className="mt-0.5 accent-jf-blue"
                />
                <span className="text-xs text-jf-navy font-medium">
                  {isFr
                    ? 'J’ai besoin d’un parrainage de visa / permis de travail dans le pays ciblé.'
                    : 'I require visa / work permit sponsorship in my target country.'}
                </span>
              </label>
            </div>
          )}

          {/* STEP 4: CV, EXCLUSIONS, AUTOMATION & REVIEW */}
          {step === 3 && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'CV associé à cette campagne' : 'CV linked to this campaign'}
                  </span>
                  <select
                    value={cvVersionId}
                    onChange={(e) => setCvVersionId(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                  >
                    <option value="">{isFr ? 'Aucun CV sélectionné' : 'No CV selected'}</option>
                    {cvVersions.map((cv) => (
                      <option key={cv.id} value={cv.id}>
                        {cv.versionName || cv.fullName || cv.id}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-jf-navy">
                    {isFr ? 'Entreprises prioritaires à cibler (facultatif)' : 'Priority target companies (optional)'}
                  </span>
                  <input
                    type="text"
                    value={targetCompaniesInput}
                    onChange={(e) => setTargetCompaniesInput(e.target.value)}
                    placeholder={isFr ? 'Ex. Stripe, Doctolib, Capgemini…' : 'e.g. Stripe, Shopify, Siemens…'}
                    className="w-full px-3.5 py-2.5 text-sm border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                  />
                </label>
              </div>

              {/* Excluded Companies */}
              <div className="space-y-2">
                <span className="text-xs font-semibold text-jf-navy block">
                  {isFr ? 'Entreprises à exclure de cette campagne' : 'Companies to exclude from this campaign'}
                </span>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={excludedDraft}
                    onChange={(e) => setExcludedDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addExcludedCompany();
                      }
                    }}
                    placeholder={isFr ? 'Nom d’une entreprise à ignorer…' : 'Company name to skip…'}
                    className="flex-1 px-3.5 py-2 text-xs border border-jf-border rounded-xl bg-white focus:outline-none focus:border-jf-blue"
                  />
                  <button
                    type="button"
                    onClick={addExcludedCompany}
                    className="px-3.5 py-2 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:bg-jf-soft rounded-xl inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Exclure' : 'Exclude'}</span>
                  </button>
                </div>
                {(excludedCompanies.length > 0 || globalExclusions.length > 0) && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {excludedCompanies.map((company) => (
                      <span
                        key={company}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800"
                      >
                        <span>{company}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setExcludedCompanies((prev) => prev.filter((item) => item !== company))
                          }
                          className="hover:text-rose-950 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                    {globalExclusions.map((ex) => (
                      <span
                        key={ex.id}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-jf-ice border border-jf-border text-xs text-slate-600"
                      >
                        <span>{ex.companyName}</span>
                        <span className="text-[10px] text-slate-400">({isFr ? 'global' : 'global'})</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Email Signature */}
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-jf-navy">
                  {isFr ? 'Signature utilisée pour vos candidatures' : 'Application email signature'}
                </span>
                <textarea
                  rows={2}
                  value={emailSignature}
                  onChange={(e) => setEmailSignature(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-xs border border-jf-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue/30 focus:border-jf-blue"
                />
              </label>

              {/* Auto-apply option */}
              <div className="p-4 rounded-xl bg-jf-ice border border-jf-border space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 text-xs font-bold text-jf-navy">
                      <ShieldCheck className="w-4 h-4 text-jf-blue" />
                      <span>
                        {isFr ? 'Envoi automatisé des candidatures vérifiées' : 'Automated sending for verified matches'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">
                      {isFr
                        ? 'En mode standard, chaque offre trouvée est présentée pour validation manuelle. En mode Premium, les offres compatibles peuvent être envoyées automatiquement.'
                        : 'In standard mode, discovered offers await your manual approval. With Premium, compatible offers can be sent automatically.'}
                    </p>
                  </div>
                  {canUseAutoCampaign ? (
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-jf-navy shrink-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoApplyEnabled}
                        onChange={(e) => setAutoApplyEnabled(e.target.checked)}
                        className="accent-jf-blue"
                      />
                      <span>{isFr ? 'Activer' : 'Enable'}</span>
                    </label>
                  ) : (
                    <button
                      type="button"
                      onClick={onUpgradePlan}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-jf-border text-xs font-semibold text-jf-blue hover:bg-jf-soft shrink-0 cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>{isFr ? 'Passer en Premium' : 'Upgrade to Premium'}</span>
                    </button>
                  )}
                </div>

                {autoApplyEnabled && canUseAutoCampaign && (
                  <label className="flex items-start gap-2 pt-2 border-t border-jf-border cursor-pointer">
                    <input
                      type="checkbox"
                      checked={consentGranted}
                      onChange={(e) => setConsentGranted(e.target.checked)}
                      className="mt-0.5 accent-jf-blue"
                    />
                    <span className="text-xs text-slate-700">
                      {isFr
                        ? 'J’autorise explicitement JOBFOUNDS à soumettre mes candidatures vérifiées correspondant aux critères exacts de cette campagne.'
                        : 'I explicitly authorize JOBFOUNDS to submit verified applications matching this campaign’s exact criteria.'}
                    </span>
                  </label>
                )}
              </div>

              {/* Clean Review Summary */}
              <div className="p-4 rounded-xl bg-jf-soft/60 border border-jf-sky space-y-2.5">
                <div className="text-xs font-bold uppercase tracking-wider text-jf-blue">
                  {isFr ? 'Récapitulatif de votre campagne' : 'Campaign summary'}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-xs text-slate-700">
                  <div>
                    <span className="text-slate-500">{isFr ? 'Nom : ' : 'Name: '}</span>
                    <strong className="text-jf-navy">{name || '—'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">{isFr ? 'Situation : ' : 'Situation: '}</span>
                    <strong className="text-jf-navy">{currentSituation || '—'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">{isFr ? 'Postes : ' : 'Roles: '}</span>
                    <strong className="text-jf-navy">{jobTitlesInput || professionsInput || '—'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">{isFr ? 'Localisation : ' : 'Location: '}</span>
                    <strong className="text-jf-navy">
                      {[countriesInput, citiesInput].filter(Boolean).join(' · ') ||
                        (workModes.length > 0 ? workModes.join(', ') : '—')}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">{isFr ? 'Contrats : ' : 'Contracts: '}</span>
                    <strong className="text-jf-navy">
                      {contractTypes.length > 0 ? contractTypes.join(', ') : '—'}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">{isFr ? 'CV lié : ' : 'Linked CV: '}</span>
                    <strong className="text-jf-navy">
                      {selectedCv?.versionName || (isFr ? 'Aucun' : 'None')}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Footer Navigation Controls */}
          <div className="pt-5 border-t border-jf-border flex flex-wrap items-center justify-between gap-3">
            <div>
              {step === 0 ? (
                <button
                  type="button"
                  onClick={onCancel}
                  disabled={submitting}
                  className="px-4 py-2.5 text-xs font-semibold text-slate-600 hover:text-jf-navy bg-white border border-jf-border rounded-xl cursor-pointer"
                >
                  {isFr ? 'Annuler' : 'Cancel'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handlePrevStep}
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-jf-navy bg-white border border-jf-border hover:bg-jf-ice rounded-xl cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{isFr ? 'Précédent' : 'Previous'}</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {step < 3 ? (
                <button
                  type="button"
                  onClick={handleNextStep}
                  disabled={submitting}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white gop-grad-btn rounded-xl cursor-pointer"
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
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:bg-jf-soft rounded-xl cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    <span>{isFr ? 'Enregistrer en brouillon' : 'Save as draft'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleValidateAndSubmit(true)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white gop-grad-btn rounded-xl cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Rocket className="w-4 h-4" />}
                    <span>
                      {isEditing
                        ? isFr
                          ? 'Mettre à jour et relancer'
                          : 'Update & run search'
                        : isFr
                          ? 'Lancer la campagne'
                          : 'Launch campaign'}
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
