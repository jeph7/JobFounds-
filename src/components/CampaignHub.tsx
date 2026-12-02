import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Ban,
  Building2,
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
  FileText,
  Globe,
  Loader2,
  Lock,
  Mail,
  Pause,
  Play,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { CandidateProfile, CvDocument, Lang } from '../types';
import {
  addExcludedCompanyApi,
  BillingEntitlements,
  CampaignMatchTier,
  CampaignOpportunityRecord,
  CampaignOpportunityStatus,
  CampaignPayloadInput,
  CampaignRecord,
  CampaignRunRecord,
  CompanyEstimateResponse,
  createCampaignApi,
  deleteCampaignApi,
  downloadCampaignTailoredCvPdf,
  estimateCampaignCompanies,
  fetchCampaignOpportunities,
  fetchCampaigns,
  removeExcludedCompanyApi,
  runCampaignNowApi,
  updateCampaignApi,
  updateCampaignOpportunityStatusApi,
  UserExcludedCompanyRecord,
} from '../utils/api';
import { safeExternalUrl } from '../utils/safeUrl';
import type { ApplicationModalTarget } from './ApplicationSubmissionModal';
import { CampaignConversationAssistant } from './CampaignConversationAssistant';

interface CampaignHubProps {
  lang: Lang;
  profile: CandidateProfile;
  cvVersions?: CvDocument[];
  activeCvId?: string;
  signedIn: boolean;
  entitlements: BillingEntitlements | null;
  onRequireSignIn: () => void;
  onUpgradePlan: () => void;
  onOpenApplyModal: (target: ApplicationModalTarget) => void;
  onNotify: (msg: string) => void;
  onRefreshApplications?: () => void;
}

const SECTOR_OPTIONS = [
  'Technology & SaaS',
  'FinTech & Banking',
  'Artificial Intelligence & Data',
  'Cloud & DevOps',
  'Cybersecurity',
  'E-Commerce & Retail',
  'Healthcare & Biotech',
  'Consulting & Professional Services',
  'Telecommunications',
  'Energy & CleanTech',
  'Logistics & Supply Chain',
  'Education & EdTech',
  'Media & Creative Tech',
  'Humanitarian & NGO',
  'Hospitality & Travel',
  'Manufacturing & Engineering',
];

const WORK_MODE_OPTIONS = ['Remote', 'Hybrid', 'On-site'];
const CONTRACT_OPTIONS = ['Full-time', 'Contract', 'Freelance', 'Internship', 'Part-time'];
const EXPERIENCE_OPTIONS = ['Entry', 'Mid-level', 'Senior', 'Lead / Staff', 'Executive'];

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

function buildDefaultSignature(profile: CandidateProfile): string {
  const extra = profile as CandidateProfile & { email?: string; phone?: string };
  const lines = [
    profile.fullName?.trim() || '',
    profile.currentTitle?.trim() || '',
    extra.email?.trim() || '',
    extra.phone?.trim() || '',
    profile.originCountry?.trim() || '',
  ].filter(Boolean);
  return lines.join('\n');
}

export function CampaignHub({
  lang,
  profile,
  cvVersions = [],
  activeCvId = '',
  signedIn,
  entitlements,
  onRequireSignIn,
  onUpgradePlan,
  onOpenApplyModal,
  onNotify,
  onRefreshApplications,
}: CampaignHubProps) {
  const isFr = lang === 'fr';
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>([]);
  const [exclusions, setExclusions] = useState<UserExcludedCompanyRecord[]>([]);
  const [liveEntitlements, setLiveEntitlements] = useState<BillingEntitlements | null>(entitlements);
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>('');
  const [opportunities, setOpportunities] = useState<CampaignOpportunityRecord[]>([]);
  const [runs, setRuns] = useState<CampaignRunRecord[]>([]);

  const [loading, setLoading] = useState(false);
  const [oppsLoading, setOppsLoading] = useState(false);
  const [runningCampaignId, setRunningCampaignId] = useState<string | null>(null);
  const [launchStageIndex, setLaunchStageIndex] = useState(0);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Filters on active campaign dashboard
  const [engineFilter, setEngineFilter] = useState<'all' | 'api_discovery' | 'hidden_discovery' | 'employer_direct'>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [oppSearch, setOppSearch] = useState('');
  const [expandedOppId, setExpandedOppId] = useState<string | null>(null);
  const [downloadingOppId, setDownloadingOppId] = useState<string | null>(null);
  const [copiedOppId, setCopiedOppId] = useState<string | null>(null);

  // Exclusions panel
  const [showExclusionsPanel, setShowExclusionsPanel] = useState(false);
  const [newExcludedName, setNewExcludedName] = useState('');
  const [newExcludedReason, setNewExcludedReason] = useState('');

  // Conversational AI Creation Assistant + Quick Edit Wizard
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [editingCampaignId, setEditingCampaignId] = useState<string | null>(null);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [formName, setFormName] = useState('');
  const [formProfessions, setFormProfessions] = useState('');
  const [formJobTitles, setFormJobTitles] = useState('');
  const [formSkills, setFormSkills] = useState('');
  const [formCountries, setFormCountries] = useState('');
  const [formCities, setFormCities] = useState('');
  const [formRadiusKm, setFormRadiusKm] = useState(50);
  const [formWorkModes, setFormWorkModes] = useState<string[]>(['Remote', 'Hybrid']);
  const [formContractTypes, setFormContractTypes] = useState<string[]>(['Full-time']);
  const [formExperience, setFormExperience] = useState('Mid-level');
  const [formSalaryMin, setFormSalaryMin] = useState(0);
  const [formSalaryMax, setFormSalaryMax] = useState(0);
  const [formLanguages, setFormLanguages] = useState('');
  const [formSectors, setFormSectors] = useState<string[]>([]);
  const [formTargetCompanies, setFormTargetCompanies] = useState('');
  const [formExcludedDraft, setFormExcludedDraft] = useState<string[]>([]);
  const [wizardExcludedInput, setWizardExcludedInput] = useState('');
  const [formAutoApply, setFormAutoApply] = useState(false);
  const [formConsent, setFormConsent] = useState(false);
  const [formMinScore, setFormMinScore] = useState(65);
  const [formSignature, setFormSignature] = useState('');
  const [runImmediatelyOnSave, setRunImmediatelyOnSave] = useState(true);

  const [companyEstimate, setCompanyEstimate] = useState<CompanyEstimateResponse | null>(null);
  const [estimateLoading, setEstimateLoading] = useState(false);

  const effectiveEntitlements = liveEntitlements || entitlements;
  const canUseAutoCampaign = Boolean(effectiveEntitlements?.isPremium || effectiveEntitlements?.isAdmin);

  const selectedCampaign = useMemo(
    () => campaigns.find((c) => c.id === selectedCampaignId) || campaigns[0] || null,
    [campaigns, selectedCampaignId]
  );

  const loadCampaignsData = useCallback(async () => {
    if (!signedIn) return;
    setLoading(true);
    setErrorBanner(null);
    try {
      const res = await fetchCampaigns();
      setCampaigns(res.campaigns || []);
      setExclusions(res.exclusions || []);
      if (res.entitlements) setLiveEntitlements(res.entitlements);
      if (res.campaigns?.length > 0) {
        setSelectedCampaignId((prev) =>
          prev && res.campaigns.some((c) => c.id === prev) ? prev : res.campaigns[0].id
        );
      } else {
        setSelectedCampaignId('');
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Impossible de charger vos campagnes.'
            : 'Failed to load campaigns.'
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
        if (res.campaign) {
          setCampaigns((prev) =>
            prev.map((c) => (c.id === res.campaign.id ? res.campaign : c))
          );
        }
      } catch (err) {
        setErrorBanner(
          err instanceof Error
            ? err.message
            : isFr
              ? 'Erreur lors du chargement des offres de campagne.'
              : 'Failed to load campaign opportunities.'
        );
      } finally {
        setOppsLoading(false);
      }
    },
    [signedIn, isFr]
  );

  useEffect(() => {
    void loadCampaignsData();
  }, [loadCampaignsData]);

  useEffect(() => {
    if (selectedCampaign?.id) {
      void loadSelectedOpportunities(selectedCampaign.id);
    }
  }, [selectedCampaign?.id, loadSelectedOpportunities]);

  // Live verified company estimate whenever wizard Step 2/3 filters change
  useEffect(() => {
    if (!wizardOpen || !signedIn) return;
    const timer = window.setTimeout(() => {
      setEstimateLoading(true);
      estimateCampaignCompanies({
        sectors: formSectors,
        countries: parseCsvList(formCountries),
        excludedCompanies: Array.from(
          new Set([...exclusions.map((e) => e.companyName), ...formExcludedDraft])
        ),
      })
        .then((res) => setCompanyEstimate(res))
        .catch(() => {})
        .finally(() => setEstimateLoading(false));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [wizardOpen, signedIn, formSectors, formCountries, formExcludedDraft, exclusions]);

  // Animate honest multi-stage progress while dual-engine scan executes
  useEffect(() => {
    if (!runningCampaignId) {
      setLaunchStageIndex(0);
      return;
    }
    setLaunchStageIndex(0);
    const id = window.setInterval(() => {
      setLaunchStageIndex((prev) => (prev < 3 ? prev + 1 : 3));
    }, 1800);
    return () => window.clearInterval(id);
  }, [runningCampaignId]);

  const openCreateWizard = () => {
    if (!signedIn) {
      onRequireSignIn();
      return;
    }
    setWizardOpen(false);
    setEditingCampaignId(null);
    setErrorBanner(null);
    setAssistantOpen(true);
  };

  const handleLaunchFromAssistant = async (
    payload: CampaignPayloadInput,
    runImmediately: boolean
  ) => {
    const res = await createCampaignApi(payload);
    const savedCampaign = res.campaign;
    setExclusions(res.exclusions || exclusions);
    setCampaigns((prev) => [savedCampaign, ...prev]);
    setSelectedCampaignId(savedCampaign.id);
    setAssistantOpen(false);
    onNotify(
      isFr
        ? `Campagne « ${savedCampaign.name} » créée.`
        : `Campaign "${savedCampaign.name}" created.`
    );
    if (runImmediately) {
      await handleRunCampaignNow(savedCampaign.id);
    } else {
      await loadSelectedOpportunities(savedCampaign.id);
    }
  };

  const openEditWizard = (campaign: CampaignRecord) => {
    setEditingCampaignId(campaign.id);
    setWizardStep(1);
    setFormName(campaign.name);
    setFormProfessions(campaign.professions.join(', '));
    setFormJobTitles(campaign.jobTitles.join(', '));
    setFormSkills(campaign.skills.join(', '));
    setFormCountries(campaign.countries.join(', '));
    setFormCities(campaign.cities.join(', '));
    setFormRadiusKm(campaign.radiusKm || 50);
    setFormWorkModes(campaign.workModes.length > 0 ? campaign.workModes : ['Remote']);
    setFormContractTypes(campaign.contractTypes.length > 0 ? campaign.contractTypes : ['Full-time']);
    setFormExperience(campaign.experienceLevel || 'Mid-level');
    setFormSalaryMin(campaign.salaryMin || 0);
    setFormSalaryMax(campaign.salaryMax || 0);
    setFormLanguages(campaign.languages.join(', '));
    setFormSectors(campaign.sectors || []);
    setFormTargetCompanies(campaign.targetCompanies.join(', '));
    setFormExcludedDraft(
      Array.from(new Set([...exclusions.map((e) => e.companyName), ...(campaign.excludedCompanies || [])]))
    );
    setWizardExcludedInput('');
    setFormAutoApply(Boolean(campaign.autoApplyEnabled));
    setFormConsent(Boolean(campaign.consentGranted));
    setFormMinScore(campaign.minMatchScore || 65);
    setFormSignature(campaign.emailSignature || buildDefaultSignature(profile));
    setRunImmediatelyOnSave(false);
    setErrorBanner(null);
    setWizardOpen(true);
  };

  const toggleSelection = (list: string[], value: string, setter: (next: string[]) => void) => {
    if (list.includes(value)) {
      setter(list.filter((item) => item !== value));
    } else {
      setter([...list, value]);
    }
  };

  const handleAddWizardExclusion = () => {
    const clean = wizardExcludedInput.trim();
    if (!clean) return;
    if (!formExcludedDraft.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      setFormExcludedDraft((prev) => [...prev, clean]);
    }
    setWizardExcludedInput('');
  };

  const handleSaveCampaign = async () => {
    const cleanName = formName.trim();
    if (cleanName.length < 2) {
      setErrorBanner(
        isFr ? 'Veuillez indiquer un nom de campagne.' : 'Please provide a campaign name.'
      );
      setWizardStep(1);
      return;
    }
    if (formAutoApply && !canUseAutoCampaign) {
      setErrorBanner(
        isFr
          ? 'Les campagnes automatisées nécessitent le Plan Premium.'
          : 'Automated campaigns require the Premium plan.'
      );
      setWizardStep(4);
      return;
    }
    if (formAutoApply && !formConsent) {
      setErrorBanner(
        isFr
          ? 'Veuillez confirmer votre consentement explicite avant de lancer l’automatisation.'
          : 'Please confirm your explicit consent before enabling automation.'
      );
      setWizardStep(5);
      return;
    }

    setBusyAction('save_campaign');
    setErrorBanner(null);
    const payload: CampaignPayloadInput = {
      name: cleanName,
      status: 'active',
      professions: parseCsvList(formProfessions),
      jobTitles: parseCsvList(formJobTitles),
      sectors: formSectors,
      skills: parseCsvList(formSkills),
      countries: parseCsvList(formCountries),
      cities: parseCsvList(formCities),
      radiusKm: Math.max(0, Number(formRadiusKm) || 50),
      workModes: formWorkModes,
      contractTypes: formContractTypes,
      salaryMin: Math.max(0, Number(formSalaryMin) || 0),
      salaryMax: Math.max(0, Number(formSalaryMax) || 0),
      experienceLevel: formExperience,
      languages: parseCsvList(formLanguages),
      targetCompanies: parseCsvList(formTargetCompanies),
      excludedCompanies: formExcludedDraft,
      emailSignature: formSignature.trim(),
      autoApplyEnabled: Boolean(formAutoApply && canUseAutoCampaign),
      consentGranted: Boolean(formConsent),
      minMatchScore: formMinScore,
    };

    try {
      let savedCampaign: CampaignRecord;
      if (editingCampaignId) {
        const res = await updateCampaignApi(editingCampaignId, payload);
        savedCampaign = res.campaign;
        setExclusions(res.exclusions || exclusions);
        setCampaigns((prev) => prev.map((c) => (c.id === savedCampaign.id ? savedCampaign : c)));
        onNotify(isFr ? 'Campagne mise à jour.' : 'Campaign updated.');
      } else {
        const res = await createCampaignApi(payload);
        savedCampaign = res.campaign;
        setExclusions(res.exclusions || exclusions);
        setCampaigns((prev) => [savedCampaign, ...prev]);
        setSelectedCampaignId(savedCampaign.id);
        onNotify(
          isFr
            ? `Campagne « ${savedCampaign.name} » créée.`
            : `Campaign "${savedCampaign.name}" created.`
        );
      }

      setWizardOpen(false);
      setEditingCampaignId(null);

      if (runImmediatelyOnSave) {
        await handleRunCampaignNow(savedCampaign.id);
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

  const handleRunCampaignNow = async (campaignId: string) => {
    setRunningCampaignId(campaignId);
    setErrorBanner(null);
    try {
      const res = await runCampaignNowApi(campaignId, true);
      setCampaigns((prev) => prev.map((c) => (c.id === res.campaign.id ? res.campaign : c)));
      setOpportunities(res.opportunities || []);
      await loadSelectedOpportunities(campaignId);
      if (res.run.sentCount > 0) {
        onRefreshApplications?.();
      }
      onNotify(
        isFr
          ? `Double moteur terminé : ${res.run.apiDiscoveredCount} offres API + ${res.run.hiddenDiscoveredCount} offres cachées · ${res.run.sentCount} envoyée(s), ${res.run.actionRequiredCount} action(s) requise(s).`
          : `Dual engine finished: ${res.run.apiDiscoveredCount} API jobs + ${res.run.hiddenDiscoveredCount} hidden jobs · ${res.run.sentCount} sent, ${res.run.actionRequiredCount} action required.`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Échec de l’exécution du double moteur.'
            : 'Dual-engine execution failed.'
      );
    } finally {
      setRunningCampaignId(null);
    }
  };

  const handleToggleCampaignStatus = async (campaign: CampaignRecord) => {
    const nextStatus = campaign.status === 'active' ? 'paused' : 'active';
    setBusyAction(`status_${campaign.id}`);
    setErrorBanner(null);
    try {
      const res = await updateCampaignApi(campaign.id, { status: nextStatus });
      setCampaigns((prev) => prev.map((c) => (c.id === res.campaign.id ? res.campaign : c)));
      onNotify(
        nextStatus === 'active'
          ? isFr
            ? 'Campagne réactivée.'
            : 'Campaign resumed.'
          : isFr
            ? 'Campagne mise en pause.'
            : 'Campaign paused.'
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Status update failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteCampaign = async (campaign: CampaignRecord) => {
    setBusyAction(`del_${campaign.id}`);
    setErrorBanner(null);
    try {
      await deleteCampaignApi(campaign.id);
      const remaining = campaigns.filter((c) => c.id !== campaign.id);
      setCampaigns(remaining);
      setSelectedCampaignId(remaining[0]?.id || '');
      if (remaining.length === 0) {
        setOpportunities([]);
        setRuns([]);
      }
      onNotify(isFr ? 'Campagne supprimée.' : 'Campaign deleted.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddGlobalExclusion = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newExcludedName.trim();
    if (name.length < 2) return;
    setBusyAction('add_exclusion');
    setErrorBanner(null);
    try {
      const res = await addExcludedCompanyApi(name, newExcludedReason.trim());
      setExclusions(res.exclusions || []);
      setNewExcludedName('');
      setNewExcludedReason('');
      onNotify(
        isFr
          ? `${name} ajoutée à vos entreprises exclues (bloquée sur les 2 moteurs).`
          : `${name} added to excluded companies (blocked across both engines).`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to add exclusion.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveGlobalExclusion = async (id: string) => {
    setBusyAction(`rm_ex_${id}`);
    try {
      const res = await removeExcludedCompanyApi(id);
      setExclusions(res.exclusions || []);
      onNotify(isFr ? 'Exclusion retirée.' : 'Exclusion removed.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to remove exclusion.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateOppStatus = async (
    opp: CampaignOpportunityRecord,
    nextStatus: CampaignOpportunityStatus
  ) => {
    if (!selectedCampaign) return;
    setBusyAction(`opp_${opp.id}`);
    try {
      const res = await updateCampaignOpportunityStatusApi(selectedCampaign.id, opp.id, {
        status: nextStatus,
      });
      setOpportunities((prev) => prev.map((o) => (o.id === opp.id ? res.opportunity : o)));
      if (res.campaign) {
        setCampaigns((prev) => prev.map((c) => (c.id === res.campaign!.id ? res.campaign! : c)));
      }
      onNotify(isFr ? 'Statut mis à jour.' : 'Opportunity status updated.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadTailoredPdf = async (opp: CampaignOpportunityRecord) => {
    if (!selectedCampaign) return;
    setDownloadingOppId(opp.id);
    setErrorBanner(null);
    try {
      const slug = `${opp.companyName}_${opp.roleTitle}`
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .slice(0, 48);
      await downloadCampaignTailoredCvPdf(selectedCampaign.id, opp.id, `CV_${slug}.pdf`);
      onNotify(
        isFr
          ? `CV PDF ATS adapté pour ${opp.companyName} téléchargé.`
          : `Tailored ATS PDF CV for ${opp.companyName} downloaded.`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Impossible de générer le CV PDF.'
            : 'Unable to download tailored PDF CV.'
      );
    } finally {
      setDownloadingOppId(null);
    }
  };

  const handleCopyCoverLetter = async (opp: CampaignOpportunityRecord) => {
    const text = (opp.coverLetterPreview || '').trim();
    if (!text) {
      onNotify(
        isFr
          ? 'Aucune lettre préparée disponible — cliquez sur « Postuler » pour la générer.'
          : 'No prepared cover letter yet — click "Apply" to generate one.'
      );
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopiedOppId(opp.id);
      onNotify(
        isFr
          ? `Lettre de motivation + signature copiées pour ${opp.companyName}.`
          : `Cover letter & signature copied for ${opp.companyName}.`
      );
      window.setTimeout(() => {
        setCopiedOppId((prev) => (prev === opp.id ? null : prev));
      }, 2200);
    } catch {
      setErrorBanner(
        isFr
          ? 'Accès au presse-papiers refusé par le navigateur.'
          : 'Clipboard access denied by browser.'
      );
    }
  };

  const filteredOpportunities = useMemo(() => {
    const q = oppSearch.trim().toLowerCase();
    return opportunities.filter((o) => {
      if (engineFilter !== 'all' && o.engineSource !== engineFilter) return false;
      if (statusFilter === 'sent') {
        if (!['sent', 'reply_received', 'interview', 'offer', 'rejected'].includes(o.status)) {
          return false;
        }
      } else if (statusFilter !== 'all' && o.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return `${o.companyName} ${o.roleTitle} ${o.location} ${o.sourceName} ${o.skills.join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [opportunities, engineFilter, statusFilter, oppSearch]);

  const statusLabel = (st: CampaignOpportunityStatus): string => {
    const mapFr: Record<CampaignOpportunityStatus, string> = {
      discovered: 'Découverte',
      analyzing: 'En analyse',
      verified: 'Vérifiée',
      matched: 'Pertinente',
      prepared: 'Préparée',
      pending_apply: 'En attente d’envoi',
      sent: 'Envoyée',
      confirmed: 'Confirmée',
      action_required: 'Action requise',
      reply_received: 'Réponse reçue',
      interview: 'Entretien',
      offer: 'Offre reçue',
      rejected: 'Refusée',
      expired: 'Expirée',
      failed: 'Échec envoi',
      excluded: 'Exclue',
    };
    const mapEn: Record<CampaignOpportunityStatus, string> = {
      discovered: 'Discovered',
      analyzing: 'Analyzing',
      verified: 'Verified',
      matched: 'Matched',
      prepared: 'Prepared',
      pending_apply: 'Pending apply',
      sent: 'Sent',
      confirmed: 'Confirmed',
      action_required: 'Action required',
      reply_received: 'Reply received',
      interview: 'Interview',
      offer: 'Offer',
      rejected: 'Rejected',
      expired: 'Expired',
      failed: 'Delivery failed',
      excluded: 'Excluded',
    };
    return isFr ? mapFr[st] || st : mapEn[st] || st;
  };

  const resolveTierMeta = (score: number, tier?: CampaignMatchTier) => {
    const t: CampaignMatchTier =
      tier || (score >= 95 ? 'excellent' : score >= 85 ? 'strong' : score >= 70 ? 'interesting' : 'low');
    if (t === 'excellent') {
      return {
        label: isFr ? 'Excellente' : 'Excellent',
        cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    }
    if (t === 'strong') {
      return {
        label: isFr ? 'Très forte' : 'Strong',
        cls: 'bg-sky-50 text-sky-800 border-sky-200',
      };
    }
    if (t === 'interesting') {
      return {
        label: isFr ? 'Intéressante' : 'Good fit',
        cls: 'bg-jf-ice text-jf-navy border-jf-border',
      };
    }
    return {
      label: isFr ? 'Faible' : 'Low fit',
      cls: 'bg-slate-100 text-slate-600 border-slate-200',
    };
  };

  if (!signedIn) {
    return (
      <section className="bg-white border border-jf-border rounded-xl p-10 text-center space-y-4">
        <Radar className="w-9 h-9 text-jf-blue mx-auto" />
        <div className="space-y-1.5 max-w-xl mx-auto">
          <h2 className="font-display text-xl font-semibold text-jf-navy">
            {isFr
              ? 'Campagnes Intelligentes Double-Moteur'
              : 'Dual-Engine Intelligent Job Campaigns'}
          </h2>
          <p className="text-sm text-slate-600">
            {isFr
              ? 'Connectez-vous pour configurer vos campagnes, explorer simultanément les API d’emploi et le moteur d’offres cachées, exclure des entreprises et suivre vos candidatures réelles.'
              : 'Sign in to configure targeted campaigns, simultaneously scan job APIs and hidden career portals, exclude companies, and track real applications.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onRequireSignIn}
          className="px-5 py-2.5 bg-jf-navy text-white text-sm font-semibold rounded-lg hover:bg-jf-dark cursor-pointer"
        >
          {isFr ? 'Se connecter pour démarrer' : 'Sign in to get started'}
        </button>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Action Header */}
      <section className="bg-white border border-jf-border rounded-xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-jf-blue uppercase tracking-wide">
            <Radar className="w-4 h-4" />
            <span>
              {isFr
                ? 'Candiboost · Double moteur API + Offres cachées'
                : 'Candiboost · Dual Engine (API + Hidden Discovery)'}
            </span>
          </div>
          <h1 className="font-display text-xl sm:text-2xl font-semibold text-jf-navy">
            {isFr ? 'Campagnes de recherche & d’envoi ciblé' : 'Smart Job Search & Application Campaigns'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 max-w-3xl">
            {isFr
              ? 'Chaque exécution interroge simultanément toutes les API connectées et le moteur JOBFOUNDS Hidden Discovery (ATS & pages carrières), déduplique les offres, applique vos exclusions et ne transmet que sur des canaux réels vérifiés.'
              : 'Each cycle queries all connected job APIs and the JOBFOUNDS Hidden Discovery engine (ATS & official career portals) simultaneously, deduplicates results, enforces excluded companies, and only submits through verified channels.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowExclusionsPanel((v) => !v)}
            className="px-3.5 py-2 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:border-jf-blue rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Ban className="w-3.5 h-3.5 text-rose-600" />
            <span>
              {isFr ? 'Entreprises exclues' : 'Excluded Companies'} ({exclusions.length})
            </span>
          </button>
          <button
            type="button"
            onClick={openCreateWizard}
            className="px-4 py-2 text-xs font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isFr ? 'Nouvelle campagne' : 'New Campaign'}</span>
          </button>
        </div>
      </section>

      {errorBanner && (
        <div
          role="alert"
          className="p-4 bg-rose-50 border border-rose-200 rounded-xl flex items-start justify-between gap-3 text-xs sm:text-sm text-rose-800"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-rose-700 hover:text-rose-900 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Global Excluded Companies Manager */}
      {showExclusionsPanel && (
        <section className="bg-white border border-jf-border rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-jf-border">
            <div>
              <h2 className="text-sm font-semibold text-jf-navy flex items-center gap-1.5">
                <Ban className="w-4 h-4 text-rose-600" />
                <span>
                  {isFr
                    ? 'Liste globale des entreprises exclues'
                    : 'Global Excluded Companies List'}
                </span>
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {isFr
                  ? 'Toute entreprise listée ici est strictement ignorée par le moteur API, le moteur Hidden Discovery et l’Auto-Apply. Aucune candidature ne lui sera jamais envoyée.'
                  : 'Every company listed here is strictly ignored by the API engine, Hidden Discovery engine, and Auto-Apply. No application will ever be sent to them.'}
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

          <form onSubmit={handleAddGlobalExclusion} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <input
              type="text"
              required
              value={newExcludedName}
              onChange={(e) => setNewExcludedName(e.target.value)}
              placeholder={
                isFr ? 'Nom d’entreprise (ex. Google, Uber, Employeur actuel)' : 'Company name (e.g., Google, Uber, Current employer)'
              }
              className="sm:col-span-5 px-3 py-2 text-xs bg-jf-ice border border-jf-border rounded-lg"
            />
            <input
              type="text"
              value={newExcludedReason}
              onChange={(e) => setNewExcludedReason(e.target.value)}
              placeholder={isFr ? 'Motif optionnel (ex. employeur actuel)' : 'Optional reason (e.g., current employer)'}
              className="sm:col-span-5 px-3 py-2 text-xs bg-jf-ice border border-jf-border rounded-lg"
            />
            <button
              type="submit"
              disabled={busyAction === 'add_exclusion'}
              className="sm:col-span-2 px-3 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {busyAction === 'add_exclusion' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Ban className="w-3.5 h-3.5" />
              )}
              <span>{isFr ? 'Exclure' : 'Exclude'}</span>
            </button>
          </form>

          {exclusions.length === 0 ? (
            <p className="text-xs text-slate-500">
              {isFr ? 'Aucune entreprise exclue pour le moment.' : 'No excluded companies yet.'}
            </p>
          ) : (
            <div className="divide-y divide-jf-border border border-jf-border rounded-lg overflow-hidden">
              {exclusions.map((item) => (
                <div
                  key={item.id}
                  className="px-3.5 py-2.5 bg-white flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-jf-navy">{item.companyName}</span>
                    {item.reason && (
                      <span className="text-slate-500 ml-2">— {item.reason}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={busyAction === `rm_ex_${item.id}`}
                    onClick={() => void handleRemoveGlobalExclusion(item.id)}
                    className="text-slate-500 hover:text-rose-600 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Retirer' : 'Remove'}</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* CONVERSATIONAL AI CAMPAIGN CREATION ASSISTANT */}
      {assistantOpen && (
        <CampaignConversationAssistant
          lang={lang}
          profile={profile}
          cvVersions={cvVersions}
          activeCvId={activeCvId}
          canUseAutoCampaign={canUseAutoCampaign}
          onUpgradePlan={onUpgradePlan}
          onLaunchCampaign={handleLaunchFromAssistant}
          onClose={() => setAssistantOpen(false)}
        />
      )}

      {/* QUICK EDIT WIZARD (for existing campaigns) */}
      {wizardOpen && (
        <section className="bg-white border border-jf-navy/20 rounded-xl p-5 sm:p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-jf-border">
            <div>
              <h2 className="font-display text-lg font-semibold text-jf-navy">
                {editingCampaignId
                  ? isFr
                    ? 'Modifier la campagne'
                    : 'Edit Campaign'
                  : isFr
                    ? 'Créer une campagne intelligente'
                    : 'Create Intelligent Campaign'}
              </h2>
              <p className="text-xs text-slate-600">
                {isFr
                  ? `Étape ${wizardStep} sur 5 — Configuration réelle connectée aux moteurs de découverte`
                  : `Step ${wizardStep} of 5 — Real configuration wired to dual discovery engines`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setWizardOpen(false)}
              className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-jf-navy border border-jf-border rounded-lg cursor-pointer"
            >
              {isFr ? 'Fermer' : 'Close'}
            </button>
          </div>

          {/* Stepper Indicator */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {(
              [
                [1, isFr ? '1. Poste & Lieu' : '1. Role & Location'],
                [2, isFr ? '2. Secteurs' : '2. Sectors'],
                [3, isFr ? '3. Cibles & Exclusions' : '3. Targets & Exclusions'],
                [4, isFr ? '4. Mode & Signature' : '4. Mode & Signature'],
                [5, isFr ? '5. Lancement' : '5. Review & Launch'],
              ] as Array<[1 | 2 | 3 | 4 | 5, string]>
            ).map(([stepNum, label]) => (
              <button
                key={stepNum}
                type="button"
                onClick={() => setWizardStep(stepNum)}
                className={`px-2.5 py-2 text-left text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                  wizardStep === stepNum
                    ? 'bg-jf-navy text-white border-jf-navy'
                    : wizardStep > stepNum
                      ? 'bg-jf-ice text-jf-navy border-jf-blue/40'
                      : 'bg-white text-slate-500 border-jf-border'
                }`}
              >
                <span className="truncate block">{label}</span>
              </button>
            ))}
          </div>

          {/* STEP 1: Role, Skills, Location, Contract & Salary */}
          {wizardStep === 1 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <label className="space-y-1.5 md:col-span-2">
                <span className="font-semibold text-jf-navy">
                  {isFr ? 'Nom de la campagne *' : 'Campaign Name *'}
                </span>
                <input
                  type="text"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder={isFr ? 'Ex. Senior Fullstack Remote Europe' : 'e.g., Senior Fullstack Remote Europe'}
                  className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg text-sm"
                />
              </label>

              <label className="space-y-1.5">
                <span className="font-semibold text-jf-navy">
                  {isFr ? 'Métiers / Professions (séparés par virgules)' : 'Professions (comma-separated)'}
                </span>
                <input
                  type="text"
                  value={formProfessions}
                  onChange={(e) => setFormProfessions(e.target.value)}
                  placeholder="Software Engineer, Product Manager, Data Analyst"
                  className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg"
                />
              </label>

              <label className="space-y-1.5">
                <span className="font-semibold text-jf-navy">
                  {isFr ? 'Intitulés de postes ciblés' : 'Target Job Titles'}
                </span>
                <input
                  type="text"
                  value={formJobTitles}
                  onChange={(e) => setFormJobTitles(e.target.value)}
                  placeholder="Backend Engineer, Node.js Developer, Tech Lead"
                  className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg"
                />
              </label>

              <label className="space-y-1.5 md:col-span-2">
                <span className="font-semibold text-jf-navy">
                  {isFr ? 'Compétences clés' : 'Core Skills'}
                </span>
                <input
                  type="text"
                  value={formSkills}
                  onChange={(e) => setFormSkills(e.target.value)}
                  placeholder="TypeScript, React, Node.js, PostgreSQL, Docker, AWS"
                  className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg"
                />
              </label>

              <label className="space-y-1.5">
                <span className="font-semibold text-jf-navy">
                  {isFr ? 'Pays ciblés (laisser vide = international)' : 'Target Countries (empty = worldwide)'}
                </span>
                <input
                  type="text"
                  value={formCountries}
                  onChange={(e) => setFormCountries(e.target.value)}
                  placeholder="France, Canada, Germany, United States"
                  className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg"
                />
              </label>

              <div className="grid grid-cols-3 gap-2">
                <label className="col-span-2 space-y-1.5">
                  <span className="font-semibold text-jf-navy">
                    {isFr ? 'Villes' : 'Cities'}
                  </span>
                  <input
                    type="text"
                    value={formCities}
                    onChange={(e) => setFormCities(e.target.value)}
                    placeholder="Paris, Montreal, Berlin"
                    className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="font-semibold text-jf-navy">
                    {isFr ? 'Rayon (km)' : 'Radius (km)'}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    value={formRadiusKm}
                    onChange={(e) => setFormRadiusKm(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg font-mono tabular-nums"
                  />
                </label>
              </div>

              <div className="space-y-1.5">
                <span className="font-semibold text-jf-navy block">
                  {isFr ? 'Modes de travail' : 'Work Modes'}
                </span>
                <div className="flex flex-wrap gap-2">
                  {WORK_MODE_OPTIONS.map((mode) => {
                    const active = formWorkModes.includes(mode);
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => toggleSelection(formWorkModes, mode, setFormWorkModes)}
                        className={`px-3 py-1.5 rounded-lg border font-medium cursor-pointer ${
                          active
                            ? 'bg-jf-navy text-white border-jf-navy'
                            : 'bg-white text-slate-700 border-jf-border hover:border-jf-blue'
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
                <div className="flex flex-wrap gap-2">
                  {CONTRACT_OPTIONS.map((ct) => {
                    const active = formContractTypes.includes(ct);
                    return (
                      <button
                        key={ct}
                        type="button"
                        onClick={() => toggleSelection(formContractTypes, ct, setFormContractTypes)}
                        className={`px-3 py-1.5 rounded-lg border font-medium cursor-pointer ${
                          active
                            ? 'bg-jf-navy text-white border-jf-navy'
                            : 'bg-white text-slate-700 border-jf-border hover:border-jf-blue'
                        }`}
                      >
                        {ct}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="space-y-1.5">
                <span className="font-semibold text-jf-navy">
                  {isFr ? 'Niveau d’expérience' : 'Experience Level'}
                </span>
                <select
                  value={formExperience}
                  onChange={(e) => setFormExperience(e.target.value)}
                  className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg"
                >
                  {EXPERIENCE_OPTIONS.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {lvl}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="font-semibold text-jf-navy">
                  {isFr ? 'Langues de travail' : 'Working Languages'}
                </span>
                <input
                  type="text"
                  value={formLanguages}
                  onChange={(e) => setFormLanguages(e.target.value)}
                  placeholder="English, French"
                  className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg"
                />
              </label>

              <div className="grid grid-cols-2 gap-3 md:col-span-2">
                <label className="space-y-1.5">
                  <span className="font-semibold text-jf-navy">
                    {isFr ? 'Salaire minimum annuel (optionnel)' : 'Min Annual Salary (optional)'}
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={formSalaryMin}
                    onChange={(e) => setFormSalaryMin(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="font-semibold text-jf-navy">
                    {isFr ? 'Salaire maximum annuel (optionnel)' : 'Max Annual Salary (optional)'}
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={formSalaryMax}
                    onChange={(e) => setFormSalaryMax(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg font-mono tabular-nums"
                  />
                </label>
              </div>
            </div>
          )}

          {/* STEP 2: Individually Selectable Sectors + Live Real Verified Company Count */}
          {wizardStep === 2 && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-jf-navy">
                    {isFr
                      ? 'Sélectionnez individuellement vos secteurs d’activité'
                      : 'Select your target sectors individually'}
                  </h3>
                  <p className="text-xs text-slate-600">
                    {isFr
                      ? 'Cochez uniquement les secteurs pertinents. Laissez vide pour explorer tous les secteurs.'
                      : 'Check only the sectors that match your goals. Leave empty to cover all sectors.'}
                  </p>
                </div>
                {formSectors.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setFormSectors([])}
                    className="text-xs font-medium text-jf-blue hover:underline cursor-pointer"
                  >
                    {isFr ? 'Tout désélectionner' : 'Clear selection'}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {SECTOR_OPTIONS.map((sec) => {
                  const checked = formSectors.includes(sec);
                  return (
                    <label
                      key={sec}
                      className={`p-3 rounded-lg border text-xs flex items-center gap-2.5 cursor-pointer transition-colors ${
                        checked
                          ? 'bg-jf-ice border-jf-navy text-jf-navy font-semibold'
                          : 'bg-white border-jf-border text-slate-700 hover:border-jf-blue'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelection(formSectors, sec, setFormSectors)}
                      />
                      <span>{sec}</span>
                    </label>
                  );
                })}
              </div>

              {/* Real Database Verified Companies Estimate */}
              <div className="p-4 bg-jf-ice border border-jf-border rounded-xl space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-jf-navy flex items-center gap-1.5">
                      <Building2 className="w-4 h-4 text-jf-blue" />
                      <span>
                        {isFr
                          ? 'Entreprises réelles vérifiées correspondant à vos critères (base JOBFOUNDS)'
                          : 'Real Verified Companies Matching Your Filters (JOBFOUNDS Database)'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      {isFr
                        ? 'Comptage exact issu des entreprises enregistrées (hors exclusions). Les moteurs API et Hidden Discovery exploreront également des milliers d’offres externes en direct.'
                        : 'Exact count from verified companies in the database (excluding blocked companies). Live API and Hidden Discovery engines will also query external boards in real time.'}
                    </p>
                  </div>
                  <div className="text-right">
                    {estimateLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin text-jf-blue ml-auto" />
                    ) : (
                      <div className="font-mono text-xl font-bold tabular-nums text-jf-navy">
                        {companyEstimate?.verifiedCompanyCount ?? 0}
                        <span className="text-xs font-normal text-slate-500 ml-1">
                          / {companyEstimate?.totalDatabaseCompanies ?? 0}
                        </span>
                      </div>
                    )}
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {companyEstimate?.activeCareerJobsCount ?? 0}{' '}
                      {isFr ? 'postes carrières indexés' : 'indexed career jobs'}
                    </div>
                  </div>
                </div>

                {companyEstimate && companyEstimate.sampleCompanies.length > 0 && (
                  <div className="pt-2 border-t border-jf-border flex flex-wrap gap-2">
                    {companyEstimate.sampleCompanies.map((sc) => (
                      <span
                        key={sc.id}
                        className="px-2.5 py-1 text-[11px] bg-white border border-jf-border rounded-md text-jf-navy"
                      >
                        {sc.name}{' '}
                        <span className="text-slate-400">
                          ({sc.country} · {sc.activeJobsCount})
                        </span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 3: Target Companies & Excluded Companies */}
          {wizardStep === 3 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
              <div className="p-4 border border-jf-border rounded-xl space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-jf-navy">
                    {isFr ? 'Entreprises prioritaires (optionnel)' : 'Target Companies (optional)'}
                  </h3>
                  <p className="text-slate-600 mt-0.5">
                    {isFr
                      ? 'Saisissez les entreprises que vous souhaitez cibler en priorité (séparées par des virgules).'
                      : 'Enter specific companies you want to prioritize (comma-separated).'}
                  </p>
                </div>
                <textarea
                  rows={4}
                  value={formTargetCompanies}
                  onChange={(e) => setFormTargetCompanies(e.target.value)}
                  placeholder="Stripe, Datadog, Doctolib, Figma, Notion"
                  className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg"
                />
                {effectiveEntitlements?.quotas && effectiveEntitlements.quotas.maxTargetCompanies >= 0 && (
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    {isFr
                      ? `Limite de votre formule : ${effectiveEntitlements.quotas.maxTargetCompanies} entreprises ciblées max.`
                      : `Plan limit: up to ${effectiveEntitlements.quotas.maxTargetCompanies} target companies.`}
                  </p>
                )}
              </div>

              <div className="p-4 border border-rose-200 bg-rose-50/30 rounded-xl space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-jf-navy flex items-center gap-1.5">
                    <Ban className="w-4 h-4 text-rose-600" />
                    <span>
                      {isFr ? 'Entreprises à exclure définitivement' : 'Companies to Exclude'}
                    </span>
                  </h3>
                  <p className="text-slate-600 mt-0.5">
                    {isFr
                      ? 'Ajoutez votre employeur actuel ou toute entreprise à ne jamais contacter. Synchronisé automatiquement sur vos 2 moteurs.'
                      : 'Add your current employer or any company you never want contacted. Synced across both discovery engines.'}
                  </p>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={wizardExcludedInput}
                    onChange={(e) => setWizardExcludedInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddWizardExclusion();
                      }
                    }}
                    placeholder={isFr ? 'Ex. Google, Uber, MonEmployeur' : 'e.g., Google, Uber, CurrentEmployer'}
                    className="flex-1 px-3 py-2 bg-white border border-jf-border rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={handleAddWizardExclusion}
                    className="px-3.5 py-2 font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
                  >
                    {isFr ? 'Ajouter' : 'Add'}
                  </button>
                </div>

                {formExcludedDraft.length === 0 ? (
                  <p className="text-slate-500 italic">
                    {isFr ? 'Aucune entreprise exclue.' : 'No excluded companies added.'}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {formExcludedDraft.map((name) => (
                      <span
                        key={name}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-rose-200 rounded-md text-rose-800 font-medium"
                      >
                        <span>{name}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setFormExcludedDraft((prev) => prev.filter((item) => item !== name))
                          }
                          className="text-rose-500 hover:text-rose-800 cursor-pointer"
                          aria-label={`Remove ${name}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 4: Free vs Paid Automation Mode & Real Email Signature */}
          {wizardStep === 4 && (
            <div className="space-y-5 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => setFormAutoApply(false)}
                  className={`p-4 rounded-xl border text-left space-y-1.5 cursor-pointer transition-colors ${
                    !formAutoApply
                      ? 'border-jf-navy bg-jf-ice'
                      : 'border-jf-border bg-white hover:border-jf-blue'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-jf-navy">
                      {isFr
                        ? 'Découverte Double-Moteur + Candidature Manuelle'
                        : 'Dual-Engine Discovery + Manual Apply'}
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-emerald-700">
                      {isFr ? 'GRATUIT' : 'FREE'}
                    </span>
                  </div>
                  <p className="text-slate-600 leading-relaxed">
                    {isFr
                      ? 'Explore les APIs et les sources cachées, calcule les scores de compatibilité, prépare vos lettres de motivation et vous permet de postuler manuellement offre par offre.'
                      : 'Scans APIs and hidden sources, scores compatibility, drafts tailored cover letters, and lets you submit manually offer by offer.'}
                  </p>
                </button>

                <div
                  className={`p-4 rounded-xl border text-left space-y-2 ${
                    formAutoApply && canUseAutoCampaign
                      ? 'border-jf-navy bg-jf-ice'
                      : 'border-jf-border bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-jf-navy flex items-center gap-1.5">
                      {!canUseAutoCampaign && <Lock className="w-3.5 h-3.5 text-amber-600" />}
                      <span>
                        {isFr
                          ? 'Campagne Automatisée Continue (même hors ligne)'
                          : 'Continuous Automated Campaign (even offline)'}
                      </span>
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-jf-blue">
                      PREMIUM
                    </span>
                  </div>
                  <p className="text-slate-600 leading-relaxed">
                    {isFr
                      ? 'Exécute la campagne automatiquement en arrière-plan, transmet sur les canaux techniquement autorisés (portail employeur JOBFOUNDS ou e-mail RH vérifié MX) et signale les portails externes en « Action requise ».'
                      : 'Runs continuously in the background, submits on technically authorized channels (JOBFOUNDS employer portal or MX-verified HR email), and flags external portals as "Action required".'}
                  </p>
                  {canUseAutoCampaign ? (
                    <button
                      type="button"
                      onClick={() => setFormAutoApply(true)}
                      className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                        formAutoApply
                          ? 'bg-jf-navy text-white'
                          : 'bg-jf-ice text-jf-navy border border-jf-border hover:border-jf-navy'
                      }`}
                    >
                      {formAutoApply
                        ? isFr
                          ? 'Mode automatisé activé'
                          : 'Automated mode selected'
                        : isFr
                          ? 'Activer l’automatisation'
                          : 'Enable automation'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onUpgradePlan}
                      className="px-3 py-1.5 rounded-lg font-semibold bg-jf-blue text-white hover:bg-jf-blue-hover cursor-pointer"
                    >
                      {isFr ? 'Passer au Plan Premium (29,99 $/mois)' : 'Upgrade to Premium ($29.99/mo)'}
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 border border-jf-border rounded-xl space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-jf-navy flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-jf-blue" />
                      <span>
                        {isFr ? 'Score minimum de compatibilité' : 'Minimum Compatibility Score'}
                      </span>
                    </span>
                    <span className="font-mono font-bold text-jf-navy tabular-nums">
                      {formMinScore}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={40}
                    max={95}
                    step={5}
                    value={formMinScore}
                    onChange={(e) => setFormMinScore(Number(e.target.value))}
                    className="w-full"
                  />
                  <p className="text-slate-500">
                    {isFr
                      ? 'Seules les offres atteignant ce seuil seront préparées ou soumises automatiquement.'
                      : 'Only opportunities meeting this threshold will be prepared or auto-submitted.'}
                  </p>
                </div>

                <div className="p-4 border border-jf-border rounded-xl space-y-2.5">
                  <label className="block space-y-1.5">
                    <span className="font-semibold text-jf-navy flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5 text-jf-blue" />
                      <span>
                        {isFr
                          ? 'Signature e-mail réelle (incluse dans vos candidatures)'
                          : 'Real Email Signature (appended to applications)'}
                      </span>
                    </span>
                    <textarea
                      rows={4}
                      value={formSignature}
                      onChange={(e) => setFormSignature(e.target.value)}
                      placeholder={
                        isFr
                          ? 'Prénom Nom\nIntitulé de poste\nemail@domaine.com · +33 6 00 00 00 00'
                          : 'Full Name\nCurrent Title\nemail@domain.com · +1 555 000 0000'
                      }
                      className="w-full px-3 py-2 bg-jf-ice border border-jf-border rounded-lg font-mono text-[11px]"
                    />
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* STEP 5: Summary, Consent & Launch */}
          {wizardStep === 5 && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 bg-jf-ice border border-jf-border rounded-xl space-y-1.5">
                  <div className="font-semibold text-jf-navy">{isFr ? 'Ciblage' : 'Targeting'}</div>
                  <div>
                    <span className="text-slate-500">{isFr ? 'Campagne : ' : 'Campaign: '}</span>
                    <span className="font-semibold text-jf-navy">{formName || '—'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">{isFr ? 'Postes : ' : 'Roles: '}</span>
                    <span>{formJobTitles || formProfessions || (isFr ? 'Selon profil' : 'From profile')}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">{isFr ? 'Pays : ' : 'Countries: '}</span>
                    <span>{formCountries || (isFr ? 'International' : 'Worldwide')}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">{isFr ? 'Modes : ' : 'Work modes: '}</span>
                    <span>{formWorkModes.join(', ') || '—'}</span>
                  </div>
                </div>

                <div className="p-4 bg-jf-ice border border-jf-border rounded-xl space-y-1.5">
                  <div className="font-semibold text-jf-navy">
                    {isFr ? 'Secteurs & Exclusions' : 'Sectors & Exclusions'}
                  </div>
                  <div>
                    <span className="text-slate-500">{isFr ? 'Secteurs : ' : 'Sectors: '}</span>
                    <span>
                      {formSectors.length > 0
                        ? formSectors.join(', ')
                        : isFr
                          ? 'Tous secteurs'
                          : 'All sectors'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">
                      {isFr ? 'Entreprises vérifiées en base : ' : 'Verified DB companies: '}
                    </span>
                    <span className="font-mono font-semibold tabular-nums">
                      {companyEstimate?.verifiedCompanyCount ?? 0}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">{isFr ? 'Exclusions actives : ' : 'Active exclusions: '}</span>
                    <span className="font-mono font-semibold text-rose-700 tabular-nums">
                      {formExcludedDraft.length}
                    </span>
                  </div>
                </div>

                <div className="p-4 bg-jf-ice border border-jf-border rounded-xl space-y-1.5">
                  <div className="font-semibold text-jf-navy">
                    {isFr ? 'Automatisation & Signature' : 'Automation & Signature'}
                  </div>
                  <div>
                    <span className="text-slate-500">{isFr ? 'Mode : ' : 'Mode: '}</span>
                    <span className="font-semibold text-jf-navy">
                      {formAutoApply && canUseAutoCampaign
                        ? isFr
                          ? 'Automatisé continu (Premium)'
                          : 'Continuous Automated (Premium)'
                        : isFr
                          ? 'Découverte + Candidature manuelle'
                          : 'Discovery + Manual Apply'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">{isFr ? 'Seuil match : ' : 'Match threshold: '}</span>
                    <span className="font-mono font-semibold tabular-nums">{formMinScore}%</span>
                  </div>
                  <div className="pt-1 border-t border-jf-border whitespace-pre-line font-mono text-[11px] text-slate-700">
                    {formSignature || (isFr ? '(Signature non renseignée)' : '(No signature set)')}
                  </div>
                </div>
              </div>

              <label className="p-4 border border-jf-border rounded-xl flex items-start gap-3 cursor-pointer bg-white">
                <input
                  type="checkbox"
                  checked={formConsent}
                  onChange={(e) => setFormConsent(e.target.checked)}
                  className="mt-0.5"
                />
                <span className="text-slate-700 leading-relaxed">
                  {isFr
                    ? 'Je confirme que mes informations de profil et ma signature sont exactes. J’autorise JOBFOUNDS à explorer les offres publiques compatibles et, si le mode automatisé Premium est activé, à transmettre mes dossiers uniquement via des canaux officiels autorisés (en excluant strictement ma liste d’entreprises exclues).'
                    : 'I confirm my profile details and signature are accurate. I authorize JOBFOUNDS to discover matching public jobs and, if Premium automation is enabled, transmit applications only through verified authorized channels while strictly respecting my excluded companies list.'}
                </span>
              </label>

              <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={runImmediatelyOnSave}
                  onChange={(e) => setRunImmediatelyOnSave(e.target.checked)}
                />
                <span>
                  {isFr
                    ? 'Lancer immédiatement une recherche double-moteur (API + Hidden Discovery) dès l’enregistrement'
                    : 'Run a dual-engine discovery scan (API + Hidden Discovery) immediately after saving'}
                </span>
              </label>
            </div>
          )}

          {/* Wizard Navigation Footer */}
          <div className="pt-4 border-t border-jf-border flex items-center justify-between gap-3">
            <button
              type="button"
              disabled={wizardStep === 1}
              onClick={() => setWizardStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4 | 5) : s))}
              className="px-3.5 py-2 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border disabled:opacity-40 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{isFr ? 'Précédent' : 'Previous'}</span>
            </button>

            {wizardStep < 5 ? (
              <button
                type="button"
                onClick={() => setWizardStep((s) => (s < 5 ? ((s + 1) as 1 | 2 | 3 | 4 | 5) : s))}
                className="px-4 py-2 text-xs font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>{isFr ? 'Étape suivante' : 'Next Step'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={busyAction === 'save_campaign'}
                onClick={() => void handleSaveCampaign()}
                className="px-5 py-2 text-xs font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                {busyAction === 'save_campaign' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>
                  {editingCampaignId
                    ? isFr
                      ? 'Enregistrer les modifications'
                      : 'Save Changes'
                    : isFr
                      ? 'Créer la campagne'
                      : 'Launch Campaign'}
                </span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* EMPTY STATE WHEN NO CAMPAIGNS EXIST */}
      {!loading && campaigns.length === 0 && !wizardOpen && !assistantOpen && (
        <section className="bg-white border border-jf-border rounded-xl p-10 text-center space-y-4">
          <Radar className="w-10 h-10 text-jf-blue mx-auto" />
          <div className="space-y-1.5 max-w-xl mx-auto">
            <h2 className="font-display text-lg font-semibold text-jf-navy">
              {isFr ? 'Lancez votre première campagne double-moteur' : 'Launch Your First Dual-Engine Campaign'}
            </h2>
            <p className="text-sm text-slate-600">
              {isFr
                ? 'Définissez vos postes, secteurs, pays, entreprises exclues et signature e-mail. JOBFOUNDS interrogera simultanément les API d’emploi et son moteur d’offres cachées.'
                : 'Set your roles, sectors, countries, excluded companies, and real email signature. JOBFOUNDS will scan job APIs and hidden career boards simultaneously.'}
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateWizard}
            className="px-5 py-2.5 bg-jf-navy text-white text-sm font-semibold rounded-lg hover:bg-jf-dark inline-flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{isFr ? 'Créer ma première campagne' : 'Create My First Campaign'}</span>
          </button>
        </section>
      )}

      {/* ACTIVE CAMPAIGN CONTROL CENTER */}
      {selectedCampaign && (
        <div className="space-y-5">
          {/* Campaign Selector & Control Bar */}
          <section className="bg-white border border-jf-border rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3 min-w-0">
              <select
                aria-label={isFr ? 'Sélectionner une campagne' : 'Select campaign'}
                value={selectedCampaign.id}
                onChange={(e) => setSelectedCampaignId(e.target.value)}
                className="px-3.5 py-2 text-sm font-semibold text-jf-navy bg-jf-ice border border-jf-border rounded-lg min-w-[240px]"
              >
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.status === 'active' ? (isFr ? 'Active' : 'Active') : c.status})
                  </option>
                ))}
              </select>

              <span
                className={`px-2.5 py-1 rounded-md text-xs font-semibold border ${
                  selectedCampaign.status === 'active'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                {selectedCampaign.status === 'active'
                  ? isFr
                    ? 'Active'
                    : 'Active'
                  : isFr
                    ? 'En pause'
                    : 'Paused'}
              </span>

              <span className="text-xs text-slate-600">
                {selectedCampaign.autoApplyEnabled
                  ? isFr
                    ? 'Automatisation Premium active (worker continu)'
                    : 'Premium Automation active (continuous worker)'
                  : isFr
                    ? 'Mode Découverte + Candidature manuelle'
                    : 'Discovery + Manual Apply mode'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={runningCampaignId === selectedCampaign.id}
                onClick={() => void handleRunCampaignNow(selectedCampaign.id)}
                className="px-4 py-2 text-xs font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                {runningCampaignId === selectedCampaign.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Radar className="w-3.5 h-3.5" />
                )}
                <span>
                  {runningCampaignId === selectedCampaign.id
                    ? isFr
                      ? 'Double recherche en cours…'
                      : 'Running Dual Engine…'
                    : isFr
                      ? 'Lancer la recherche double-moteur'
                      : 'Run Dual-Engine Scan'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => openEditWizard(selectedCampaign)}
                className="px-3 py-2 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:border-jf-blue rounded-lg inline-flex items-center gap-1 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>{isFr ? 'Modifier' : 'Edit'}</span>
              </button>

              <button
                type="button"
                disabled={busyAction === `status_${selectedCampaign.id}`}
                onClick={() => void handleToggleCampaignStatus(selectedCampaign)}
                className="px-3 py-2 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:border-jf-blue rounded-lg inline-flex items-center gap-1 cursor-pointer"
              >
                {selectedCampaign.status === 'active' ? (
                  <>
                    <Pause className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Pause' : 'Pause'}</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Reprendre' : 'Resume'}</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={busyAction === `del_${selectedCampaign.id}`}
                onClick={() => void handleDeleteCampaign(selectedCampaign)}
                className="px-2.5 py-2 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                title={isFr ? 'Supprimer la campagne' : 'Delete campaign'}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </section>

          {/* Live Multi-Step Launch Progress Banner */}
          {runningCampaignId === selectedCampaign.id && (
            <section className="bg-jf-navy text-white rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Loader2 className="w-4 h-4 animate-spin text-sky-300" />
                  <span>
                    {isFr
                      ? 'Exécution en direct du double moteur JOBFOUNDS…'
                      : 'Running JOBFOUNDS Dual Engine live…'}
                  </span>
                </div>
                <span className="font-mono text-xs text-sky-200 tabular-nums">
                  {launchStageIndex + 1} / 4
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
                {(isFr
                  ? [
                      '1. Interrogation des APIs d’emploi',
                      '2. Exploration pages carrières & ATS',
                      '3. Déduplication & matching précis',
                      '4. Préparation dossiers & vérifications',
                    ]
                  : [
                      '1. Querying connected Job APIs',
                      '2. Scanning career pages & ATS boards',
                      '3. Deduplication & precision scoring',
                      '4. Preparing dossiers & verification',
                    ]
                ).map((stepLabel, idx) => {
                  const done = idx < launchStageIndex;
                  const active = idx === launchStageIndex;
                  return (
                    <div
                      key={stepLabel}
                      className={`px-3 py-2 rounded-lg border flex items-center gap-2 ${
                        active
                          ? 'bg-white/15 border-sky-300/60 text-white font-semibold'
                          : done
                            ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-100'
                            : 'bg-white/5 border-white/10 text-slate-300'
                      }`}
                    >
                      {done ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                      ) : active ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-300 shrink-0" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <span className="truncate">{stepLabel}</span>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Honest Real-Time Campaign KPI Grid */}
          <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              {
                label: isFr ? 'Offres découvertes' : 'Offers Discovered',
                value: `${selectedCampaign.stats.offersDiscovered}`,
                sub: `${selectedCampaign.stats.apiDiscovered} API · ${selectedCampaign.stats.hiddenDiscovered} Hidden`,
              },
              {
                label: isFr ? 'Pertinentes (≥70%)' : 'Relevant (≥70%)',
                value: `${selectedCampaign.stats.matchedOffers}`,
                sub: `${selectedCampaign.stats.companiesIdentified} ${isFr ? 'entreprises vérifiées' : 'verified companies'}`,
              },
              {
                label: isFr ? 'Candidatures envoyées' : 'Applications Sent',
                value: `${selectedCampaign.stats.sentCount}`,
                sub: `${selectedCampaign.stats.confirmedCount ?? 0} ${isFr ? 'confirmées' : 'confirmed'}`,
                highlight: 'emerald',
              },
              {
                label: isFr ? 'En attente / Action' : 'Pending / Action',
                value: `${(selectedCampaign.stats.pendingCount ?? 0) + selectedCampaign.stats.actionRequiredCount}`,
                sub: `${selectedCampaign.stats.actionRequiredCount} ${isFr ? 'portails externes' : 'external portals'}`,
                highlight: 'amber',
              },
              {
                label: isFr ? 'Réponses & Entretiens' : 'Replies & Interviews',
                value: `${selectedCampaign.stats.repliesReceived} / ${selectedCampaign.stats.interviewsCount ?? 0}`,
                sub: `${selectedCampaign.stats.offersCount ?? 0} ${isFr ? 'offre(s) reçue(s)' : 'offer(s)'}`,
              },
              {
                label: isFr ? 'Taux de réponse' : 'Response Rate',
                value: `${selectedCampaign.stats.responseRate ?? 0}%`,
                sub: `${selectedCampaign.stats.excludedFiltered} ${isFr ? 'exclusions bloquées' : 'exclusions blocked'}`,
              },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className="bg-white border border-jf-border rounded-xl p-4 space-y-1"
              >
                <div className="text-[11px] text-slate-500 truncate">{kpi.label}</div>
                <div
                  className={`font-mono text-lg font-bold tabular-nums ${
                    kpi.highlight === 'emerald'
                      ? 'text-emerald-700'
                      : kpi.highlight === 'amber'
                        ? 'text-amber-700'
                        : 'text-jf-navy'
                  }`}
                >
                  {kpi.value}
                </div>
                <div className="text-[11px] text-slate-500 truncate">{kpi.sub}</div>
              </div>
            ))}
          </section>

          {/* Opportunities Workspace */}
          <section className="bg-white border border-jf-border rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-jf-border">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['all', isFr ? 'Toutes' : 'All'],
                    ['api_discovery', isFr ? 'Moteur A · APIs' : 'Engine A · APIs'],
                    ['hidden_discovery', isFr ? 'Moteur B · Cachées' : 'Engine B · Hidden'],
                    ['employer_direct', isFr ? 'Employeurs directs' : 'Direct Employers'],
                  ] as Array<[typeof engineFilter, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setEngineFilter(key)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer transition-colors ${
                      engineFilter === key
                        ? 'bg-jf-navy text-white border-jf-navy'
                        : 'bg-jf-ice text-jf-navy border-jf-border hover:border-jf-blue'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs bg-jf-ice border border-jf-border rounded-lg"
                >
                  <option value="all">{isFr ? 'Tous les statuts' : 'All statuses'}</option>
                  <option value="action_required">{isFr ? 'Action requise' : 'Action required'}</option>
                  <option value="prepared">{isFr ? 'Préparée' : 'Prepared'}</option>
                  <option value="sent">{isFr ? 'Envoyée / Suivi' : 'Sent / Tracked'}</option>
                  <option value="verified">{isFr ? 'Vérifiée' : 'Verified'}</option>
                  <option value="failed">{isFr ? 'Échec' : 'Failed'}</option>
                </select>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={oppSearch}
                    onChange={(e) => setOppSearch(e.target.value)}
                    placeholder={isFr ? 'Filtrer poste, entreprise…' : 'Filter role, company…'}
                    className="pl-8 pr-3 py-1.5 text-xs bg-jf-ice border border-jf-border rounded-lg w-48"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => void loadSelectedOpportunities(selectedCampaign.id)}
                  className="p-1.5 text-slate-500 hover:text-jf-navy border border-jf-border rounded-lg cursor-pointer"
                  title={isFr ? 'Actualiser' : 'Refresh'}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${oppsLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {oppsLoading ? (
              <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{isFr ? 'Chargement des offres…' : 'Loading opportunities…'}</span>
              </div>
            ) : filteredOpportunities.length === 0 ? (
              <div className="py-10 text-center space-y-2 border border-dashed border-jf-border rounded-xl">
                <p className="text-sm font-medium text-jf-navy">
                  {opportunities.length === 0
                    ? isFr
                      ? 'Aucune offre chargée pour cette campagne.'
                      : 'No opportunities discovered for this campaign yet.'
                    : isFr
                      ? 'Aucune offre ne correspond à vos filtres actuels.'
                      : 'No opportunities match the active filters.'}
                </p>
                {opportunities.length === 0 && (
                  <button
                    type="button"
                    disabled={runningCampaignId === selectedCampaign.id}
                    onClick={() => void handleRunCampaignNow(selectedCampaign.id)}
                    className="px-4 py-2 text-xs font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Radar className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Lancer la recherche maintenant' : 'Run discovery now'}</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-jf-border border border-jf-border rounded-xl overflow-hidden">
                {filteredOpportunities.map((opp) => {
                  const isExpanded = expandedOppId === opp.id;
                  const safeUrl = safeExternalUrl(opp.officialUrl);
                  return (
                    <div key={opp.id} className="p-4 bg-white space-y-3">
                      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-jf-navy">
                              {opp.roleTitle}
                            </span>
                            <span className="text-xs font-medium text-slate-700">
                              — {opp.companyName}
                            </span>
                            {(() => {
                              const tier = resolveTierMeta(opp.matchScore, opp.matchTier);
                              return (
                                <span
                                  className={`px-2 py-0.5 text-[11px] font-mono font-semibold border rounded tabular-nums ${tier.cls}`}
                                >
                                  {opp.matchScore}% · {tier.label}
                                </span>
                              );
                            })()}
                            <span
                              className={`px-2 py-0.5 text-[11px] font-medium rounded border ${
                                opp.engineSource === 'hidden_discovery'
                                  ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                  : opp.engineSource === 'employer_direct'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-slate-50 text-slate-700 border-slate-200'
                              }`}
                            >
                              {opp.engineSource === 'hidden_discovery'
                                ? isFr
                                  ? 'Moteur B · Cachée'
                                  : 'Engine B · Hidden'
                                : opp.engineSource === 'employer_direct'
                                  ? isFr
                                    ? 'Employeur JOBFOUNDS'
                                    : 'JOBFOUNDS Employer'
                                  : isFr
                                    ? 'Moteur A · API'
                                    : 'Engine A · API'}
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
                            {opp.salaryRange && <span className="font-mono">· {opp.salaryRange}</span>}
                            <span className="inline-flex items-center gap-1 text-emerald-700">
                              <ShieldCheck className="w-3.5 h-3.5" />
                              {opp.verificationStatus}
                            </span>
                          </div>

                          {Array.isArray(opp.matchReasons) && opp.matchReasons.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                              {opp.matchReasons.slice(0, 3).map((reason, rIdx) => (
                                <span
                                  key={`${opp.id}_mr_${rIdx}`}
                                  className={`text-[11px] px-2 py-0.5 rounded border ${
                                    reason.includes('non respecté') || reason.includes('Hors domaine')
                                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                                      : 'bg-slate-50 text-slate-600 border-slate-200'
                                  }`}
                                >
                                  {reason}
                                </span>
                              ))}
                            </div>
                          )}

                          {opp.errorMessage && (
                            <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5 inline-block">
                              {opp.errorMessage}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <span
                            className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border ${
                              opp.status === 'sent' ||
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
                            title={
                              isFr
                                ? 'Télécharger le CV PDF ATS adapté à cette offre (sans aucune compétence inventée)'
                                : 'Download tailored ATS PDF CV for this job (strictly factual)'
                            }
                          >
                            {downloadingOppId === opp.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Download className="w-3.5 h-3.5 text-jf-blue" />
                            )}
                            <span>{isFr ? 'CV PDF' : 'PDF CV'}</span>
                          </button>

                          {opp.coverLetterPreview && (
                            <button
                              type="button"
                              onClick={() => void handleCopyCoverLetter(opp)}
                              className="px-2.5 py-1.5 text-xs font-semibold text-jf-navy bg-white border border-jf-border hover:border-jf-blue rounded-lg inline-flex items-center gap-1 cursor-pointer"
                              title={
                                isFr
                                  ? 'Copier la lettre préparée + signature réelle'
                                  : 'Copy prepared cover letter & real signature'
                              }
                            >
                              {copiedOppId === opp.id ? (
                                <CheckCheck className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5 text-slate-500" />
                              )}
                              <span>
                                {copiedOppId === opp.id
                                  ? isFr
                                    ? 'Copiée'
                                    : 'Copied'
                                  : isFr
                                    ? 'Lettre'
                                    : 'Letter'}
                              </span>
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
                              <span>{isFr ? 'Marquer envoyée' : 'Mark Sent'}</span>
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
                              <span>{isFr ? 'Portail' : 'Portal'}</span>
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
                            <option value="discovered">{statusLabel('discovered')}</option>
                            <option value="verified">{statusLabel('verified')}</option>
                            <option value="matched">{statusLabel('matched')}</option>
                            <option value="prepared">{statusLabel('prepared')}</option>
                            <option value="pending_apply">{statusLabel('pending_apply')}</option>
                            <option value="action_required">{statusLabel('action_required')}</option>
                            <option value="sent">{statusLabel('sent')}</option>
                            <option value="confirmed">{statusLabel('confirmed')}</option>
                            <option value="reply_received">{statusLabel('reply_received')}</option>
                            <option value="interview">{statusLabel('interview')}</option>
                            <option value="offer">{statusLabel('offer')}</option>
                            <option value="rejected">{statusLabel('rejected')}</option>
                            <option value="expired">{statusLabel('expired')}</option>
                            <option value="failed">{statusLabel('failed')}</option>
                          </select>

                          <button
                            type="button"
                            onClick={() => setExpandedOppId(isExpanded ? null : opp.id)}
                            className="p-1.5 text-slate-500 hover:text-jf-navy border border-jf-border rounded-lg cursor-pointer"
                            aria-label="Details"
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
                        <div className="pt-3 border-t border-jf-border space-y-3 text-xs">
                          {/* 1-Click External Application Kit */}
                          <div className="p-3 bg-jf-ice border border-jf-border rounded-lg flex flex-wrap items-center justify-between gap-2">
                            <span className="text-slate-700 font-medium">
                              {isFr
                                ? 'Kit candidature rapide (portail externe officiel) :'
                                : '1-Click External Portal Application Kit:'}
                            </span>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={downloadingOppId === opp.id}
                                onClick={() => void handleDownloadTailoredPdf(opp)}
                                className="px-2.5 py-1.5 font-semibold text-jf-navy bg-white border border-jf-border hover:border-jf-blue rounded-md inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5 text-jf-blue" />
                                <span>{isFr ? '1. Télécharger CV PDF adapté' : '1. Download Tailored PDF CV'}</span>
                              </button>
                              {opp.coverLetterPreview && (
                                <button
                                  type="button"
                                  onClick={() => void handleCopyCoverLetter(opp)}
                                  className="px-2.5 py-1.5 font-semibold text-jf-navy bg-white border border-jf-border hover:border-jf-blue rounded-md inline-flex items-center gap-1 cursor-pointer"
                                >
                                  {copiedOppId === opp.id ? (
                                    <CheckCheck className="w-3.5 h-3.5 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5 text-slate-500" />
                                  )}
                                  <span>{isFr ? '2. Copier lettre + signature' : '2. Copy Letter + Signature'}</span>
                                </button>
                              )}
                              {safeUrl && (
                                <a
                                  href={safeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-2.5 py-1.5 font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-md inline-flex items-center gap-1"
                                >
                                  <span>{isFr ? '3. Ouvrir le portail officiel' : '3. Open Official Portal'}</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <div className="font-semibold text-jf-navy flex items-center justify-between gap-2">
                                <span className="flex items-center gap-1.5">
                                  <FileText className="w-3.5 h-3.5 text-jf-blue" />
                                  <span>
                                    {isFr
                                      ? 'Lettre préparée & signature réelle'
                                      : 'Prepared Cover Letter & Real Signature'}
                                  </span>
                                </span>
                                {opp.coverLetterPreview && (
                                  <button
                                    type="button"
                                    onClick={() => void handleCopyCoverLetter(opp)}
                                    className="text-[11px] text-jf-blue hover:underline inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Copy className="w-3 h-3" />
                                    <span>{isFr ? 'Copier' : 'Copy'}</span>
                                  </button>
                                )}
                              </div>
                              <pre className="p-3 bg-jf-ice border border-jf-border rounded-lg whitespace-pre-wrap font-sans text-xs text-slate-700 max-h-56 overflow-y-auto">
                                {opp.coverLetterPreview ||
                                  (isFr
                                    ? 'Cliquez sur « Postuler » pour générer votre dossier complet.'
                                    : 'Click "Apply" to prepare your full application.')}
                              </pre>
                            </div>

                            <div className="space-y-2">
                              <div className="font-semibold text-jf-navy">
                                {isFr ? 'Adaptation CV & Journal de vérification' : 'CV Note & Audit Trail'}
                              </div>
                              {opp.tailoredCvNote && (
                                <p className="p-2.5 bg-jf-ice border border-jf-border rounded-lg text-slate-700">
                                  {opp.tailoredCvNote}
                                </p>
                              )}
                              {opp.description && (
                                <p className="text-slate-600 line-clamp-4">{opp.description}</p>
                              )}
                              {opp.events.length > 0 && (
                                <ul className="space-y-1 text-[11px] text-slate-500">
                                  {opp.events.slice(-5).map((ev, idx) => (
                                    <li key={`${opp.id}_ev_${idx}`} className="font-mono">
                                      {ev.at.slice(0, 16).replace('T', ' ')} · [{ev.status}] {ev.note}
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Recent Dual-Engine Execution Runs */}
          {runs.length > 0 && (
            <section className="bg-white border border-jf-border rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-jf-navy flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-jf-blue" />
                  <span>
                    {isFr
                      ? 'Historique des exécutions double-moteur'
                      : 'Dual-Engine Execution History'}
                  </span>
                </h3>
                <span className="text-xs text-slate-500 tabular-nums">
                  {runs.length} {isFr ? 'derniers cycles' : 'recent cycles'}
                </span>
              </div>

              <div className="overflow-x-auto border border-jf-border rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-jf-ice border-b border-jf-border text-slate-600">
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Date' : 'Date'}</th>
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Déclencheur' : 'Trigger'}</th>
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Moteur A (API)' : 'Engine A (API)'}</th>
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Moteur B (Caché)' : 'Engine B (Hidden)'}</th>
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Doublons / Exclusions' : 'Dedup / Excl.'}</th>
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Envoyées / Action' : 'Sent / Action'}</th>
                      <th className="py-2 px-3 font-semibold">{isFr ? 'Statut' : 'Status'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-jf-border">
                    {runs.map((run) => (
                      <tr key={run.id}>
                        <td className="py-2 px-3 font-mono text-[11px] whitespace-nowrap">
                          {run.startedAt.slice(0, 16).replace('T', ' ')}
                        </td>
                        <td className="py-2 px-3 font-mono">{run.trigger}</td>
                        <td className="py-2 px-3 tabular-nums">
                          <span className="font-semibold text-jf-navy">{run.apiDiscoveredCount}</span>
                          {run.apiProviders.length > 0 && (
                            <span className="text-[11px] text-slate-500 block truncate max-w-[200px]">
                              {run.apiProviders.join(', ')}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 tabular-nums">
                          <span className="font-semibold text-indigo-700">
                            {run.hiddenDiscoveredCount}
                          </span>
                          {run.hiddenSources.length > 0 && (
                            <span className="text-[11px] text-slate-500 block truncate max-w-[200px]">
                              {run.hiddenSources.join(', ')}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums">
                          {run.duplicatesRemovedCount} / {run.excludedFilteredCount}
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums">
                          <span className="text-emerald-700 font-semibold">{run.sentCount}</span> /{' '}
                          <span className="text-amber-700">{run.actionRequiredCount}</span>
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`inline-flex items-center gap-1 font-mono text-[11px] font-semibold ${
                              run.status === 'completed'
                                ? 'text-emerald-700'
                                : run.status === 'partial'
                                  ? 'text-amber-700'
                                  : 'text-rose-700'
                            }`}
                          >
                            {run.status === 'completed' && <CheckCircle2 className="w-3.5 h-3.5" />}
                            {run.status}
                          </span>
                          {(run.engineAError || run.engineBError) && (
                            <div className="text-[10px] text-amber-700 max-w-xs truncate">
                              {run.engineAError || run.engineBError}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
