import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import { CandidateProfile, ContractType, CvDocument, Lang, WorkMode } from '../types';
import { L } from '../i18n';
import { evaluateFrontendProfileCompleteness } from '../utils/profileCompleteness';
import { analyzeCandidateProfileApi } from '../utils/api';

interface ProfileOnboardingWizardProps {
  lang: Lang;
  profile: CandidateProfile;
  primaryCv?: CvDocument | null;
  detectedFromCvKeys?: string[];
  onUpdateProfile: (profile: CandidateProfile) => void;
  onClose: () => void;
  onCompleted?: () => void;
}

const WORK_MODES: Array<{ value: WorkMode; labelFr: string; labelEn: string }> = [
  { value: 'On-site', labelFr: 'Présentiel', labelEn: 'On-site' },
  { value: 'Hybrid', labelFr: 'Hybride', labelEn: 'Hybrid' },
  { value: 'Remote', labelFr: 'Télétravail', labelEn: 'Remote' },
];

const CONTRACT_TYPES: Array<{ value: ContractType; labelFr: string; labelEn: string }> = [
  { value: 'Full-time', labelFr: 'CDI / Temps plein', labelEn: 'Full-time' },
  { value: 'Part-time', labelFr: 'Temps partiel', labelEn: 'Part-time' },
  { value: 'Contract', labelFr: 'CDD / Contrat', labelEn: 'Contract' },
  { value: 'Freelance', labelFr: 'Freelance / Indépendant', labelEn: 'Freelance' },
  { value: 'Internship', labelFr: 'Stage / Alternance', labelEn: 'Internship' },
];

const LANGUAGE_LEVELS = [
  'Natif / Bilingue',
  'Courant (C1-C2)',
  'Intermédiaire avancé (B2)',
  'Intermédiaire (B1)',
  'Notions (A1-A2)',
];

function parseCsvList(raw: string): string[] {
  return raw
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function ProfileOnboardingWizard({
  lang,
  profile,
  primaryCv,
  detectedFromCvKeys = [],
  onUpdateProfile,
  onClose,
  onCompleted,
}: ProfileOnboardingWizardProps) {
  const [step, setStep] = useState(0);
  const [showAlreadyKnown, setShowAlreadyKnown] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [newLangName, setNewLangName] = useState('');
  const [newLangLevel, setNewLangLevel] = useState(LANGUAGE_LEVELS[1]);

  const detectedSet = useMemo(() => new Set(detectedFromCvKeys), [detectedFromCvKeys]);
  const completeness = useMemo(() => evaluateFrontendProfileCompleteness(profile), [profile]);

  const isKnownFromCv = (key: string) => detectedSet.has(key) && !showAlreadyKnown;

  const patchProfile = (patch: Partial<CandidateProfile>) => {
    const next: CandidateProfile = { ...profile, ...patch };
    if (patch.preferredContracts) {
      next.contractTypes = patch.preferredContracts;
    }
    const nextEval = evaluateFrontendProfileCompleteness(next);
    if (nextEval.isMandatoryComplete && !next.onboardingCompletedAt) {
      next.onboardingCompletedAt = new Date().toISOString();
    }
    onUpdateProfile(next);
  };

  const toggleWorkMode = (mode: WorkMode) => {
    const exists = profile.preferredWorkModes.includes(mode);
    patchProfile({
      preferredWorkModes: exists
        ? profile.preferredWorkModes.filter((m) => m !== mode)
        : [...profile.preferredWorkModes, mode],
    });
  };

  const toggleContract = (ct: ContractType) => {
    const exists = profile.preferredContracts.includes(ct);
    patchProfile({
      preferredContracts: exists
        ? profile.preferredContracts.filter((c) => c !== ct)
        : [...profile.preferredContracts, ct],
    });
  };

  const addLanguageProficiency = () => {
    const clean = newLangName.trim();
    if (!clean) return;
    const existingList = profile.languageProficiencies || [];
    const nextProfs = [
      ...existingList.filter((l) => l.language.toLowerCase() !== clean.toLowerCase()),
      { language: clean, level: newLangLevel },
    ];
    patchProfile({
      languageProficiencies: nextProfs,
      languages: nextProfs.map((l) => `${l.language} (${l.level})`),
    });
    setNewLangName('');
  };

  const removeLanguageProficiency = (language: string) => {
    const nextProfs = (profile.languageProficiencies || []).filter((l) => l.language !== language);
    patchProfile({
      languageProficiencies: nextProfs,
      languages: nextProfs.map((l) => `${l.language} (${l.level})`),
    });
  };

  const handleFinishAndAnalyze = async () => {
    setAnalyzing(true);
    setAnalysisError(null);
    const finalized: CandidateProfile = {
      ...profile,
      onboardingCompletedAt: new Date().toISOString(),
    };
    onUpdateProfile(finalized);
    try {
      const res = await analyzeCandidateProfileApi({
        profile: finalized,
        cv: primaryCv || null,
        lang,
      });
      onUpdateProfile({
        ...finalized,
        profileAnalysis: res.analysis,
      });
      if (onCompleted) onCompleted();
      onClose();
    } catch (err) {
      setAnalysisError(
        err instanceof Error
          ? err.message
          : L(lang, 'Profil enregistré. L’analyse complète se lancera dès que vous serez connecté.', 'Profile saved.')
      );
      if (onCompleted) onCompleted();
    } finally {
      setAnalyzing(false);
    }
  };

  const steps = [
    {
      id: 'professional',
      title: L(lang, '1. Informations professionnelles', '1. Professional Information'),
    },
    {
      id: 'education',
      title: L(lang, '2. Formation & Langues', '2. Education & Languages'),
    },
    {
      id: 'preferences',
      title: L(lang, '3. Préférences professionnelles', '3. Job Preferences'),
    },
    {
      id: 'motivations',
      title: L(lang, '4. Motivations et intérêts (facultatif)', '4. Motivations & Interests (Optional)'),
    },
  ];

  const FieldBadge = ({ required }: { required: boolean }) => (
    <span
      className={`text-[10px] font-semibold px-2 py-0.5 rounded-sm ${
        required
          ? 'bg-jf-navy text-white'
          : 'bg-slate-100 text-slate-600 border border-slate-200'
      }`}
    >
      {required ? L(lang, 'Obligatoire', 'Mandatory') : L(lang, 'Facultatif', 'Optional')}
    </span>
  );

  return (
    <div className="fixed inset-0 z-50 bg-jf-navy/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-jf-border rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-jf-navy text-white flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-bold">
              {L(
                lang,
                'Compléter votre profil professionnel',
                'Complete Your Professional Profile'
              )}
            </h2>
            <p className="text-xs text-slate-300">
              {detectedFromCvKeys.length > 0
                ? L(
                    lang,
                    `${detectedFromCvKeys.length} information(s) ont déjà été extraites de votre CV. Répondez uniquement aux questions manquantes.`,
                    `${detectedFromCvKeys.length} detail(s) were extracted from your CV. Answer only the missing questions.`
                  )
                : L(
                    lang,
                    'Vos réponses sont enregistrées automatiquement et restent modifiables à tout moment.',
                    'Your answers are auto-saved and editable anytime.'
                  )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-1.5 text-slate-300 hover:text-white rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Live Progress Bar & Completion Status */}
        <div className="px-6 py-3 bg-jf-ice/70 border-b border-jf-border space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-jf-navy">
              {L(lang, 'Progression du profil', 'Profile completion')} :{' '}
              {completeness.completionPercent}% ({completeness.mandatoryFilled}/
              {completeness.mandatoryTotal} {L(lang, 'obligatoires', 'mandatory')})
            </span>
            {detectedFromCvKeys.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAlreadyKnown((v) => !v)}
                className="text-jf-blue hover:underline font-medium cursor-pointer"
              >
                {showAlreadyKnown
                  ? L(lang, 'Masquer les champs déjà extraits du CV', 'Hide CV-extracted fields')
                  : L(lang, 'Voir aussi les champs extraits du CV', 'Also view CV-extracted fields')}
              </button>
            )}
          </div>
          <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                completeness.isMandatoryComplete ? 'bg-emerald-600' : 'bg-jf-blue'
              }`}
              style={{ width: `${completeness.completionPercent}%` }}
            />
          </div>
          {completeness.isMandatoryComplete && (
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                {lang === 'fr'
                  ? 'Votre profil professionnel est complet.'
                  : completeness.completionMessageEn}
              </span>
            </div>
          )}
        </div>

        {/* Step Tabs */}
        <div className="px-6 pt-3 flex items-center gap-1.5 overflow-x-auto border-b border-slate-100 pb-2">
          {steps.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStep(idx)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                step === idx
                  ? 'bg-jf-navy text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80'
              }`}
            >
              {s.title}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {step === 0 && (
            <div className="space-y-4">
              {!isKnownFromCv('currentTitle') && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-jf-navy">
                      {L(lang, 'Poste actuel ou dernier poste occupé', 'Current or last job title')}
                    </label>
                    <FieldBadge required />
                  </div>
                  <input
                    type="text"
                    value={profile.currentTitle || ''}
                    onChange={(e) => patchProfile({ currentTitle: e.target.value })}
                    placeholder={L(lang, 'Ex. Développeur Full-Stack, Comptable, Chef de projet…', 'e.g. Full-Stack Engineer, Accountant, Project Manager…')}
                    className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                  />
                </div>
              )}

              {!isKnownFromCv('targetRole') && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-jf-navy">
                      {L(lang, 'Métier recherché', 'Target role')}
                    </label>
                    <FieldBadge required />
                  </div>
                  <input
                    type="text"
                    value={profile.targetRole || ''}
                    onChange={(e) => patchProfile({ targetRole: e.target.value })}
                    placeholder={L(lang, 'Ex. Ingénieur Cloud, Responsable Marketing, Infirmier…', 'e.g. Cloud Engineer, Marketing Manager, Nurse…')}
                    className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-jf-navy">
                    {L(lang, 'Secteurs d’activité souhaités (séparés par virgule)', 'Target sectors (comma separated)')}
                  </label>
                  <FieldBadge required />
                </div>
                <input
                  type="text"
                  value={(profile.targetSectors || []).join(', ')}
                  onChange={(e) => patchProfile({ targetSectors: parseCsvList(e.target.value) })}
                  placeholder={L(lang, 'Ex. Technologie, Finance, Santé, Énergie, Industrie…', 'e.g. Technology, Finance, Healthcare, Energy…')}
                  className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                />
              </div>

              {!isKnownFromCv('yearsExperience') && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-jf-navy">
                      {L(lang, 'Nombre d’années d’expérience', 'Years of experience')}
                    </label>
                    <FieldBadge required />
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={profile.yearsExperience ?? 0}
                    onChange={(e) =>
                      patchProfile({ yearsExperience: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-36 px-3 py-2 text-xs border border-jf-border rounded-lg"
                  />
                </div>
              )}

              {!isKnownFromCv('skills') && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-jf-navy">
                      {L(lang, 'Compétences techniques et professionnelles', 'Technical and professional skills')}
                    </label>
                    <FieldBadge required />
                  </div>
                  <textarea
                    rows={2}
                    value={(profile.skills || []).join(', ')}
                    onChange={(e) => patchProfile({ skills: parseCsvList(e.target.value) })}
                    placeholder={L(lang, 'Ex. React, Node.js, Gestion de projet, Excel avancé, Analyse financière…', 'e.g. React, Node.js, Project Management, Financial Analysis…')}
                    className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                  />
                </div>
              )}

              {!isKnownFromCv('previousExperiencesSummary') && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-jf-navy">
                      {L(lang, 'Expériences professionnelles précédentes', 'Previous work experiences')}
                    </label>
                    <FieldBadge required={false} />
                  </div>
                  <textarea
                    rows={2}
                    value={profile.previousExperiencesSummary || ''}
                    onChange={(e) => patchProfile({ previousExperiencesSummary: e.target.value })}
                    placeholder={L(lang, 'Résumez vos postes précédents si certains ne figurent pas encore sur le CV', 'Summarize previous roles if not yet in your CV')}
                    className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                  />
                </div>
              )}

              {!isKnownFromCv('responsibilities') && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-jf-navy">
                      {L(lang, 'Responsabilités exercées', 'Key responsibilities held')}
                    </label>
                    <FieldBadge required={false} />
                  </div>
                  <textarea
                    rows={2}
                    value={profile.responsibilities || ''}
                    onChange={(e) => patchProfile({ responsibilities: e.target.value })}
                    placeholder={L(lang, 'Ex. Encadrement d’équipe, pilotage budgétaire, architecture technique…', 'e.g. Team management, budget ownership, architecture…')}
                    className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                  />
                </div>
              )}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              {!isKnownFromCv('highestDegree') && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-jf-navy">
                      {L(lang, 'Niveau d’études et diplômes obtenus', 'Education level & diplomas')}
                    </label>
                    <FieldBadge required />
                  </div>
                  <input
                    type="text"
                    value={profile.highestDegree || ''}
                    onChange={(e) =>
                      patchProfile({ highestDegree: e.target.value, educationLevel: e.target.value })
                    }
                    placeholder={L(lang, 'Ex. Master Informatique (Bac+5), Licence Gestion, BTS…', 'e.g. Master in Computer Science, Bachelor in Business…')}
                    className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                  />
                </div>
              )}

              {!isKnownFromCv('institutions') && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-jf-navy">
                      {L(lang, 'Établissements fréquentés', 'Institutions attended')}
                    </label>
                    <FieldBadge required={false} />
                  </div>
                  <input
                    type="text"
                    value={(profile.institutions || []).join(', ')}
                    onChange={(e) => patchProfile({ institutions: parseCsvList(e.target.value) })}
                    placeholder={L(lang, 'Ex. Université de Montréal, Polytechnique…', 'e.g. University of Toronto, Sorbonne…')}
                    className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-jf-navy">
                    {L(lang, 'Certifications', 'Certifications')}
                  </label>
                  <FieldBadge required={false} />
                </div>
                <input
                  type="text"
                  value={(profile.certifications || []).join(', ')}
                  onChange={(e) => patchProfile({ certifications: parseCsvList(e.target.value) })}
                  placeholder={L(lang, 'Ex. AWS Solutions Architect, PMP, CFA…', 'e.g. AWS Solutions Architect, PMP, CFA…')}
                  className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-jf-navy">
                    {L(lang, 'Formations complémentaires', 'Complementary training')}
                  </label>
                  <FieldBadge required={false} />
                </div>
                <input
                  type="text"
                  value={profile.complementaryTraining || ''}
                  onChange={(e) => patchProfile({ complementaryTraining: e.target.value })}
                  placeholder={L(lang, 'Bootcamps, MOOCs, ateliers techniques…', 'Bootcamps, MOOCs, workshops…')}
                  className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                />
              </div>

              {/* Languages with proficiency levels */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-jf-navy">
                    {L(lang, 'Langues parlées et niveau de maîtrise', 'Languages spoken & proficiency')}
                  </label>
                  <FieldBadge required />
                </div>
                <div className="flex flex-wrap gap-2">
                  {(profile.languageProficiencies && profile.languageProficiencies.length > 0
                    ? profile.languageProficiencies
                    : (profile.languages || []).map((l) => ({ language: l, level: 'Professionnel' }))
                  ).map((item) => (
                    <span
                      key={item.language}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md bg-jf-ice border border-jf-border text-jf-navy"
                    >
                      <strong>{item.language}</strong> · {item.level}
                      <button
                        type="button"
                        onClick={() => removeLanguageProficiency(item.language)}
                        className="text-slate-400 hover:text-jf-navy cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newLangName}
                    onChange={(e) => setNewLangName(e.target.value)}
                    placeholder={L(lang, 'Langue (ex. Français, Anglais, Espagnol)', 'Language (e.g. French, English)')}
                    className="flex-1 min-w-[160px] px-3 py-1.5 text-xs border border-jf-border rounded-lg"
                  />
                  <select
                    value={newLangLevel}
                    onChange={(e) => setNewLangLevel(e.target.value)}
                    className="px-3 py-1.5 text-xs border border-jf-border rounded-lg bg-white"
                  >
                    {LANGUAGE_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={addLanguageProficiency}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-lg cursor-pointer"
                  >
                    {L(lang, 'Ajouter', 'Add')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-jf-navy">
                    {L(lang, 'Pays dans lesquels vous souhaitez travailler', 'Preferred countries to work in')}
                  </label>
                  <FieldBadge required />
                </div>
                <input
                  type="text"
                  value={(profile.preferredCountries || []).join(', ')}
                  onChange={(e) => patchProfile({ preferredCountries: parseCsvList(e.target.value) })}
                  placeholder={L(lang, 'Ex. France, Canada, Suisse, Belgique, Télétravail international…', 'e.g. France, Canada, Switzerland, Germany, Remote…')}
                  className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-jf-navy">
                    {L(lang, 'Préférence : présentiel, hybride ou télétravail', 'Work mode preference')}
                  </label>
                  <FieldBadge required />
                </div>
                <div className="flex flex-wrap gap-2">
                  {WORK_MODES.map((m) => {
                    const active = profile.preferredWorkModes.includes(m.value);
                    return (
                      <button
                        key={m.value}
                        type="button"
                        onClick={() => toggleWorkMode(m.value)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                          active
                            ? 'bg-jf-navy text-white border-jf-navy'
                            : 'bg-white text-slate-700 border-jf-border hover:bg-jf-ice'
                        }`}
                      >
                        {lang === 'fr' ? m.labelFr : m.labelEn}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-jf-navy">
                    {L(lang, 'Types de contrats recherchés', 'Desired contract types')}
                  </label>
                  <FieldBadge required />
                </div>
                <div className="flex flex-wrap gap-2">
                  {CONTRACT_TYPES.map((ct) => {
                    const active = profile.preferredContracts.includes(ct.value);
                    return (
                      <button
                        key={ct.value}
                        type="button"
                        onClick={() => toggleContract(ct.value)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                          active
                            ? 'bg-jf-navy text-white border-jf-navy'
                            : 'bg-white text-slate-700 border-jf-border hover:bg-jf-ice'
                        }`}
                      >
                        {lang === 'fr' ? ct.labelFr : ct.labelEn}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-jf-navy">
                      {L(lang, 'Disponibilité', 'Availability')}
                    </label>
                    <FieldBadge required />
                  </div>
                  <input
                    type="text"
                    value={profile.availability || ''}
                    onChange={(e) => patchProfile({ availability: e.target.value })}
                    placeholder={L(lang, 'Ex. Immédiate, Préavis 1 mois, Sous 3 mois…', 'e.g. Immediate, 1 month notice…')}
                    className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-jf-navy">
                      {L(lang, 'Salaire minimum souhaité (USD/an)', 'Minimum desired salary (USD/yr)')}
                    </label>
                    <FieldBadge required={false} />
                  </div>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={profile.minSalaryAnnualUsd || ''}
                    onChange={(e) =>
                      patchProfile({ minSalaryAnnualUsd: Math.max(0, Number(e.target.value) || 0) })
                    }
                    placeholder="Ex. 55000"
                    className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-jf-navy">
                    {L(lang, 'Mobilité internationale et autorisation de travail', 'International mobility & work authorization')}
                  </label>
                  <FieldBadge required />
                </div>
                <input
                  type="text"
                  value={profile.workAuthorization || ''}
                  onChange={(e) => patchProfile({ workAuthorization: e.target.value })}
                  placeholder={L(
                    lang,
                    'Ex. Citoyen UE, Permis de travail Canada, Besoin de parrainage visa…',
                    'e.g. EU Citizen, Canada Work Permit, Requires Visa Sponsorship…'
                  )}
                  className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                />
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(profile.relocationReady)}
                    onChange={(e) => patchProfile({ relocationReady: e.target.checked })}
                    className="rounded border-slate-300"
                  />
                  <span>
                    {L(
                      lang,
                      'Ouvert(e) à une mobilité internationale / relocalisation',
                      'Open to international relocation'
                    )}
                  </span>
                </label>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                {L(
                  lang,
                  'Tous les champs ci-dessous sont facultatifs : vous pouvez les compléter maintenant ou plus tard sans bloquer l’utilisation de JOBFOUNDS.',
                  'All fields below are optional: you can complete them now or later without blocking platform access.'
                )}
              </p>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-jf-navy">
                    {L(lang, 'Motivations professionnelles', 'Professional motivations')}
                  </label>
                  <FieldBadge required={false} />
                </div>
                <textarea
                  rows={2}
                  value={profile.motivations || ''}
                  onChange={(e) => patchProfile({ motivations: e.target.value })}
                  placeholder={L(lang, 'Ce qui vous motive dans un nouveau poste…', 'What motivates you in your next role…')}
                  className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-jf-navy">
                    {L(lang, 'Objectifs de carrière', 'Career goals')}
                  </label>
                  <FieldBadge required={false} />
                </div>
                <input
                  type="text"
                  value={profile.careerGoals || ''}
                  onChange={(e) => patchProfile({ careerGoals: e.target.value })}
                  placeholder={L(lang, 'Ex. Évoluer vers un poste de Lead / Manager sous 2 ans…', 'e.g. Grow into a Lead / Manager role within 2 years…')}
                  className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-jf-navy">
                    {L(lang, 'Domaines d’intérêt', 'Areas of interest')}
                  </label>
                  <FieldBadge required={false} />
                </div>
                <input
                  type="text"
                  value={(profile.interests || []).join(', ')}
                  onChange={(e) => patchProfile({ interests: parseCsvList(e.target.value) })}
                  placeholder={L(lang, 'Ex. IA appliquée, Transition énergétique, FinTech…', 'e.g. Applied AI, CleanTech, FinTech…')}
                  className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-jf-navy">
                      {L(lang, 'Types d’entreprises recherchés', 'Preferred company types')}
                    </label>
                    <FieldBadge required={false} />
                  </div>
                  <input
                    type="text"
                    value={(profile.preferredCompanyTypes || []).join(', ')}
                    onChange={(e) =>
                      patchProfile({ preferredCompanyTypes: parseCsvList(e.target.value) })
                    }
                    placeholder={L(lang, 'Start-up, PME, Grand groupe, ONG…', 'Startup, SMB, Enterprise, NGO…')}
                    className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-jf-navy">
                      {L(lang, 'Environnement de travail souhaité', 'Desired work environment')}
                    </label>
                    <FieldBadge required={false} />
                  </div>
                  <input
                    type="text"
                    value={profile.desiredWorkEnvironment || ''}
                    onChange={(e) => patchProfile({ desiredWorkEnvironment: e.target.value })}
                    placeholder={L(lang, 'Ex. Équipe internationale, forte autonomie…', 'e.g. International team, high autonomy…')}
                    className="w-full px-3 py-2 text-xs border border-jf-border rounded-lg"
                  />
                </div>
              </div>
            </div>
          )}

          {analysisError && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              {analysisError}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-jf-border flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="px-3.5 py-2 text-xs font-medium text-jf-navy border border-jf-border rounded-lg hover:bg-white disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>{L(lang, 'Précédent', 'Back')}</span>
          </button>

          <div className="flex items-center gap-2">
            {step < steps.length - 1 ? (
              <button
                type="button"
                onClick={() => setStep((s) => Math.min(steps.length - 1, s + 1))}
                className="px-4 py-2 text-xs font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-lg inline-flex items-center gap-1 cursor-pointer"
              >
                <span>{L(lang, 'Suivant', 'Next')}</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : null}

            <button
              type="button"
              disabled={analyzing || !completeness.isMandatoryComplete}
              onClick={handleFinishAndAnalyze}
              className="px-4 py-2 text-xs font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover disabled:opacity-50 disabled:cursor-not-allowed rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              {analyzing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {analyzing
                  ? L(lang, 'Analyse du profil…', 'Analyzing profile…')
                  : L(lang, 'Valider & analyser mon profil', 'Save & Analyze Profile')}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
