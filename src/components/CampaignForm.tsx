import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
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
      setValidationError(
        isFr
          ? 'Veuillez saisir un nom de campagne (au moins 2 caractères).'
          : 'Please enter a campaign name (at least 2 characters).'
      );
      return;
    }

    if (jobTitles.length === 0 && professions.length === 0) {
      setValidationError(
        isFr
          ? 'Indiquez au moins un métier ou un intitulé de poste recherché.'
          : 'Please enter at least one target profession or job title.'
      );
      return;
    }

    if (launchImmediately && !currentSituation) {
      setValidationError(
        isFr
          ? 'Sélectionnez votre situation professionnelle actuelle avant de lancer la campagne.'
          : 'Please select your current professional situation before launching.'
      );
      return;
    }

    if (launchImmediately && countries.length === 0 && workModes.length === 0) {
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
      setValidationError(
        isFr
          ? 'La rémunération maximale doit être supérieure ou égale au minimum souhaité.'
          : 'Maximum salary must be greater than or equal to minimum salary.'
      );
      return;
    }

    if (autoApplyEnabled && !canUseAutoCampaign) {
      setValidationError(
        isFr
          ? 'L’envoi automatisé nécessite un abonnement Premium.'
          : 'Automated sending requires a Premium plan.'
      );
      return;
    }

    if (autoApplyEnabled && !consentGranted) {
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

  return (
    <section
      aria-label={isFr ? 'Formulaire de campagne' : 'Campaign form'}
      className="bg-white border border-jf-border rounded-xl overflow-hidden"
    >
      {/* Header */}
      <div className="px-6 py-4 border-b border-jf-border bg-jf-ice flex items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-jf-navy">
            {isEditing
              ? isFr
                ? `Modifier la campagne — ${editingCampaign?.name}`
                : `Edit campaign — ${editingCampaign?.name}`
              : isFr
                ? 'Créer une campagne de recherche'
                : 'Create a job search campaign'}
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            {isFr
              ? 'Renseignez précisément votre profil et vos critères. Vos réponses sont enregistrées sur votre compte et modifiables à tout moment.'
              : 'Complete your profile and target criteria. Your answers are saved to your account and can be edited anytime.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="p-2 text-slate-500 hover:text-jf-navy rounded-lg hover:bg-white transition-colors cursor-pointer"
          aria-label={isFr ? 'Fermer le formulaire' : 'Close form'}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-6 space-y-8">
        {validationError && (
          <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{validationError}</span>
          </div>
        )}

        {/* SECTION 1 — Profil & postes recherchés */}
        <div className="space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-jf-border">
            <Briefcase className="w-4 h-4 text-jf-blue" />
            <h3 className="text-sm font-bold text-jf-navy">
              {isFr ? '1. Profil professionnel et postes recherchés' : '1. Professional profile & target roles'}
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Nom de la campagne *' : 'Campaign name *'}
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isFr ? 'Ex. Développeur Full Stack — Paris / Remote' : 'e.g. Full Stack Engineer — Europe / Remote'}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Situation professionnelle actuelle *' : 'Current professional situation *'}
              </label>
              <select
                value={currentSituation}
                onChange={(e) => setCurrentSituation(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
              >
                <option value="">
                  {isFr ? 'Sélectionner votre situation...' : 'Select your situation...'}
                </option>
                {SITUATION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {isFr ? opt.labelFr : opt.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Profession et métier recherché *' : 'Target profession / field *'}
              </label>
              <input
                type="text"
                value={professionsInput}
                onChange={(e) => setProfessionsInput(e.target.value)}
                placeholder={isFr ? 'Ex. Ingénierie logicielle, Finance, Marketing' : 'e.g. Software Engineering, Finance, Marketing'}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                {isFr ? 'Séparez plusieurs métiers par une virgule.' : 'Separate multiple professions with commas.'}
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Intitulés précis des postes recherchés *' : 'Exact target job titles *'}
              </label>
              <input
                type="text"
                value={jobTitlesInput}
                onChange={(e) => setJobTitlesInput(e.target.value)}
                placeholder={isFr ? 'Ex. Développeur React, Ingénieur Frontend, Full Stack Engineer' : 'e.g. React Developer, Frontend Engineer, Full Stack Engineer'}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                {isFr ? 'Indiquez les titres exacts qui correspondent à vos qualifications.' : 'Enter exact job titles matching your qualifications.'}
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Expérience professionnelle' : 'Professional experience'}
              </label>
              <select
                value={experienceLevel}
                onChange={(e) => setExperienceLevel(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
              >
                <option value="">
                  {isFr ? 'Sélectionner votre niveau d’expérience...' : 'Select experience level...'}
                </option>
                {EXPERIENCE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {isFr ? opt.labelFr : opt.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'CV associé à cette campagne' : 'CV linked to this campaign'}
              </label>
              <select
                value={cvVersionId}
                onChange={(e) => setCvVersionId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
              >
                <option value="">
                  {cvVersions.length > 0
                    ? isFr
                      ? 'Sélectionner un CV enregistré...'
                      : 'Select a saved CV...'
                    : isFr
                      ? 'Aucun CV enregistré (créez-en un dans Mes CV)'
                      : 'No saved CV yet (create one in My CVs)'}
                </option>
                {cvVersions.map((cv) => (
                  <option key={cv.id} value={cv.id}>
                    {cv.versionName || cv.fullName || cv.id}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* SECTION 2 — Compétences, formation, certifications & langues */}
        <div className="space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-jf-border">
            <GraduationCap className="w-4 h-4 text-jf-blue" />
            <h3 className="text-sm font-bold text-jf-navy">
              {isFr ? '2. Compétences, formation et langues' : '2. Skills, qualifications & languages'}
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Compétences techniques et professionnelles' : 'Technical & professional skills'}
              </label>
              <input
                type="text"
                value={skillsInput}
                onChange={(e) => setSkillsInput(e.target.value)}
                placeholder={isFr ? 'Ex. TypeScript, Node.js, SQL, Gestion de projet, Excel avancé' : 'e.g. TypeScript, Node.js, SQL, Project Management'}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Formation et qualifications' : 'Education & qualifications'}
              </label>
              <select
                value={educationLevel}
                onChange={(e) => setEducationLevel(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
              >
                <option value="">
                  {isFr ? 'Sélectionner votre niveau de formation...' : 'Select education level...'}
                </option>
                {EDUCATION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {isFr ? opt.labelFr : opt.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Certifications éventuelles' : 'Certifications (optional)'}
              </label>
              <input
                type="text"
                value={certificationsInput}
                onChange={(e) => setCertificationsInput(e.target.value)}
                placeholder={isFr ? 'Ex. AWS Solutions Architect, PMP, TOEIC 900, CACES' : 'e.g. AWS Solutions Architect, PMP, CPA'}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
              />
            </div>

            <div className="md:col-span-2 space-y-2">
              <label className="block text-xs font-semibold text-jf-navy">
                {isFr ? 'Langues maîtrisées' : 'Languages spoken'}
              </label>
              <div className="flex flex-wrap gap-2">
                {LANGUAGE_CHOICES.map((langItem) => {
                  const active = selectedLanguages.includes(langItem);
                  return (
                    <button
                      key={langItem}
                      type="button"
                      onClick={() => toggleItem(selectedLanguages, langItem, setSelectedLanguages)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                        active
                          ? 'bg-jf-navy text-white border-jf-navy'
                          : 'bg-white text-slate-700 border-jf-border hover:border-jf-blue'
                      }`}
                    >
                      {active && <Check className="w-3 h-3" />}
                      <span>{langItem}</span>
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-2 max-w-md pt-1">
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
                  placeholder={isFr ? 'Ajouter une autre langue...' : 'Add another language...'}
                  className="flex-1 px-3 py-1.5 text-xs border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue"
                />
                <button
                  type="button"
                  onClick={addCustomLanguage}
                  className="px-3 py-1.5 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:border-jf-blue rounded-lg cursor-pointer"
                >
                  {isFr ? 'Ajouter' : 'Add'}
                </button>
              </div>
              {selectedLanguages.filter((l) => !LANGUAGE_CHOICES.includes(l)).length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {selectedLanguages
                    .filter((l) => !LANGUAGE_CHOICES.includes(l))
                    .map((customLang) => (
                      <span
                        key={customLang}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-jf-navy text-white rounded-md"
                      >
                        {customLang}
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedLanguages(selectedLanguages.filter((x) => x !== customLang))
                          }
                          className="hover:text-rose-200 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* SECTION 3 — Localisation, mobilité, mode de travail, contrats & rémunération */}
        <div className="space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-jf-border">
            <Globe className="w-4 h-4 text-jf-blue" />
            <h3 className="text-sm font-bold text-jf-navy">
              {isFr ? '3. Localisation, conditions et rémunération' : '3. Location, work preferences & compensation'}
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Pays recherchés' : 'Target countries'}
              </label>
              <input
                type="text"
                value={countriesInput}
                onChange={(e) => setCountriesInput(e.target.value)}
                placeholder={isFr ? 'Ex. France, Canada, Belgique, Suisse, International' : 'e.g. France, Canada, United Kingdom, Remote'}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Villes recherchées' : 'Target cities'}
              </label>
              <input
                type="text"
                value={citiesInput}
                onChange={(e) => setCitiesInput(e.target.value)}
                placeholder={isFr ? 'Ex. Paris, Lyon, Montréal, Bruxelles' : 'e.g. Paris, Montreal, London'}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Mobilité géographique' : 'Geographic mobility'}
              </label>
              <select
                value={mobility}
                onChange={(e) => setMobility(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
              >
                <option value="">
                  {isFr ? 'Sélectionner votre mobilité...' : 'Select mobility...'}
                </option>
                {MOBILITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {isFr ? opt.labelFr : opt.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Rayon géographique autour des villes (km)' : 'Search radius around cities (km)'}
              </label>
              <input
                type="number"
                min={0}
                max={500}
                value={radiusKm}
                onChange={(e) => setRadiusKm(Number(e.target.value || 0))}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white tabular-nums"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-jf-navy">
                {isFr ? 'Mode de travail souhaité' : 'Preferred work mode'}
              </label>
              <div className="flex flex-wrap gap-2">
                {WORK_MODE_OPTIONS.map((opt) => {
                  const active = workModes.includes(opt.value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => toggleItem(workModes, opt.value, setWorkModes)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                        active
                          ? 'bg-jf-navy text-white border-jf-navy'
                          : 'bg-white text-slate-700 border-jf-border hover:border-jf-blue'
                      }`}
                    >
                      {active && <Check className="w-3 h-3" />}
                      <span>{isFr ? opt.labelFr : opt.labelEn}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-jf-navy">
                {isFr ? 'Types de contrats recherchés' : 'Contract types'}
              </label>
              <div className="flex flex-wrap gap-2">
                {CONTRACT_OPTIONS.map((opt) => {
                  const active = contractTypes.includes(opt.value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => toggleItem(contractTypes, opt.value, setContractTypes)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                        active
                          ? 'bg-jf-navy text-white border-jf-navy'
                          : 'bg-white text-slate-700 border-jf-border hover:border-jf-blue'
                      }`}
                    >
                      {active && <Check className="w-3 h-3" />}
                      <span>{isFr ? opt.labelFr : opt.labelEn}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-jf-navy mb-1">
                  {isFr ? 'Rémunération annuelle min.' : 'Minimum annual salary'}
                </label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={salaryMin}
                  onChange={(e) => setSalaryMin(e.target.value)}
                  placeholder="45000"
                  className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-jf-navy mb-1">
                  {isFr ? 'Rémunération annuelle max.' : 'Maximum annual salary'}
                </label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={salaryMax}
                  onChange={(e) => setSalaryMax(e.target.value)}
                  placeholder="65000"
                  className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-jf-navy mb-1">
                  {isFr ? 'Devise' : 'Currency'}
                </label>
                <select
                  value={salaryCurrency}
                  onChange={(e) => setSalaryCurrency(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
                >
                  {CURRENCY_OPTIONS.map((cur) => (
                    <option key={cur} value={cur}>
                      {cur}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 4 — Disponibilité, autorisation de travail, exclusions & envoi */}
        <div className="space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-jf-border">
            <ShieldCheck className="w-4 h-4 text-jf-blue" />
            <h3 className="text-sm font-bold text-jf-navy">
              {isFr ? '4. Disponibilité, autorisation de travail et préférences' : '4. Availability, work authorization & preferences'}
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Disponibilité' : 'Availability'}
              </label>
              <select
                value={availability}
                onChange={(e) => setAvailability(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
              >
                <option value="">
                  {isFr ? 'Sélectionner votre disponibilité...' : 'Select availability...'}
                </option>
                {AVAILABILITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {isFr ? opt.labelFr : opt.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Autorisation de travail' : 'Work authorization'}
              </label>
              <select
                value={workAuthorization}
                onChange={(e) => {
                  setWorkAuthorization(e.target.value);
                  if (e.target.value === 'Parrainage de visa requis') {
                    setVisaSponsorshipRequired(true);
                  }
                }}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
              >
                <option value="">
                  {isFr ? 'Sélectionner votre statut...' : 'Select work authorization...'}
                </option>
                {WORK_AUTH_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {isFr ? opt.labelFr : opt.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="inline-flex items-center gap-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={visaSponsorshipRequired}
                  onChange={(e) => setVisaSponsorshipRequired(e.target.checked)}
                  className="rounded border-jf-border text-jf-blue focus:ring-jf-blue"
                />
                <span>
                  {isFr
                    ? 'J’ai besoin d’un parrainage de visa ou d’un accompagnement permis de travail'
                    : 'I require visa sponsorship or work permit support'}
                </span>
              </label>
            </div>

            <div className="md:col-span-2 space-y-2">
              <label className="block text-xs font-semibold text-jf-navy">
                {isFr ? 'Secteurs prioritaires (optionnel)' : 'Priority sectors (optional)'}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {SECTOR_CHOICES.map((sec) => {
                  const active = sectors.includes(sec);
                  return (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => toggleItem(sectors, sec, setSectors)}
                      className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                        active
                          ? 'bg-jf-navy text-white border-jf-navy'
                          : 'bg-white text-slate-600 border-jf-border hover:border-jf-blue'
                      }`}
                    >
                      {sec}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Entreprises cibles prioritaires (optionnel)' : 'Priority target companies (optional)'}
              </label>
              <input
                type="text"
                value={targetCompaniesInput}
                onChange={(e) => setTargetCompaniesInput(e.target.value)}
                placeholder={isFr ? 'Ex. Stripe, Doctolib, Qonto' : 'e.g. Stripe, Doctolib, Qonto'}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Entreprises à exclure (employeur actuel, etc.)' : 'Excluded companies (current employer, etc.)'}
              </label>
              <div className="flex items-center gap-2">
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
                  placeholder={isFr ? 'Nom de l’entreprise à ignorer...' : 'Company name to exclude...'}
                  className="flex-1 px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
                />
                <button
                  type="button"
                  onClick={addExcludedCompany}
                  className="px-3 py-2 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:border-jf-blue rounded-lg inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isFr ? 'Exclure' : 'Exclude'}</span>
                </button>
              </div>
              {(excludedCompanies.length > 0 || globalExclusions.length > 0) && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {excludedCompanies.map((comp) => (
                    <span
                      key={comp}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-xs bg-rose-50 text-rose-700 border border-rose-200 rounded"
                    >
                      <Ban className="w-3 h-3" />
                      {comp}
                      <button
                        type="button"
                        onClick={() =>
                          setExcludedCompanies(excludedCompanies.filter((x) => x !== comp))
                        }
                        className="hover:text-rose-900 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  {globalExclusions
                    .filter(
                      (g) =>
                        !excludedCompanies.some(
                          (e) => e.toLowerCase() === g.companyName.toLowerCase()
                        )
                    )
                    .slice(0, 6)
                    .map((g) => (
                      <span
                        key={g.id}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-xs bg-slate-100 text-slate-600 border border-slate-200 rounded"
                      >
                        <Ban className="w-3 h-3" />
                        {g.companyName}
                      </span>
                    ))}
                </div>
              )}
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-jf-navy mb-1">
                {isFr ? 'Signature e-mail pour les candidatures' : 'Email signature for applications'}
              </label>
              <textarea
                rows={3}
                value={emailSignature}
                onChange={(e) => setEmailSignature(e.target.value)}
                placeholder={isFr ? 'Cordialement,\nPrénom Nom\nTéléphone' : 'Best regards,\nFull Name\nPhone'}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white"
              />
            </div>

            {/* Automation Option (Premium gated) */}
            <div className="md:col-span-2 p-4 rounded-xl border border-jf-border bg-jf-ice space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <FileText className="w-4 h-4 text-jf-blue shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-bold text-jf-navy">
                      {isFr ? 'Mode d’envoi des candidatures' : 'Application dispatch mode'}
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {canUseAutoCampaign
                        ? isFr
                          ? 'Par défaut, JOBFOUNDS recherche et prépare chaque candidature pour votre validation. Vous pouvez activer l’envoi automatique sur les offres vérifiées compatibles.'
                          : 'By default, JOBFOUNDS discovers and prepares each application for your review. You can enable automated dispatch for verified matching offers.'
                        : isFr
                          ? 'Votre compte inclut la recherche continue et la préparation des candidatures. L’envoi automatisé en arrière-plan est inclus dans le Plan Premium.'
                          : 'Your account includes continuous search and application preparation. Background automated dispatch is included in the Premium Plan.'}
                    </p>
                  </div>
                </div>
                {!canUseAutoCampaign && (
                  <button
                    type="button"
                    onClick={onUpgradePlan}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-lg inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Plan Premium' : 'Premium Plan'}</span>
                  </button>
                )}
              </div>

              {canUseAutoCampaign && (
                <div className="space-y-2 pt-1">
                  <label className="flex items-center gap-2.5 text-xs font-semibold text-jf-navy cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoApplyEnabled}
                      onChange={(e) => {
                        setAutoApplyEnabled(e.target.checked);
                        if (!e.target.checked) setConsentGranted(false);
                      }}
                      className="rounded border-jf-border text-jf-blue focus:ring-jf-blue"
                    />
                    <span>
                      {isFr
                        ? 'Activer l’envoi automatisé des candidatures vérifiées en arrière-plan'
                        : 'Enable automated dispatch of verified applications in the background'}
                    </span>
                  </label>

                  {autoApplyEnabled && (
                    <label className="flex items-start gap-2.5 text-xs text-slate-700 pl-6 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={consentGranted}
                        onChange={(e) => setConsentGranted(e.target.checked)}
                        className="mt-0.5 rounded border-jf-border text-jf-blue focus:ring-jf-blue"
                      />
                      <span>
                        {isFr
                          ? 'Je donne mon consentement explicite pour que JOBFOUNDS transmette mon CV et ma lettre personnalisée aux offres réelles correspondant à mes critères (en excluant les entreprises listées).'
                          : 'I explicitly authorize JOBFOUNDS to submit my CV and tailored cover letter to verified matching offers (excluding my blocked companies).'}
                      </span>
                    </label>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Footer Actions */}
      <div className="px-6 py-4 border-t border-jf-border bg-jf-ice flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-jf-border hover:border-slate-400 rounded-lg cursor-pointer disabled:opacity-50"
        >
          {isFr ? 'Annuler' : 'Cancel'}
        </button>

        <div className="flex flex-wrap items-center gap-2.5">
          {!isEditing && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleValidateAndSubmit(false)}
              className="px-4 py-2 text-xs font-semibold text-jf-navy bg-white border border-jf-border hover:border-jf-blue rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>{isFr ? 'Enregistrer en brouillon' : 'Save as draft'}</span>
            </button>
          )}

          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleValidateAndSubmit(!isEditing)}
            className="px-5 py-2 text-xs font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : isEditing ? (
              <Save className="w-3.5 h-3.5" />
            ) : (
              <Rocket className="w-3.5 h-3.5" />
            )}
            <span>
              {isEditing
                ? isFr
                  ? 'Enregistrer les modifications'
                  : 'Save changes'
                : isFr
                  ? 'Créer et lancer la campagne'
                  : 'Create & launch campaign'}
            </span>
          </button>
        </div>
      </div>
    </section>
  );
}
