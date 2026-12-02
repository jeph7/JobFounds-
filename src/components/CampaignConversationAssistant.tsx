import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Check,
  FileText,
  Loader2,
  Lock,
  MessageSquare,
  RotateCcw,
  ShieldCheck,
  SkipForward,
  Sparkles,
  X,
} from 'lucide-react';
import { CandidateProfile, CvDocument, Lang } from '../types';
import {
  CampaignAssistantQuestionClient,
  CampaignPayloadInput,
  CampaignSearchSheetClient,
  CompanyEstimateResponse,
  estimateCampaignCompanies,
  postCampaignAssistantTurn,
} from '../utils/api';

interface ChatEntry {
  id: string;
  role: 'assistant' | 'user';
  text: string;
}

interface CampaignConversationAssistantProps {
  lang: Lang;
  profile: CandidateProfile;
  cvVersions: CvDocument[];
  activeCvId: string;
  canUseAutoCampaign: boolean;
  onUpgradePlan: () => void;
  onLaunchCampaign: (payload: CampaignPayloadInput, runImmediately: boolean) => Promise<void>;
  onClose: () => void;
}

const ESSENTIAL_CRITERIA_OPTIONS: Array<{ id: string; fr: string; en: string }> = [
  { id: 'country', fr: 'Pays / zone géographique', en: 'Target country / region' },
  { id: 'workMode', fr: 'Mode de travail (Télétravail / Hybride / Site)', en: 'Work mode (Remote / Hybrid / On-site)' },
  { id: 'language', fr: 'Langue de travail', en: 'Working language' },
  { id: 'visa', fr: 'Parrainage visa / mobilité', en: 'Visa sponsorship' },
  { id: 'contract', fr: 'Type de contrat', en: 'Contract type' },
  { id: 'salary', fr: 'Salaire minimum', en: 'Minimum salary' },
  { id: 'experience', fr: 'Niveau d’expérience', en: 'Experience level' },
];

function buildDefaultSignature(profile: CandidateProfile, cv?: CvDocument | null): string {
  const extra = profile as CandidateProfile & { email?: string; phone?: string };
  const lines = [
    cv?.fullName?.trim() || profile.fullName?.trim() || '',
    cv?.headline?.trim() || profile.currentTitle?.trim() || '',
    cv?.email?.trim() || extra.email?.trim() || '',
    cv?.phone?.trim() || extra.phone?.trim() || '',
    cv?.location?.trim() || profile.originCountry?.trim() || '',
  ].filter(Boolean);
  return lines.join('\n');
}

function splitCsv(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

export function CampaignConversationAssistant({
  lang,
  profile,
  cvVersions,
  activeCvId,
  canUseAutoCampaign,
  onUpgradePlan,
  onLaunchCampaign,
  onClose,
}: CampaignConversationAssistantProps) {
  const isFr = lang === 'fr';
  const [messages, setMessages] = useState<ChatEntry[]>([]);
  const [assistantState, setAssistantState] = useState<Record<string, any> | null>(null);
  const [currentQuestion, setCurrentQuestion] = useState<CampaignAssistantQuestionClient | null>(null);
  const [searchSheet, setSearchSheet] = useState<CampaignSearchSheetClient | null>(null);

  const [selectedOptions, setSelectedOptions] = useState<string[]>([]);
  const [customText, setCustomText] = useState('');
  const [salaryMinInput, setSalaryMinInput] = useState<string>('');
  const [salaryMaxInput, setSalaryMaxInput] = useState<string>('');
  const [loadingTurn, setLoadingTurn] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Editable Search Sheet fields
  const [sheetName, setSheetName] = useState('');
  const [sheetJobTitles, setSheetJobTitles] = useState('');
  const [sheetSkills, setSheetSkills] = useState('');
  const [sheetCountries, setSheetCountries] = useState('');
  const [sheetWorkModes, setSheetWorkModes] = useState<string[]>(['Remote', 'Hybrid']);
  const [sheetContracts, setSheetContracts] = useState<string[]>(['Full-time']);
  const [sheetLanguages, setSheetLanguages] = useState('');
  const [sheetExperience, setSheetExperience] = useState('');
  const [sheetSalaryMin, setSheetSalaryMin] = useState(0);
  const [sheetSalaryMax, setSheetSalaryMax] = useState(0);
  const [sheetVisaRequired, setSheetVisaRequired] = useState(false);
  const [sheetExcluded, setSheetExcluded] = useState('');
  const [sheetEssentials, setSheetEssentials] = useState<string[]>(['country', 'workMode']);
  const [sheetMinScore, setSheetMinScore] = useState(70);
  const [sheetCvId, setSheetCvId] = useState(activeCvId || cvVersions[0]?.id || '');
  const [sheetSignature, setSheetSignature] = useState('');
  const [sheetAutoApply, setSheetAutoApply] = useState(canUseAutoCampaign);
  const [sheetConsent, setSheetConsent] = useState(false);
  const [runImmediately, setRunImmediately] = useState(true);
  const [companyEstimate, setCompanyEstimate] = useState<CompanyEstimateResponse | null>(null);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const startConversation = async () => {
    setLoadingTurn(true);
    setErrorMsg(null);
    setMessages([]);
    setSearchSheet(null);
    setSelectedOptions([]);
    setCustomText('');
    setSalaryMinInput('');
    setSalaryMaxInput('');
    try {
      const res = await postCampaignAssistantTurn({ state: null, answer: null, lang: isFr ? 'fr' : 'en' });
      setAssistantState(res.state);
      setCurrentQuestion(res.question);
      setMessages([
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: res.question.assistantMessage,
        },
      ]);
      // Pre-select recommended options on multi-choice if any
      if (res.question.inputMode === 'multi_choice') {
        setSelectedOptions(res.question.options.filter((o) => o.recommended).map((o) => o.value));
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Impossible de démarrer l’assistant de campagne.'
            : 'Unable to start campaign assistant.'
      );
    } finally {
      setLoadingTurn(false);
    }
  };

  useEffect(() => {
    void startConversation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages, currentQuestion]);

  useEffect(() => {
    if (!searchSheet) return;
    const chosenCv =
      cvVersions.find((c) => c.id === (searchSheet.cvVersionId || activeCvId)) || cvVersions[0] || null;
    setSheetName(searchSheet.name);
    setSheetJobTitles(searchSheet.jobTitles.join(', '));
    setSheetSkills(searchSheet.skills.join(', '));
    setSheetCountries(searchSheet.countries.join(', '));
    setSheetWorkModes(searchSheet.workModes.length > 0 ? searchSheet.workModes : ['Remote', 'Hybrid']);
    setSheetContracts(searchSheet.contractTypes.length > 0 ? searchSheet.contractTypes : ['Full-time']);
    setSheetLanguages(searchSheet.languages.join(', '));
    setSheetExperience(searchSheet.experienceLevel || '2 à 5 ans');
    setSheetSalaryMin(searchSheet.salaryMin || 0);
    setSheetSalaryMax(searchSheet.salaryMax || 0);
    setSheetVisaRequired(Boolean(searchSheet.visaSponsorshipRequired));
    setSheetExcluded(searchSheet.excludedCompanies.join(', '));
    setSheetEssentials(searchSheet.essentialCriteria || ['country', 'workMode']);
    setSheetMinScore(searchSheet.minMatchScore || 70);
    setSheetCvId(chosenCv?.id || searchSheet.cvVersionId || '');
    setSheetSignature(buildDefaultSignature(profile, chosenCv));
    setSheetAutoApply(canUseAutoCampaign);
    setSheetConsent(false);

    estimateCampaignCompanies({
      sectors: searchSheet.sectors || [],
      countries: searchSheet.countries || [],
      excludedCompanies: searchSheet.excludedCompanies || [],
    })
      .then((res) => setCompanyEstimate(res))
      .catch(() => {});
  }, [searchSheet, activeCvId, cvVersions, profile, canUseAutoCampaign]);

  const toggleOption = (val: string) => {
    if (!currentQuestion) return;
    if (currentQuestion.inputMode === 'single_choice') {
      void submitTurn({ selected: [val] }, currentQuestion.options.find((o) => o.value === val)?.label || val);
      return;
    }
    if (val === '__NONE__') {
      setSelectedOptions(['__NONE__']);
      return;
    }
    setSelectedOptions((prev) => {
      const cleaned = prev.filter((x) => x !== '__NONE__');
      return cleaned.includes(val) ? cleaned.filter((x) => x !== val) : [...cleaned, val];
    });
  };

  const submitTurn = async (
    answer: {
      text?: string;
      selected?: string[];
      salaryMin?: number;
      salaryMax?: number;
      skipped?: boolean;
    },
    userDisplayLabel: string
  ) => {
    if (loadingTurn) return;
    setLoadingTurn(true);
    setErrorMsg(null);
    setMessages((prev) => [
      ...prev,
      { id: `u_${Date.now()}`, role: 'user', text: userDisplayLabel },
    ]);
    try {
      const res = await postCampaignAssistantTurn({
        state: assistantState,
        answer,
        lang: isFr ? 'fr' : 'en',
      });
      setAssistantState(res.state);
      setCurrentQuestion(res.question);
      setSelectedOptions(
        res.question.inputMode === 'multi_choice'
          ? res.question.options.filter((o) => o.recommended).map((o) => o.value)
          : []
      );
      setCustomText('');
      setSalaryMinInput('');
      setSalaryMaxInput('');
      setMessages((prev) => [
        ...prev,
        { id: `a_${Date.now() + 1}`, role: 'assistant', text: res.question.assistantMessage },
      ]);
      if (res.searchSheet) {
        setSearchSheet(res.searchSheet);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Erreur lors du traitement de votre réponse.'
            : 'Unable to process your answer.'
      );
    } finally {
      setLoadingTurn(false);
    }
  };

  const handleConfirmCurrentStep = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!currentQuestion) return;

    if (currentQuestion.inputMode === 'salary_range') {
      const minVal = Number(salaryMinInput) || 0;
      const maxVal = Number(salaryMaxInput) || 0;
      if (minVal > 0) {
        const display = `${minVal.toLocaleString(isFr ? 'fr-FR' : 'en-US')}${
          maxVal >= minVal && maxVal > 0 ? ` – ${maxVal.toLocaleString(isFr ? 'fr-FR' : 'en-US')}` : '+'
        }`;
        void submitTurn({ salaryMin: minVal, salaryMax: maxVal }, display);
        return;
      }
      if (selectedOptions.length > 0) {
        const label =
          currentQuestion.options.find((o) => o.value === selectedOptions[0])?.label || selectedOptions[0];
        void submitTurn({ selected: [selectedOptions[0]] }, label);
        return;
      }
      void submitTurn({ skipped: true }, isFr ? 'Passer cette étape' : 'Skip this step');
      return;
    }

    const trimmed = customText.trim();
    if (selectedOptions.length === 0 && !trimmed) {
      if (currentQuestion.allowSkip) {
        void submitTurn({ skipped: true }, isFr ? 'Aucune précision supplémentaire' : 'No additional preference');
      } else {
        setErrorMsg(
          isFr
            ? 'Sélectionnez au moins une option ou saisissez votre réponse.'
            : 'Select at least one option or enter your answer.'
        );
      }
      return;
    }

    const displayParts = [
      ...selectedOptions.map(
        (v) => currentQuestion.options.find((o) => o.value === v)?.label || v
      ),
      ...(trimmed ? [trimmed] : []),
    ];
    void submitTurn(
      { selected: selectedOptions, text: trimmed || undefined },
      displayParts.join(', ')
    );
  };

  const handleFinalLaunch = async () => {
    if (!searchSheet) return;
    if (!sheetName.trim()) {
      setErrorMsg(isFr ? 'Indiquez un nom pour votre campagne.' : 'Please name your campaign.');
      return;
    }
    if (sheetAutoApply && !canUseAutoCampaign) {
      setErrorMsg(
        isFr
          ? 'L’envoi automatisé nécessite le Plan Premium. Décochez l’envoi automatique pour lancer la campagne en mode découverte gratuite.'
          : 'Automated submissions require the Premium plan. Uncheck auto-apply to launch in Free discovery mode.'
      );
      return;
    }
    if (sheetAutoApply && !sheetConsent) {
      setErrorMsg(
        isFr
          ? 'Confirmez votre consentement explicite avant d’activer l’envoi automatisé.'
          : 'Confirm your explicit consent before activating automated submissions.'
      );
      return;
    }

    const chosenCv = cvVersions.find((c) => c.id === sheetCvId) || null;
    const payload: CampaignPayloadInput = {
      name: sheetName.trim(),
      status: 'active',
      professions: searchSheet.professions,
      jobTitles: splitCsv(sheetJobTitles),
      sectors: searchSheet.sectors,
      skills: splitCsv(sheetSkills),
      countries: splitCsv(sheetCountries),
      cities: searchSheet.cities || [],
      radiusKm: 50,
      workModes: sheetWorkModes,
      contractTypes: sheetContracts,
      salaryMin: Math.max(0, Number(sheetSalaryMin) || 0),
      salaryMax: Math.max(0, Number(sheetSalaryMax) || 0),
      experienceLevel: sheetExperience.trim() || '2 à 5 ans',
      languages: splitCsv(sheetLanguages),
      essentialCriteria: sheetEssentials,
      visaSponsorshipRequired: sheetVisaRequired,
      cvVersionId: chosenCv?.id || searchSheet.cvVersionId || '',
      cvVersionName: chosenCv?.versionName || chosenCv?.headline || searchSheet.cvVersionName || '',
      conversationSummary: searchSheet.conversationSummary,
      targetCompanies: [],
      excludedCompanies: splitCsv(sheetExcluded),
      emailSignature: sheetSignature.trim(),
      autoApplyEnabled: Boolean(sheetAutoApply && canUseAutoCampaign),
      consentGranted: Boolean(sheetConsent),
      minMatchScore: sheetMinScore,
    };

    setLaunching(true);
    setErrorMsg(null);
    try {
      await onLaunchCampaign(payload, runImmediately);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Impossible de lancer la campagne.'
            : 'Unable to launch campaign.'
      );
    } finally {
      setLaunching(false);
    }
  };

  const progressPct = currentQuestion
    ? Math.min(100, Math.round((currentQuestion.stepNumber / Math.max(1, currentQuestion.totalSteps)) * 100))
    : 10;

  return (
    <section className="bg-white border border-jf-navy/20 rounded-xl overflow-hidden shadow-sm">
      {/* Header */}
      <div className="px-5 py-4 bg-jf-navy text-white flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center">
            <MessageSquare className="w-4 h-4 text-sky-200" />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold">
              {searchSheet
                ? isFr
                  ? 'Fiche de recherche professionnelle'
                  : 'Professional Search Sheet'
                : isFr
                  ? 'Assistant IA de création de campagne'
                  : 'AI Campaign Builder Assistant'}
            </h2>
            <p className="text-xs text-slate-300">
              {searchSheet
                ? isFr
                  ? 'Relisez, modifiez si besoin et lancez la recherche double-moteur'
                  : 'Review, adjust if needed, and launch dual-engine discovery'
                : currentQuestion
                  ? isFr
                    ? `Question ${currentQuestion.stepNumber} sur ${currentQuestion.totalSteps} · Une question à la fois`
                    : `Question ${currentQuestion.stepNumber} of ${currentQuestion.totalSteps} · One step at a time`
                  : isFr
                    ? 'Initialisation de votre assistant…'
                    : 'Initializing assistant…'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void startConversation()}
            className="px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white bg-white/10 hover:bg-white/15 rounded-lg inline-flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{isFr ? 'Recommencer' : 'Restart'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-300 hover:text-white rounded-lg cursor-pointer"
            aria-label={isFr ? 'Fermer' : 'Close'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="h-1.5 bg-slate-100 w-full">
        <div
          className="h-full bg-jf-blue transition-all duration-300"
          style={{ width: `${searchSheet ? 100 : progressPct}%` }}
        />
      </div>

      {errorMsg && (
        <div className="mx-5 mt-4 p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-700 hover:text-rose-900 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* PHASE 1: CONVERSATIONAL INTERVIEW */}
      {!searchSheet && (
        <div className="p-5 space-y-5">
          {/* Conversation thread */}
          <div className="max-h-72 overflow-y-auto space-y-3 pr-1">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-line ${
                    m.role === 'user'
                      ? 'bg-jf-navy text-white'
                      : 'bg-jf-ice border border-jf-border text-jf-navy'
                  }`}
                >
                  {m.text}
                </div>
              </div>
            ))}
            {loadingTurn && (
              <div className="flex justify-start">
                <div className="bg-jf-ice border border-jf-border rounded-xl px-4 py-2.5 text-xs text-slate-600 inline-flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-jf-blue" />
                  <span>{isFr ? 'Analyse de votre réponse…' : 'Analyzing your answer…'}</span>
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Active Question Interactive Controls */}
          {currentQuestion && !loadingTurn && (
            <form
              onSubmit={handleConfirmCurrentStep}
              className="pt-4 border-t border-jf-border space-y-4"
            >
              {currentQuestion.helperText && (
                <p className="text-xs text-slate-600 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-jf-blue shrink-0" />
                  <span>{currentQuestion.helperText}</span>
                </p>
              )}

              {/* Selectable Quick Options */}
              {currentQuestion.options.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {currentQuestion.options.map((opt) => {
                    const isSelected = selectedOptions.includes(opt.value);
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => toggleOption(opt.value)}
                        className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                          isSelected
                            ? 'bg-jf-navy text-white border-jf-navy'
                            : 'bg-white text-jf-navy border-jf-border hover:border-jf-blue hover:bg-jf-ice'
                        }`}
                      >
                        {isSelected && <Check className="w-3.5 h-3.5" />}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Salary Range Inputs */}
              {currentQuestion.inputMode === 'salary_range' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-slate-600">
                      {isFr ? 'Minimum annuel souhaité' : 'Target Min Annual'}
                    </span>
                    <input
                      type="number"
                      min={0}
                      step={1000}
                      value={salaryMinInput}
                      onChange={(e) => setSalaryMinInput(e.target.value)}
                      placeholder="45000"
                      className="w-full px-3 py-2 text-sm bg-jf-ice border border-jf-border rounded-lg font-mono tabular-nums"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-slate-600">
                      {isFr ? 'Maximum annuel (optionnel)' : 'Target Max Annual (optional)'}
                    </span>
                    <input
                      type="number"
                      min={0}
                      step={1000}
                      value={salaryMaxInput}
                      onChange={(e) => setSalaryMaxInput(e.target.value)}
                      placeholder="75000"
                      className="w-full px-3 py-2 text-sm bg-jf-ice border border-jf-border rounded-lg font-mono tabular-nums"
                    />
                  </label>
                </div>
              )}

              {/* Free Text Input */}
              {currentQuestion.allowCustomText && (
                <input
                  type="text"
                  value={customText}
                  onChange={(e) => setCustomText(e.target.value)}
                  placeholder={
                    currentQuestion.placeholder ||
                    (isFr ? 'Saisissez votre réponse libre…' : 'Type your answer…')
                  }
                  className="w-full px-3.5 py-2.5 text-sm bg-jf-ice border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue"
                />
              )}

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {currentQuestion.allowSkip ? (
                  <button
                    type="button"
                    onClick={() =>
                      void submitTurn(
                        { skipped: true },
                        isFr ? 'Étape passée' : 'Skipped'
                      )
                    }
                    className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-jf-navy inline-flex items-center gap-1 cursor-pointer"
                  >
                    <SkipForward className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Passer cette question' : 'Skip question'}</span>
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-500">
                    {currentQuestion.inputMode === 'multi_choice'
                      ? isFr
                        ? 'Plusieurs choix possibles'
                        : 'Multiple choices allowed'
                      : isFr
                        ? 'Cliquez une option ou écrivez votre réponse'
                        : 'Pick an option or enter your answer'}
                  </span>
                )}

                {currentQuestion.inputMode !== 'single_choice' && (
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>{isFr ? 'Continuer' : 'Continue'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </form>
          )}
        </div>
      )}

      {/* PHASE 2: EDITABLE STRUCTURED PROFESSIONAL SEARCH SHEET */}
      {searchSheet && (
        <div className="p-5 sm:p-6 space-y-5 text-xs">
          <div className="p-4 bg-jf-ice border border-jf-border rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-sm font-semibold text-jf-navy flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>
                  {isFr
                    ? 'Synthèse générée — modifiable avant lancement'
                    : 'Generated Search Sheet — editable before launch'}
                </span>
              </div>
              <p className="text-xs text-slate-600">{searchSheet.conversationSummary}</p>
            </div>
            {companyEstimate && (
              <div className="px-3.5 py-2 bg-white border border-jf-border rounded-lg shrink-0 text-right">
                <div className="text-[11px] text-slate-500 flex items-center justify-end gap-1">
                  <Building2 className="w-3.5 h-3.5 text-jf-blue" />
                  <span>{isFr ? 'Base vérifiée prête' : 'Verified base ready'}</span>
                </div>
                <div className="font-mono text-sm font-bold text-jf-navy tabular-nums">
                  {companyEstimate.verifiedCompanyCount} {isFr ? 'entreprises' : 'companies'} ·{' '}
                  {companyEstimate.activeCareerJobsCount} {isFr ? 'postes ATS' : 'ATS jobs'}
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="space-y-1 md:col-span-2">
              <span className="font-semibold text-jf-navy">
                {isFr ? 'Nom de la campagne' : 'Campaign Name'}
              </span>
              <input
                type="text"
                value={sheetName}
                onChange={(e) => setSheetName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-jf-ice border border-jf-border rounded-lg"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-jf-navy">
                {isFr ? 'Intitulés de postes validés' : 'Approved Job Titles'}
              </span>
              <input
                type="text"
                value={sheetJobTitles}
                onChange={(e) => setSheetJobTitles(e.target.value)}
                className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-jf-navy">
                {isFr ? 'Compétences clés' : 'Key Skills'}
              </span>
              <input
                type="text"
                value={sheetSkills}
                onChange={(e) => setSheetSkills(e.target.value)}
                className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-jf-navy">
                {isFr ? 'Pays ciblés (vide = international)' : 'Target Countries (blank = worldwide)'}
              </span>
              <input
                type="text"
                value={sheetCountries}
                onChange={(e) => setSheetCountries(e.target.value)}
                className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-jf-navy">
                {isFr ? 'Langues de travail' : 'Working Languages'}
              </span>
              <input
                type="text"
                value={sheetLanguages}
                onChange={(e) => setSheetLanguages(e.target.value)}
                className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-jf-navy">
                {isFr ? 'Niveau d’expérience' : 'Experience Level'}
              </span>
              <input
                type="text"
                value={sheetExperience}
                onChange={(e) => setSheetExperience(e.target.value)}
                className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-jf-navy">
                {isFr ? 'CV utilisé pour cette campagne' : 'CV Version for this Campaign'}
              </span>
              <select
                value={sheetCvId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSheetCvId(id);
                  const found = cvVersions.find((c) => c.id === id);
                  if (found) setSheetSignature(buildDefaultSignature(profile, found));
                }}
                className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg"
              >
                {cvVersions.length === 0 ? (
                  <option value="">{isFr ? 'Profil JOBFOUNDS (aucun CV enregistré)' : 'JOBFOUNDS Profile (no saved CV)'}</option>
                ) : (
                  cvVersions.map((cv) => (
                    <option key={cv.id} value={cv.id}>
                      {cv.versionName || cv.headline || cv.fullName}
                    </option>
                  ))
                )}
              </select>
            </label>

            <div className="space-y-1.5">
              <span className="font-semibold text-jf-navy block">
                {isFr ? 'Modes de travail' : 'Work Modes'}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {['Remote', 'Hybrid', 'On-site'].map((mode) => {
                  const active = sheetWorkModes.includes(mode);
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() =>
                        setSheetWorkModes((prev) =>
                          prev.includes(mode) ? prev.filter((x) => x !== mode) : [...prev, mode]
                        )
                      }
                      className={`px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer ${
                        active
                          ? 'bg-jf-navy text-white border-jf-navy'
                          : 'bg-white text-slate-700 border-jf-border'
                      }`}
                    >
                      {mode}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="font-semibold text-jf-navy block">
                {isFr ? 'Types de contrat' : 'Contract Types'}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {['Full-time', 'Contract', 'Freelance', 'Internship', 'Part-time', 'Temporary'].map((ct) => {
                  const active = sheetContracts.includes(ct);
                  return (
                    <button
                      key={ct}
                      type="button"
                      onClick={() =>
                        setSheetContracts((prev) =>
                          prev.includes(ct) ? prev.filter((x) => x !== ct) : [...prev, ct]
                        )
                      }
                      className={`px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer ${
                        active
                          ? 'bg-jf-navy text-white border-jf-navy'
                          : 'bg-white text-slate-700 border-jf-border'
                      }`}
                    >
                      {ct}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="font-semibold text-jf-navy">
                  {isFr ? 'Salaire min.' : 'Min Salary'}
                </span>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={sheetSalaryMin}
                  onChange={(e) => setSheetSalaryMin(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg font-mono tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-jf-navy">
                  {isFr ? 'Seuil pertinence (%)' : 'Min Match (%)'}
                </span>
                <input
                  type="number"
                  min={50}
                  max={95}
                  value={sheetMinScore}
                  onChange={(e) => setSheetMinScore(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg font-mono tabular-nums"
                />
              </label>
            </div>

            <label className="space-y-1">
              <span className="font-semibold text-jf-navy">
                {isFr ? 'Entreprises strictement exclues' : 'Strictly Excluded Companies'}
              </span>
              <input
                type="text"
                value={sheetExcluded}
                onChange={(e) => setSheetExcluded(e.target.value)}
                placeholder={isFr ? 'Ex. Employeur actuel' : 'e.g., Current employer'}
                className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg"
              />
            </label>
          </div>

          {/* Essential Dealbreakers */}
          <div className="p-4 border border-jf-border rounded-xl space-y-2.5 bg-white">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-jf-navy">
                {isFr
                  ? 'Critères essentiels (éliminatoires si non respectés)'
                  : 'Essential Criteria (dealbreakers if unmet)'}
              </span>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sheetVisaRequired}
                  onChange={(e) => setSheetVisaRequired(e.target.checked)}
                />
                <span>{isFr ? 'Parrainage visa requis' : 'Visa sponsorship required'}</span>
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              {ESSENTIAL_CRITERIA_OPTIONS.map((item) => {
                const checked = sheetEssentials.includes(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      setSheetEssentials((prev) =>
                        prev.includes(item.id) ? prev.filter((x) => x !== item.id) : [...prev, item.id]
                      )
                    }
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                      checked
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                        : 'bg-jf-ice text-slate-600 border-jf-border'
                    }`}
                  >
                    {checked && <Check className="w-3 h-3" />}
                    <span>{isFr ? item.fr : item.en}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Automation Mode & Signature */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 border border-jf-border rounded-xl space-y-2.5 bg-jf-ice">
              <div className="font-semibold text-jf-navy flex items-center justify-between gap-2">
                <span>{isFr ? 'Mode d’exécution' : 'Execution Mode'}</span>
                {!canUseAutoCampaign && (
                  <button
                    type="button"
                    onClick={onUpgradePlan}
                    className="text-[11px] font-semibold text-jf-blue hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Lock className="w-3 h-3" />
                    <span>{isFr ? 'Passer Premium' : 'Upgrade to Premium'}</span>
                  </button>
                )}
              </div>
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canUseAutoCampaign}
                  checked={Boolean(sheetAutoApply && canUseAutoCampaign)}
                  onChange={(e) => setSheetAutoApply(e.target.checked)}
                  className="mt-0.5"
                />
                <span className="text-slate-700 leading-relaxed">
                  {canUseAutoCampaign
                    ? isFr
                      ? 'Activer l’envoi automatisé continu (uniquement sur canaux officiels autorisés ; les portails externes restent en « Action requise »).'
                      : 'Enable continuous automated submissions (authorized channels only; external portals marked "Action required").'
                    : isFr
                      ? 'Compte gratuit : découverte double-moteur, matching précis et préparation des dossiers activés. L’envoi automatique continu est réservé au Plan Premium.'
                      : 'Free plan: dual-engine discovery, precision matching & dossier preparation active. Automated background submissions require Premium.'}
                </span>
              </label>

              {sheetAutoApply && canUseAutoCampaign && (
                <label className="flex items-start gap-2.5 pt-2 border-t border-jf-border cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sheetConsent}
                    onChange={(e) => setSheetConsent(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span className="text-slate-700 leading-relaxed">
                    {isFr
                      ? 'Je confirme l’exactitude de mon CV et j’autorise JOBFOUNDS à soumettre mes candidatures sur les canaux officiels autorisés (en excluant strictement mes entreprises exclues).'
                      : 'I confirm my CV is accurate and authorize JOBFOUNDS to submit applications only through verified authorized channels while respecting my exclusions.'}
                  </span>
                </label>
              )}
            </div>

            <label className="space-y-1">
              <span className="font-semibold text-jf-navy flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-jf-blue" />
                <span>{isFr ? 'Signature e-mail réelle' : 'Real Email Signature'}</span>
              </span>
              <textarea
                rows={4}
                value={sheetSignature}
                onChange={(e) => setSheetSignature(e.target.value)}
                className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg font-mono text-[11px]"
              />
            </label>
          </div>

          <div className="pt-4 border-t border-jf-border flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={runImmediately}
                onChange={(e) => setRunImmediately(e.target.checked)}
              />
              <span>
                {isFr
                  ? 'Lancer immédiatement la recherche double-moteur après création'
                  : 'Run dual-engine discovery immediately after creation'}
              </span>
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-jf-border rounded-lg cursor-pointer"
              >
                {isFr ? 'Annuler' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={launching}
                onClick={() => void handleFinalLaunch()}
                className="px-5 py-2 text-xs font-semibold text-white bg-jf-navy hover:bg-jf-dark disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                {launching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>{isFr ? 'Valider et lancer la campagne' : 'Confirm & Launch Campaign'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
