import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Briefcase,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  FileUp,
  Loader2,
  Lock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { CandidateProfile, CvDocument, Lang } from '../types';
import { hasSubstantiveRegisteredCv } from '../utils/profileCompleteness';
import {
  BillingEntitlements,
  CampaignActivityLogEntry,
  CampaignOpportunityRecord,
  CampaignRecord,
  createCampaignApi,
  deleteCampaignApi,
  fetchCampaignOpportunities,
  fetchJobBoostDashboard,
  JobBoostBadge,
  JobBoostDashboardResponse,
  runCampaignNowApi,
  updateCampaignApi,
  UserExcludedCompanyRecord,
} from '../utils/api';
import { saveCandidateProfileToFirestore } from '../utils/firestoreService';
import type { ApplicationModalTarget } from './ApplicationSubmissionModal';
import { CampaignForm, CampaignFormSubmission } from './CampaignForm';

interface CampaignHubProps {
  lang: Lang;
  profile: CandidateProfile;
  userUid?: string;
  cvVersions?: CvDocument[];
  activeCvId?: string;
  signedIn: boolean;
  entitlements: BillingEntitlements | null;
  openCreateSignal?: number;
  refreshSignal?: number;
  onSaveProfile?: (nextProfile: CandidateProfile) => Promise<void> | void;
  onRequireSignIn: () => void;
  onUpgradePlan: () => void;
  onOpenCvImport?: () => void;
  onOpenApplyModal?: (target: ApplicationModalTarget) => void;
  onNotify: (msg: string) => void;
  onRefreshApplications?: () => void;
}

function formatDateTime(iso: string | null | undefined, isFr: boolean): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ');
  return d.toLocaleString(isFr ? 'fr-FR' : 'en-US', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function renderBadgeIcon(badgeId: string, unlocked: boolean) {
  const cls = `text-[19px] leading-none select-none transition-all ${
    unlocked ? '' : 'grayscale opacity-50'
  }`;
  switch (badgeId) {
    case 'first_send':
      return <span aria-hidden="true" className={cls}>✉️</span>;
    case 'fifty_sends':
      return <span aria-hidden="true" className={cls}>🔥</span>;
    case 'hundred_sends':
      return <span aria-hidden="true" className={cls}>🎯</span>;
    case 'first_open':
      return <span aria-hidden="true" className={cls}>👀</span>;
    case 'three_campaigns':
      return <span aria-hidden="true" className={cls}>🚀</span>;
    case 'thousand_sends':
      return <span aria-hidden="true" className={cls}>🏆</span>;
    default:
      return <span aria-hidden="true" className={cls}>🏆</span>;
  }
}

export function CampaignHub({
  lang,
  profile,
  userUid = '',
  cvVersions = [],
  activeCvId = '',
  signedIn,
  entitlements,
  openCreateSignal = 0,
  refreshSignal = 0,
  onSaveProfile,
  onRequireSignIn,
  onUpgradePlan,
  onOpenCvImport,
  onOpenApplyModal,
  onNotify,
  onRefreshApplications,
}: CampaignHubProps) {
  const isFr = lang === 'fr';
  const realCvVersions = useMemo(
    () => cvVersions.filter((cv) => hasSubstantiveRegisteredCv(cv)),
    [cvVersions]
  );
  const hasRegisteredCv = realCvVersions.length > 0;
  const effectiveActiveCvId = useMemo(
    () =>
      realCvVersions.some((cv) => cv.id === activeCvId)
        ? activeCvId
        : realCvVersions[0]?.id || '',
    [realCvVersions, activeCvId]
  );

  const [dashboard, setDashboard] = useState<JobBoostDashboardResponse | null>(null);
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>([]);
  const [exclusions, setExclusions] = useState<UserExcludedCompanyRecord[]>([]);
  const [liveEntitlements, setLiveEntitlements] = useState<BillingEntitlements | null>(entitlements);

  const [loading, setLoading] = useState(false);
  const [runningCampaignId, setRunningCampaignId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<CampaignRecord | null>(null);

  // Count-only Premium Lock Screen shown after a non-Premium campaign run
  const [premiumGateView, setPremiumGateView] = useState<{
    campaignId: string;
    campaignName: string;
    totalFound: number;
  } | null>(null);

  const [activityCampaignFilter, setActivityCampaignFilter] = useState<string>('all');
  const [expandedCampaignId, setExpandedCampaignId] = useState<string | null>(null);
  const [campaignOppsById, setCampaignOppsById] = useState<Record<string, CampaignOpportunityRecord[]>>({});
  const [loadingOppsForId, setLoadingOppsForId] = useState<string | null>(null);
  const [copiedAnswerKey, setCopiedAnswerKey] = useState<string | null>(null);

  const effectiveEntitlements = liveEntitlements || entitlements;
  const canUseAutoCampaign = Boolean(effectiveEntitlements?.isPremium || effectiveEntitlements?.isAdmin);
  const canViewCampaignOpps = Boolean(
    effectiveEntitlements?.isStarterOrAbove || effectiveEntitlements?.isAdmin
  );
  const queuedPacedCount = dashboard?.pacing?.queuedCount || 0;
  const nextScheduledSendAt = dashboard?.pacing?.nextScheduledSendAt || null;
  const perCampaignQueued = dashboard?.pacing?.perCampaignQueued || {};

  const loadDashboardData = useCallback(async () => {
    if (!signedIn) return;
    setLoading(true);
    setErrorBanner(null);
    try {
      const data = await fetchJobBoostDashboard();
      setDashboard(data);
      setCampaigns(data.campaigns || []);
      setExclusions(data.exclusions || []);
      if (data.entitlements) setLiveEntitlements(data.entitlements);
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Impossible de charger les données.'
            : 'Unable to load dashboard data.'
      );
    } finally {
      setLoading(false);
    }
  }, [signedIn, isFr]);

  useEffect(() => {
    void loadDashboardData();
  }, [loadDashboardData]);

  useEffect(() => {
    if (openCreateSignal > 0 && signedIn) {
      if (!hasRegisteredCv) {
        setFormOpen(false);
        return;
      }
      setEditingCampaign(null);
      setFormOpen(true);
    }
  }, [openCreateSignal, signedIn, hasRegisteredCv]);

  useEffect(() => {
    if (!hasRegisteredCv && formOpen) {
      setFormOpen(false);
      setEditingCampaign(null);
    }
  }, [hasRegisteredCv, formOpen]);

  useEffect(() => {
    if (refreshSignal > 0 && signedIn) {
      void loadDashboardData();
    }
  }, [refreshSignal, signedIn, loadDashboardData]);

  // Politely refresh dashboard every 20s while paced applications are queued so progress updates live
  useEffect(() => {
    if (!signedIn || queuedPacedCount <= 0) return;
    const timer = window.setInterval(() => {
      void loadDashboardData();
      if (expandedCampaignId) {
        fetchCampaignOpportunities(expandedCampaignId, { limit: 30 })
          .then((res) => {
            setCampaignOppsById((prev) => ({ ...prev, [expandedCampaignId]: res.opportunities || [] }));
          })
          .catch(() => {});
      }
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [signedIn, queuedPacedCount, loadDashboardData, expandedCampaignId]);

  const handleToggleExpandCampaign = async (campaignId: string) => {
    if (!canViewCampaignOpps) return;
    if (expandedCampaignId === campaignId) {
      setExpandedCampaignId(null);
      return;
    }
    setExpandedCampaignId(campaignId);
    setLoadingOppsForId(campaignId);
    try {
      const res = await fetchCampaignOpportunities(campaignId, { limit: 30 });
      setCampaignOppsById((prev) => ({ ...prev, [campaignId]: res.opportunities || [] }));
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Impossible de charger les offres de cette campagne.'
            : 'Unable to load offers for this campaign.'
      );
    } finally {
      setLoadingOppsForId(null);
    }
  };

  const handleCopyAnswer = (key: string, text: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedAnswerKey(key);
    window.setTimeout(() => setCopiedAnswerKey((prev) => (prev === key ? null : prev)), 1800);
  };

  const handleOpenCreateForm = () => {
    if (!signedIn) {
      onRequireSignIn();
      return;
    }
    if (!canViewCampaignOpps) {
      setErrorBanner(
        isFr
          ? 'Votre compte est sur le Plan Gratuit. Passez au Plan Professionnel (15,00 $/mois) ou Plan Premium (29,99 $/mois) pour créer et lancer une campagne Job-Boost.'
          : 'Your account is on the Free Plan. Upgrade to Professional ($15/mo) or Premium ($29.99/mo) to create and launch Job-Boost campaigns.'
      );
      onUpgradePlan();
      return;
    }
    if (!hasRegisteredCv) {
      onOpenCvImport?.();
      return;
    }
    setEditingCampaign(null);
    setFormOpen(true);
  };

  const handleOpenEditForm = (campaign: CampaignRecord) => {
    if (!canViewCampaignOpps) {
      onUpgradePlan();
      return;
    }
    if (!hasRegisteredCv) {
      onOpenCvImport?.();
      return;
    }
    setEditingCampaign(campaign);
    setFormOpen(true);
  };

  const handleRunCampaign = async (campaignId: string) => {
    if (!canViewCampaignOpps) {
      setErrorBanner(
        isFr
          ? 'Votre compte est sur le Plan Gratuit. Passez au Plan Professionnel ou Plan Premium pour lancer une campagne Job-Boost.'
          : 'Your account is on the Free Plan. Upgrade to Professional or Premium to launch a Job-Boost campaign.'
      );
      onUpgradePlan();
      return;
    }
    if (!hasRegisteredCv) {
      setErrorBanner(
        isFr
          ? 'Importez d’abord votre CV dans CV Boost avant de lancer une campagne.'
          : 'Import your CV in CV Boost first before launching a campaign.'
      );
      return;
    }
    setRunningCampaignId(campaignId);
    setErrorBanner(null);
    try {
      const res = await runCampaignNowApi(campaignId, true);
      const totalFound =
        typeof res.totalFound === 'number'
          ? res.totalFound
          : Math.max(res.campaign.stats?.offersDiscovered || 0, res.opportunities.length);
      const sentCount = typeof res.sentCount === 'number' ? res.sentCount : res.run?.sentCount || 0;

      setCampaigns((prev) => prev.map((c) => (c.id === res.campaign.id ? res.campaign : c)));
      await loadDashboardData();
      onRefreshApplications?.();

      if (res.premiumRequired || !canViewCampaignOpps) {
        setPremiumGateView({
          campaignId: res.campaign.id,
          campaignName: res.campaign.name,
          totalFound,
        });
      } else {
        setPremiumGateView(null);
        const queuedNow = typeof (res as any).queuedPacedCount === 'number' ? (res as any).queuedPacedCount : 0;
        if (expandedCampaignId === campaignId) {
          fetchCampaignOpportunities(campaignId, { limit: 30 })
            .then((oppRes) => {
              setCampaignOppsById((prev) => ({ ...prev, [campaignId]: oppRes.opportunities || [] }));
            })
            .catch(() => {});
        }
        onNotify(
          canUseAutoCampaign
            ? isFr
              ? queuedNow > 0
                ? `${sentCount} traitée(s) · ${queuedNow} programmée(s) toutes les 2 min en arrière-plan (continue même téléphone fermé)`
                : `${sentCount} envoyé(s) · ${totalFound} offre(s)`
              : queuedNow > 0
                ? `${sentCount} processed · ${queuedNow} scheduled every 2 min in the background (runs even if you close your phone)`
                : `${sentCount} sent · ${totalFound} offer(s)`
            : isFr
              ? `${totalFound} offre(s) trouvée(s) — ouvrez la campagne pour consulter et postuler manuellement.`
              : `${totalFound} offer(s) found — open the campaign to review and apply manually.`
        );
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Échec lors du lancement.'
            : 'Failed to run campaign.'
      );
    } finally {
      setRunningCampaignId(null);
    }
  };

  const handleSubmitForm = async (
    submission: CampaignFormSubmission,
    launchImmediately: boolean
  ) => {
    setBusyAction('save_campaign');
    setErrorBanner(null);
    try {
      // 1. Persist updated candidate professional profile to Firestore
      if (onSaveProfile) {
        await onSaveProfile(submission.profileUpdate);
      } else if (userUid) {
        await saveCandidateProfileToFirestore(userUid, submission.profileUpdate);
      }

      // 2. Create or update the Job-Boost campaign
      let savedCampaign: CampaignRecord;
      if (editingCampaign) {
        const res = await updateCampaignApi(editingCampaign.id, submission.campaignPayload);
        savedCampaign = res.campaign;
        setExclusions(res.exclusions || []);
      } else {
        const res = await createCampaignApi(submission.campaignPayload);
        savedCampaign = res.campaign;
        setExclusions(res.exclusions || []);
      }

      setFormOpen(false);
      setEditingCampaign(null);
      await loadDashboardData();

      if (launchImmediately) {
        await handleRunCampaign(savedCampaign.id);
      } else {
        onNotify(
          isFr
            ? `Profil mis à jour et campagne « ${savedCampaign.name} » enregistrée.`
            : `Profile updated and campaign "${savedCampaign.name}" saved.`
        );
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Impossible d’enregistrer votre profil ou la campagne.'
            : 'Unable to save your profile or campaign.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleCampaignStatus = async (campaign: CampaignRecord) => {
    const nextStatus = campaign.status === 'active' ? 'paused' : 'active';
    setBusyAction(`toggle_${campaign.id}`);
    setErrorBanner(null);
    try {
      await updateCampaignApi(campaign.id, { status: nextStatus });
      await loadDashboardData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Erreur de mise à jour.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteCampaign = async (campaign: CampaignRecord) => {
    setBusyAction(`delete_${campaign.id}`);
    setErrorBanner(null);
    try {
      await deleteCampaignApi(campaign.id);
      await loadDashboardData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Erreur lors de la suppression.');
    } finally {
      setBusyAction(null);
    }
  };

  const filteredActivityLog = useMemo<CampaignActivityLogEntry[]>(() => {
    const allLogs = dashboard?.activityLog || [];
    if (activityCampaignFilter === 'all') return allLogs;
    return allLogs.filter((entry) => entry.campaignId === activityCampaignFilter);
  }, [dashboard?.activityLog, activityCampaignFilter]);

  const campaignStatusText = (st: CampaignRecord['status']) => {
    if (st === 'active') return isFr ? 'Active' : 'Active';
    if (st === 'paused') return isFr ? 'En pause' : 'Paused';
    if (st === 'completed') return isFr ? 'Terminée' : 'Completed';
    return isFr ? 'Brouillon' : 'Draft';
  };

  const metrics = dashboard?.metrics || {
    thisMonth: 0,
    thisMonthRuns: 0,
    thisMonthSent: 0,
    thisMonthDiscovered: 0,
    sent: 0,
    opened: 0,
    activeCampaigns: 0,
    totalCampaigns: 0,
    totalOpportunities: 0,
    repliesReceived: 0,
    interviewsCount: 0,
    offersCount: 0,
    monthKey: new Date().toISOString().slice(0, 7),
  };

  const defaultEmptyBadges: JobBoostBadge[] = [
    { id: 'first_send', titleFr: 'Premier envoi', titleEn: 'First send', descriptionFr: '', descriptionEn: '', unlocked: false, current: 0, target: 1, unlockedAt: null },
    { id: 'fifty_sends', titleFr: '50 envois', titleEn: '50 sends', descriptionFr: '', descriptionEn: '', unlocked: false, current: 0, target: 50, unlockedAt: null },
    { id: 'hundred_sends', titleFr: '100 envois', titleEn: '100 sends', descriptionFr: '', descriptionEn: '', unlocked: false, current: 0, target: 100, unlockedAt: null },
    { id: 'first_open', titleFr: '1ère ouverture', titleEn: '1st open', descriptionFr: '', descriptionEn: '', unlocked: false, current: 0, target: 1, unlockedAt: null },
    { id: 'three_campaigns', titleFr: '3 campagnes', titleEn: '3 campaigns', descriptionFr: '', descriptionEn: '', unlocked: false, current: 0, target: 3, unlockedAt: null },
    { id: 'thousand_sends', titleFr: '1 000 envois', titleEn: '1,000 sends', descriptionFr: '', descriptionEn: '', unlocked: false, current: 0, target: 1000, unlockedAt: null },
  ];

  const badges: JobBoostBadge[] =
    dashboard?.badges && dashboard.badges.length > 0 ? dashboard.badges : defaultEmptyBadges;
  const unlockedBadgesCount = badges.filter((b) => b.unlocked).length;

  if (!signedIn) {
    return (
      <div className="bg-white border border-jf-border rounded-3xl p-10 text-center space-y-4 shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-jf-soft border border-jf-sky flex items-center justify-center mx-auto">
          <Briefcase className="w-5 h-5 text-jf-blue" />
        </div>
        <div className="space-y-1 max-w-md mx-auto">
          <p className="text-[11px] font-bold tracking-[0.14em] text-jf-blue uppercase">
            JOB-BOOST
          </p>
          <h2 className="text-xl font-extrabold text-jf-navy">
            {isFr ? 'Job-Boost' : 'Job-Boost'}
          </h2>
        </div>
        <button
          type="button"
          onClick={onRequireSignIn}
          className="px-5 py-2.5 text-sm font-semibold text-white gop-grad-btn rounded-xl cursor-pointer"
        >
          {isFr ? 'Se connecter' : 'Sign in'}
        </button>
      </div>
    );
  }

  // Strict prerequisite gate: a real imported CV is required before creating or launching campaigns
  if (!hasRegisteredCv) {
    return (
      <section className="max-w-xl mx-auto py-8 sm:py-14">
        <div className="bg-white border border-jf-border rounded-3xl p-8 sm:p-10 text-center space-y-5 shadow-[0_12px_32px_-20px_rgba(11,18,32,0.12)]">
          <div className="w-12 h-12 rounded-2xl bg-jf-soft border border-jf-sky flex items-center justify-center mx-auto">
            <FileUp className="w-5 h-5 text-jf-blue" />
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-jf-blue">
              JOB-BOOST
            </p>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-jf-navy tracking-tight">
              {isFr
                ? 'Importez votre CV pour lancer une campagne'
                : 'Import your CV to launch a campaign'}
            </h1>
            <p className="text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
              {isFr
                ? 'Chaque campagne analyse vos compétences, votre métier et votre expérience enregistrés dans votre CV afin de cibler les offres correspondantes.'
                : 'Each campaign analyzes the skills, role, and experience saved from your CV to match relevant opportunities.'}
            </p>
          </div>

          <div className="pt-1">
            <button
              type="button"
              onClick={() => onOpenCvImport?.()}
              className="px-6 py-3 text-sm font-semibold text-white gop-grad-btn rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <FileUp className="w-4 h-4 shrink-0" />
              <span>{isFr ? 'Importer mon CV' : 'Import my CV'}</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  // Focused multi-step campaign creation / edit form
  if (formOpen) {
    return (
      <div className="space-y-4">
        {errorBanner && (
          <div className="max-w-4xl mx-auto p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between gap-3">
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="text-rose-700 hover:text-rose-900 cursor-pointer"
              aria-label="Fermer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        <CampaignForm
          key={editingCampaign?.id || 'create_new_campaign'}
          lang={lang}
          profile={profile}
          cvVersions={realCvVersions}
          activeCvId={effectiveActiveCvId}
          globalExclusions={exclusions}
          editingCampaign={editingCampaign}
          canUseAutoCampaign={canUseAutoCampaign}
          submitting={busyAction === 'save_campaign'}
          onCancel={() => {
            setFormOpen(false);
            setEditingCampaign(null);
          }}
          onSubmit={handleSubmitForm}
        />
      </div>
    );
  }

  // Count-only Upgrade Lock Screen for Free accounts
  if (premiumGateView && !canViewCampaignOpps) {
    const count = premiumGateView.totalFound;
    return (
      <section className="max-w-xl mx-auto py-8 sm:py-14 space-y-6">
        <button
          type="button"
          onClick={() => setPremiumGateView(null)}
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 hover:text-jf-navy transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{isFr ? 'Retour' : 'Back'}</span>
        </button>

        <div className="bg-white border border-jf-border rounded-3xl p-8 sm:p-12 text-center shadow-[0_16px_40px_-20px_rgba(11,18,32,0.14)] space-y-6">
          <div className="w-14 h-14 rounded-2xl bg-jf-soft border border-jf-sky flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6 text-jf-blue" />
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-jf-blue">
              {premiumGateView.campaignName}
            </p>
            <p className="font-display text-5xl sm:text-6xl font-extrabold text-jf-navy tabular-nums tracking-tight leading-none pt-1">
              {count}
            </p>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-jf-navy">
              {isFr
                ? count > 1
                  ? 'offres disponibles'
                  : 'offre disponible'
                : count === 1
                  ? 'offer available'
                  : 'offers available'}
            </h2>
          </div>

          <p className="text-sm text-slate-600 max-w-sm mx-auto">
            {isFr
              ? 'Passez à Premium pour activer l’envoi encadré sur canaux directs et la préparation automatique de vos formulaires.'
              : 'Upgrade to Premium to unlock controlled sending on direct channels and automated form preparation.'}
          </p>

          <div className="pt-2">
            <button
              type="button"
              onClick={onUpgradePlan}
              className="w-full sm:w-auto px-8 py-3.5 text-sm font-bold text-white gop-grad-btn rounded-2xl inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>{isFr ? 'Passer à Premium' : 'Upgrade to Premium'}</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  const activePlanLabel =
    effectiveEntitlements?.effectivePlanId === 'candidate_premium'
      ? isFr
        ? 'Plan Premium'
        : 'Premium Plan'
      : effectiveEntitlements?.effectivePlanId === 'candidate_starter'
        ? isFr
          ? 'Plan Professionnel'
          : 'Professional Plan'
        : isFr
          ? 'Plan Gratuit'
          : 'Free Plan';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[11px] font-bold tracking-[0.14em] text-jf-blue uppercase">
              JOB-BOOST
            </p>
            <button
              type="button"
              onClick={onUpgradePlan}
              className={`px-2.5 py-0.5 rounded-md text-[11px] font-semibold border cursor-pointer whitespace-nowrap ${
                effectiveEntitlements?.effectivePlanId === 'candidate_premium'
                  ? 'bg-jf-navy text-white border-jf-navy'
                  : effectiveEntitlements?.effectivePlanId === 'candidate_starter'
                    ? 'bg-jf-soft text-jf-blue border-jf-sky'
                    : 'bg-white text-slate-700 border-jf-border hover:border-jf-blue'
              }`}
            >
              {activePlanLabel}
              {effectiveEntitlements?.isAdmin ? ' · Admin' : ''}
            </button>
          </div>
          <h1 className="font-display text-2xl sm:text-[32px] font-bold text-jf-navy tracking-tight mt-0.5">
            {isFr ? 'Mes campagnes Job-Boost' : 'My Job-Boost Campaigns'}
          </h1>
        </div>

        {canViewCampaignOpps ? (
          <button
            type="button"
            onClick={handleOpenCreateForm}
            className="px-5 py-3 text-sm font-semibold text-white gop-grad-btn rounded-2xl inline-flex items-center justify-center gap-2.5 cursor-pointer self-start sm:self-auto whitespace-nowrap"
          >
            <span className="w-5 h-5 rounded-full bg-white/20 text-white inline-flex items-center justify-center shrink-0">
              <Plus className="w-3.5 h-3.5 stroke-[2.75]" />
            </span>
            <span>{isFr ? 'Créer une campagne' : 'Create campaign'}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onUpgradePlan}
            className="px-5 py-3 text-sm font-semibold text-white gop-grad-btn rounded-2xl inline-flex items-center justify-center gap-2 cursor-pointer self-start sm:self-auto whitespace-nowrap"
          >
            <Lock className="w-4 h-4 shrink-0" />
            <span>{isFr ? 'Débloquer Job-Boost (Pro / Premium)' : 'Unlock Job-Boost (Pro / Premium)'}</span>
          </button>
        )}
      </div>

      {/* Explicit Free Plan Restriction Banner */}
      {!canViewCampaignOpps && (
        <div className="p-5 rounded-2xl bg-white border border-jf-border shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-jf-soft border border-jf-sky flex items-center justify-center shrink-0 text-jf-blue">
              <Lock className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-bold text-jf-navy">
                {isFr
                  ? 'Votre compte est actuellement sur le Plan Gratuit'
                  : 'Your account is currently on the Free Plan'}
              </p>
              <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
                {isFr
                  ? 'Le Plan Gratuit inclut 5 candidatures manuelles/mois dans le Job Board, 3 générations CV et 3 simulations d’entretien. Les campagnes Job-Boost sont activées dès le Plan Professionnel (15,00 $/mois · jusqu’à 3 campagnes) et l’envoi encadré automatique sur le Plan Premium (29,99 $/mois · jusqu’à 10 campagnes).'
                  : 'The Free Plan includes 5 manual Job Board applications/month, 3 CV generations, and 3 interview simulations. Job-Boost campaigns unlock on the Professional Plan ($15/mo · up to 3 campaigns) and controlled auto-apply unlocks on the Premium Plan ($29.99/mo · up to 10 campaigns).'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onUpgradePlan}
            className="px-4 py-2.5 text-xs font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-xl cursor-pointer whitespace-nowrap shrink-0 self-start md:self-center"
          >
            {isFr ? 'Voir les forfaits' : 'View plans'}
          </button>
        </div>
      )}

      {errorBanner && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between gap-3">
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-rose-700 hover:text-rose-900 cursor-pointer"
            aria-label="Fermer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Calm Human-Paced Sending Queue Banner */}
      {queuedPacedCount > 0 && (
        <div className="p-4 rounded-2xl bg-sky-50/90 border border-sky-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-white border border-sky-200 flex items-center justify-center shrink-0 text-jf-blue">
              <Clock className="w-4 h-4" />
            </div>
            <div className="space-y-0.5">
              <p className="text-xs font-bold text-jf-navy">
                {isFr
                  ? `Envoi progressif actif : ${queuedPacedCount} candidature(s) programmée(s)`
                  : `Paced sending active: ${queuedPacedCount} application(s) scheduled`}
              </p>
              <p className="text-[11px] text-slate-600">
                {isFr
                  ? `JOBFOUNDS inspecte chaque offre, prépare vos réponses au formulaire, transmet 1 candidature toutes les 2 à 3 minutes sur les canaux directs vérifiés (max 1 par entreprise) et prépare en 1 clic les portails protégés par compte ou CAPTCHA.${
                      nextScheduledSendAt ? ` Prochain traitement vers ${formatDateTime(nextScheduledSendAt, true)}.` : ''
                    }`
                  : `JOBFOUNDS inspects each offer, prepares your form answers, sends 1 application every 2–3 minutes on verified direct channels (max 1 per company), and stages login/CAPTCHA-protected portals for 1-click submission.${
                      nextScheduledSendAt ? ` Next step around ${formatDateTime(nextScheduledSendAt, false)}.` : ''
                    }`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadDashboardData()}
            className="px-3 py-1.5 text-[11px] font-semibold text-jf-blue bg-white border border-sky-200 hover:border-jf-blue rounded-lg inline-flex items-center gap-1.5 self-start sm:self-center shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            <span>{isFr ? 'Actualiser' : 'Refresh'}</span>
          </button>
        </div>
      )}

      {/* 1–3. Primary Real Numeric Stat Cards: CE MOIS-CI · ENVOYÉS · OUVERTS */}
      <section aria-label={isFr ? 'Statistiques Job-Boost' : 'Job-Boost statistics'}>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* CE MOIS-CI */}
          <div className="bg-white border border-jf-border rounded-2xl p-6 flex flex-col justify-between min-h-[154px] shadow-[0_2px_8px_rgba(11,18,32,0.03)]">
            <div className="w-11 h-11 rounded-2xl bg-jf-ice border border-jf-border flex items-center justify-center">
              <span aria-hidden="true" className="text-[22px] leading-none select-none">
                🎯
              </span>
            </div>
            <div className="mt-5">
              <p className="text-[11px] font-semibold tracking-[0.12em] text-slate-500 uppercase">
                {isFr ? 'CE MOIS-CI' : 'THIS MONTH'}
              </p>
              <p className="text-3xl font-extrabold text-jf-navy tabular-nums mt-1 leading-none">
                {metrics.thisMonth}
              </p>
            </div>
          </div>

          {/* ENVOYÉS */}
          <div className="bg-jf-soft border border-jf-sky rounded-2xl p-6 flex flex-col justify-between min-h-[154px]">
            <div className="w-11 h-11 rounded-2xl bg-white shadow-[0_1px_3px_rgba(11,18,32,0.06)] flex items-center justify-center">
              <span aria-hidden="true" className="text-[22px] leading-none select-none">
                📬
              </span>
            </div>
            <div className="mt-5">
              <p className="text-[11px] font-semibold tracking-[0.12em] text-jf-blue uppercase">
                {isFr ? 'ENVOYÉS' : 'SENT'}
              </p>
              <p className="text-3xl font-extrabold text-jf-navy tabular-nums mt-1 leading-none">
                {metrics.sent}
              </p>
            </div>
          </div>

          {/* OUVERTS */}
          <div className="bg-gradient-to-br from-[#2563EB] to-[#4F46E5] border border-[#2563EB] rounded-2xl p-6 flex flex-col justify-between min-h-[154px] shadow-[0_10px_28px_-12px_rgba(37,99,235,0.55)]">
            <div className="w-11 h-11 rounded-2xl bg-white shadow-[0_1px_3px_rgba(11,18,32,0.12)] flex items-center justify-center">
              <span aria-hidden="true" className="text-[22px] leading-none select-none">
                👀
              </span>
            </div>
            <div className="mt-5">
              <p className="text-[11px] font-semibold tracking-[0.12em] text-white/80 uppercase">
                {isFr ? 'OUVERTS' : 'OPENED'}
              </p>
              <p className="text-3xl font-extrabold text-white tabular-nums mt-1 leading-none">
                {metrics.opened}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 4. MES BADGES · X/6 */}
      <section
        aria-label={isFr ? 'Mes badges' : 'My badges'}
        className="bg-white border border-jf-border rounded-2xl px-6 py-5 shadow-[0_2px_8px_rgba(11,18,32,0.03)]"
      >
        <div className="flex flex-col lg:flex-row lg:items-center gap-6">
          <div className="inline-flex items-center gap-2 shrink-0">
            <span className="w-2 h-2 rounded-full bg-jf-blue" />
            <span className="text-[11px] font-bold tracking-[0.09em] text-jf-navy uppercase tabular-nums">
              {isFr ? 'MES BADGES' : 'MY BADGES'} · {unlockedBadgesCount}/{badges.length}
            </span>
          </div>

          <div className="relative flex-1 overflow-x-auto pb-1 lg:pb-0">
            <div className="relative min-w-[540px] px-2">
              <div
                aria-hidden="true"
                className="absolute left-6 right-6 top-[22px] border-t-2 border-dashed border-blue-300"
              />

              <div className="relative grid grid-cols-6 gap-2">
                {badges.map((badge) => (
                  <div
                    key={badge.id}
                    className="flex flex-col items-center text-center gap-1.5"
                  >
                    <div
                      className={`w-11 h-11 rounded-full flex items-center justify-center transition-all ${
                        badge.unlocked
                          ? 'bg-jf-blue text-white ring-4 ring-jf-blue/20 shadow-xs'
                          : 'bg-jf-ice border border-jf-border text-slate-400'
                      }`}
                    >
                      {renderBadgeIcon(badge.id, badge.unlocked)}
                    </div>
                    <span
                      className={`text-xs leading-tight ${
                        badge.unlocked
                          ? 'font-bold text-jf-navy'
                          : 'font-medium text-slate-500'
                      }`}
                    >
                      {isFr ? badge.titleFr : badge.titleEn}
                    </span>
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {Math.min(badge.current, badge.target)}/{badge.target}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5 & 6. Two-Column Layout: Left MES CAMPAGNES · Right Journal d'activité */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* 5. MES CAMPAGNES */}
        <section className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="inline-flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-jf-navy" />
              <h2 className="text-[11px] font-bold tracking-[0.09em] text-jf-navy uppercase tabular-nums">
                {isFr ? 'MES CAMPAGNES' : 'MY CAMPAIGNS'} · {campaigns.length}
              </h2>
            </div>

            <button
              type="button"
              onClick={() => void loadDashboardData()}
              disabled={loading}
              className="text-slate-500 hover:text-jf-navy inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              aria-label={isFr ? 'Actualiser' : 'Refresh'}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {loading && campaigns.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-slate-500" />
              <span>{isFr ? 'Chargement...' : 'Loading...'}</span>
            </div>
          ) : campaigns.length === 0 ? (
            <div className="bg-white border border-jf-border rounded-2xl p-8 text-center">
              <p className="text-sm text-slate-500">
                {isFr ? '0 campagne' : '0 campaigns'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {campaigns.map((cmp) => {
                const isRunning = runningCampaignId === cmp.id;
                const offersCount = cmp.stats?.offersDiscovered || 0;
                const sentCount = cmp.stats?.sentCount || 0;
                const openedCount = cmp.stats?.openedCount || 0;

                return (
                  <div
                    key={cmp.id}
                    onClick={() => {
                      if (!canViewCampaignOpps && offersCount > 0) {
                        setPremiumGateView({
                          campaignId: cmp.id,
                          campaignName: cmp.name,
                          totalFound: offersCount,
                        });
                      }
                    }}
                    className={`p-5 rounded-2xl border border-jf-border bg-white shadow-[0_2px_8px_rgba(11,18,32,0.03)] space-y-4 ${
                      !canViewCampaignOpps && offersCount > 0
                        ? 'cursor-pointer hover:border-jf-blue/50 transition-colors'
                        : ''
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-jf-navy truncate">{cmp.name}</h3>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                              cmp.status === 'active'
                                ? 'bg-emerald-50 text-emerald-700'
                                : cmp.status === 'paused'
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {campaignStatusText(cmp.status)}
                          </span>
                        </div>

                        <p className="text-xs text-slate-500 truncate">
                          {[
                            cmp.jobTitles.slice(0, 2).join(', ') || cmp.professions.slice(0, 2).join(', '),
                            cmp.countries.slice(0, 2).join(', '),
                          ]
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </p>
                      </div>

                      <div
                        className="flex flex-wrap items-center gap-1.5 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={() => void handleRunCampaign(cmp.id)}
                          className="px-3 py-1.5 text-xs font-bold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {isRunning ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : canUseAutoCampaign ? (
                            <Send className="w-3.5 h-3.5" />
                          ) : (
                            <Search className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {isRunning
                              ? canUseAutoCampaign
                                ? isFr
                                  ? 'Envoi...'
                                  : 'Sending...'
                                : isFr
                                  ? 'Recherche...'
                                  : 'Searching...'
                              : canUseAutoCampaign
                                ? isFr
                                  ? 'Lancer & Envoyer'
                                  : 'Run & Send'
                                : isFr
                                  ? 'Lancer'
                                  : 'Run'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenEditForm(cmp)}
                          className="p-1.5 text-slate-500 hover:text-jf-navy bg-jf-ice border border-jf-border hover:border-slate-400 rounded-lg cursor-pointer"
                          title={isFr ? 'Modifier' : 'Edit'}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          disabled={busyAction === `toggle_${cmp.id}`}
                          onClick={() => void handleToggleCampaignStatus(cmp)}
                          className="p-1.5 text-slate-500 hover:text-jf-navy bg-jf-ice border border-jf-border hover:border-slate-400 rounded-lg cursor-pointer disabled:opacity-50"
                          title={
                            cmp.status === 'active'
                              ? isFr
                                ? 'Pause'
                                : 'Pause'
                              : isFr
                                ? 'Activer'
                                : 'Resume'
                          }
                        >
                          {cmp.status === 'active' ? (
                            <Pause className="w-3.5 h-3.5" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={busyAction === `delete_${cmp.id}`}
                          onClick={() => void handleDeleteCampaign(cmp)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 bg-jf-ice border border-jf-border hover:border-rose-300 rounded-lg cursor-pointer disabled:opacity-50"
                          title={isFr ? 'Supprimer' : 'Delete'}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Numeric KPI strip per campaign */}
                    <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100">
                      <div className="rounded-xl bg-jf-ice px-3 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                          {isFr ? 'Offres' : 'Offers'}
                        </p>
                        <p className="text-base font-extrabold text-jf-navy tabular-nums mt-0.5">
                          {offersCount}
                        </p>
                      </div>
                      <div className="rounded-xl bg-jf-soft/70 px-3 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-jf-blue">
                          {isFr ? 'Envoyés' : 'Sent'}
                        </p>
                        <p className="text-base font-extrabold text-jf-navy tabular-nums mt-0.5">
                          {sentCount}
                        </p>
                      </div>
                      <div className="rounded-xl bg-jf-ice px-3 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                          {isFr ? 'Ouverts' : 'Opened'}
                        </p>
                        <p className="text-base font-extrabold text-jf-navy tabular-nums mt-0.5">
                          {openedCount}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 tabular-nums">
                        {cmp.lastRunAt && <span>{formatDateTime(cmp.lastRunAt, isFr)}</span>}
                        {(perCampaignQueued[cmp.id] || 0) > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 font-semibold">
                            <Clock className="w-3 h-3" />
                            {isFr
                              ? `${perCampaignQueued[cmp.id]} en file progressive`
                              : `${perCampaignQueued[cmp.id]} scheduled`}
                          </span>
                        )}
                      </div>

                      {canViewCampaignOpps && offersCount > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleToggleExpandCampaign(cmp.id);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-jf-blue hover:text-jf-navy bg-jf-ice border border-jf-border rounded-lg cursor-pointer"
                        >
                          <ClipboardList className="w-3.5 h-3.5" />
                          <span>
                            {canUseAutoCampaign
                              ? isFr
                                ? 'Offres & formulaires'
                                : 'Offers & forms'
                              : isFr
                                ? 'Voir les offres'
                                : 'View offers'}
                          </span>
                          {expandedCampaignId === cmp.id ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>

                    {/* Expandable Offers & Pre-Filled Form Questions Drawer */}
                    {canViewCampaignOpps && expandedCampaignId === cmp.id && (
                      <div
                        className="pt-3 border-t border-slate-100 space-y-2.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {loadingOppsForId === cmp.id ? (
                          <div className="py-5 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>{isFr ? 'Chargement des offres...' : 'Loading offers...'}</span>
                          </div>
                        ) : (campaignOppsById[cmp.id] || []).length === 0 ? (
                          <p className="text-xs text-slate-400 py-2">
                            {isFr ? 'Aucune offre enregistrée pour le moment.' : 'No offers recorded yet.'}
                          </p>
                        ) : (
                          <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                            {(campaignOppsById[cmp.id] || []).slice(0, 15).map((opp) => {
                              const answers = opp.formAnswers || [];
                              const statusBadge =
                                opp.status === 'sent' || opp.status === 'confirmed'
                                  ? {
                                      cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
                                      label:
                                        opp.deliveryMethod === 'ats_form'
                                          ? isFr
                                            ? 'Formulaire ATS envoyé'
                                            : 'ATS form submitted'
                                          : isFr
                                            ? 'Envoyé'
                                            : 'Sent',
                                    }
                                  : opp.status === 'pending_apply'
                                    ? {
                                        cls: 'bg-sky-50 text-sky-700 border-sky-200',
                                        label: opp.scheduledSendAt
                                          ? `${isFr ? 'Programmé' : 'Scheduled'} ${new Date(
                                              opp.scheduledSendAt
                                            ).toLocaleTimeString(isFr ? 'fr-FR' : 'en-US', {
                                              hour: '2-digit',
                                              minute: '2-digit',
                                            })}`
                                          : isFr
                                            ? 'En file progressive'
                                            : 'Queued',
                                      }
                                    : opp.status === 'action_required'
                                      ? {
                                          cls: 'bg-amber-50 text-amber-800 border-amber-200',
                                          label:
                                            answers.length > 0
                                              ? isFr
                                                ? `Formulaire pré-rempli (${answers.length} Q)`
                                                : `Pre-filled (${answers.length} Q)`
                                              : isFr
                                                ? 'Portail employeur requis'
                                                : 'Portal required',
                                        }
                                      : {
                                          cls: 'bg-slate-100 text-slate-600 border-slate-200',
                                          label: `${opp.matchScore}%`,
                                        };

                              return (
                                <div
                                  key={opp.id}
                                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2"
                                >
                                  <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="min-w-0">
                                      <p className="text-xs font-bold text-jf-navy truncate">
                                        {opp.roleTitle}
                                      </p>
                                      <p className="text-[11px] text-slate-500 truncate">
                                        {opp.companyName}
                                        {opp.location ? ` · ${opp.location}` : ''} · {opp.matchScore}%
                                      </p>
                                    </div>
                                    <span
                                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border whitespace-nowrap ${statusBadge.cls}`}
                                    >
                                      {statusBadge.label}
                                    </span>
                                  </div>

                                  {canUseAutoCampaign && answers.length > 0 && (
                                    <div className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-2">
                                      <p className="text-[10px] font-bold uppercase tracking-wider text-jf-blue">
                                        {isFr
                                          ? `Réponses préparées pour le formulaire (${answers.length})`
                                          : `Pre-filled form answers (${answers.length})`}
                                      </p>
                                      <div className="space-y-1.5">
                                        {answers.slice(0, 6).map((qa, qIdx) => {
                                          const copyKey = `${opp.id}_${qIdx}`;
                                          return (
                                            <div
                                              key={qa.questionId || copyKey}
                                              className="flex items-start justify-between gap-2 text-[11px] border-t border-slate-100 pt-1.5 first:border-t-0 first:pt-0"
                                            >
                                              <div className="min-w-0">
                                                <p className="font-semibold text-slate-700 leading-snug">
                                                  {qa.label}
                                                </p>
                                                <p className="text-slate-600 leading-snug mt-0.5 break-words">
                                                  {qa.answer}
                                                </p>
                                              </div>
                                              <button
                                                type="button"
                                                onClick={() => handleCopyAnswer(copyKey, qa.answer)}
                                                className="p-1 text-slate-400 hover:text-jf-blue shrink-0 cursor-pointer"
                                                title={isFr ? 'Copier la réponse' : 'Copy answer'}
                                              >
                                                {copiedAnswerKey === copyKey ? (
                                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                                ) : (
                                                  <Copy className="w-3.5 h-3.5" />
                                                )}
                                              </button>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  )}

                                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                    {onOpenApplyModal && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenApplyModal({
                                            companyId: opp.companyId || undefined,
                                            companyName: opp.companyName,
                                            roleTitle: opp.roleTitle,
                                            location: opp.location || opp.country || '',
                                            opportunityType:
                                              opp.engineSource === 'hidden_discovery'
                                                ? 'hidden_opportunity'
                                                : 'published_job',
                                            officialUrl: opp.officialUrl || undefined,
                                            sourceName: opp.sourceName,
                                            publishedDate: opp.publishedDate,
                                            salaryRange: opp.salaryRange,
                                            description: opp.description,
                                            inferredSkills: opp.skills,
                                            campaignId: cmp.id,
                                            campaignOpportunityId: opp.id,
                                          })
                                        }
                                        className="px-2.5 py-1 text-[11px] font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-lg inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <ClipboardList className="w-3 h-3" />
                                        <span>
                                          {canUseAutoCampaign
                                            ? isFr
                                              ? 'Inspecter / Remplir formulaire'
                                              : 'Inspect / Fill form'
                                            : isFr
                                              ? 'Postuler manuellement'
                                              : 'Apply manually'}
                                        </span>
                                      </button>
                                    )}
                                    {opp.officialUrl && (
                                      <a
                                        href={opp.officialUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 hover:border-slate-400 rounded-lg inline-flex items-center gap-1"
                                      >
                                        <span>{isFr ? 'Formulaire officiel' : 'Official form'}</span>
                                        <ExternalLink className="w-3 h-3" />
                                      </a>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 6. Journal d'activité */}
        <section className="lg:col-span-5 bg-white border border-jf-border rounded-2xl overflow-hidden min-h-[360px] flex flex-col shadow-[0_2px_8px_rgba(11,18,32,0.03)]">
          <div className="px-6 py-5 border-b border-slate-100 flex items-center justify-between gap-3">
            <h2 className="text-base font-bold text-jf-navy">
              {isFr ? 'Journal d’activité' : 'Activity log'}
            </h2>

            {campaigns.length > 1 && (
              <select
                aria-label={isFr ? 'Filtrer par campagne' : 'Filter by campaign'}
                value={activityCampaignFilter}
                onChange={(e) => setActivityCampaignFilter(e.target.value)}
                className="px-2 py-1 text-[11px] bg-jf-ice border border-jf-border rounded-lg text-slate-700 max-w-[140px]"
              >
                <option value="all">{isFr ? 'Toutes' : 'All'}</option>
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {filteredActivityLog.length === 0 ? (
            <div className="flex-1 flex items-center justify-center px-6 py-16 text-center">
              <p className="text-sm text-slate-400">
                {isFr ? 'Aucune activité' : 'No activity'}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 px-6 py-2 max-h-[460px] overflow-y-auto">
              {filteredActivityLog.map((entry) => (
                <li key={entry.id} className="py-3.5 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-semibold text-jf-navy leading-snug">{entry.title}</p>
                    <span className="text-[11px] text-slate-400 whitespace-nowrap tabular-nums">
                      {formatDateTime(entry.createdAt, isFr)}
                    </span>
                  </div>
                  {entry.description && (
                    <p className="text-[11px] text-slate-500 leading-relaxed tabular-nums">
                      {entry.description}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
