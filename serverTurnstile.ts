import crypto from 'node:crypto';
import type express from 'express';
import { getDeployVaultEnvValue } from './serverDeployEngine.ts';
import { writeAuditLog } from './serverEngineDb.ts';
import { extractClientIp } from './serverSecurity.ts';

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const DEFAULT_TURNSTILE_SITE_KEY = '0x4AAAAAAGsro-zNklP1DHir';
const CLOUDFLARE_OFFICIAL_TEST_SECRET_PASS = '1x0000000000000000000000000000000AA';
const CLOUDFLARE_OFFICIAL_TEST_SECRET_FAIL = '2x0000000000000000000000000000000AA';
const CLOUDFLARE_OFFICIAL_TEST_SECRET_SPENT = '3x0000000000000000000000000000000AA';

const TOKEN_REPLAY_TTL_MS = 10 * 60_000; // 10 minutes
const TOKEN_MAX_AGE_MS = 5 * 60_000; // 5 minutes (Cloudflare Turnstile validity window)
const RECEIPT_TTL_MS = 2 * 60_000; // 2 minutes single-use verification receipt window
const ABUSE_WINDOW_MS = 15 * 60_000; // 15 minutes
const ABUSE_MAX_FAILURES = 12;

export const ALLOWED_TURNSTILE_ACTIONS = [
  'register',
  'login',
  'verify_code',
  'resend_code',
  'forgot_password',
  'reset_password',
] as const;

export type TurnstileAuthAction = (typeof ALLOWED_TURNSTILE_ACTIONS)[number];

// Local replay guard (SHA-256 hash of consumed tokens -> expiry timestamp)
const consumedTokenHashes = new Map<string, number>();

// Single-use server-issued verification receipts from POST /api/auth/turnstile-verify
const issuedTurnstileReceipts = new Map<
  string,
  { ip: string; action: string; hostname: string; expiresAt: number }
>();

// Per-IP repeated Turnstile failure tracker (abuse protection)
const failedAttemptsByIp = new Map<string, { count: number; resetAt: number }>();

function cleanEnvValue(raw: string | undefined): string {
  return String(raw || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .trim();
}

function readTurnstileEnv(key: string): string {
  const fromProcess = cleanEnvValue(process.env[key]);
  if (fromProcess) return fromProcess;
  return cleanEnvValue(getDeployVaultEnvValue(key));
}

export function getTurnstileSiteKey(): string {
  return readTurnstileEnv('CLOUDFLARE_TURNSTILE_SITE_KEY') || DEFAULT_TURNSTILE_SITE_KEY;
}

function getTurnstileSecretKey(): string {
  return readTurnstileEnv('CLOUDFLARE_TURNSTILE_SECRET_KEY');
}

export interface TurnstilePublicConfig {
  enabled: boolean;
  configured: boolean;
  misconfigured: boolean;
  siteKey: string | null;
}

/**
 * Returns ONLY public Turnstile configuration safe for the browser.
 * Never returns or logs CLOUDFLARE_TURNSTILE_SECRET_KEY.
 */
export function getTurnstilePublicConfig(): TurnstilePublicConfig {
  const envSiteKey = readTurnstileEnv('CLOUDFLARE_TURNSTILE_SITE_KEY');
  const secretKey = getTurnstileSecretKey();
  const hasSecret = Boolean(secretKey);

  if (hasSecret) {
    return {
      enabled: true,
      configured: true,
      misconfigured: false,
      siteKey: envSiteKey || DEFAULT_TURNSTILE_SITE_KEY,
    };
  }
  if (envSiteKey) {
    // Admin explicitly set CLOUDFLARE_TURNSTILE_SITE_KEY in env without the secret key -> fail closed
    return {
      enabled: true,
      configured: false,
      misconfigured: true,
      siteKey: null,
    };
  }
  return {
    enabled: false,
    configured: false,
    misconfigured: false,
    siteKey: null,
  };
}

function pruneExpiredMaps(now: number): void {
  if (consumedTokenHashes.size > 4000) {
    for (const [k, exp] of consumedTokenHashes.entries()) {
      if (exp <= now) consumedTokenHashes.delete(k);
    }
  }
  if (failedAttemptsByIp.size > 2000) {
    for (const [ip, entry] of failedAttemptsByIp.entries()) {
      if (entry.resetAt <= now) failedAttemptsByIp.delete(ip);
    }
  }
  if (issuedTurnstileReceipts.size > 2000) {
    for (const [key, entry] of issuedTurnstileReceipts.entries()) {
      if (entry.expiresAt <= now) issuedTurnstileReceipts.delete(key);
    }
  }
}

function hashTokenForReplayGuard(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function issueTurnstileReceipt(ip: string, action: string, hostname: string): string {
  const now = Date.now();
  pruneExpiredMaps(now);
  const rawReceipt = crypto.randomBytes(32).toString('base64url');
  const receiptHash = hashTokenForReplayGuard(rawReceipt);
  issuedTurnstileReceipts.set(receiptHash, {
    ip: ip || 'unknown',
    action,
    hostname,
    expiresAt: now + RECEIPT_TTL_MS,
  });
  return rawReceipt;
}

function consumeTurnstileReceipt(
  rawReceipt: string,
  ip: string,
  allowedActions: string[]
): { ok: true; hostname: string; action: string } | { ok: false; code: string; error: string } {
  const now = Date.now();
  const receiptHash = hashTokenForReplayGuard(rawReceipt);
  const entry = issuedTurnstileReceipts.get(receiptHash);
  if (!entry) {
    return {
      ok: false,
      code: 'TURNSTILE_RECEIPT_INVALID',
      error: 'La vérification de sécurité a expiré ou a déjà été utilisée. Veuillez la renouveler.',
    };
  }
  // Always delete immediately so a receipt can never be replayed
  issuedTurnstileReceipts.delete(receiptHash);

  if (entry.expiresAt <= now) {
    return {
      ok: false,
      code: 'TURNSTILE_EXPIRED_OR_USED',
      error: 'La vérification de sécurité a expiré. Veuillez la renouveler avant de continuer.',
    };
  }
  if (entry.ip !== (ip || 'unknown')) {
    return {
      ok: false,
      code: 'TURNSTILE_CONTEXT_MISMATCH',
      error: 'Contexte de vérification invalide. Veuillez renouveler la vérification.',
    };
  }
  if (allowedActions.length > 0 && !allowedActions.includes(entry.action)) {
    return {
      ok: false,
      code: 'TURNSTILE_ACTION_MISMATCH',
      error: 'Contexte de vérification invalide pour cette opération. Veuillez la renouveler.',
    };
  }
  return { ok: true, hostname: entry.hostname, action: entry.action };
}

function recordTurnstileFailure(ip: string, action: string, reasonCode: string): boolean {
  const now = Date.now();
  pruneExpiredMaps(now);
  const key = ip || 'unknown';
  const current = failedAttemptsByIp.get(key);
  if (!current || current.resetAt <= now) {
    failedAttemptsByIp.set(key, { count: 1, resetAt: now + ABUSE_WINDOW_MS });
  } else {
    current.count += 1;
    failedAttemptsByIp.set(key, current);
  }
  const latest = failedAttemptsByIp.get(key)!;
  const blocked = latest.count >= ABUSE_MAX_FAILURES;

  try {
    writeAuditLog({
      actorUid: '',
      actorEmail: '',
      actorRole: 'anonymous',
      action: blocked ? 'turnstile_abuse_blocked' : 'turnstile_verification_failed',
      targetType: 'auth_security',
      targetId: action,
      details: {
        action,
        reasonCode,
        failureCountWindow: latest.count,
      },
      ipAddress: ip,
    });
  } catch {
    // Non-blocking audit log
  }
  return blocked;
}

function isIpTemporarilyBlockedForTurnstile(ip: string): { blocked: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = failedAttemptsByIp.get(ip || 'unknown');
  if (!entry || entry.resetAt <= now) {
    return { blocked: false, retryAfterSec: 0 };
  }
  if (entry.count >= ABUSE_MAX_FAILURES) {
    return {
      blocked: true,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }
  return { blocked: false, retryAfterSec: 0 };
}

function normalizeHostname(raw: string): string {
  const first = String(raw || '').split(',')[0].trim().toLowerCase();
  if (!first) return '';
  // Strip port (host:3000) while handling IPv6 safely
  if (first.startsWith('[')) {
    const endBracket = first.indexOf(']');
    return endBracket > 0 ? first.slice(1, endBracket) : first;
  }
  return first.replace(/:\d+$/, '');
}

function buildAllowedHostnames(req: express.Request, secretKey: string): Set<string> {
  const isProd = process.env.NODE_ENV === 'production';
  const isLoopback = (h: string) =>
    h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.localhost');

  const allowed = new Set<string>();
  const addHost = (h: string) => {
    const clean = normalizeHostname(h);
    if (!clean) return;
    if (isProd && isLoopback(clean)) return;
    allowed.add(clean);
    if (clean.startsWith('www.')) {
      allowed.add(clean.slice(4));
    } else if (!isLoopback(clean) && !/^\d+\.\d+\.\d+\.\d+$/.test(clean)) {
      allowed.add(`www.${clean}`);
    }
  };

  // Trust only server/proxy-derived hostnames (never client-controlled Origin header)
  const appUrl = cleanEnvValue(process.env.APP_URL);
  if (appUrl) {
    try {
      addHost(new URL(appUrl).hostname);
    } catch {
      // Ignore malformed APP_URL
    }
  }

  addHost(String(req.headers['x-forwarded-host'] || ''));
  addHost(String(req.headers.host || ''));

  // Cloudflare official test keys return "example.com" as the verified hostname
  if (
    secretKey === CLOUDFLARE_OFFICIAL_TEST_SECRET_PASS ||
    secretKey === CLOUDFLARE_OFFICIAL_TEST_SECRET_FAIL ||
    secretKey === CLOUDFLARE_OFFICIAL_TEST_SECRET_SPENT
  ) {
    allowed.add('example.com');
  }

  return allowed;
}

export interface TurnstileVerificationOutcome {
  ok: boolean;
  skipped?: boolean;
  status: number;
  code: string;
  error?: string;
  hostname?: string;
  action?: string;
}

/**
 * Verifies a Cloudflare Turnstile token exclusively on the server via the official siteverify API.
 * Enforces:
 * - presence & format validation
 * - local + Cloudflare single-use replay protection
 * - per-IP abuse throttling on repeated failures
 * - domain/hostname binding against request Host / APP_URL
 * - action context matching (prevents cross-endpoint token replay)
 * - challenge timestamp freshness (<= 5 min)
 */
export async function verifyTurnstileForRequest(
  req: express.Request,
  allowedActions: string[]
): Promise<TurnstileVerificationOutcome> {
  const cfg = getTurnstilePublicConfig();
  const primaryAction = allowedActions[0] || 'auth';

  if (cfg.misconfigured) {
    return {
      ok: false,
      status: 503,
      code: 'TURNSTILE_MISCONFIGURED',
      error:
        'Protection anti-robot temporairement indisponible (configuration Cloudflare Turnstile incomplète côté serveur).',
    };
  }

  if (!cfg.enabled) {
    return {
      ok: true,
      skipped: true,
      status: 200,
      code: 'TURNSTILE_NOT_CONFIGURED',
    };
  }

  const ip = extractClientIp(req);
  const ipBlock = isIpTemporarilyBlockedForTurnstile(ip);
  if (ipBlock.blocked) {
    return {
      ok: false,
      status: 429,
      code: 'TURNSTILE_ABUSE_BLOCKED',
      error: `Trop de tentatives de vérification échouées. Veuillez patienter ${Math.ceil(ipBlock.retryAfterSec / 60)} minute(s) avant de réessayer.`,
    };
  }

  const rawReceipt =
    (req.body && typeof req.body === 'object'
      ? req.body.turnstileReceipt || req.body.verificationReceipt
      : '') || req.headers['x-turnstile-receipt'];
  const receipt = typeof rawReceipt === 'string' ? rawReceipt.trim() : '';
  if (receipt) {
    const consumed = consumeTurnstileReceipt(receipt, ip, allowedActions);
    if (!consumed.ok) {
      recordTurnstileFailure(ip, primaryAction, consumed.code);
      return {
        ok: false,
        status: 400,
        code: consumed.code,
        error: consumed.error,
      };
    }
    failedAttemptsByIp.delete(ip || 'unknown');
    return {
      ok: true,
      status: 200,
      code: 'TURNSTILE_OK',
      hostname: consumed.hostname,
      action: consumed.action,
    };
  }

  const rawToken =
    (req.body && typeof req.body === 'object'
      ? req.body.turnstileToken || req.body['cf-turnstile-response']
      : '') || req.headers['cf-turnstile-response'];

  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!token) {
    recordTurnstileFailure(ip, primaryAction, 'MISSING_TOKEN');
    return {
      ok: false,
      status: 400,
      code: 'TURNSTILE_REQUIRED',
      error: 'Veuillez compléter la vérification de sécurité anti-robot avant de continuer.',
    };
  }

  if (token.length < 10 || token.length > 2048) {
    recordTurnstileFailure(ip, primaryAction, 'MALFORMED_TOKEN');
    return {
      ok: false,
      status: 400,
      code: 'TURNSTILE_INVALID',
      error: 'Jeton de vérification de sécurité invalide. Veuillez renouveler la vérification.',
    };
  }

  const now = Date.now();
  pruneExpiredMaps(now);
  const tokenHash = hashTokenForReplayGuard(token);
  const existingExp = consumedTokenHashes.get(tokenHash);
  if (existingExp && existingExp > now) {
    recordTurnstileFailure(ip, primaryAction, 'TOKEN_REUSED_LOCAL');
    return {
      ok: false,
      status: 400,
      code: 'TURNSTILE_REUSED',
      error: 'Cette vérification de sécurité a déjà été utilisée. Veuillez la renouveler.',
    };
  }

  const secretKey = getTurnstileSecretKey();
  const form = new URLSearchParams();
  form.set('secret', secretKey);
  form.set('response', token);
  if (ip && ip !== '127.0.0.1' && ip !== '::1') {
    form.set('remoteip', ip);
  }
  form.set('idempotency_key', crypto.randomUUID());

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  let verifyJson: {
    success?: boolean;
    challenge_ts?: string;
    hostname?: string;
    action?: string;
    cdata?: string;
    'error-codes'?: string[];
  } = {};

  try {
    const response = await fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });

    if (!response.ok) {
      recordTurnstileFailure(ip, primaryAction, `HTTP_${response.status}`);
      return {
        ok: false,
        status: 502,
        code: 'TURNSTILE_UPSTREAM_ERROR',
        error:
          'Impossible de joindre le service de vérification de sécurité. Veuillez réessayer dans quelques instants.',
      };
    }

    verifyJson = (await response.json().catch(() => ({}))) as typeof verifyJson;
  } catch {
    recordTurnstileFailure(ip, primaryAction, 'NETWORK_ERROR');
    return {
      ok: false,
      status: 502,
      code: 'TURNSTILE_NETWORK_ERROR',
      error:
        'Délai dépassé lors de la vérification de sécurité. Veuillez renouveler le challenge et réessayer.',
    };
  } finally {
    clearTimeout(timer);
  }

  // Mark token hash as seen so replays are immediately rejected locally
  consumedTokenHashes.set(tokenHash, Date.now() + TOKEN_REPLAY_TTL_MS);

  if (verifyJson.success !== true) {
    const codes = Array.isArray(verifyJson['error-codes']) ? verifyJson['error-codes'] : [];
    const primaryCode = codes[0] || 'verification-failed';
    recordTurnstileFailure(ip, primaryAction, primaryCode);

    if (codes.includes('timeout-or-duplicate')) {
      return {
        ok: false,
        status: 400,
        code: 'TURNSTILE_EXPIRED_OR_USED',
        error:
          'La vérification de sécurité a expiré ou a déjà été utilisée. Veuillez la renouveler.',
      };
    }
    if (codes.includes('invalid-input-secret') || codes.includes('missing-input-secret')) {
      return {
        ok: false,
        status: 503,
        code: 'TURNSTILE_SECRET_INVALID',
        error:
          'Configuration de la vérification de sécurité invalide côté serveur. Contactez l’administrateur.',
      };
    }
    return {
      ok: false,
      status: 400,
      code: 'TURNSTILE_FAILED',
      error:
        'La vérification anti-robot a échoué. Veuillez renouveler la vérification et réessayer.',
    };
  }

  // Verify token freshness (reject stale tokens > 5 minutes)
  if (verifyJson.challenge_ts) {
    const tsMs = Date.parse(verifyJson.challenge_ts);
    if (Number.isFinite(tsMs) && Date.now() - tsMs > TOKEN_MAX_AGE_MS) {
      recordTurnstileFailure(ip, primaryAction, 'TOKEN_STALE');
      return {
        ok: false,
        status: 400,
        code: 'TURNSTILE_EXPIRED',
        error: 'La vérification de sécurité a expiré. Veuillez la renouveler avant de soumettre.',
      };
    }
  }

  // Verify hostname matches the served domain / APP_URL
  const verifiedHost = normalizeHostname(verifyJson.hostname || '');
  if (verifiedHost) {
    const allowedHosts = buildAllowedHostnames(req, secretKey);
    if (allowedHosts.size > 0 && !allowedHosts.has(verifiedHost)) {
      recordTurnstileFailure(ip, primaryAction, `HOSTNAME_MISMATCH:${verifiedHost}`);
      return {
        ok: false,
        status: 403,
        code: 'TURNSTILE_HOSTNAME_MISMATCH',
        error:
          'Domaine de vérification non autorisé pour cette requête. Rechargez la page et réessayez.',
      };
    }
  }

  // Verify action context when returned by Cloudflare
  const verifiedAction = String(verifyJson.action || '').trim();
  if (verifiedAction && allowedActions.length > 0 && !allowedActions.includes(verifiedAction)) {
    recordTurnstileFailure(ip, primaryAction, `ACTION_MISMATCH:${verifiedAction}`);
    return {
      ok: false,
      status: 403,
      code: 'TURNSTILE_ACTION_MISMATCH',
      error:
        'Contexte de vérification invalide pour cette opération. Veuillez renouveler la vérification.',
    };
  }

  // Reset per-IP failure counter on a genuine passed challenge
  failedAttemptsByIp.delete(ip || 'unknown');

  return {
    ok: true,
    status: 200,
    code: 'TURNSTILE_OK',
    hostname: verifiedHost,
    action: verifiedAction || primaryAction,
  };
}

export interface TurnstileEndpointVerifyResult extends TurnstileVerificationOutcome {
  verified: boolean;
  verificationReceipt?: string;
  expiresInSeconds?: number;
}

/**
 * Dedicated server endpoint handler logic for POST /api/auth/turnstile-verify.
 * Validates the raw Cloudflare Turnstile token via siteverify and returns a
 * single-use, 2-minute, IP- and action-bound verification receipt.
 */
export async function verifyAndIssueTurnstileReceipt(
  req: express.Request,
  action: TurnstileAuthAction
): Promise<TurnstileEndpointVerifyResult> {
  // Never allow exchanging a receipt for another receipt — require a real Cloudflare token
  const rawBody = req.body && typeof req.body === 'object' ? { ...req.body } : {};
  delete rawBody.turnstileReceipt;
  delete rawBody.verificationReceipt;
  const sanitizedReq = Object.create(req, {
    body: { value: rawBody, enumerable: true, configurable: true },
    headers: {
      value: { ...req.headers, 'x-turnstile-receipt': '' },
      enumerable: true,
      configurable: true,
    },
  }) as express.Request;

  const outcome = await verifyTurnstileForRequest(sanitizedReq, [action]);
  if (!outcome.ok) {
    return {
      ...outcome,
      verified: false,
    };
  }

  if (outcome.skipped) {
    return {
      ...outcome,
      verified: true,
      action,
    };
  }

  const ip = extractClientIp(req);
  const receipt = issueTurnstileReceipt(ip, outcome.action || action, outcome.hostname || '');
  return {
    ...outcome,
    verified: true,
    action: outcome.action || action,
    verificationReceipt: receipt,
    expiresInSeconds: Math.floor(RECEIPT_TTL_MS / 1000),
  };
}
