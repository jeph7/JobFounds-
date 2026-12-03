import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Briefcase,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Flame,
  Globe,
  Loader2,
  Mail,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Send,
  ShieldCheck,
  Target,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { CandidateProfile, CvDocument, Lang } from '../types';
import {
  addExcludedCompanyApi,
  BillingEntitlements,
  CampaignActivityLogEntry,
  CampaignMatchTier,
  CampaignOpportunityRecord,
  CampaignOpportunityStatus,
  CampaignPayloadInput,
  CampaignRecord,
  CampaignRunRecord,
  createCampaignApi,
  deleteCampaignApi,
  downloadCampaignTailoredCvPdf,
  fetchCampaignOpportunities,
  fetchJobBoostDashboard,
  JobBoostBadge,
  JobBoostDashboardResponse,
  markCampaignOpportunityOpenedApi,
  removeExcludedCompanyApi,
  runCampaignNowApi,
  updateCampaignApi,
  updateCampaignOpportunityStatusApi,
  UserExcludedCompanyRecord,
} from '../utils/api';
import { safeExternalUrl } from '../utils/safeUrl';
import type { ApplicationModalTarget } from './ApplicationSubmissionModal';
import { CampaignForm } from './CampaignForm';

interface CampaignHubProps {
  lang: Lang;
  profile: CandidateProfile;
  cvVersions?: CvDocument[];
  activeCvId?: string;
  signedIn: boolean;
  entitlements: BillingEntitlements | null;
  openCreateSignal?: number;
  refreshSignal?: number;
  onRequireSignIn: () => void;
  onUpgradePlan: () => void;
  onOpenApplyModal: (target: ApplicationModalTarget) => void;
  onNotify: (msg: string) => void;
  onRefreshApplications?: () => void;
}

function formatDateTime(iso: string | null | undefined, isFr: boolean): string {
  if (!iso) return isFr ? 'Jamais' : 'Never';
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
      return (
        <span aria-hidden="true" className={cls}>
          ✉️
        </span>
      );
    case 'fifty_sends':
      return (
        <span aria-hidden="true" className={cls}>
          🔥
        </span>
      );
    case 'hundred_sends':
      return (
        <span aria-hidden="true" className={cls}>
          🎯
        </span>
      );
    case 'first_open':
      return (
        <span aria-hidden="true" className={cls}>
          👀
        </span>
      );
    case 'three_campaigns':
      return (
        <span aria-hidden="true" className={cls}>
          🚀
        </span>
      );
    case 'thousand_sends':
      return (
        <span aria-hidden="true" className={cls}>
          🏆
        </span>
      );
    default:
      return (
        <span aria-hidden="true" className={cls}>
          🏆
        </span>
      );
  }
}

export function CampaignHub({
  lang,
  profile,
  cvVersions = [],
  activeCvId = '',
  signedIn,
  entitlements,
  openCreateSignal = 0,
  refreshSignal = 0,
  onRequireSignIn,
  onUpgradePlan,
  onOpenApplyModal,
  onNotify,
  onRefreshApplications,
}: CampaignHubProps) {
  const isFr = lang === 'fr';

  const [dashboard, setDashboard] = useState<JobBoostDashboardResponse | null>(null);
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>([]);
  const [exclusions, setExclusions] = useState<UserExcludedCompanyRecord[]>([]);
  const [liveEntitlements, setLiveEntitlements] = useState<BillingEntitlements | null>(entitlements);
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>('');
  const [opportunities, setOpportunities] = useState<CampaignOpportunityRecord[]>([]);
  const [runs, setRuns] = useState<CampaignRunRecord[]>([]);

  const [loading, setLoading] = useState(false);
  const [oppsLoading, setOppsLoading] = useState(false);
  const [runningCampaignId, setRunningCampaignId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Structured campaign creation / edit form (ZERO chatbot)
  const [formOpen, setFormOpen] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<CampaignRecord | null>(null);

  // Opportunity filters
  const [sourceFilter, setSourceFilter] = useState<'all' | 'api_discovery' | 'hidden_discovery' | 'employer_direct'>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [oppSearch, setOppSearch] = useState('');
  const [expandedOppId, setExpandedOppId] = useState<string | null>(null);
  const [downloadingOppId, setDownloadingOppId] = useState<string | null>(null);
  const [copiedOppId, setCopiedOppId] = useState<string | null>(null);

  // Activity log campaign filter
  const [activityCampaignFilter, setActivityCampaignFilter] = useState<string>('all');

  // Exclusions drawer
  const [showExclusionsPanel, setShowExclusionsPanel] = useState(false);
  const [newExcludedName, setNewExcludedName] = useState('');
  const [newExcludedReason, setNewExcludedReason] = useState('');

  const effectiveEntitlements = liveEntitlements || entitlements;
  const canUseAutoCampaign = Boolean(effectiveEntitlements?.isPremium || effectiveEntitlements?.isAdmin);

  const selectedCampaign = useMemo(
    () => campaigns.find((c) => c.id === selectedCampaignId) || campaigns[0] || null,
    [campaigns, selectedCampaignId]
  );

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
      setSelectedCampaignId((prev) => {
        if (prev && data.campaigns.some((c) => c.id === prev)) return prev;
        return data.campaigns[0]?.id || '';
      });
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Impossible de charger les données Job-Boost.'
            : 'Unable to load Job-Boost dashboard.'
      );
    } finally {
      setLoading(false);
    }
  }, [signedIn, isFr]);

  const loadSelectedOpportunities = useCallback(
    async (campaignId: string) => {
      if (!signedIn || !campaignId) {
        setOpportunities([]);
        setRuns([]);
        return;
      }
      setOppsLoading(true);
      try {
        const res = await fetchCampaignOpportunities(campaignId);
        setOpportunities(res.opportunities || []);
        setRuns(res.runs || []);
        setCampaigns((prev) => prev.map((c) => (c.id === res.campaign.id ? res.campaign : c)));
      } catch (err) {
        setErrorBanner(
          err instanceof Error
            ? err.message
            : isFr
              ? 'Impossible de charger les offres de cette campagne.'
              : 'Unable to load campaign opportunities.'
        );
      } finally {
        setOppsLoading(false);
      }
    },
    [signedIn, isFr]
  );

  useEffect(() => {
    void loadDashboardData();
  }, [loadDashboardData]);

  useEffect(() => {
    if (selectedCampaign?.id) {
      void loadSelectedOpportunities(selectedCampaign.id);
    } else {
      setOpportunities([]);
      setRuns([]);
    }
  }, [selectedCampaign?.id, loadSelectedOpportunities]);

  useEffect(() => {
    if (openCreateSignal > 0 && signedIn) {
      setEditingCampaign(null);
      setFormOpen(true);
    }
  }, [openCreateSignal, signedIn]);

  useEffect(() => {
    if (refreshSignal > 0 && signedIn) {
      void loadDashboardData();
      if (selectedCampaign?.id) {
        void loadSelectedOpportunities(selectedCampaign.id);
      }
    }
  }, [refreshSignal, signedIn, loadDashboardData, selectedCampaign?.id, loadSelectedOpportunities]);

  const handleOpenCreateForm = () => {
    if (!signedIn) {
      onRequireSignIn();
      return;
    }
    setEditingCampaign(null);
    setFormOpen(true);
  };

  const handleOpenEditForm = (campaign: CampaignRecord) => {
    setEditingCampaign(campaign);
    setFormOpen(true);
  };

  const handleRunCampaign = async (campaignId: string) => {
    setRunningCampaignId(campaignId);
    setErrorBanner(null);
    try {
      const res = await runCampaignNowApi(campaignId, true);
      setCampaigns((prev) => prev.map((c) => (c.id === res.campaign.id ? res.campaign : c)));
      setSelectedCampaignId(res.campaign.id);
      await Promise.all([loadDashboardData(), loadSelectedOpportunities(res.campaign.id)]);
      onRefreshApplications?.();
      onNotify(
        isFr
          ? `Recherche terminée : ${res.opportunities.length} offre(s) vérifiée(s) pour « ${res.campaign.name} ».`
          : `Search completed: ${res.opportunities.length} verified offer(s) for "${res.campaign.name}".`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Échec lors du lancement de la recherche.'
            : 'Failed to launch campaign search.'
      );
    } finally {
      setRunningCampaignId(null);
    }
  };

  const handleSubmitForm = async (payload: CampaignPayloadInput, launchImmediately: boolean) => {
    setBusyAction('save_campaign');
    setErrorBanner(null);
    try {
      let savedCampaign: CampaignRecord;
      if (editingCampaign) {
        const res = await updateCampaignApi(editingCampaign.id, payload);
        savedCampaign = res.campaign;
        setExclusions(res.exclusions || []);
        onNotify(
          isFr
            ? `Campagne « ${savedCampaign.name} » mise à jour.`
            : `Campaign "${savedCampaign.name}" updated.`
        );
      } else {
        const res = await createCampaignApi(payload);
        savedCampaign = res.campaign;
        setExclusions(res.exclusions || []);
        onNotify(
          isFr
            ? `Campagne « ${savedCampaign.name} » enregistrée.`
            : `Campaign "${savedCampaign.name}" saved.`
        );
      }

      setFormOpen(false);
      setEditingCampaign(null);
      setSelectedCampaignId(savedCampaign.id);
      await loadDashboardData();

      if (launchImmediately) {
        await handleRunCampaign(savedCampaign.id);
      } else {
        await loadSelectedOpportunities(savedCampaign.id);
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Impossible d’enregistrer la campagne.'
            : 'Unable to save campaign.'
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
      onNotify(
        isFr
          ? nextStatus === 'active'
            ? `Campagne « ${campaign.name} » réactivée.`
            : `Campagne « ${campaign.name} » mise en pause.`
          : nextStatus === 'active'
            ? `Campaign "${campaign.name}" resumed.`
            : `Campaign "${campaign.name}" paused.`
      );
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
      if (selectedCampaignId === campaign.id) {
        setSelectedCampaignId('');
        setOpportunities([]);
        setRuns([]);
      }
      await loadDashboardData();
      onNotify(
        isFr
          ? `Campagne « ${campaign.name} » supprimée.`
          : `Campaign "${campaign.name}" deleted.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Erreur lors de la suppression.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateOppStatus = async (
    opp: CampaignOpportunityRecord,
    status: CampaignOpportunityStatus
  ) => {
    setBusyAction(`opp_${opp.id}`);
    setErrorBanner(null);
    try {
      const res = await updateCampaignOpportunityStatusApi(opp.campaignId, opp.id, { status });
      setOpportunities((prev) => prev.map((item) => (item.id === res.opportunity.id ? res.opportunity : item)));
      await loadDashboardData();
      onRefreshApplications?.();
      onNotify(
        isFr
          ? `Statut enregistré pour ${opp.roleTitle} (${opp.companyName}).`
          : `Status saved for ${opp.roleTitle} (${opp.companyName}).`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Erreur lors de la mise à jour du statut.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleMarkOppOpened = async (opp: CampaignOpportunityRecord) => {
    setBusyAction(`open_${opp.id}`);
    setErrorBanner(null);
    try {
      const res = await markCampaignOpportunityOpenedApi(
        opp.campaignId,
        opp.id,
        isFr ? 'Ouverture enregistrée depuis Job-Boost' : 'Opened recorded from Job-Boost'
      );
      setOpportunities((prev) => prev.map((item) => (item.id === res.opportunity.id ? res.opportunity : item)));
      await loadDashboardData();
      onNotify(
        isFr
          ? `Ouverture enregistrée pour ${opp.companyName}.`
          : `Opened status recorded for ${opp.companyName}.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Erreur lors de l’enregistrement.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadTailoredPdf = async (opp: CampaignOpportunityRecord) => {
    setDownloadingOppId(opp.id);
    setErrorBanner(null);
    try {
      await downloadCampaignTailoredCvPdf(opp.campaignId, opp.id, opp.companyName);
      onNotify(
        isFr
          ? `CV PDF adapté téléchargé pour ${opp.companyName}.`
          : `Tailored PDF CV downloaded for ${opp.companyName}.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Impossible de télécharger le CV PDF.');
    } finally {
      setDownloadingOppId(null);
    }
  };

  const handleCopyCoverLetter = async (opp: CampaignOpportunityRecord) => {
    if (!opp.coverLetterPreview) return;
    try {
      await navigator.clipboard.writeText(opp.coverLetterPreview);
      setCopiedOppId(opp.id);
      onNotify(isFr ? 'Lettre de motivation copiée.' : 'Cover letter copied.');
      window.setTimeout(() => setCopiedOppId((cur) => (cur === opp.id ? null : cur)), 2000);
    } catch {
      onNotify(isFr ? 'Impossible de copier automatiquement.' : 'Could not copy automatically.');
    }
  };

  const handleAddGlobalExclusion = async () => {
    const clean = newExcludedName.trim();
    if (clean.length < 2) return;
    setBusyAction('add_exclusion');
    try {
      const res = await addExcludedCompanyApi(clean, newExcludedReason.trim());
      setExclusions(res.exclusions || []);
      setNewExcludedName('');
      setNewExcludedReason('');
      onNotify(isFr ? `Entreprise « ${clean} » exclue.` : `Company "${clean}" excluded.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Erreur lors de l’ajout.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveGlobalExclusion = async (id: string) => {
    setBusyAction(`del_excl_${id}`);
    try {
      const res = await removeExcludedCompanyApi(id);
      setExclusions(res.exclusions || []);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Erreur lors de la suppression.');
    } finally {
      setBusyAction(null);
    }
  };

  const filteredOpportunities = useMemo(() => {
    const q = oppSearch.trim().toLowerCase();
    return opportunities.filter((opp) => {
      if (sourceFilter !== 'all' && opp.engineSource !== sourceFilter) return false;
      if (statusFilter !== 'all' && opp.status !== statusFilter) return false;
      if (q) {
        const hay = `${opp.roleTitle} ${opp.companyName} ${opp.location} ${opp.country} ${opp.sourceName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [opportunities, sourceFilter, statusFilter, oppSearch]);

  const filteredActivityLog = useMemo<CampaignActivityLogEntry[]>(() => {
    const allLogs = dashboard?.activityLog || [];
    if (activityCampaignFilter === 'all') return allLogs;
    return allLogs.filter((entry) => entry.campaignId === activityCampaignFilter);
  }, [dashboard?.activityLog, activityCampaignFilter]);

  const statusLabel = (st: CampaignOpportunityStatus): string => {
    const frMap: Record<CampaignOpportunityStatus, string> = {
      discovered: 'Identifiée',
      analyzing: 'Analyse',
      verified: 'Vérifiée',
      matched: 'Compatible',
      prepared: 'Préparée',
      pending_apply: 'En attente',
      sent: 'Envoyée',
      confirmed: 'Ouverte / Confirmée',
      action_required: 'À finaliser',
      reply_received: 'Réponse reçue',
      interview: 'Entretien',
      offer: 'Offre reçue',
      rejected: 'Refusée',
      expired: 'Expirée',
      failed: 'Échec',
      excluded: 'Exclue',
    };
    const enMap: Record<CampaignOpportunityStatus, string> = {
      discovered: 'Discovered',
      analyzing: 'Analyzing',
      verified: 'Verified',
      matched: 'Matched',
      prepared: 'Prepared',
      pending_apply: 'Pending',
      sent: 'Sent',
      confirmed: 'Opened / Confirmed',
      action_required: 'Action required',
      reply_received: 'Reply received',
      interview: 'Interview',
      offer: 'Offer',
      rejected: 'Rejected',
      expired: 'Expired',
      failed: 'Failed',
      excluded: 'Excluded',
    };
    return (isFr ? frMap : enMap)[st] || st;
  };

  const campaignStatusText = (st: CampaignRecord['status']) => {
    if (st === 'active') return isFr ? 'Active' : 'Active';
    if (st === 'paused') return isFr ? 'En pause' : 'Paused';
    if (st === 'completed') return isFr ? 'Terminée' : 'Completed';
    return isFr ? 'Brouillon' : 'Draft';
  };

  const resolveTierMeta = (score: number, tier?: CampaignMatchTier) => {
    const resolved =
      tier || (score >= 95 ? 'excellent' : score >= 85 ? 'strong' : score >= 70 ? 'interesting' : 'low');
    if (resolved === 'excellent') {
      return {
        label: isFr ? 'Excellente' : 'Excellent',
        cls: 'text-emerald-800 bg-emerald-50 border-emerald-200',
      };
    }
    if (resolved === 'strong') {
      return {
        label: isFr ? 'Très pertinente' : 'Strong match',
        cls: 'text-jf-blue bg-jf-ice border-jf-border',
      };
    }
    if (resolved === 'interesting') {
      return {
        label: isFr ? 'Pertinente' : 'Good match',
        cls: 'text-slate-700 bg-slate-50 border-slate-200',
      };
    }
    return {
      label: isFr ? 'Partielle' : 'Partial',
      cls: 'text-amber-800 bg-amber-50 border-amber-200',
    };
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
            {isFr ? 'Mes campagnes Job-Boost' : 'My Job-Boost Campaigns'}
          </h2>
          <p className="text-sm text-slate-600 pt-1">
            {isFr
              ? 'Connectez-vous pour créer vos campagnes, suivre vos candidatures et consulter votre journal d’activité.'
              : 'Sign in to create your campaigns, track sent applications, and view your live activity log.'}
          </p>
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

  // Dedicated focused multi-step campaign creation / edit flow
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
          cvVersions={cvVersions}
          activeCvId={activeCvId}
          globalExclusions={exclusions}
          editingCampaign={editingCampaign}
          canUseAutoCampaign={canUseAutoCampaign}
          submitting={busyAction === 'save_campaign'}
          onCancel={() => {
            setFormOpen(false);
            setEditingCampaign(null);
          }}
          onUpgradePlan={onUpgradePlan}
          onSubmit={handleSubmitForm}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header matching clean layout in JOBFOUNDS original colors */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold tracking-[0.14em] text-jf-blue uppercase">
            JOB-BOOST
          </p>
          <h1 className="font-display text-2xl sm:text-[32px] font-bold text-jf-navy tracking-tight mt-0.5">
            {isFr ? 'Mes campagnes Job-Boost' : 'My Job-Boost Campaigns'}
          </h1>
        </div>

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
      </div>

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

      {/* 3 Primary Real Stat Cards: CE MOIS · ENVOYÉS · OUVERTS */}
      <section aria-label={isFr ? 'Indicateurs Job-Boost' : 'Job-Boost metrics'}>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* CE MOIS */}
          <div className="bg-white border border-jf-border rounded-2xl p-6 flex flex-col justify-between min-h-[154px] shadow-[0_2px_8px_rgba(11,18,32,0.03)]">
            <div className="w-11 h-11 rounded-2xl bg-jf-ice border border-jf-border flex items-center justify-center">
              <span aria-hidden="true" className="text-[22px] leading-none select-none">
                🎯
              </span>
            </div>
            <div className="mt-5">
              <p className="text-[11px] font-semibold tracking-[0.12em] text-slate-500 uppercase">
                {isFr ? 'CE MOIS' : 'THIS MONTH'}
              </p>
              <p className="text-3xl font-extrabold text-jf-navy tabular-nums mt-1 leading-none">
                {metrics.thisMonth > 0 ? metrics.thisMonth : '—'}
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

      {/* MES BADGES · X/6 — Exact Horizontal Dashed Timeline Strip in JOBFOUNDS Blue */}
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
              {/* Dashed JOBFOUNDS blue horizontal connector */}
              <div
                aria-hidden="true"
                className="absolute left-6 right-6 top-[22px] border-t-2 border-dashed border-blue-300"
              />

              <div className="relative grid grid-cols-6 gap-2">
                {badges.map((badge) => (
                  <div
                    key={badge.id}
                    title={`${isFr ? badge.titleFr : badge.titleEn} (${badge.current}/${badge.target})`}
                    className="flex flex-col items-center text-center gap-2"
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
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Optional Global Exclusions Drawer (discreetly toggleable from Mes campagnes bar) */}
      {showExclusionsPanel && (
        <section className="bg-white border border-slate-200/80 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-950">
                {isFr ? 'Entreprises exclues' : 'Excluded companies'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isFr
                  ? 'Les offres de ces entreprises sont automatiquement ignorées sur toutes vos campagnes.'
                  : 'Offers from these companies are automatically skipped across all your campaigns.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowExclusionsPanel(false)}
              className="p-1.5 text-slate-400 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newExcludedName}
              onChange={(e) => setNewExcludedName(e.target.value)}
              placeholder={isFr ? 'Nom de l’entreprise...' : 'Company name...'}
              className="flex-1 px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:border-slate-900"
            />
            <input
              type="text"
              value={newExcludedReason}
              onChange={(e) => setNewExcludedReason(e.target.value)}
              placeholder={isFr ? 'Motif (optionnel)...' : 'Reason (optional)...'}
              className="flex-1 px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:border-slate-900"
            />
            <button
              type="button"
              disabled={busyAction === 'add_exclusion' || newExcludedName.trim().length < 2}
              onClick={() => void handleAddGlobalExclusion()}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-950 hover:bg-slate-800 rounded-xl disabled:opacity-50 cursor-pointer"
            >
              {isFr ? 'Ajouter' : 'Add'}
            </button>
          </div>

          {exclusions.length === 0 ? (
            <p className="text-xs text-slate-400">
              {isFr ? 'Aucune entreprise exclue pour le moment.' : 'No excluded companies yet.'}
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {exclusions.map((ex) => (
                <div
                  key={ex.id}
                  className="inline-flex items-center gap-2 px-3 py-1.5 text-xs bg-jf-ice border border-slate-200 rounded-lg text-slate-800"
                >
                  <span className="font-medium">{ex.companyName}</span>
                  {ex.reason && <span className="text-slate-400">· {ex.reason}</span>}
                  <button
                    type="button"
                    disabled={busyAction === `del_excl_${ex.id}`}
                    onClick={() => void handleRemoveGlobalExclusion(ex.id)}
                    className="text-slate-400 hover:text-rose-600 cursor-pointer"
                    aria-label="Retirer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Bottom Two-Column Layout: Left MES CAMPAGNES · Right Journal d'activité */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: MES CAMPAGNES */}
        <section className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="inline-flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-slate-900" />
              <h2 className="text-[11px] font-bold tracking-[0.09em] text-slate-800 uppercase">
                {isFr ? 'MES CAMPAGNES' : 'MY CAMPAIGNS'}
              </h2>
            </div>

            <div className="flex items-center gap-3 text-xs text-slate-500">
              <button
                type="button"
                onClick={() => setShowExclusionsPanel((v) => !v)}
                className="hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>
                  {isFr ? 'Exclusions' : 'Exclusions'} ({exclusions.length})
                </span>
              </button>
              <button
                type="button"
                onClick={() => void loadDashboardData()}
                disabled={loading}
                className="hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                title={isFr ? 'Actualiser' : 'Refresh'}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {loading && campaigns.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-slate-500" />
              <span>{isFr ? 'Chargement...' : 'Loading...'}</span>
            </div>
          ) : campaigns.length === 0 ? (
            <div className="py-10 text-left space-y-2">
              <p className="text-sm text-slate-500">
                {isFr
                  ? 'Aucune campagne pour le moment. Cliquez sur « Créer une campagne » pour démarrer.'
                  : 'No campaigns yet. Click "Create campaign" to get started.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {campaigns.map((cmp) => {
                const isSelected = selectedCampaign?.id === cmp.id;
                const isRunning = runningCampaignId === cmp.id;
                return (
                  <div
                    key={cmp.id}
                    onClick={() => setSelectedCampaignId(cmp.id)}
                    className={`p-5 rounded-2xl border transition-all cursor-pointer space-y-3 ${
                      isSelected
                        ? 'bg-white border-slate-900 shadow-xs'
                        : 'bg-white border-slate-200/80 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-slate-950 truncate">{cmp.name}</h3>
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
                            cmp.jobTitles.slice(0, 3).join(', ') || cmp.professions.slice(0, 2).join(', '),
                            cmp.countries.slice(0, 2).join(', '),
                            cmp.workModes.join(' / '),
                          ]
                            .filter(Boolean)
                            .join(' · ') ||
                            (isFr ? 'Critères enregistrés' : 'Saved criteria')}
                        </p>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 tabular-nums pt-0.5">
                          <span>
                            {cmp.stats?.offersDiscovered || 0} {isFr ? 'offre(s)' : 'offer(s)'}
                          </span>
                          <span>·</span>
                          <span>
                            {cmp.stats?.sentCount || 0} {isFr ? 'envoyée(s)' : 'sent'}
                          </span>
                          <span>·</span>
                          <span>
                            {cmp.stats?.openedCount || 0} {isFr ? 'ouverte(s)' : 'opened'}
                          </span>
                          <span>·</span>
                          <span>
                            {isFr ? 'Dernière recherche :' : 'Last search:'}{' '}
                            {formatDateTime(cmp.lastRunAt, isFr)}
                          </span>
                        </div>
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
                          ) : (
                            <Search className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {isRunning
                              ? isFr
                                ? 'Recherche...'
                                : 'Searching...'
                              : isFr
                                ? 'Rechercher'
                                : 'Search'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenEditForm(cmp)}
                          className="p-1.5 text-slate-500 hover:text-slate-950 bg-jf-ice border border-slate-200 hover:border-slate-400 rounded-lg cursor-pointer"
                          title={isFr ? 'Modifier' : 'Edit'}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          disabled={busyAction === `toggle_${cmp.id}`}
                          onClick={() => void handleToggleCampaignStatus(cmp)}
                          className="p-1.5 text-slate-500 hover:text-slate-950 bg-jf-ice border border-slate-200 hover:border-slate-400 rounded-lg cursor-pointer disabled:opacity-50"
                          title={
                            cmp.status === 'active'
                              ? isFr
                                ? 'Mettre en pause'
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
                          className="p-1.5 text-slate-400 hover:text-rose-600 bg-jf-ice border border-slate-200 hover:border-rose-300 rounded-lg cursor-pointer disabled:opacity-50"
                          title={isFr ? 'Supprimer' : 'Delete'}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Journal d'activité Card matching exact clean aesthetic */}
        <section className="lg:col-span-5 bg-white border border-slate-200/80 rounded-2xl overflow-hidden min-h-[360px] flex flex-col">
          <div className="px-6 py-5 border-b border-slate-100 flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-950">
                {isFr ? 'Journal d’activité' : 'Activity log'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isFr
                  ? 'Ce qui s’est passé sur ta campagne.'
                  : 'What happened on your campaign.'}
              </p>
            </div>

            {campaigns.length > 1 && (
              <select
                aria-label={isFr ? 'Filtrer par campagne' : 'Filter by campaign'}
                value={activityCampaignFilter}
                onChange={(e) => setActivityCampaignFilter(e.target.value)}
                className="px-2 py-1 text-[11px] bg-jf-ice border border-slate-200 rounded-lg text-slate-700 max-w-[140px]"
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
                {isFr
                  ? 'Aucune activité pour le moment.'
                  : 'No activity yet.'}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 px-6 py-2 max-h-[420px] overflow-y-auto">
              {filteredActivityLog.map((entry) => (
                <li key={entry.id} className="py-3.5 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-900 leading-snug">{entry.title}</p>
                    <span className="text-[11px] text-slate-400 whitespace-nowrap tabular-nums">
                      {formatDateTime(entry.createdAt, isFr)}
                    </span>
                  </div>
                  {entry.description && (
                    <p className="text-[11px] text-slate-500 leading-relaxed">{entry.description}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Selected Campaign Verified Opportunities Workspace */}
      {selectedCampaign && (
        <section className="bg-white border border-slate-200/80 rounded-2xl p-6 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-bold text-slate-950">
                {isFr
                  ? `Offres trouvées — ${selectedCampaign.name}`
                  : `Discovered offers — ${selectedCampaign.name}`}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isFr
                  ? 'Offres vérifiées issues des plateformes d’emploi et des pages carrières officielles.'
                  : 'Verified openings from job platforms and official company career pages.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={oppSearch}
                  onChange={(e) => setOppSearch(e.target.value)}
                  placeholder={isFr ? 'Filtrer poste, entreprise...' : 'Filter role, company...'}
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-xl focus:outline-none focus:border-slate-900 bg-jf-ice w-48"
                />
              </div>

              <select
                value={sourceFilter}
                onChange={(e) =>
                  setSourceFilter(
                    e.target.value as 'all' | 'api_discovery' | 'hidden_discovery' | 'employer_direct'
                  )
                }
                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-xl bg-jf-ice"
              >
                <option value="all">{isFr ? 'Toutes les sources' : 'All sources'}</option>
                <option value="api_discovery">{isFr ? 'Offres publiées' : 'Published jobs'}</option>
                <option value="hidden_discovery">{isFr ? 'Pages carrières' : 'Career pages'}</option>
                <option value="employer_direct">{isFr ? 'Offres directes' : 'Direct openings'}</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-xl bg-jf-ice"
              >
                <option value="all">{isFr ? 'Tous les statuts' : 'All statuses'}</option>
                <option value="matched">{statusLabel('matched')}</option>
                <option value="verified">{statusLabel('verified')}</option>
                <option value="action_required">{statusLabel('action_required')}</option>
                <option value="sent">{statusLabel('sent')}</option>
                <option value="confirmed">{statusLabel('confirmed')}</option>
                <option value="reply_received">{statusLabel('reply_received')}</option>
                <option value="interview">{statusLabel('interview')}</option>
                <option value="offer">{statusLabel('offer')}</option>
              </select>
            </div>
          </div>

          {oppsLoading ? (
            <div className="py-10 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-slate-500" />
              <span>{isFr ? 'Chargement des offres...' : 'Loading offers...'}</span>
            </div>
          ) : filteredOpportunities.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-xs text-slate-500">
                {opportunities.length === 0
                  ? isFr
                    ? 'Aucune offre chargée pour cette campagne. Lancez la recherche pour récupérer des offres vérifiées.'
                    : 'No offers loaded for this campaign yet. Run a search to fetch verified openings.'
                  : isFr
                    ? 'Aucune offre ne correspond à vos filtres actuels.'
                    : 'No offers match your current filters.'}
              </p>
              {opportunities.length === 0 && (
                <button
                  type="button"
                  disabled={runningCampaignId === selectedCampaign.id}
                  onClick={() => void handleRunCampaign(selectedCampaign.id)}
                  className="px-4 py-2 text-xs font-bold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-xl inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {runningCampaignId === selectedCampaign.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Search className="w-3.5 h-3.5" />
                  )}
                  <span>{isFr ? 'Lancer la recherche' : 'Launch search'}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredOpportunities.map((opp) => {
                const isExpanded = expandedOppId === opp.id;
                const safeUrl = safeExternalUrl(opp.officialUrl);
                const tier = resolveTierMeta(opp.matchScore, opp.matchTier);
                const isSentOrBeyond = [
                  'sent',
                  'confirmed',
                  'reply_received',
                  'interview',
                  'offer',
                  'rejected',
                ].includes(opp.status);
                const isOpened = Boolean(
                  opp.openedAt || ['confirmed', 'reply_received', 'interview', 'offer'].includes(opp.status)
                );

                return (
                  <div
                    key={opp.id}
                    className="p-4 rounded-xl border border-slate-200/80 bg-jf-ice/60 space-y-3"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-950">{opp.roleTitle}</span>
                          <span className="text-xs font-medium text-slate-600">— {opp.companyName}</span>
                          <span
                            className={`px-2 py-0.5 text-[11px] font-mono font-semibold border rounded tabular-nums ${tier.cls}`}
                          >
                            {opp.matchScore}% · {tier.label}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {opp.engineSource === 'hidden_discovery'
                              ? isFr
                                ? 'Page carrière'
                                : 'Career page'
                              : opp.engineSource === 'employer_direct'
                                ? isFr
                                  ? 'Offre directe'
                                  : 'Direct opening'
                                : isFr
                                  ? 'Offre publiée'
                                  : 'Published job'}
                            {' · '}
                            {opp.sourceName}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                          <span className="inline-flex items-center gap-1">
                            <Globe className="w-3.5 h-3.5 text-slate-400" />
                            {opp.location || opp.country || 'International'}
                          </span>
                          {opp.workMode && <span>· {opp.workMode}</span>}
                          {opp.contractType && <span>· {opp.contractType}</span>}
                          {opp.salaryRange && <span>· {opp.salaryRange}</span>}
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            {opp.verificationStatus}
                          </span>
                          {isOpened && (
                            <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                              <Eye className="w-3.5 h-3.5" />
                              {isFr ? 'Ouverte' : 'Opened'}
                            </span>
                          )}
                        </div>

                        {Array.isArray(opp.matchReasons) && opp.matchReasons.length > 0 && (
                          <p className="text-[11px] text-slate-500">
                            {opp.matchReasons.slice(0, 3).join(' · ')}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <span
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border ${
                            opp.status === 'sent' ||
                            opp.status === 'confirmed' ||
                            opp.status === 'interview' ||
                            opp.status === 'offer'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : opp.status === 'action_required'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : opp.status === 'failed' || opp.status === 'rejected'
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-white text-slate-700 border-slate-200'
                          }`}
                        >
                          {statusLabel(opp.status)}
                        </span>

                        <button
                          type="button"
                          disabled={downloadingOppId === opp.id}
                          onClick={() => void handleDownloadTailoredPdf(opp)}
                          className="px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:border-slate-400 disabled:opacity-50 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                        >
                          {downloadingOppId === opp.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5 text-slate-600" />
                          )}
                          <span>CV PDF</span>
                        </button>

                        {isSentOrBeyond && !isOpened && (
                          <button
                            type="button"
                            disabled={busyAction === `open_${opp.id}`}
                            onClick={() => void handleMarkOppOpened(opp)}
                            className="px-2.5 py-1.5 text-xs font-semibold text-jf-blue bg-jf-soft border border-jf-sky hover:bg-blue-100 disabled:opacity-50 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{isFr ? 'Marquer ouverte' : 'Mark opened'}</span>
                          </button>
                        )}

                        {opp.status === 'action_required' && (
                          <button
                            type="button"
                            disabled={busyAction === `opp_${opp.id}`}
                            onClick={() => void handleUpdateOppStatus(opp, 'sent')}
                            className="px-2.5 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-50 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>{isFr ? 'Marquer envoyée' : 'Mark sent'}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            onOpenApplyModal({
                              companyId: opp.companyId || undefined,
                              companyName: opp.companyName,
                              roleTitle: opp.roleTitle,
                              location: opp.location || opp.country || 'International',
                              opportunityType:
                                opp.engineSource === 'hidden_discovery'
                                  ? 'hidden_opportunity'
                                  : 'published_job',
                              officialUrl: opp.officialUrl || undefined,
                              sourceName: opp.sourceName,
                              publishedDate: opp.publishedDate || undefined,
                              salaryRange: opp.salaryRange || undefined,
                              description: opp.description || undefined,
                              isEmployerDirect: opp.engineSource === 'employer_direct',
                              campaignId: opp.campaignId,
                              campaignOpportunityId: opp.id,
                            })
                          }
                          className="px-3 py-1.5 text-xs font-bold text-white bg-slate-950 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>{isFr ? 'Postuler' : 'Apply'}</span>
                        </button>

                        {safeUrl && (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-slate-400 rounded-lg inline-flex items-center gap-1"
                          >
                            <span>{isFr ? 'Offre' : 'Link'}</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}

                        <select
                          aria-label={isFr ? 'Changer statut' : 'Change status'}
                          value={opp.status}
                          disabled={busyAction === `opp_${opp.id}`}
                          onChange={(e) =>
                            void handleUpdateOppStatus(
                              opp,
                              e.target.value as CampaignOpportunityStatus
                            )
                          }
                          className="px-2 py-1.5 text-[11px] bg-white border border-slate-200 rounded-lg"
                        >
                          <option value="verified">{statusLabel('verified')}</option>
                          <option value="matched">{statusLabel('matched')}</option>
                          <option value="prepared">{statusLabel('prepared')}</option>
                          <option value="action_required">{statusLabel('action_required')}</option>
                          <option value="sent">{statusLabel('sent')}</option>
                          <option value="confirmed">{statusLabel('confirmed')}</option>
                          <option value="reply_received">{statusLabel('reply_received')}</option>
                          <option value="interview">{statusLabel('interview')}</option>
                          <option value="offer">{statusLabel('offer')}</option>
                          <option value="rejected">{statusLabel('rejected')}</option>
                        </select>

                        <button
                          type="button"
                          onClick={() => setExpandedOppId(isExpanded ? null : opp.id)}
                          className="p-1.5 text-slate-500 hover:text-slate-950 bg-white border border-slate-200 rounded-lg cursor-pointer"
                          aria-label="Détails"
                        >
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="pt-3 border-t border-slate-200/80 grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                        <div className="space-y-2">
                          <div className="font-semibold text-slate-900 flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5">
                              <FileText className="w-3.5 h-3.5 text-slate-600" />
                              <span>{isFr ? 'Lettre préparée' : 'Prepared cover letter'}</span>
                            </span>
                            {opp.coverLetterPreview && (
                              <button
                                type="button"
                                onClick={() => void handleCopyCoverLetter(opp)}
                                className="text-[11px] text-slate-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                              >
                                {copiedOppId === opp.id ? (
                                  <CheckCheck className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                <span>
                                  {copiedOppId === opp.id
                                    ? isFr
                                      ? 'Copiée'
                                      : 'Copied'
                                    : isFr
                                      ? 'Copier'
                                      : 'Copy'}
                                </span>
                              </button>
                            )}
                          </div>
                          <pre className="p-3 bg-white border border-slate-200 rounded-lg whitespace-pre-wrap font-sans text-xs text-slate-700 max-h-52 overflow-y-auto">
                            {opp.coverLetterPreview ||
                              (isFr
                                ? 'Cliquez sur « Postuler » pour préparer votre candidature.'
                                : 'Click "Apply" to prepare your application.')}
                          </pre>
                        </div>

                        <div className="space-y-2">
                          <div className="font-semibold text-slate-900">
                            {isFr ? 'Détails et historique' : 'Details & timeline'}
                          </div>
                          {opp.description && (
                            <p className="text-slate-600 leading-relaxed line-clamp-4">{opp.description}</p>
                          )}
                          {opp.events.length > 0 && (
                            <ul className="space-y-1 text-[11px] text-slate-500">
                              {opp.events.slice(-5).map((ev, idx) => (
                                <li key={`${opp.id}_ev_${idx}`} className="tabular-nums">
                                  {formatDateTime(ev.at, isFr)} · {ev.note}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Compact Search History */}
          {runs.length > 0 && (
            <div className="pt-4 border-t border-slate-100 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-900 inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-slate-500" />
                  <span>{isFr ? 'Historique des recherches' : 'Search history'}</span>
                </h3>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {runs.length} {isFr ? 'dernière(s)' : 'recent'}
                </span>
              </div>
              <div className="overflow-x-auto border border-slate-200/80 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-jf-ice border-b border-slate-200/80 text-slate-500">
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Date' : 'Date'}</th>
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Offres publiées' : 'Published'}</th>
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Pages carrières' : 'Career pages'}</th>
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Filtrées' : 'Filtered'}</th>
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Envoyées' : 'Sent'}</th>
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Statut' : 'Status'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {runs.slice(0, 6).map((run) => (
                      <tr key={run.id}>
                        <td className="py-2 px-3 text-[11px] whitespace-nowrap tabular-nums text-slate-600">
                          {formatDateTime(run.startedAt, isFr)}
                        </td>
                        <td className="py-2 px-3 tabular-nums font-semibold text-slate-900">
                          {run.apiDiscoveredCount}
                        </td>
                        <td className="py-2 px-3 tabular-nums font-semibold text-slate-900">
                          {run.hiddenDiscoveredCount}
                        </td>
                        <td className="py-2 px-3 tabular-nums text-slate-500">
                          {run.duplicatesRemovedCount + run.excludedFilteredCount}
                        </td>
                        <td className="py-2 px-3 tabular-nums font-semibold text-emerald-700">
                          {run.sentCount}
                        </td>
                        <td className="py-2 px-3 text-[11px] font-medium text-slate-700">
                          {run.status === 'completed'
                            ? isFr
                              ? 'Terminée'
                              : 'Completed'
                            : run.status === 'partial'
                              ? isFr
                                ? 'Partielle'
                                : 'Partial'
                              : isFr
                                ? 'Échec'
                                : 'Failed'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
