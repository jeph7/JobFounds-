import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  CvImportValidationError,
  EXPANDED_CV_PARSE_SCHEMA,
  analyzeCvAgainstOffer,
  buildExtractionReport,
  hasSubstantiveCvContent,
  normalizeParsedCv,
  parseCvTextDeterministically,
  processImportedCvFile,
} from './serverCvEngine.ts';
import {
  type AuthedRequest,
  attachFirebaseAuth,
  clampStr,
  createRateLimiter,
  extractClientIp,
  extractDomainFromUrl,
  isAdminAuthUser,
  isSafePublicHttpUrl,
  registerAdminEmailChecker,
  registerAdminRoleResolver,
  registerAppTokenVerifier,
  registerUserModerationChecker,
  requireFirebaseAuth,
  sanitizeHttpUrl,
} from './serverSecurity.ts';
import { createAuthRouter, verifyAppSessionToken } from './serverAuthEngine.ts';
import {
  createBillingRouter,
  createStripeWebhookHandler,
  getUserEntitlements,
  requirePremiumPlan,
} from './serverBillingEngine.ts';
import {
  analyzeCandidateProfile,
  evaluateProfileCompleteness,
  runCandidateAutoApplyBatch,
} from './serverAutoApplyEngine.ts';
import {
  createEmailOpenPixelHandler,
  createResendWebhookHandler,
  detectScamRedFlags,
} from './serverApplicationEngine.ts';
import { fetchAggregatedLiveJobFeeds } from './serverJobFeeds.ts';
import {
  closeEngineDb,
  deleteUserInterviewSession,
  enqueueBackgroundJob,
  ensureDailyEngineDbBackup,
  getAccountModerationStatus,
  getAdminRoleByEmail,
  getAutoApplySettings,
  getDailyAiUsageSummary,
  getEngineDb,
  getEngineStorageInfo,
  getProfileAnalysis,
  isEmailInAdminRoles,
  isSourceEnabled,
  listAutoApplyRuns,
  listCompanies,
  listEngineDbBackups,
  listOpenEmployerJobs,
  listUserInterviewSessions,
  logAiUsage,
  logRuntimeError,
  recordSourceCall,
  saveInterviewSession,
  upsertAutoApplySettings,
  upsertCompany,
} from './serverEngineDb.ts';
import { getResendConfigStatus } from './serverWorkerEngine.ts';
import { createIntelligenceRouter } from './serverIntelligenceRoutes.ts';
import { createSuperAdminRouter } from './serverSuperAdminRoutes.ts';
import { getPlatformSettings } from './serverSuperAdminDb.ts';
import { seedVerifiedAtsCatalog } from './serverVerifiedAtsCatalog.ts';
import {
  getWorkerMode,
  startBackgroundWorkerLoop,
  verifyCorporateDomainMx,
} from './serverWorkerEngine.ts';
import { attachLiveVoiceBridge } from './serverLiveVoice.ts';
import {
  resolveLocationsBatch,
  reverseNominatimPlace,
  searchNominatimPlaces,
} from './serverGeoService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

const LANGUAGE_MAP: Record<string, string> = {
  fr: 'French',
  en: 'English',
  es: 'Spanish',
  de: 'German',
  pt: 'Portuguese',
  ar: 'Arabic',
};

function getOutputLanguage(lang?: string): string {
  return LANGUAGE_MAP[lang || 'en'] || 'English';
}

let cachedTtsAi: GoogleGenAI | null = null;
let cachedTtsApiKey = '';

function getTtsAiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedTtsAi || cachedTtsApiKey !== apiKey) {
    cachedTtsApiKey = apiKey;
    cachedTtsAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        timeout: 25_000,
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedTtsAi;
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 25_000,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractGroundingSources(response: any): Array<{ title: string; uri: string }> {
  const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const seen = new Set<string>();
  const sources: Array<{ title: string; uri: string }> = [];
  for (const chunk of chunks) {
    const uri = chunk?.web?.uri;
    const title = chunk?.web?.title || uri;
    if (uri && !seen.has(uri)) {
      seen.add(uri);
      sources.push({ title, uri });
    }
  }
  return sources;
}

function parseJsonFromText<T>(rawText: string | undefined): T {
  const text = (rawText ?? '').trim();
  if (!text) {
    throw new Error('Empty response received from analysis service.');
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    const fencedMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fencedMatch?.[1]) {
      return JSON.parse(fencedMatch[1].trim()) as T;
    }
    const firstBrace = text.indexOf('{');
    const firstBracket = text.indexOf('[');
    let start = -1;
    let end = -1;
    if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
      start = firstBrace;
      end = text.lastIndexOf('}');
    } else if (firstBracket !== -1) {
      start = firstBracket;
      end = text.lastIndexOf(']');
    }
    if (start !== -1 && end > start) {
      return JSON.parse(text.slice(start, end + 1)) as T;
    }
    throw new Error('Failed to parse structured response.');
  }
}

function formatApiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('403') || raw.includes('PERMISSION_DENIED')) {
    return {
      status: 403,
      message: 'Service authorization failed. Please contact support.',
    };
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'Service temporarily busy. Please retry shortly.',
    };
  }
  return {
    status: 500,
    message: raw || 'Internal server error while processing your request.',
  };
}

const CV_PARSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    fullName: { type: Type.STRING },
    headline: { type: Type.STRING },
    email: { type: Type.STRING },
    phone: { type: Type.STRING },
    location: { type: Type.STRING },
    linkedin: { type: Type.STRING },
    summary: { type: Type.STRING },
    experiences: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          role: { type: Type.STRING },
          company: { type: Type.STRING },
          location: { type: Type.STRING },
          period: { type: Type.STRING },
          highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['id', 'role', 'company', 'location', 'period', 'highlights'],
      },
    },
    education: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          degree: { type: Type.STRING },
          institution: { type: Type.STRING },
          year: { type: Type.STRING },
        },
        required: ['id', 'degree', 'institution', 'year'],
      },
    },
    skills: { type: Type.ARRAY, items: { type: Type.STRING } },
    languages: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: [
    'fullName',
    'headline',
    'email',
    'phone',
    'location',
    'summary',
    'experiences',
    'education',
    'skills',
    'languages',
  ],
};

export function createJobfoundsExpressApp(options: {
  startWorker?: boolean;
  seedStarterTargets?: boolean;
} = {}): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Production HTTPS & security headers (Hostinger reverse proxy + AI Studio preview safe)
  const CSP_POLICY = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com https://www.gstatic.com https://accounts.google.com https://js.stripe.com https://challenges.cloudflare.com https://www.googletagmanager.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: data:",
    "connect-src 'self' wss: ws: https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://securetoken.googleapis.com https://identitytoolkit.googleapis.com https://api.stripe.com https://challenges.cloudflare.com https://*.openstreetmap.org https://*.tile.openstreetmap.org https://*.basemaps.cartocdn.com https://www.google-analytics.com https://region1.google-analytics.com",
    "frame-src 'self' https://accounts.google.com https://*.firebaseapp.com https://js.stripe.com https://checkout.stripe.com https://billing.stripe.com https://challenges.cloudflare.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self' https://aistudio.google.com https://*.google.com https://*.googleusercontent.com",
  ].join('; ');

  app.use((req, res, next) => {
    const rawHost = String(req.headers.host || '').trim().toLowerCase();
    const isLocalHost =
      !rawHost ||
      rawHost.startsWith('localhost') ||
      rawHost.startsWith('127.0.0.1') ||
      rawHost.startsWith('0.0.0.0') ||
      rawHost.startsWith('[::1]');
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const isHttpsRequest = req.secure || forwardedProto === 'https';

    // Force HTTPS in production behind reverse proxy (preserving local health/cron checks on localhost)
    if (
      process.env.NODE_ENV === 'production' &&
      !isLocalHost &&
      !isHttpsRequest &&
      (req.method === 'GET' || req.method === 'HEAD') &&
      /^[a-z0-9.-]+(?::\d{1,5})?$/.test(rawHost)
    ) {
      res.redirect(301, `https://${rawHost}${req.originalUrl || '/'}`);
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=(self)');
    res.setHeader('Content-Security-Policy', CSP_POLICY);
    if (rawHost === 'jobfounds.com' || rawHost === 'www.jobfounds.com') {
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    }
    if (process.env.NODE_ENV === 'production' && isHttpsRequest) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Stripe webhook requires the untouched raw request body for HMAC-SHA256 signature verification
  app.post(
    '/api/billing/webhook',
    express.raw({ type: 'application/json', limit: '512kb' }),
    createStripeWebhookHandler()
  );

  // Resend official webhook requires the untouched raw request body for Svix HMAC-SHA256 verification
  const emailTrackLimiter = createRateLimiter({
    windowMs: 5 * 60_000,
    maxAuthenticated: 300,
    maxGuest: 300,
    bucketPrefix: 'email_track',
  });
  app.post(
    '/api/webhooks/resend',
    emailTrackLimiter,
    express.raw({ type: 'application/json', limit: '512kb' }),
    createResendWebhookHandler()
  );

  // Real 1x1 open-tracking pixel for transmitted Resend application emails (opaque 192-bit token)
  app.get('/api/track/email-open/:token', emailTrackLimiter, createEmailOpenPixelHandler());

  // Isolate 20MB payload limit strictly to CV uploads and application document attachments (10MB binary ≈ 13.5MB base64 JSON); keep all other routes capped at 256KB
  app.use('/api/cv/import-file', express.json({ limit: '20mb' }));
  app.use('/api/applications/submit', express.json({ limit: '20mb' }));
  app.use(express.json({ limit: '256kb' }));

  // Verify optional Firebase ID tokens on all /api/* requests
  app.use('/api', attachFirebaseAuth);

  const feedsLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    maxAuthenticated: 90,
    maxGuest: 30,
    bucketPrefix: 'feeds',
  });
  const uploadLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    maxAuthenticated: 20,
    maxGuest: 6,
    bucketPrefix: 'upload',
  });
  const aiLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    maxAuthenticated: 45,
    maxGuest: 12,
    bucketPrefix: 'ai',
  });

  // Initialize persistent SQLite intelligence engine & autonomous background worker
  getEngineDb();
  ensureDailyEngineDbBackup(7);

  // Idempotently seed the verified 66+ global ATS company catalog (covers all 16 sectors & global regions)
  // so fresh or existing deployments immediately have real verified companies & ATS scans queued.
  if (options.seedStarterTargets !== false) {
    seedVerifiedAtsCatalog({ enqueueScans: true, maxQueuedScans: 80 });
  }

  if (options.startWorker !== false) {
    startBackgroundWorkerLoop();
  }

  // Register JOBFOUNDS email/password session token verifier, dynamic admin & RBAC role checker, universal moderation checker & mount /api/auth/* + /api/admin/* + /api/super-admin/* endpoints
  registerAppTokenVerifier(verifyAppSessionToken);
  registerAdminEmailChecker(isEmailInAdminRoles);
  registerAdminRoleResolver(getAdminRoleByEmail);
  registerUserModerationChecker(getAccountModerationStatus);
  app.use('/api', createAuthRouter());

  // Public platform status (announcement banner + maintenance state — always accessible)
  app.get('/api/platform/public-status', (_req, res) => {
    const s = getPlatformSettings();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      maintenanceMode: s.maintenanceMode,
      announcementBanner: s.announcementBanner,
      allowNewSignups: s.allowNewSignups,
      allowRecruiterSignups: s.allowRecruiterSignups,
      enableAutoApplyGlobally: s.enableAutoApplyGlobally,
      enableAiFeaturesGlobally: s.enableAiFeaturesGlobally,
    });
  });

  // Mount Super Admin central governance API (/api/super-admin/* — always accessible to admins even during maintenance)
  app.use('/api/super-admin', createSuperAdminRouter());

  // Enforce global maintenance mode on all non-admin API routes
  app.use('/api', (req: AuthedRequest, res, next) => {
    const p = req.path || '';
    if (
      p === '/health' ||
      p === '/platform/public-status' ||
      p.startsWith('/auth/') ||
      p.startsWith('/super-admin') ||
      p.startsWith('/billing/webhook') ||
      p === '/billing/status' ||
      p.startsWith('/track/')
    ) {
      next();
      return;
    }
    const settings = getPlatformSettings();
    if (settings.maintenanceMode && !isAdminAuthUser(req.authUser)) {
      res.status(503).json({
        error:
          settings.announcementBanner ||
          'La plateforme JOBFOUNDS est actuellement en maintenance. Veuillez réessayer dans quelques instants.',
        code: 'MAINTENANCE_MODE',
      });
      return;
    }
    next();
  });

  // Mount Stripe billing endpoints (/api/billing/status, /checkout, /portal)
  app.use('/api/billing', createBillingRouter());

  // Mount Global Company Intelligence, Career Monitor, HR Verification, Matching, Notifications & Admin routes
  app.use('/api', createIntelligenceRouter());

  // Dynamic XML sitemap for SEO crawlers (uses APP_URL or jobfounds.com canonical root)
  app.get('/sitemap.xml', (_req, res) => {
    const rawBase = (process.env.APP_URL || 'https://jobfounds.com').trim().replace(/\/+$/, '');
    const safeBase = /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/i.test(rawBase)
      ? rawBase
      : 'https://jobfounds.com';
    const today = new Date().toISOString().slice(0, 10);
    const entries = [
      { loc: `${safeBase}/`, changefreq: 'daily', priority: '1.0' },
      { loc: `${safeBase}/mentions-legales`, changefreq: 'monthly', priority: '0.4' },
      { loc: `${safeBase}/confidentialite`, changefreq: 'monthly', priority: '0.4' },
      { loc: `${safeBase}/cgu`, changefreq: 'monthly', priority: '0.4' },
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries
  .map(
    (entry) => `  <url>
    <loc>${entry.loc}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`
  )
  .join('\n')}
</urlset>`;
    res.type('application/xml; charset=utf-8').send(xml);
  });

  // AI Quota, Feature Flag, Source Governance & Cost Usage Middleware
  function requireFeatureToggle(
    flag:
      | 'canUseAtsOptimization'
      | 'canUseCvGenerator'
      | 'canUseInterviewCoach'
      | 'canUseAiFeatures'
      | 'canUseSalaryAnalysis'
      | 'canUseAdvancedSearch',
    featureLabel: string
  ) {
    return (req: AuthedRequest, res: express.Response, next: express.NextFunction) => {
      if (!req.authUser?.uid) {
        next();
        return;
      }
      const entitlements = getUserEntitlements(req.authUser);
      if (entitlements.isAdmin || entitlements[flag]) {
        next();
        return;
      }
      res.status(403).json({
        error: `La fonctionnalité « ${featureLabel} » n’est pas activée sur votre forfait actuel (${entitlements.effectivePlanId}).`,
        code: 'FEATURE_DISABLED',
        feature: flag,
        currentPlan: entitlements.effectivePlanId,
      });
    };
  }

  function guardAiRoute(endpointName: string, usesSearch: boolean) {
    return (req: AuthedRequest, res: express.Response, next: express.NextFunction) => {
      const settings = getPlatformSettings();
      if (!settings.enableAiFeaturesGlobally && !isAdminAuthUser(req.authUser)) {
        res.status(503).json({
          error: 'Les fonctionnalités IA sont temporairement désactivées par l’administration.',
          code: 'AI_GLOBALLY_DISABLED',
        });
        return;
      }
      if (req.authUser?.uid) {
        const entitlements = getUserEntitlements(req.authUser);
        if (!entitlements.isAdmin && !entitlements.canUseAiFeatures) {
          res.status(403).json({
            error: 'Les fonctionnalités IA ne sont pas activées sur votre forfait actuel.',
            code: 'FEATURE_DISABLED',
            feature: 'canUseAiFeatures',
            currentPlan: entitlements.effectivePlanId,
          });
          return;
        }
        const q = entitlements.quotas;
        if (
          !entitlements.isAdmin &&
          q &&
          q.monthlyAiActionsLimit >= 0 &&
          q.usedAiActionsThisMonth >= q.monthlyAiActionsLimit
        ) {
          res.status(403).json({
            error: `Quota mensuel d’actions IA atteint (${q.usedAiActionsThisMonth}/${q.monthlyAiActionsLimit}). Passez au Plan Professionnel ou Premium pour continuer.`,
            code: 'QUOTA_EXCEEDED',
            feature: 'monthlyAiActions',
            used: q.usedAiActionsThisMonth,
            limit: q.monthlyAiActionsLimit,
            remaining: 0,
            currentPlan: entitlements.effectivePlanId,
          });
          return;
        }
        if (
          usesSearch &&
          !entitlements.isAdmin &&
          q &&
          q.monthlySearchesLimit >= 0 &&
          q.usedSearchesThisMonth >= q.monthlySearchesLimit
        ) {
          res.status(429).json({
            error: `Quota mensuel de recherches atteint (${q.usedSearchesThisMonth}/${q.monthlySearchesLimit}). Passez au Plan Professionnel ou Premium pour continuer.`,
            code: 'SEARCH_QUOTA_REACHED',
            feature: 'monthlySearches',
            used: q.usedSearchesThisMonth,
            limit: q.monthlySearchesLimit,
            remaining: 0,
            currentPlan: entitlements.effectivePlanId,
          });
          return;
        }
      }
      if (usesSearch && !isSourceEnabled('gemini_google_search')) {
        res.status(503).json({
          error: 'La source de recherche web est temporairement en pause ou a atteint sa limite horaire.',
          code: 'SOURCE_PAUSED',
        });
        return;
      }
      const budget = getDailyAiUsageSummary();
      if (!budget.withinBudget) {
        res.status(429).json({
          error: `Quota quotidien atteint (${budget.callsToday}/${budget.maxCallsPerDay} requêtes). Réessayez demain ou ajustez les limites administrateur.`,
          code: 'AI_QUOTA_EXCEEDED',
        });
        return;
      }
      const startedAt = Date.now();
      res.on('finish', () => {
        const ok = res.statusCode >= 200 && res.statusCode < 400;
        const durationMs = Date.now() - startedAt;
        logAiUsage({
          uid: req.authUser?.uid || 'unknown',
          endpoint: endpointName,
          model: MODEL,
          promptTokens: usesSearch ? 1400 : 900,
          outputTokens: ok ? (usesSearch ? 900 : 600) : 120,
          status: ok ? 'ok' : 'error',
          latencyMs: durationMs,
        });
        if (usesSearch) {
          recordSourceCall('gemini_google_search', ok, ok ? '' : `HTTP ${res.statusCode}`);
        }
      });
      next();
    };
  }

  app.get('/api/health', (_req, res) => {
    const budget = getDailyAiUsageSummary();
    const storage = getEngineStorageInfo();
    const workerMode = getWorkerMode();
    const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    const rootDir =
      process.env.JOBFOUNDS_PROJECT_ROOT ||
      (fs.existsSync(path.join(__dirname, 'package.json'))
        ? __dirname
        : path.resolve(__dirname, '..'));
    const distIndexPath = path.resolve(rootDir, 'dist', 'index.html');
    const frontendReady = fs.existsSync(distIndexPath);
    const frontendBuiltAt = frontendReady ? fs.statSync(distIndexPath).mtime.toISOString() : null;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      status: 'ok',
      engine: {
        sqliteReady: storage.dbExists,
        persistentExternalStorage: storage.usesExternalPersistentDir,
        frontendReady,
        frontendBuiltAt,
        frontendBuildError: process.env.JOBFOUNDS_CLIENT_BUILD_ERROR || null,
        workerMode,
        backgroundWorkerActive: workerMode === 'loop' || Boolean(process.env.CRON_SECRET?.trim()),
        cronEndpointConfigured: Boolean(process.env.CRON_SECRET?.trim()),
        aiWithinBudget: budget.withinBudget,
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
        emailConfigured: getResendConfigStatus().ready,
        backupsCount: listEngineDbBackups().length,
        nodeVersion: process.version,
        memoryRssMb: rssMb,
      },
    });
  });

  // Per-IP daily guest search counter so signing out cannot bypass the monthly Free search quota (60/month)
  const guestFeedSearchBuckets = new Map<string, { count: number; resetAt: number }>();
  const GUEST_FEED_SEARCH_DAILY_LIMIT = 10;
  const GUEST_FEED_WINDOW_MS = 24 * 60 * 60_000;
  setInterval(() => {
    const now = Date.now();
    for (const [k, b] of guestFeedSearchBuckets.entries()) {
      if (now >= b.resetAt) guestFeedSearchBuckets.delete(k);
    }
  }, 60 * 60_000).unref?.();

  // REAL-TIME PUBLIC JOB BOARD CONNECTORS (Arbeitnow, Remotive, The Muse, etc.)
  app.post('/api/jobs/feeds', feedsLimiter, async (req: AuthedRequest, res) => {
    try {
      const startedAt = Date.now();
      const uid = req.authUser?.uid || null;
      if (uid) {
        const entitlements = getUserEntitlements(req.authUser);
        const q = entitlements.quotas;
        if (
          !entitlements.isAdmin &&
          q &&
          q.monthlySearchesLimit >= 0 &&
          q.usedSearchesThisMonth >= q.monthlySearchesLimit
        ) {
          res.status(429).json({
            error: `Quota mensuel de recherches d’offres atteint (${q.usedSearchesThisMonth}/${q.monthlySearchesLimit}). Passez au Plan Professionnel (500/mois) ou Plan Premium (illimité) pour continuer.`,
            code: 'SEARCH_QUOTA_REACHED',
            used: q.usedSearchesThisMonth,
            limit: q.monthlySearchesLimit,
            remaining: 0,
            currentPlan: entitlements.effectivePlanId,
          });
          return;
        }
      } else {
        const ip = extractClientIp(req);
        const now = Date.now();
        const existing = guestFeedSearchBuckets.get(ip);
        if (!existing || now >= existing.resetAt) {
          guestFeedSearchBuckets.set(ip, { count: 1, resetAt: now + GUEST_FEED_WINDOW_MS });
        } else if (existing.count >= GUEST_FEED_SEARCH_DAILY_LIMIT) {
          res.status(429).json({
            error: `Limite de recherches découverte atteinte (${GUEST_FEED_SEARCH_DAILY_LIMIT}/jour sans compte). Connectez-vous gratuitement pour accéder à vos 60 recherches mensuelles.`,
            code: 'GUEST_SEARCH_LIMIT',
            limit: GUEST_FEED_SEARCH_DAILY_LIMIT,
          });
          return;
        } else {
          existing.count += 1;
        }
      }

      const { query = '', country = '', city = '', workMode = '', contractType = '' } =
        req.body ?? {};
      const result = await fetchAggregatedLiveJobFeeds({
        query: clampStr(query, 120),
        country: clampStr(country, 80),
        city: clampStr(city, 80),
        workMode: clampStr(workMode, 30),
        contractType: clampStr(contractType, 30),
      });

      if (uid) {
        logAiUsage({
          uid,
          endpoint: 'job:feeds_search',
          model: 'public_feeds',
          promptTokens: 0,
          outputTokens: 0,
          status: 'ok',
          latencyMs: Date.now() - startedAt,
        });
      }

      res.json({
        jobs: result.jobs,
        activeProviders: result.activeProviders,
        fetchedAt: new Date().toISOString(),
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // PUBLIC VERIFIED COMPANIES DIRECTORY (strictly real JOBFOUNDS DB companies with official HTTPS domains)
  app.get('/api/public/companies', feedsLimiter, (_req, res) => {
    try {
      const blockedHosts = new Set([
        'remotive.com',
        'arbeitnow.com',
        'jobicy.com',
        'himalayas.app',
        'adzuna.com',
        'adzuna.fr',
        'adzuna.co.uk',
        'jooble.org',
        'workingnomads.com',
        'reliefweb.int',
        'linkedin.com',
        'indeed.com',
        'glassdoor.com',
        'greenhouse.io',
        'boards.greenhouse.io',
        'lever.co',
        'ashbyhq.com',
        'jobs.ashbyhq.com',
        'smartrecruiters.com',
        'jobs.smartrecruiters.com',
        'workday.com',
        'myworkdayjobs.com',
        'jobfounds.com',
        'gmail.com',
        'yahoo.com',
        'hotmail.com',
        'outlook.com',
        'example.com',
        'localhost',
      ]);

      const extractVerifiedSite = (rawWebsite: string): { officialWebsite: string; domain: string; logoDomain: string } | null => {
        const cleanUrl = sanitizeHttpUrl(rawWebsite);
        if (!cleanUrl || !cleanUrl.startsWith('https://')) return null;
        try {
          const parsed = new URL(cleanUrl);
          const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
          if (!host || !host.includes('.')) return null;
          for (const blocked of blockedHosts) {
            if (host === blocked || host.endsWith(`.${blocked}`)) return null;
          }
          const stripped = host.replace(/^(about|careers|jobs)\./i, '');
          const logoDomain = stripped.includes('.') ? stripped : host;
          return {
            officialWebsite: `${parsed.protocol}//${parsed.hostname}`,
            domain: host,
            logoDomain,
          };
        } catch {
          return null;
        }
      };

      const seenDomains = new Set<string>();
      const seenNames = new Set<string>();
      const verified: Array<{
        id: string;
        name: string;
        officialWebsite: string;
        domain: string;
        logoDomain: string;
      }> = [];

      const dbCompanies = listCompanies({ limit: 60 });
      for (const comp of dbCompanies) {
        if (comp.verificationStatus !== 'Verified' && comp.verificationStatus !== 'Partially Verified') continue;
        const name = clampStr(comp.officialName, 80);
        if (!name || name.length < 2) continue;
        const site = extractVerifiedSite(comp.officialWebsite || '');
        if (!site) continue;
        const nameKey = name.toLowerCase();
        if (seenDomains.has(site.logoDomain) || seenNames.has(nameKey)) continue;
        seenDomains.add(site.logoDomain);
        seenNames.add(nameKey);
        verified.push({
          id: comp.id,
          name,
          officialWebsite: site.officialWebsite,
          domain: site.domain,
          logoDomain: site.logoDomain,
        });
      }

      const openEmployerJobs = listOpenEmployerJobs(60);
      for (const job of openEmployerJobs) {
        const name = clampStr(job.companyName, 80);
        if (!name || name.length < 2) continue;
        const site = extractVerifiedSite(job.companyWebsite || '');
        if (!site) continue;
        const nameKey = name.toLowerCase();
        if (seenDomains.has(site.logoDomain) || seenNames.has(nameKey)) continue;
        seenDomains.add(site.logoDomain);
        seenNames.add(nameKey);
        verified.push({
          id: `emp_${job.id}`,
          name,
          officialWebsite: site.officialWebsite,
          domain: site.domain,
          logoDomain: site.logoDomain,
        });
      }

      res.json({ companies: verified });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // COMPANY INTELLIGENCE BRIEF (with Google Search grounding — requires verified Firebase auth)
  app.post('/api/company/intel', requireFirebaseAuth, aiLimiter, guardAiRoute('/api/company/intel', true), async (req, res) => {
    try {
      const companyName = clampStr(req.body?.companyName, 140);
      const country = clampStr(req.body?.country, 80);
      const lang = clampStr(req.body?.lang, 10) || 'en';

      if (!companyName) {
        res.status(400).json({ error: 'Company name is required.' });
        return;
      }

      const ai = getAiClient();
      const outputLang = getOutputLanguage(lang);

      const prompt = `You are the JOBFOUNDS Company Intelligence Engine.
Research this employer using Google Search: "${companyName}"${country ? ` (focus region: ${country})` : ''}.

Provide factual, verifiable employer intelligence without inventing unverified metrics.
Return ONLY a valid JSON object in ${outputLang}:
{
  "companyName": "${companyName}",
  "officialWebsite": "Official HTTPS corporate website URL or empty string",
  "headquarters": "City, Country",
  "sector": "Industry / Sector",
  "estimatedSize": "Factual headcount range (e.g. 500–1,000 employees) or 'Not publicly disclosed'",
  "overview": "2-3 concise factual sentences describing the company's business and international footprint in ${outputLang}",
  "hiringVelocity": "High" | "Moderate" | "Selective",
  "growthSignals": ["Up to 4 concrete verifiable growth, expansion, funding, or hiring signals in ${outputLang}"],
  "typicalRolesHired": ["Up to 6 typical job families hired by this employer"],
  "careersPortalUrl": "Official HTTPS careers page URL or empty string",
  "verificationNote": "1 concise note in ${outputLang} on official domain authenticity and how candidates should apply safely."
}`;

      const response = await ai.models.generateContent({
        model: MODEL,
        contents: prompt,
        config: { tools: [{ googleSearch: {} }] },
      });

      const parsed = parseJsonFromText<any>(response.text);
      const sources = extractGroundingSources(response);
      res.json({
        ...parsed,
        officialWebsite: sanitizeHttpUrl(parsed.officialWebsite),
        careersPortalUrl: sanitizeHttpUrl(parsed.careersPortalUrl),
        groundingSources: sources,
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Apply mandatory Firebase authentication, rate limits & AI quota tracking to all sensitive AI routes
  app.use(
    '/api/cv/import-file',
    requireFirebaseAuth,
    (req: AuthedRequest, res, next) => {
      const entitlements = getUserEntitlements(req.authUser);
      if (!entitlements.canImportAndEditCv) {
        res.status(403).json({
          error:
            'Votre abonnement est en attente de régularisation. Régularisez votre compte pour importer ou modifier un CV.',
          code: 'STARTER_REQUIRED',
          requiredPlan: 'candidate_starter',
          currentPlan: entitlements.effectivePlanId,
          subscriptionStatus: entitlements.subscriptionStatus,
          feature: 'importation de CV',
        });
        return;
      }
      const q = entitlements.quotas;
      if (
        !entitlements.isAdmin &&
        q &&
        q.monthlyCvGenerationsLimit >= 0 &&
        q.usedCvGenerationsThisMonth >= q.monthlyCvGenerationsLimit
      ) {
        res.status(403).json({
          error: `Quota mensuel d’imports / générations CV atteint (${q.usedCvGenerationsThisMonth}/${q.monthlyCvGenerationsLimit}). Passez au Plan Professionnel ou Premium pour un accès illimité.`,
          code: 'QUOTA_EXCEEDED',
          feature: 'cv_generation',
          used: q.usedCvGenerationsThisMonth,
          limit: q.monthlyCvGenerationsLimit,
          remaining: 0,
        });
        return;
      }
      next();
    },
    uploadLimiter,
    guardAiRoute('/api/cv/import-file', false)
  );
  app.use(
    '/api/cv/guided-draft',
    requireFirebaseAuth,
    (req: AuthedRequest, res, next) => {
      const entitlements = getUserEntitlements(req.authUser);
      if (!entitlements.canImportAndEditCv) {
        res.status(403).json({
          error:
            'Votre abonnement est en attente de régularisation. Régularisez votre compte pour créer ou modifier un CV.',
          code: 'STARTER_REQUIRED',
          requiredPlan: 'candidate_starter',
          currentPlan: entitlements.effectivePlanId,
          subscriptionStatus: entitlements.subscriptionStatus,
          feature: 'création guidée de CV',
        });
        return;
      }
      const q = entitlements.quotas;
      if (
        !entitlements.isAdmin &&
        q &&
        q.monthlyCvGenerationsLimit >= 0 &&
        q.usedCvGenerationsThisMonth >= q.monthlyCvGenerationsLimit
      ) {
        res.status(403).json({
          error: `Quota mensuel de générations CV atteint (${q.usedCvGenerationsThisMonth}/${q.monthlyCvGenerationsLimit}). Passez au Plan Professionnel ou Premium pour un accès illimité.`,
          code: 'QUOTA_EXCEEDED',
          feature: 'cv_generation',
          used: q.usedCvGenerationsThisMonth,
          limit: q.monthlyCvGenerationsLimit,
          remaining: 0,
        });
        return;
      }
      next();
    },
    aiLimiter,
    guardAiRoute('/api/cv/guided-draft', false)
  );
  app.use(
    '/api/cv/offer-match',
    requireFirebaseAuth,
    requireFeatureToggle('canUseAtsOptimization', 'Optimisation ATS'),
    aiLimiter,
    guardAiRoute('/api/cv/offer-match', false)
  );
  app.use(
    '/api/jobs/search',
    requireFirebaseAuth,
    requireFeatureToggle('canUseAdvancedSearch', 'Recherche avancée'),
    aiLimiter,
    guardAiRoute('/api/jobs/search', true)
  );
  app.use(
    '/api/opportunities/discover',
    requireFirebaseAuth,
    requireFeatureToggle('canUseAdvancedSearch', 'Recherche avancée'),
    aiLimiter,
    guardAiRoute('/api/opportunities/discover', true)
  );
  app.use(
    '/api/jobs/verify',
    requireFirebaseAuth,
    requireFeatureToggle('canUseAdvancedSearch', 'Recherche avancée'),
    aiLimiter,
    guardAiRoute('/api/jobs/verify', true)
  );
  app.use('/api/cv/optimize', requireFirebaseAuth, aiLimiter, guardAiRoute('/api/cv/optimize', false));
  app.use(
    '/api/ats/analyze',
    requireFirebaseAuth,
    requireFeatureToggle('canUseAtsOptimization', 'Optimisation ATS'),
    aiLimiter,
    guardAiRoute('/api/ats/analyze', false)
  );
  app.use('/api/match/evaluate', requireFirebaseAuth, aiLimiter, guardAiRoute('/api/match/evaluate', false));
  app.use(
    '/api/recruiters/find',
    requireFirebaseAuth,
    requireFeatureToggle('canUseAdvancedSearch', 'Recherche avancée'),
    aiLimiter,
    guardAiRoute('/api/recruiters/find', true)
  );
  app.use(
    '/api/interview/simulate',
    requireFirebaseAuth,
    requireFeatureToggle('canUseInterviewCoach', 'Coach d’entretien'),
    aiLimiter,
    guardAiRoute('/api/interview/simulate', false)
  );
  app.use(
    '/api/watchlist/check',
    requireFirebaseAuth,
    requireFeatureToggle('canUseAdvancedSearch', 'Recherche avancée'),
    aiLimiter,
    guardAiRoute('/api/watchlist/check', true)
  );
  app.use('/api/career/assist', requireFirebaseAuth, aiLimiter, guardAiRoute('/api/career/assist', true));

  // MODULE 1 — GLOBAL JOB SEARCH (with live Google Search grounding)
  app.post('/api/jobs/search', async (req, res) => {
    try {
      const {
        query = '',
        country = '',
        city = '',
        workMode = '',
        contractType = '',
        experienceLevel = '',
        degree = '',
        skills = '',
        languages = '',
        minSalary = '',
        company = '',
        datePosted = '',
        lang = 'en',
      } = req.body ?? {};

      const ai = getAiClient();
      const outputLang = getOutputLanguage(lang);

      const prompt = `You are the JOBFOUNDS Global Job Search Intelligence Engine.
Search the web right now for real, current, active, verifiable job openings matching these user criteria across ALL regions of the world (Europe, North America, Latin America, Caribbean, Africa, Asia, Oceania):
- Role / Keywords: ${query || 'Software Engineering, Product, Finance, Operations, Healthcare, or Data roles'}
- Target Country / Continent: ${country || 'Worldwide (Europe, North America, Latin America, Caribbean, Africa, Asia, Oceania)'}
- City: ${city || 'Any'}
- Work Mode: ${workMode || 'Any (Remote / Hybrid / On-site)'}
- Contract Type: ${contractType || 'Any (Full-time / Part-time / Contract / Internship / Freelance)'}
- Experience Level: ${experienceLevel || 'Any'}
- Degree Required: ${degree || 'Any'}
- Skills: ${skills || 'Any'}
- Languages: ${languages || 'Any'}
- Minimum Salary: ${minSalary || 'Any'}
- Company: ${company || 'Any'}
- Recency: ${datePosted || 'Recent (active openings only)'}

Return ONLY a valid JSON object (no markdown commentary outside the JSON):
{
  "searchSummary": "Short factual summary in ${outputLang}",
  "jobs": [
    {
      "id": "unique-slug",
      "title": "Exact job title",
      "company": "Real company name",
      "country": "Exact country name matching the requested geography",
      "city": "City name or Remote",
      "workMode": "Remote" | "Hybrid" | "On-site",
      "contractType": "Full-time" | "Part-time" | "Contract" | "Internship" | "Freelance",
      "experienceLevel": "Junior" | "Mid-level" | "Senior" | "Lead / Executive",
      "degreeRequired": "e.g. Master's / Bachelor's / Not specified",
      "salaryRange": "e.g. 68,000 - 85,000 EUR or Non communiqué",
      "salaryMinAnnualUsd": 75000,
      "languages": ["French", "English"],
      "skills": ["Skill 1", "Skill 2", "Skill 3", "Skill 4"],
      "publishedDate": "YYYY-MM-DD",
      "applicationDeadline": "YYYY-MM-DD or empty string",
      "sourceName": "Exact job board or company careers site name",
      "sourceUrl": "Real verifiable HTTPS URL from search results",
      "verificationStatus": "Verified" | "Partially Verified" | "Unverified" | "Suspicious" | "Expired",
      "verificationSummary": "One factual sentence explaining why this status was assigned in ${outputLang}",
      "description": "Concise 2-3 sentence summary of actual responsibilities and requirements in ${outputLang}",
      "recruiterHint": "Identified hiring department or careers contact channel",
      "visaSponsorship": "Available" | "Case-by-case" | "Not specified"
    }
  ]
}

STRICT RULES:
1. Return between 5 and 10 real, currently active job opportunities grounded in your Google Search results.
2. STRICT GEOGRAPHIC HONESTY: If the user specifies a country or region (e.g. Haïti, Sénégal, Brésil, Maroc, Canada, Japon, Australie, Caraïbes, Afrique, Amérique latine), prioritize real active listings located in or explicitly open to that exact country/region. Never restrict results artificially to Europe/US when another country was requested.
3. NEVER return expired listings, fake companies, or jobs without a real verifiable HTTPS sourceUrl.
4. Never guarantee authenticity if evidence is incomplete — use "Partially Verified" or "Unverified" honestly when official corporate career pages cannot be directly corroborated.
5. Write all summaries, descriptions, and verificationSummary in ${outputLang}.`;

      const response = await ai.models.generateContent({
        model: MODEL,
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });

      const parsed = parseJsonFromText<{ searchSummary: string; jobs: any[] }>(response.text);
      const sources = extractGroundingSources(response);
      const seen = new Set<string>();
      const validJobs = (Array.isArray(parsed.jobs) ? parsed.jobs : [])
        .filter((j: any) => {
          const cleanUrl = sanitizeHttpUrl(j?.sourceUrl);
          if (!cleanUrl || !j?.title || !j?.company) return false;
          const verifLower = String(j.verificationStatus || '').toLowerCase();
          if (verifLower === 'expired' || verifLower === 'suspicious') return false;
          if (detectScamRedFlags(`${j.title} ${j.description || ''} ${j.salaryRange || ''}`).length > 0) {
            return false;
          }
          if (j.applicationDeadline) {
            const dl = Date.parse(String(j.applicationDeadline));
            if (!Number.isNaN(dl) && dl < Date.now() - 86_400_000) return false;
          }
          const key = `${String(j.company).toLowerCase().trim()}::${String(j.title).toLowerCase().trim()}::${String(j.city || '').toLowerCase().trim()}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .map((j: any, idx: number) => {
          const cleanUrl = sanitizeHttpUrl(j.sourceUrl)!;
          const rawMode = String(j.workMode || '').trim();
          const workModeNorm =
            rawMode === 'Remote' || rawMode === 'Hybrid' || rawMode === 'On-site'
              ? rawMode
              : /remote|distanc/i.test(rawMode)
                ? 'Remote'
                : /hybrid/i.test(rawMode)
                  ? 'Hybrid'
                  : 'On-site';
          const rawContract = String(j.contractType || '').trim();
          const contractNorm =
            rawContract === 'Full-time' ||
            rawContract === 'Part-time' ||
            rawContract === 'Contract' ||
            rawContract === 'Internship' ||
            rawContract === 'Freelance'
              ? rawContract
              : 'Full-time';
          const rawVerif = String(j.verificationStatus || '').trim();
          const verifNorm =
            rawVerif === 'Verified' ||
            rawVerif === 'Partially Verified' ||
            rawVerif === 'Unverified'
              ? rawVerif
              : 'Partially Verified';
          return {
            id: clampStr(j.id || `ai_job_${Date.now()}_${idx}`, 120),
            title: clampStr(j.title, 180),
            company: clampStr(j.company, 140),
            country: clampStr(j.country || country || 'International', 80),
            city: clampStr(j.city || city || (workModeNorm === 'Remote' ? 'Remote' : ''), 80),
            workMode: workModeNorm,
            contractType: contractNorm,
            experienceLevel: clampStr(j.experienceLevel || 'All levels', 60),
            degreeRequired: clampStr(j.degreeRequired || 'Not specified', 80),
            salaryRange: clampStr(j.salaryRange || (lang === 'fr' ? 'Non communiqué' : 'Not specified'), 80),
            salaryMinAnnualUsd: Number.isFinite(Number(j.salaryMinAnnualUsd))
              ? Number(j.salaryMinAnnualUsd)
              : undefined,
            languages: Array.isArray(j.languages)
              ? j.languages.map((l: any) => clampStr(l, 40)).filter(Boolean).slice(0, 6)
              : ['English'],
            skills: Array.isArray(j.skills)
              ? j.skills.map((s: any) => clampStr(s, 50)).filter(Boolean).slice(0, 12)
              : [],
            publishedDate: clampStr(j.publishedDate || new Date().toISOString().slice(0, 10), 20),
            applicationDeadline: j.applicationDeadline ? clampStr(j.applicationDeadline, 20) : undefined,
            sourceName: clampStr(j.sourceName || 'Web Search', 80),
            sourceUrl: cleanUrl,
            verificationStatus: verifNorm,
            verificationSummary: clampStr(
              j.verificationSummary ||
                (lang === 'fr'
                  ? 'Offre repérée via recherche web en direct — vérifiez les détails sur le lien officiel.'
                  : 'Opening found via live web search — verify full details on the official link.'),
              280
            ),
            description: clampStr(j.description || '', 1200),
            recruiterHint: j.recruiterHint ? clampStr(j.recruiterHint, 120) : undefined,
            visaSponsorship: clampStr(j.visaSponsorship || 'Not specified', 60),
          };
        });

      res.json({
        searchSummary: parsed.searchSummary || '',
        jobs: validJobs,
        groundingSources: sources,
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // MODULE 2 — HIDDEN JOB OPPORTUNITY DISCOVERY (with live Google Search grounding)
  app.post('/api/opportunities/discover', async (req, res) => {
    try {
      const {
        sector = '',
        country = '',
        city = '',
        roleFocus = '',
        companyQuery = '',
        lang = 'en',
      } = req.body ?? {};

      const ai = getAiClient();
      const outputLang = getOutputLanguage(lang);

      const prompt = `You are the JOBFOUNDS Hidden Job Opportunity Discovery Engine.
Search the web for REAL recent corporate expansion signals, fundraising rounds, new office openings, major public contracts, M&A activity, or hiring campaigns that reveal hidden or upcoming recruitment needs.

User criteria:
- Sector: ${sector || 'Technology, FinTech, Clean Energy, Healthcare, Consulting, Industrial'}
- Country: ${country || 'Global (Europe, North America, Asia-Pacific)'}
- City: ${city || 'Any'}
- Target Roles / Professions: ${roleFocus || 'Product, Engineering, Operations, Sales, Finance, Data'}
- Specific Company (optional): ${companyQuery || 'Any growing companies'}

CRITICAL CLASSIFICATION RULE (MANDATORY — NEVER VIOLATE):
1. "Confirmed Job": An official public job listing currently exists for this specific need.
2. "Active Hiring Signal": Verifiable recent public evidence shows the company is actively recruiting, even if the specific role is not yet posted.
3. "Potential Hiring Opportunity": Public growth signals suggest a probable upcoming staffing need, WITHOUT confirmed active recruitment.
NEVER present a hypothesis or growth signal as a "Confirmed Job".

Return ONLY a valid JSON object:
{
  "radarSummary": "Brief factual intelligence overview in ${outputLang}",
  "opportunities": [
    {
      "id": "opp-slug",
      "company": "Real company name",
      "country": "Country",
      "location": "City, Country",
      "sector": "Industry sector",
      "classification": "Confirmed Job" | "Active Hiring Signal" | "Potential Hiring Opportunity",
      "potentialRoles": ["Role 1", "Role 2", "Role 3"],
      "detectionReason": "Specific verifiable trigger in ${outputLang}",
      "signalEvidence": "2 sentences citing the concrete public announcement or hiring signal in ${outputLang}",
      "sourceName": "Publication or official company newsroom name",
      "sourceUrl": "Real URL from search results",
      "detectedDate": "YYYY-MM-DD",
      "confidenceScore": 78,
      "confidenceJustification": "Clear explanation of confidence level in ${outputLang}",
      "professionalContact": {
        "nameOrDepartment": "Talent Acquisition / VP Engineering / Careers Desk",
        "channel": "Official Careers Portal / LinkedIn Talent Team / Press Contact",
        "url": "Official company website or careers URL"
      },
      "spontaneousOutreachAngle": "Concrete angle for a spontaneous application in ${outputLang}"
    }
  ]
}

Return 6 diverse, factual, verifiable opportunities. Write all narrative text in ${outputLang}.`;

      const response = await ai.models.generateContent({
        model: MODEL,
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });

      const parsed = parseJsonFromText<{ radarSummary: string; opportunities: any[] }>(response.text);
      const sources = extractGroundingSources(response);

      res.json({
        radarSummary: parsed.radarSummary || '',
        opportunities: Array.isArray(parsed.opportunities) ? parsed.opportunities : [],
        groundingSources: sources,
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // MODULE 3 — JOB AUTHENTICITY & VERIFICATION ENGINE (Google Search + Direct Live URL Context Inspection)
  app.post('/api/jobs/verify', async (req, res) => {
    try {
      const companyName = clampStr(req.body?.companyName, 160);
      const jobTitle = clampStr(req.body?.jobTitle, 180);
      const rawJobUrl = clampStr(req.body?.jobUrl, 1000);
      const contactEmail = clampStr(req.body?.contactEmail, 200);
      const salaryOffered = clampStr(req.body?.salaryOffered, 120);
      const jobText = clampStr(req.body?.jobText, 12000);
      const lang = clampStr(req.body?.lang, 10) || 'en';

      if (!companyName && !rawJobUrl && !jobText) {
        res.status(400).json({ error: 'Please provide at least a company name, job URL, or offer text.' });
        return;
      }

      const ai = getAiClient();
      const outputLang = getOutputLanguage(lang);
      const hasValidHttpUrl = isSafePublicHttpUrl(rawJobUrl);
      const jobUrl = hasValidHttpUrl ? rawJobUrl : '';

      const prompt = `You are the JOBFOUNDS Job Authenticity & Verification Engine.
Investigate this job offer thoroughly using Google Search${hasValidHttpUrl ? ' AND by directly inspecting the live webpage at the provided Offer URL using URL Context' : ''} to assess its authenticity, expiration status, domain spoofing, and fraud risk.

Offer details submitted by user:
- Company Name: ${companyName || 'Not provided'}
- Job Title: ${jobTitle || 'Not provided'}
- Offer URL: ${jobUrl || 'Not provided'}
- Recruiter / Contact Email: ${contactEmail || 'Not provided'}
- Offered Salary: ${salaryOffered || 'Not provided'}
- Job Offer Text: ${jobText || 'Not provided'}

Evaluate ALL 10 criteria:
1. Existence de l'entreprise (Company legal/public existence)
2. Site officiel (Official corporate website match)
3. Domaine professionnel (Corporate email/URL domain authenticity vs free webmail/spoofed domain)
4. Cohérence de l'annonce (Role, salary, and requirements coherence)
5. Coordonnées officielles (Presence of verifiable official contact info)
6. Réputation de l'entreprise (Public employer reputation)
7. Signalements éventuels (Known scam alerts or complaints)
8. Duplications (Signs of mass-duplicated or scraped reposts)
9. Expiration (Check live page content if URL provided — whether the posting appears active or expired/404/closed)
10. Signes d'escroquerie (Advance-fee, Telegram/WhatsApp-only interviews, unrealistic pay, identity harvesting)

STRICT EPISTEMIC RULE:
NEVER guarantee authenticity ("Verified") when proof is insufficient!

Return ONLY a valid JSON object:
{
  "status": "Verified" | "Partially Verified" | "Unverified" | "Suspicious" | "Expired",
  "trustScore": 0-100,
  "verdictHeadline": "Clear concise verdict in ${outputLang}",
  "verdictExplanation": "Detailed objective reasoning in ${outputLang}, explicitly noting what was observed on the live URL (if inspected) and any missing evidence",
  "officialWebsite": "Verified official website URL or 'Non vérifié'",
  "officialDomain": "e.g. company.com or 'Inconnu'",
  "liveUrlFindings": "Summary of what direct URL inspection revealed (page active/expired/unreachable/domain mismatch) in ${outputLang}",
  "checks": [
    {
      "criterion": "Criterion label in ${outputLang}",
      "result": "Pass" | "Warning" | "Fail" | "Insufficient Data",
      "detail": "Factual finding in ${outputLang}"
    }
  ],
  "greenFlags": ["Factual positive signals in ${outputLang}"],
  "redFlags": ["Specific risk or missing-evidence warnings in ${outputLang}"],
  "recommendedNextSteps": ["Concrete protective actions for the candidate in ${outputLang}"]
}`;

      const tools: any[] = [{ googleSearch: {} }];
      if (hasValidHttpUrl) {
        tools.push({ urlContext: {} });
      }

      const response = await ai.models.generateContent({
        model: MODEL,
        contents: prompt,
        config: { tools },
      });

      const parsed = parseJsonFromText<any>(response.text);
      const sources = extractGroundingSources(response);

      res.json({
        ...parsed,
        urlInspected: hasValidHttpUrl,
        groundingSources: sources,
        checkedAt: new Date().toISOString(),
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // MODULE 4 — REAL PDF / DOCX / DOC / TXT / IMAGE CV IMPORT (STRICT VALIDATION & HONEST EXTRACTION)
  app.post('/api/cv/import-file', async (req, res) => {
    try {
      const { fileName = '', mimeType = '', base64Data = '', lang = 'fr' } = req.body ?? {};
      const { cv, report } = await processImportedCvFile({
        fileName: String(fileName || ''),
        mimeType: String(mimeType || ''),
        base64Data: String(base64Data || ''),
        lang: String(lang || 'fr'),
        model: MODEL,
        getAiClient,
      });

      res.json({
        ...cv,
        extractionReport: report,
      });
    } catch (err) {
      if (err instanceof CvImportValidationError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
        return;
      }
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // MODULE 4B — OPTION B: AI-GUIDED STEP-BY-STEP CV CREATION FROM SCRATCH (STRICTLY FACTUAL)
  app.post('/api/cv/guided-draft', async (req: AuthedRequest, res) => {
    try {
      const { draft = {}, lang = 'fr' } = req.body ?? {};
      const outputLang = getOutputLanguage(lang);
      const fr = String(lang || 'fr').toLowerCase().startsWith('fr');

      const normalizedInput = normalizeParsedCv(draft);
      if (!normalizedInput.fullName && !normalizedInput.headline && normalizedInput.experiences.length === 0) {
        res.status(400).json({
          error: fr
            ? 'Renseignez au minimum votre nom, poste visé ou une expérience avant de générer votre CV.'
            : 'Please enter at least your name, target role, or one experience before generating your CV.',
        });
        return;
      }

      const integrityRule =
        'ABSOLUTE INTEGRITY RULE: Polish ONLY the real facts provided by the candidate. NEVER invent employers, degrees, certifications, dates, metrics, or skills not provided by the user. Craft a crisp 3-sentence professional summary and clean ATS-friendly action-verb highlights strictly from the user’s real inputs.';

      try {
        const ai = getAiClient();
        const contents = `Polish this candidate's real step-by-step CV answers in ${outputLang}. Improve clarity, executive phrasing, and ATS readability while keeping every single fact 100% truthful.\n\nCANDIDATE INPUTS:\n${JSON.stringify(normalizedInput)}`;
        const config = {
          systemInstruction: integrityRule,
          responseMimeType: 'application/json' as const,
          responseSchema: EXPANDED_CV_PARSE_SCHEMA,
        };
        let response;
        try {
          response = await ai.models.generateContent({
            model: FALLBACK_MODEL,
            contents,
            config,
          });
        } catch {
          response = await ai.models.generateContent({
            model: MODEL,
            contents,
            config: { ...config, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
          });
        }
        const parsed = normalizeParsedCv(parseJsonFromText(response.text));
        res.json({
          cv: {
            ...normalizedInput,
            ...parsed,
            fullName: parsed.fullName || normalizedInput.fullName,
            email: parsed.email || normalizedInput.email,
            phone: parsed.phone || normalizedInput.phone,
            location: parsed.location || normalizedInput.location,
            linkedin: parsed.linkedin || normalizedInput.linkedin,
            experiences: parsed.experiences.length > 0 ? parsed.experiences : normalizedInput.experiences,
            education: parsed.education.length > 0 ? parsed.education : normalizedInput.education,
            skills: parsed.skills.length > 0 ? parsed.skills : normalizedInput.skills,
            softSkills: parsed.softSkills.length > 0 ? parsed.softSkills : normalizedInput.softSkills,
            languages: parsed.languages.length > 0 ? parsed.languages : normalizedInput.languages,
            certifications:
              parsed.certifications.length > 0 ? parsed.certifications : normalizedInput.certifications,
            projects: parsed.projects.length > 0 ? parsed.projects : normalizedInput.projects,
            otherInfo: parsed.otherInfo || normalizedInput.otherInfo,
          },
          aiPolished: true,
        });
        return;
      } catch {
        // Deterministic factual synthesis fallback
        const fallbackSummary =
          normalizedInput.summary ||
          (fr
            ? `${normalizedInput.headline || 'Professionnel'} basé(e) à ${normalizedInput.location || 'l’international'}, disposant de compétences avérées en ${normalizedInput.skills.slice(0, 5).join(', ') || 'son domaine d’expertise'}.`
            : `${normalizedInput.headline || 'Professional'} based in ${normalizedInput.location || 'international markets'}, bringing verified strengths in ${normalizedInput.skills.slice(0, 5).join(', ') || 'core domain competencies'}.`);
        res.json({
          cv: {
            ...normalizedInput,
            summary: fallbackSummary,
          },
          aiPolished: false,
        });
      }
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // MODULE 4C — JOB OFFER VS CV ATS COMPARISON (ZERO FABRICATION)
  app.post('/api/cv/offer-match', async (req: AuthedRequest, res) => {
    try {
      const { cvData = {}, offerText = '', lang = 'fr' } = req.body ?? {};
      if (!String(offerText || '').trim()) {
        res.status(400).json({
          error:
            String(lang).startsWith('fr')
              ? 'Sélectionnez une offre ou collez sa description pour lancer la comparaison ATS.'
              : 'Select a job offer or paste its description to run ATS comparison.',
        });
        return;
      }

      const result = await analyzeCvAgainstOffer({
        cv: cvData,
        offerText: String(offerText),
        lang: String(lang || 'fr'),
        model: MODEL,
        getAiClient,
      });
      res.json(result);
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // MODULE 4 — AI CV BUILDER (Grammar, Optimization, Tailoring, Cover Letter, Text Parsing)
  app.post('/api/cv/optimize', requireFirebaseAuth, async (req: AuthedRequest, res) => {
    try {
      const { action, cvData, rawText = '', targetJob = '', lang = 'en' } = req.body ?? {};
      const entitlements = getUserEntitlements(req.authUser);

      // Server-side Free vs Professional vs Premium enforcement:
      // Free & Professional allow CV import_parse and standard grammar/text updates (correct), while Premium ($29.99/mo) unlocks cover_letter, optimize, and tailor.
      if ((action === 'import_parse' || action === 'correct') && !entitlements.canImportAndEditCv) {
        res.status(403).json({
          error:
            'Régularisez votre abonnement pour importer et mettre à jour votre CV.',
          code: 'STARTER_REQUIRED',
          requiredPlan: 'candidate_starter',
          currentPlan: entitlements.effectivePlanId,
          feature: action,
        });
        return;
      }
      if (action === 'cover_letter' && !entitlements.canGenerateCoverLetters) {
        res.status(403).json({
          error:
            'La création automatique de lettres de motivation est réservée au Plan Premium (29,99 $ / mois).',
          code: 'PREMIUM_REQUIRED',
          requiredPlan: 'candidate_premium',
          currentPlan: entitlements.effectivePlanId,
          feature: 'cover_letter',
        });
        return;
      }
      if (action === 'cover_letter' && !entitlements.isAdmin && entitlements.quotas) {
        const q = entitlements.quotas;
        if (q.monthlyCoverLettersLimit >= 0 && q.usedCoverLettersThisMonth >= q.monthlyCoverLettersLimit) {
          res.status(403).json({
            error: `Quota mensuel de lettres de motivation atteint (${q.usedCoverLettersThisMonth}/${q.monthlyCoverLettersLimit}).`,
            code: 'QUOTA_EXCEEDED',
            feature: 'cover_letter',
            used: q.usedCoverLettersThisMonth,
            limit: q.monthlyCoverLettersLimit,
            remaining: 0,
          });
          return;
        }
      }
      if ((action === 'optimize' || action === 'tailor') && (!entitlements.canOptimizeCv || !entitlements.canUseAtsOptimization)) {
        res.status(403).json({
          error:
            'L’optimisation ATS et l’adaptation avancée du CV ne sont pas activées sur votre forfait actuel.',
          code: 'FEATURE_DISABLED',
          requiredPlan: 'candidate_premium',
          currentPlan: entitlements.effectivePlanId,
          feature: 'canUseAtsOptimization',
        });
        return;
      }
      if (action !== 'cover_letter' && !entitlements.isAdmin && entitlements.quotas) {
        const q = entitlements.quotas;
        if (q.monthlyCvGenerationsLimit >= 0 && q.usedCvGenerationsThisMonth >= q.monthlyCvGenerationsLimit) {
          res.status(403).json({
            error: `Quota mensuel de générations/traitements CV atteint (${q.usedCvGenerationsThisMonth}/${q.monthlyCvGenerationsLimit}). Passez au Plan Professionnel ou Premium pour un accès illimité.`,
            code: 'QUOTA_EXCEEDED',
            feature: 'cv_generation',
            used: q.usedCvGenerationsThisMonth,
            limit: q.monthlyCvGenerationsLimit,
            remaining: 0,
          });
          return;
        }
      }

      const ai = getAiClient();
      const outputLang = getOutputLanguage(lang);

      const integrityRule = `ABSOLUTE INTEGRITY RULE: You MUST NEVER invent, fabricate, or hallucinate any degree, diploma, employer, job title, date, certification, or skill that is not already explicitly present in the candidate's provided data. Only improve clarity, grammar, structure, action verbs, and alignment using truthful facts provided by the user. If the target job requires skills missing from the CV, report them honestly in "honestGapNotes" instead of fabricating them.`;

      if (action === 'cover_letter') {
        const response = await ai.models.generateContent({
          model: MODEL,
          contents: `Draft a crisp, executive, authentic cover letter in ${outputLang} based strictly on the candidate's CV and the target job.\n\nCandidate CV:\n${JSON.stringify(cvData)}\n\nTarget Role / Company:\n${targetJob}`,
          config: {
            systemInstruction: integrityRule,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                subject: { type: Type.STRING },
                letter: { type: Type.STRING },
                honestGapNotes: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: ['subject', 'letter', 'honestGapNotes'],
            },
          },
        });
        if (req.authUser?.uid) {
          logAiUsage({ uid: req.authUser.uid, endpoint: 'cv:cover_letter', model: MODEL, status: 'ok', latencyMs: 0 });
        }
        res.json(parseJsonFromText(response.text));
        return;
      }

      if (action === 'import_parse') {
        const cleanRaw = String(rawText || '').trim();
        if (cleanRaw.length < 25) {
          res.status(400).json({
            error:
              String(lang).startsWith('fr')
                ? 'Le texte collé est trop court pour contenir un CV exploitable.'
                : 'Pasted text is too short to contain a valid resume.',
          });
          return;
        }
        try {
          const response = await ai.models.generateContent({
            model: MODEL,
            contents: `Extract ALL structured CV data faithfully from this raw resume text (fullName, headline, email, phone, location, linkedin, summary, experiences, education, technical skills, softSkills, languages, certifications, projects, otherInfo). Preserve every fact faithfully without inventing anything missing. Output text in the original resume's language or ${outputLang}.\n\nRAW CV TEXT:\n${cleanRaw.slice(0, 32000)}`,
            config: {
              systemInstruction: integrityRule,
              responseMimeType: 'application/json',
              responseSchema: EXPANDED_CV_PARSE_SCHEMA,
            },
          });
          const parsed = normalizeParsedCv(parseJsonFromText(response.text));
          if (hasSubstantiveCvContent(parsed)) {
            if (req.authUser?.uid) {
              logAiUsage({ uid: req.authUser.uid, endpoint: 'cv:generate', model: MODEL, status: 'ok', latencyMs: 0 });
            }
            res.json({
              ...parsed,
              extractionReport: buildExtractionReport({
                fileName: 'pasted_cv.txt',
                format: 'txt',
                sizeBytes: Buffer.byteLength(cleanRaw, 'utf8'),
                extractedChars: cleanRaw.length,
                method: 'gemini_structured',
                parsed,
              }),
            });
            return;
          }
        } catch {
          // Fallback to deterministic parser below
        }
        const deterministic = parseCvTextDeterministically(cleanRaw);
        if (!hasSubstantiveCvContent(deterministic)) {
          res.status(422).json({
            error:
              String(lang).startsWith('fr')
                ? 'Impossible d’identifier des informations de CV structurées dans ce texte. Vérifiez le contenu collé.'
                : 'Could not extract structured CV fields from this text. Please verify the pasted content.',
          });
          return;
        }
        res.json({
          ...deterministic,
          extractionReport: buildExtractionReport({
            fileName: 'pasted_cv.txt',
            format: 'txt',
            sizeBytes: Buffer.byteLength(cleanRaw, 'utf8'),
            extractedChars: cleanRaw.length,
            method: 'deterministic_parser',
            parsed: deterministic,
          }),
        });
        return;
      }

      const modeInstructions: Record<string, string> = {
        correct: `Correct grammar, spelling, punctuation, and awkward phrasing across the CV in ${outputLang}. Keep facts 100% identical.`,
        optimize: `Refine wording, action verbs, and executive clarity across the summary and experience highlights in ${outputLang} for strong recruiter readability. Keep all employers, dates, degrees, and skills strictly truthful.`,
        tailor: `Adapt and prioritize the candidate's existing truthful summary, highlights, and skill ordering in ${outputLang} to match this target job description:\n${targetJob}\nNever add skills or degrees the candidate does not possess; list genuine gaps in honestGapNotes.`,
      };

      const response = await ai.models.generateContent({
        model: MODEL,
        contents: `${modeInstructions[action] || modeInstructions.optimize}\n\nCURRENT CV JSON:\n${JSON.stringify(cvData)}`,
        config: {
          systemInstruction: integrityRule,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING },
              summary: { type: Type.STRING },
              experiences: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    role: { type: Type.STRING },
                    company: { type: Type.STRING },
                    location: { type: Type.STRING },
                    period: { type: Type.STRING },
                    highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ['id', 'role', 'company', 'location', 'period', 'highlights'],
                },
              },
              skills: { type: Type.ARRAY, items: { type: Type.STRING } },
              changeLog: { type: Type.ARRAY, items: { type: Type.STRING } },
              honestGapNotes: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['headline', 'summary', 'experiences', 'skills', 'changeLog', 'honestGapNotes'],
          },
        },
      });

      if (req.authUser?.uid) {
        logAiUsage({ uid: req.authUser.uid, endpoint: 'cv:generate', model: MODEL, status: 'ok', latencyMs: 0 });
      }
      res.json(parseJsonFromText(response.text));
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // MODULE 5 — ATS RESUME ANALYZER (Premium only, enforced server-side)
  app.post(
    '/api/ats/analyze',
    requireFirebaseAuth,
    requirePremiumPlan('analyse approfondie du CV et audit ATS'),
    async (req: AuthedRequest, res) => {
      try {
        const { cvText = '', jobDescription = '', lang = 'en' } = req.body ?? {};
      if (!cvText.trim() || !jobDescription.trim()) {
        res.status(400).json({ error: 'Both CV content and job description are required.' });
        return;
      }

      const ai = getAiClient();
      const outputLang = getOutputLanguage(lang);

      const response = await ai.models.generateContent({
        model: MODEL,
        contents: `Perform a rigorous ATS (Applicant Tracking System) audit comparing the candidate's CV against the target job description. Respond entirely in ${outputLang}.

CANDIDATE CV:
${cvText}

TARGET JOB DESCRIPTION:
${jobDescription}`,
        config: {
          systemInstruction:
            'You are an enterprise ATS Resume Analyzer. Be concrete, objective, and explain every score clearly. Never suggest fabricating qualifications; recommend truthful phrasing and structural improvements.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              overallScore: { type: Type.INTEGER },
              keywordMatchScore: { type: Type.INTEGER },
              skillsScore: { type: Type.INTEGER },
              structureScore: { type: Type.INTEGER },
              experienceAlignmentScore: { type: Type.INTEGER },
              matchedKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
              missingKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
              matchedSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
              missingSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
              missingInformation: { type: Type.ARRAY, items: { type: Type.STRING } },
              structureAudit: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    section: { type: Type.STRING },
                    status: { type: Type.STRING },
                    feedback: { type: Type.STRING },
                  },
                  required: ['section', 'status', 'feedback'],
                },
              },
              recommendations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    priority: { type: Type.STRING },
                    title: { type: Type.STRING },
                    detail: { type: Type.STRING },
                  },
                  required: ['priority', 'title', 'detail'],
                },
              },
              detailedReport: { type: Type.STRING },
            },
            required: [
              'overallScore',
              'keywordMatchScore',
              'skillsScore',
              'structureScore',
              'experienceAlignmentScore',
              'matchedKeywords',
              'missingKeywords',
              'matchedSkills',
              'missingSkills',
              'missingInformation',
              'structureAudit',
              'recommendations',
              'detailedReport',
            ],
          },
        },
      });

      res.json(parseJsonFromText(response.text));
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // MODULE 6 — SMART JOB MATCHING (Explainable 9-dimension analysis — Premium only, enforced server-side)
  app.post(
    '/api/match/evaluate',
    requireFirebaseAuth,
    requirePremiumPlan('matching avancé sur 9 critères'),
    async (req: AuthedRequest, res) => {
      try {
        const { profile, job, lang = 'en' } = req.body ?? {};
      if (!profile || !job) {
        res.status(400).json({ error: 'Candidate profile and job details are required.' });
        return;
      }

      const ai = getAiClient();
      const outputLang = getOutputLanguage(lang);

      const response = await ai.models.generateContent({
        model: MODEL,
        contents: `Evaluate explainable compatibility between this candidate profile and job across ALL 9 mandatory dimensions (return EXACTLY 9 items in "dimensions" in this exact order):
1. Compétences (Skills)
2. Expérience professionnelle (Professional Experience)
3. Formation et diplômes (Education & Degrees)
4. Langues (Languages)
5. Localisation et mobilité (Location, Mobility & Work Mode)
6. Autorisation de travail et visa (Work Authorization & Visa)
7. Disponibilité (Availability)
8. Prétentions salariales (Salary Expectations)
9. Fiabilité de la source de l'offre (Offer Source Reliability & Verification Status)

Respond entirely in ${outputLang}. Remind clearly that this score is an explainable decision-support insight, never an automated hiring decision.

CANDIDATE PROFILE:
${JSON.stringify(profile)}

JOB:
${JSON.stringify(job)}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              overallScore: { type: Type.INTEGER },
              summary: { type: Type.STRING },
              advisoryNotice: { type: Type.STRING },
              dimensions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    score: { type: Type.INTEGER },
                    explanation: { type: Type.STRING },
                  },
                  required: ['name', 'score', 'explanation'],
                },
              },
              strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
              gapsToAddress: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['overallScore', 'summary', 'advisoryNotice', 'dimensions', 'strengths', 'gapsToAddress'],
          },
        },
      });

      const parsed = parseJsonFromText<any>(response.text);
      const defaultNineNames =
        lang === 'fr'
          ? [
              'Compétences',
              'Expérience professionnelle',
              'Formation et diplômes',
              'Langues',
              'Localisation et mobilité',
              'Autorisation de travail et visa',
              'Disponibilité',
              'Prétentions salariales',
              'Fiabilité de la source de l’offre',
            ]
          : [
              'Skills',
              'Professional Experience',
              'Education & Degrees',
              'Languages',
              'Location & Mobility',
              'Work Authorization & Visa',
              'Availability',
              'Salary Expectations',
              'Offer Source Reliability',
            ];
      const rawDims = Array.isArray(parsed?.dimensions) ? parsed.dimensions : [];
      const sourceRelFallback =
        job.verificationStatus === 'Verified'
          ? 94
          : job.verificationStatus === 'Partially Verified'
            ? 74
            : 45;
      const normalizedDims = defaultNineNames.map((label, idx) => {
        const existing = rawDims[idx];
        if (existing && typeof existing.score === 'number') {
          return {
            name: String(existing.name || label),
            score: Math.max(0, Math.min(100, Math.round(existing.score))),
            explanation: String(existing.explanation || ''),
          };
        }
        return {
          name: label,
          score: idx === 8 ? sourceRelFallback : 65,
          explanation:
            idx === 8
              ? lang === 'fr'
                ? `Statut de vérification de la source : ${job.verificationStatus || 'Non vérifié'} (${job.sourceName || 'Source externe'}).`
                : `Source verification status: ${job.verificationStatus || 'Unverified'} (${job.sourceName || 'External source'}).`
              : lang === 'fr'
                ? 'Information partiellement renseignée dans le profil ou l’annonce.'
                : 'Partially specified in candidate profile or job listing.',
        };
      });

      res.json({
        ...parsed,
        dimensions: normalizedDims,
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // RECRUITER & HR DECISION-MAKER DIRECTORY FINDER (Google Search Grounding + Live DNS MX Verification)
  app.post('/api/recruiters/find', async (req, res) => {
    try {
      const { company = '', country = '', department = '', lang = 'en' } = req.body ?? {};
      if (!company.trim()) {
        res.status(400).json({ error: 'Company name is required.' });
        return;
      }

      const ai = getAiClient();
      const outputLang = getOutputLanguage(lang);

      const prompt = `You are the JOBFOUNDS Verified Recruiter & HR Decision-Maker Finder.
Use Google Search to identify ONLY real, publicly verifiable HR leaders, Talent Acquisition contacts, hiring departments, official career portals, and officially published corporate recruiting channels for:
- Company: ${company}
- Country / Region: ${country || 'Global / HQ'}
- Department / Role Focus: ${department || 'Talent Acquisition & Hiring Leadership'}

ZERO-FABRICATION RULE:
- NEVER invent a person's name, personal email address, or profile URL.
- If no named public HR contact is verifiably indexed, return an empty contacts array or ONLY the official careers portal/desk found verbatim in search results.
- Only include a corporateEmail if it is an officially published generic recruiting email found verbatim on the company's official domain (e.g. careers@company.com).

Return ONLY a valid JSON object in ${outputLang}:
{
  "companyOverview": "Short factual summary of the real company and its hiring structure in ${outputLang}",
  "officialDomain": "e.g. company.com (or empty string if unverified)",
  "careersPortalUrl": "Official HTTPS careers page URL from search results (or empty string)",
  "emailDomainStatus": "Verified" | "Partially Verified" | "Unverified",
  "contacts": [
    {
      "nameOrTitle": "Publicly verified HR leader name or official hiring desk title",
      "role": "Exact role (e.g. VP People / Talent Acquisition Lead)",
      "location": "City, Country",
      "channel": "Official Careers Portal / LinkedIn Public Profile / Official Recruiting Email",
      "corporateEmail": "Officially published generic recruiting email on the official domain only, else empty string",
      "publicUrl": "Real verifiable HTTPS URL from search results (never fabricated)",
      "confidenceLevel": "confirmed" | "probable" | "unverified",
      "verificationNote": "Transparent note stating the public source verified in ${outputLang}",
      "outreachTip": "Specific advice for approaching this stakeholder in ${outputLang}"
    }
  ]
}`;

      const response = await ai.models.generateContent({
        model: MODEL,
        contents: prompt,
        config: { tools: [{ googleSearch: {} }] },
      });

      const parsed = parseJsonFromText<any>(response.text);
      const sources = extractGroundingSources(response);

      const safeCareersUrl = sanitizeHttpUrl(parsed?.careersPortalUrl);
      const rawDomain = clampStr(parsed?.officialDomain, 160)
        .replace(/^https?:\/\//i, '')
        .replace(/^www\./i, '')
        .split('/')[0]
        .trim()
        .toLowerCase();
      const officialDomain =
        rawDomain || (safeCareersUrl ? extractDomainFromUrl(safeCareersUrl) : '');

      // Live DNS MX check on the official corporate domain
      const mxCheck = officialDomain
        ? await verifyCorporateDomainMx(officialDomain)
        : { verified: false, mxHosts: [] as string[] };

      const verifiedEmailDomainStatus: 'Verified' | 'Partially Verified' | 'Unverified' =
        officialDomain && mxCheck.verified && (safeCareersUrl || sources.length > 0)
          ? 'Verified'
          : officialDomain && (mxCheck.verified || safeCareersUrl)
            ? 'Partially Verified'
            : 'Unverified';

      const sanitizedContacts = (Array.isArray(parsed?.contacts) ? parsed.contacts : [])
        .map((c: any) => {
          const publicUrl = sanitizeHttpUrl(c?.publicUrl);
          const rawEmail = String(c?.corporateEmail || '').trim().toLowerCase();
          const safeCorporateEmail =
            rawEmail &&
            mxCheck.verified &&
            officialDomain &&
            rawEmail.endsWith(`@${officialDomain}`) &&
            /^(careers|jobs|recruiting|recruitment|recrutement|talent|hr|rh|people|hiring|apply|contact)@/i.test(
              rawEmail
            )
              ? rawEmail
              : '';

          let confidenceLevel: 'confirmed' | 'probable' | 'unverified' =
            c?.confidenceLevel === 'confirmed' || c?.confidenceLevel === 'probable'
              ? c.confidenceLevel
              : 'unverified';
          if (confidenceLevel === 'confirmed' && !publicUrl && !safeCorporateEmail) {
            confidenceLevel = 'unverified';
          }

          return {
            nameOrTitle: clampStr(c?.nameOrTitle, 140),
            role: clampStr(c?.role, 140),
            location: clampStr(c?.location, 120),
            channel: clampStr(c?.channel, 120) || 'Canal public',
            corporateEmail: safeCorporateEmail || undefined,
            publicUrl,
            confidenceLevel,
            domainMxVerified: mxCheck.verified,
            verificationNote: clampStr(
              `${c?.verificationNote || ''}${
                mxCheck.verified
                  ? ` [DNS MX vérifié : ${mxCheck.mxHosts[0] || officialDomain}]`
                  : officialDomain
                    ? ' [DNS MX non confirmé]'
                    : ''
              }`,
              400
            ),
            outreachTip: clampStr(c?.outreachTip, 300),
          };
        })
        .filter((c: any) => Boolean(c.nameOrTitle && c.role));

      res.json({
        companyOverview: clampStr(parsed?.companyOverview, 800),
        officialDomain,
        careersPortalUrl: safeCareersUrl,
        emailDomainStatus: verifiedEmailDomainStatus,
        domainMxVerified: mxCheck.verified,
        mxHosts: mxCheck.mxHosts.slice(0, 3),
        contacts: sanitizedContacts,
        groundingSources: sources,
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // INTERACTIVE LIVE INTERVIEW SIMULATOR
  app.post('/api/interview/simulate', async (req: AuthedRequest, res) => {
    try {
      const {
        role = '',
        company = '',
        details = '',
        profile = {},
        history = [],
        userAnswer = '',
        lang = 'en',
      } = req.body ?? {};

      const isOpening = !Array.isArray(history) || history.length === 0;
      if (isOpening && req.authUser?.uid) {
        const entitlements = getUserEntitlements(req.authUser);
        const q = entitlements.quotas;
        if (
          !entitlements.isAdmin &&
          q &&
          q.monthlyInterviewLimit >= 0 &&
          q.usedInterviewsThisMonth >= q.monthlyInterviewLimit
        ) {
          res.status(403).json({
            error: `Quota mensuel de simulations d’entretien atteint (${q.usedInterviewsThisMonth}/${q.monthlyInterviewLimit}). Passez au Plan Professionnel ou Premium pour continuer.`,
            code: 'QUOTA_EXCEEDED',
            feature: 'interview_simulations',
            used: q.usedInterviewsThisMonth,
            limit: q.monthlyInterviewLimit,
            remaining: 0,
          });
          return;
        }
      }

      const ai = getAiClient();
      const outputLang = getOutputLanguage(lang);
      const questionCount = Array.isArray(history)
        ? history.filter((m: any) => m.speaker === 'interviewer').length
        : 0;

      const cleanCompany = clampStr(String(company || ''), 120);
      const targetContext = cleanCompany
        ? `preparing for the role "${role}" (target company: "${cleanCompany}")`
        : `preparing for the role "${role}"`;
      const identityGuard = `CRITICAL IDENTITY RULE: You are the official JOBFOUNDS AI Interview Coach ("Coach d'entretien JOBFOUNDS"). If asked your name or identity, always identify yourself as the JOBFOUNDS AI Interview Coach — never claim to be an official employee or recruiter of ${cleanCompany || 'any external company'}.`;

      const prompt = isOpening
        ? `You are the official JOBFOUNDS AI Interview Coach conducting a realistic mock job interview for a candidate ${targetContext}.
${identityGuard}
Context: ${details || 'Standard structured interview'}
Candidate profile: ${JSON.stringify(profile)}
Respond in ${outputLang}. Start the interactive interview with a concise, welcoming opening as the JOBFOUNDS Interview Coach and Question 1 tailored to the role. Leave feedback null since the candidate has not answered yet.`
        : `You are the official JOBFOUNDS AI Interview Coach conducting a structured mock interview for a candidate ${targetContext}.
${identityGuard}
Respond entirely in ${outputLang}.
Candidate profile: ${JSON.stringify(profile)}
Interview transcript so far: ${JSON.stringify(history)}
Candidate's latest answer: "${userAnswer}"

Evaluate the candidate's latest answer objectively on Clarity (0-100), STAR Structure (0-100), and Role Relevance (0-100), give concrete strengths and one specific improvement tip.
${questionCount >= 5 ? 'This was the final question. Mark isComplete = true, leave nextQuestion empty, and provide a concise finalSummary of the full mock interview.' : 'Then ask the next progressive follow-up or behavioral/technical question (mark isComplete = false).'}`;

      const response = await ai.models.generateContent({
        model: MODEL,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              feedback: {
                type: Type.OBJECT,
                nullable: true,
                properties: {
                  overallScore: { type: Type.INTEGER },
                  clarity: { type: Type.INTEGER },
                  starStructure: { type: Type.INTEGER },
                  relevance: { type: Type.INTEGER },
                  strength: { type: Type.STRING },
                  improvement: { type: Type.STRING },
                },
                required: ['overallScore', 'clarity', 'starStructure', 'relevance', 'strength', 'improvement'],
              },
              nextQuestion: { type: Type.STRING },
              questionCategory: { type: Type.STRING },
              isComplete: { type: Type.BOOLEAN },
              finalSummary: { type: Type.STRING },
            },
            required: ['nextQuestion', 'questionCategory', 'isComplete', 'finalSummary'],
          },
        },
      });

      res.json(parseJsonFromText(response.text));
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // INTERVIEW PROGRESS HISTORY (Persisted real user simulation sessions)
  app.get('/api/interview/history', requireFirebaseAuth, (req: AuthedRequest, res) => {
    const uid = req.authUser!.uid;
    const entitlements = getUserEntitlements(req.authUser);
    const historyLimit = entitlements.isPremium || entitlements.isAdmin ? 200 : 30;
    const sessions = listUserInterviewSessions(uid, historyLimit);
    res.json({
      sessions,
      quotas: entitlements.quotas,
    });
  });

  // DELETE A SAVED INTERVIEW SESSION & ANY OPTIONAL BEHAVIORAL NOTES (Privacy control)
  app.delete('/api/interview/history/:id', requireFirebaseAuth, (req: AuthedRequest, res) => {
    const uid = req.authUser!.uid;
    const sessionId = clampStr(String(req.params.id || ''), 128);
    if (!sessionId) {
      res.status(400).json({ error: 'Interview session ID is required.' });
      return;
    }
    const deleted = deleteUserInterviewSession(uid, sessionId);
    if (!deleted) {
      res.status(404).json({ error: 'Interview session not found.' });
      return;
    }
    res.json({ deleted: true, id: sessionId });
  });

  // LOW-LATENCY SERVER-SIDE TTS FOR INTERVIEW COACH (gemini-3.8-flash-lite-tts)
  app.post('/api/interview/speak', requireFirebaseAuth, aiLimiter, async (req: AuthedRequest, res) => {
    try {
      const startedAt = Date.now();
      const entitlements = getUserEntitlements(req.authUser);
      const settings = getPlatformSettings();
      if (!settings.enableAiFeaturesGlobally && !entitlements.isAdmin) {
        res.status(503).json({ error: 'Les fonctionnalités IA sont temporairement désactivées.' });
        return;
      }
      if (!entitlements.isAdmin && !entitlements.canUseInterviewCoach) {
        res.status(403).json({ error: 'Le coach d’entretien n’est pas activé sur votre forfait actuel.' });
        return;
      }
      const speakQuotas = entitlements.quotas;
      if (
        !entitlements.isAdmin &&
        speakQuotas &&
        speakQuotas.monthlyAiActionsLimit >= 0 &&
        speakQuotas.usedAiActionsThisMonth >= speakQuotas.monthlyAiActionsLimit
      ) {
        res.status(403).json({
          error: `Quota mensuel d’actions IA atteint (${speakQuotas.usedAiActionsThisMonth}/${speakQuotas.monthlyAiActionsLimit}). Passez au Plan Professionnel ou Premium pour continuer.`,
          code: 'QUOTA_EXCEEDED',
          used: speakQuotas.usedAiActionsThisMonth,
          limit: speakQuotas.monthlyAiActionsLimit,
          remaining: 0,
        });
        return;
      }
      const rawText = clampStr(String(req.body?.text || ''), 900);
      if (!rawText) {
        res.status(400).json({ error: 'Text is required for speech synthesis.' });
        return;
      }
      const allowedVoices = new Set(['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir']);
      const voiceName = allowedVoices.has(String(req.body?.voiceName || ''))
        ? String(req.body.voiceName)
        : 'Zephyr';

      const ttsAi = getTtsAiClient();
      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: rawText,
                speechMetadata: {
                  style: 'Warm, clear, professional executive interviewer',
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        res.status(502).json({ error: 'Speech synthesis returned empty audio.' });
        return;
      }
      logAiUsage({
        uid: req.authUser!.uid,
        endpoint: '/api/interview/speak',
        model: 'gemini-3.8-flash-lite-tts',
        promptTokens: Math.ceil(rawText.length / 4),
        outputTokens: 300,
        status: 'ok',
        latencyMs: Date.now() - startedAt,
      });
      res.json({
        audioBase64: base64Audio,
        mimeType: 'audio/wav',
        voiceName,
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // INTERVIEW FINAL STRUCTURED EVALUATION REPORT + PROGRESS PERSISTENCE (verified accounts only — strictly enforces monthly plan quota)
  app.post('/api/interview/report', requireFirebaseAuth, aiLimiter, async (req: AuthedRequest, res) => {
    try {
      const reportStartedAt = Date.now();
      const uid = req.authUser!.uid;
      const settings = getPlatformSettings();
      const entitlements = getUserEntitlements(req.authUser);
      if (!settings.enableAiFeaturesGlobally && !entitlements.isAdmin) {
        res.status(503).json({
          error: 'Les fonctionnalités IA sont temporairement désactivées par l’administration.',
          code: 'AI_GLOBALLY_DISABLED',
        });
        return;
      }
      if (!entitlements.isAdmin && !entitlements.canUseInterviewCoach) {
        res.status(403).json({
          error: 'Le coach d’entretien n’est pas activé sur votre forfait actuel.',
          code: 'FEATURE_DISABLED',
          feature: 'canUseInterviewCoach',
          currentPlan: entitlements.effectivePlanId,
        });
        return;
      }
      if (!entitlements.isAdmin && !entitlements.canUseAiFeatures) {
        res.status(403).json({
          error: 'Les fonctionnalités IA ne sont pas activées sur votre forfait actuel.',
          code: 'FEATURE_DISABLED',
          feature: 'canUseAiFeatures',
          currentPlan: entitlements.effectivePlanId,
        });
        return;
      }
      const q = entitlements.quotas;
      if (
        !entitlements.isAdmin &&
        q &&
        q.monthlyInterviewLimit >= 0 &&
        q.usedInterviewsThisMonth >= q.monthlyInterviewLimit
      ) {
        res.status(403).json({
          error: `Quota mensuel de rapports d’entretien atteint (${q.usedInterviewsThisMonth}/${q.monthlyInterviewLimit}). Passez au Plan Professionnel ou Premium pour débloquer plus de simulations.`,
          code: 'QUOTA_EXCEEDED',
          used: q.usedInterviewsThisMonth,
          limit: q.monthlyInterviewLimit,
          remaining: 0,
        });
        return;
      }
      if (
        !entitlements.isAdmin &&
        q &&
        q.monthlyAiActionsLimit >= 0 &&
        q.usedAiActionsThisMonth >= q.monthlyAiActionsLimit
      ) {
        res.status(403).json({
          error: `Quota mensuel d’actions IA atteint (${q.usedAiActionsThisMonth}/${q.monthlyAiActionsLimit}). Passez au Plan Professionnel ou Premium pour continuer.`,
          code: 'QUOTA_EXCEEDED',
          feature: 'monthlyAiActions',
          used: q.usedAiActionsThisMonth,
          limit: q.monthlyAiActionsLimit,
          remaining: 0,
        });
        return;
      }

      const {
        role = '',
        company = '',
        details = '',
        profile = {},
        transcript = [],
        behavioralMetrics = null,
        lang = 'en',
      } = req.body ?? {};

      const cleanRole = clampStr(String(role || ''), 180);
      if (!cleanRole) {
        res.status(400).json({ error: 'Target role is required to generate an evaluation report.' });
        return;
      }
      const cleanCompany = clampStr(String(company || ''), 160);
      const cleanTranscript = Array.isArray(transcript) ? transcript.slice(-40) : [];
      const candidateTurns = cleanTranscript.filter(
        (m: any) => m && m.speaker === 'candidate' && String(m.text || '').trim().length > 0
      );
      if (candidateTurns.length === 0) {
        res.status(400).json({
          error: 'Answer at least one interview question before generating the final evaluation report.',
        });
        return;
      }

      const isFr = lang === 'fr';
      const outputLang = getOutputLanguage(lang);
      const scoredTurns = candidateTurns
        .map((m: any) => m.feedback)
        .filter((f: any) => f && typeof f.overallScore === 'number');

      const avg = (vals: number[], fallback = 72) =>
        vals.length > 0
          ? Math.round(vals.reduce((sum, v) => sum + v, 0) / vals.length)
          : fallback;

      const consentBehavioral = Boolean(behavioralMetrics && behavioralMetrics.consentBehavioral);
      const consentIntegrity = Boolean(behavioralMetrics && behavioralMetrics.consentIntegrity);

      const behavioralDisclaimer = isFr
        ? 'Avertissement de fiabilité : ces observations comportementales (rythme, pauses, hésitations, cadrage caméra) sont des indices incertains et non des faits. Elles ne constituent en aucun cas un diagnostic de stress, de mensonge, d’émotion ou de personnalité.'
        : 'Reliability notice: these behavioral observations (pace, pauses, hesitations, camera framing) are uncertain indicators, not facts. They are never a diagnosis of stress, deception, emotion, or personality.';

      const vigilanceDisclaimer = isFr
        ? 'Avertissement de vigilance : ces signaux techniques locaux (changements d’onglet, perte de focus, copier-coller) sont enregistrés uniquement comme indicateurs de vigilance et jamais comme une preuve ou une accusation. Aucun système ne peut détecter avec certitude une IA ou une aide utilisée sur un autre appareil.'
        : 'Vigilance notice: these local browser signals (tab switches, focus loss, copy-paste events) are logged solely as vigilance indicators and never as proof or an accusation. No system can reliably detect an external AI running on another device.';

      const sanitizedBehavioralContext =
        consentBehavioral || consentIntegrity
          ? {
              consentBehavioral,
              consentIntegrity,
              cameraEnabled: Boolean(behavioralMetrics?.cameraEnabled),
              wordsPerMinute: Number(behavioralMetrics?.wordsPerMinute || 0),
              hesitationCount: Number(behavioralMetrics?.hesitationCount || 0),
              longPauseCount: Number(behavioralMetrics?.longPauseCount || 0),
              avgPauseSeconds: Number(behavioralMetrics?.avgPauseSeconds || 0),
              vocalEnergyStability: String(behavioralMetrics?.vocalEnergyStability || 'insufficient_data'),
              gazeOffCenterRatio:
                typeof behavioralMetrics?.gazeOffCenterRatio === 'number'
                  ? behavioralMetrics.gazeOffCenterRatio
                  : null,
              faceDetectedRatio:
                typeof behavioralMetrics?.faceDetectedRatio === 'number'
                  ? behavioralMetrics.faceDetectedRatio
                  : null,
              lookAwayBurstCount: Number(behavioralMetrics?.lookAwayBurstCount || 0),
              postureStabilityNote: clampStr(String(behavioralMetrics?.postureStabilityNote || ''), 240),
              tabSwitchCount: consentIntegrity ? Number(behavioralMetrics?.tabSwitchCount || 0) : 0,
              windowBlurCount: consentIntegrity ? Number(behavioralMetrics?.windowBlurCount || 0) : 0,
              pasteEventCount: consentIntegrity ? Number(behavioralMetrics?.pasteEventCount || 0) : 0,
              copyEventCount: consentIntegrity ? Number(behavioralMetrics?.copyEventCount || 0) : 0,
              windowResizeCount: consentIntegrity ? Number(behavioralMetrics?.windowResizeCount || 0) : 0,
            }
          : null;

      let reportPayload: any = null;
      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (apiKey) {
        try {
          const ai = getAiClient();
          const prompt = `You are a senior hiring director and executive interview coach evaluating a completed mock interview for "${cleanRole}"${cleanCompany ? ` at ${cleanCompany}` : ''}.
Context: ${clampStr(String(details || ''), 1400) || 'Standard structured interview'}
Candidate profile (use ONLY verified facts present here; NEVER invent skills, diplomas, or experience): ${JSON.stringify(profile).slice(0, 2600)}
Full interview transcript: ${JSON.stringify(cleanTranscript).slice(0, 10000)}
${sanitizedBehavioralContext ? `Optional consented session metrics (STRICT RULE: treat as uncertain indicators ONLY; never diagnose stress/lies/personality; never accuse candidate of cheating or claim external-device AI detection): ${JSON.stringify(sanitizedBehavioralContext)}` : 'No behavioral/vigilance observation was enabled for this session.'}

Respond ENTIRELY in ${outputLang}.
Provide a rigorous, honest, actionable final evaluation report with:
- overallScore, answerQualityScore, clarityScore, starScore, relevanceScore, oralCommunicationScore, hesitationManagementScore (0-100 integers)
- executiveSummary (2-3 crisp sentences summarizing readiness)
- strengths (3-5 concrete strengths observed in the candidate's actual answers)
- weaknesses (2-4 concrete gaps or habits to correct)
- answersToImprove (up to 4 specific answers from the transcript, showing the question, a brief summary of what the candidate answered, the exact issue, and a stronger truthful rephrasing grounded ONLY in their real experience)
- recommendations (3-5 actionable recommendations)
- preparationPlan (3-4 ordered steps with step, focus, and concrete action before the real interview)
- practiceExercises (3 concrete vocal/interview exercises with title, duration, and instructions to improve fluency, structure, and confidence)
${consentBehavioral ? '- behavioralObservations (2-4 cautious, constructive observations about speech pace, pauses, hesitations, or framing — ALWAYS phrased as uncertain indicators, NEVER as diagnoses) and behavioralExercises (2-3 exercises to build ease)' : '- behavioralObservations: [] and behavioralExercises: []'}
${consentIntegrity ? '- vigilanceNotes (1-3 strictly neutral, non-accusatory notes about observed browser focus/paste events or notable answer inconsistencies if any; NEVER claim certainty of external AI)' : '- vigilanceNotes: []'}`;

          const response = await ai.models.generateContent({
            model: MODEL,
            contents: prompt,
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  overallScore: { type: Type.INTEGER },
                  answerQualityScore: { type: Type.INTEGER },
                  clarityScore: { type: Type.INTEGER },
                  starScore: { type: Type.INTEGER },
                  relevanceScore: { type: Type.INTEGER },
                  oralCommunicationScore: { type: Type.INTEGER },
                  hesitationManagementScore: { type: Type.INTEGER },
                  executiveSummary: { type: Type.STRING },
                  strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
                  weaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
                  answersToImprove: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        question: { type: Type.STRING },
                        userAnswerSummary: { type: Type.STRING },
                        issue: { type: Type.STRING },
                        betterPhrasing: { type: Type.STRING },
                      },
                      required: ['question', 'userAnswerSummary', 'issue', 'betterPhrasing'],
                    },
                  },
                  recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
                  preparationPlan: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        step: { type: Type.STRING },
                        focus: { type: Type.STRING },
                        action: { type: Type.STRING },
                      },
                      required: ['step', 'focus', 'action'],
                    },
                  },
                  practiceExercises: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        title: { type: Type.STRING },
                        duration: { type: Type.STRING },
                        instructions: { type: Type.STRING },
                      },
                      required: ['title', 'duration', 'instructions'],
                    },
                  },
                  behavioralObservations: { type: Type.ARRAY, items: { type: Type.STRING } },
                  behavioralExercises: { type: Type.ARRAY, items: { type: Type.STRING } },
                  vigilanceNotes: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: [
                  'overallScore',
                  'answerQualityScore',
                  'clarityScore',
                  'starScore',
                  'relevanceScore',
                  'oralCommunicationScore',
                  'hesitationManagementScore',
                  'executiveSummary',
                  'strengths',
                  'weaknesses',
                  'answersToImprove',
                  'recommendations',
                  'preparationPlan',
                  'practiceExercises',
                ],
              },
            },
          });
          reportPayload = parseJsonFromText(response.text);
        } catch {
          reportPayload = null;
        }
      }

      if (!reportPayload || typeof reportPayload !== 'object') {
        const overall = avg(scoredTurns.map((f: any) => Number(f.overallScore || 70)), 70);
        const clarity = avg(scoredTurns.map((f: any) => Number(f.clarity || 70)), 70);
        const star = avg(scoredTurns.map((f: any) => Number(f.starStructure || 65)), 65);
        const relevance = avg(scoredTurns.map((f: any) => Number(f.relevance || 72)), 72);
        const strengths = scoredTurns
          .map((f: any) => String(f.strength || '').trim())
          .filter(Boolean)
          .slice(0, 4);
        const weaknesses = scoredTurns
          .map((f: any) => String(f.improvement || '').trim())
          .filter(Boolean)
          .slice(0, 4);

        reportPayload = {
          overallScore: overall,
          answerQualityScore: overall,
          clarityScore: clarity,
          starScore: star,
          relevanceScore: relevance,
          oralCommunicationScore: clarity,
          hesitationManagementScore: Math.max(45, clarity - Math.min(15, Number(sanitizedBehavioralContext?.hesitationCount || 0) * 2)),
          executiveSummary: isFr
            ? `Simulation terminée pour ${cleanRole}${cleanCompany ? ` chez ${cleanCompany}` : ''} (${candidateTurns.length} réponse(s) évaluée(s)). Score global : ${overall}/100.`
            : `Simulation completed for ${cleanRole}${cleanCompany ? ` at ${cleanCompany}` : ''} (${candidateTurns.length} answer(s) evaluated). Overall score: ${overall}/100.`,
          strengths:
            strengths.length > 0
              ? strengths
              : [
                  isFr
                    ? 'Engagement structuré sur les questions clés du poste.'
                    : 'Consistent engagement across core role questions.',
                ],
          weaknesses:
            weaknesses.length > 0
              ? weaknesses
              : [
                  isFr
                    ? 'Quantifier davantage les résultats obtenus avec la méthode STAR.'
                    : 'Quantify concrete outcomes more systematically using the STAR framework.',
                ],
          answersToImprove: candidateTurns.slice(0, 3).map((turn: any, idx: number) => ({
            question:
              String(cleanTranscript[Math.max(0, cleanTranscript.indexOf(turn) - 1)]?.text || '') ||
              `Question ${idx + 1}`,
            userAnswerSummary: clampStr(String(turn.text || ''), 220),
            issue:
              String(turn.feedback?.improvement || '') ||
              (isFr
                ? 'Ajouter un résultat mesurable et le rôle exact joué.'
                : 'Add a measurable outcome and clarify your individual contribution.'),
            betterPhrasing: isFr
              ? `Structurez votre réponse en 4 temps : Contexte précis -> Objectif -> Actions concrètes menées personnellement -> Résultat chiffré pertinent pour ${cleanRole}.`
              : `Structure your response in 4 parts: Specific context -> Goal -> Personal actions taken -> Quantified result directly relevant to ${cleanRole}.`,
          })),
          recommendations: isFr
            ? [
                'Préparez 3 exemples réels chiffrés selon la méthode STAR (Situation, Tâche, Action, Résultat).',
                'Reliez chaque réponse aux priorités concrètes du poste visé.',
                'Préparez 3 questions précises à poser au recruteur en fin d’entretien.',
              ]
            : [
                'Prepare 3 real quantified stories using the STAR method (Situation, Task, Action, Result).',
                'Tie each answer directly back to the core priorities of the target role.',
                'Prepare 3 sharp questions to ask the hiring manager at the end.',
              ],
          preparationPlan: isFr
            ? [
                {
                  step: 'Étape 1',
                  focus: 'Clarification STAR',
                  action: 'Rédigez vos 3 réalisations clés avec contexte, action personnelle et métrique réelle.',
                },
                {
                  step: 'Étape 2',
                  focus: 'Alignement entreprise',
                  action: `Relisez les priorités de ${cleanCompany || 'l’entreprise cible'} et adaptez votre pitch de 90 secondes.`,
                },
                {
                  step: 'Étape 3',
                  focus: 'Répétition chronométrée',
                  action: 'Refaites une simulation complète pour viser un score supérieur à 85/100.',
                },
              ]
            : [
                {
                  step: 'Step 1',
                  focus: 'STAR Clarity',
                  action: 'Write down 3 verified accomplishments with context, personal ownership, and real metrics.',
                },
                {
                  step: 'Step 2',
                  focus: 'Company Alignment',
                  action: `Review ${cleanCompany || 'the target company'} priorities and refine your 90-second opening pitch.`,
                },
                {
                  step: 'Step 3',
                  focus: 'Timed Rehearsal',
                  action: 'Run one more full mock session aiming for an overall score above 85/100.',
                },
              ],
          practiceExercises: isFr
            ? [
                {
                  title: 'Exercice de la pause maîtrisée (2 secondes)',
                  duration: '5 min',
                  instructions:
                    'Répondez à 3 questions à voix haute en remplaçant les « euh » par une respiration calme de 2 secondes avant de démarrer votre phrase.',
                },
                {
                  title: 'Pitch STAR en 60 secondes chrono',
                  duration: '10 min',
                  instructions:
                    'Présentez une réussite marquante en 15s Contexte, 25s Action personnelle et 20s Résultat chiffré face à la caméra.',
                },
              ]
            : [
                {
                  title: 'Controlled 2-Second Pause Drill',
                  duration: '5 min',
                  instructions:
                    'Answer 3 questions aloud replacing filler words with a calm 2-second breath before speaking.',
                },
                {
                  title: '60-Second Timed STAR Pitch',
                  duration: '10 min',
                  instructions:
                    'Deliver one key achievement in 15s Context, 25s Personal Action, and 20s Quantified Outcome on camera.',
                },
              ],
        };
      }

      // Attach strictly consented optional behavioral & vigilance sections with mandatory disclaimers
      if (consentBehavioral && sanitizedBehavioralContext) {
        const aiObs = Array.isArray(reportPayload.behavioralObservations)
          ? reportPayload.behavioralObservations.filter(Boolean)
          : [];
        const fallbackObs: string[] = [];
        if (sanitizedBehavioralContext.wordsPerMinute > 0) {
          fallbackObs.push(
            isFr
              ? `Rythme de parole estimé autour de ${sanitizedBehavioralContext.wordsPerMinute} mots/min (indice indicatif de débit).`
              : `Estimated speech pace around ${sanitizedBehavioralContext.wordsPerMinute} words/min (indicative cadence metric).`
          );
        }
        if (sanitizedBehavioralContext.hesitationCount > 0 || sanitizedBehavioralContext.longPauseCount > 0) {
          fallbackObs.push(
            isFr
              ? `${sanitizedBehavioralContext.hesitationCount} hésitation(s) lexicale(s) et ${sanitizedBehavioralContext.longPauseCount} pause(s) prolongée(s) repérées — des micro-pauses structurées peuvent améliorer la fluidité.`
              : `${sanitizedBehavioralContext.hesitationCount} verbal filler(s) and ${sanitizedBehavioralContext.longPauseCount} extended pause(s) noted — structured breathing pauses can smooth delivery.`
          );
        }
        if (sanitizedBehavioralContext.cameraEnabled && sanitizedBehavioralContext.postureStabilityNote) {
          fallbackObs.push(sanitizedBehavioralContext.postureStabilityNote);
        }

        const aiEx = Array.isArray(reportPayload.behavioralExercises)
          ? reportPayload.behavioralExercises.filter(Boolean)
          : [];

        reportPayload.behavioralInsights = {
          consentGranted: true,
          disclaimer: behavioralDisclaimer,
          wordsPerMinute: sanitizedBehavioralContext.wordsPerMinute,
          hesitationCount: sanitizedBehavioralContext.hesitationCount,
          longPauseCount: sanitizedBehavioralContext.longPauseCount,
          avgPauseSeconds: sanitizedBehavioralContext.avgPauseSeconds,
          vocalEnergyStability: sanitizedBehavioralContext.vocalEnergyStability,
          cameraObserved: sanitizedBehavioralContext.cameraEnabled,
          gazeNote:
            sanitizedBehavioralContext.cameraEnabled &&
            sanitizedBehavioralContext.gazeOffCenterRatio !== null
              ? isFr
                ? `Orientation estimée hors-centre caméra sur environ ${sanitizedBehavioralContext.gazeOffCenterRatio}% des échantillons (indice approximatif, non concluant).`
                : `Estimated off-center camera alignment on ~${sanitizedBehavioralContext.gazeOffCenterRatio}% of samples (approximate indicator, non-conclusive).`
              : undefined,
          postureNote: sanitizedBehavioralContext.postureStabilityNote || undefined,
          observations: aiObs.length > 0 ? aiObs : fallbackObs,
          exercises:
            aiEx.length > 0
              ? aiEx
              : [
                  isFr
                    ? 'Prenez 2 secondes de respiration silencieuse après chaque question avant de formuler votre première phrase.'
                    : 'Take a silent 2-second breath after each question before opening your answer.',
                  isFr
                    ? 'Placez vos notes clés en 3 mots-clés près de la lentille caméra pour garder un regard naturel.'
                    : 'Keep only 3 brief bullet keywords near the camera lens to maintain natural eye-line comfort.',
                ],
        };
      } else {
        reportPayload.behavioralInsights = null;
      }

      if (consentIntegrity && sanitizedBehavioralContext) {
        const aiNotes = Array.isArray(reportPayload.vigilanceNotes)
          ? reportPayload.vigilanceNotes.filter(Boolean)
          : [];
        const fallbackNotes: string[] = [];
        if (
          sanitizedBehavioralContext.tabSwitchCount === 0 &&
          sanitizedBehavioralContext.windowBlurCount === 0 &&
          sanitizedBehavioralContext.pasteEventCount === 0 &&
          sanitizedBehavioralContext.windowResizeCount === 0 &&
          sanitizedBehavioralContext.lookAwayBurstCount === 0
        ) {
          fallbackNotes.push(
            isFr
              ? 'Aucun changement d’onglet, perte de focus, redimensionnement ni copier-coller détecté dans la fenêtre d’entretien.'
              : 'No tab switches, window focus losses, split-screen resizes, or paste events were observed in the interview window.'
          );
        } else {
          if (sanitizedBehavioralContext.tabSwitchCount > 0) {
            fallbackNotes.push(
              isFr
                ? `${sanitizedBehavioralContext.tabSwitchCount} changement(s) de visibilité d’onglet observé(s) pendant la session (indicateur de vigilance, non conclusif).`
                : `${sanitizedBehavioralContext.tabSwitchCount} tab visibility change(s) observed during the session (vigilance indicator, non-conclusive).`
            );
          }
          if (sanitizedBehavioralContext.windowBlurCount > 0) {
            fallbackNotes.push(
              isFr
                ? `${sanitizedBehavioralContext.windowBlurCount} perte(s) de focus de la fenêtre d’entretien observée(s).`
                : `${sanitizedBehavioralContext.windowBlurCount} interview window focus loss event(s) observed.`
            );
          }
          if (sanitizedBehavioralContext.pasteEventCount > 0) {
            fallbackNotes.push(
              isFr
                ? `${sanitizedBehavioralContext.pasteEventCount} événement(s) de copier-coller détecté(s) dans la zone de saisie.`
                : `${sanitizedBehavioralContext.pasteEventCount} copy-paste event(s) detected in the response input.`
            );
          }
          if (sanitizedBehavioralContext.windowResizeCount > 0) {
            fallbackNotes.push(
              isFr
                ? `${sanitizedBehavioralContext.windowResizeCount} redimensionnement(s) notable(s) de fenêtre (type écran scindé) observé(s).`
                : `${sanitizedBehavioralContext.windowResizeCount} notable window resize / split-screen adjustment(s) observed.`
            );
          }
          if (sanitizedBehavioralContext.cameraEnabled && sanitizedBehavioralContext.lookAwayBurstCount > 0) {
            fallbackNotes.push(
              isFr
                ? `${sanitizedBehavioralContext.lookAwayBurstCount} détournement(s) prolongé(s) de l’axe caméra (>2,4 s) pendant les réponses (indice incertain, non concluant).`
                : `${sanitizedBehavioralContext.lookAwayBurstCount} sustained off-camera glance(s) (>2.4s) during responses (uncertain indicator, non-conclusive).`
            );
          }
        }
        reportPayload.vigilanceIndicators = {
          consentGranted: true,
          disclaimer: vigilanceDisclaimer,
          tabSwitchCount: sanitizedBehavioralContext.tabSwitchCount,
          windowBlurCount: sanitizedBehavioralContext.windowBlurCount,
          pasteEventCount: sanitizedBehavioralContext.pasteEventCount,
          notes: aiNotes.length > 0 ? aiNotes : fallbackNotes,
        };
      } else {
        reportPayload.vigilanceIndicators = null;
      }

      const saved = saveInterviewSession({
        userId: uid,
        roleTitle: cleanRole,
        companyName: cleanCompany,
        lang: clampStr(String(lang || 'en'), 8),
        questionsAnswered: candidateTurns.length,
        report: reportPayload,
      });

      logAiUsage({
        uid,
        endpoint: '/api/interview/report',
        model: MODEL,
        promptTokens: 1200,
        outputTokens: 900,
        status: 'ok',
        latencyMs: Date.now() - reportStartedAt,
      });

      const updatedEntitlements = getUserEntitlements(req.authUser);
      res.json({
        session: saved,
        quotas: updatedEntitlements.quotas,
        savedToHistory: true,
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // WATCHLIST LIVE SIGNAL CHECK (Google Search Grounding)
  app.post('/api/watchlist/check', async (req, res) => {
    try {
      const { kind = 'company', label = '', country = '', sector = '', lang = 'en' } = req.body ?? {};
      if (!label.trim()) {
        res.status(400).json({ error: 'Watchlist label is required.' });
        return;
      }

      const ai = getAiClient();
      const outputLang = getOutputLanguage(lang);

      const prompt = `Search the web for the latest hiring signals, newly opened roles, funding, or expansion news for this watchlist target:
- Type: ${kind}
- Target: ${label}
- Country: ${country || 'Global'}
- Sector: ${sector || 'Any'}

Return ONLY a valid JSON object in ${outputLang}:
{
  "newSignalsCount": 0,
  "classification": "Confirmed Job" | "Active Hiring Signal" | "Potential Hiring Opportunity",
  "summary": "2 concise factual sentences summarizing the latest verified findings in ${outputLang}",
  "highlights": ["Short bullet 1", "Short bullet 2"]
}`;

      const response = await ai.models.generateContent({
        model: MODEL,
        contents: prompt,
        config: { tools: [{ googleSearch: {} }] },
      });

      const parsed = parseJsonFromText<any>(response.text);
      const sources = extractGroundingSources(response);
      res.json({
        ...parsed,
        checkedAt: new Date().toISOString().slice(0, 10),
        groundingSources: sources,
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // CAREER ASSIST — Spontaneous Outreach, Interview Prep, Global Salary & Visa Intelligence
  app.post('/api/career/assist', requireFirebaseAuth, async (req: AuthedRequest, res) => {
    try {
      const { mode, payload = {}, lang = 'en' } = req.body ?? {};
      const entitlements = getUserEntitlements(req.authUser);
      if (mode === 'outreach' && !entitlements.canGenerateCoverLetters) {
        res.status(403).json({
          error:
            'La création de lettres de motivation et messages d’approche personnalisés est réservée au Plan Premium (29,99 $ / mois).',
          code: 'PREMIUM_REQUIRED',
          requiredPlan: 'candidate_premium',
          currentPlan: entitlements.effectivePlanId,
          feature: 'outreach',
        });
        return;
      }
      if (mode === 'outreach' && !entitlements.isAdmin && entitlements.quotas) {
        const q = entitlements.quotas;
        if (q.monthlyCoverLettersLimit >= 0 && q.usedCoverLettersThisMonth >= q.monthlyCoverLettersLimit) {
          res.status(403).json({
            error: `Quota mensuel de lettres de motivation atteint (${q.usedCoverLettersThisMonth}/${q.monthlyCoverLettersLimit}).`,
            code: 'QUOTA_EXCEEDED',
            feature: 'cover_letter',
            used: q.usedCoverLettersThisMonth,
            limit: q.monthlyCoverLettersLimit,
            remaining: 0,
          });
          return;
        }
      }
      if (mode === 'interview' && !entitlements.isAdmin && !entitlements.canUseInterviewCoach) {
        res.status(403).json({
          error: 'Le coach d’entretien n’est pas activé sur votre forfait actuel.',
          code: 'FEATURE_DISABLED',
          feature: 'canUseInterviewCoach',
          currentPlan: entitlements.effectivePlanId,
        });
        return;
      }
      if (mode === 'salary_visa' && !entitlements.isAdmin && !entitlements.canUseSalaryAnalysis) {
        res.status(403).json({
          error: 'Les analyses salariales ne sont pas activées sur votre forfait actuel.',
          code: 'FEATURE_DISABLED',
          feature: 'canUseSalaryAnalysis',
          currentPlan: entitlements.effectivePlanId,
        });
        return;
      }
      const ai = getAiClient();
      const outputLang = getOutputLanguage(lang);

      if (mode === 'outreach') {
        const response = await ai.models.generateContent({
          model: MODEL,
          contents: `Write an authentic, concise spontaneous application / recruiter outreach kit in ${outputLang}.
NEVER invent credentials not present in the candidate profile.

Candidate Profile: ${JSON.stringify(payload.profile)}
Target Opportunity / Company: ${JSON.stringify(payload.opportunity)}`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                emailSubject: { type: Type.STRING },
                emailBody: { type: Type.STRING },
                linkedinNote: { type: Type.STRING },
                followUpTip: { type: Type.STRING },
              },
              required: ['emailSubject', 'emailBody', 'linkedinNote', 'followUpTip'],
            },
          },
        });
        if (req.authUser?.uid) {
          logAiUsage({ uid: req.authUser.uid, endpoint: 'career:outreach', model: MODEL, status: 'ok', latencyMs: 0 });
        }
        res.json(parseJsonFromText(response.text));
        return;
      }

      if (mode === 'interview') {
        const response = await ai.models.generateContent({
          model: MODEL,
          contents: `Create a targeted interview preparation brief in ${outputLang} for this candidate and target role. Ground suggested talking points strictly in the candidate's real background.

Role: ${payload.role}
Company: ${payload.company}
Job Details: ${payload.details || 'Not specified'}
Candidate Profile: ${JSON.stringify(payload.profile)}`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                roleBrief: { type: Type.STRING },
                questions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      category: { type: Type.STRING },
                      question: { type: Type.STRING },
                      whyAsked: { type: Type.STRING },
                      starGuidance: { type: Type.STRING },
                    },
                    required: ['category', 'question', 'whyAsked', 'starGuidance'],
                  },
                },
                questionsForRecruiter: { type: Type.ARRAY, items: { type: Type.STRING } },
                preparationChecklist: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: ['roleBrief', 'questions', 'questionsForRecruiter', 'preparationChecklist'],
            },
          },
        });
        res.json(parseJsonFromText(response.text));
        return;
      }

      if (mode === 'salary_visa') {
        const roleInput = clampStr(payload?.role, 140);
        const destCountryInput = clampStr(payload?.destinationCountry, 100);
        const destCityInput = clampStr(payload?.destinationCity, 100);
        const expInput = clampStr(payload?.experienceLevel || 'Mid-Senior', 80);
        const originInput = clampStr(payload?.originCountry || 'International applicant', 100);

        if (!roleInput || !destCountryInput) {
          res.status(400).json({
            error:
              lang === 'fr'
                ? 'Veuillez indiquer au moins le métier / poste et le pays de destination.'
                : 'Please provide at least the target role and destination country.',
          });
          return;
        }

        const prompt = `You are the JOBFOUNDS Global Compensation, Cost of Living & Work Permit Intelligence Engine.
Use Google Search to gather accurate, up-to-date 2025/2026 salary benchmarks, estimated net monthly pay, cost of living, and official work permit/visa pathways for:
- Target Role: ${roleInput}
- Experience Level: ${expInput}
- Destination Country & City: ${destCountryInput}${destCityInput ? ` (${destCityInput})` : ''}
- Candidate Origin / Nationality / Residency: ${originInput}

Return ONLY a valid JSON object in ${outputLang} (no markdown commentary outside JSON):
{
  "currency": "EUR / USD / CHF / GBP / CAD / etc.",
  "salaryBands": {
    "p25": "e.g. 55,000 EUR",
    "median": "e.g. 70,000 EUR",
    "p75": "e.g. 88,000 EUR",
    "executive": "e.g. 115,000 EUR"
  },
  "estimatedNetMonthly": "e.g. 3,850 - 4,300 EUR / mois (net estimé sur la médiane)",
  "effectiveTaxRate": "e.g. ~26% - 32% (impôts + cotisations sociales)",
  "costOfLivingMonthly": "e.g. 1,900 - 2,400 EUR / mois (loyer 1ch + vie courante)",
  "marketContext": "2-3 factual sentences on hiring demand, taxation, and purchasing power in ${outputLang}",
  "visaPathways": [
    {
      "name": "Official visa / work permit name",
      "eligibility": "Key salary threshold, degree, language, or employer sponsorship requirements in ${outputLang}",
      "typicalTimeline": "Estimated processing window (e.g. 4 - 12 semaines)",
      "employerSponsorshipRequired": true
    }
  ],
  "requiredDocuments": [
    "Key official document 1 (e.g. Contrat de travail / promesse d'embauche)",
    "Key official document 2",
    "Key official document 3"
  ],
  "officialImmigrationLinks": [
    {
      "title": "Official government immigration portal name",
      "url": "https://official-government-domain"
    }
  ],
  "practicalAdvice": ["3-5 actionable relocation & salary negotiation tips in ${outputLang}"],
  "disclaimer": "Short factual reminder in ${outputLang} to verify exact eligibility with official immigration authorities."
}`;

        const response = await ai.models.generateContent({
          model: MODEL,
          contents: prompt,
          config: {
            tools: [{ googleSearch: {} }],
          },
        });
        const raw = parseJsonFromText<any>(response.text) || {};
        const sources = extractGroundingSources(response);
        const bands = raw.salaryBands && typeof raw.salaryBands === 'object' ? raw.salaryBands : {};
        const normalized = {
          currency: clampStr(raw.currency || 'USD', 24),
          salaryBands: {
            p25: clampStr(bands.p25 || 'N/A', 60),
            median: clampStr(bands.median || 'N/A', 60),
            p75: clampStr(bands.p75 || 'N/A', 60),
            executive: clampStr(bands.executive || 'N/A', 60),
          },
          estimatedNetMonthly: clampStr(raw.estimatedNetMonthly || '', 120),
          effectiveTaxRate: clampStr(raw.effectiveTaxRate || '', 120),
          costOfLivingMonthly: clampStr(raw.costOfLivingMonthly || '', 120),
          marketContext: clampStr(
            raw.marketContext ||
              (lang === 'fr'
                ? 'Données de marché agrégées pour ce poste et cette destination.'
                : 'Aggregated market context for this role and destination.'),
            1400
          ),
          visaPathways: Array.isArray(raw.visaPathways)
            ? raw.visaPathways
                .filter((v: any) => v && typeof v === 'object' && v.name)
                .slice(0, 8)
                .map((v: any) => ({
                  name: clampStr(v.name, 140),
                  eligibility: clampStr(v.eligibility || '', 600),
                  typicalTimeline: clampStr(v.typicalTimeline || (lang === 'fr' ? 'Variable' : 'Varies'), 80),
                  employerSponsorshipRequired: Boolean(v.employerSponsorshipRequired),
                }))
            : [],
          requiredDocuments: Array.isArray(raw.requiredDocuments)
            ? raw.requiredDocuments.map((d: any) => clampStr(d, 180)).filter(Boolean).slice(0, 10)
            : [],
          officialImmigrationLinks: Array.isArray(raw.officialImmigrationLinks)
            ? raw.officialImmigrationLinks
                .map((lnk: any) => {
                  const clean = sanitizeHttpUrl(lnk?.url);
                  if (!clean) return null;
                  return {
                    title: clampStr(lnk?.title || clean, 120),
                    url: clean,
                  };
                })
                .filter((x: any): x is { title: string; url: string } => Boolean(x))
                .slice(0, 5)
            : [],
          practicalAdvice: Array.isArray(raw.practicalAdvice)
            ? raw.practicalAdvice.map((t: any) => clampStr(t, 360)).filter(Boolean).slice(0, 8)
            : [],
          disclaimer: clampStr(
            raw.disclaimer ||
              (lang === 'fr'
                ? 'Ces estimations sont indicatives. Vérifiez toujours les critères officiels auprès des autorités d’immigration du pays ciblé.'
                : 'These benchmarks are indicative. Always verify exact criteria with the destination country’s official immigration authorities.'),
            360
          ),
          groundingSources: sources,
        };
        if (req.authUser?.uid) {
          logAiUsage({ uid: req.authUser.uid, endpoint: 'career:salary_visa', model: MODEL, status: 'ok', latencyMs: 0 });
        }
        res.json(normalized);
        return;
      }

      res.status(400).json({ error: 'Unsupported assist mode.' });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // ===========================================================================
  // AUTOMATIC PROFESSIONAL PROFILE ANALYSIS & COMPLETENESS (8 Dimensions + 9 Criteria)
  // ===========================================================================
  app.post('/api/profile/analyze', requireFirebaseAuth, aiLimiter, async (req: AuthedRequest, res) => {
    try {
      const { profile = {}, cv = null, lang = 'en', deepAi = false } = req.body ?? {};
      const entitlements = getUserEntitlements(req.authUser);

      // If client explicitly requests deep AI profile audit without Premium, enforce 403 server-side
      if (deepAi === true && !entitlements.canRunDeepProfileAnalysis) {
        res.status(403).json({
          error:
            'L’analyse approfondie du profil professionnel est réservée au Plan Premium (29,99 $ / mois).',
          code: 'PREMIUM_REQUIRED',
          requiredPlan: 'candidate_premium',
          currentPlan: entitlements.effectivePlanId,
          feature: 'deep_profile_analysis',
        });
        return;
      }

      const analysis = await analyzeCandidateProfile({
        uid: req.authUser!.uid,
        profile,
        cv,
        lang: typeof lang === 'string' ? lang : 'en',
        allowDeepAi: entitlements.canRunDeepProfileAnalysis,
      });

      res.json({ analysis, entitlements });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/profile/analysis', requireFirebaseAuth, (req: AuthedRequest, res) => {
    const saved = getProfileAnalysis(req.authUser!.uid);
    res.json({
      saved,
      entitlements: getUserEntitlements(req.authUser),
    });
  });

  app.post('/api/profile/completeness', requireFirebaseAuth, (req: AuthedRequest, res) => {
    const completeness = evaluateProfileCompleteness(req.body?.profile || {});
    res.json({ completeness });
  });

  // ===========================================================================
  // AUTOMATIC JOB SEARCH & CANDIDATURE ENGINE (Premium + Explicit Consent)
  // ===========================================================================
  app.get('/api/auto-apply/status', requireFirebaseAuth, (req: AuthedRequest, res) => {
    const entitlements = getUserEntitlements(req.authUser);
    const settings = getAutoApplySettings(req.authUser!.uid);
    const runs = listAutoApplyRuns(req.authUser!.uid, 10);
    res.json({
      entitlements,
      settings,
      runs,
      resendReady: getResendConfigStatus().ready,
    });
  });

  app.post(
    '/api/auto-apply/settings',
    requireFirebaseAuth,
    requirePremiumPlan('configuration des candidatures automatiques'),
    (req: AuthedRequest, res) => {
      const body = req.body ?? {};
      const settings = getPlatformSettings();
      const consentGranted =
        typeof body.consentGranted === 'boolean' ? body.consentGranted : undefined;
      const enabled = typeof body.enabled === 'boolean' ? body.enabled : undefined;
      if (enabled === true && !settings.enableAutoApplyGlobally && !isAdminAuthUser(req.authUser)) {
        res.status(503).json({
          error: 'Les candidatures automatiques sont temporairement désactivées globalement par l’administration.',
          code: 'AUTO_APPLY_GLOBALLY_DISABLED',
        });
        return;
      }
      if (enabled === true && consentGranted === false) {
        res.status(400).json({
          error: 'Votre consentement explicite est obligatoire pour activer les candidatures automatiques.',
        });
        return;
      }
      const updated = upsertAutoApplySettings({
        uid: req.authUser!.uid,
        enabled,
        consentGranted,
        minMatchScore:
          typeof body.minMatchScore === 'number' ? body.minMatchScore : undefined,
        allowDirectPortal:
          typeof body.allowDirectPortal === 'boolean' ? body.allowDirectPortal : undefined,
        allowVerifiedEmail:
          typeof body.allowVerifiedEmail === 'boolean' ? body.allowVerifiedEmail : undefined,
        queueManualPortals:
          typeof body.queueManualPortals === 'boolean' ? body.queueManualPortals : undefined,
      });
      res.json({ settings: updated });
    }
  );

  app.post(
    '/api/auto-apply/run',
    requireFirebaseAuth,
    requirePremiumPlan('lancement des candidatures automatiques'),
    aiLimiter,
    async (req: AuthedRequest, res) => {
      try {
        const settings = getPlatformSettings();
        if (!settings.enableAutoApplyGlobally && !isAdminAuthUser(req.authUser)) {
          res.status(503).json({
            error: 'Les candidatures automatiques sont temporairement désactivées globalement par l’administration.',
            code: 'AUTO_APPLY_GLOBALLY_DISABLED',
          });
          return;
        }
        const result = await runCandidateAutoApplyBatch({
          authUser: req.authUser!,
          profileOverride:
            req.body?.profile && typeof req.body.profile === 'object' ? req.body.profile : undefined,
          cvOverride: req.body?.cv && typeof req.body.cv === 'object' ? req.body.cv : undefined,
          includeLiveFeeds: req.body?.includeLiveFeeds !== false,
        });
        res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erreur lors de la recherche automatique.';
        const status = msg.startsWith('PREMIUM_REQUIRED')
          ? 403
          : msg.startsWith('CONSENT_REQUIRED') || msg.startsWith('PROFILE_INCOMPLETE')
            ? 400
            : 500;
        res.status(status).json({ error: msg });
      }
    }
  );

  // OPENSTREETMAP / NOMINATIM FREE GEOCODING & REVERSE GEOCODING (Rate-limited + Cached + Fallback)
  app.get('/api/geo/search', feedsLimiter, async (req, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const city = typeof req.query.city === 'string' ? req.query.city : '';
      const country = typeof req.query.country === 'string' ? req.query.country : '';
      const lang = typeof req.query.lang === 'string' ? req.query.lang : 'en';
      const limit = Number(req.query.limit) || 6;

      if (!q.trim() && !city.trim() && !country.trim()) {
        res.status(400).json({ error: 'Please specify a city, country, or address query.' });
        return;
      }

      const result = await searchNominatimPlaces({ q, city, country, lang, limit });
      res.json(result);
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/geo/reverse', feedsLimiter, async (req, res) => {
    try {
      const lat = Number(req.query.lat);
      const lon = Number(req.query.lon);
      const lang = typeof req.query.lang === 'string' ? req.query.lang : 'en';

      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        res.status(400).json({ error: 'Valid lat and lon query parameters are required.' });
        return;
      }

      const result = await reverseNominatimPlace({ lat, lon, lang });
      res.json(result);
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/geo/resolve-batch', feedsLimiter, async (req, res) => {
    try {
      const labels = Array.isArray(req.body?.labels)
        ? req.body.labels.filter((item: unknown): item is string => typeof item === 'string')
        : [];
      const lang = typeof req.body?.lang === 'string' ? req.body.lang : 'en';
      const resolved = await resolveLocationsBatch(labels, lang);
      res.json({ resolved });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const msg = err instanceof Error ? err.message : 'Erreur interne du serveur.';
      const status =
        typeof (err as any)?.status === 'number' && (err as any).status >= 400
          ? (err as any).status
          : 500;
      if (status >= 500) {
        logRuntimeError({
          source: 'express',
          endpoint: `${req.method} ${req.path}`,
          message: msg,
          statusCode: status,
        });
      }
      if (!res.headersSent) {
        res.status(status).json({
          error: status >= 500 ? 'Erreur serveur temporaire. Veuillez réessayer.' : msg,
        });
      }
    }
  );

  return app;
}

async function startServer() {
  const app = createJobfoundsExpressApp({ startWorker: true, seedStarterTargets: true });
  const httpServer = http.createServer(app);
  attachLiveVoiceBridge(httpServer, getAiClient);

  // Vite dev middleware or static production build
  const projectRoot =
    process.env.JOBFOUNDS_PROJECT_ROOT ||
    (fs.existsSync(path.join(__dirname, 'package.json'))
      ? __dirname
      : path.resolve(__dirname, '..'));
  const distPath = path.resolve(projectRoot, 'dist');
  const isCompiledServerJs =
    __filename.endsWith('.js') ||
    __filename.endsWith('.mjs') ||
    process.env.JOBFOUNDS_COMPILED_ENTRY === '1';
  const isProd =
    process.env.NODE_ENV === 'production' ||
    ((isCompiledServerJs || process.env.npm_lifecycle_event === 'start') &&
      fs.existsSync(path.join(distPath, 'index.html')));
  // Unknown /api/* routes return JSON 404 in both dev and production rather than falling through to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: hmrDisabled ? false : { server: httpServer },
        hmr: hmrDisabled ? false : true,
      },
      appType: 'spa',
    });

    if (hmrDisabled) {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript; charset=utf-8').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }

    app.use(vite.middlewares);
  } else {
    const indexHtmlPath = path.join(distPath, 'index.html');
    const setNoCacheHeaders = (res: express.Response) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    };

    app.use('/assets/aistudio', (_req, res) => {
      res.status(404).end();
    });

    if (fs.existsSync(distPath)) {
      app.use(
        express.static(distPath, {
          index: false,
          setHeaders(res, filePath) {
            const base = path.basename(filePath).toLowerCase();
            if (
              base === 'index.html' ||
              base === 'sw.js' ||
              base === 'registersw.js' ||
              base === 'manifest.webmanifest'
            ) {
              setNoCacheHeaders(res);
            } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            }
          },
        })
      );
    }

    const KNOWN_SPA_PATHS = new Set([
      '/',
      '/admin',
      '/mentions-legales',
      '/confidentialite',
      '/cgu',
      '/matching',
      '/jobs',
      '/cv',
      '/ats',
      '/companies',
      '/watchlist',
      '/verify',
      '/career',
      '/account',
      '/recruiter',
      '/messages',
    ]);

    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      const normalizedPath = req.path === '/' ? '/' : req.path.replace(/\/+$/, '');
      const isKnownRoute = KNOWN_SPA_PATHS.has(normalizedPath);
      setNoCacheHeaders(res);
      if (!isKnownRoute) {
        res.status(404);
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      }
      if (fs.existsSync(indexHtmlPath)) {
        res.sendFile(indexHtmlPath);
        return;
      }
      res
        .status(503)
        .type('text/plain; charset=utf-8')
        .send(
          'JOBFOUNDS frontend bundle (dist/index.html) is not built yet. Run "npm run build" and restart the Node.js application.'
        );
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `JOBFOUNDS server listening on http://0.0.0.0:${PORT} (mode=${isProd ? 'production' : 'development'}, worker=${getWorkerMode()})`
    );
  });

  const gracefulShutdown = (signal: string) => {
    console.log(`[JOBFOUNDS] Received ${signal}, shutting down cleanly...`);
    httpServer.close(() => {
      closeEngineDb();
      process.exit(0);
    });
    setTimeout(() => {
      closeEngineDb();
      process.exit(0);
    }, 8000).unref();
  };

  process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.once('SIGINT', () => gracefulShutdown('SIGINT'));
}

if (process.env.JOBFOUNDS_SKIP_AUTOSTART !== '1') {
  startServer().catch((err) => {
    console.error('Failed to start JOBFOUNDS server:', err);
    process.exit(1);
  });
}
