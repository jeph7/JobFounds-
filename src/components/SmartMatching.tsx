import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Crown,
  Database,
  Info,
  Loader2,
  Lock,
  Play,
  PlusCircle,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
} from 'lucide-react';
import {
  CandidateProfile,
  ContractType,
  CvDocument,
  IntelligenceMatchItem,
  JobListing,
  Lang,
  NeedClassification,
  ProfileAnalysisSummary,
  SmartMatchReport,
  TrackedApplication,
  WorkMode,
} from '../types';
import { computeBaselineMatch } from '../data/initialData';
import {
  analyzeCandidateProfileApi,
  AutoApplyRunView,
  AutoApplySettingsView,
  BillingEntitlements,
  computeIntelligenceMatches,
  evaluateSmartMatch,
  fetchAutoApplyStatusApi,
  runAutoApplyNowApi,
  saveAutoApplySettingsApi,
} from '../utils/api';
import { evaluateFrontendProfileCompleteness } from '../utils/profileCompleteness';
import { safeExternalUrl } from '../utils/safeUrl';
import type { ApplicationModalTarget } from './ApplicationSubmissionModal';

interface SmartMatchingProps {
  lang: Lang;
  profile: CandidateProfile;
  onSaveProfile: (profile: CandidateProfile) => void;
  jobs: JobListing[];
  focusedJob: JobListing | null;
  signedIn?: boolean;
  onRequireSignIn?: () => void;
  onCreateCrmApplication?: (app: TrackedApplication) => void;
  onOpenApplyModal?: (target: ApplicationModalTarget) => void;
  onNotify?: (msg: string) => void;
  entitlements?: BillingEntitlements | null;
  primaryCv?: CvDocument | null;
  onUpgradePlan?: () => void;
  onOpenOnboarding?: () => void;
  onRefreshApplications?: () => void;
}

function tierBadge(c: NeedClassification, lang: Lang): { label: string; style: string } {
  switch (c) {
    case 'confirmed_job':
      return {
        label: lang === 'fr' ? 'Offre confirmée' : 'Confirmed Job',
        style: 'bg-jf-navy text-white',
      };
    case 'confirmed_hiring_need':
      return {
        label: lang === 'fr' ? 'Besoin de recrutement confirmé' : 'Confirmed Hiring Need',
        style: 'bg-jf-blue text-white',
      };
    case 'probable_hiring_signal':
      return {
        label: lang === 'fr' ? 'Signal probable de recrutement' : 'Probable Hiring Signal',
        style: 'bg-jf-soft text-jf-navy border border-jf-sky',
      };
    default:
      return {
        label: lang === 'fr' ? 'Opportunité potentielle' : 'Potential Opportunity',
        style: 'bg-jf-ice text-jf-dark border border-jf-border',
      };
  }
}

export function SmartMatching({
  lang,
  profile,
  onSaveProfile,
  jobs,
  focusedJob,
  signedIn = false,
  onRequireSignIn,
  onCreateCrmApplication,
  onOpenApplyModal,
  onNotify,
  entitlements,
  primaryCv = null,
  onUpgradePlan,
  onOpenOnboarding,
  onRefreshApplications,
}: SmartMatchingProps) {
  const [draft, setDraft] = useState<CandidateProfile>(profile);
  const [savedNotice, setSavedNotice] = useState(false);

  const canUseAdvancedMatching = entitlements ? entitlements.canUseAdvancedMatching : false;
  const canUseAutoApply = entitlements ? entitlements.canUseAutoApply : false;

  const completeness = useMemo(() => evaluateFrontendProfileCompleteness(draft), [draft]);

  // Automatic 8-Dimension Profile Analysis state
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisReport, setAnalysisReport] = useState<ProfileAnalysisSummary | null>(
    profile.profileAnalysis ?? null
  );

  // Automatic Job Search & Applications (Premium) state
  const [autoSettings, setAutoSettings] = useState<AutoApplySettingsView | null>(null);
  const [autoRuns, setAutoRuns] = useState<AutoApplyRunView[]>([]);
  const [autoLoading, setAutoLoading] = useState(false);
  const [autoSaving, setAutoSaving] = useState(false);
  const [autoRunning, setAutoRunning] = useState(false);
  const [autoError, setAutoError] = useState<string | null>(null);
  const [autoResendReady, setAutoResendReady] = useState(false);
  const [autoDraftEnabled, setAutoDraftEnabled] = useState(false);
  const [autoDraftConsent, setAutoDraftConsent] = useState(false);
  const [autoDraftMinScore, setAutoDraftMinScore] = useState(65);
  const [autoDraftDirect, setAutoDraftDirect] = useState(true);
  const [autoDraftEmail, setAutoDraftEmail] = useState(true);
  const [autoDraftPortals, setAutoDraftPortals] = useState(true);

  const [matchMode, setMatchMode] = useState<'central' | 'single_job'>('central');
  const [selectedJobId, setSelectedJobId] = useState<string>(
    focusedJob?.id ?? jobs[0]?.id ?? ''
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [matchReport, setMatchReport] = useState<SmartMatchReport | null>(null);

  // Central Intelligence Matching state (Companies + Published Career Jobs + Non-Published Signals)
  const [centralLoading, setCentralLoading] = useState(false);
  const [centralError, setCentralError] = useState<string | null>(null);
  const [centralMatches, setCentralMatches] = useState<IntelligenceMatchItem[]>([]);
  const [centralCounts, setCentralCounts] = useState<{
    total: number;
    confirmedJobs: number;
    confirmedNeeds: number;
    probableSignals: number;
    potentialOpportunities: number;
  } | null>(null);
  const [tierFilter, setTierFilter] = useState<'ALL' | NeedClassification>('ALL');

  useEffect(() => {
    setDraft(profile);
    if (profile.profileAnalysis) {
      setAnalysisReport(profile.profileAnalysis);
    }
  }, [profile]);

  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    setAutoLoading(true);
    fetchAutoApplyStatusApi()
      .then((res) => {
        if (!active) return;
        setAutoSettings(res.settings);
        setAutoRuns(res.runs || []);
        setAutoResendReady(Boolean(res.resendReady));
        setAutoDraftEnabled(Boolean(res.settings.enabled));
        setAutoDraftConsent(Boolean(res.settings.consentGranted));
        setAutoDraftMinScore(res.settings.minMatchScore || 65);
        setAutoDraftDirect(res.settings.allowDirectPortal !== false);
        setAutoDraftEmail(res.settings.allowVerifiedEmail !== false);
        setAutoDraftPortals(res.settings.queueManualPortals !== false);
      })
      .catch(() => {
        // non-blocking
      })
      .finally(() => {
        if (active) setAutoLoading(false);
      });
    return () => {
      active = false;
    };
  }, [signedIn, canUseAutoApply]);

  const handleRunProfileAnalysis = async () => {
    if (!signedIn) {
      onRequireSignIn?.();
      return;
    }
    setAnalysisLoading(true);
    setAnalysisError(null);
    try {
      const res = await analyzeCandidateProfileApi({
        profile: draft,
        cv: primaryCv,
        lang,
        deepAi: canUseAdvancedMatching,
      });
      setAnalysisReport(res.analysis);
      onSaveProfile({ ...draft, profileAnalysis: res.analysis });
      onNotify?.(
        lang === 'fr'
          ? 'Analyse professionnelle automatique terminée sur les 8 axes.'
          : 'Automatic 8-dimension professional profile analysis complete.'
      );
    } catch (err) {
      setAnalysisError(
        err instanceof Error ? err.message : 'Erreur lors de l’analyse du profil.'
      );
    } finally {
      setAnalysisLoading(false);
    }
  };

  const handleSaveAutoApplySettings = async () => {
    if (!signedIn) {
      onRequireSignIn?.();
      return;
    }
    if (!canUseAutoApply) {
      onUpgradePlan?.();
      return;
    }
    setAutoSaving(true);
    setAutoError(null);
    try {
      const res = await saveAutoApplySettingsApi({
        enabled: autoDraftEnabled,
        consentGranted: autoDraftConsent,
        minMatchScore: autoDraftMinScore,
        allowDirectPortal: autoDraftDirect,
        allowVerifiedEmail: autoDraftEmail,
        queueManualPortals: autoDraftPortals,
      });
      setAutoSettings(res.settings);
      onNotify?.(
        lang === 'fr'
          ? 'Préférences de candidatures automatiques enregistrées.'
          : 'Automatic application preferences saved.'
      );
    } catch (err) {
      setAutoError(err instanceof Error ? err.message : 'Impossible d’enregistrer les préférences.');
    } finally {
      setAutoSaving(false);
    }
  };

  const handleRunAutoApplyNow = async () => {
    if (!signedIn) {
      onRequireSignIn?.();
      return;
    }
    if (!canUseAutoApply) {
      onUpgradePlan?.();
      return;
    }
    if (!autoDraftConsent) {
      setAutoError(
        lang === 'fr'
          ? 'Veuillez cocher votre autorisation explicite avant de lancer la recherche automatique.'
          : 'Please grant explicit consent before running automatic applications.'
      );
      return;
    }
    if (!completeness.isMandatoryComplete) {
      setAutoError(
        lang === 'fr'
          ? 'Complétez d’abord tous les champs obligatoires de votre profil professionnel.'
          : 'Complete all mandatory professional profile fields first.'
      );
      return;
    }
    setAutoRunning(true);
    setAutoError(null);
    try {
      await saveAutoApplySettingsApi({
        enabled: true,
        consentGranted: true,
        minMatchScore: autoDraftMinScore,
        allowDirectPortal: autoDraftDirect,
        allowVerifiedEmail: autoDraftEmail,
        queueManualPortals: autoDraftPortals,
      });
      setAutoDraftEnabled(true);
      const res = await runAutoApplyNowApi({
        profile: draft,
        cv: primaryCv,
        includeLiveFeeds: true,
      });
      setAutoSettings(res.settings);
      setAutoRuns((prev) => [res.run, ...prev.filter((r) => r.id !== res.run.id)].slice(0, 12));
      onRefreshApplications?.();
      onNotify?.(
        lang === 'fr'
          ? `Recherche automatique terminée : ${res.run.offersScanned} offres analysées, ${res.run.compatibleFound} compatibles, ${res.run.transmittedCount} transmise(s) avec preuve.`
          : `Auto-apply complete: ${res.run.offersScanned} offers scanned, ${res.run.compatibleFound} compatible, ${res.run.transmittedCount} transmitted with proof.`
      );
    } catch (err) {
      setAutoError(err instanceof Error ? err.message : 'Erreur lors de la recherche automatique.');
    } finally {
      setAutoRunning(false);
    }
  };

  useEffect(() => {
    if (focusedJob) {
      setSelectedJobId(focusedJob.id);
      setMatchMode('single_job');
    }
  }, [focusedJob]);

  const selectedJob = jobs.find((j) => j.id === selectedJobId) ?? jobs[0] ?? null;

  const toggleWorkMode = (mode: WorkMode) => {
    setDraft((prev) => ({
      ...prev,
      preferredWorkModes: prev.preferredWorkModes.includes(mode)
        ? prev.preferredWorkModes.filter((m) => m !== mode)
        : [...prev.preferredWorkModes, mode],
    }));
  };

  const toggleContract = (ct: ContractType) => {
    setDraft((prev) => ({
      ...prev,
      preferredContracts: prev.preferredContracts.includes(ct)
        ? prev.preferredContracts.filter((c) => c !== ct)
        : [...prev.preferredContracts, ct],
    }));
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveProfile(draft);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleRunCentralMatching = async () => {
    if (!signedIn) {
      onRequireSignIn?.();
      return;
    }
    if (!canUseAdvancedMatching) {
      setCentralError(
        lang === 'fr'
          ? 'Le matching avancé avec les offres d’emploi et entreprises est réservé au Plan Premium (29,99 $/mois).'
          : 'Advanced matching is included in the Premium Plan ($29.99/month).'
      );
      return;
    }
    onSaveProfile(draft);
    setCentralLoading(true);
    setCentralError(null);
    try {
      const res = await computeIntelligenceMatches(draft);
      setCentralMatches(res.matches);
      setCentralCounts(res.counts);
    } catch (err) {
      setCentralError(err instanceof Error ? err.message : 'Central matching failed.');
    } finally {
      setCentralLoading(false);
    }
  };

  const handleRunDeepMatch = async () => {
    if (!selectedJob) return;
    if (!canUseAdvancedMatching) {
      setError(
        lang === 'fr'
          ? 'L’évaluation avancée sur les 9 critères est réservée au Plan Premium (29,99 $/mois).'
          : 'Advanced 9-criteria compatibility evaluation requires the Premium Plan ($29.99/month).'
      );
      return;
    }
    onSaveProfile(draft);
    setLoading(true);
    setError(null);
    try {
      const res = await evaluateSmartMatch({
        profile: draft,
        job: selectedJob,
        lang,
      });
      setMatchReport(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Smart match evaluation failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleAddMatchToCrm = (item: IntelligenceMatchItem) => {
    if (!onCreateCrmApplication) return;
    const isConfirmed = item.classification === 'confirmed_job';
    const followDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    onCreateCrmApplication({
      id: `app_match_${Date.now()}`,
      role: item.title,
      company: item.companyName,
      companyId: item.companyId,
      location: item.location || item.country || 'International',
      type: isConfirmed ? 'Confirmed Job' : 'Spontaneous',
      stage: isConfirmed ? 'Opportunity Identified' : 'Awaiting Authorization',
      dateAdded: new Date().toISOString().slice(0, 10),
      followUpDate: followDate,
      sourceUrl: item.applyUrl || item.proofs[0]?.url || '',
      contactName: item.recommendedContact?.fullName || '',
      contactRole: item.recommendedContact?.roleTitle || '',
      contactChannel: item.recommendedContact?.channel || '',
      approvalStatus: isConfirmed ? 'not_required' : 'pending_user_approval',
      responseReceived: false,
      responseSource: 'none',
      nextAction: isConfirmed
        ? lang === 'fr'
          ? 'Adapter le CV et vérifier l’offre'
          : 'Tailor CV and review offer'
        : lang === 'fr'
          ? 'Autoriser explicitement la candidature spontanée dans le CRM'
          : 'Authorize spontaneous outreach in CRM',
      notes: `[Score ${item.overallScore}/100 · ${item.classification}] ${item.explanation}`,
    });
    onNotify?.(
      lang === 'fr'
        ? `${item.companyName} — ${item.title} ajouté au CRM.`
        : `${item.companyName} — ${item.title} added to CRM.`
    );
  };

  const visibleCentralMatches = centralMatches.filter(
    (m) => tierFilter === 'ALL' || m.classification === tierFilter
  );

  return (
    <div className="space-y-6">
      <section className="bg-white border border-jf-border rounded-xl p-6 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-display text-2xl font-semibold text-jf-navy">
              {lang === 'fr'
                ? 'Moteur Central de Matching Explicable (Offres & Besoins Non Publiés)'
                : 'Central Explainable Matching Engine (Jobs & Unpublished Needs)'}
            </h1>
            <p className="text-sm text-slate-600">
              {lang === 'fr'
                ? 'Reliez votre profil complet (compétences, mobilité, autorisation de travail, langues, secteurs) aux entreprises surveillées, pages carrières et signaux de recrutement avec preuves.'
                : 'Connect your full profile (skills, mobility, work authorization, languages, sectors) to monitored companies, career pages, and hiring signals with verifiable proof.'}
            </p>
          </div>
          <div className="flex items-start gap-2 max-w-md text-xs text-jf-dark bg-jf-ice border border-jf-border rounded-lg p-3">
            <Info className="w-4 h-4 text-jf-blue shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              {lang === 'fr'
                ? 'Transparence : chaque score est explicable, basé sur des éléments vérifiables, et ne constitue jamais une décision automatique.'
                : 'Transparency Standard: every score is explainable, backed by verifiable evidence, and is never used as an automated hiring decision.'}
            </span>
          </div>
        </div>
      </section>

      {/* Profile Completeness + Mandatory vs Optional Status + 8-Dimension Automatic Analysis */}
      <section className="bg-white border border-jf-border rounded-xl p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-jf-blue" />
              <h2 className="text-sm font-semibold text-jf-navy">
                {lang === 'fr'
                  ? 'Complétion du profil professionnel'
                  : 'Professional Profile Completion'}
              </h2>
              <span className="font-mono text-xs font-semibold text-jf-blue">
                {completeness.completionPercent}%
              </span>
              <span className="text-xs text-slate-500">
                ({lang === 'fr' ? 'Obligatoires' : 'Mandatory'}: {completeness.mandatoryFilled}/{completeness.mandatoryTotal} ·{' '}
                {lang === 'fr' ? 'Facultatifs' : 'Optional'}: {completeness.optionalFilled}/{completeness.optionalTotal})
              </span>
            </div>

            <div className="w-full h-2 bg-jf-soft rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  completeness.isMandatoryComplete ? 'bg-emerald-600' : 'bg-jf-blue'
                }`}
                style={{ width: `${completeness.completionPercent}%` }}
              />
            </div>

            {completeness.isMandatoryComplete ? (
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  {lang === 'fr'
                    ? completeness.completionMessageFr
                    : completeness.completionMessageEn}
                </span>
              </div>
            ) : (
              <p className="text-xs text-slate-600">
                {lang === 'fr'
                  ? `Champs obligatoires restants (${completeness.missingMandatoryKeys.length}) : ${completeness.fields
                      .filter((f) => f.required && !f.filled)
                      .map((f) => f.labelFr)
                      .join(', ')}. Les champs facultatifs peuvent être complétés plus tard.`
                  : `Remaining mandatory fields (${completeness.missingMandatoryKeys.length}): ${completeness.fields
                      .filter((f) => f.required && !f.filled)
                      .map((f) => f.labelEn)
                      .join(', ')}. Optional fields can be completed anytime.`}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onOpenOnboarding && (
              <button
                type="button"
                onClick={onOpenOnboarding}
                className="px-3.5 py-2 text-xs font-semibold text-jf-navy bg-jf-ice hover:bg-jf-soft border border-jf-border rounded-lg inline-flex items-center gap-1.5"
              >
                <ClipboardCheck className="w-3.5 h-3.5 text-jf-blue" />
                <span>
                  {lang === 'fr'
                    ? 'Questionnaire complet du profil'
                    : 'Guided Profile Questionnaire'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleRunProfileAnalysis()}
              disabled={analysisLoading}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-jf-navy hover:bg-jf-dark disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5"
            >
              {analysisLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <SlidersHorizontal className="w-3.5 h-3.5 text-jf-sky" />
              )}
              <span>
                {lang === 'fr'
                  ? 'Analyser mon profil (8 axes)'
                  : 'Run 8-Dimension Profile Analysis'}
              </span>
            </button>
          </div>
        </div>

        {analysisError && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {analysisError}
          </div>
        )}

        {analysisReport && (
          <div className="pt-4 border-t border-jf-border space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-jf-navy">
                {lang === 'fr'
                  ? 'Analyse professionnelle automatique — Profil de matching sur 9 critères'
                  : 'Automatic Professional Analysis — 9-Criteria Matching Profile'}
              </div>
              <span className="text-[11px] font-mono text-slate-500">
                {analysisReport.analyzedAt?.slice(0, 16).replace('T', ' ')}
                {analysisReport.aiEnriched ? ' · Premium' : ''}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-jf-ice border border-jf-border space-y-1">
                <div className="font-semibold text-jf-navy">1. CV</div>
                <p className="text-slate-600">{analysisReport.cvAssessment}</p>
              </div>
              <div className="p-3 rounded-lg bg-jf-ice border border-jf-border space-y-1">
                <div className="font-semibold text-jf-navy">2. Expériences</div>
                <p className="text-slate-600">{analysisReport.experienceSummary}</p>
              </div>
              <div className="p-3 rounded-lg bg-jf-ice border border-jf-border space-y-1">
                <div className="font-semibold text-jf-navy">3. Compétences</div>
                <p className="text-slate-600">
                  {analysisReport.identifiedSkills.length > 0
                    ? analysisReport.identifiedSkills.slice(0, 10).join(' · ')
                    : '—'}
                </p>
              </div>
              <div className="p-3 rounded-lg bg-jf-ice border border-jf-border space-y-1">
                <div className="font-semibold text-jf-navy">4. Diplômes & Langues</div>
                <p className="text-slate-600">{analysisReport.educationAndLanguagesSummary}</p>
              </div>
              <div className="p-3 rounded-lg bg-jf-ice border border-jf-border space-y-1">
                <div className="font-semibold text-jf-navy">5. Secteurs compatibles</div>
                <p className="text-slate-600">
                  {analysisReport.compatibleSectors.length > 0
                    ? analysisReport.compatibleSectors.join(' · ')
                    : '—'}
                </p>
              </div>
              <div className="p-3 rounded-lg bg-jf-ice border border-jf-border space-y-1">
                <div className="font-semibold text-jf-navy">6. Mobilité & Autorisations</div>
                <p className="text-slate-600">{analysisReport.mobilityAndAuthorizationAssessment}</p>
              </div>
              <div className="p-3 rounded-lg bg-jf-ice border border-jf-border space-y-1">
                <div className="font-semibold text-jf-navy">7. Préférences & Motivations</div>
                <p className="text-slate-600">{analysisReport.preferencesAndMotivationsSummary}</p>
              </div>
              <div className="p-3 rounded-lg bg-jf-ice border border-jf-border space-y-1">
                <div className="font-semibold text-jf-navy">8. Niveau & Cible</div>
                <p className="text-slate-600">
                  {analysisReport.matchingProfile.targetRole} ({analysisReport.matchingProfile.seniorityLevel})
                </p>
              </div>
            </div>

            {analysisReport.matchingProfile.nineCriteriaWeights?.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                {analysisReport.matchingProfile.nineCriteriaWeights.map((crit, idx) => (
                  <div
                    key={idx}
                    className="px-3 py-2 rounded-lg border border-jf-border bg-white flex items-start justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold text-jf-navy">{crit.criterion}</div>
                      <div className="text-slate-600">{crit.note}</div>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono shrink-0 ${
                        crit.status === 'strong'
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : crit.status === 'partial'
                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                            : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {crit.status === 'strong' ? 'OK' : crit.status === 'partial' ? 'Partiel' : 'À compléter'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Premium Automatic Job Search & Candidatures Control Center */}
      <section className="bg-white border border-jf-border rounded-xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-jf-blue" />
              <h2 className="text-base font-semibold text-jf-navy">
                {lang === 'fr'
                  ? 'Recherche automatique & candidatures automatiques (Plan Premium)'
                  : 'Automatic Job Search & Applications (Premium Plan)'}
              </h2>
              {autoSettings?.enabled && canUseAutoApply && (
                <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                  {lang === 'fr' ? 'Actif' : 'Active'}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600">
              {lang === 'fr'
                ? 'Analyse toutes les offres réellement actives (employeurs directs JOBFOUNDS, ATS intégrés et sources publiques — sans limite artificielle), applique les 9 critères de compatibilité, bloque les doublons et transmet uniquement avec preuve d’envoi réelle.'
                : 'Scans all live active offers (JOBFOUNDS direct employers, ATS boards, and public feeds — no arbitrary cap), enforces 9-criteria matching, prevents duplicates, and transmits only with real delivery proof.'}
            </p>
          </div>
          {!canUseAutoApply && onUpgradePlan && (
            <button
              type="button"
              onClick={onUpgradePlan}
              className="px-4 py-2 text-xs font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap self-start lg:self-center"
            >
              <Crown className="w-3.5 h-3.5 text-jf-sky" />
              <span>
                {lang === 'fr'
                  ? 'Débloquer avec Plan Premium (29,99 $/mois)'
                  : 'Unlock with Premium ($29.99/mo)'}
              </span>
            </button>
          )}
        </div>

        {!canUseAutoApply ? (
          <div className="p-4 rounded-lg bg-jf-ice border border-jf-border text-xs text-jf-dark flex items-center gap-2.5">
            <Lock className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              {lang === 'fr'
                ? 'Votre plan actuel ne donne pas accès aux candidatures automatiques ni au matching avancé. Ce contrôle est appliqué côté serveur. Passez au Plan Premium (29,99 $/mois) pour activer l’automatisation complète.'
                : 'Your current plan does not include automatic applications or advanced matching (enforced server-side). Upgrade to Premium ($29.99/mo) to enable full automation.'}
            </span>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-jf-ice/70 border border-jf-border space-y-3 text-xs">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoDraftConsent}
                  onChange={(e) => setAutoDraftConsent(e.target.checked)}
                  className="mt-0.5 accent-jf-blue"
                />
                <span className="text-jf-navy leading-relaxed">
                  <strong>
                    {lang === 'fr' ? 'Autorisation explicite : ' : 'Explicit consent: '}
                  </strong>
                  {lang === 'fr'
                    ? 'J’autorise JOBFOUNDS à rechercher toutes les offres compatibles avec mon profil et à transmettre mes candidatures sur les canaux directs accessibles (sans jamais inventer de compétences ni envoyer deux fois à la même offre). Les portails employeurs externes nécessitant une saisie manuelle restent honnêtement en statut « En attente d’autorisation ».'
                    : 'I authorize JOBFOUNDS to search all compatible live offers and transmit my applications on accessible direct channels (without fabricating skills or sending duplicates). External employer portals remain honestly queued as Awaiting Authorization.'}
                </span>
              </label>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-jf-border">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoDraftEnabled}
                    onChange={(e) => setAutoDraftEnabled(e.target.checked)}
                    className="accent-jf-blue"
                  />
                  <span className="font-medium text-jf-navy">
                    {lang === 'fr' ? 'Automatisation périodique active' : 'Recurring automation enabled'}
                  </span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoDraftDirect}
                    onChange={(e) => setAutoDraftDirect(e.target.checked)}
                    className="accent-jf-blue"
                  />
                  <span className="text-slate-700">
                    {lang === 'fr' ? 'Employeurs directs JOBFOUNDS' : 'Direct JOBFOUNDS Employers'}
                  </span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoDraftEmail}
                    onChange={(e) => setAutoDraftEmail(e.target.checked)}
                    className="accent-jf-blue"
                  />
                  <span className="text-slate-700">
                    {lang === 'fr'
                      ? `E-mail pro vérifié (${autoResendReady ? 'prêt' : 'Resend requis'})`
                      : `Verified email (${autoResendReady ? 'ready' : 'Resend needed'})`}
                  </span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoDraftPortals}
                    onChange={(e) => setAutoDraftPortals(e.target.checked)}
                    className="accent-jf-blue"
                  />
                  <span className="text-slate-700">
                    {lang === 'fr'
                      ? 'Préparer les portails externes'
                      : 'Queue external portals'}
                  </span>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-jf-border">
                <label className="flex items-center gap-3">
                  <span className="font-medium text-jf-navy">
                    {lang === 'fr' ? 'Seuil minimum de compatibilité :' : 'Minimum match score:'}
                  </span>
                  <input
                    type="range"
                    min={45}
                    max={95}
                    step={5}
                    value={autoDraftMinScore}
                    onChange={(e) => setAutoDraftMinScore(Number(e.target.value))}
                    className="w-32 accent-jf-blue"
                  />
                  <span className="font-mono font-semibold text-jf-blue">{autoDraftMinScore}%</span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSaveAutoApplySettings()}
                    disabled={autoSaving || autoLoading}
                    className="px-3.5 py-2 text-xs font-medium text-jf-navy bg-white border border-jf-border hover:bg-jf-soft rounded-lg disabled:opacity-50"
                  >
                    {autoSaving
                      ? lang === 'fr'
                        ? 'Enregistrement…'
                        : 'Saving…'
                      : lang === 'fr'
                        ? 'Enregistrer les réglages'
                        : 'Save Settings'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRunAutoApplyNow()}
                    disabled={autoRunning || !autoDraftConsent || !completeness.isMandatoryComplete}
                    className="px-4 py-2 text-xs font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5"
                  >
                    {autoRunning ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {lang === 'fr'
                        ? 'Lancer la recherche automatique maintenant'
                        : 'Run Auto-Apply Now'}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {autoError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {autoError}
              </div>
            )}

            {autoRuns.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-jf-navy">
                  {lang === 'fr'
                    ? 'Historique des exécutions automatiques'
                    : 'Recent Auto-Apply Runs'}
                </div>
                <div className="overflow-x-auto border border-jf-border rounded-lg">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-jf-ice border-b border-jf-border text-[11px] text-slate-600">
                        <th className="py-2 px-3">Date</th>
                        <th className="py-2 px-3">{lang === 'fr' ? 'Offres analysées' : 'Scanned'}</th>
                        <th className="py-2 px-3">{lang === 'fr' ? 'Compatibles' : 'Compatible'}</th>
                        <th className="py-2 px-3">{lang === 'fr' ? 'Transmises (preuve)' : 'Transmitted'}</th>
                        <th className="py-2 px-3">{lang === 'fr' ? 'Portails en attente' : 'Manual Portals'}</th>
                        <th className="py-2 px-3">{lang === 'fr' ? 'Doublons évités' : 'Duplicates Blocked'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-jf-border">
                      {autoRuns.slice(0, 5).map((run) => (
                        <tr key={run.id} className="font-mono tabular-nums">
                          <td className="py-2 px-3 text-slate-600">
                            {run.createdAt.slice(0, 16).replace('T', ' ')}
                          </td>
                          <td className="py-2 px-3 text-jf-navy font-semibold">{run.offersScanned}</td>
                          <td className="py-2 px-3 text-jf-blue font-semibold">{run.compatibleFound}</td>
                          <td className="py-2 px-3 text-emerald-700 font-semibold">{run.transmittedCount}</td>
                          <td className="py-2 px-3 text-amber-700">{run.manualRequiredCount}</td>
                          <td className="py-2 px-3 text-slate-600">{run.duplicatesPrevented}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Candidate Profile Editor */}
        <form
          onSubmit={handleSave}
          className="xl:col-span-5 bg-white border border-jf-border rounded-xl p-6 space-y-5"
        >
          <div className="flex items-center justify-between pb-3 border-b border-jf-border">
            <h2 className="text-sm font-semibold text-jf-navy">
              {lang === 'fr'
                ? 'Profil candidat & mobilité internationale'
                : 'Candidate Profile & Global Mobility'}
            </h2>
            {savedNotice && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-jf-blue">
                <Check className="w-3.5 h-3.5" />
                <span>{lang === 'fr' ? 'Enregistré' : 'Saved'}</span>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">
                {lang === 'fr' ? 'Nom complet' : 'Full Name'}
              </span>
              <input
                type="text"
                value={draft.fullName}
                onChange={(e) => setDraft({ ...draft, fullName: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">
                {lang === 'fr' ? 'Années d’expérience' : 'Years Experience'}
              </span>
              <input
                type="number"
                min={0}
                max={45}
                value={draft.yearsExperience}
                onChange={(e) => setDraft({ ...draft, yearsExperience: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-jf-border rounded-lg"
              />
            </label>
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-slate-600">
                {lang === 'fr' ? 'Poste actuel / cible' : 'Current / Target Title'}
              </span>
              <input
                type="text"
                value={draft.currentTitle}
                onChange={(e) => setDraft({ ...draft, currentTitle: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg"
              />
            </label>
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-slate-600">
                {lang === 'fr' ? 'Diplôme principal' : 'Highest Degree'}
              </span>
              <input
                type="text"
                value={draft.highestDegree}
                onChange={(e) => setDraft({ ...draft, highestDegree: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg"
              />
            </label>
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-slate-600">
                {lang === 'fr' ? 'Compétences clés (virgules)' : 'Skills (comma-separated)'}
              </span>
              <input
                type="text"
                value={draft.skills.join(', ')}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    skills: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg"
              />
            </label>
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-slate-600">
                {lang === 'fr' ? 'Secteurs cibles (virgules)' : 'Target Sectors (comma-separated)'}
              </span>
              <input
                type="text"
                value={(draft.targetSectors || []).join(', ')}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    targetSectors: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="FinTech, Énergie, Santé, Cloud…"
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg"
              />
            </label>
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-slate-600">
                {lang === 'fr' ? 'Langues parlées' : 'Languages'}
              </span>
              <input
                type="text"
                value={draft.languages.join(', ')}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    languages: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">
                {lang === 'fr' ? 'Pays de résidence actuel' : 'Current Country'}
              </span>
              <input
                type="text"
                value={draft.originCountry || ''}
                onChange={(e) => setDraft({ ...draft, originCountry: e.target.value })}
                placeholder={lang === 'fr' ? 'Ex. Haïti, France, Canada…' : 'e.g. Haiti, France, Canada…'}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">
                {lang === 'fr' ? 'Pays souhaités' : 'Preferred Countries'}
              </span>
              <input
                type="text"
                value={draft.preferredCountries.join(', ')}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    preferredCountries: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">
                {lang === 'fr' ? 'Villes souhaitées (virgules)' : 'Preferred Cities (comma-separated)'}
              </span>
              <input
                type="text"
                value={(draft.preferredCities || []).join(', ')}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    preferredCities: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                placeholder={lang === 'fr' ? 'Ex. Montréal, Paris, Dakar…' : 'e.g. Montreal, Paris, Dakar…'}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">
                {lang === 'fr' ? 'Prétentions min. (USD/an)' : 'Min Salary (USD/yr)'}
              </span>
              <input
                type="number"
                value={draft.minSalaryAnnualUsd}
                onChange={(e) => setDraft({ ...draft, minSalaryAnnualUsd: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-jf-border rounded-lg"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">
                {lang === 'fr' ? 'Autorisation de travail / Visa' : 'Work Authorization / Visa'}
              </span>
              <input
                type="text"
                value={draft.workAuthorization || ''}
                onChange={(e) => setDraft({ ...draft, workAuthorization: e.target.value })}
                placeholder="Ex. Citoyen UE, Visa requis…"
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">
                {lang === 'fr' ? 'Disponibilité / Préavis' : 'Availability / Notice'}
              </span>
              <input
                type="text"
                value={draft.availability}
                onChange={(e) => setDraft({ ...draft, availability: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-jf-border rounded-lg"
              />
            </label>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-medium text-jf-navy cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(draft.relocationReady)}
              onChange={(e) => setDraft({ ...draft, relocationReady: e.target.checked })}
            />
            <span>
              {lang === 'fr'
                ? 'Mobile à l’international (prêt à relocaliser)'
                : 'Open to international relocation'}
            </span>
          </label>

          <div className="space-y-2">
            <span className="text-xs font-medium text-slate-600 block">
              {lang === 'fr' ? 'Modes de travail acceptés' : 'Preferred Work Modes'}
            </span>
            <div className="flex flex-wrap gap-2">
              {(['Remote', 'Hybrid', 'On-site'] as WorkMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => toggleWorkMode(m)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                    draft.preferredWorkModes.includes(m)
                      ? 'bg-jf-soft border-jf-blue text-jf-navy'
                      : 'bg-white border-jf-border text-slate-600'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <span className="text-xs font-medium text-slate-600 block">
              {lang === 'fr' ? 'Types de contrats souhaités' : 'Preferred Contract Types'}
            </span>
            <div className="flex flex-wrap gap-2">
              {(['Full-time', 'Part-time', 'Contract', 'Internship', 'Freelance'] as ContractType[]).map(
                (ct) => (
                  <button
                    key={ct}
                    type="button"
                    onClick={() => toggleContract(ct)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      draft.preferredContracts.includes(ct)
                        ? 'bg-jf-soft border-jf-blue text-jf-navy'
                        : 'bg-white border-jf-border text-slate-600'
                    }`}
                  >
                    {ct}
                  </button>
                )
              )}
            </div>
          </div>

          <button
            type="submit"
            className="w-full px-4 py-2.5 text-sm font-medium text-white bg-jf-navy hover:bg-jf-dark rounded-lg transition-colors"
          >
            {lang === 'fr' ? 'Enregistrer mon profil' : 'Save Profile Preferences'}
          </button>
        </form>

        {/* Right: Dual-Mode Matching Engine */}
        <div className="xl:col-span-7 bg-white border border-jf-border rounded-xl p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-jf-border">
            <div className="flex items-center gap-1 p-1 bg-jf-ice rounded-lg border border-jf-border">
              <button
                type="button"
                onClick={() => setMatchMode('central')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 ${
                  matchMode === 'central'
                    ? 'bg-jf-navy text-white'
                    : 'text-jf-dark hover:text-jf-navy'
                }`}
              >
                <Database className="w-3.5 h-3.5" />
                <span>
                  {lang === 'fr'
                    ? 'Base Entreprises & Marché Caché'
                    : 'Companies & Hidden Needs'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setMatchMode('single_job')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 ${
                  matchMode === 'single_job'
                    ? 'bg-jf-navy text-white'
                    : 'text-jf-dark hover:text-jf-navy'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>
                  {lang === 'fr' ? 'Analyse 9 critères (1 offre)' : '9-Criteria Breakdown (1 Job)'}
                </span>
              </button>
            </div>

            {matchMode === 'central' && (
              <button
                type="button"
                onClick={canUseAdvancedMatching ? () => void handleRunCentralMatching() : onUpgradePlan}
                disabled={centralLoading}
                className={`px-4 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-2 disabled:opacity-50 ${
                  canUseAdvancedMatching
                    ? 'text-white bg-jf-blue hover:bg-jf-blue-hover'
                    : 'text-jf-navy bg-jf-ice border border-jf-border hover:bg-jf-soft'
                }`}
              >
                {centralLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : canUseAdvancedMatching ? (
                  <Database className="w-3.5 h-3.5" />
                ) : (
                  <Lock className="w-3.5 h-3.5 text-amber-600" />
                )}
                <span>
                  {lang === 'fr'
                    ? canUseAdvancedMatching
                      ? 'Calculer mes correspondances'
                      : 'Matching avancé (Plan Premium)'
                    : canUseAdvancedMatching
                      ? 'Compute Central Matches'
                      : 'Advanced Matching (Premium)'}
                </span>
              </button>
            )}
          </div>

          {/* MODE 1: CENTRAL INTELLIGENCE MATCHING (4-TIER CLASSIFICATION) */}
          {matchMode === 'central' && (
            <div className="space-y-4">
              {centralError && (
                <div role="alert" className="p-4 bg-jf-soft/75 border border-jf-dark/30 rounded-lg text-xs font-medium text-jf-navy">
                  {centralError}
                </div>
              )}

              {centralCounts && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['ALL', lang === 'fr' ? `Tout (${centralCounts.total})` : `All (${centralCounts.total})`],
                      ['confirmed_job', `${lang === 'fr' ? 'Offres confirmées' : 'Confirmed Jobs'} (${centralCounts.confirmedJobs})`],
                      ['confirmed_hiring_need', `${lang === 'fr' ? 'Besoins confirmés' : 'Confirmed Needs'} (${centralCounts.confirmedNeeds})`],
                      ['probable_hiring_signal', `${lang === 'fr' ? 'Signaux probables' : 'Probable Signals'} (${centralCounts.probableSignals})`],
                      ['potential_opportunity', `${lang === 'fr' ? 'Opportunités potentielles' : 'Potential'} (${centralCounts.potentialOpportunities})`],
                    ] as Array<['ALL' | NeedClassification, string]>
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTierFilter(key)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors ${
                        tierFilter === key
                          ? 'bg-jf-navy text-white border-jf-navy'
                          : 'bg-jf-ice text-jf-dark border-jf-border hover:bg-jf-soft'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {centralLoading ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-jf-blue" />
                  <span>
                    {lang === 'fr'
                      ? 'Croisement de votre profil avec la base entreprises, pages carrières et signaux…'
                      : 'Matching your profile against monitored companies, career pages, and signals…'}
                  </span>
                </div>
              ) : visibleCentralMatches.length === 0 ? (
                <div className="p-8 text-center space-y-2 border border-dashed border-jf-border rounded-xl">
                  <p className="text-sm font-semibold text-jf-navy">
                    {centralCounts
                      ? lang === 'fr'
                        ? 'Aucune correspondance dans cette catégorie.'
                        : 'No matches in this tier.'
                      : lang === 'fr'
                        ? 'Lancez le matching central pour analyser toutes les entreprises surveillées'
                        : 'Run central matching to score all monitored companies & opportunities'}
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    {lang === 'fr'
                      ? 'Ajoutez d’abord des entreprises cibles dans « Intelligence Entreprises » si la base est encore vide, puis cliquez sur « Calculer mes correspondances ».'
                      : 'Register target companies in "Company Intelligence" first if the database is empty, then click "Compute Central Matches".'}
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {visibleCentralMatches.map((item) => {
                    const badge = tierBadge(item.classification, lang);
                    const applyHref = safeExternalUrl(item.applyUrl);
                    return (
                      <article
                        key={item.id}
                        className="p-5 border border-jf-border rounded-xl space-y-3 bg-white hover:border-jf-blue/50 transition-colors"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded ${badge.style}`}>
                                {badge.label}
                              </span>
                              <span className="text-xs text-slate-500">
                                {item.companyName} · {item.location || item.country}
                              </span>
                            </div>
                            <h3 className="text-base font-semibold text-jf-navy">{item.title}</h3>
                          </div>
                          <div className="text-left sm:text-right shrink-0">
                            <div className="font-mono text-2xl font-semibold tabular-nums text-jf-blue">
                              {item.overallScore}
                              <span className="text-xs text-slate-400">/100</span>
                            </div>
                          </div>
                        </div>

                        <p className="text-xs text-slate-700 leading-relaxed">{item.explanation}</p>

                        {/* Exact 9-Criteria Official Breakdown */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 text-[11px] font-mono tabular-nums">
                          {[
                            [lang === 'fr' ? '1. Compétences' : '1. Skills', item.breakdown.skills],
                            [lang === 'fr' ? '2. Expérience' : '2. Experience', item.breakdown.experience],
                            [lang === 'fr' ? '3. Formation' : '3. Education', item.breakdown.education],
                            [lang === 'fr' ? '4. Langues' : '4. Languages', item.breakdown.languages],
                            [
                              lang === 'fr' ? '5. Localisation' : '5. Location & Mobility',
                              item.breakdown.locationAndMobility,
                            ],
                            [
                              lang === 'fr' ? '6. Autorisation / Visa' : '6. Work Auth & Visa',
                              item.breakdown.workAuthorization,
                            ],
                            [
                              lang === 'fr' ? '7. Disponibilité' : '7. Availability',
                              item.breakdown.availability,
                            ],
                            [
                              lang === 'fr' ? '8. Salaire' : '8. Salary',
                              item.breakdown.salary,
                            ],
                            [
                              lang === 'fr' ? '9. Fiabilité source' : '9. Source Reliability',
                              item.breakdown.sourceReliability ?? item.breakdown.signalReliability ?? 0,
                            ],
                          ].map(([lbl, val]) => (
                            <div
                              key={String(lbl)}
                              className="px-2.5 py-1.5 rounded-lg bg-jf-ice border border-jf-border flex items-center justify-between"
                            >
                              <span className="text-slate-500 font-sans truncate pr-1">{lbl}</span>
                              <span className="font-semibold text-jf-navy">{val}%</span>
                            </div>
                          ))}
                        </div>

                        {/* Matched / Missing Skills */}
                        {(item.matchedSkills.length > 0 || item.missingSkills.length > 0) && (
                          <div className="flex flex-wrap gap-1.5 text-[11px]">
                            {item.matchedSkills.map((sk) => (
                              <span key={sk} className="px-2 py-0.5 rounded bg-jf-soft text-jf-navy font-medium">
                                ✓ {sk}
                              </span>
                            ))}
                            {item.missingSkills.slice(0, 4).map((sk) => (
                              <span key={sk} className="px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                                Δ {sk}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Recommended Contact & Proofs */}
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-jf-border/70 text-xs">
                          <div className="flex flex-wrap items-center gap-3">
                            {item.recommendedContact && (
                              <span className="inline-flex items-center gap-1.5 text-jf-dark">
                                <UserCheck className="w-3.5 h-3.5 text-jf-blue" />
                                <span>
                                  {item.recommendedContact.fullName} ({item.recommendedContact.roleTitle})
                                </span>
                              </span>
                            )}
                            {item.proofs.slice(0, 2).map((p, idx) => {
                              const href = safeExternalUrl(p.url);
                              return href ? (
                                <a
                                  key={idx}
                                  href={href}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-jf-blue hover:underline inline-flex items-center gap-0.5"
                                >
                                  <span>{p.label}</span>
                                  <ArrowUpRight className="w-3 h-3" />
                                </a>
                              ) : (
                                <span key={idx} className="text-slate-500">
                                  {p.label}
                                </span>
                              );
                            })}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {applyHref && (
                              <a
                                href={applyHref}
                                target="_blank"
                                rel="noreferrer"
                                className="px-2.5 py-1.5 text-xs font-medium text-jf-blue hover:underline inline-flex items-center gap-1"
                              >
                                <span>{lang === 'fr' ? 'Ouvrir' : 'Open'}</span>
                                <ArrowUpRight className="w-3 h-3" />
                              </a>
                            )}
                            {onOpenApplyModal && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenApplyModal({
                                    companyId: item.companyId,
                                    companyName: item.companyName,
                                    roleTitle: item.title,
                                    location: item.location || item.country || 'International',
                                    opportunityType:
                                      item.classification === 'confirmed_job'
                                        ? 'published_job'
                                        : 'hidden_opportunity',
                                    classification: item.classification,
                                    officialUrl: item.applyUrl || item.proofs[0]?.url || '',
                                    sourceName: item.proofs[0]?.label || item.companyName,
                                    inferredSkills: [...item.matchedSkills, ...item.missingSkills],
                                    signalReason:
                                      item.classification !== 'confirmed_job' ? item.explanation : undefined,
                                    recommendedContactName: item.recommendedContact?.fullName,
                                    recommendedContactRole: item.recommendedContact?.roleTitle,
                                    recommendedContactEmail: item.recommendedContact?.corporateEmail,
                                    recommendedContactUrl: item.recommendedContact?.publicUrl,
                                  })
                                }
                                className="px-3 py-1.5 text-xs font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-lg inline-flex items-center gap-1.5"
                              >
                                <Send className="w-3.5 h-3.5" />
                                <span>
                                  {item.classification === 'confirmed_job'
                                    ? lang === 'fr'
                                      ? 'Postuler'
                                      : 'Apply'
                                    : lang === 'fr'
                                      ? 'Candidature spontanée'
                                      : 'Spontaneous Apply'}
                                </span>
                              </button>
                            )}
                            {onCreateCrmApplication && (
                              <button
                                type="button"
                                onClick={() => handleAddMatchToCrm(item)}
                                className="px-3 py-1.5 text-xs font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-lg inline-flex items-center gap-1.5"
                              >
                                <PlusCircle className="w-3.5 h-3.5" />
                                <span>{lang === 'fr' ? 'Ajouter au CRM' : 'Add to CRM'}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* MODE 2: SINGLE JOB 9-CRITERIA AI AUDIT */}
          {matchMode === 'single_job' && (
            <div className="space-y-6">
              <div className="space-y-3">
                <h2 className="text-sm font-semibold text-jf-navy">
                  {lang === 'fr'
                    ? 'Évaluer la compatibilité sur 9 critères avec une offre'
                    : 'Evaluate 9-Criteria Job Compatibility'}
                </h2>
                <div className="flex flex-col sm:flex-row gap-3">
                  <select
                    value={selectedJob?.id ?? ''}
                    onChange={(e) => {
                      setSelectedJobId(e.target.value);
                      setMatchReport(null);
                    }}
                    className="flex-1 px-3 py-2 text-sm border border-jf-border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-jf-blue"
                  >
                    {jobs.length === 0 ? (
                      <option value="">
                        {lang === 'fr'
                          ? 'Aucune offre chargée — lancez une recherche d’emplois'
                          : 'No listings loaded — run a job search first'}
                      </option>
                    ) : (
                      jobs.map((job) => {
                        const base = computeBaselineMatch(draft, job);
                        return (
                          <option key={job.id} value={job.id}>
                            [{base.score}%] {job.company} — {job.title} ({job.city})
                          </option>
                        );
                      })
                    )}
                  </select>
                  <button
                    type="button"
                    onClick={canUseAdvancedMatching ? handleRunDeepMatch : onUpgradePlan}
                    disabled={loading || (canUseAdvancedMatching && !selectedJob)}
                    className={`px-4 py-2 text-sm font-medium rounded-lg transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50 ${
                      canUseAdvancedMatching
                        ? 'text-white bg-jf-blue hover:bg-jf-blue-hover'
                        : 'text-jf-navy bg-jf-ice border border-jf-border hover:bg-jf-soft'
                    }`}
                  >
                    {loading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : canUseAdvancedMatching ? (
                      <SlidersHorizontal className="w-4 h-4" />
                    ) : (
                      <Lock className="w-4 h-4 text-amber-600" />
                    )}
                    <span>
                      {lang === 'fr'
                        ? canUseAdvancedMatching
                          ? 'Analyser (9 critères)'
                          : 'Analyse 9 critères (Premium)'
                        : canUseAdvancedMatching
                          ? 'Explain 9-Criteria Fit'
                          : '9-Criteria Fit (Premium)'}
                    </span>
                  </button>
                </div>
              </div>

              {error && (
                <div role="alert" className="p-4 bg-jf-soft/75 border border-jf-dark/30 rounded-lg text-sm font-medium text-jf-navy">
                  {error}
                </div>
              )}

              {loading ? (
                <div className="space-y-4 py-6 animate-pulse">
                  <div className="h-6 bg-jf-soft rounded w-1/3" />
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <div key={n} className="h-10 bg-jf-ice rounded" />
                  ))}
                </div>
              ) : matchReport ? (
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-jf-border">
                    <div className="space-y-1">
                      <div className="text-xs text-slate-500">
                        {selectedJob?.company} · {selectedJob?.city}, {selectedJob?.country}
                      </div>
                      <h3 className="font-display text-lg font-semibold text-jf-navy">
                        {selectedJob?.title}
                      </h3>
                      <p className="text-sm text-slate-600">{matchReport.summary}</p>
                    </div>
                    <div className="shrink-0 text-left sm:text-right">
                      <div className="text-xs text-slate-500">
                        {lang === 'fr' ? 'Compatibilité explicable' : 'Explainable Match'}
                      </div>
                      <div className="font-mono text-3xl font-semibold tabular-nums text-jf-blue">
                        {matchReport.overallScore}
                        <span className="text-base text-slate-400">/100</span>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {matchReport.dimensions.map((dim, i) => (
                      <div key={i} className="space-y-1.5 pb-3 border-b border-jf-border/60 last:border-0">
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-sm font-semibold text-jf-navy">{dim.name}</span>
                          <span className="font-mono text-xs font-semibold tabular-nums text-jf-dark">
                            {dim.score}/100
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-jf-soft rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              dim.score >= 75
                                ? 'bg-jf-blue'
                                : dim.score >= 50
                                  ? 'bg-jf-dark'
                                  : 'bg-jf-sky'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(0, dim.score))}%` }}
                          />
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">{dim.explanation}</p>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2 border-t border-jf-border text-xs">
                    <div className="space-y-1.5">
                      <div className="font-semibold text-jf-blue">
                        {lang === 'fr' ? 'Points forts alignés' : 'Key Aligned Strengths'}
                      </div>
                      <ul className="space-y-1 text-slate-700">
                        {matchReport.strengths.map((s, i) => (
                          <li key={i}>• {s}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="space-y-1.5">
                      <div className="font-semibold text-jf-dark">
                        {lang === 'fr' ? 'Écarts ou points à clarifier' : 'Gaps & Points to Clarify'}
                      </div>
                      <ul className="space-y-1 text-slate-700">
                        {matchReport.gapsToAddress.map((g, i) => (
                          <li key={i}>• {g}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <p className="text-xs text-slate-500 pt-3 border-t border-jf-border/60">
                    {matchReport.advisoryNotice}
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="text-xs text-slate-500">
                    {lang === 'fr'
                      ? 'Classement indicatif rapide sur les 9 critères officiels — cliquez sur « Analyser (9 critères) » pour l’évaluation détaillée avec explications.'
                      : 'Quick indicative ranking across all 9 official criteria — click "Explain 9-Criteria Fit" for a full detailed breakdown.'}
                  </div>
                  {jobs.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-jf-border rounded-lg">
                      {lang === 'fr'
                        ? 'Aucune offre chargée dans votre session. Ouvrez « Recherche d’Emplois » pour récupérer des offres réelles.'
                        : 'No job listings loaded yet. Open "Global Job Search" to fetch real openings.'}
                    </div>
                  ) : (
                    <div className="divide-y divide-jf-border border border-jf-border rounded-lg">
                      {jobs.map((job) => {
                        const base = computeBaselineMatch(draft, job);
                        const bd = base.breakdown;
                        return (
                          <div
                            key={job.id}
                            className="p-4 space-y-2.5 hover:bg-jf-ice/50"
                          >
                            <div className="flex items-center justify-between gap-4">
                              <div className="min-w-0">
                                <div className="text-sm font-semibold text-jf-navy truncate">
                                  {job.title}
                                </div>
                                <div className="text-xs text-slate-500 mt-0.5">
                                  {job.company} · {job.city}, {job.country} · {lang === 'fr' ? 'Compétences' : 'Skills'}{' '}
                                  <span className="font-mono tabular-nums">{base.skillsRatio}</span>
                                </div>
                              </div>
                              <div className="flex items-center gap-4 shrink-0">
                                <span className="font-mono text-sm font-semibold tabular-nums text-jf-blue">
                                  {base.score}%
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedJobId(job.id);
                                    setMatchReport(null);
                                  }}
                                  className="text-xs font-medium text-jf-dark hover:text-jf-blue hover:underline whitespace-nowrap"
                                >
                                  {lang === 'fr' ? 'Sélectionner' : 'Select'}
                                </button>
                              </div>
                            </div>
                            <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 text-[10px] font-mono tabular-nums">
                              {[
                                [lang === 'fr' ? '1. Compétences' : '1. Skills', bd.skills],
                                [lang === 'fr' ? '2. Expérience' : '2. Experience', bd.experience],
                                [lang === 'fr' ? '3. Formation' : '3. Education', bd.education],
                                [lang === 'fr' ? '4. Langues' : '4. Languages', bd.languages],
                                [lang === 'fr' ? '5. Localisation' : '5. Location', bd.locationAndMobility],
                                [lang === 'fr' ? '6. Visa / Droit' : '6. Work Auth', bd.workAuthorization],
                                [lang === 'fr' ? '7. Disponibilité' : '7. Availability', bd.availability],
                                [lang === 'fr' ? '8. Salaire' : '8. Salary', bd.salary],
                                [lang === 'fr' ? '9. Fiabilité source' : '9. Source', bd.sourceReliability],
                              ].map(([lbl, val]) => (
                                <span
                                  key={String(lbl)}
                                  className="px-2 py-0.5 rounded bg-jf-ice border border-jf-border text-jf-dark flex items-center justify-between gap-1"
                                >
                                  <span className="font-sans text-slate-500 truncate">{lbl}</span>
                                  <span className="font-semibold text-jf-navy">{val}%</span>
                                </span>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
