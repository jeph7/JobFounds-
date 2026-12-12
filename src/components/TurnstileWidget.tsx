import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, RefreshCw, ShieldCheck } from 'lucide-react';
import { Lang } from '../types';
import { L } from '../i18n';

interface TurnstileRenderOptions {
  sitekey: string;
  action?: string;
  theme?: 'light' | 'dark' | 'auto';
  size?: 'normal' | 'compact' | 'flexible';
  language?: string;
  'refresh-expired'?: 'auto' | 'manual' | 'never';
  callback?: (token: string) => void;
  'expired-callback'?: () => void;
  'timeout-callback'?: () => void;
  'error-callback'?: (errorCode?: string) => void;
}

interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

let turnstileScriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  if (turnstileScriptPromise) return turnstileScriptPromise;

  turnstileScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-jf-turnstile="true"]'
    );
    if (existing) {
      if (window.turnstile) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          turnstileScriptPromise = null;
          reject(new Error('Failed to load Cloudflare Turnstile script'));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.dataset.jfTurnstile = 'true';
    script.onload = () => resolve();
    script.onerror = () => {
      turnstileScriptPromise = null;
      reject(new Error('Failed to load Cloudflare Turnstile script'));
    };
    document.head.appendChild(script);
  });

  return turnstileScriptPromise;
}

function mapLangToTurnstileLocale(lang: Lang): string {
  const supported = new Set(['fr', 'en', 'es', 'de', 'pt', 'it', 'nl', 'ar']);
  if (supported.has(lang)) return lang;
  return 'fr';
}

interface TurnstileWidgetProps {
  siteKey: string;
  action: string;
  lang: Lang;
  resetKey: number;
  onTokenChange: (token: string | null) => void;
}

export function TurnstileWidget({
  siteKey,
  action,
  lang,
  resetKey,
  onTokenChange,
}: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenChangeRef = useRef(onTokenChange);
  onTokenChangeRef.current = onTokenChange;

  const [status, setStatus] = useState<'loading' | 'ready' | 'verified' | 'expired' | 'error'>(
    'loading'
  );
  const [statusNote, setStatusNote] = useState<string>('');
  const [manualReloadTick, setManualReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setStatusNote('');
    onTokenChangeRef.current(null);

    const mountWidget = async () => {
      try {
        await loadTurnstileScript();
        if (cancelled) return;
        const api = window.turnstile;
        const el = containerRef.current;
        if (!api || !el) {
          setStatus('error');
          setStatusNote(
            L(
              lang,
              'Le module de vérification de sécurité n’a pas pu s’initialiser.',
              'Security verification could not initialize.'
            )
          );
          return;
        }

        if (widgetIdRef.current) {
          try {
            api.remove(widgetIdRef.current);
          } catch {
            // Ignore cleanup errors
          }
          widgetIdRef.current = null;
        }
        el.replaceChildren();

        setStatus('ready');
        widgetIdRef.current = api.render(el, {
          sitekey: siteKey,
          action,
          theme: 'light',
          size: 'flexible',
          language: mapLangToTurnstileLocale(lang),
          'refresh-expired': 'auto',
          callback: (token: string) => {
            if (cancelled) return;
            setStatus('verified');
            setStatusNote('');
            onTokenChangeRef.current(token);
          },
          'expired-callback': () => {
            if (cancelled) return;
            setStatus('expired');
            setStatusNote(
              L(
                lang,
                'La vérification a expiré. Cliquez sur « Renouveler » pour continuer.',
                'Verification expired. Click “Refresh” to continue.'
              )
            );
            onTokenChangeRef.current(null);
          },
          'timeout-callback': () => {
            if (cancelled) return;
            setStatus('expired');
            setStatusNote(
              L(
                lang,
                'Le délai de vérification a expiré. Renouvelez la vérification.',
                'Verification timed out. Please refresh the challenge.'
              )
            );
            onTokenChangeRef.current(null);
          },
          'error-callback': () => {
            if (cancelled) return;
            setStatus('error');
            setStatusNote(
              L(
                lang,
                'La vérification anti-robot a échoué. Cliquez sur « Renouveler » pour réessayer.',
                'Security verification failed. Click “Refresh” to try again.'
              )
            );
            onTokenChangeRef.current(null);
          },
        });
      } catch {
        if (cancelled) return;
        setStatus('error');
        setStatusNote(
          L(
            lang,
            'Impossible de charger Cloudflare Turnstile. Vérifiez votre connexion ou bloqueur puis renouvelez.',
            'Unable to load Cloudflare Turnstile. Check your connection or content blocker and retry.'
          )
        );
        onTokenChangeRef.current(null);
      }
    };

    void mountWidget();

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore cleanup errors
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, action, lang, resetKey, manualReloadTick]);

  const handleRenewChallenge = () => {
    setStatus('loading');
    setStatusNote('');
    onTokenChangeRef.current(null);
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
        setStatus('ready');
        return;
      } catch {
        // Fall through to clean re-mount
      }
    }
    setManualReloadTick((prev) => prev + 1);
  };

  return (
    <div className="rounded-lg border border-jf-border bg-jf-ice/40 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <div className="inline-flex items-center gap-1.5 font-medium text-slate-600">
          {status === 'verified' ? (
            <>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span className="text-emerald-700 font-semibold">
                {L(lang, 'Vérification de sécurité validée', 'Security check verified')}
              </span>
            </>
          ) : status === 'error' || status === 'expired' ? (
            <>
              <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
              <span className="text-rose-700 font-semibold">
                {L(lang, 'Vérification requise', 'Verification required')}
              </span>
            </>
          ) : (
            <>
              <ShieldCheck className="w-3.5 h-3.5 text-jf-blue shrink-0" />
              <span>
                {status === 'loading'
                  ? L(lang, 'Chargement de la vérification…', 'Loading security check…')
                  : L(lang, 'Vérification anti-robot', 'Human verification')}
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={handleRenewChallenge}
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-jf-blue hover:text-jf-navy transition-colors cursor-pointer"
          title={L(lang, 'Renouveler la vérification', 'Refresh verification')}
        >
          <RefreshCw className={`w-3 h-3 ${status === 'loading' ? 'animate-spin' : ''}`} />
          <span>{L(lang, 'Renouveler', 'Refresh')}</span>
        </button>
      </div>

      <div ref={containerRef} className="w-full min-h-[65px] flex items-center justify-center overflow-hidden" />

      {statusNote && (
        <p className="text-[11px] text-rose-700 leading-relaxed">{statusNote}</p>
      )}
    </div>
  );
}
