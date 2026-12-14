import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Cloud,
  CreditCard,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  Shield,
  Ticket,
  Trash2,
  X,
} from 'lucide-react';
import {
  AccountRole,
  CandidateProfile,
  CvDocument,
  Lang,
  TrackedApplication,
  WatchlistItem,
} from '../types';
import { L, SUPPORTED_LANGUAGES, t } from '../i18n';
import {
  type BillingStatusResponse,
  changeBillingPlan,
  createBillingCheckout,
  fetchBillingStatus,
  fetchUserGeoConsentApi,
  openBillingPortal,
  redeemPromoCodeApi,
  saveUserGeoConsentApi,
  syncBillingStatus,
} from '../utils/api';
import { safeExternalUrl } from '../utils/safeUrl';
import { PWAInstallButton } from './PWAInstallButton';

interface AccountPrivacyHubProps {
  lang: Lang;
  onChangeLang: (lang: Lang) => void;
  user: { uid: string; email: string; displayName: string } | null;
  accountRole: AccountRole;
  onChangeRole: (role: AccountRole) => void;
  discoverable: boolean;
  onToggleDiscoverable: (val: boolean) => void;
  gdprConsent: boolean;
  onToggleGdpr: (val: boolean) => void;
  companyName: string;
  companyWebsite: string;
  onSaveCompanyInfo: (name: string, website: string) => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onDeleteAllData: () => Promise<void>;
  onBillingUpdated?: (status: BillingStatusResponse) => void;
  onOpenCookiePrefs?: () => void;
  exportPayload: {
    profile: CandidateProfile;
    cvVersions: CvDocument[];
    applications: TrackedApplication[];
    watchlist: WatchlistItem[];
  };
}

export function AccountPrivacyHub({
  lang,
  onChangeLang,
  user,
  accountRole,
  onChangeRole,
  discoverable,
  onToggleDiscoverable,
  gdprConsent,
  onToggleGdpr,
  companyName,
  companyWebsite,
  onSaveCompanyInfo,
  onSignIn,
  onSignOut,
  onDeleteAllData,
  onBillingUpdated,
  onOpenCookiePrefs,
  exportPayload,
}: AccountPrivacyHubProps) {
  const tr = t(lang);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [billing, setBilling] = useState<BillingStatusResponse | null>(null);
  const [billingLoading, setBillingLoading] = useState(true);
  const [billingLoadError, setBillingLoadError] = useState<string | null>(null);
  const [billingActionId, setBillingActionId] = useState<string | null>(null);
  const [billingMsg, setBillingMsg] = useState<string | null>(null);
  const [pendingStripeLink, setPendingStripeLink] = useState<{
    url: string;
    label: string;
  } | null>(null);
  const [gpsConsent, setGpsConsent] = useState(false);
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsStatusMsg, setGpsStatusMsg] = useState<string | null>(null);
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [promoSubmitting, setPromoSubmitting] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [promoSuccess, setPromoSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!user?.uid) return;
    fetchUserGeoConsentApi()
      .then((res) => {
        setGpsConsent(Boolean(res.gpsConsentGranted));
        if (res.gpsConsentGranted && res.gpsLat !== null && res.gpsLng !== null) {
          setGpsCoords({ lat: res.gpsLat, lng: res.gpsLng });
        } else {
          setGpsCoords(null);
        }
      })
      .catch(() => {});
  }, [user?.uid]);

  const handleToggleExplicitGpsConsent = async (enable: boolean) => {
    if (!user) return;
    setGpsStatusMsg(null);
    if (!enable) {
      setGpsBusy(true);
      try {
        await saveUserGeoConsentApi({ consentGranted: false, lat: null, lng: null });
        setGpsConsent(false);
        setGpsCoords(null);
        setGpsStatusMsg(
          L(
            lang,
            'Consentement GPS révoqué et coordonnées effacées.',
            'GPS consent revoked and coordinates erased.'
          )
        );
      } catch {
        setGpsStatusMsg(
          L(lang, 'Impossible de mettre à jour votre préférence.', 'Failed to update preference.')
        );
      } finally {
        setGpsBusy(false);
      }
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatusMsg(
        L(
          lang,
          'La géolocalisation n’est pas disponible sur ce navigateur.',
          'Geolocation is not supported by this browser.'
        )
      );
      return;
    }

    setGpsBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const saved = await saveUserGeoConsentApi({
            consentGranted: true,
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracyM: pos.coords.accuracy,
          });
          setGpsConsent(saved.gpsConsentGranted);
          if (saved.gpsLat !== null && saved.gpsLng !== null) {
            setGpsCoords({ lat: saved.gpsLat, lng: saved.gpsLng });
          }
          setGpsStatusMsg(
            L(
              lang,
              'Position GPS enregistrée avec votre consentement explicite.',
              'GPS coordinates saved with your explicit consent.'
            )
          );
        } catch {
          setGpsStatusMsg(
            L(lang, 'Erreur lors de l’enregistrement GPS.', 'Error saving GPS consent.')
          );
        } finally {
          setGpsBusy(false);
        }
      },
      () => {
        setGpsBusy(false);
        setGpsStatusMsg(
          L(
            lang,
            'Autorisation GPS refusée par le navigateur. Aucune coordonnée collectée.',
            'Browser geolocation permission denied. No coordinates collected.'
          )
        );
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
    );
  };

  const openStripeUrlSafely = (rawUrl: string, label: string) => {
    const safeUrl = safeExternalUrl(rawUrl);
    if (!safeUrl) {
      setBillingMsg(
        L(lang, 'Lien de paiement Stripe invalide.', 'Invalid Stripe checkout URL.')
      );
      return;
    }
    try {
      const host = new URL(safeUrl).hostname.toLowerCase();
      if (!host.endsWith('.stripe.com') && host !== 'stripe.com') {
        setBillingMsg(
          L(lang, 'Lien de paiement non autorisé.', 'Untrusted checkout URL.')
        );
        return;
      }
    } catch {
      return;
    }

    setPendingStripeLink({ url: safeUrl, label });

    let inIframe = false;
    try {
      inIframe = window.self !== window.top;
    } catch {
      inIframe = true;
    }

    if (inIframe) {
      const link = document.createElement('a');
      link.href = safeUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setBillingMsg(
        L(
          lang,
          'La page sécurisée Stripe a été ouverte dans un nouvel onglet. Si elle ne s’est pas ouverte, cliquez sur le bouton ci-dessous.',
          'The secure Stripe page opened in a new tab. If it did not open, click the button below.'
        )
      );
    } else {
      window.location.assign(safeUrl);
    }
  };

  const reloadBilling = async () => {
    setBillingLoadError(null);
    const res = await fetchBillingStatus();
    setBilling(res);
    onBillingUpdated?.(res);
    return res;
  };

  const handleRedeemPromoCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setPromoError(null);
    setPromoSuccess(null);

    if (!user) {
      onSignIn();
      return;
    }

    const cleaned = promoCodeInput.trim().toUpperCase();
    if (!cleaned) {
      setPromoError(
        L(
          lang,
          'Veuillez saisir votre code promotionnel avant de valider.',
          'Please enter your promotional code before submitting.'
        )
      );
      return;
    }

    setPromoSubmitting(true);
    try {
      const res = await redeemPromoCodeApi(cleaned);
      setPromoCodeInput('');
      setPromoSuccess(
        L(
          lang,
          `Code ${res.code} validé ! Votre abonnement ${res.planName} (Promotionnel) est actif immédiatement, sans carte bancaire ni paiement Stripe.`,
          `Code ${res.code} redeemed! Your ${res.planName} (Promotional) plan is active immediately, with no credit card or Stripe payment required.`
        )
      );
      await reloadBilling();
    } catch (err) {
      setPromoError(
        err instanceof Error
          ? err.message
          : L(
              lang,
              'Impossible de valider ce code promotionnel.',
              'Unable to redeem this promotional code.'
            )
      );
    } finally {
      setPromoSubmitting(false);
    }
  };

  useEffect(() => {
    let active = true;
    setBillingLoading(true);
    setBillingLoadError(null);

    const loadWithRetry = async () => {
      try {
        return await fetchBillingStatus();
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 650));
        return await fetchBillingStatus();
      }
    };

    loadWithRetry()
      .then((res) => {
        if (active) {
          setBilling(res);
          onBillingUpdated?.(res);
        }
      })
      .catch((err) => {
        if (active) {
          setBilling(null);
          setBillingLoadError(
            err instanceof Error
              ? err.message
              : L(
                  lang,
                  'Impossible de vérifier le statut Stripe pour le moment.',
                  'Unable to load Stripe billing status right now.'
                )
          );
        }
      })
      .finally(() => {
        if (active) setBillingLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.uid]);

  const handleStartCheckout = async (planId: 'candidate_starter' | 'candidate_premium') => {
    if (!user) {
      onSignIn();
      return;
    }
    setBillingActionId(planId);
    setBillingMsg(null);
    try {
      // If candidate already has an active Stripe subscription, switch plan directly with proration
      const sub = billing?.subscription;
      const canSwitchDirectly =
        (planId === 'candidate_starter' || planId === 'candidate_premium') &&
        sub?.stripeSubscriptionId &&
        (sub.status === 'active' || sub.status === 'trialing') &&
        (sub.planId === 'candidate_starter' || sub.planId === 'candidate_premium') &&
        sub.planId !== planId;

      if (canSwitchDirectly) {
        await changeBillingPlan(planId);
        await reloadBilling();
        setBillingMsg(
          L(
            lang,
            'Votre changement d’abonnement a bien été appliqué via Stripe.',
            'Your subscription plan change has been applied via Stripe.'
          )
        );
        return;
      }

      const res = await createBillingCheckout(planId);
      openStripeUrlSafely(
        res.url,
        L(lang, 'Ouvrir le paiement sécurisé Stripe', 'Open Secure Stripe Checkout')
      );
    } catch (err) {
      setBillingMsg(
        err instanceof Error
          ? err.message
          : L(lang, 'Paiement indisponible pour le moment.', 'Checkout unavailable right now.')
      );
    } finally {
      setBillingActionId(null);
    }
  };

  const handleSyncSubscription = async () => {
    if (!user) return;
    setBillingActionId('sync');
    setBillingMsg(null);
    try {
      const result = await syncBillingStatus();
      await reloadBilling();
      setBillingMsg(
        result.synced
          ? L(
              lang,
              'Abonnement synchronisé et activé avec Stripe.',
              'Subscription synced and activated with Stripe.'
            )
          : L(
              lang,
              'Aucun abonnement actif détecté pour le moment sur Stripe.',
              'No active Stripe subscription detected yet.'
            )
      );
    } catch (err) {
      setBillingMsg(
        err instanceof Error
          ? err.message
          : L(lang, 'Synchronisation impossible pour le moment.', 'Sync unavailable right now.')
      );
    } finally {
      setBillingActionId(null);
    }
  };

  const handleOpenPortal = async () => {
    setBillingActionId('portal');
    setBillingMsg(null);
    try {
      const res = await openBillingPortal();
      openStripeUrlSafely(
        res.url,
        L(lang, 'Ouvrir mon portail Stripe', 'Open Stripe Billing Portal')
      );
    } catch (err) {
      setBillingMsg(
        err instanceof Error
          ? err.message
          : L(lang, 'Portail indisponible pour le moment.', 'Billing portal unavailable right now.')
      );
    } finally {
      setBillingActionId(null);
    }
  };

  const handleExportGdprJson = () => {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            platform: 'JOBFOUNDS',
            account: user ? { email: user.email, displayName: user.displayName, accountRole } : 'Local Session',
            ...exportPayload,
          },
          null,
          2
        ),
      ],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `JOB_FONDS_Personal_Data_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      await onDeleteAllData();
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-jf-border rounded-xl p-6 space-y-2">
        <h1 className="font-display text-2xl font-semibold text-jf-navy">
          {L(
            lang,
            'Compte Cloud, Confidentialité RGPD, Langues & Application Mobile (PWA)',
            'Cloud Account, GDPR Privacy, Languages & Mobile PWA'
          )}
        </h1>
        <p className="text-sm text-slate-600">
          {L(
            lang,
            'Synchronisez vos CV, candidatures et alertes sur tous vos appareils via Firebase, gérez votre visibilité recruteur sans exposition de données personnelles, et installez JOBFOUNDS sur mobile ou ordinateur.',
            'Sync CVs, applications, and alerts across devices with Firebase, manage PII-safe recruiter visibility, and install JOBFOUNDS as a PWA.'
          )}
        </p>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Cloud Authentication & Role */}
        <section className="bg-white border border-jf-border rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div className="inline-flex items-center gap-2 text-sm font-semibold text-jf-navy">
              <Cloud className="w-4 h-4 text-jf-blue" />
              <span>{L(lang, 'Synchronisation Cloud Firebase', 'Firebase Cloud Sync')}</span>
            </div>
            <span className="text-xs font-medium text-slate-500">
              {user ? tr.common.cloudSynced : tr.common.localMode}
            </span>
          </div>

          {user ? (
            <div className="space-y-4">
              <div className="space-y-0.5">
                <div className="text-sm font-semibold text-jf-navy">{user.displayName}</div>
                <div className="text-xs text-slate-500">{user.email}</div>
              </div>

              <button
                type="button"
                onClick={onSignOut}
                className="px-4 py-2 text-xs font-medium text-jf-dark border border-jf-border hover:bg-jf-ice rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{tr.common.signOut}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-slate-600 leading-relaxed">
                {L(
                  lang,
                  'Connectez-vous avec Google pour sauvegarder automatiquement votre profil, vos versions de CV, vos candidatures, vos alertes de veille et accéder à la messagerie directe.',
                  'Sign in with Google to automatically sync your profile, CV versions, applications, watchlist alerts, and direct recruiter messaging.'
                )}
              </p>
              <button
                type="button"
                onClick={onSignIn}
                className="px-4 py-2.5 text-sm font-medium text-white bg-jf-blue hover:bg-jf-blue-hover rounded-lg inline-flex items-center gap-2"
              >
                <LogIn className="w-4 h-4" />
                <span>{tr.common.signInGoogle}</span>
              </button>
            </div>
          )}
        </section>

        {/* Languages & Installable PWA */}
        <section className="bg-white border border-jf-border rounded-xl p-6 space-y-5">
          <div className="inline-flex items-center gap-2 text-sm font-semibold text-jf-navy pb-4 border-b border-slate-100 w-full">
            <Globe className="w-4 h-4 text-jf-blue" />
            <span>
              {L(
                lang,
                'Langue internationale (6 langues + RTL arabe)',
                'Global Language (6 Languages + Arabic RTL)'
              )}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {SUPPORTED_LANGUAGES.map((l) => (
              <button
                key={l.code}
                type="button"
                onClick={() => onChangeLang(l.code)}
                className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors text-left ${
                  lang === l.code
                    ? 'bg-jf-soft border-jf-sky text-jf-navy font-semibold'
                    : 'bg-white border-jf-border text-slate-700 hover:bg-jf-ice'
                }`}
              >
                <span className="font-mono font-semibold mr-1.5">{l.label}</span>
                <span>{l.native}</span>
              </button>
            ))}
          </div>

          <div className="pt-4 border-t border-slate-100 space-y-2">
            <div className="text-xs font-semibold text-slate-800">
              {lang === 'fr' ? 'Application Web Progressive (PWA)' : 'Progressive Web App (PWA)'}
            </div>
            <p className="text-xs text-slate-500">
              {lang === 'fr'
                ? 'Installez JOBFOUNDS sur votre écran d’accueil mobile ou bureau avec mode hors ligne.'
                : 'Install JOBFOUNDS directly on mobile or desktop home screen with offline support.'}
            </p>
            <div className="max-w-xs pt-1">
              <PWAInstallButton lang={lang} />
            </div>
          </div>
        </section>

        {/* GDPR & Privacy Controls */}
        <section className="lg:col-span-2 bg-white border border-jf-border rounded-xl p-6 space-y-5">
          <div className="inline-flex items-center gap-2 text-sm font-semibold text-jf-navy pb-4 border-b border-slate-100 w-full">
            <Shield className="w-4 h-4 text-jf-blue" />
            <span>
              {L(
                lang,
                'Contrôle de confidentialité, visibilité & droits RGPD',
                'Privacy Controls, Recruiter Discovery & GDPR Rights'
              )}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={discoverable}
                disabled={!user}
                onChange={(e) => onToggleDiscoverable(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-slate-300 text-jf-blue focus:ring-jf-blue"
              />
              <span className="space-y-0.5">
                <span className="text-sm font-medium text-slate-900 block">
                  {lang === 'fr'
                    ? 'Rendre mon profil visible dans l’annuaire recruteurs (opt-in)'
                    : 'Allow verified recruiters to discover my profile (opt-in)'}
                </span>
                <span className="text-xs text-slate-500 block leading-relaxed">
                  {lang === 'fr'
                    ? 'Isolation stricte des données : seuls votre titre, années d’expérience, compétences et pays souhaités sont partagés. Votre e-mail et téléphone ne sont jamais exposés.'
                    : 'Strict PII isolation: only your headline, years of experience, skills, and target countries are listed. Email and phone are never exposed.'}
                </span>
              </span>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={gdprConsent}
                onChange={(e) => onToggleGdpr(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
              />
              <span className="space-y-0.5">
                <span className="text-sm font-medium text-slate-900 block">
                  {lang === 'fr'
                    ? 'Consentement au traitement de mes candidatures (RGPD)'
                    : 'Consent to application data processing (GDPR)'}
                </span>
                <span className="text-xs text-slate-500 block leading-relaxed">
                  {lang === 'fr'
                    ? 'Vous gardez la propriété intégrale de vos CV et données, exportables ou supprimables à tout moment.'
                    : 'You retain full ownership of all resumes and career data, exportable or erasable at any time.'}
                </span>
              </span>
            </label>

            <div className="md:col-span-2 pt-3 border-t border-slate-100 flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-0.5 max-w-xl">
                <div className="text-sm font-medium text-slate-900">
                  {L(
                    lang,
                    'Partage facultatif de position GPS précise (consentement explicite)',
                    'Optional precise GPS location sharing (explicit opt-in)'
                  )}
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {L(
                    lang,
                    'Désactivé par défaut. JOBFOUNDS n’active jamais la géolocalisation GPS en arrière-plan sans votre accord explicite. Vous pouvez révoquer et effacer vos coordonnées à tout moment.',
                    'Disabled by default. JOBFOUNDS never collects background GPS without explicit consent. You can revoke and erase your coordinates anytime.'
                  )}
                </p>
                {gpsCoords && (
                  <p className="text-[11px] font-mono text-emerald-700">
                    GPS actif : {gpsCoords.lat.toFixed(4)}, {gpsCoords.lng.toFixed(4)}
                  </p>
                )}
                {gpsStatusMsg && <p className="text-xs text-jf-blue font-medium">{gpsStatusMsg}</p>}
              </div>
              <button
                type="button"
                disabled={!user || gpsBusy}
                onClick={() => void handleToggleExplicitGpsConsent(!gpsConsent)}
                className={`px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer disabled:opacity-50 ${
                  gpsConsent
                    ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                    : 'border-jf-border bg-white text-jf-navy hover:bg-jf-ice'
                }`}
              >
                {gpsBusy
                  ? L(lang, 'Traitement…', 'Processing…')
                  : gpsConsent
                    ? L(lang, 'Révoquer et effacer mon GPS', 'Revoke & erase GPS')
                    : L(lang, 'Partager ma position GPS', 'Share precise GPS')}
              </button>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleExportGdprJson}
                className="px-4 py-2 text-xs font-medium text-jf-dark bg-jf-ice hover:bg-jf-soft rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {L(
                    lang,
                    'Exporter toutes mes données (JSON RGPD)',
                    'Export All Personal Data (GDPR JSON)'
                  )}
                </span>
              </button>

              {onOpenCookiePrefs && (
                <button
                  type="button"
                  onClick={onOpenCookiePrefs}
                  className="px-4 py-2 text-xs font-medium text-jf-navy bg-white hover:bg-jf-ice border border-jf-border rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Shield className="w-3.5 h-3.5 text-jf-blue" />
                  <span>{L(lang, 'Gérer mes cookies', 'Cookie Preferences')}</span>
                </button>
              )}
            </div>

            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="px-4 py-2 text-xs font-medium text-jf-navy bg-jf-soft/75 hover:bg-jf-soft border border-jf-dark/30 rounded-lg inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {L(lang, 'Supprimer mes données personnelles', 'Erase My Personal Data')}
                </span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-jf-navy">
                  {L(lang, 'Confirmer la suppression définitive ?', 'Confirm permanent erasure?')}
                </span>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleConfirmDelete}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-jf-navy hover:bg-jf-dark rounded-lg"
                >
                  {L(lang, 'Supprimer', 'Confirm Erase')}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-jf-navy"
                >
                  {L(lang, 'Annuler', 'Cancel')}
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Subscriptions & Stripe Billing */}
        <section className="lg:col-span-2 bg-white border border-jf-border rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div className="inline-flex items-center gap-2 text-sm font-semibold text-jf-navy">
              <CreditCard className="w-4 h-4 text-jf-blue" />
              <span>{L(lang, 'Abonnements & Facturation Stripe', 'Subscriptions & Stripe Billing')}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {user && billing?.stripeConfigured && (
                <button
                  type="button"
                  disabled={billingActionId === 'sync'}
                  onClick={handleSyncSubscription}
                  className="px-3 py-1.5 text-xs font-medium text-jf-navy bg-white hover:bg-jf-ice border border-jf-border rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${billingActionId === 'sync' ? 'animate-spin' : ''}`} />
                  <span>{L(lang, 'Actualiser le statut', 'Sync Status')}</span>
                </button>
              )}
              {billing?.subscription && billing.subscription.stripeCustomerId && (
                <button
                  type="button"
                  disabled={billingActionId === 'portal'}
                  onClick={handleOpenPortal}
                  className="px-3.5 py-1.5 text-xs font-semibold text-jf-navy bg-jf-ice hover:bg-jf-soft border border-jf-border rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {billingActionId === 'portal' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ExternalLink className="w-3.5 h-3.5" />
                  )}
                  <span>{L(lang, 'Gérer / Annuler via Stripe', 'Manage / Cancel via Stripe')}</span>
                </button>
              )}
            </div>
          </div>

          {(billingMsg || pendingStripeLink) && (
            <div className="p-3.5 rounded-lg bg-jf-ice border border-jf-border text-xs text-jf-navy flex flex-wrap items-center justify-between gap-3">
              <span>{billingMsg}</span>
              {pendingStripeLink && (
                <a
                  href={pendingStripeLink.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-jf-blue hover:bg-jf-blue-hover text-white font-semibold shrink-0 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{pendingStripeLink.label}</span>
                </a>
              )}
            </div>
          )}

          {user && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 rounded-lg bg-jf-ice/75 border border-jf-border text-xs text-jf-navy">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">
                  {L(lang, 'Forfait actuel :', 'Current plan:')}
                </span>
                <span className="font-bold text-jf-blue">
                  {(billing?.entitlements?.effectivePlanId || billing?.subscription?.planId) ===
                  'candidate_premium'
                    ? L(lang, 'Plan Premium', 'Premium Plan')
                    : (billing?.entitlements?.effectivePlanId || billing?.subscription?.planId) ===
                        'candidate_starter'
                      ? L(lang, 'Plan Professionnel', 'Professional Plan')
                      : L(lang, 'Plan Gratuit', 'Free Plan')}
                </span>
                <span>·</span>
                <span className="font-semibold uppercase text-slate-600">
                  {billing?.entitlements?.isAdmin
                    ? L(lang, 'Accès Administrateur', 'Admin Access')
                    : billing?.subscription?.status && billing.subscription.status !== 'free'
                      ? billing.subscription.status
                      : L(lang, 'Actif (Gratuit)', 'Active (Free)')}
                </span>
                {billing?.subscription?.billingSource === 'promotional' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-semibold text-[11px]">
                    <Ticket className="w-3 h-3" />
                    {L(lang, 'Promotionnel', 'Promotional')}
                  </span>
                )}
                {billing?.subscription?.grantReason && (
                  <span className="text-[11px] text-slate-600">
                    ({billing.subscription.grantReason})
                  </span>
                )}
              </div>
              {billing?.subscription?.currentPeriodEnd ? (
                <span className="text-slate-600">
                  {L(lang, 'Renouvellement / échéance :', 'Renewal / period end:')}{' '}
                  {billing.subscription.currentPeriodEnd.slice(0, 10)}
                </span>
              ) : billing?.subscription?.billingSource === 'promotional' ? (
                <span className="text-slate-600">
                  {L(lang, 'Offert · Sans facturation Stripe', 'Complimentary · No Stripe billing')}
                </span>
              ) : (billing?.entitlements?.effectivePlanId || 'free') === 'free' ? (
                <span className="text-slate-600">
                  {L(
                    lang,
                    '5 candidatures manuelles/mois · 0 campagne Job-Boost',
                    '5 manual applications/month · 0 Job-Boost campaigns'
                  )}
                </span>
              ) : null}
            </div>
          )}

          {/* Promotional Code Activation */}
          <div className="rounded-xl border border-jf-border bg-jf-ice/40 p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="inline-flex items-center gap-2 text-xs font-bold text-jf-navy">
                  <Ticket className="w-4 h-4 text-jf-blue" />
                  <span>{L(lang, 'Code promotionnel', 'Promotional code')}</span>
                </div>
                <p className="text-xs text-slate-600">
                  {L(
                    lang,
                    'Saisissez un code promotionnel JOBFOUNDS pour activer immédiatement votre plan Professional ou Premium gratuitement, sans carte bancaire et sans paiement Stripe.',
                    'Enter a JOBFOUNDS promotional code to activate your Professional or Premium plan immediately for free, with no credit card or Stripe payment.'
                  )}
                </p>
              </div>
            </div>

            {!user ? (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-xs text-slate-600">
                  {L(
                    lang,
                    'Connectez-vous ou créez un compte pour valider votre code promotionnel.',
                    'Sign in or create an account to redeem your promotional code.'
                  )}
                </span>
                <button
                  type="button"
                  onClick={onSignIn}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-jf-navy hover:bg-jf-dark text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>{L(lang, 'Se connecter pour utiliser un code', 'Sign in to redeem a code')}</span>
                </button>
              </div>
            ) : (
              <form onSubmit={handleRedeemPromoCode} className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={promoCodeInput}
                  onChange={(e) => {
                    setPromoCodeInput(e.target.value.toUpperCase());
                    if (promoError) setPromoError(null);
                  }}
                  placeholder={L(lang, 'Ex : JF-PRO-7K9M2X', 'e.g. JF-PRO-7K9M2X')}
                  maxLength={48}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={promoSubmitting}
                  className="flex-1 px-3.5 py-2 text-xs font-mono uppercase tracking-wider bg-white border border-jf-border rounded-lg text-jf-navy placeholder:text-slate-400 focus:outline-none focus:border-jf-blue"
                />
                <button
                  type="submit"
                  disabled={promoSubmitting || !promoCodeInput.trim()}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-jf-blue hover:bg-jf-blue-hover text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                >
                  {promoSubmitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{L(lang, 'Validation…', 'Validating…')}</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>{L(lang, 'Valider le code', 'Redeem code')}</span>
                    </>
                  )}
                </button>
              </form>
            )}

            {promoError && (
              <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{promoError}</span>
              </div>
            )}

            {promoSuccess && (
              <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{promoSuccess}</span>
              </div>
            )}
          </div>

          {billingLoading ? (
            <div className="flex items-center gap-2 text-xs text-slate-500 py-4">
              <Loader2 className="w-4 h-4 animate-spin text-jf-blue" />
              <span>{L(lang, 'Chargement des formules…', 'Loading plans…')}</span>
            </div>
          ) : billingLoadError && !billing ? (
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-700 bg-jf-ice/70 border border-jf-border rounded-lg px-4 py-3">
              <span>{billingLoadError}</span>
              <button
                type="button"
                onClick={() => {
                  setBillingLoading(true);
                  void reloadBilling().catch(() => {}).finally(() => setBillingLoading(false));
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-jf-border bg-white font-semibold text-jf-navy hover:bg-jf-ice cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{L(lang, 'Réessayer', 'Retry')}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {!billing?.stripeConfigured && (
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 bg-jf-ice/70 border border-jf-border rounded-lg px-4 py-3 leading-relaxed">
                  <p>
                    {billing?.entitlements?.isAdmin
                      ? L(
                          lang,
                          'Administration : Stripe n’est pas encore détecté sur cet environnement serveur. Vérifiez STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_CANDIDATE_STARTER et STRIPE_PRICE_CANDIDATE_PREMIUM dans les variables de cet hébergement (ou dans le coffre Hostinger).',
                          'Admin notice: Stripe is not detected on this server environment yet. Check STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_CANDIDATE_STARTER, and STRIPE_PRICE_CANDIDATE_PREMIUM in this host’s environment variables (or Hostinger vault).'
                        )
                      : L(
                          lang,
                          'Le paiement en ligne Stripe est momentanément indisponible sur cet environnement. Réessayez dans quelques instants.',
                          'Online Stripe checkout is temporarily unavailable on this environment. Please try again shortly.'
                        )}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setBillingLoading(true);
                      void reloadBilling().catch(() => {}).finally(() => setBillingLoading(false));
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-jf-border bg-white font-semibold text-jf-navy hover:bg-jf-ice shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{L(lang, 'Actualiser', 'Refresh')}</span>
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(billing?.plans || []).map((plan) => {
                  const isActiveSub =
                    billing?.subscription?.status === 'active' ||
                    billing?.subscription?.status === 'trialing';
                  const isCurrent =
                    billing?.subscription?.planId === plan.id && isActiveSub;
                  const isPaid =
                    plan.id === 'candidate_starter' || plan.id === 'candidate_premium';
                  const isFr = lang === 'fr';
                  const isSwitch =
                    isActiveSub &&
                    (billing?.subscription?.planId === 'candidate_starter' ||
                      billing?.subscription?.planId === 'candidate_premium') &&
                    (plan.id === 'candidate_starter' || plan.id === 'candidate_premium') &&
                    billing?.subscription?.planId !== plan.id;

                  return (
                    <div
                      key={plan.id}
                      className={`rounded-xl border p-5 flex flex-col justify-between gap-4 ${
                        isCurrent || plan.recommended
                          ? 'border-jf-blue bg-jf-ice/30'
                          : 'border-jf-border bg-white'
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-display text-base font-bold text-jf-navy">
                            {isFr ? plan.nameFr : plan.nameEn}
                          </h3>
                          {isCurrent ? (
                            <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-sm">
                              {L(lang, 'Actif', 'Active')}
                            </span>
                          ) : plan.recommended ? (
                            <span className="text-[11px] font-semibold text-white bg-jf-blue px-2 py-0.5 rounded-sm">
                              {L(lang, 'Complet', 'Full Access')}
                            </span>
                          ) : null}
                        </div>
                        <p className="text-sm font-bold text-jf-blue">
                          {isFr ? plan.priceLabelFr : plan.priceLabelEn}
                        </p>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          {isFr ? plan.descriptionFr : plan.descriptionEn}
                        </p>
                        <ul className="space-y-1.5 pt-2 text-xs text-jf-dark">
                          {(isFr ? plan.featuresFr : plan.featuresEn).map((feat) => (
                            <li key={feat} className="flex items-start gap-2">
                              <Check className="w-3.5 h-3.5 text-jf-blue shrink-0 mt-0.5" />
                              <span>{feat}</span>
                            </li>
                          ))}
                        </ul>
                        {((isFr ? plan.limitationsFr : plan.limitationsEn) || []).length > 0 && (
                          <ul className="space-y-1.5 pt-2 border-t border-slate-100 text-xs text-slate-500">
                            {((isFr ? plan.limitationsFr : plan.limitationsEn) || []).map((lim) => (
                              <li key={lim} className="flex items-start gap-2">
                                <X className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                                <span>{lim}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {isPaid && (
                        <button
                          type="button"
                          disabled={
                            isCurrent ||
                            !plan.configured ||
                            billingActionId === plan.id
                          }
                          onClick={() =>
                            handleStartCheckout(
                              plan.id as 'candidate_starter' | 'candidate_premium'
                            )
                          }
                          className={`w-full px-4 py-2 text-xs font-semibold rounded-lg text-white disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer ${
                            plan.recommended
                              ? 'bg-jf-blue hover:bg-jf-blue-hover'
                              : 'bg-jf-navy hover:bg-jf-dark'
                          }`}
                        >
                          {billingActionId === plan.id
                            ? L(lang, 'Traitement Stripe…', 'Processing Stripe…')
                            : isCurrent
                              ? L(lang, 'Formule active', 'Current plan')
                              : !plan.configured
                                ? L(lang, 'Paiement bientôt disponible', 'Checkout coming soon')
                                : isSwitch
                                  ? plan.id === 'candidate_premium'
                                    ? L(lang, 'Passer au Plan Premium', 'Upgrade to Premium')
                                    : L(lang, 'Passer au Plan Professionnel', 'Switch to Professional')
                                  : L(lang, 'Souscrire avec Stripe', 'Subscribe with Stripe')}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
