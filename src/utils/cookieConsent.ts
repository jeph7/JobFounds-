export interface CookieConsentState {
  version: number;
  essential: true;
  analytics: boolean;
  updatedAt: string;
}

const CONSENT_STORAGE_KEY = 'jf_cookie_consent_v1';
const CONSENT_VERSION = 1;

export function loadCookieConsent(): CookieConsentState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CookieConsentState>;
    if (typeof parsed.analytics !== 'boolean' || parsed.version !== CONSENT_VERSION) {
      return null;
    }
    return {
      version: CONSENT_VERSION,
      essential: true,
      analytics: parsed.analytics,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveCookieConsent(analytics: boolean): CookieConsentState {
  const next: CookieConsentState = {
    version: CONSENT_VERSION,
    essential: true,
    analytics,
    updatedAt: new Date().toISOString(),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
    syncExternalAnalytics(analytics);
  }
  return next;
}

/**
 * Loads or disables external Google Analytics 4 strictly according to explicit user cookie consent.
 * Active only when VITE_GA_MEASUREMENT_ID is configured in environment variables.
 */
export function syncExternalAnalytics(analyticsEnabled: boolean): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const rawId = String((import.meta as any).env?.VITE_GA_MEASUREMENT_ID || '').trim();
  if (!/^G-[A-Z0-9]{6,14}$/i.test(rawId)) return;

  (window as any)[`ga-disable-${rawId}`] = !analyticsEnabled;
  if (!analyticsEnabled) return;

  const existingScript = document.querySelector(`script[data-jf-ga="${rawId}"]`);
  if (!existingScript) {
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(rawId)}`;
    script.setAttribute('data-jf-ga', rawId);
    document.head.appendChild(script);
  }

  const w = window as any;
  w.dataLayer = w.dataLayer || [];
  if (typeof w.gtag !== 'function') {
    w.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      w.dataLayer.push(arguments);
    };
    w.gtag('js', new Date());
    w.gtag('config', rawId, { anonymize_ip: true });
  }
}
