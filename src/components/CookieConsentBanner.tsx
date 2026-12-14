import { useEffect, useState } from 'react';
import { Cookie, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import { Lang } from '../types';
import { CookieConsentState } from '../utils/cookieConsent';

interface CookieConsentBannerProps {
  lang: Lang;
  consent: CookieConsentState | null;
  forceOpen?: boolean;
  onSaveChoice: (analytics: boolean) => void;
  onCloseModal?: () => void;
  onOpenPrivacy?: () => void;
}

export function CookieConsentBanner({
  lang,
  consent,
  forceOpen = false,
  onSaveChoice,
  onCloseModal,
  onOpenPrivacy,
}: CookieConsentBannerProps) {
  const isFr = lang === 'fr';
  const [customizeOpen, setCustomizeOpen] = useState(forceOpen);
  const [analyticsDraft, setAnalyticsDraft] = useState<boolean>(consent?.analytics ?? false);

  useEffect(() => {
    if (forceOpen) {
      setAnalyticsDraft(consent?.analytics ?? false);
      setCustomizeOpen(true);
    }
  }, [forceOpen, consent?.analytics]);

  const visible = forceOpen || consent === null;
  if (!visible) return null;

  if (customizeOpen) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cookie-prefs-title"
        className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-4 bg-[#0B1220]/55 backdrop-blur-xs"
      >
        <div className="w-full max-w-lg rounded-2xl bg-white border border-[#CBD5E1] shadow-[var(--jf-drop-sh)] p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#EEF4FF] text-[#2563EB] flex items-center justify-center shrink-0">
                <Cookie className="w-4.5 h-4.5" aria-hidden="true" />
              </div>
              <div>
                <h2 id="cookie-prefs-title" className="font-display text-lg font-bold text-[#0B1220]">
                  {isFr ? 'Préférences de confidentialité & cookies' : 'Privacy & Cookie Preferences'}
                </h2>
                <p className="text-xs text-[#4A5568]">
                  {isFr
                    ? 'Choisissez les traceurs autorisés sur JOBFOUNDS.'
                    : 'Choose which cookies and analytics are active on JOBFOUNDS.'}
                </p>
              </div>
            </div>
            {consent !== null && onCloseModal && (
              <button
                type="button"
                onClick={() => {
                  setCustomizeOpen(false);
                  onCloseModal();
                }}
                aria-label={isFr ? 'Fermer' : 'Close'}
                className="p-2 rounded-lg text-[#4A5568] hover:bg-[#F6F9FE] hover:text-[#0B1220] cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="space-y-3 text-sm">
            <div className="rounded-xl border border-[#E4E9F2] bg-[#F6F9FE] p-3.5 flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-[#0B1220] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#0E9F6E]" aria-hidden="true" />
                  {isFr ? 'Cookies strictement nécessaires' : 'Strictly Necessary Cookies'}
                </p>
                <p className="text-xs text-[#4A5568] mt-1 leading-relaxed">
                  {isFr
                    ? 'Authentification sécurisée, protection anti-CSRF, langue et sauvegarde de session. Toujours actifs.'
                    : 'Secure authentication, CSRF protection, language preference, and session continuity. Always active.'}
                </p>
              </div>
              <span className="text-xs font-semibold text-[#0B1220] whitespace-nowrap shrink-0 pt-0.5">
                {isFr ? 'Toujours actif' : 'Always on'}
              </span>
            </div>

            <label className="rounded-xl border border-[#CBD5E1] bg-white p-3.5 flex items-start justify-between gap-3 cursor-pointer hover:border-[#2563EB] transition-colors">
              <div>
                <p className="font-semibold text-[#0B1220]">
                  {isFr ? 'Mesure d’audience & analytics' : 'Audience Measurement & Analytics'}
                </p>
                <p className="text-xs text-[#4A5568] mt-1 leading-relaxed">
                  {isFr
                    ? 'Permet de mesurer les visites anonymisées par pays et appareil afin d’améliorer la plateforme.'
                    : 'Helps measure anonymized visits by country and device to improve platform reliability.'}
                </p>
              </div>
              <input
                type="checkbox"
                checked={analyticsDraft}
                onChange={(e) => setAnalyticsDraft(e.target.checked)}
                className="mt-1 h-4.5 w-4.5 accent-[#2563EB] cursor-pointer shrink-0"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E4E9F2]">
            {onOpenPrivacy ? (
              <button
                type="button"
                onClick={() => {
                  setCustomizeOpen(false);
                  onCloseModal?.();
                  onOpenPrivacy();
                }}
                className="text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
              >
                {isFr ? 'Politique de confidentialité' : 'Privacy Policy'}
              </button>
            ) : (
              <span />
            )}
            <div className="flex flex-wrap items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={() => {
                  onSaveChoice(false);
                  setCustomizeOpen(false);
                  onCloseModal?.();
                }}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#CBD5E1] bg-white text-[#0B1220] hover:bg-[#F6F9FE] whitespace-nowrap cursor-pointer"
              >
                {isFr ? 'Refuser tout' : 'Reject all'}
              </button>
              <button
                type="button"
                onClick={() => {
                  onSaveChoice(analyticsDraft);
                  setCustomizeOpen(false);
                  onCloseModal?.();
                }}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0B1220] text-white hover:bg-[#1C2534] whitespace-nowrap cursor-pointer"
              >
                {isFr ? 'Enregistrer mes choix' : 'Save preferences'}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <aside
      role="region"
      aria-label={isFr ? 'Consentement aux cookies' : 'Cookie consent'}
      className="fixed bottom-3 left-3 right-3 sm:left-6 sm:right-6 lg:left-auto lg:max-w-[680px] z-[65] rounded-2xl bg-white border border-[#CBD5E1] shadow-[var(--jf-drop-sh)] px-4 py-3.5 sm:px-5 sm:py-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <p className="text-xs sm:text-[13px] font-bold text-[#0B1220] flex items-center gap-1.5">
            <Cookie className="w-4 h-4 text-[#2563EB] shrink-0" aria-hidden="true" />
            {isFr ? 'Gestion des cookies & mesure d’audience' : 'Cookies & Privacy Settings'}
          </p>
          <p className="text-xs text-[#4A5568] leading-snug">
            {isFr
              ? 'JOBFOUNDS utilise des cookies essentiels pour votre session et, avec votre accord, une mesure d’audience anonymisée. '
              : 'JOBFOUNDS uses essential cookies for security and, with your consent, anonymized audience analytics. '}
            {onOpenPrivacy && (
              <button
                type="button"
                onClick={onOpenPrivacy}
                className="font-semibold text-[#1D4ED8] underline underline-offset-2 hover:text-[#0B1220] cursor-pointer"
              >
                {isFr ? 'En savoir plus' : 'Learn more'}
              </button>
            )}
          </p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setAnalyticsDraft(consent?.analytics ?? false);
              setCustomizeOpen(true);
            }}
            className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg border border-[#CBD5E1] bg-white text-[#0B1220] hover:bg-[#F6F9FE] whitespace-nowrap cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            {isFr ? 'Personnaliser' : 'Customize'}
          </button>
          <button
            type="button"
            onClick={() => onSaveChoice(false)}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#CBD5E1] bg-white text-[#0B1220] hover:bg-[#F6F9FE] whitespace-nowrap cursor-pointer"
          >
            {isFr ? 'Refuser' : 'Reject'}
          </button>
          <button
            type="button"
            onClick={() => onSaveChoice(true)}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0B1220] text-white hover:bg-[#1C2534] whitespace-nowrap cursor-pointer"
          >
            {isFr ? 'Tout accepter' : 'Accept all'}
          </button>
        </div>
      </div>
    </aside>
  );
}
