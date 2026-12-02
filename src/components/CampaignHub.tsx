import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Award,
  Ban,
  Briefcase,
  Calendar,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  Loader2,
  MailOpen,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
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

export function CampaignHub({
  lang,
  profile,
  cvVersions = [],
  activeCvId = '',
  signedIn,
  entitlements,
  openCreateSignal = 0,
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

  // Structured campaign creation / edit form state (ZERO chatbot)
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
      const totalFound = res.opportunities.length;
      onNotify(
        isFr
          ? `Recherche terminée : ${totalFound} offre(s) vérifiée(s) retenue(s) pour « ${res.campaign.name} ».`
          : `Search completed: ${totalFound} verified opportunity(ies) found for "${res.campaign.name}".`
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

  const badges: JobBoostBadge[] = dashboard?.badges || [];
  const unlockedBadgesCount = badges.filter((b) => b.unlocked).length;
  const openRate = metrics.sent > 0 ? Math.round((metrics.opened / metrics.sent) * 100) : 0;

  if (!signedIn) {
    return (
      <div className="bg-white border border-jf-border rounded-xl p-8 text-center space-y-4">
        <div className="w-11 h-11 rounded-xl bg-jf-ice border border-jf-border flex items-center justify-center mx-auto">
          <Briefcase className="w-5 h-5 text-jf-blue" />
        </div>
        <div className="space-y-1 max-w-md mx-auto">
          <h2 className="text-lg font-bold text-jf-navy">Job-Boost</h2>
          <p className="text-sm text-slate-600">
            {isFr
              ? 'Connectez-vous pour créer vos campagnes de recherche d’emploi, suivre vos candidatures envoyées et consulter votre journal d’activité.'
              : 'Sign in to create your job search campaigns, track sent applications, and view your live activity log.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onRequireSignIn}
          className="px-5 py-2.5 text-sm font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-lg cursor-pointer"
        >
          {isFr ? 'Se connecter' : 'Sign in'}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-jf-navy tracking-tight">Job-Boost</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {isFr
              ? 'Créez vos campagnes, lancez la recherche d’offres vérifiées et suivez vos résultats en temps réel.'
              : 'Create your search campaigns, discover verified job openings, and track your real-time progress.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowExclusionsPanel((v) => !v)}
            className="px-3.5 py-2 text-xs font-semibold text-jf-navy bg-white border border-jf-border hover:border-jf-blue rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Ban className="w-3.5 h-3.5 text-slate-500" />
            <span>
              {isFr ? 'Entreprises exclues' : 'Excluded companies'} ({exclusions.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => void loadDashboardData()}
            disabled={loading}
            className="px-3 py-2 text-xs font-semibold text-jf-navy bg-white border border-jf-border hover:border-jf-blue rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{isFr ? 'Actualiser' : 'Refresh'}</span>
          </button>

          <button
            type="button"
            onClick={handleOpenCreateForm}
            className="px-4 py-2 text-xs font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{isFr ? 'Créer une campagne' : 'Create campaign'}</span>
          </button>
        </div>
      </div>

      {errorBanner && (
        <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between gap-3">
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

      {/* Global Exclusions Drawer */}
      {showExclusionsPanel && (
        <section className="bg-white border border-jf-border rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-jf-navy">
                {isFr ? 'Entreprises exclues de toutes vos campagnes' : 'Companies excluded across all campaigns'}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {isFr
                  ? 'Les offres de ces entreprises sont automatiquement ignorées lors de chaque recherche.'
                  : 'Openings from these companies are automatically filtered out on every search.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowExclusionsPanel(false)}
              className="p-1.5 text-slate-500 hover:text-jf-navy cursor-pointer"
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
              className="flex-1 px-3 py-2 text-xs border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue"
            />
            <input
              type="text"
              value={newExcludedReason}
              onChange={(e) => setNewExcludedReason(e.target.value)}
              placeholder={isFr ? 'Motif (optionnel)...' : 'Reason (optional)...'}
              className="flex-1 px-3 py-2 text-xs border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue"
            />
            <button
              type="button"
              disabled={busyAction === 'add_exclusion' || newExcludedName.trim().length < 2}
              onClick={() => void handleAddGlobalExclusion()}
              className="px-4 py-2 text-xs font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-lg disabled:opacity-50 cursor-pointer"
            >
              {isFr ? 'Ajouter' : 'Add'}
            </button>
          </div>

          {exclusions.length === 0 ? (
            <p className="text-xs text-slate-500">
              {isFr ? 'Aucune entreprise exclue pour le moment.' : 'No excluded companies yet.'}
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {exclusions.map((ex) => (
                <div
                  key={ex.id}
                  className="inline-flex items-center gap-2 px-3 py-1.5 text-xs bg-jf-ice border border-jf-border rounded-lg text-jf-navy"
                >
                  <span className="font-medium">{ex.companyName}</span>
                  {ex.reason && <span className="text-slate-500">· {ex.reason}</span>}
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

      {/* Structured Professional Campaign Creation / Edit Form (ZERO Chatbot) */}
      {formOpen && (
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
      )}

      {/* 3 Primary Real KPI Cards: Ce mois · Envoyés · Ouverts */}
      <section aria-label={isFr ? 'Indicateurs Job-Boost' : 'Job-Boost metrics'}>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white border border-jf-border rounded-xl p-5 flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {isFr ? 'Ce mois' : 'This month'}
              </p>
              <p className="text-3xl font-bold text-jf-navy tabular-nums mt-1.5">
                {metrics.thisMonth}
              </p>
              <p className="text-xs text-slate-500 mt-1.5 tabular-nums">
                {isFr
                  ? `${metrics.thisMonthRuns} recherche(s) · ${metrics.thisMonthDiscovered} offre(s) · ${metrics.thisMonthSent} envoyée(s)`
                  : `${metrics.thisMonthRuns} search(es) · ${metrics.thisMonthDiscovered} offer(s) · ${metrics.thisMonthSent} sent`}
              </p>
            </div>
            <div className="w-10 h-10 rounded-lg bg-jf-ice border border-jf-border flex items-center justify-center shrink-0">
              <Calendar className="w-5 h-5 text-jf-blue" />
            </div>
          </div>

          <div className="bg-white border border-jf-border rounded-xl p-5 flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {isFr ? 'Envoyés' : 'Sent'}
              </p>
              <p className="text-3xl font-bold text-jf-navy tabular-nums mt-1.5">
                {metrics.sent}
              </p>
              <p className="text-xs text-slate-500 mt-1.5 tabular-nums">
                {isFr
                  ? `${metrics.repliesReceived} réponse(s) · ${metrics.interviewsCount} entretien(s)`
                  : `${metrics.repliesReceived} reply(ies) · ${metrics.interviewsCount} interview(s)`}
              </p>
            </div>
            <div className="w-10 h-10 rounded-lg bg-jf-ice border border-jf-border flex items-center justify-center shrink-0">
              <Send className="w-5 h-5 text-jf-blue" />
            </div>
          </div>

          <div className="bg-white border border-jf-border rounded-xl p-5 flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {isFr ? 'Ouverts' : 'Opened'}
              </p>
              <p className="text-3xl font-bold text-jf-navy tabular-nums mt-1.5">
                {metrics.opened}
              </p>
              <p className="text-xs text-slate-500 mt-1.5 tabular-nums">
                {metrics.sent > 0
                  ? isFr
                    ? `Taux d’ouverture : ${openRate}%`
                    : `Open rate: ${openRate}%`
                  : isFr
                    ? 'En attente de votre première candidature envoyée'
                    : 'Waiting for your first sent application'}
              </p>
            </div>
            <div className="w-10 h-10 rounded-lg bg-jf-ice border border-jf-border flex items-center justify-center shrink-0">
              <MailOpen className="w-5 h-5 text-jf-blue" />
            </div>
          </div>
        </div>
      </section>

      {/* Mes badges — Strictly unlocked from real DB milestones */}
      <section className="bg-white border border-jf-border rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Award className="w-4 h-4 text-jf-blue" />
            <h2 className="text-sm font-bold text-jf-navy">
              {isFr ? 'Mes badges' : 'My badges'}
            </h2>
          </div>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            {unlockedBadgesCount} / {badges.length}{' '}
            {isFr ? 'débloqué(s)' : 'unlocked'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {badges.map((badge) => {
            const pct = badge.target > 0 ? Math.min(100, Math.round((badge.current / badge.target) * 100)) : 0;
            return (
              <div
                key={badge.id}
                className={`p-3.5 rounded-lg border transition-colors ${
                  badge.unlocked
                    ? 'bg-emerald-50/40 border-emerald-200'
                    : 'bg-jf-ice/60 border-jf-border'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div
                      className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 ${
                        badge.unlocked
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-white border border-jf-border text-slate-400'
                      }`}
                    >
                      {badge.unlocked ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : (
                        <Award className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-jf-navy truncate">
                        {isFr ? badge.titleFr : badge.titleEn}
                      </p>
                      <p className="text-[11px] font-medium text-slate-500">
                        {badge.unlocked
                          ? isFr
                            ? 'Obtenu'
                            : 'Unlocked'
                          : isFr
                            ? 'En cours'
                            : 'In progress'}
                      </p>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono font-semibold text-jf-navy tabular-nums shrink-0">
                    {badge.current}/{badge.target}
                  </span>
                </div>

                <p className="text-[11px] text-slate-600 mt-2 leading-relaxed">
                  {isFr ? badge.descriptionFr : badge.descriptionEn}
                </p>

                <div className="mt-2.5 h-1.5 w-full bg-slate-200/70 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      badge.unlocked ? 'bg-emerald-600' : 'bg-jf-blue'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Mes campagnes + Journal d'activité Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Mes campagnes (Left / Main 7 columns) */}
        <section className="lg:col-span-7 bg-white border border-jf-border rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-jf-blue" />
              <h2 className="text-sm font-bold text-jf-navy">
                {isFr ? 'Mes campagnes' : 'My campaigns'}
              </h2>
              <span className="text-xs text-slate-500 tabular-nums">({campaigns.length})</span>
            </div>
            <button
              type="button"
              onClick={handleOpenCreateForm}
              className="text-xs font-semibold text-jf-blue hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isFr ? 'Nouvelle campagne' : 'New campaign'}</span>
            </button>
          </div>

          {loading && campaigns.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-jf-blue" />
              <span>{isFr ? 'Chargement de vos campagnes...' : 'Loading your campaigns...'}</span>
            </div>
          ) : campaigns.length === 0 ? (
            <div className="py-10 px-4 text-center border border-dashed border-jf-border rounded-lg space-y-3">
              <p className="text-sm font-semibold text-jf-navy">
                {isFr ? 'Aucune campagne créée pour le moment' : 'No campaigns created yet'}
              </p>
              <p className="text-xs text-slate-600 max-w-md mx-auto">
                {isFr
                  ? 'Cliquez sur « Créer une campagne » pour renseigner votre profil, vos postes cibles et lancer la recherche d’offres réelles.'
                  : 'Click "Create campaign" to enter your profile, target roles, and launch your real job search.'}
              </p>
              <button
                type="button"
                onClick={handleOpenCreateForm}
                className="px-4 py-2 text-xs font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isFr ? 'Créer une campagne' : 'Create campaign'}</span>
              </button>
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
                    className={`p-4 rounded-xl border transition-colors cursor-pointer space-y-3 ${
                      isSelected
                        ? 'border-jf-blue bg-jf-ice/50'
                        : 'border-jf-border bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-jf-navy truncate">{cmp.name}</h3>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                              cmp.status === 'active'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : cmp.status === 'paused'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            {campaignStatusText(cmp.status)}
                          </span>
                        </div>

                        <p className="text-xs text-slate-600 truncate">
                          {[
                            cmp.jobTitles.slice(0, 3).join(', ') || cmp.professions.slice(0, 2).join(', '),
                            cmp.countries.slice(0, 2).join(', '),
                            cmp.workModes.join(' / '),
                          ]
                            .filter(Boolean)
                            .join(' · ') ||
                            (isFr ? 'Critères enregistrés' : 'Saved criteria')}
                        </p>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 tabular-nums">
                          <span>
                            {cmp.stats?.offersDiscovered || 0}{' '}
                            {isFr ? 'offre(s)' : 'offer(s)'}
                          </span>
                          <span>·</span>
                          <span>
                            {cmp.stats?.sentCount || 0}{' '}
                            {isFr ? 'envoyée(s)' : 'sent'}
                          </span>
                          <span>·</span>
                          <span>
                            {cmp.stats?.openedCount || 0}{' '}
                            {isFr ? 'ouverte(s)' : 'opened'}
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
                          className="px-2.5 py-1.5 text-xs font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-lg inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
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
                          className="p-1.5 text-slate-600 hover:text-jf-navy bg-white border border-jf-border hover:border-jf-blue rounded-lg cursor-pointer"
                          title={isFr ? 'Modifier la campagne' : 'Edit campaign'}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          disabled={busyAction === `toggle_${cmp.id}`}
                          onClick={() => void handleToggleCampaignStatus(cmp)}
                          className="p-1.5 text-slate-600 hover:text-jf-navy bg-white border border-jf-border hover:border-jf-blue rounded-lg cursor-pointer disabled:opacity-50"
                          title={
                            cmp.status === 'active'
                              ? isFr
                                ? 'Mettre en pause'
                                : 'Pause campaign'
                              : isFr
                                ? 'Activer'
                                : 'Resume campaign'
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
                          className="p-1.5 text-slate-500 hover:text-rose-600 bg-white border border-jf-border hover:border-rose-300 rounded-lg cursor-pointer disabled:opacity-50"
                          title={isFr ? 'Supprimer la campagne' : 'Delete campaign'}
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

        {/* Journal d'activité (Right 5 columns) */}
        <section className="lg:col-span-5 bg-white border border-jf-border rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-jf-blue" />
              <h2 className="text-sm font-bold text-jf-navy">
                {isFr ? 'Journal d’activité' : 'Activity log'}
              </h2>
            </div>

            {campaigns.length > 0 && (
              <select
                aria-label={isFr ? 'Filtrer le journal par campagne' : 'Filter activity by campaign'}
                value={activityCampaignFilter}
                onChange={(e) => setActivityCampaignFilter(e.target.value)}
                className="px-2 py-1 text-[11px] bg-white border border-jf-border rounded-md text-slate-700 max-w-[170px]"
              >
                <option value="all">{isFr ? 'Toutes les campagnes' : 'All campaigns'}</option>
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {filteredActivityLog.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-jf-border rounded-lg">
              {isFr
                ? 'Aucune activité enregistrée pour le moment. Les créations de campagnes, recherches et envois apparaîtront ici.'
                : 'No activity recorded yet. Campaign creations, searches, and applications will appear here.'}
            </div>
          ) : (
            <ul className="divide-y divide-jf-border max-h-[420px] overflow-y-auto pr-1">
              {filteredActivityLog.map((entry) => (
                <li key={entry.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-semibold text-jf-navy leading-snug">{entry.title}</p>
                    <span className="text-[11px] text-slate-400 whitespace-nowrap tabular-nums">
                      {formatDateTime(entry.createdAt, isFr)}
                    </span>
                  </div>
                  {entry.description && (
                    <p className="text-[11px] text-slate-600 leading-relaxed">{entry.description}</p>
                  )}
                  {entry.campaignName && (
                    <p className="text-[11px] text-slate-400">{entry.campaignName}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Selected Campaign Results & Opportunities */}
      {selectedCampaign && (
        <section className="bg-white border border-jf-border rounded-xl p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-jf-border">
            <div>
              <h2 className="text-sm font-bold text-jf-navy">
                {isFr
                  ? `Offres identifiées — ${selectedCampaign.name}`
                  : `Discovered openings — ${selectedCampaign.name}`}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {isFr
                  ? 'Offres vérifiées issues des plateformes d’emploi et des pages carrières officielles des entreprises.'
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
                  placeholder={isFr ? 'Filtrer par poste, entreprise...' : 'Filter by role, company...'}
                  className="pl-8 pr-3 py-1.5 text-xs border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue bg-white w-48"
                />
              </div>

              <select
                value={sourceFilter}
                onChange={(e) =>
                  setSourceFilter(
                    e.target.value as 'all' | 'api_discovery' | 'hidden_discovery' | 'employer_direct'
                  )
                }
                className="px-2.5 py-1.5 text-xs border border-jf-border rounded-lg bg-white"
              >
                <option value="all">{isFr ? 'Toutes les sources' : 'All sources'}</option>
                <option value="api_discovery">{isFr ? 'Offres publiées' : 'Published jobs'}</option>
                <option value="hidden_discovery">{isFr ? 'Pages carrières' : 'Career pages'}</option>
                <option value="employer_direct">{isFr ? 'Offres directes' : 'Direct openings'}</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-jf-border rounded-lg bg-white"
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
            <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-jf-blue" />
              <span>{isFr ? 'Chargement des offres...' : 'Loading opportunities...'}</span>
            </div>
          ) : filteredOpportunities.length === 0 ? (
            <div className="py-10 text-center space-y-3 border border-dashed border-jf-border rounded-lg">
              <p className="text-xs text-slate-600">
                {opportunities.length === 0
                  ? isFr
                    ? 'Aucune offre chargée pour cette campagne. Lancez une recherche pour découvrir des offres réelles correspondant à vos critères.'
                    : 'No offers loaded for this campaign yet. Launch a search to find real verified openings.'
                  : isFr
                    ? 'Aucune offre ne correspond à vos filtres actuels.'
                    : 'No offers match your current filters.'}
              </p>
              {opportunities.length === 0 && (
                <button
                  type="button"
                  disabled={runningCampaignId === selectedCampaign.id}
                  onClick={() => void handleRunCampaign(selectedCampaign.id)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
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
                    className="p-4 rounded-xl border border-jf-border bg-white space-y-3"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-jf-navy">{opp.roleTitle}</span>
                          <span className="text-xs font-medium text-slate-700">— {opp.companyName}</span>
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
                            <span className="inline-flex items-center gap-1 text-jf-blue font-medium">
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
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border ${
                            opp.status === 'sent' ||
                            opp.status === 'confirmed' ||
                            opp.status === 'interview' ||
                            opp.status === 'offer'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : opp.status === 'action_required'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : opp.status === 'failed' || opp.status === 'rejected'
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-jf-ice text-jf-navy border-jf-border'
                          }`}
                        >
                          {statusLabel(opp.status)}
                        </span>

                        <button
                          type="button"
                          disabled={downloadingOppId === opp.id}
                          onClick={() => void handleDownloadTailoredPdf(opp)}
                          className="px-2.5 py-1.5 text-xs font-semibold text-jf-navy bg-white border border-jf-border hover:border-jf-blue disabled:opacity-50 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                        >
                          {downloadingOppId === opp.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5 text-jf-blue" />
                          )}
                          <span>CV PDF</span>
                        </button>

                        {isSentOrBeyond && !isOpened && (
                          <button
                            type="button"
                            disabled={busyAction === `open_${opp.id}`}
                            onClick={() => void handleMarkOppOpened(opp)}
                            className="px-2.5 py-1.5 text-xs font-semibold text-jf-blue bg-jf-ice border border-jf-border hover:border-jf-blue disabled:opacity-50 rounded-lg inline-flex items-center gap-1 cursor-pointer"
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
                            })
                          }
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-lg inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>{isFr ? 'Postuler' : 'Apply'}</span>
                        </button>

                        {safeUrl && (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1.5 text-xs font-semibold text-jf-blue bg-jf-ice border border-jf-border hover:border-jf-blue rounded-lg inline-flex items-center gap-1"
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
                          className="px-2 py-1.5 text-[11px] bg-white border border-jf-border rounded-lg"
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
                          className="p-1.5 text-slate-500 hover:text-jf-navy border border-jf-border rounded-lg cursor-pointer"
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
                      <div className="pt-3 border-t border-jf-border grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                        <div className="space-y-2">
                          <div className="font-semibold text-jf-navy flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5">
                              <FileText className="w-3.5 h-3.5 text-jf-blue" />
                              <span>{isFr ? 'Lettre préparée' : 'Prepared cover letter'}</span>
                            </span>
                            {opp.coverLetterPreview && (
                              <button
                                type="button"
                                onClick={() => void handleCopyCoverLetter(opp)}
                                className="text-[11px] text-jf-blue hover:underline inline-flex items-center gap-1 cursor-pointer"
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
                          <pre className="p-3 bg-jf-ice border border-jf-border rounded-lg whitespace-pre-wrap font-sans text-xs text-slate-700 max-h-52 overflow-y-auto">
                            {opp.coverLetterPreview ||
                              (isFr
                                ? 'Cliquez sur « Postuler » pour préparer votre candidature.'
                                : 'Click "Apply" to prepare your application.')}
                          </pre>
                        </div>

                        <div className="space-y-2">
                          <div className="font-semibold text-jf-navy">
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

          {/* Compact Search History for Selected Campaign */}
          {runs.length > 0 && (
            <div className="pt-4 border-t border-jf-border space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-jf-navy inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-jf-blue" />
                  <span>{isFr ? 'Historique des recherches' : 'Search history'}</span>
                </h3>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  {runs.length} {isFr ? 'dernière(s)' : 'recent'}
                </span>
              </div>
              <div className="overflow-x-auto border border-jf-border rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-jf-ice border-b border-jf-border text-slate-600">
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Date' : 'Date'}</th>
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Offres publiées' : 'Published'}</th>
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Pages carrières' : 'Career pages'}</th>
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Filtrées' : 'Filtered'}</th>
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Envoyées' : 'Sent'}</th>
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Statut' : 'Status'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-jf-border">
                    {runs.slice(0, 6).map((run) => (
                      <tr key={run.id}>
                        <td className="py-2 px-3 text-[11px] whitespace-nowrap tabular-nums">
                          {formatDateTime(run.startedAt, isFr)}
                        </td>
                        <td className="py-2 px-3 tabular-nums font-medium text-jf-navy">
                          {run.apiDiscoveredCount}
                        </td>
                        <td className="py-2 px-3 tabular-nums font-medium text-jf-blue">
                          {run.hiddenDiscoveredCount}
                        </td>
                        <td className="py-2 px-3 tabular-nums text-slate-600">
                          {run.duplicatesRemovedCount + run.excludedFilteredCount}
                        </td>
                        <td className="py-2 px-3 tabular-nums font-medium text-emerald-700">
                          {run.sentCount}
                        </td>
                        <td className="py-2 px-3 text-[11px] font-medium">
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
