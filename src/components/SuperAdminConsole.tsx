import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Award,
  BarChart3,
  Briefcase,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  DollarSign,
  Download,
  Edit3,
  Eye,
  FileText,
  Gift,
  Globe,
  KeyRound,
  Laptop,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Monitor,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Smartphone,
  Ticket,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  type AdminNewsletterSubscriber,
  type BillingSourceType,
  type SuperAdminAuditLogEntry,
  type SuperAdminCustomQuotas,
  type SuperAdminGeoAnalyticsResponse,
  type SuperAdminMeResponse,
  type SuperAdminOverviewResponse,
  type SuperAdminPaymentTransaction,
  type SuperAdminPlanQuotaConfig,
  type SuperAdminPlatformSettings,
  type SuperAdminPromoCodeItem,
  type SuperAdminPromoCodesResponse,
  type SuperAdminRoleEntry,
  type SuperAdminSubscriptionItem,
  type SuperAdminUserItem,
  type SuperAdminVisitorsResponse,
  createSuperAdminPromoCode,
  fetchAdminNewsletterSubscribers,
  fetchSuperAdminApplications,
  fetchSuperAdminAuditLogs,
  fetchSuperAdminCampaigns,
  fetchSuperAdminGeo,
  fetchSuperAdminMe,
  fetchSuperAdminOverview,
  fetchSuperAdminPayments,
  fetchSuperAdminPromoCodes,
  fetchSuperAdminQuotas,
  fetchSuperAdminRoles,
  fetchSuperAdminSettings,
  fetchSuperAdminSubscriptions,
  fetchSuperAdminUserDossier,
  fetchSuperAdminUsers,
  fetchSuperAdminVisitors,
  patchSuperAdminUser,
  revokeSuperAdmin2faSession,
  saveSuperAdminQuotaPlan,
  saveSuperAdminSettings,
  sendSuperAdmin2faCode,
  superAdminAddAdminRole,
  superAdminDeleteAdminRole,
  superAdminGrantSubscription,
  superAdminModifySubscription,
  superAdminUpdateAdminRole,
  syncSuperAdminStripePayments,
  toggleSuperAdminPromoCode,
  verifySuperAdmin2faCode,
} from '../utils/api';
import { SuperAdminMap } from './SuperAdminMap';

export type SuperAdminSection =
  | 'overview'
  | 'visitors'
  | 'users'
  | 'subscriptions'
  | 'promo_codes'
  | 'payments'
  | 'quotas'
  | 'geo'
  | 'activity'
  | 'newsletter'
  | 'governance'
  | 'audit';

interface SuperAdminConsoleProps {
  onNotify?: (msg: string) => void;
  onOpenLegacyOps?: () => void;
}

const PLAN_LABELS: Record<string, string> = {
  free: 'Free',
  candidate_starter: 'Professional (15 $/mois)',
  candidate_premium: 'Premium (29,99 $/mois)',
};

const SOURCE_LABELS: Record<string, string> = {
  free: 'Gratuit',
  paid_stripe: 'Payé (Stripe)',
  admin_granted: 'Offert (Admin)',
  complimentary: 'Complimentary',
  manual_override: 'Dérogation manuelle',
  promotional: 'Promotionnel',
};

const PERMISSION_LABELS: Record<string, string> = {
  'users.read': 'Consulter les utilisateurs',
  'users.write': 'Modifier les comptes',
  'users.moderate': 'Suspendre / réactiver',
  'subscriptions.read': 'Consulter les abonnements',
  'subscriptions.manage': 'Attribuer / modifier abonnements',
  'quotas.manage': 'Gérer les quotas & avantages',
  'payments.read': 'Consulter les paiements Stripe',
  'geo.read': 'Analytique géographique',
  'geo.ip_read': 'Voir les adresses IP',
  'campaigns.read': 'Consulter les campagnes',
  'applications.read': 'Consulter les candidatures',
  'settings.manage': 'Paramètres globaux',
  'admins.manage': 'Gérer les administrateurs',
  'audit.read': 'Journal d’audit',
};

function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtMoney(cents: number, currency = 'usd'): string {
  const amount = (Number(cents || 0) / 100).toFixed(2);
  const symbol = currency.toLowerCase() === 'eur' ? '€' : '$';
  return `${amount} ${symbol}`;
}

export function SuperAdminConsole({ onNotify, onOpenLegacyOps }: SuperAdminConsoleProps) {
  const [section, setSection] = useState<SuperAdminSection>('overview');
  const [me, setMe] = useState<SuperAdminMeResponse | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Super Admin 2FA Step-Up & Stripe Sync
  const [twoFaModalOpen, setTwoFaModalOpen] = useState(false);
  const [twoFaCodeInput, setTwoFaCodeInput] = useState('');
  const [twoFaBusy, setTwoFaBusy] = useState(false);
  const [twoFaMessage, setTwoFaMessage] = useState<string | null>(null);
  const [twoFaError, setTwoFaError] = useState<string | null>(null);
  const [stripeSyncing, setStripeSyncing] = useState(false);

  // Overview
  const [overview, setOverview] = useState<SuperAdminOverviewResponse | null>(null);

  // Users
  const [users, setUsers] = useState<SuperAdminUserItem[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userCountryFilter, setUserCountryFilter] = useState('');
  const [userCityFilter, setUserCityFilter] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('all');
  const [userStatusFilter, setUserStatusFilter] = useState('all');
  const [userPlanFilter, setUserPlanFilter] = useState('all');
  const [selectedUserUid, setSelectedUserUid] = useState<string | null>(null);
  const [userDossier, setUserDossier] = useState<any | null>(null);
  const [dossierLoading, setDossierLoading] = useState(false);
  const [editUserForm, setEditUserForm] = useState({
    fullName: '',
    accountRole: 'candidate' as 'candidate' | 'recruiter',
    companyName: '',
    companyWebsite: '',
    lang: 'fr',
  });
  const [savingUserEdit, setSavingUserEdit] = useState(false);

  // Subscriptions
  const [subscriptions, setSubscriptions] = useState<SuperAdminSubscriptionItem[]>([]);
  const [subSearch, setSubSearch] = useState('');
  const [subPlanFilter, setSubPlanFilter] = useState('all');
  const [subStatusFilter, setSubStatusFilter] = useState('all');
  const [subSourceFilter, setSubSourceFilter] = useState('all');

  // Grant Complimentary Subscription Modal
  const [grantModalOpen, setGrantModalOpen] = useState(false);
  const [grantForm, setGrantForm] = useState({
    email: '',
    planId: 'candidate_premium' as 'free' | 'candidate_starter' | 'candidate_premium',
    billingSource: 'admin_granted' as 'admin_granted' | 'complimentary' | 'manual_override' | 'promotional',
    durationMode: 'days' as 'days' | 'custom_date',
    durationDays: 30,
    startedAt: new Date().toISOString().slice(0, 10),
    expiresAt: '',
    reason: '',
  });
  const [grantSubmitting, setGrantSubmitting] = useState(false);

  // Modify Subscription Modal (extend, reduce, suspend, reactivate, revoke, custom quotas)
  const [subActionTarget, setSubActionTarget] = useState<{
    sub: SuperAdminSubscriptionItem;
    operation: 'change_plan' | 'extend' | 'reduce' | 'suspend' | 'reactivate' | 'revoke' | 'update_quotas';
  } | null>(null);
  const [subActionForm, setSubActionForm] = useState({
    planId: 'candidate_premium' as 'free' | 'candidate_starter' | 'candidate_premium',
    deltaDays: 30,
    reason: '',
    customQuotas: {} as SuperAdminCustomQuotas,
  });
  const [subActionBusy, setSubActionBusy] = useState(false);

  // Payments
  const [paymentsStats, setPaymentsStats] = useState<SuperAdminOverviewResponse['payments'] | null>(null);
  const [transactions, setTransactions] = useState<SuperAdminPaymentTransaction[]>([]);
  const [paymentsNote, setPaymentsNote] = useState('');
  const [txStatusFilter, setTxStatusFilter] = useState('all');
  const [txQuery, setTxQuery] = useState('');

  // Quotas
  const [quotaPlans, setQuotaPlans] = useState<SuperAdminPlanQuotaConfig[]>([]);
  const [savingQuotaPlan, setSavingQuotaPlan] = useState<string | null>(null);

  // Geo
  const [geoData, setGeoData] = useState<SuperAdminGeoAnalyticsResponse | null>(null);
  const [geoPeriodDays, setGeoPeriodDays] = useState(30);

  // Visitors & Traffic (anonymous + authenticated)
  const [visitorsData, setVisitorsData] = useState<SuperAdminVisitorsResponse | null>(null);
  const [visitorsDays, setVisitorsDays] = useState(30);
  const [visitorsCountryFilter, setVisitorsCountryFilter] = useState('');
  const [visitorsDeviceFilter, setVisitorsDeviceFilter] = useState('all');
  const [visitorsAuthFilter, setVisitorsAuthFilter] = useState<'all' | 'anonymous' | 'authenticated'>('all');

  // Activity (Campaigns & Applications)
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [applications, setApplications] = useState<any[]>([]);

  // Governance (Admins & Global Settings)
  const [adminRoles, setAdminRoles] = useState<SuperAdminRoleEntry[]>([]);
  const [availablePerms, setAvailablePerms] = useState<string[]>([]);
  const [newAdminForm, setNewAdminForm] = useState({
    email: '',
    role: 'ADMIN' as 'ADMIN' | 'SUPER_ADMIN',
    note: '',
    permissions: ['users.read', 'users.moderate', 'subscriptions.read', 'geo.read', 'audit.read'] as string[],
  });
  const [addingAdmin, setAddingAdmin] = useState(false);
  const [platformSettings, setPlatformSettings] = useState<SuperAdminPlatformSettings | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  // Audit Logs
  const [auditLogs, setAuditLogs] = useState<SuperAdminAuditLogEntry[]>([]);
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditActorFilter, setAuditActorFilter] = useState('');
  const [auditTargetTypeFilter, setAuditTargetTypeFilter] = useState('all');

  // Newsletter subscribers
  const [newsletterSubscribers, setNewsletterSubscribers] = useState<AdminNewsletterSubscriber[]>([]);
  const [newsletterSearch, setNewsletterSearch] = useState('');
  const [newsletterLangFilter, setNewsletterLangFilter] = useState('all');

  // Promotional codes management
  const [promoCodes, setPromoCodes] = useState<SuperAdminPromoCodeItem[]>([]);
  const [promoSummary, setPromoSummary] = useState<SuperAdminPromoCodesResponse['summary'] | null>(null);
  const [promoSearch, setPromoSearch] = useState('');
  const [promoStatusFilter, setPromoStatusFilter] = useState('all');
  const [promoPlanFilter, setPromoPlanFilter] = useState('all');
  const [promoCreateOpen, setPromoCreateOpen] = useState(false);
  const [promoCreateForm, setPromoCreateForm] = useState({
    planId: 'candidate_starter' as 'candidate_starter' | 'candidate_premium',
    code: '',
    durationDays: '',
    note: '',
  });
  const [promoCreating, setPromoCreating] = useState(false);
  const [promoToggleBusy, setPromoToggleBusy] = useState<string | null>(null);
  const [copiedPromoCode, setCopiedPromoCode] = useState<string | null>(null);

  // Confirmation modal for sensitive/irreversible actions
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    requireNote?: boolean;
    onConfirm: (note: string) => Promise<void>;
  } | null>(null);
  const [confirmNote, setConfirmNote] = useState('');
  const [confirmBusy, setConfirmBusy] = useState(false);

  const notify = useCallback(
    (msg: string) => {
      onNotify?.(msg);
    },
    [onNotify]
  );

  const loadSectionData = useCallback(
    async (targetSection: SuperAdminSection, silent = false) => {
      if (!silent) setRefreshing(true);
      try {
        if (targetSection === 'overview') {
          const ov = await fetchSuperAdminOverview();
          setOverview(ov);
        } else if (targetSection === 'visitors') {
          const vis = await fetchSuperAdminVisitors({
            days: visitorsDays,
            country: visitorsCountryFilter,
            deviceType: visitorsDeviceFilter,
            authFilter: visitorsAuthFilter,
            limit: 200,
          });
          setVisitorsData(vis);
        } else if (targetSection === 'users') {
          const res = await fetchSuperAdminUsers({
            q: userSearch,
            country: userCountryFilter,
            city: userCityFilter,
            accountRole: userRoleFilter,
            moderationStatus: userStatusFilter,
            planId: userPlanFilter,
          });
          setUsers(res.users);
        } else if (targetSection === 'subscriptions') {
          const [subRes, usersRes] = await Promise.all([
            fetchSuperAdminSubscriptions({
              q: subSearch,
              planId: subPlanFilter,
              status: subStatusFilter,
              source: subSourceFilter,
            }),
            users.length === 0 ? fetchSuperAdminUsers() : Promise.resolve({ count: users.length, users }),
          ]);
          setSubscriptions(subRes.subscriptions);
          if (users.length === 0) setUsers(usersRes.users);
        } else if (targetSection === 'promo_codes') {
          const [promoRes, usersRes] = await Promise.all([
            fetchSuperAdminPromoCodes({
              q: promoSearch,
              status: promoStatusFilter,
              planId: promoPlanFilter,
            }),
            users.length === 0 ? fetchSuperAdminUsers() : Promise.resolve({ count: users.length, users }),
          ]);
          setPromoCodes(promoRes.promoCodes || []);
          setPromoSummary(promoRes.summary || null);
          if (users.length === 0) setUsers(usersRes.users);
        } else if (targetSection === 'payments') {
          const pay = await fetchSuperAdminPayments({
            status: txStatusFilter,
            q: txQuery,
          });
          setPaymentsStats(pay.stats);
          setTransactions(pay.transactions);
          setPaymentsNote(pay.note);
        } else if (targetSection === 'quotas') {
          const q = await fetchSuperAdminQuotas();
          setQuotaPlans(q.plans);
        } else if (targetSection === 'geo') {
          const g = await fetchSuperAdminGeo(geoPeriodDays);
          setGeoData(g);
        } else if (targetSection === 'activity') {
          const [cRes, aRes] = await Promise.all([
            fetchSuperAdminCampaigns(100),
            fetchSuperAdminApplications(120),
          ]);
          setCampaigns(cRes.campaigns);
          setApplications(aRes.applications);
        } else if (targetSection === 'newsletter') {
          const nRes = await fetchAdminNewsletterSubscribers();
          setNewsletterSubscribers(nRes.subscribers || []);
        } else if (targetSection === 'governance') {
          const [rRes, sRes] = await Promise.all([
            fetchSuperAdminRoles(),
            fetchSuperAdminSettings(),
          ]);
          setAdminRoles(rRes.admins);
          setAvailablePerms(rRes.availablePermissions);
          setPlatformSettings(sRes.settings);
        } else if (targetSection === 'audit') {
          const aRes = await fetchSuperAdminAuditLogs({
            action: auditActionFilter,
            actorEmail: auditActorFilter,
            targetType: auditTargetTypeFilter,
            limit: 150,
          });
          setAuditLogs(aRes.logs);
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Erreur chargement données administrateur.');
      } finally {
        setRefreshing(false);
      }
    },
    [
      auditActionFilter,
      auditActorFilter,
      auditTargetTypeFilter,
      geoPeriodDays,
      notify,
      promoPlanFilter,
      promoSearch,
      promoStatusFilter,
      subPlanFilter,
      subSearch,
      subSourceFilter,
      subStatusFilter,
      txQuery,
      txStatusFilter,
      userCityFilter,
      userCountryFilter,
      userPlanFilter,
      userRoleFilter,
      userSearch,
      userStatusFilter,
      users,
      visitorsAuthFilter,
      visitorsCountryFilter,
      visitorsDays,
      visitorsDeviceFilter,
    ]
  );

  // Boot: verify server-side SUPER_ADMIN / ADMIN identity
  useEffect(() => {
    let active = true;
    setBootLoading(true);
    setAuthError(null);
    fetchSuperAdminMe()
      .then(async (identity) => {
        if (!active) return;
        setMe(identity);
        const ov = await fetchSuperAdminOverview();
        if (!active) return;
        setOverview(ov);
      })
      .catch((err) => {
        if (!active) return;
        setAuthError(
          err instanceof Error
            ? err.message
            : 'Accès refusé. Cet espace est réservé au Super Administrateur vérifié de JOBFOUNDS.'
        );
      })
      .finally(() => {
        if (active) setBootLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!me) return;
    void loadSectionData(section);
  }, [me, section, geoPeriodDays, visitorsDays, visitorsDeviceFilter, visitorsAuthFilter]);

  const openUserDossier = async (uid: string) => {
    setSelectedUserUid(uid);
    setDossierLoading(true);
    try {
      const d = await fetchSuperAdminUserDossier(uid);
      setUserDossier(d);
      setEditUserForm({
        fullName: d.user?.fullName || '',
        accountRole: d.user?.accountRole === 'recruiter' ? 'recruiter' : 'candidate',
        companyName: d.user?.companyName || '',
        companyWebsite: d.user?.companyWebsite || '',
        lang: d.user?.lang || 'fr',
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Impossible de charger la fiche utilisateur.');
    } finally {
      setDossierLoading(false);
    }
  };

  const handleSaveUserEdit = async () => {
    if (!selectedUserUid) return;
    setSavingUserEdit(true);
    try {
      const res = await patchSuperAdminUser(selectedUserUid, editUserForm);
      setUserDossier(res.dossier);
      notify('Profil utilisateur mis à jour et journalisé.');
      void loadSectionData('users', true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur mise à jour utilisateur.');
    } finally {
      setSavingUserEdit(false);
    }
  };

  const handleModerateUser = (
    uid: string,
    email: string,
    targetStatus: 'approved' | 'suspended' | 'rejected'
  ) => {
    const labelMap = {
      approved: 'Réactiver le compte',
      suspended: 'Suspendre le compte',
      rejected: 'Désactiver le compte',
    };
    setConfirmNote('');
    setConfirmDialog({
      title: `${labelMap[targetStatus]} (${email})`,
      message:
        targetStatus === 'approved'
          ? 'Ce compte retrouvera immédiatement l’accès complet à JOBFOUNDS.'
          : 'L’utilisateur sera immédiatement bloqué côté serveur sur toutes les routes API et déconnecté.',
      confirmLabel: labelMap[targetStatus],
      danger: targetStatus !== 'approved',
      requireNote: targetStatus !== 'approved',
      onConfirm: async (note) => {
        const res = await patchSuperAdminUser(uid, {
          moderationStatus: targetStatus,
          moderationNote: note,
        });
        if (selectedUserUid === uid) setUserDossier(res.dossier);
        notify(`Statut du compte ${email} mis à jour : ${targetStatus}.`);
        await Promise.all([loadSectionData('users', true), loadSectionData('overview', true)]);
      },
    });
  };

  const openGrantModal = (prefillEmail = '') => {
    setGrantForm({
      email: prefillEmail,
      planId: 'candidate_premium',
      billingSource: 'admin_granted',
      durationMode: 'days',
      durationDays: 30,
      startedAt: new Date().toISOString().slice(0, 10),
      expiresAt: '',
      reason: '',
    });
    setGrantModalOpen(true);
  };

  const handleGrantSubscriptionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grantForm.email.trim()) {
      notify('Veuillez saisir ou sélectionner l’adresse e-mail de l’utilisateur.');
      return;
    }
    if (grantForm.reason.trim().length < 3) {
      notify('Veuillez saisir une justification (minimum 3 caractères).');
      return;
    }
    setGrantSubmitting(true);
    try {
      await superAdminGrantSubscription({
        email: grantForm.email.trim(),
        planId: grantForm.planId,
        billingSource: grantForm.billingSource,
        startedAt: grantForm.startedAt ? new Date(grantForm.startedAt).toISOString() : undefined,
        durationDays: grantForm.durationMode === 'days' ? Number(grantForm.durationDays) : undefined,
        expiresAt:
          grantForm.durationMode === 'custom_date' && grantForm.expiresAt
            ? new Date(`${grantForm.expiresAt}T23:59:59Z`).toISOString()
            : undefined,
        reason: grantForm.reason.trim(),
      });
      setGrantModalOpen(false);
      notify(`Abonnement ${PLAN_LABELS[grantForm.planId]} attribué gratuitement à ${grantForm.email}.`);
      await Promise.all([
        loadSectionData('subscriptions', true),
        loadSectionData('users', true),
        loadSectionData('overview', true),
      ]);
      if (selectedUserUid) {
        void openUserDossier(selectedUserUid);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur lors de l’attribution.');
    } finally {
      setGrantSubmitting(false);
    }
  };

  const handleCreatePromoCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPromoCreating(true);
    try {
      const durationNum = promoCreateForm.durationDays.trim()
        ? Number(promoCreateForm.durationDays.trim())
        : null;
      const res = await createSuperAdminPromoCode({
        planId: promoCreateForm.planId,
        code: promoCreateForm.code.trim() ? promoCreateForm.code.trim().toUpperCase() : undefined,
        durationDays: durationNum,
        note: promoCreateForm.note.trim(),
      });
      setPromoCreateForm({
        planId: promoCreateForm.planId,
        code: '',
        durationDays: '',
        note: '',
      });
      setPromoCreateOpen(false);
      notify(`Code promotionnel ${res.promoCode.code} créé avec succès.`);
      await loadSectionData('promo_codes', true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Impossible de créer le code promotionnel.');
    } finally {
      setPromoCreating(false);
    }
  };

  const handleTogglePromoCode = async (item: SuperAdminPromoCodeItem) => {
    if (item.status === 'used') return;
    setPromoToggleBusy(item.code);
    try {
      const nextActive = !item.isActive;
      await toggleSuperAdminPromoCode(item.code, {
        isActive: nextActive,
        reason: nextActive
          ? 'Réactivation manuelle depuis la console Super Admin'
          : 'Désactivation manuelle depuis la console Super Admin',
      });
      notify(
        nextActive
          ? `Code ${item.code} réactivé et disponible.`
          : `Code ${item.code} désactivé.`
      );
      await loadSectionData('promo_codes', true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Impossible de modifier le statut du code.');
    } finally {
      setPromoToggleBusy(null);
    }
  };

  const handleCopyPromoCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedPromoCode(code);
      setTimeout(() => setCopiedPromoCode((prev) => (prev === code ? null : prev)), 1800);
    } catch {
      notify(`Code : ${code}`);
    }
  };

  const openSubAction = (
    sub: SuperAdminSubscriptionItem,
    operation: 'change_plan' | 'extend' | 'reduce' | 'suspend' | 'reactivate' | 'revoke' | 'update_quotas'
  ) => {
    setSubActionTarget({ sub, operation });
    setSubActionForm({
      planId: sub.planId,
      deltaDays: 30,
      reason: '',
      customQuotas: { ...(sub.customQuotas || {}) },
    });
  };

  const handleSubActionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subActionTarget) return;
    if (subActionForm.reason.trim().length < 3) {
      notify('Une justification est obligatoire pour toute modification d’abonnement.');
      return;
    }
    setSubActionBusy(true);
    try {
      await superAdminModifySubscription(subActionTarget.sub.uid, {
        operation: subActionTarget.operation,
        planId: subActionForm.planId,
        deltaDays: subActionForm.deltaDays,
        customQuotas:
          subActionTarget.operation === 'update_quotas' ? subActionForm.customQuotas : undefined,
        reason: subActionForm.reason.trim(),
      });
      setSubActionTarget(null);
      notify('Abonnement mis à jour avec application immédiate côté serveur.');
      await Promise.all([
        loadSectionData('subscriptions', true),
        loadSectionData('users', true),
        loadSectionData('overview', true),
      ]);
      if (selectedUserUid) void openUserDossier(selectedUserUid);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur modification abonnement.');
    } finally {
      setSubActionBusy(false);
    }
  };

  const handleSaveQuota = async (plan: SuperAdminPlanQuotaConfig) => {
    setSavingQuotaPlan(plan.planId);
    try {
      const res = await saveSuperAdminQuotaPlan(plan.planId, plan);
      setQuotaPlans(res.plans);
      notify(`Quotas du plan ${PLAN_LABELS[plan.planId]} enregistrés et appliqués côté serveur.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur enregistrement quotas.');
    } finally {
      setSavingQuotaPlan(null);
    }
  };

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAdminForm.email.includes('@')) {
      notify('Adresse e-mail invalide.');
      return;
    }
    setAddingAdmin(true);
    try {
      const res = await superAdminAddAdminRole(newAdminForm);
      setAdminRoles(res.admins);
      setNewAdminForm({
        email: '',
        role: 'ADMIN',
        note: '',
        permissions: ['users.read', 'users.moderate', 'subscriptions.read', 'geo.read', 'audit.read'],
      });
      notify(`Administrateur ${newAdminForm.email} ajouté.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Impossible d’ajouter cet administrateur.');
    } finally {
      setAddingAdmin(false);
    }
  };

  const handleToggleAdminPermission = async (entry: SuperAdminRoleEntry, perm: string) => {
    if (entry.isPrimarySuperAdmin || entry.role === 'SUPER_ADMIN') return;
    const has = entry.permissions.includes(perm);
    const nextPerms = has
      ? entry.permissions.filter((p) => p !== perm)
      : [...entry.permissions, perm];
    try {
      const res = await superAdminUpdateAdminRole(entry.email, {
        role: entry.role,
        permissions: nextPerms,
        note: entry.note,
      });
      setAdminRoles(res.admins);
      notify(`Permissions mises à jour pour ${entry.email}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur mise à jour permissions.');
    }
  };

  const handleRevokeAdmin = (email: string) => {
    setConfirmNote('');
    setConfirmDialog({
      title: `Révoquer l’administrateur ${email}`,
      message:
        'Ce compte perdra immédiatement tous ses droits d’accès à la console /admin. Cette action est journalisée.',
      confirmLabel: 'Révoquer les droits',
      danger: true,
      onConfirm: async () => {
        const res = await superAdminDeleteAdminRole(email);
        setAdminRoles(res.admins);
        notify(`Droits administrateur retirés pour ${email}.`);
      },
    });
  };

  const handleSaveSettings = async () => {
    if (!platformSettings) return;
    setSavingSettings(true);
    try {
      const res = await saveSuperAdminSettings(platformSettings);
      setPlatformSettings(res.settings);
      notify('Paramètres globaux JOBFOUNDS enregistrés.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur enregistrement paramètres.');
    } finally {
      setSavingSettings(false);
    }
  };

  const filteredNewsletterSubscribers = useMemo(() => {
    const q = newsletterSearch.trim().toLowerCase();
    return newsletterSubscribers.filter((sub) => {
      if (newsletterLangFilter !== 'all' && (sub.lang || '').toLowerCase() !== newsletterLangFilter) {
        return false;
      }
      if (!q) return true;
      return (
        sub.email.toLowerCase().includes(q) ||
        (sub.source || '').toLowerCase().includes(q) ||
        (sub.lang || '').toLowerCase().includes(q) ||
        (sub.country || '').toLowerCase().includes(q) ||
        (sub.city || '').toLowerCase().includes(q) ||
        (sub.deviceLabel || '').toLowerCase().includes(q) ||
        (sub.deviceType || '').toLowerCase().includes(q)
      );
    });
  }, [newsletterLangFilter, newsletterSearch, newsletterSubscribers]);

  const handleExportNewsletterCsv = useCallback(() => {
    const sanitizeCsvCell = (value: string): string => {
      const text = String(value ?? '').replace(/\r?\n/g, ' ').trim();
      const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const header = [
      'Email',
      'Pays',
      'Ville',
      'Appareil',
      'OS / Navigateur',
      'Langue',
      'Source',
      'Date inscription',
    ];
    const rows = filteredNewsletterSubscribers.map((sub) =>
      [
        sanitizeCsvCell(sub.email),
        sanitizeCsvCell(sub.country || 'Non localisé'),
        sanitizeCsvCell(sub.city || ''),
        sanitizeCsvCell(sub.deviceLabel || sub.deviceType || 'Non détecté'),
        sanitizeCsvCell([sub.osName, sub.browserName].filter(Boolean).join(' · ')),
        sanitizeCsvCell(sub.lang || 'fr'),
        sanitizeCsvCell(sub.source || 'homepage'),
        sanitizeCsvCell(sub.createdAt || ''),
      ].join(',')
    );
    const csvContent = `\uFEFF${[header.join(','), ...rows].join('\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `jobfounds-newsletter-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    notify(`${filteredNewsletterSubscribers.length} abonné(s) exporté(s) en CSV.`);
  }, [filteredNewsletterSubscribers, notify]);

  const navItems = useMemo(
    () => [
      { id: 'overview' as const, label: 'Vue d’ensemble', icon: BarChart3 },
      { id: 'visitors' as const, label: 'Visiteurs & Trafic', icon: Activity },
      { id: 'users' as const, label: 'Utilisateurs', icon: Users },
      { id: 'newsletter' as const, label: 'Newsletter', icon: Mail },
      { id: 'subscriptions' as const, label: 'Abonnements', icon: Gift },
      { id: 'promo_codes' as const, label: 'Codes promotionnels', icon: Ticket },
      { id: 'payments' as const, label: 'Paiements Stripe', icon: CreditCard },
      { id: 'quotas' as const, label: 'Quotas & Avantages', icon: Sliders },
      { id: 'geo' as const, label: 'Géographie', icon: Globe },
      { id: 'activity' as const, label: 'Campagnes & Candidatures', icon: Briefcase },
      { id: 'governance' as const, label: 'Rôles & Paramètres', icon: Settings },
      { id: 'audit' as const, label: 'Journal d’audit', icon: Shield },
    ],
    []
  );

  if (bootLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-slate-600">
          <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
          <p className="text-sm font-medium">Vérification serveur des privilèges Super Administrateur…</p>
        </div>
      </div>
    );
  }

  if (authError || !me) {
    return (
      <div className="max-w-lg mx-auto my-12 bg-white border border-red-200 rounded-xl p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6 text-red-600" />
        </div>
        <h2 className="text-lg font-bold text-slate-900">Accès réservé à la Super Administration</h2>
        <p className="text-sm text-slate-600">
          {authError ||
            'Vous devez être connecté avec un compte administrateur vérifié côté serveur pour accéder à /admin.'}
        </p>
        <p className="text-xs text-slate-500">
          Super Administrateur principal autorisé : <span className="font-mono font-semibold">guerrierjeph0@gmail.com</span>
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Top Super Admin Header */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-bold text-slate-900 tracking-tight">
                JOBFOUNDS · Super Administration
              </h1>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                  me.role === 'SUPER_ADMIN'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-blue-50 text-blue-700 border-blue-200'
                }`}
              >
                {me.role}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Connecté en tant que <span className="font-medium text-slate-700">{me.email}</span> · Route sécurisée <span className="font-mono">/admin</span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setTwoFaError(null);
              setTwoFaMessage(null);
              setTwoFaModalOpen(true);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
              me.stepUp2fa?.verified
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                : 'bg-amber-50 border-amber-200 text-amber-900 hover:bg-amber-100'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            {me.stepUp2fa?.verified ? '2FA Vérifiée' : 'Sécurité 2FA'}
          </button>
          <button
            type="button"
            onClick={() => openGrantModal()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors cursor-pointer"
          >
            <Gift className="w-3.5 h-3.5" />
            Attribuer un abonnement gratuit
          </button>
          {onOpenLegacyOps && (
            <button
              type="button"
              onClick={onOpenLegacyOps}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Moteur ATS & Déploiement
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadSectionData(section)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Actualiser
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl p-1.5 flex flex-wrap gap-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* ================================================================= */}
      {/* 1. OVERVIEW TAB (REAL KPIs ACROSS USERS, SUBS, PAYMENTS, ACTIVITY) */}
      {/* ================================================================= */}
      {section === 'overview' && overview && (
        <div className="space-y-6">
          {/* Utilisateurs */}
          <section className="space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Utilisateurs (données réelles)
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
              {[
                { label: 'Total utilisateurs', value: overview.users.total, tone: 'text-slate-900' },
                { label: 'Nouveaux (7j)', value: overview.users.new7d, tone: 'text-blue-700' },
                { label: 'Nouveaux (30j)', value: overview.users.new30d, tone: 'text-blue-700' },
                { label: 'Actifs', value: overview.users.active, tone: 'text-emerald-700' },
                { label: 'Suspendus', value: overview.users.suspended, tone: 'text-red-600' },
                { label: 'Candidats', value: overview.users.candidates, tone: 'text-slate-900' },
                { label: 'Recruteurs', value: overview.users.recruiters, tone: 'text-slate-900' },
                {
                  label: 'Entreprises',
                  value: overview.users.recruiterCompanies + overview.users.indexedCompanies,
                  tone: 'text-slate-900',
                },
              ].map((kpi) => (
                <div key={kpi.label} className="bg-white border border-slate-200 rounded-xl p-3.5">
                  <p className="text-[11px] text-slate-500 font-medium truncate">{kpi.label}</p>
                  <p className={`text-2xl font-bold tabular-nums mt-1 ${kpi.tone}`}>{kpi.value}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Abonnements */}
          <section className="space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Abonnements (séparation Payé vs Offert)
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
              {[
                { label: 'Comptes gratuits', value: overview.subscriptions.free, tone: 'text-slate-700' },
                {
                  label: 'Professional actifs',
                  value: overview.subscriptions.professionalActive,
                  tone: 'text-blue-700',
                },
                {
                  label: 'Premium actifs',
                  value: overview.subscriptions.premiumActive,
                  tone: 'text-indigo-700',
                },
                {
                  label: 'Payés Stripe actifs',
                  value: overview.subscriptions.paidActive,
                  tone: 'text-emerald-700',
                },
                {
                  label: 'Offerts par Admin',
                  value: overview.subscriptions.adminGrantedActive,
                  tone: 'text-amber-700',
                },
                {
                  label: 'Expirés / annulés',
                  value: overview.subscriptions.expired,
                  tone: 'text-slate-500',
                },
                {
                  label: 'Suspendus',
                  value: overview.subscriptions.suspended,
                  tone: 'text-red-600',
                },
              ].map((kpi) => (
                <div key={kpi.label} className="bg-white border border-slate-200 rounded-xl p-3.5">
                  <p className="text-[11px] text-slate-500 font-medium truncate">{kpi.label}</p>
                  <p className={`text-2xl font-bold tabular-nums mt-1 ${kpi.tone}`}>{kpi.value}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Paiements réels Stripe */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Paiements réels Stripe (hors abonnements offerts)
              </h2>
              <span className="text-[11px] text-slate-500">
                Aucune attribution gratuite n’est comptabilisée dans les revenus
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-[11px] text-slate-500 font-medium">Revenus nets réels</p>
                <p className="text-2xl font-bold tabular-nums text-emerald-700 mt-1">
                  {fmtMoney(overview.payments.realNetRevenueCents, overview.payments.currency)}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-[11px] text-slate-500 font-medium">Revenus bruts Stripe</p>
                <p className="text-2xl font-bold tabular-nums text-slate-900 mt-1">
                  {fmtMoney(overview.payments.realGrossRevenueCents, overview.payments.currency)}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-[11px] text-slate-500 font-medium">Paiements réussis</p>
                <p className="text-2xl font-bold tabular-nums text-emerald-700 mt-1">
                  {overview.payments.succeededCount}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-[11px] text-slate-500 font-medium">Paiements échoués</p>
                <p className="text-2xl font-bold tabular-nums text-red-600 mt-1">
                  {overview.payments.failedCount}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-[11px] text-slate-500 font-medium">Remboursements</p>
                <p className="text-2xl font-bold tabular-nums text-amber-700 mt-1">
                  {overview.payments.refundedCount}{' '}
                  <span className="text-xs font-normal text-slate-500">
                    ({fmtMoney(overview.payments.realRefundedCents, overview.payments.currency)})
                  </span>
                </p>
              </div>
            </div>
          </section>

          {/* Activité de la plateforme */}
          <section className="space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Activité réelle de la plateforme
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                { label: 'Campagnes créées', value: overview.activity.campaignsCreated },
                { label: 'Offres détectées', value: overview.activity.offersViewedOrDiscovered },
                { label: 'Candidatures envoyées', value: overview.activity.applicationsSent },
                {
                  label: 'Candidatures auto réelles',
                  value: overview.activity.autoApplicationsSent,
                },
                { label: 'CV créés', value: overview.activity.cvsCreated },
                { label: 'Utilisations IA', value: overview.activity.aiUsageCount },
              ].map((kpi) => (
                <div key={kpi.label} className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-[11px] text-slate-500 font-medium">{kpi.label}</p>
                  <p className="text-2xl font-bold tabular-nums text-slate-900 mt-1">{kpi.value}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* ================================================================= */}
      {/* 1b. VISITORS & TRAFFIC TAB (ANONYMOUS + AUTHENTICATED, GEO/DEVICE) */}
      {/* ================================================================= */}
      {section === 'visitors' && (
        <div className="space-y-5">
          {/* Top KPI Row */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <p className="text-[11px] text-slate-500 font-medium">Visites (24h)</p>
              <p className="text-2xl font-bold tabular-nums text-blue-700 mt-1">
                {visitorsData?.summary.visitsToday ?? 0}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <p className="text-[11px] text-slate-500 font-medium">
                Visites ({visitorsDays}j)
              </p>
              <p className="text-2xl font-bold tabular-nums text-slate-900 mt-1">
                {visitorsData?.summary.totalVisits ?? 0}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <p className="text-[11px] text-slate-500 font-medium">Visiteurs uniques</p>
              <p className="text-2xl font-bold tabular-nums text-indigo-700 mt-1">
                {visitorsData?.summary.uniqueVisitors ?? 0}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <p className="text-[11px] text-slate-500 font-medium">Sans compte (Anonymes)</p>
              <p className="text-2xl font-bold tabular-nums text-amber-700 mt-1">
                {visitorsData?.summary.anonymousVisits ?? 0}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <p className="text-[11px] text-slate-500 font-medium">Comptes connectés</p>
              <p className="text-2xl font-bold tabular-nums text-emerald-700 mt-1">
                {visitorsData?.summary.authenticatedVisits ?? 0}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSection('newsletter')}
              className="bg-white border border-slate-200 hover:border-blue-300 rounded-xl p-3.5 text-left transition-colors cursor-pointer"
            >
              <p className="text-[11px] text-slate-500 font-medium">Rester informé (Emails)</p>
              <p className="text-2xl font-bold tabular-nums text-blue-700 mt-1">
                {visitorsData?.summary.newsletterTotal ?? 0}
              </p>
            </button>
          </div>

          {/* Breakdown by Device + Top Countries */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* By Device */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Appareils utilisés (Android / iOS / Laptop)
                </h3>
                <span className="text-[11px] text-slate-500">{visitorsDays} derniers jours</span>
              </div>
              {visitorsData && visitorsData.byDevice.length > 0 ? (
                <div className="space-y-2.5">
                  {visitorsData.byDevice.map((d) => {
                    const isMobile = d.deviceType === 'Android' || d.deviceType === 'iOS';
                    const DeviceIcon = isMobile
                      ? Smartphone
                      : d.deviceType === 'Desktop'
                        ? Laptop
                        : Monitor;
                    const displayName =
                      d.deviceType === 'Desktop'
                        ? 'Laptop / Desktop'
                        : d.deviceType === 'Other'
                          ? 'Autre appareil'
                          : d.deviceType;
                    return (
                      <div key={d.deviceType} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                            <DeviceIcon className="w-3.5 h-3.5 text-blue-600" />
                            {displayName}
                          </span>
                          <span className="tabular-nums text-slate-600 font-medium">
                            {d.count} visite{d.count > 1 ? 's' : ''} ({d.percent}%)
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              d.deviceType === 'Android'
                                ? 'bg-emerald-500'
                                : d.deviceType === 'iOS'
                                  ? 'bg-slate-900'
                                  : 'bg-blue-600'
                            }`}
                            style={{ width: `${Math.max(4, d.percent)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-500 py-4">
                  Aucune visite enregistrée sur cette période.
                </p>
              )}
            </div>

            {/* By Country */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Pays des visiteurs (même sans compte)
                </h3>
                <span className="text-[11px] text-slate-500">Top pays détectés</span>
              </div>
              {visitorsData && visitorsData.byCountry.length > 0 ? (
                <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                  {visitorsData.byCountry.map((c) => (
                    <div
                      key={`${c.country}-${c.countryCode}`}
                      className="py-2 flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <Globe className="w-3.5 h-3.5 text-slate-400" />
                        <span className="font-semibold text-slate-800">{c.country}</span>
                        {c.countryCode && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                            {c.countryCode}
                          </span>
                        )}
                      </div>
                      <div className="text-slate-600 tabular-nums">
                        <span className="font-semibold text-slate-900">{c.visits}</span> visite
                        {c.visits > 1 ? 's' : ''} · {c.uniqueVisitors} unique
                        {c.uniqueVisitors > 1 ? 's' : ''}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500 py-4">
                  Aucune visite localisée sur cette période.
                </p>
              )}
            </div>
          </div>

          {/* Filters */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <select
              value={visitorsDays}
              onChange={(e) => setVisitorsDays(Number(e.target.value))}
              className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value={1}>Dernières 24 heures</option>
              <option value={7}>7 derniers jours</option>
              <option value={30}>30 derniers jours</option>
              <option value={90}>90 derniers jours</option>
            </select>
            <input
              type="text"
              value={visitorsCountryFilter}
              onChange={(e) => setVisitorsCountryFilter(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void loadSectionData('visitors')}
              placeholder="Filtrer par pays (ex: Haïti, France, US)…"
              className="px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
            />
            <select
              value={visitorsDeviceFilter}
              onChange={(e) => setVisitorsDeviceFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="all">Tous appareils</option>
              <option value="Android">Android</option>
              <option value="iOS">iOS (iPhone / iPad)</option>
              <option value="Desktop">Laptop / Desktop</option>
            </select>
            <select
              value={visitorsAuthFilter}
              onChange={(e) =>
                setVisitorsAuthFilter(e.target.value as 'all' | 'anonymous' | 'authenticated')
              }
              className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="all">Tous les visiteurs</option>
              <option value="anonymous">Sans compte (Anonymes)</option>
              <option value="authenticated">Comptes connectés</option>
            </select>
            <button
              type="button"
              onClick={() => void loadSectionData('visitors')}
              className="px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
            >
              Filtrer / Actualiser
            </button>
          </div>

          {/* Live Visitors Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-3 px-4">Date & heure</th>
                    <th className="py-3 px-3">Visiteur</th>
                    <th className="py-3 px-3">Pays & Ville</th>
                    <th className="py-3 px-3">Appareil & Navigateur</th>
                    <th className="py-3 px-3">Page visitée</th>
                    <th className="py-3 px-4">Langue / Provenance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(visitorsData?.recentVisits || []).map((v) => {
                    const isMobile = v.deviceType === 'Android' || v.deviceType === 'iOS';
                    const DeviceIcon = isMobile
                      ? Smartphone
                      : v.deviceType === 'Desktop'
                        ? Laptop
                        : Monitor;
                    return (
                      <tr key={v.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 text-slate-600 tabular-nums whitespace-nowrap">
                          {fmtDateTime(v.createdAt)}
                        </td>
                        <td className="py-3 px-3">
                          {v.isAuthenticated ? (
                            <div>
                              <span className="inline-flex px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                Compte connecté
                              </span>
                              <div className="text-[11px] font-mono text-slate-700 mt-0.5">
                                {v.email || v.uid}
                              </div>
                            </div>
                          ) : (
                            <div>
                              <span className="inline-flex px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                Sans compte (Anonyme)
                              </span>
                              <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                                {v.visitorId ? v.visitorId.slice(0, 14) : `#${v.id}`}
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-slate-800">
                            {v.country || 'Non localisé'}
                            {v.countryCode ? (
                              <span className="ml-1.5 text-[10px] font-mono text-slate-500">
                                ({v.countryCode})
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {[v.city, v.region].filter(Boolean).join(', ') || 'IP locale / proxy'}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                            <DeviceIcon className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            <span>{v.deviceLabel || v.deviceType || 'Inconnu'}</span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {[v.osName, v.browserName].filter(Boolean).join(' · ') || '—'}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-slate-700">
                          {v.path || '/'}
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          <span className="uppercase font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                            {v.lang || 'fr'}
                          </span>
                          {v.referrer && (
                            <div
                              className="text-[10px] text-slate-400 truncate max-w-[180px] mt-0.5"
                              title={v.referrer}
                            >
                              {v.referrer}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {(!visitorsData || visitorsData.recentVisits.length === 0) && (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-500">
                        Aucune visite ne correspond aux filtres sélectionnés.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 2. USERS MANAGEMENT TAB + DETAILED DOSSIER DRAWER                 */}
      {/* ================================================================= */}
      {section === 'users' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-6 gap-3">
            <div className="md:col-span-2 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void loadSectionData('users')}
                placeholder="Rechercher email, nom, entreprise…"
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
              />
            </div>
            <input
              type="text"
              value={userCountryFilter}
              onChange={(e) => setUserCountryFilter(e.target.value)}
              placeholder="Pays (ex: France, Haïti)"
              className="px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
            />
            <input
              type="text"
              value={userCityFilter}
              onChange={(e) => setUserCityFilter(e.target.value)}
              placeholder="Ville (ex: Paris)"
              className="px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
            />
            <select
              value={userRoleFilter}
              onChange={(e) => setUserRoleFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="all">Tous types</option>
              <option value="candidate">Candidats</option>
              <option value="recruiter">Recruteurs</option>
              <option value="company">Entreprises</option>
            </select>
            <div className="flex gap-2">
              <select
                value={userStatusFilter}
                onChange={(e) => setUserStatusFilter(e.target.value)}
                className="flex-1 px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">Statuts</option>
                <option value="approved">Actifs</option>
                <option value="suspended">Suspendus</option>
                <option value="rejected">Désactivés</option>
              </select>
              <button
                type="button"
                onClick={() => void loadSectionData('users')}
                className="px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
              >
                Filtrer
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-3 px-4">Utilisateur</th>
                    <th className="py-3 px-3">Type / Rôle</th>
                    <th className="py-3 px-3">Pays & Ville</th>
                    <th className="py-3 px-3">Appareil</th>
                    <th className="py-3 px-3">Inscription</th>
                    <th className="py-3 px-3">Dernière activité</th>
                    <th className="py-3 px-3">Plan & Source</th>
                    <th className="py-3 px-3">Statut</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((u) => {
                    const isMobile = u.deviceType === 'Android' || u.deviceType === 'iOS';
                    const DeviceIcon = isMobile
                      ? Smartphone
                      : u.deviceType === 'Desktop'
                        ? Laptop
                        : Monitor;
                    return (
                    <tr key={u.uid} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{u.fullName || 'Sans nom'}</div>
                        <div className="text-slate-500 font-mono text-[11px]">{u.email}</div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="capitalize text-slate-800">
                          {u.accountRole === 'recruiter' ? 'Recruteur' : 'Candidat'}
                        </div>
                        {u.platformAdminRole !== 'USER' && (
                          <span className="inline-block mt-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-900 text-white">
                            {u.platformAdminRole}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-700">
                        <div className="font-medium">{u.country || '—'}</div>
                        <div className="text-[11px] text-slate-500">{u.city || ''}</div>
                      </td>
                      <td className="py-3 px-3 text-slate-700">
                        {u.deviceLabel || u.deviceType ? (
                          <div>
                            <div className="inline-flex items-center gap-1 font-medium text-slate-800">
                              <DeviceIcon className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                              <span>{u.deviceLabel || u.deviceType}</span>
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {[u.osName, u.browserName].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-600 tabular-nums">{fmtDate(u.createdAt)}</td>
                      <td className="py-3 px-3 text-slate-600 tabular-nums">
                        {fmtDate(u.lastLoginAt || u.updatedAt)}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-900">
                          {PLAN_LABELS[u.planId] || u.planId}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {SOURCE_LABELS[u.billingSource] || u.billingSource} · {u.subscriptionStatus}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold ${
                            u.moderationStatus === 'approved'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : u.moderationStatus === 'suspended'
                                ? 'bg-red-50 text-red-700 border border-red-200'
                                : 'bg-amber-50 text-amber-700 border border-amber-200'
                          }`}
                        >
                          {u.moderationStatus === 'approved'
                            ? 'Actif'
                            : u.moderationStatus === 'suspended'
                              ? 'Suspendu'
                              : u.moderationStatus}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          onClick={() => void openUserDossier(u.uid)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Fiche
                        </button>
                        <button
                          type="button"
                          onClick={() => openGrantModal(u.email)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 font-medium cursor-pointer"
                        >
                          <Gift className="w-3.5 h-3.5" />
                          Offrir plan
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                  {users.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-500">
                        Aucun utilisateur ne correspond aux filtres actuels.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 3. SUBSCRIPTIONS MANAGEMENT TAB                                   */}
      {/* ================================================================= */}
      {section === 'subscriptions' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative min-w-[220px] flex-1 max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={subSearch}
                  onChange={(e) => setSubSearch(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void loadSectionData('subscriptions')}
                  placeholder="Email, nom ou motif…"
                  className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <select
                value={subPlanFilter}
                onChange={(e) => setSubPlanFilter(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">Tous les plans</option>
                <option value="free">Free</option>
                <option value="candidate_starter">Professional</option>
                <option value="candidate_premium">Premium</option>
              </select>
              <select
                value={subSourceFilter}
                onChange={(e) => setSubSourceFilter(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">Toutes origines</option>
                <option value="paid_stripe">Payé Stripe</option>
                <option value="complimentary_all">Offert / Promo / Dérogation</option>
                <option value="admin_granted">admin_granted</option>
                <option value="complimentary">complimentary</option>
                <option value="promotional">promotional</option>
              </select>
              <select
                value={subStatusFilter}
                onChange={(e) => setSubStatusFilter(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">Tous statuts</option>
                <option value="active">Actif</option>
                <option value="expired">Expiré</option>
                <option value="suspended">Suspendu</option>
                <option value="canceled">Révoqué / Annulé</option>
                <option value="free">Gratuit</option>
              </select>
              <button
                type="button"
                onClick={() => void loadSectionData('subscriptions')}
                className="px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white cursor-pointer"
              >
                Filtrer
              </button>
            </div>

            <button
              type="button"
              onClick={() => openGrantModal()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Attribuer sans paiement
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-3 px-4">Utilisateur</th>
                    <th className="py-3 px-3">Plan</th>
                    <th className="py-3 px-3">Origine facturation</th>
                    <th className="py-3 px-3">Statut effectif</th>
                    <th className="py-3 px-3">Début → Expiration</th>
                    <th className="py-3 px-3">Attribution / Motif</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {subscriptions.map((sub) => (
                    <tr key={sub.uid} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{sub.fullName}</div>
                        <div className="text-[11px] font-mono text-slate-500">{sub.email}</div>
                      </td>
                      <td className="py-3 px-3 font-semibold text-slate-900">
                        {PLAN_LABELS[sub.planId] || sub.planId}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold border ${
                            sub.billingSource === 'paid_stripe'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : sub.isComplimentary
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-slate-50 text-slate-600 border-slate-200'
                          }`}
                        >
                          {SOURCE_LABELS[sub.billingSource] || sub.billingSource}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold ${
                            sub.effectiveStatus === 'active'
                              ? 'bg-emerald-50 text-emerald-700'
                              : sub.effectiveStatus === 'suspended'
                                ? 'bg-red-50 text-red-700'
                                : sub.effectiveStatus === 'expired'
                                  ? 'bg-orange-50 text-orange-700'
                                  : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {sub.effectiveStatus}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-600 tabular-nums">
                        <div>{fmtDate(sub.startedAt)}</div>
                        <div className="text-[11px] text-slate-500">
                          → {sub.expiresAt ? fmtDate(sub.expiresAt) : 'Sans expiration'}
                        </div>
                      </td>
                      <td className="py-3 px-3 max-w-[220px]">
                        {sub.grantedBy ? (
                          <div>
                            <div className="text-[11px] font-medium text-slate-800 truncate">
                              Par {sub.grantedBy}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate" title={sub.grantReason}>
                              {sub.grantReason || '—'}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-1">
                        <button
                          type="button"
                          onClick={() => openGrantModal(sub.email)}
                          className="px-2 py-1 rounded border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 font-medium cursor-pointer"
                        >
                          Offrir / Changer
                        </button>
                        {sub.planId !== 'free' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openSubAction(sub, 'extend')}
                              className="px-2 py-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              +Durée
                            </button>
                            <button
                              type="button"
                              onClick={() => openSubAction(sub, 'reduce')}
                              className="px-2 py-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              -Durée
                            </button>
                            {sub.effectiveStatus === 'suspended' ? (
                              <button
                                type="button"
                                onClick={() => openSubAction(sub, 'reactivate')}
                                className="px-2 py-1 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 cursor-pointer"
                              >
                                Réactiver
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openSubAction(sub, 'suspend')}
                                className="px-2 py-1 rounded border border-amber-200 bg-amber-50 text-amber-800 cursor-pointer"
                              >
                                Suspendre
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openSubAction(sub, 'revoke')}
                              className="px-2 py-1 rounded border border-red-200 bg-red-50 text-red-700 cursor-pointer"
                            >
                              Retirer
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => openSubAction(sub, 'update_quotas')}
                          className="px-2 py-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          Quotas
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 3b. GESTION DES CODES PROMOTIONNELS TAB                           */}
      {/* ================================================================= */}
      {section === 'promo_codes' && (
        <div className="space-y-4">
          {/* Summary KPI cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Total codes
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                {promoSummary?.total ?? promoCodes.length}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {promoSummary?.proTotal ?? 0} Professional · {promoSummary?.premTotal ?? 0} Premium
              </div>
            </div>
            <div className="bg-white border border-emerald-200 rounded-xl p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                Disponibles
              </div>
              <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
                {promoSummary?.available ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {promoSummary?.proAvailable ?? 0} Pro · {promoSummary?.premAvailable ?? 0} Premium
              </div>
            </div>
            <div className="bg-white border border-blue-200 rounded-xl p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-700">
                Utilisés
              </div>
              <div className="text-2xl font-bold text-blue-700 mt-1 tabular-nums">
                {promoSummary?.used ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Usage unique validé côté serveur
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Désactivés
              </div>
              <div className="text-2xl font-bold text-slate-700 mt-1 tabular-nums">
                {promoSummary?.disabled ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Réactivables si non utilisés
              </div>
            </div>
          </div>

          {/* Info banner */}
          <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 text-xs text-blue-950 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 flex-1 min-w-[260px]">
              <Ticket className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
              <p>
                <strong>Gestion des codes promotionnels :</strong> chaque code active gratuitement le plan{' '}
                <strong>Professional</strong> ou <strong>Premium</strong> côté serveur, sans carte bancaire et sans créer de fausse facture Stripe. Les abonnements activés apparaissent comme <strong>Promotionnel</strong> dans la base et dans l’onglet Abonnements.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => openGrantModal()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-white border border-blue-300 text-blue-800 hover:bg-blue-100 cursor-pointer"
              >
                <Gift className="w-3.5 h-3.5" />
                Attribuer un plan manuellement
              </button>
              <button
                type="button"
                onClick={() => setPromoCreateOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {promoCreateOpen ? 'Fermer le formulaire' : 'Créer un code'}
              </button>
            </div>
          </div>

          {/* Create new promo code form */}
          {promoCreateOpen && (
            <form
              onSubmit={handleCreatePromoCodeSubmit}
              className="bg-white border border-blue-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  Créer un nouveau code promotionnel (usage unique)
                </h3>
                <button
                  type="button"
                  onClick={() => setPromoCreateOpen(false)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Plan associé *
                  </label>
                  <select
                    value={promoCreateForm.planId}
                    onChange={(e) =>
                      setPromoCreateForm((prev) => ({
                        ...prev,
                        planId: e.target.value as 'candidate_starter' | 'candidate_premium',
                      }))
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="candidate_starter">Professional</option>
                    <option value="candidate_premium">Premium</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Code personnalisé (optionnel)
                  </label>
                  <input
                    type="text"
                    value={promoCreateForm.code}
                    onChange={(e) =>
                      setPromoCreateForm((prev) => ({
                        ...prev,
                        code: e.target.value.toUpperCase(),
                      }))
                    }
                    placeholder="Auto-généré si vide"
                    maxLength={48}
                    className="w-full px-3 py-2 text-xs font-mono uppercase border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Durée en jours (optionnel)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={promoCreateForm.durationDays}
                    onChange={(e) =>
                      setPromoCreateForm((prev) => ({
                        ...prev,
                        durationDays: e.target.value,
                      }))
                    }
                    placeholder="Vide = sans expiration"
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Note interne (optionnel)
                  </label>
                  <input
                    type="text"
                    value={promoCreateForm.note}
                    onChange={(e) =>
                      setPromoCreateForm((prev) => ({ ...prev, note: e.target.value }))
                    }
                    placeholder="Ex : Partenaire université"
                    maxLength={250}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPromoCreateOpen(false)}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={promoCreating}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  {promoCreating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  Générer et enregistrer
                </button>
              </div>
            </form>
          )}

          {/* Filters */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={promoSearch}
                onChange={(e) => setPromoSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadSectionData('promo_codes');
                }}
                placeholder="Rechercher un code, e-mail utilisateur ou note…"
                className="w-full pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>
            <select
              value={promoPlanFilter}
              onChange={(e) => setPromoPlanFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="all">Tous les plans</option>
              <option value="candidate_starter">Professional</option>
              <option value="candidate_premium">Premium</option>
            </select>
            <select
              value={promoStatusFilter}
              onChange={(e) => setPromoStatusFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="all">Tous les statuts</option>
              <option value="available">Disponible</option>
              <option value="used">Utilisé</option>
              <option value="disabled">Désactivé</option>
            </select>
            <button
              type="button"
              onClick={() => void loadSectionData('promo_codes')}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white cursor-pointer"
            >
              Filtrer
            </button>
          </div>

          {/* Promo codes table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-3 px-4">Code promotionnel</th>
                    <th className="py-3 px-3">Plan associé</th>
                    <th className="py-3 px-3">Statut</th>
                    <th className="py-3 px-3">Compte utilisateur</th>
                    <th className="py-3 px-3">Date d’utilisation</th>
                    <th className="py-3 px-3">Durée / Note</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {promoCodes.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        Aucun code promotionnel ne correspond aux filtres sélectionnés.
                      </td>
                    </tr>
                  ) : (
                    promoCodes.map((item) => (
                      <tr key={item.code} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <div className="inline-flex items-center gap-2">
                            <span className="font-mono font-bold text-slate-900 tracking-wide">
                              {item.code}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCopyPromoCode(item.code)}
                              title="Copier le code"
                              className="p-1 rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-900 cursor-pointer"
                            >
                              {copiedPromoCode === item.code ? (
                                <Check className="w-3 h-3 text-emerald-600" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold border ${
                              item.planId === 'candidate_premium'
                                ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                : 'bg-sky-50 text-sky-800 border-sky-200'
                            }`}
                          >
                            {item.planId === 'candidate_premium' ? 'Premium' : 'Professional'}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold border ${
                              item.status === 'available'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : item.status === 'used'
                                  ? 'bg-blue-50 text-blue-700 border-blue-200'
                                  : 'bg-red-50 text-red-700 border-red-200'
                            }`}
                          >
                            {item.status === 'available'
                              ? 'Disponible'
                              : item.status === 'used'
                                ? 'Utilisé'
                                : 'Désactivé'}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          {item.usedByUid || item.usedByEmail ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (item.usedByUid) void openUserDossier(item.usedByUid);
                              }}
                              className="text-left group cursor-pointer"
                            >
                              <div className="font-semibold text-slate-900 group-hover:text-blue-600">
                                {item.usedByName || item.usedByEmail}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500">
                                {item.usedByEmail || item.usedByUid}
                              </div>
                            </button>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-slate-600 tabular-nums">
                          {item.usedAt ? fmtDateTime(item.usedAt) : '—'}
                        </td>
                        <td className="py-3 px-3 max-w-[220px]">
                          <div className="text-[11px] font-medium text-slate-700">
                            {item.durationDays ? `${item.durationDays} jours` : 'Sans expiration'}
                          </div>
                          {item.note && (
                            <div className="text-[11px] text-slate-500 truncate" title={item.note}>
                              {item.note}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {item.status === 'used' ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Consommé
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={promoToggleBusy === item.code}
                              onClick={() => void handleTogglePromoCode(item)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                                item.isActive
                                  ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                              }`}
                            >
                              {promoToggleBusy === item.code ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : item.isActive ? (
                                <PauseCircle className="w-3 h-3" />
                              ) : (
                                <PlayCircle className="w-3 h-3" />
                              )}
                              {item.isActive ? 'Désactiver' : 'Réactiver'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 4. REAL STRIPE PAYMENTS TAB                                       */}
      {/* ================================================================= */}
      {section === 'payments' && (
        <div className="space-y-4">
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 flex-1 min-w-[260px]">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <p>
                {paymentsNote ||
                  'Seules les transactions Stripe réelles confirmées par webhook ou synchronisées depuis Stripe sont affichées ici. Les abonnements offerts par l’administration ne génèrent jamais de fausse transaction.'}
              </p>
            </div>
            <button
              type="button"
              disabled={stripeSyncing}
              onClick={async () => {
                setStripeSyncing(true);
                try {
                  const res = await syncSuperAdminStripePayments(50);
                  setPaymentsStats(res.stats);
                  setTransactions(res.transactions);
                  notify(
                    `Synchronisation Stripe terminée : ${res.syncedCount} transaction(s) synchronisée(s) sur ${res.totalFetched} consultée(s).`
                  );
                } catch (err) {
                  notify(
                    err instanceof Error
                      ? err.message
                      : 'Impossible de synchroniser les paiements Stripe.'
                  );
                } finally {
                  setStripeSyncing(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${stripeSyncing ? 'animate-spin' : ''}`} />
              {stripeSyncing ? 'Synchronisation…' : 'Synchroniser depuis Stripe'}
            </button>
          </div>

          {paymentsStats && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-[11px] text-slate-500">Revenus nets réels</p>
                <p className="text-2xl font-bold tabular-nums text-emerald-700 mt-1">
                  {fmtMoney(paymentsStats.realNetRevenueCents, paymentsStats.currency)}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-[11px] text-slate-500">Revenus bruts réels</p>
                <p className="text-2xl font-bold tabular-nums text-slate-900 mt-1">
                  {fmtMoney(paymentsStats.realGrossRevenueCents, paymentsStats.currency)}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-[11px] text-slate-500">Réussis</p>
                <p className="text-2xl font-bold tabular-nums text-emerald-700 mt-1">
                  {paymentsStats.succeededCount}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-[11px] text-slate-500">Échoués</p>
                <p className="text-2xl font-bold tabular-nums text-red-600 mt-1">
                  {paymentsStats.failedCount}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-[11px] text-slate-500">Remboursés</p>
                <p className="text-2xl font-bold tabular-nums text-amber-700 mt-1">
                  {paymentsStats.refundedCount}
                </p>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap gap-2">
            <input
              type="text"
              value={txQuery}
              onChange={(e) => setTxQuery(e.target.value)}
              placeholder="Rechercher email, facture Stripe, client…"
              className="flex-1 min-w-[200px] px-3 py-2 text-xs border border-slate-200 rounded-lg"
            />
            <select
              value={txStatusFilter}
              onChange={(e) => setTxStatusFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="all">Tous statuts</option>
              <option value="succeeded">Réussis</option>
              <option value="failed">Échoués</option>
              <option value="refunded">Remboursés</option>
            </select>
            <button
              type="button"
              onClick={() => void loadSectionData('payments')}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white cursor-pointer"
            >
              Filtrer
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-3">Utilisateur</th>
                    <th className="py-3 px-3">Plan</th>
                    <th className="py-3 px-3">Événement Stripe</th>
                    <th className="py-3 px-3">Montant</th>
                    <th className="py-3 px-3">Statut</th>
                    <th className="py-3 px-4">Référence</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {transactions.map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-3 px-4 tabular-nums text-slate-600">
                        {fmtDateTime(tx.createdAt)}
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-slate-800">
                        {tx.email || tx.uid || '—'}
                      </td>
                      <td className="py-3 px-3 font-medium">{PLAN_LABELS[tx.planId] || tx.planId}</td>
                      <td className="py-3 px-3 text-slate-600">{tx.eventType}</td>
                      <td className="py-3 px-3 font-semibold tabular-nums">
                        {fmtMoney(tx.amountCents, tx.currency)}
                        {tx.refundedAmountCents > 0 && (
                          <span className="block text-[11px] text-amber-700 font-normal">
                            Remboursé : {fmtMoney(tx.refundedAmountCents, tx.currency)}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold ${
                            tx.status === 'succeeded'
                              ? 'bg-emerald-50 text-emerald-700'
                              : tx.status === 'failed'
                                ? 'bg-red-50 text-red-700'
                                : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {tx.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-500">
                        {tx.stripeInvoiceId || tx.stripeChargeId || tx.stripeEventId}
                      </td>
                    </tr>
                  ))}
                  {transactions.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        Aucune transaction Stripe réelle enregistrée pour le moment.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 5. CENTRALIZED QUOTAS & FEATURE ENTITLEMENTS TAB                  */}
      {/* ================================================================= */}
      {section === 'quotas' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-700">
            Configuration centralisée des limites et avantages par plan. Toute modification est enregistrée en base et immédiatement appliquée côté serveur par <span className="font-mono">getUserEntitlements</span>. Saisissez <span className="font-mono font-semibold">-1</span> pour illimité.
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {quotaPlans.map((plan) => (
              <div
                key={plan.planId}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 flex flex-col justify-between"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {PLAN_LABELS[plan.planId] || plan.planId}
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Modifié par {plan.updatedBy || 'system'}
                      </p>
                    </div>
                  </div>

                  {/* Numeric Quotas */}
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    {[
                      { key: 'monthlyManualApplications', label: 'Candidatures / mois' },
                      { key: 'monthlyAutoApplications', label: 'Auto-candidatures / mois' },
                      { key: 'maxActiveCampaigns', label: 'Campagnes max' },
                      { key: 'maxTargetCompanies', label: 'Entreprises cibles' },
                      { key: 'monthlySearches', label: 'Recherches / mois' },
                      { key: 'monthlyCvGenerations', label: 'Générations CV / mois' },
                      { key: 'monthlyCoverLetters', label: 'Lettres / mois' },
                      { key: 'monthlyAiActions', label: 'Actions IA / mois' },
                      { key: 'monthlyInterviewSimulations', label: 'Coach entretien / mois' },
                    ].map((field) => (
                      <label key={field.key} className="block space-y-1">
                        <span className="text-[11px] text-slate-600 font-medium block">
                          {field.label}
                        </span>
                        <input
                          type="number"
                          min={-1}
                          value={(plan as any)[field.key]}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setQuotaPlans((prev) =>
                              prev.map((p) =>
                                p.planId === plan.planId ? { ...p, [field.key]: val } : p
                              )
                            );
                          }}
                          className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs tabular-nums"
                        />
                      </label>
                    ))}
                  </div>

                  {/* Feature Toggles */}
                  <div className="pt-2 border-t border-slate-100 space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Accès aux fonctionnalités
                    </p>
                    {[
                      { key: 'allowAtsOptimization', label: 'Optimisation ATS' },
                      { key: 'allowCvGenerator', label: 'Générateur de CV' },
                      { key: 'allowProCvTemplates', label: 'Modèles CV Pro' },
                      { key: 'allowInterviewCoach', label: 'Coach d’entretien' },
                      { key: 'allowAiFeatures', label: 'Fonctionnalités IA' },
                      { key: 'allowSalaryAnalysis', label: 'Analyses salariales' },
                      { key: 'allowAdvancedSearch', label: 'Recherche avancée' },
                      { key: 'allowAutoApply', label: 'Candidatures automatiques' },
                      { key: 'allowCvBoostAdvanced', label: 'CV Boost avancé' },
                      { key: 'allowCandiboostAdvanced', label: 'CandiBoost avancé' },
                    ].map((toggle) => (
                      <label
                        key={toggle.key}
                        className="flex items-center justify-between text-xs text-slate-700 cursor-pointer"
                      >
                        <span>{toggle.label}</span>
                        <input
                          type="checkbox"
                          checked={Boolean((plan as any)[toggle.key])}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setQuotaPlans((prev) =>
                              prev.map((p) =>
                                p.planId === plan.planId ? { ...p, [toggle.key]: checked } : p
                              )
                            );
                          }}
                          className="w-4 h-4 accent-blue-600 rounded"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleSaveQuota(plan)}
                  disabled={savingQuotaPlan === plan.planId}
                  className="w-full py-2 px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {savingQuotaPlan === plan.planId
                    ? 'Enregistrement…'
                    : `Appliquer pour ${PLAN_LABELS[plan.planId]}`}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 6. GEOGRAPHIC ANALYTICS TAB                                       */}
      {/* ================================================================= */}
      {section === 'geo' && geoData && (
        <div className="space-y-5">
          <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 text-xs text-blue-900 flex items-start gap-2.5">
            <MapPin className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
            <p>{geoData.disclaimer}</p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] text-slate-500">Utilisateurs suivis</p>
              <p className="text-2xl font-bold tabular-nums text-slate-900 mt-1">
                {geoData.totalTrackedUsers}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] text-slate-500">Localisés par IP (approx.)</p>
              <p className="text-2xl font-bold tabular-nums text-blue-700 mt-1">
                {geoData.withIpGeoCount}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] text-slate-500">GPS exact (consentement)</p>
              <p className="text-2xl font-bold tabular-nums text-emerald-700 mt-1">
                {geoData.withConsentedGpsCount}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] text-slate-500">Pays représentés</p>
              <p className="text-2xl font-bold tabular-nums text-slate-900 mt-1">
                {geoData.byCountry.length}
              </p>
            </div>
          </div>

          {/* Interactive World Map */}
          <SuperAdminMap points={geoData.mapPoints} />

          {/* Signups Evolution by Period + Top Countries */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Évolution des inscriptions
                </h3>
                <select
                  value={geoPeriodDays}
                  onChange={(e) => setGeoPeriodDays(Number(e.target.value))}
                  className="text-xs border border-slate-200 rounded-lg px-2.5 py-1 bg-white"
                >
                  <option value={7}>7 derniers jours</option>
                  <option value={30}>30 derniers jours</option>
                  <option value={90}>90 derniers jours</option>
                  <option value={365}>12 derniers mois</option>
                </select>
              </div>
              {(() => {
                const series = geoData.signupsByDay.slice(-30);
                const maxVal = Math.max(1, ...series.map((d) => d.count));
                return (
                  <div className="h-44 flex items-end gap-1 pt-4">
                    {series.map((pt) => (
                      <div
                        key={pt.date}
                        className="flex-1 flex flex-col items-center justify-end h-full group"
                        title={`${pt.date} : ${pt.count} inscription(s)`}
                      >
                        <div
                          className="w-full rounded-t bg-blue-600/80 group-hover:bg-blue-700 transition-all min-h-[2px]"
                          style={{ height: `${Math.max(4, (pt.count / maxVal) * 100)}%` }}
                        />
                      </div>
                    ))}
                  </div>
                );
              })()}
              <div className="flex justify-between text-[11px] text-slate-400 tabular-nums">
                <span>{geoData.signupsByDay[0]?.date || ''}</span>
                <span>{geoData.signupsByDay[geoData.signupsByDay.length - 1]?.date || ''}</span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Pays générant le plus d’inscriptions
              </h3>
              <div className="space-y-2.5">
                {geoData.topCountries.map((c) => (
                  <div key={`${c.countryCode}_${c.country}`} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800">
                        {c.country} {c.countryCode ? `(${c.countryCode})` : ''}
                      </span>
                      <span className="tabular-nums text-slate-600">
                        {c.count} ({c.percent}%)
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-slate-900 rounded-full"
                        style={{ width: `${Math.max(3, c.percent)}%` }}
                      />
                    </div>
                  </div>
                ))}
                {geoData.topCountries.length === 0 && (
                  <p className="text-xs text-slate-500">
                    Aucune donnée pays enregistrée pour le moment.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Cities Breakdown + User Provenance Table */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Inscriptions par ville</h3>
              <div className="divide-y divide-slate-100 text-xs max-h-80 overflow-y-auto">
                {geoData.byCity.map((city) => (
                  <div
                    key={`${city.city}_${city.country}`}
                    className="py-2 flex items-center justify-between"
                  >
                    <div>
                      <div className="font-medium text-slate-800">{city.city}</div>
                      <div className="text-[11px] text-slate-500">
                        {[city.region, city.country].filter(Boolean).join(', ')}
                      </div>
                    </div>
                    <span className="font-semibold tabular-nums text-slate-900">{city.count}</span>
                  </div>
                ))}
                {geoData.byCity.length === 0 && (
                  <p className="text-slate-500 py-4">Aucune ville IP enregistrée.</p>
                )}
              </div>
            </div>

            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  Provenance géographique des comptes
                </h3>
                {geoData.canViewIpAddresses && (
                  <span className="text-[11px] text-slate-500">
                    Accès IP réservé aux administrateurs autorisés
                  </span>
                )}
              </div>
              <div className="overflow-x-auto max-h-96">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">Utilisateur</th>
                      <th className="py-2.5 px-3">Inscription (IP approx.)</th>
                      <th className="py-2.5 px-3">Fuseau</th>
                      <th className="py-2.5 px-3">Dernière connexion</th>
                      {geoData.canViewIpAddresses && <th className="py-2.5 px-3">IP (Admin)</th>}
                      <th className="py-2.5 px-3">GPS consenti</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {geoData.users.map((u) => (
                      <tr key={u.uid}>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900">{u.fullName || u.email}</div>
                          <div className="text-[11px] text-slate-500 font-mono">{u.email}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div>{[u.signupCity, u.signupRegion, u.signupCountry].filter(Boolean).join(', ') || '—'}</div>
                          <div className="text-[10px] text-slate-400">{fmtDateTime(u.signupAt)}</div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">{u.signupTimezone || '—'}</td>
                        <td className="py-2.5 px-3">
                          <div>{fmtDateTime(u.lastLoginAt)}</div>
                          <div className="text-[10px] text-slate-500">
                            {[u.lastLoginCity, u.lastLoginCountry].filter(Boolean).join(', ')}
                          </div>
                        </td>
                        {geoData.canViewIpAddresses && (
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600">
                            <div>{u.signupIp || '—'}</div>
                            {u.lastLoginIp && u.lastLoginIp !== u.signupIp && (
                              <div className="text-[10px] text-slate-400">{u.lastLoginIp}</div>
                            )}
                          </td>
                        )}
                        <td className="py-2.5 px-3">
                          {u.gpsConsentGranted && u.gpsLat !== null && u.gpsLng !== null ? (
                            <span className="text-emerald-700 font-mono text-[11px]">
                              {u.gpsLat.toFixed(4)}, {u.gpsLng.toFixed(4)}
                            </span>
                          ) : (
                            <span className="text-slate-400">Non accordé</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 7. CAMPAIGNS & APPLICATIONS TAB                                   */}
      {/* ================================================================= */}
      {section === 'activity' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                Campagnes Job-Boost ({campaigns.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-2.5 px-4">Campagne</th>
                    <th className="py-2.5 px-3">Candidat</th>
                    <th className="py-2.5 px-3">Statut</th>
                    <th className="py-2.5 px-3">Auto-Apply</th>
                    <th className="py-2.5 px-3">Offres / Envoyées</th>
                    <th className="py-2.5 px-4">Mise à jour</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {campaigns.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2.5 px-4 font-semibold text-slate-900">{c.name}</td>
                      <td className="py-2.5 px-3">
                        <div>{c.userName || '—'}</div>
                        <div className="text-[11px] font-mono text-slate-500">{c.userEmail}</div>
                      </td>
                      <td className="py-2.5 px-3 capitalize">{c.status}</td>
                      <td className="py-2.5 px-3">{c.autoApplyEnabled ? 'Activé' : 'Manuel'}</td>
                      <td className="py-2.5 px-3 tabular-nums">
                        {c.stats?.offersDiscovered ?? 0} / {c.stats?.sentCount ?? 0}
                      </td>
                      <td className="py-2.5 px-4 tabular-nums text-slate-500">
                        {fmtDateTime(c.updatedAt)}
                      </td>
                    </tr>
                  ))}
                  {campaigns.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        Aucune campagne enregistrée.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                Candidatures récentes ({applications.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-3">Candidat</th>
                    <th className="py-2.5 px-3">Poste & Entreprise</th>
                    <th className="py-2.5 px-3">Canal</th>
                    <th className="py-2.5 px-3">Livraison</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {applications.map((a) => (
                    <tr key={a.id}>
                      <td className="py-2.5 px-4 tabular-nums text-slate-600">
                        {fmtDateTime(a.createdAt)}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{a.candidateName || '—'}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {a.candidateEmail}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">{a.roleTitle}</div>
                        <div className="text-[11px] text-slate-500">{a.companyName}</div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{a.channel}</td>
                      <td className="py-2.5 px-3">
                        <span className="inline-flex px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                          {a.deliveryStatus}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {applications.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        Aucune candidature soumise.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 8. GOVERNANCE: ROLES, PERMISSIONS & GLOBAL PLATFORM SETTINGS      */}
      {/* ================================================================= */}
      {section === 'governance' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Admin Roles & Secondary Admins */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Administrateurs & Permissions RBAC
              </h3>
              <span className="text-[11px] text-slate-500">
                {me.isSuperAdmin ? 'Gestion complète (SUPER_ADMIN)' : 'Lecture seule'}
              </span>
            </div>

            <div className="space-y-3">
              {adminRoles.map((entry) => (
                <div
                  key={entry.email}
                  className="border border-slate-200 rounded-lg p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900">
                          {entry.email}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                            entry.role === 'SUPER_ADMIN'
                              ? 'bg-slate-900 text-white'
                              : 'bg-blue-50 text-blue-700 border border-blue-200'
                          }`}
                        >
                          {entry.role}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">{entry.note}</p>
                    </div>

                    {me.isSuperAdmin && entry.removable && (
                      <button
                        type="button"
                        onClick={() => handleRevokeAdmin(entry.email)}
                        className="p-1.5 rounded-md text-red-600 hover:bg-red-50 cursor-pointer"
                        title="Révoquer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  {!entry.isPrimarySuperAdmin && entry.role !== 'SUPER_ADMIN' && me.isSuperAdmin && (
                    <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-100">
                      {availablePerms.map((perm) => (
                        <label
                          key={perm}
                          className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={entry.permissions.includes(perm)}
                            onChange={() => void handleToggleAdminPermission(entry, perm)}
                            className="accent-blue-600"
                          />
                          <span className="truncate">{PERMISSION_LABELS[perm] || perm}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {me.isSuperAdmin && (
              <form
                onSubmit={handleAddAdmin}
                className="pt-4 border-t border-slate-200 space-y-3"
              >
                <p className="text-xs font-semibold text-slate-900">
                  Ajouter un administrateur secondaire
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="email"
                    required
                    value={newAdminForm.email}
                    onChange={(e) => setNewAdminForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="email@domaine.com"
                    className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                  <input
                    type="text"
                    value={newAdminForm.note}
                    onChange={(e) => setNewAdminForm((f) => ({ ...f, note: e.target.value }))}
                    placeholder="Fonction / note interne"
                    className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {availablePerms
                    .filter((p) => p !== 'admins.manage')
                    .map((perm) => (
                      <label
                        key={perm}
                        className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={newAdminForm.permissions.includes(perm)}
                          onChange={(e) =>
                            setNewAdminForm((f) => ({
                              ...f,
                              permissions: e.target.checked
                                ? [...f.permissions, perm]
                                : f.permissions.filter((p) => p !== perm),
                            }))
                          }
                          className="accent-blue-600"
                        />
                        <span className="truncate">{PERMISSION_LABELS[perm] || perm}</span>
                      </label>
                    ))}
                </div>
                <button
                  type="submit"
                  disabled={addingAdmin}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {addingAdmin ? 'Ajout…' : 'Ajouter administrateur'}
                </button>
              </form>
            )}
          </div>

          {/* Global Platform Settings */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Paramètres globaux JOBFOUNDS</h3>
            {platformSettings && (
              <div className="space-y-3 text-xs">
                {[
                  { key: 'allowNewSignups', label: 'Autoriser les nouvelles inscriptions' },
                  { key: 'allowRecruiterSignups', label: 'Autoriser les inscriptions recruteurs' },
                  {
                    key: 'requireEmailVerification',
                    label: 'Exiger la vérification e-mail obligatoire',
                  },
                  {
                    key: 'enableAutoApplyGlobally',
                    label: 'Activer les candidatures automatiques globalement',
                  },
                  {
                    key: 'enableAiFeaturesGlobally',
                    label: 'Activer les fonctionnalités IA globalement',
                  },
                  {
                    key: 'requireAdminStepUp2fa',
                    label: 'Exiger la 2FA par e-mail pour toute action Super Admin sensible',
                  },
                  { key: 'maintenanceMode', label: 'Mode maintenance plateforme' },
                ].map((item) => (
                  <label
                    key={item.key}
                    className="flex items-center justify-between py-1.5 border-b border-slate-100 cursor-pointer"
                  >
                    <span className="text-slate-700 font-medium">{item.label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean((platformSettings as any)[item.key])}
                      onChange={(e) =>
                        setPlatformSettings((prev) =>
                          prev ? { ...prev, [item.key]: e.target.checked } : prev
                        )
                      }
                      className="w-4 h-4 accent-blue-600"
                    />
                  </label>
                ))}

                <label className="block space-y-1 pt-2">
                  <span className="text-slate-600 font-medium">
                    Durée par défaut des attributions gratuites (jours)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={platformSettings.defaultComplimentaryDays}
                    onChange={(e) =>
                      setPlatformSettings((prev) =>
                        prev
                          ? { ...prev, defaultComplimentaryDays: Number(e.target.value) || 30 }
                          : prev
                      )
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-slate-600 font-medium">Email de support</span>
                  <input
                    type="email"
                    value={platformSettings.supportEmail}
                    onChange={(e) =>
                      setPlatformSettings((prev) =>
                        prev ? { ...prev, supportEmail: e.target.value } : prev
                      )
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-slate-600 font-medium">Bannière d’annonce globale</span>
                  <input
                    type="text"
                    value={platformSettings.announcementBanner}
                    onChange={(e) =>
                      setPlatformSettings((prev) =>
                        prev ? { ...prev, announcementBanner: e.target.value } : prev
                      )
                    }
                    placeholder="Optionnel — message affiché aux utilisateurs"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </label>

                <div className="pt-2 flex items-center justify-between">
                  <span className="text-[11px] text-slate-400">
                    Dernière mise à jour : {fmtDateTime(platformSettings.updatedAt)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleSaveSettings()}
                    disabled={savingSettings}
                    className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    {savingSettings ? 'Enregistrement…' : 'Enregistrer les paramètres'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 9. AUDIT LOGS TAB (ACTOR, ACTION, TARGET, OLD -> NEW, IP, DATE)   */}
      {/* ================================================================= */}
      {section === 'audit' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap gap-2">
            <input
              type="text"
              value={auditActionFilter}
              onChange={(e) => setAuditActionFilter(e.target.value)}
              placeholder="Filtrer par action (ex: subscription, user, quota)"
              className="flex-1 min-w-[200px] px-3 py-2 text-xs border border-slate-200 rounded-lg"
            />
            <input
              type="text"
              value={auditActorFilter}
              onChange={(e) => setAuditActorFilter(e.target.value)}
              placeholder="Filtrer par administrateur (email)"
              className="w-56 px-3 py-2 text-xs border border-slate-200 rounded-lg"
            />
            <select
              value={auditTargetTypeFilter}
              onChange={(e) => setAuditTargetTypeFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="all">Toutes cibles</option>
              <option value="subscription">Abonnements</option>
              <option value="promo_code">Codes promotionnels</option>
              <option value="user_account">Comptes utilisateurs</option>
              <option value="plan_quota">Quotas</option>
              <option value="admin_role">Rôles Admin</option>
              <option value="platform_settings">Paramètres</option>
            </select>
            <button
              type="button"
              onClick={() => void loadSectionData('audit')}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white cursor-pointer"
            >
              Filtrer
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-3 px-4">Date & Heure</th>
                    <th className="py-3 px-3">Administrateur</th>
                    <th className="py-3 px-3">Action</th>
                    <th className="py-3 px-3">Cible</th>
                    <th className="py-3 px-3">Ancienne → Nouvelle valeur</th>
                    <th className="py-3 px-4">IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="align-top">
                      <td className="py-3 px-4 whitespace-nowrap tabular-nums text-slate-600">
                        {fmtDateTime(log.createdAt)}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-medium text-slate-900">
                          {log.actorEmail || log.actorUid}
                        </div>
                        <div className="text-[10px] text-slate-500 uppercase">{log.actorRole}</div>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] font-semibold text-slate-800">
                        {log.action}
                      </td>
                      <td className="py-3 px-3">
                        <div className="text-slate-700">{log.targetType}</div>
                        <div className="font-mono text-[11px] text-slate-500 truncate max-w-[160px]">
                          {log.targetId || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-3 max-w-md">
                        {log.oldValue || log.newValue ? (
                          <div className="space-y-1 text-[11px] font-mono">
                            {log.oldValue && (
                              <div className="bg-red-50 text-red-800 px-2 py-1 rounded break-all">
                                Avant : {JSON.stringify(log.oldValue)}
                              </div>
                            )}
                            {log.newValue && (
                              <div className="bg-emerald-50 text-emerald-800 px-2 py-1 rounded break-all">
                                Après : {JSON.stringify(log.newValue)}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="text-[11px] text-slate-500 font-mono break-all">
                            {Object.keys(log.details || {}).length > 0
                              ? JSON.stringify(log.details)
                              : '—'}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {log.ipAddress || '—'}
                      </td>
                    </tr>
                  ))}
                  {auditLogs.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        Aucune entrée dans le journal d’audit.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 10. NEWSLETTER SUBSCRIBERS TAB (LIST + SAFE CSV EXPORT)           */}
      {/* ================================================================= */}
      {section === 'newsletter' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={newsletterSearch}
                  onChange={(e) => setNewsletterSearch(e.target.value)}
                  placeholder="Rechercher par email, pays, ville, appareil ou source…"
                  className="w-full pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <select
                value={newsletterLangFilter}
                onChange={(e) => setNewsletterLangFilter(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">Toutes langues</option>
                <option value="fr">FR</option>
                <option value="en">EN</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-600 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 tabular-nums">
                {filteredNewsletterSubscribers.length} / {newsletterSubscribers.length} inscrit(s)
              </span>
              <button
                type="button"
                onClick={() => void loadSectionData('newsletter')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Actualiser
              </button>
              <button
                type="button"
                disabled={filteredNewsletterSubscribers.length === 0}
                onClick={handleExportNewsletterCsv}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white disabled:opacity-45 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Exporter CSV
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-3 px-4">Adresse e-mail</th>
                    <th className="py-3 px-3">Pays & Ville</th>
                    <th className="py-3 px-3">Appareil & Navigateur</th>
                    <th className="py-3 px-3">Langue</th>
                    <th className="py-3 px-3">Source</th>
                    <th className="py-3 px-3">Date d’inscription</th>
                    <th className="py-3 px-4 text-right">Contact</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredNewsletterSubscribers.map((sub) => {
                    const isMobile = sub.deviceType === 'Android' || sub.deviceType === 'iOS';
                    const DeviceIcon = isMobile
                      ? Smartphone
                      : sub.deviceType === 'Desktop'
                        ? Laptop
                        : Monitor;
                    return (
                    <tr key={sub.email} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-medium text-slate-900">{sub.email}</td>
                      <td className="py-3 px-3 text-slate-700">
                        <div className="font-medium">
                          {sub.country || '—'}
                          {sub.countryCode ? (
                            <span className="ml-1 text-[10px] font-mono text-slate-500">
                              ({sub.countryCode})
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[11px] text-slate-500">{sub.city || ''}</div>
                      </td>
                      <td className="py-3 px-3 text-slate-700">
                        {sub.deviceLabel || sub.deviceType ? (
                          <div>
                            <div className="inline-flex items-center gap-1 font-medium text-slate-800">
                              <DeviceIcon className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                              <span>{sub.deviceLabel || sub.deviceType}</span>
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {[sub.osName, sub.browserName].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 uppercase font-mono text-[11px] text-slate-600">
                        {sub.lang || 'fr'}
                      </td>
                      <td className="py-3 px-3 text-slate-600">{sub.source || 'homepage'}</td>
                      <td className="py-3 px-3 text-slate-600 tabular-nums whitespace-nowrap">
                        {fmtDateTime(sub.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <a
                          href={`mailto:${encodeURIComponent(sub.email)}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-100 font-medium"
                        >
                          <Mail className="w-3 h-3" />
                          Écrire
                        </a>
                      </td>
                    </tr>
                    );
                  })}
                  {filteredNewsletterSubscribers.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        Aucun abonné newsletter enregistré pour le moment.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* USER DOSSIER MODAL / DRAWER                                       */}
      {/* ================================================================= */}
      {selectedUserUid && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex justify-end">
          <div className="w-full max-w-2xl bg-white h-full overflow-y-auto p-6 space-y-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Fiche utilisateur détaillée
                </h3>
                <p className="text-xs font-mono text-slate-500">{selectedUserUid}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedUserUid(null);
                  setUserDossier(null);
                }}
                className="p-2 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {dossierLoading || !userDossier ? (
              <div className="py-12 flex justify-center">
                <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
              </div>
            ) : (
              <div className="space-y-6 text-xs">
                {/* Identity & Quick Moderation */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-slate-900">
                        {userDossier.user.fullName} ({userDossier.user.email})
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Rôle : {userDossier.platformAdminRole} · Statut : {userDossier.user.moderationStatus}
                      </div>
                    </div>
                    {!userDossier.isPrimarySuperAdmin && (
                      <div className="flex flex-wrap gap-1.5">
                        {userDossier.user.moderationStatus !== 'approved' ? (
                          <button
                            type="button"
                            onClick={() =>
                              handleModerateUser(
                                userDossier.user.uid,
                                userDossier.user.email,
                                'approved'
                              )
                            }
                            className="px-2.5 py-1.5 rounded-md bg-emerald-600 text-white font-semibold cursor-pointer"
                          >
                            Réactiver
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              handleModerateUser(
                                userDossier.user.uid,
                                userDossier.user.email,
                                'suspended'
                              )
                            }
                            className="px-2.5 py-1.5 rounded-md bg-red-600 text-white font-semibold cursor-pointer"
                          >
                            Suspendre
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            handleModerateUser(
                              userDossier.user.uid,
                              userDossier.user.email,
                              'rejected'
                            )
                          }
                          className="px-2.5 py-1.5 rounded-md border border-red-200 bg-white text-red-700 font-semibold cursor-pointer"
                        >
                          Désactiver
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Subscription Summary + Quick Grant */}
                <div className="border border-slate-200 rounded-xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-slate-900">Abonnement actuel</h4>
                    <button
                      type="button"
                      onClick={() => openGrantModal(userDossier.user.email)}
                      className="px-2.5 py-1.5 rounded-md bg-blue-600 text-white font-semibold cursor-pointer"
                    >
                      Attribuer gratuitement / Modifier
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-slate-700">
                    <div>
                      Plan :{' '}
                      <span className="font-semibold">
                        {PLAN_LABELS[userDossier.subscription?.planId || 'free']}
                      </span>
                    </div>
                    <div>
                      Origine :{' '}
                      <span className="font-semibold">
                        {SOURCE_LABELS[userDossier.subscription?.billingSource || 'free']}
                      </span>
                    </div>
                    <div>Statut : {userDossier.subscription?.effectiveStatus || 'free'}</div>
                    <div>Expiration : {fmtDate(userDossier.subscription?.expiresAt)}</div>
                  </div>
                  {userDossier.subscription?.grantReason && (
                    <p className="text-[11px] text-slate-500">
                      Motif ({userDossier.subscription.grantedBy}) :{' '}
                      {userDossier.subscription.grantReason}
                    </p>
                  )}
                </div>

                {/* Legal Profile Edit */}
                <div className="border border-slate-200 rounded-xl p-4 space-y-3">
                  <h4 className="font-bold text-slate-900">Informations du compte</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-slate-600">Nom complet</span>
                      <input
                        type="text"
                        value={editUserForm.fullName}
                        onChange={(e) =>
                          setEditUserForm((f) => ({ ...f, fullName: e.target.value }))
                        }
                        className="w-full px-3 py-1.5 border border-slate-200 rounded-lg"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600">Type de compte</span>
                      <select
                        value={editUserForm.accountRole}
                        onChange={(e) =>
                          setEditUserForm((f) => ({
                            ...f,
                            accountRole: e.target.value as 'candidate' | 'recruiter',
                          }))
                        }
                        className="w-full px-3 py-1.5 border border-slate-200 rounded-lg bg-white"
                      >
                        <option value="candidate">Candidat</option>
                        <option value="recruiter">Recruteur / Entreprise</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600">Entreprise</span>
                      <input
                        type="text"
                        value={editUserForm.companyName}
                        onChange={(e) =>
                          setEditUserForm((f) => ({ ...f, companyName: e.target.value }))
                        }
                        className="w-full px-3 py-1.5 border border-slate-200 rounded-lg"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600">Site web entreprise</span>
                      <input
                        type="text"
                        value={editUserForm.companyWebsite}
                        onChange={(e) =>
                          setEditUserForm((f) => ({ ...f, companyWebsite: e.target.value }))
                        }
                        className="w-full px-3 py-1.5 border border-slate-200 rounded-lg"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSaveUserEdit()}
                    disabled={savingUserEdit}
                    className="px-3.5 py-2 rounded-lg bg-slate-900 text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {savingUserEdit ? 'Enregistrement…' : 'Enregistrer les modifications'}
                  </button>
                </div>

                {/* Geographic, Device & Security Details (Never exposes passwords) */}
                <div className="border border-slate-200 rounded-xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-bold text-slate-900">Appareil & Provenance géographique</h4>
                    <span className="text-[10px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                      Mot de passe chiffré · jamais visible
                    </span>
                  </div>
                  {userDossier.geo ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-700">
                      <div>
                        Appareil inscription :{' '}
                        <span className="font-semibold text-slate-900">
                          {userDossier.geo.signupDeviceLabel || userDossier.geo.signupDeviceType || '—'}
                        </span>
                        {(userDossier.geo.signupOs || userDossier.geo.signupBrowser) && (
                          <span className="text-[11px] text-slate-500">
                            {' '}({[userDossier.geo.signupOs, userDossier.geo.signupBrowser].filter(Boolean).join(' · ')})
                          </span>
                        )}
                      </div>
                      <div>
                        Dernier appareil :{' '}
                        <span className="font-semibold text-slate-900">
                          {userDossier.geo.lastDeviceLabel || userDossier.geo.lastDeviceType || '—'}
                        </span>
                        {(userDossier.geo.lastOs || userDossier.geo.lastBrowser) && (
                          <span className="text-[11px] text-slate-500">
                            {' '}({[userDossier.geo.lastOs, userDossier.geo.lastBrowser].filter(Boolean).join(' · ')})
                          </span>
                        )}
                      </div>
                      <div>Pays d’inscription : <span className="font-semibold">{userDossier.geo.signupCountry || '—'}</span></div>
                      <div>Ville / Région : {[userDossier.geo.signupCity, userDossier.geo.signupRegion].filter(Boolean).join(', ') || '—'}</div>
                      <div>Fuseau horaire : {userDossier.geo.signupTimezone || '—'}</div>
                      <div>Dernière connexion : {fmtDateTime(userDossier.geo.lastLoginAt)}</div>
                      <div>
                        Connexion :{' '}
                        <span className="font-medium">
                          {userDossier.user?.provider === 'firebase' ? 'Google' : 'E-mail / Mot de passe'}
                        </span>
                      </div>
                      <div>
                        Pays dernière connexion :{' '}
                        <span className="font-semibold">
                          {userDossier.geo.lastLoginCountry || userDossier.geo.signupCountry || '—'}
                        </span>
                      </div>
                      {userDossier.geo.signupIp !== undefined && (
                        <div className="font-mono">IP inscription : {userDossier.geo.signupIp || '—'}</div>
                      )}
                      {userDossier.geo.lastLoginIp !== undefined && (
                        <div className="font-mono">IP dernière connexion : {userDossier.geo.lastLoginIp || '—'}</div>
                      )}
                      <div className="sm:col-span-2">
                        GPS consenti :{' '}
                        {userDossier.geo.gpsConsentGranted && userDossier.geo.gpsLat !== null
                          ? `${userDossier.geo.gpsLat.toFixed(5)}, ${userDossier.geo.gpsLng.toFixed(5)}`
                          : 'Non accordé par l’utilisateur'}
                      </div>
                    </div>
                  ) : (
                    <p className="text-slate-500">Aucune donnée d’appareil ou de provenance enregistrée.</p>
                  )}
                </div>

                {/* Recent Activity & Audit */}
                <div className="border border-slate-200 rounded-xl p-4 space-y-2">
                  <h4 className="font-bold text-slate-900">
                    Campagnes ({userDossier.campaigns?.length || 0}) · Candidatures ({userDossier.submissions?.length || 0}) · CV ({userDossier.cvs?.length || 0})
                  </h4>
                  {(userDossier.auditTrail || []).length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-slate-100">
                      <p className="font-semibold text-slate-700">Historique d’audit récent</p>
                      {userDossier.auditTrail.slice(0, 8).map((a: any) => (
                        <div key={a.id} className="text-[11px] text-slate-600 flex justify-between gap-2">
                          <span className="font-mono">{a.action}</span>
                          <span className="text-slate-400">{fmtDateTime(a.createdAt)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: GRANT COMPLIMENTARY SUBSCRIPTION (WITHOUT STRIPE PAYMENT)  */}
      {/* ================================================================= */}
      {grantModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleGrantSubscriptionSubmit}
            className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Attribuer un abonnement sans paiement
                </h3>
                <p className="text-xs text-slate-500">
                  Accès immédiat côté serveur · Aucune fausse transaction Stripe créée
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGrantModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Adresse e-mail de l’utilisateur *</span>
                <input
                  type="email"
                  required
                  list="superadmin-users-datalist"
                  value={grantForm.email}
                  onChange={(e) => setGrantForm((f) => ({ ...f, email: e.target.value }))}
                  placeholder="Rechercher ou saisir un email…"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
                <datalist id="superadmin-users-datalist">
                  {users.map((u) => (
                    <option key={u.uid} value={u.email}>
                      {u.fullName}
                    </option>
                  ))}
                </datalist>
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="font-semibold text-slate-700">Plan à attribuer *</span>
                  <select
                    value={grantForm.planId}
                    onChange={(e) => setGrantForm((f) => ({ ...f, planId: e.target.value as any }))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="candidate_premium">Premium (29,99 $/mois)</option>
                    <option value="candidate_starter">Professional (15 $/mois)</option>
                    <option value="free">Free</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="font-semibold text-slate-700">Type d’attribution *</span>
                  <select
                    value={grantForm.billingSource}
                    onChange={(e) =>
                      setGrantForm((f) => ({ ...f, billingSource: e.target.value as any }))
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="admin_granted">admin_granted (Offert Admin)</option>
                    <option value="complimentary">complimentary (Gratuit)</option>
                    <option value="manual_override">manual_override (Dérogation)</option>
                    <option value="promotional">promotional (Promotionnel)</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="font-semibold text-slate-700">Date de début</span>
                  <input
                    type="date"
                    value={grantForm.startedAt}
                    onChange={(e) => setGrantForm((f) => ({ ...f, startedAt: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="font-semibold text-slate-700">Mode d’expiration</span>
                  <select
                    value={grantForm.durationMode}
                    onChange={(e) =>
                      setGrantForm((f) => ({ ...f, durationMode: e.target.value as any }))
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="days">Durée en jours</option>
                    <option value="custom_date">Date d’expiration précise</option>
                  </select>
                </label>
              </div>

              {grantForm.durationMode === 'days' ? (
                <div className="space-y-1.5">
                  <span className="font-semibold text-slate-700 block">Durée (jours)</span>
                  <div className="flex flex-wrap gap-1.5">
                    {[7, 30, 90, 180, 365].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setGrantForm((f) => ({ ...f, durationDays: d }))}
                        className={`px-2.5 py-1 rounded-md border text-xs font-medium cursor-pointer ${
                          grantForm.durationDays === d
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200'
                        }`}
                      >
                        {d} jours
                      </button>
                    ))}
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      value={grantForm.durationDays}
                      onChange={(e) =>
                        setGrantForm((f) => ({ ...f, durationDays: Number(e.target.value) || 30 }))
                      }
                      className="w-24 px-2.5 py-1 border border-slate-200 rounded-md tabular-nums"
                    />
                  </div>
                </div>
              ) : (
                <label className="block space-y-1">
                  <span className="font-semibold text-slate-700">Date d’expiration *</span>
                  <input
                    type="date"
                    required
                    value={grantForm.expiresAt}
                    onChange={(e) => setGrantForm((f) => ({ ...f, expiresAt: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </label>
              )}

              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Justification obligatoire *</span>
                <textarea
                  required
                  rows={2}
                  value={grantForm.reason}
                  onChange={(e) => setGrantForm((f) => ({ ...f, reason: e.target.value }))}
                  placeholder="Ex: Partenaire stratégique, test VIP, geste commercial…"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </label>

              <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                Administrateur enregistré : <span className="font-mono font-semibold">{me.email}</span>. Cette attribution sera auditée et distinguée des paiements Stripe.
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setGrantModalOpen(false)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 text-slate-700 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={grantSubmitting}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                {grantSubmitting ? 'Attribution…' : 'Valider l’attribution gratuite'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: MODIFY SUBSCRIPTION (EXTEND / REDUCE / SUSPEND / REVOKE / QUOTAS) */}
      {/* ================================================================= */}
      {subActionTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubActionSubmit}
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Action abonnement : {subActionTarget.operation}
                </h3>
                <p className="text-[11px] font-mono text-slate-500">{subActionTarget.sub.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setSubActionTarget(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(subActionTarget.operation === 'extend' || subActionTarget.operation === 'reduce') && (
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Nombre de jours</span>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={subActionForm.deltaDays}
                  onChange={(e) =>
                    setSubActionForm((f) => ({ ...f, deltaDays: Number(e.target.value) || 30 }))
                  }
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </label>
            )}

            {subActionTarget.operation === 'update_quotas' && (
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  { key: 'monthlyManualApplications', label: 'Candidatures / mois' },
                  { key: 'monthlyAutoApplications', label: 'Auto-candidatures / mois' },
                  { key: 'maxActiveCampaigns', label: 'Campagnes max' },
                  { key: 'monthlyAiActions', label: 'Actions IA / mois' },
                ].map((q) => (
                  <label key={q.key} className="space-y-1">
                    <span className="text-[11px] text-slate-600">{q.label}</span>
                    <input
                      type="number"
                      min={-1}
                      placeholder="Défaut plan"
                      value={(subActionForm.customQuotas as any)[q.key] ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setSubActionForm((f) => {
                          const next = { ...f.customQuotas };
                          if (raw === '') delete (next as any)[q.key];
                          else (next as any)[q.key] = Number(raw);
                          return { ...f, customQuotas: next };
                        });
                      }}
                      className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg"
                    />
                  </label>
                ))}
              </div>
            )}

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Justification obligatoire *</span>
              <textarea
                required
                rows={2}
                value={subActionForm.reason}
                onChange={(e) => setSubActionForm((f) => ({ ...f, reason: e.target.value }))}
                placeholder="Motif enregistré dans le journal d’audit…"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSubActionTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 text-slate-700 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={subActionBusy}
                className={`px-4 py-2 rounded-lg font-semibold text-white cursor-pointer disabled:opacity-50 ${
                  subActionTarget.operation === 'revoke' || subActionTarget.operation === 'suspend'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-slate-900 hover:bg-slate-800'
                }`}
              >
                {subActionBusy ? 'Application…' : 'Confirmer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* CONFIRMATION MODAL FOR SENSITIVE / IRREVERSIBLE ACTIONS           */}
      {/* ================================================================= */}
      {confirmDialog && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl text-xs">
            <div className="flex items-start gap-3">
              <div
                className={`p-2 rounded-lg shrink-0 ${
                  confirmDialog.danger ? 'bg-red-50 text-red-600' : 'bg-blue-50 text-blue-600'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">{confirmDialog.title}</h3>
                <p className="text-slate-600 mt-1">{confirmDialog.message}</p>
              </div>
            </div>

            {confirmDialog.requireNote && (
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Motif de l’action</span>
                <input
                  type="text"
                  value={confirmNote}
                  onChange={(e) => setConfirmNote(e.target.value)}
                  placeholder="Raison enregistrée dans le journal d’audit…"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDialog(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 text-slate-700 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={async () => {
                  setConfirmBusy(true);
                  try {
                    await confirmDialog.onConfirm(confirmNote);
                    setConfirmDialog(null);
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Erreur exécution action.');
                  } finally {
                    setConfirmBusy(false);
                  }
                }}
                className={`px-4 py-2 rounded-lg font-semibold text-white cursor-pointer disabled:opacity-50 ${
                  confirmDialog.danger
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-slate-900 hover:bg-slate-800'
                }`}
              >
                {confirmBusy ? 'Traitement…' : confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Super Admin Step-Up 2FA Modal */}
      {twoFaModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-blue-600" />
                  Vérification 2FA Super Administrateur
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Compte : <span className="font-medium text-slate-800">{me.email}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTwoFaModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                me.stepUp2fa?.verified
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              {me.stepUp2fa?.verified ? (
                <p>
                  Session 2FA active jusqu’au{' '}
                  <span className="font-semibold">
                    {me.stepUp2fa.expiresAt
                      ? new Date(me.stepUp2fa.expiresAt).toLocaleString('fr-FR')
                      : '4 heures'}
                  </span>
                  .
                </p>
              ) : (
                <p>
                  Recevez un code à usage unique de 6 chiffres sur votre adresse e-mail vérifiée pour
                  activer une session 2FA de 4 heures.
                </p>
              )}
              {!me.stepUp2fa?.emailDeliveryConfigured && (
                <p className="mt-1.5 text-amber-800 font-medium">
                  Note : RESEND_API_KEY n’est pas encore configuré sur le serveur pour l’envoi des e-mails 2FA.
                </p>
              )}
            </div>

            {twoFaMessage && (
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
                {twoFaMessage}
              </div>
            )}
            {twoFaError && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                {twoFaError}
              </div>
            )}

            <div className="space-y-3">
              <button
                type="button"
                disabled={twoFaBusy}
                onClick={async () => {
                  setTwoFaBusy(true);
                  setTwoFaError(null);
                  setTwoFaMessage(null);
                  try {
                    const res = await sendSuperAdmin2faCode();
                    setTwoFaMessage(
                      `Code à 6 chiffres envoyé à ${res.maskedEmail} (valable 10 minutes).`
                    );
                  } catch (err) {
                    setTwoFaError(
                      err instanceof Error ? err.message : 'Échec d’envoi du code 2FA.'
                    );
                  } finally {
                    setTwoFaBusy(false);
                  }
                }}
                className="w-full py-2.5 px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {twoFaBusy ? 'Envoi en cours…' : 'Envoyer un code 2FA à 6 chiffres par e-mail'}
              </button>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={twoFaCodeInput}
                  onChange={(e) => setTwoFaCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Code à 6 chiffres"
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono tracking-widest text-center"
                />
                <button
                  type="button"
                  disabled={twoFaBusy || twoFaCodeInput.length !== 6}
                  onClick={async () => {
                    setTwoFaBusy(true);
                    setTwoFaError(null);
                    setTwoFaMessage(null);
                    try {
                      const res = await verifySuperAdmin2faCode(twoFaCodeInput);
                      setMe((prev) =>
                        prev
                          ? {
                              ...prev,
                              stepUp2fa: {
                                verified: res.stepUpVerified,
                                expiresAt: res.expiresAt,
                                requiredForSensitiveActions:
                                  prev.stepUp2fa?.requiredForSensitiveActions ?? false,
                                emailDeliveryConfigured:
                                  prev.stepUp2fa?.emailDeliveryConfigured ?? true,
                              },
                            }
                          : prev
                      );
                      setTwoFaCodeInput('');
                      setTwoFaMessage('Vérification 2FA validée pour 4 heures.');
                      notify('Session 2FA Super Admin vérifiée.');
                    } catch (err) {
                      setTwoFaError(err instanceof Error ? err.message : 'Code 2FA invalide.');
                    } finally {
                      setTwoFaBusy(false);
                    }
                  }}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  Vérifier
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              {me.stepUp2fa?.verified ? (
                <button
                  type="button"
                  disabled={twoFaBusy}
                  onClick={async () => {
                    setTwoFaBusy(true);
                    try {
                      await revokeSuperAdmin2faSession();
                      setMe((prev) =>
                        prev
                          ? {
                              ...prev,
                              stepUp2fa: {
                                verified: false,
                                expiresAt: null,
                                requiredForSensitiveActions:
                                  prev.stepUp2fa?.requiredForSensitiveActions ?? false,
                                emailDeliveryConfigured:
                                  prev.stepUp2fa?.emailDeliveryConfigured ?? false,
                              },
                            }
                          : prev
                      );
                      setTwoFaMessage('Session 2FA révoquée.');
                    } catch (err) {
                      setTwoFaError(err instanceof Error ? err.message : 'Erreur révocation 2FA.');
                    } finally {
                      setTwoFaBusy(false);
                    }
                  }}
                  className="text-xs font-medium text-red-600 hover:underline cursor-pointer"
                >
                  Révoquer la session 2FA
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setTwoFaModalOpen(false)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 cursor-pointer"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
