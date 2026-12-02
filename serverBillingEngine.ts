import crypto from 'node:crypto';
import express from 'express';
import {
  type BillingPlanId,
  type BillingSubscriptionRecord,
  type BillingSubscriptionStatus,
  type PlanQuotaConfigRecord,
  countUserApplicationsInCurrentMonth,
  countUserInterviewsInCurrentMonth,
  countUserMonthlyUsageMetrics,
  getAllPlanQuotaConfigs,
  getBillingSubscription,
  getBillingSubscriptionByCustomerId,
  getBillingSubscriptionBySubscriptionId,
  getPlanQuotaConfig,
  normalizeBillingPlanId,
  normalizeQuotaPlanId,
  updatePlanQuotaConfig,
  upsertBillingSubscription,
  writeAuditLog,
} from './serverEngineDb.ts';
import {
  type AuthedRequest,
  type VerifiedAuthUser,
  createRateLimiter,
  isAdminAuthUser,
  requireAdminAuth,
  requireFirebaseAuth,
} from './serverSecurity.ts';
import { getResendFromEmail } from './serverApplicationEngine.ts';
import { getDeployVaultEnvValue } from './serverDeployEngine.ts';

const STRIPE_API_BASE = 'https://api.stripe.com/v1';

function escapeHtmlBasic(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getPlanDisplayName(planId: BillingPlanId): string {
  if (planId === 'candidate_premium') return 'Candidate Premium (29,99 $ / mois)';
  if (planId === 'candidate_starter') return 'Candidate Professional (15,00 $ / mois)';
  return 'Candidate Standard (Gratuit)';
}

async function sendBillingLifecycleEmail(params: {
  to: string;
  subject: string;
  headline: string;
  bodyText: string;
}): Promise<void> {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const fromEmail = getResendFromEmail();
  const to = (params.to || '').trim();
  if (!apiKey || !fromEmail || !to || !to.includes('@')) return;

  const appUrl = (process.env.APP_URL || 'https://jobfounds.com').trim();
  const safeAppUrl = /^https?:\/\//i.test(appUrl) ? escapeHtmlBasic(appUrl) : 'https://jobfounds.com';
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#F4F8FC;font-family:Inter,Segoe UI,Arial,sans-serif;color:#06132F;">
    <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #D9E6F2;border-radius:14px;overflow:hidden;">
      <tr>
        <td style="background:#06132F;padding:20px 28px;color:#FFFFFF;">
          <div style="font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:#A9D8F5;font-weight:700;">JOBFOUNDS · Billing</div>
          <div style="font-size:18px;font-weight:700;margin-top:6px;">${escapeHtmlBasic(params.headline)}</div>
        </td>
      </tr>
      <tr>
        <td style="padding:26px 28px;font-size:14px;line-height:1.65;color:#1E293B;">
          <p style="margin:0 0 18px;">${escapeHtmlBasic(params.bodyText).replace(/\n/g, '<br />')}</p>
          <a href="${safeAppUrl}" style="display:inline-block;padding:10px 18px;background:#0F2C59;color:#FFFFFF;text-decoration:none;border-radius:8px;font-size:13px;font-weight:600;">Manage My Subscription</a>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [to],
        subject: params.subject,
        html,
        text: `${params.headline}\n\n${params.bodyText}\n\nGérer votre abonnement : ${appUrl}`,
      }),
    });
  } catch {
    // Non-blocking: never fail Stripe webhooks if email relay is temporarily unavailable
  } finally {
    clearTimeout(timer);
  }
}

export interface BillingPlanView {
  id: BillingPlanId;
  audience: 'candidate' | 'employer' | 'all';
  configured: boolean;
  priceMonthlyUsd: number | null;
  priceLabelFr: string;
  priceLabelEn: string;
  nameFr: string;
  nameEn: string;
  descriptionFr: string;
  descriptionEn: string;
  featuresFr: string[];
  featuresEn: string[];
  limitationsFr?: string[];
  limitationsEn?: string[];
  recommended?: boolean;
}

export interface UserQuotaSnapshot {
  planId: BillingPlanId;
  monthlySearchesLimit: number; // -1 = unlimited
  monthlyManualLimit: number; // -1 = unlimited
  monthlyAutoLimit: number; // 0 = disabled, -1 = unlimited
  maxActiveCampaigns: number; // -1 = unlimited
  maxTargetCompanies: number; // -1 = unlimited
  monthlyCvGenerationsLimit: number; // -1 = unlimited
  monthlyCoverLettersLimit: number; // -1 = unlimited
  monthlyAiActionsLimit: number; // -1 = unlimited
  monthlyInterviewLimit: number; // -1 = unlimited
  usedSearchesThisMonth: number;
  usedManualThisMonth: number;
  usedAutoThisMonth: number;
  usedTotalThisMonth: number;
  activeCampaignsCount: number;
  usedAiActionsThisMonth: number;
  remainingManual: number | null; // null = unlimited
  remainingAuto: number | null; // null = unlimited
  usedInterviewsThisMonth: number;
  remainingInterviews: number | null; // null = unlimited
  config: PlanQuotaConfigRecord;
}

export interface UserEntitlements {
  effectivePlanId: BillingPlanId;
  subscriptionStatus: BillingSubscriptionStatus;
  isAdmin: boolean;
  isStripeProductionActive: boolean;
  isStarterOrAbove: boolean;
  isPremium: boolean;
  canSearchAndApply: boolean;
  canImportAndEditCv: boolean;
  canUseProCvTemplates: boolean;
  canGenerateCoverLetters: boolean;
  canOptimizeCv: boolean;
  canRunDeepProfileAnalysis: boolean;
  canUseAdvancedMatching: boolean;
  canUseAutoApply: boolean;
  canUseAdvancedTracking: boolean;
  quotas?: UserQuotaSnapshot;
}

function readBillingEnv(key: string): string {
  const fromProcess = (process.env[key] || '').trim();
  if (fromProcess) return fromProcess;
  return getDeployVaultEnvValue(key);
}

function getStripeSecretKey(): string {
  return readBillingEnv('STRIPE_SECRET_KEY');
}

function getStripeWebhookSecret(): string {
  return readBillingEnv('STRIPE_WEBHOOK_SECRET');
}

export function getPlanPriceId(planId: BillingPlanId): string {
  if (planId === 'candidate_starter') {
    return readBillingEnv('STRIPE_PRICE_CANDIDATE_STARTER');
  }
  if (planId === 'candidate_premium') {
    return (
      readBillingEnv('STRIPE_PRICE_CANDIDATE_PREMIUM') ||
      readBillingEnv('STRIPE_PRICE_CANDIDATE_PRO')
    );
  }
  return '';
}

interface LiveStripeCatalogCache {
  fetchedAt: number;
  amounts: Partial<Record<BillingPlanId, number>>;
  resolvedPriceIds: Partial<Record<BillingPlanId, string>>;
}

let liveStripeCatalogCache: LiveStripeCatalogCache = {
  fetchedAt: 0,
  amounts: {},
  resolvedPriceIds: {},
};

export function isStripeBillingConfigured(): boolean {
  return Boolean(
    getStripeSecretKey() &&
      (getPlanPriceId('candidate_starter') ||
        getPlanPriceId('candidate_premium') ||
        liveStripeCatalogCache.resolvedPriceIds.candidate_starter ||
        liveStripeCatalogCache.resolvedPriceIds.candidate_premium)
  );
}

function resolvePlanIdFromPriceId(priceId: string): BillingPlanId {
  const clean = (priceId || '').trim();
  if (!clean) return 'free';
  const starterPrice = getPlanPriceId('candidate_starter');
  const premiumPrice = getPlanPriceId('candidate_premium');
  const resolvedStarter = liveStripeCatalogCache.resolvedPriceIds.candidate_starter || '';
  const resolvedPremium = liveStripeCatalogCache.resolvedPriceIds.candidate_premium || '';
  if ((starterPrice && clean === starterPrice) || (resolvedStarter && clean === resolvedStarter)) {
    return 'candidate_starter';
  }
  if ((premiumPrice && clean === premiumPrice) || (resolvedPremium && clean === resolvedPremium)) {
    return 'candidate_premium';
  }
  return 'free';
}

function normalizeStripeStatus(rawStatus: unknown): BillingSubscriptionStatus {
  const s = String(rawStatus || '').toLowerCase();
  if (s === 'active') return 'active';
  if (s === 'trialing') return 'trialing';
  if (s === 'past_due' || s === 'unpaid') return 'past_due';
  if (s === 'canceled' || s === 'incomplete_expired') return 'canceled';
  if (s === 'incomplete') return 'incomplete';
  return 'free';
}

function isSubscriptionExpired(sub: BillingSubscriptionRecord): boolean {
  if (!sub.currentPeriodEnd) return false;
  const endMs = Date.parse(sub.currentPeriodEnd);
  if (!Number.isFinite(endMs)) return false;
  // 24h grace window for Stripe renewal webhook propagation
  return Date.now() > endMs + 24 * 60 * 60_000;
}

export function buildUserQuotaSnapshot(
  uid: string | null | undefined,
  effectivePlanId: BillingPlanId,
  isAdmin: boolean
): UserQuotaSnapshot {
  const config = getPlanQuotaConfig(effectivePlanId);
  const usage = uid
    ? countUserApplicationsInCurrentMonth(uid)
    : { total: 0, manual: 0, auto: 0 };
  const interviewsUsed = uid ? countUserInterviewsInCurrentMonth(uid) : 0;
  const extraUsage = uid
    ? countUserMonthlyUsageMetrics(uid)
    : { searchesThisMonth: 0, aiActionsThisMonth: 0, activeCampaigns: 0 };

  if (isAdmin) {
    return {
      planId: effectivePlanId,
      monthlySearchesLimit: -1,
      monthlyManualLimit: -1,
      monthlyAutoLimit: -1,
      maxActiveCampaigns: -1,
      maxTargetCompanies: -1,
      monthlyCvGenerationsLimit: -1,
      monthlyCoverLettersLimit: -1,
      monthlyAiActionsLimit: -1,
      monthlyInterviewLimit: -1,
      usedSearchesThisMonth: extraUsage.searchesThisMonth,
      usedManualThisMonth: usage.manual,
      usedAutoThisMonth: usage.auto,
      usedTotalThisMonth: usage.total,
      activeCampaignsCount: extraUsage.activeCampaigns,
      usedAiActionsThisMonth: extraUsage.aiActionsThisMonth,
      remainingManual: null,
      remainingAuto: null,
      usedInterviewsThisMonth: interviewsUsed,
      remainingInterviews: null,
      config,
    };
  }

  const remainingManual =
    config.monthlyManualApplications < 0
      ? null
      : Math.max(0, config.monthlyManualApplications - usage.manual);
  const remainingAuto =
    config.monthlyAutoApplications < 0
      ? null
      : Math.max(0, config.monthlyAutoApplications - usage.auto);
  const remainingInterviews =
    config.monthlyInterviewSimulations < 0
      ? null
      : Math.max(0, config.monthlyInterviewSimulations - interviewsUsed);

  return {
    planId: effectivePlanId,
    monthlySearchesLimit: config.monthlySearches,
    monthlyManualLimit: config.monthlyManualApplications,
    monthlyAutoLimit: config.monthlyAutoApplications,
    maxActiveCampaigns: config.maxActiveCampaigns,
    maxTargetCompanies: config.maxTargetCompanies,
    monthlyCvGenerationsLimit: config.monthlyCvGenerations,
    monthlyCoverLettersLimit: config.monthlyCoverLetters,
    monthlyAiActionsLimit: config.monthlyAiActions,
    monthlyInterviewLimit: config.monthlyInterviewSimulations,
    usedSearchesThisMonth: extraUsage.searchesThisMonth,
    usedManualThisMonth: usage.manual,
    usedAutoThisMonth: usage.auto,
    usedTotalThisMonth: usage.total,
    activeCampaignsCount: extraUsage.activeCampaigns,
    usedAiActionsThisMonth: extraUsage.aiActionsThisMonth,
    remainingManual,
    remainingAuto,
    usedInterviewsThisMonth: interviewsUsed,
    remainingInterviews,
    config,
  };
}

/**
 * Server-side authoritative entitlement resolver.
 * Never trusts client-supplied plan flags — evaluates SQLite Stripe subscription state + admin RBAC + admin-configured quotas.
 */
export function getUserEntitlements(authUser?: VerifiedAuthUser | null): UserEntitlements {
  const stripeProdActive = isStripeBillingConfigured();

  if (!authUser?.uid) {
    return {
      effectivePlanId: 'free',
      subscriptionStatus: 'free',
      isAdmin: false,
      isStripeProductionActive: stripeProdActive,
      isStarterOrAbove: false,
      isPremium: false,
      canSearchAndApply: false,
      canImportAndEditCv: false,
      canUseProCvTemplates: false,
      canGenerateCoverLetters: false,
      canOptimizeCv: false,
      canRunDeepProfileAnalysis: false,
      canUseAdvancedMatching: false,
      canUseAutoApply: false,
      canUseAdvancedTracking: false,
      quotas: buildUserQuotaSnapshot(null, 'free', false),
    };
  }

  if (isAdminAuthUser(authUser)) {
    return {
      effectivePlanId: 'candidate_premium',
      subscriptionStatus: 'active',
      isAdmin: true,
      isStripeProductionActive: stripeProdActive,
      isStarterOrAbove: true,
      isPremium: true,
      canSearchAndApply: true,
      canImportAndEditCv: true,
      canUseProCvTemplates: true,
      canGenerateCoverLetters: true,
      canOptimizeCv: true,
      canRunDeepProfileAnalysis: true,
      canUseAdvancedMatching: true,
      canUseAutoApply: true,
      canUseAdvancedTracking: true,
      quotas: buildUserQuotaSnapshot(authUser.uid, 'candidate_premium', true),
    };
  }

  const sub = getBillingSubscription(authUser.uid);
  const subStatus: BillingSubscriptionStatus = sub?.status || 'free';
  const isActiveStatus =
    (subStatus === 'active' || subStatus === 'trialing') && !(sub && isSubscriptionExpired(sub));

  const effectivePlanId: BillingPlanId = isActiveStatus && sub ? sub.planId : 'free';
  const isPremium = effectivePlanId === 'candidate_premium';
  const isStarterPaid = effectivePlanId === 'candidate_starter';
  const quotaSnapshot = buildUserQuotaSnapshot(authUser.uid, effectivePlanId, false);
  const isPastDue = subStatus === 'past_due';
  const isStarterOrAbove =
    isPremium ||
    isStarterPaid ||
    (!stripeProdActive && !isPastDue && subStatus !== 'canceled');

  // Free users can always import/edit their own CV (standard template) and submit manual
  // applications up to their admin-configurable monthly quota (unless past_due or quota is 0).
  const canImportAndEditCv = !isPastDue;
  const canSearchAndApply =
    isStarterOrAbove || (!isPastDue && quotaSnapshot.config.monthlyManualApplications !== 0);

  return {
    effectivePlanId,
    subscriptionStatus: subStatus,
    isAdmin: false,
    isStripeProductionActive: stripeProdActive,
    isStarterOrAbove,
    isPremium,
    canSearchAndApply,
    canImportAndEditCv,
    canUseProCvTemplates: isPremium && quotaSnapshot.config.allowProCvTemplates,
    canGenerateCoverLetters: isPremium && quotaSnapshot.config.allowCvBoostAdvanced,
    canOptimizeCv: isPremium && quotaSnapshot.config.allowCvBoostAdvanced,
    canRunDeepProfileAnalysis: isPremium,
    canUseAdvancedMatching: isPremium && quotaSnapshot.config.allowCandiboostAdvanced,
    canUseAutoApply: isPremium && quotaSnapshot.config.allowAutoApply,
    canUseAdvancedTracking: isPremium,
    quotas: quotaSnapshot,
  };
}

/**
 * Express middleware enforcing server-side Candidate Premium (29,99 $ / mois) entitlement.
 * Must be placed after attachFirebaseAuth (or requireFirebaseAuth).
 */
export function requirePremiumPlan(featureLabel = 'fonctionnalité Premium'): express.RequestHandler {
  return (req: AuthedRequest, res, next) => {
    if (!req.authUser?.uid) {
      res.status(401).json({
        error: 'Connexion requise pour accéder à cette fonctionnalité.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }
    const entitlements = getUserEntitlements(req.authUser);
    if (!entitlements.isPremium) {
      res.status(403).json({
        error: `Accès réservé au Plan Premium (29,99 $ / mois) : ${featureLabel}. Passez au Plan Premium dans Mon compte pour débloquer cette fonctionnalité.`,
        code: 'PREMIUM_REQUIRED',
        requiredPlan: 'candidate_premium',
        currentPlan: entitlements.effectivePlanId,
        subscriptionStatus: entitlements.subscriptionStatus,
        feature: featureLabel,
      });
      return;
    }
    next();
  };
}

export function requireStarterPlan(featureLabel = 'fonctionnalité Professionnel'): express.RequestHandler {
  return (req: AuthedRequest, res, next) => {
    if (!req.authUser?.uid) {
      res.status(401).json({
        error: 'Connexion requise pour accéder à cette fonctionnalité.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }
    const entitlements = getUserEntitlements(req.authUser);
    if (!entitlements.isStarterOrAbove) {
      res.status(403).json({
        error: `Abonnement Professionnel (15,00 $ / mois) ou Premium (29,99 $ / mois) requis pour : ${featureLabel}.`,
        code: 'STARTER_REQUIRED',
        requiredPlan: 'candidate_starter',
        currentPlan: entitlements.effectivePlanId,
        subscriptionStatus: entitlements.subscriptionStatus,
        feature: featureLabel,
      });
      return;
    }
    next();
  };
}

function buildSafeAppBaseUrl(req: express.Request): string {
  const envUrl = (process.env.APP_URL || '').trim();
  if (envUrl) {
    try {
      const parsed = new URL(envUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return `${parsed.protocol}//${parsed.host}`;
      }
    } catch {
      // Fallback to validated host header below
    }
  }
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim();
  const proto = forwardedProto === 'https' || req.secure ? 'https' : 'http';
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000')
    .split(',')[0]
    .trim();
  const safeHost = /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(rawHost) ? rawHost : 'localhost:3000';
  return `${proto}://${safeHost}`;
}

export function getBillingCatalog(): BillingPlanView[] {
  const hasSecret = Boolean(getStripeSecretKey());
  return [
    {
      id: 'candidate_starter',
      audience: 'candidate',
      configured: hasSecret && Boolean(getPlanPriceId('candidate_starter')),
      priceMonthlyUsd: 15,
      priceLabelFr: '15,00 $ / mois',
      priceLabelEn: '$15.00 / month',
      nameFr: 'Plan Professionnel',
      nameEn: 'Candidate Professional',
      descriptionFr:
        'Pour accélérer vos candidatures manuelles avec un quota étendu, un suivi structuré et un accès complet au Job Board et à la préparation d’entretien.',
      descriptionEn:
        'Accelerate manual applications with an expanded monthly quota, structured tracking, full Job Board access, and interview preparation.',
      featuresFr: [
        'Quota mensuel étendu de candidatures manuelles vérifiées',
        'Recherche internationale d’offres vérifiées et suivi complet',
        'Importation, édition et mise à jour illimitée de votre CV (PDF, DOCX, texte)',
        'Préparation et simulations d’entretien avec rapport d’évaluation',
        'Veille des entreprises qui recrutent réellement',
        'Notifications en direct sur l’avancement de vos candidatures',
      ],
      featuresEn: [
        'Expanded monthly manual application quota',
        'Verified international job search and full application tracking',
        'Unlimited CV import, editing, and updates (PDF, DOCX, text)',
        'Interview coaching & simulations with structured evaluation reports',
        'Active hiring company monitoring & career page signals',
        'Live notifications on your application progress',
      ],
      limitationsFr: [
        'Aucun accès aux modèles de CV professionnels avancés JOBFOUNDS',
        'Aucun accès à l’optimisation ATS avancée ni aux lettres automatiques',
        'Aucun accès aux candidatures automatiques (Auto-Apply)',
      ],
      limitationsEn: [
        'No access to JOBFOUNDS Pro CV templates',
        'No access to advanced ATS optimization or automated cover letters',
        'No access to automatic applications (Auto-Apply)',
      ],
    },
    {
      id: 'candidate_premium',
      audience: 'candidate',
      configured: hasSecret && Boolean(getPlanPriceId('candidate_premium')),
      priceMonthlyUsd: 29.99,
      priceLabelFr: '29,99 $ / mois',
      priceLabelEn: '$29.99 / month',
      nameFr: 'Plan Premium',
      nameEn: 'Candidate Premium',
      recommended: true,
      descriptionFr:
        'Toute la puissance JOBFOUNDS : Job-Boost complet, CV Boost Pro + ATS, lettres ciblées, simulations d’entretien étendues et Auto-Apply encadré.',
      descriptionEn:
        'Full JOBFOUNDS suite: full Job-Boost suite, Pro CV Boost + ATS optimization, tailored cover letters, expanded interview coaching, and controlled Auto-Apply.',
      featuresFr: [
        'Toutes les fonctionnalités du Plan Professionnel incluses',
        'Modèles de CV professionnels JOBFOUNDS & optimisation ATS complète',
        'Adaptation ciblée du CV et lettres de motivation sur mesure par offre',
        'Job-Boost complet : campagnes guidées & recherche étendue',
        'Auto-Apply intelligent avec contrôle strict, anti-doublon et quota mensuel',
        'Simulations d’entretien étendues (vocal & écrit) avec historique complet',
        'Suivi avancé des candidatures et synchronisation des réponses recruteurs',
        'Accès complet à toutes les fonctionnalités Premium JOBFOUNDS',
      ],
      featuresEn: [
        'All Professional Plan features included',
        'JOBFOUNDS Pro CV templates & full ATS optimization',
        'Role-tailored CVs and custom cover letters for each opening',
        'Full Job-Boost: guided campaigns & extended job discovery',
        'Controlled Auto-Apply with deduplication and monthly quota governance',
        'Expanded voice & interactive interview simulations with progress history',
        'Advanced application tracking and recruiter reply sync',
        'Full access to all JOBFOUNDS Premium modules',
      ],
    },
  ];
}

export function verifyStripeWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string,
  webhookSecret: string,
  toleranceSeconds = 300
): boolean {
  if (!signatureHeader || !webhookSecret || !rawBody || rawBody.length === 0) {
    return false;
  }
  const parts = signatureHeader.split(',').map((p) => p.trim());
  let timestamp = '';
  const signatures: string[] = [];
  for (const part of parts) {
    const [k, v] = part.split('=');
    if (k === 't' && v) timestamp = v;
    if (k === 'v1' && v) signatures.push(v);
  }
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || signatures.length === 0) {
    return false;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > toleranceSeconds) {
    return false;
  }
  const signedPayload = `${timestamp}.${rawBody.toString('utf8')}`;
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(signedPayload, 'utf8')
    .digest('hex');
  const expectedBuf = Buffer.from(expected, 'hex');
  for (const sig of signatures) {
    if (!/^[0-9a-f]+$/i.test(sig) || sig.length !== expected.length) continue;
    const sigBuf = Buffer.from(sig, 'hex');
    if (sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return true;
    }
  }
  return false;
}

async function callStripeApi(
  endpoint: string,
  method: 'GET' | 'POST' = 'POST',
  params?: Record<string, string>
): Promise<{ ok: boolean; status: number; data: any }> {
  const secret = getStripeSecretKey();
  if (!secret) {
    return { ok: false, status: 503, data: { error: { message: 'Stripe is not configured.' } } };
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secret}`,
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const init: RequestInit = { method, headers, signal: controller.signal };
    if (method === 'POST' && params) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      init.body = new URLSearchParams(params).toString();
    }
    const response = await fetch(`${STRIPE_API_BASE}${endpoint}`, init);
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export function createStripeWebhookHandler(): express.RequestHandler {
  return (req, res) => {
    const webhookSecret = getStripeWebhookSecret();
    if (!webhookSecret) {
      res.status(503).json({ error: 'Stripe webhook secret is not configured.' });
      return;
    }
    const sigHeader = String(req.headers['stripe-signature'] || '');
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    if (!verifyStripeWebhookSignature(rawBody, sigHeader, webhookSecret)) {
      res.status(400).json({ error: 'Invalid Stripe signature.' });
      return;
    }

    let event: any;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      res.status(400).json({ error: 'Invalid JSON payload.' });
      return;
    }

    const eventType = String(event?.type || '');
    const obj = event?.data?.object;

    try {
      if (eventType === 'checkout.session.completed' && obj) {
        const uid = String(obj.client_reference_id || obj.metadata?.uid || '').trim();
        const paymentStatus = String(obj.payment_status || '').toLowerCase();
        // Activate only when payment is genuinely confirmed (paid or trial/no_payment_required)
        const isPaid =
          paymentStatus === '' ||
          paymentStatus === 'paid' ||
          paymentStatus === 'no_payment_required';
        const planId = normalizeBillingPlanId(obj.metadata?.planId || 'candidate_starter');
        const customerId = String(obj.customer || '').trim();
        const subscriptionId = String(obj.subscription || '').trim();
        const email = String(obj.customer_details?.email || obj.customer_email || '').trim();
        if (uid) {
          upsertBillingSubscription({
            uid,
            email,
            planId: isPaid ? planId : 'free',
            status: isPaid ? 'active' : 'incomplete',
            stripeCustomerId: customerId,
            stripeSubscriptionId: subscriptionId,
          });
          writeAuditLog({
            actorUid: uid,
            actorEmail: email,
            actorRole: 'billing_webhook',
            action: 'billing.checkout_completed',
            targetType: 'billing_subscription',
            targetId: subscriptionId || customerId || uid,
            details: { planId, paymentStatus: paymentStatus || 'paid', activated: isPaid },
          });
          if (isPaid && email) {
            void sendBillingLifecycleEmail({
              to: email,
              subject: `[JOBFOUNDS] Confirmation de votre ${getPlanDisplayName(planId)}`,
              headline: `Votre ${getPlanDisplayName(planId)} est actif`,
              bodyText: `Merci pour votre confiance. Votre abonnement ${getPlanDisplayName(planId)} a été activé suite à la confirmation réelle de votre paiement Stripe.\n\nVous pouvez gérer votre renouvellement, télécharger vos factures ou résilier à tout moment depuis Mon compte → Abonnement.`,
            }).catch(() => {});
          }
        }
      } else if (
        (eventType === 'customer.subscription.created' ||
          eventType === 'customer.subscription.updated' ||
          eventType === 'customer.subscription.deleted') &&
        obj
      ) {
        const customerId = String(obj.customer || '').trim();
        const subscriptionId = String(obj.id || '').trim();
        const existing =
          getBillingSubscriptionBySubscriptionId(subscriptionId) ||
          getBillingSubscriptionByCustomerId(customerId);
        const uid = String(obj.metadata?.uid || existing?.uid || '').trim();
        if (uid) {
          const priceId = String(obj.items?.data?.[0]?.price?.id || '');
          const mappedFromPrice = resolvePlanIdFromPriceId(priceId);
          const mappedFromMeta = obj.metadata?.planId
            ? normalizeBillingPlanId(obj.metadata.planId)
            : 'free';
          const status: BillingSubscriptionStatus =
            eventType === 'customer.subscription.deleted'
              ? 'canceled'
              : normalizeStripeStatus(obj.status);
          const planId: BillingPlanId =
            status === 'canceled'
              ? 'free'
              : mappedFromPrice !== 'free'
                ? mappedFromPrice
                : mappedFromMeta !== 'free'
                  ? mappedFromMeta
                  : existing?.planId || 'candidate_starter';
          const periodEndUnix = Number(obj.current_period_end);
          const currentPeriodEnd =
            Number.isFinite(periodEndUnix) && periodEndUnix > 0
              ? new Date(periodEndUnix * 1000).toISOString()
              : existing?.currentPeriodEnd ?? null;

          upsertBillingSubscription({
            uid,
            planId,
            status,
            stripeCustomerId: customerId,
            stripeSubscriptionId: subscriptionId,
            currentPeriodEnd,
          });
          writeAuditLog({
            actorUid: uid,
            actorRole: 'billing_webhook',
            action: `billing.${eventType}`,
            targetType: 'billing_subscription',
            targetId: subscriptionId || customerId || uid,
            details: { planId, status, currentPeriodEnd },
          });
        }
      } else if (eventType === 'invoice.payment_succeeded' && obj) {
        const customerId = String(obj.customer || '').trim();
        const subscriptionId = String(obj.subscription || '').trim();
        const existing =
          (subscriptionId ? getBillingSubscriptionBySubscriptionId(subscriptionId) : null) ||
          (customerId ? getBillingSubscriptionByCustomerId(customerId) : null);
        if (existing?.uid) {
          const linePriceId = String(obj.lines?.data?.[0]?.price?.id || '');
          const resolvedPlan = resolvePlanIdFromPriceId(linePriceId);
          const periodEndUnix = Number(
            obj.lines?.data?.[0]?.period?.end || obj.period_end || 0
          );
          const currentPeriodEnd =
            Number.isFinite(periodEndUnix) && periodEndUnix > 0
              ? new Date(periodEndUnix * 1000).toISOString()
              : existing.currentPeriodEnd;
          upsertBillingSubscription({
            uid: existing.uid,
            planId: resolvedPlan !== 'free' ? resolvedPlan : existing.planId,
            status: 'active',
            stripeCustomerId: customerId || existing.stripeCustomerId,
            stripeSubscriptionId: subscriptionId || existing.stripeSubscriptionId,
            currentPeriodEnd,
          });
          writeAuditLog({
            actorUid: existing.uid,
            actorRole: 'billing_webhook',
            action: 'billing.invoice_payment_succeeded',
            targetType: 'billing_subscription',
            targetId: subscriptionId || existing.uid,
            details: { planId: resolvedPlan !== 'free' ? resolvedPlan : existing.planId, currentPeriodEnd },
          });
        }
      } else if (eventType === 'invoice.payment_failed' && obj) {
        const customerId = String(obj.customer || '').trim();
        const subscriptionId = String(obj.subscription || '').trim();
        const existing =
          (subscriptionId ? getBillingSubscriptionBySubscriptionId(subscriptionId) : null) ||
          (customerId ? getBillingSubscriptionByCustomerId(customerId) : null);
        if (existing?.uid) {
          upsertBillingSubscription({
            uid: existing.uid,
            planId: existing.planId,
            status: 'past_due',
            stripeCustomerId: customerId || existing.stripeCustomerId,
            stripeSubscriptionId: subscriptionId || existing.stripeSubscriptionId,
            currentPeriodEnd: existing.currentPeriodEnd,
          });
          writeAuditLog({
            actorUid: existing.uid,
            actorRole: 'billing_webhook',
            action: 'billing.invoice_payment_failed',
            targetType: 'billing_subscription',
            targetId: subscriptionId || existing.uid,
            details: { planId: existing.planId, status: 'past_due' },
          });
          const alertEmail = String(obj.customer_email || existing.email || '').trim();
          if (alertEmail) {
            void sendBillingLifecycleEmail({
              to: alertEmail,
              subject: '[JOBFOUNDS] Échec de renouvellement de votre abonnement',
              headline: 'Action requise : échec du paiement Stripe',
              bodyText: `Le renouvellement de votre ${getPlanDisplayName(existing.planId)} n’a pas pu aboutir.\n\nPour éviter l’interruption de vos fonctionnalités, mettez à jour votre moyen de paiement depuis Mon compte → Abonnement → Gérer sur Stripe.`,
            }).catch(() => {});
          }
        }
      }
    } catch (err) {
      console.error('[JOBFOUNDS Billing] Webhook processing error:', err);
      res.status(500).json({ error: 'Webhook processing failed.' });
      return;
    }

    res.json({ received: true });
  };
}

export function createBillingRouter(): express.Router {
  const router = express.Router();
  const billingLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    maxAuthenticated: 40,
    maxGuest: 30,
    bucketPrefix: 'billing',
  });

  async function resolveLiveStripeCatalog(forceRefresh = false): Promise<LiveStripeCatalogCache> {
    if (!getStripeSecretKey()) {
      return { fetchedAt: 0, amounts: {}, resolvedPriceIds: {} };
    }
    if (
      !forceRefresh &&
      liveStripeCatalogCache.fetchedAt > 0 &&
      Date.now() - liveStripeCatalogCache.fetchedAt < 10 * 60_000
    ) {
      return liveStripeCatalogCache;
    }

    const amounts: Partial<Record<BillingPlanId, number>> = {};
    const resolvedPriceIds: Partial<Record<BillingPlanId, string>> = {};
    let needsCatalogLookup = false;

    for (const planId of ['candidate_starter', 'candidate_premium'] as const) {
      const configuredPriceId = getPlanPriceId(planId);
      if (!configuredPriceId || !configuredPriceId.startsWith('price_')) {
        needsCatalogLookup = true;
        continue;
      }
      try {
        const res = await callStripeApi(`/prices/${encodeURIComponent(configuredPriceId)}`, 'GET');
        const unitAmount = Number(res.data?.unit_amount);
        if (res.ok && res.data?.active !== false && Number.isFinite(unitAmount) && unitAmount >= 0) {
          amounts[planId] = Math.round(unitAmount) / 100;
          resolvedPriceIds[planId] = String(res.data.id || configuredPriceId);
        } else {
          needsCatalogLookup = true;
        }
      } catch {
        needsCatalogLookup = true;
      }
    }

    // If a configured Price ID had a typo (e.g. l vs I) or was replaced in Stripe Dashboard,
    // verify against the live active monthly prices in the connected Stripe account.
    if (needsCatalogLookup) {
      try {
        const listRes = await callStripeApi(
          '/prices?active=true&limit=30&expand[]=data.product',
          'GET'
        );
        const items: any[] = Array.isArray(listRes.data?.data) ? listRes.data.data : [];
        for (const price of items) {
          if (!price?.id || price?.active === false) continue;
          if (price?.recurring?.interval !== 'month') continue;
          const unitAmount = Number(price.unit_amount);
          if (!Number.isFinite(unitAmount) || unitAmount <= 0) continue;
          const productName = String(
            typeof price.product === 'object' ? price.product?.name || '' : ''
          ).toLowerCase();

          if (
            !resolvedPriceIds.candidate_premium &&
            (productName.includes('premium') || unitAmount === 2999)
          ) {
            resolvedPriceIds.candidate_premium = String(price.id);
            amounts.candidate_premium = Math.round(unitAmount) / 100;
          } else if (
            !resolvedPriceIds.candidate_starter &&
            (productName.includes('professional') ||
              productName.includes('professionnel') ||
              productName.includes('starter') ||
              unitAmount === 1500)
          ) {
            resolvedPriceIds.candidate_starter = String(price.id);
            amounts.candidate_starter = Math.round(unitAmount) / 100;
          }
        }
      } catch {
        // Non-blocking fallback
      }
    }

    const fullyResolved = Boolean(
      resolvedPriceIds.candidate_starter && resolvedPriceIds.candidate_premium
    );
    liveStripeCatalogCache = {
      fetchedAt: fullyResolved ? Date.now() : 0,
      amounts,
      resolvedPriceIds,
    };
    return liveStripeCatalogCache;
  }

  async function resolveEffectivePlanPriceId(
    planId: 'candidate_starter' | 'candidate_premium',
    forceRefresh = false
  ): Promise<string> {
    const live = await resolveLiveStripeCatalog(forceRefresh);
    return live.resolvedPriceIds[planId] || getPlanPriceId(planId);
  }

  router.get('/status', billingLimiter, async (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const liveCatalog = await resolveLiveStripeCatalog();
    const hasSecret = Boolean(getStripeSecretKey());
    const plans = getBillingCatalog().map((plan) => {
      const liveUsd = liveCatalog.amounts[plan.id];
      const effectiveConfigured =
        hasSecret && Boolean(liveCatalog.resolvedPriceIds[plan.id] || getPlanPriceId(plan.id));
      if (typeof liveUsd === 'number' && Number.isFinite(liveUsd)) {
        const formattedFr = liveUsd.toFixed(2).replace('.', ',');
        const formattedEn = liveUsd.toFixed(2);
        return {
          ...plan,
          configured: effectiveConfigured,
          priceMonthlyUsd: liveUsd,
          priceLabelFr: `${formattedFr} $ / mois`,
          priceLabelEn: `$${formattedEn} / month`,
        };
      }
      return {
        ...plan,
        configured: effectiveConfigured,
      };
    });
    const stripeConfigured = Boolean(hasSecret && plans.some((p) => p.configured));
    const sub = req.authUser?.uid ? getBillingSubscription(req.authUser.uid) : null;
    const entitlements = getUserEntitlements(req.authUser);

    res.json({
      stripeConfigured,
      plans,
      entitlements,
      subscription: sub || {
        uid: req.authUser?.uid || '',
        email: req.authUser?.email || '',
        planId: 'free',
        status: 'free',
        stripeCustomerId: '',
        stripeSubscriptionId: '',
        currentPeriodEnd: null,
        updatedAt: '',
      },
    });
  });

  // Live authenticated quota snapshot
  router.get('/quotas', billingLimiter, requireFirebaseAuth, (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const entitlements = getUserEntitlements(req.authUser);
    res.json({
      effectivePlanId: entitlements.effectivePlanId,
      isAdmin: entitlements.isAdmin,
      quotas: entitlements.quotas,
    });
  });

  // Admin: read all configurable plan quotas
  router.get('/admin/quotas', billingLimiter, requireAdminAuth, (_req: AuthedRequest, res) => {
    res.json({
      plans: getAllPlanQuotaConfigs(),
    });
  });

  // Admin: update configurable plan quota without code changes
  router.put('/admin/quotas/:planId', billingLimiter, requireAdminAuth, (req: AuthedRequest, res) => {
    const rawPlanId = String(req.params.planId || '').trim().toLowerCase();
    if (!['free', 'candidate_starter', 'candidate_premium'].includes(rawPlanId)) {
      res.status(400).json({ error: 'Invalid planId. Allowed: free, candidate_starter, candidate_premium.' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const planId = normalizeQuotaPlanId(rawPlanId);
    const updated = updatePlanQuotaConfig(
      planId,
      {
        monthlySearches:
          body.monthlySearches !== undefined ? Number(body.monthlySearches) : undefined,
        monthlyManualApplications:
          body.monthlyManualApplications !== undefined ? Number(body.monthlyManualApplications) : undefined,
        monthlyAutoApplications:
          body.monthlyAutoApplications !== undefined ? Number(body.monthlyAutoApplications) : undefined,
        maxActiveCampaigns:
          body.maxActiveCampaigns !== undefined ? Number(body.maxActiveCampaigns) : undefined,
        maxTargetCompanies:
          body.maxTargetCompanies !== undefined ? Number(body.maxTargetCompanies) : undefined,
        monthlyCvGenerations:
          body.monthlyCvGenerations !== undefined ? Number(body.monthlyCvGenerations) : undefined,
        monthlyCoverLetters:
          body.monthlyCoverLetters !== undefined ? Number(body.monthlyCoverLetters) : undefined,
        monthlyAiActions:
          body.monthlyAiActions !== undefined ? Number(body.monthlyAiActions) : undefined,
        monthlyInterviewSimulations:
          body.monthlyInterviewSimulations !== undefined
            ? Number(body.monthlyInterviewSimulations)
            : undefined,
        allowProCvTemplates:
          typeof body.allowProCvTemplates === 'boolean' ? body.allowProCvTemplates : undefined,
        allowCvBoostAdvanced:
          typeof body.allowCvBoostAdvanced === 'boolean' ? body.allowCvBoostAdvanced : undefined,
        allowCandiboostAdvanced:
          typeof body.allowCandiboostAdvanced === 'boolean' ? body.allowCandiboostAdvanced : undefined,
        allowAutoApply:
          typeof body.allowAutoApply === 'boolean' ? body.allowAutoApply : undefined,
      },
      req.authUser?.email || req.authUser?.uid || 'admin'
    );
    res.json({
      plan: updated,
      plans: getAllPlanQuotaConfigs(),
    });
  });

  router.post('/checkout', billingLimiter, requireFirebaseAuth, async (req: AuthedRequest, res) => {
    const uid = req.authUser!.uid;
    const email = req.authUser!.email || '';
    const planId = normalizeBillingPlanId(req.body?.planId);
    if (planId !== 'candidate_starter' && planId !== 'candidate_premium') {
      res.status(400).json({ error: 'Plan d’abonnement invalide.' });
      return;
    }

    const priceId = await resolveEffectivePlanPriceId(planId);
    if (!getStripeSecretKey() || !priceId) {
      res.status(503).json({
        error:
          'Ce plan Stripe n’est pas encore activé sur le serveur. Configurez STRIPE_SECRET_KEY et l’identifiant Price Stripe correspondant dans votre panneau serveur.',
      });
      return;
    }

    const existing = getBillingSubscription(uid);
    const baseUrl = buildSafeAppBaseUrl(req);
    const params: Record<string, string> = {
      mode: 'subscription',
      'line_items[0][price]': priceId,
      'line_items[0][quantity]': '1',
      success_url: `${baseUrl}/?billing=success&plan=${encodeURIComponent(planId)}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/?billing=cancel`,
      client_reference_id: uid,
      'metadata[uid]': uid,
      'metadata[planId]': planId,
      'subscription_data[metadata][uid]': uid,
      'subscription_data[metadata][planId]': planId,
    };

    if (existing?.stripeCustomerId) {
      params.customer = existing.stripeCustomerId;
    } else if (email) {
      params.customer_email = email;
    }

    try {
      let stripeRes = await callStripeApi('/checkout/sessions', 'POST', params);

      if (!stripeRes.ok) {
        const errMsg = String(stripeRes.data?.error?.message || '');
        let shouldRetry = false;

        if (/no such price|inactive price/i.test(errMsg)) {
          const refreshedPriceId = await resolveEffectivePlanPriceId(planId, true);
          if (refreshedPriceId && refreshedPriceId !== params['line_items[0][price]']) {
            params['line_items[0][price]'] = refreshedPriceId;
            shouldRetry = true;
          }
        }

        if (/no such customer/i.test(errMsg) && params.customer) {
          delete params.customer;
          if (email) {
            params.customer_email = email;
          }
          upsertBillingSubscription({
            uid,
            email,
            planId: existing?.planId || 'free',
            status: existing?.status || 'free',
            stripeCustomerId: '',
            stripeSubscriptionId: '',
            currentPeriodEnd: existing?.currentPeriodEnd ?? null,
          });
          shouldRetry = true;
        }

        if (shouldRetry) {
          stripeRes = await callStripeApi('/checkout/sessions', 'POST', params);
        }
      }

      if (!stripeRes.ok || !stripeRes.data?.url) {
        res.status(502).json({
          error:
            stripeRes.data?.error?.message ||
            'Impossible d’initialiser la session de paiement Stripe.',
        });
        return;
      }

      res.json({ url: String(stripeRes.data.url), sessionId: String(stripeRes.data.id || '') });
    } catch {
      res.status(502).json({ error: 'Erreur réseau lors de la connexion à Stripe.' });
    }
  });

  // Upgrade or downgrade an active candidate subscription directly via Stripe Subscriptions API
  router.post(
    '/change-plan',
    billingLimiter,
    requireFirebaseAuth,
    async (req: AuthedRequest, res) => {
      const uid = req.authUser!.uid;
      const targetPlan = normalizeBillingPlanId(req.body?.planId);
      if (targetPlan !== 'candidate_starter' && targetPlan !== 'candidate_premium') {
        res.status(400).json({ error: 'Plan cible invalide (Starter ou Premium requis).' });
        return;
      }
      const targetPriceId = await resolveEffectivePlanPriceId(targetPlan);
      if (!getStripeSecretKey() || !targetPriceId) {
        res.status(503).json({
          error:
            'Stripe ou les identifiants Price Starter/Premium ne sont pas encore configurés sur le serveur.',
        });
        return;
      }

      const existing = getBillingSubscription(uid);
      if (!existing?.stripeSubscriptionId || (existing.status !== 'active' && existing.status !== 'trialing')) {
        res.status(409).json({
          error: 'Aucun abonnement actif à modifier. Veuillez souscrire via Stripe Checkout.',
          code: 'NO_ACTIVE_SUBSCRIPTION',
        });
        return;
      }
      if (existing.planId === targetPlan) {
        res.json({
          changed: false,
          subscription: existing,
          entitlements: getUserEntitlements(req.authUser),
        });
        return;
      }

      try {
        const subFetch = await callStripeApi(
          `/subscriptions/${encodeURIComponent(existing.stripeSubscriptionId)}`,
          'GET'
        );
        const itemId = String(subFetch.data?.items?.data?.[0]?.id || '');
        if (!subFetch.ok || !itemId) {
          res.status(502).json({
            error:
              subFetch.data?.error?.message ||
              'Impossible de récupérer l’abonnement Stripe actif.',
          });
          return;
        }

        const updateRes = await callStripeApi(
          `/subscriptions/${encodeURIComponent(existing.stripeSubscriptionId)}`,
          'POST',
          {
            'items[0][id]': itemId,
            'items[0][price]': targetPriceId,
            proration_behavior: 'create_prorations',
            'metadata[uid]': uid,
            'metadata[planId]': targetPlan,
          }
        );

        if (!updateRes.ok) {
          res.status(502).json({
            error:
              updateRes.data?.error?.message ||
              'Impossible de changer de plan sur Stripe.',
          });
          return;
        }

        const status = normalizeStripeStatus(updateRes.data?.status);
        const periodEndUnix = Number(updateRes.data?.current_period_end || 0);
        const currentPeriodEnd =
          Number.isFinite(periodEndUnix) && periodEndUnix > 0
            ? new Date(periodEndUnix * 1000).toISOString()
            : existing.currentPeriodEnd;

        const updated = upsertBillingSubscription({
          uid,
          planId: targetPlan,
          status,
          stripeCustomerId: existing.stripeCustomerId,
          stripeSubscriptionId: existing.stripeSubscriptionId,
          currentPeriodEnd,
        });

        writeAuditLog({
          actorUid: uid,
          actorEmail: req.authUser?.email || '',
          actorRole: 'user',
          action: 'billing.plan_changed',
          targetType: 'billing_subscription',
          targetId: existing.stripeSubscriptionId,
          details: { fromPlan: existing.planId, toPlan: targetPlan, status },
        });

        const notifyEmail = req.authUser?.email || existing.email || '';
        if (notifyEmail) {
          void sendBillingLifecycleEmail({
            to: notifyEmail,
            subject: `[JOBFOUNDS] Changement de formule confirmé : ${getPlanDisplayName(targetPlan)}`,
            headline: `Votre abonnement a été mis à jour`,
            bodyText: `Votre formule est passée de ${getPlanDisplayName(existing.planId)} à ${getPlanDisplayName(targetPlan)} avec prorata automatique Stripe.\n\nVos nouveaux droits d’accès sont actifs immédiatement sur votre espace JOBFOUNDS.`,
          }).catch(() => {});
        }

        res.json({
          changed: true,
          subscription: updated,
          entitlements: getUserEntitlements(req.authUser),
        });
      } catch {
        res.status(502).json({ error: 'Erreur réseau lors du changement de plan Stripe.' });
      }
    }
  );

  // Live Stripe subscription sync for immediate post-checkout confirmation (even without webhooks)
  router.post('/sync', billingLimiter, requireFirebaseAuth, async (req: AuthedRequest, res) => {
    const uid = req.authUser!.uid;
    const email = String(req.authUser!.email || '').trim().toLowerCase();
    const existing = getBillingSubscription(uid);

    if (!getStripeSecretKey()) {
      res.json({
        synced: false,
        subscription: existing,
        entitlements: getUserEntitlements(req.authUser),
      });
      return;
    }

    // Ensure the live Stripe price catalog is loaded so resolvePlanIdFromPriceId matches current prices
    await resolveEffectivePlanPriceId('candidate_starter').catch(() => '');
    await resolveEffectivePlanPriceId('candidate_premium').catch(() => '');

    const rawSessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
    const validSessionId = /^cs_(live|test)_[A-Za-z0-9_]{10,120}$/.test(rawSessionId)
      ? rawSessionId
      : '';

    const applyStripeSubscription = (
      subObj: any,
      fallbackCustomerId: string,
      fallbackPlanId?: BillingPlanId
    ) => {
      const priceId = String(subObj?.items?.data?.[0]?.price?.id || '');
      const mappedPlan = resolvePlanIdFromPriceId(priceId);
      const metaPlan = normalizeBillingPlanId(subObj?.metadata?.planId);
      const status = normalizeStripeStatus(subObj?.status);
      const periodEndUnix = Number(subObj?.current_period_end || 0);
      const currentPeriodEnd =
        Number.isFinite(periodEndUnix) && periodEndUnix > 0
          ? new Date(periodEndUnix * 1000).toISOString()
          : existing?.currentPeriodEnd ?? null;
      const resolvedPlan: BillingPlanId =
        status === 'canceled'
          ? 'free'
          : mappedPlan !== 'free'
            ? mappedPlan
            : metaPlan !== 'free'
              ? metaPlan
              : fallbackPlanId && fallbackPlanId !== 'free'
                ? fallbackPlanId
                : existing?.planId || 'free';

      const customerId =
        typeof subObj?.customer === 'string'
          ? subObj.customer
          : String(subObj?.customer?.id || fallbackCustomerId || existing?.stripeCustomerId || '');

      return upsertBillingSubscription({
        uid,
        email: email || existing?.email || '',
        planId: resolvedPlan,
        status,
        stripeCustomerId: customerId,
        stripeSubscriptionId: String(subObj?.id || existing?.stripeSubscriptionId || ''),
        currentPeriodEnd,
      });
    };

    try {
      // Priority 1: Verify explicit Stripe Checkout Session returned from redirect
      if (validSessionId) {
        const sessRes = await callStripeApi(
          `/checkout/sessions/${encodeURIComponent(validSessionId)}?expand[]=subscription`,
          'GET'
        );
        if (sessRes.ok && sessRes.data?.id) {
          const sess = sessRes.data;
          const ownerMatches =
            String(sess.client_reference_id || '') === uid ||
            String(sess.metadata?.uid || '') === uid;
          const isPaid =
            sess.payment_status === 'paid' || sess.payment_status === 'no_payment_required';

          if (ownerMatches && isPaid) {
            const metaPlan = normalizeBillingPlanId(sess.metadata?.planId);
            const customerId =
              typeof sess.customer === 'string'
                ? sess.customer
                : String(sess.customer?.id || existing?.stripeCustomerId || '');

            if (sess.subscription && typeof sess.subscription === 'object' && sess.subscription.id) {
              const updated = applyStripeSubscription(sess.subscription, customerId, metaPlan);
              res.json({
                synced: true,
                subscription: updated,
                entitlements: getUserEntitlements(req.authUser),
              });
              return;
            }

            if (typeof sess.subscription === 'string' && sess.subscription.startsWith('sub_')) {
              const subFetch = await callStripeApi(
                `/subscriptions/${encodeURIComponent(sess.subscription)}`,
                'GET'
              );
              if (subFetch.ok && subFetch.data?.id) {
                const updated = applyStripeSubscription(subFetch.data, customerId, metaPlan);
                res.json({
                  synced: true,
                  subscription: updated,
                  entitlements: getUserEntitlements(req.authUser),
                });
                return;
              }
            }

            if (metaPlan !== 'free') {
              const updated = upsertBillingSubscription({
                uid,
                email: email || existing?.email || '',
                planId: metaPlan,
                status: 'active',
                stripeCustomerId: customerId,
                stripeSubscriptionId:
                  typeof sess.subscription === 'string'
                    ? sess.subscription
                    : existing?.stripeSubscriptionId || '',
                currentPeriodEnd: existing?.currentPeriodEnd ?? null,
              });
              res.json({
                synced: true,
                subscription: updated,
                entitlements: getUserEntitlements(req.authUser),
              });
              return;
            }
          }
        }
      }

      // Priority 2: Refresh existing stored Stripe subscription
      if (existing?.stripeSubscriptionId) {
        const subFetch = await callStripeApi(
          `/subscriptions/${encodeURIComponent(existing.stripeSubscriptionId)}`,
          'GET'
        );
        if (subFetch.ok && subFetch.data?.id) {
          const updated = applyStripeSubscription(subFetch.data, existing.stripeCustomerId);
          res.json({
            synced: true,
            subscription: updated,
            entitlements: getUserEntitlements(req.authUser),
          });
          return;
        }
      }

      // Priority 3: Discover active subscription via Stripe customer ID or verified account email
      // (covers users who completed Stripe Checkout in a new tab and clicked "Actualiser le statut")
      const candidateCustomerIds: string[] = [];
      if (existing?.stripeCustomerId) {
        candidateCustomerIds.push(existing.stripeCustomerId);
      }
      if (email) {
        const custRes = await callStripeApi(
          `/customers?email=${encodeURIComponent(email)}&limit=5`,
          'GET'
        );
        if (custRes.ok && Array.isArray(custRes.data?.data)) {
          for (const cust of custRes.data.data) {
            const custEmail = String(cust?.email || '').trim().toLowerCase();
            const custId = String(cust?.id || '').trim();
            if (custId && custEmail === email && !candidateCustomerIds.includes(custId)) {
              candidateCustomerIds.push(custId);
            }
          }
        }
      }

      let bestSub: any = null;
      let bestScore = -1;
      let bestCustomerId = '';

      for (const custId of candidateCustomerIds.slice(0, 5)) {
        const subsRes = await callStripeApi(
          `/subscriptions?customer=${encodeURIComponent(custId)}&limit=10`,
          'GET'
        );
        if (!subsRes.ok || !Array.isArray(subsRes.data?.data)) continue;

        for (const sub of subsRes.data.data) {
          const subMetaUid = String(sub?.metadata?.uid || '').trim();
          if (subMetaUid && subMetaUid !== uid) continue;

          const priceId = String(sub?.items?.data?.[0]?.price?.id || '');
          const mappedPlan = resolvePlanIdFromPriceId(priceId);
          const metaPlan = normalizeBillingPlanId(sub?.metadata?.planId);
          if (mappedPlan === 'free' && metaPlan === 'free' && subMetaUid !== uid) continue;

          const status = normalizeStripeStatus(sub?.status);
          let score = 0;
          if (status === 'active') score += 100;
          else if (status === 'trialing') score += 90;
          else if (status === 'past_due') score += 40;
          else score += 10;
          if (subMetaUid === uid) score += 20;
          if (mappedPlan === 'candidate_premium' || metaPlan === 'candidate_premium') score += 5;

          if (score > bestScore) {
            bestScore = score;
            bestSub = sub;
            bestCustomerId = custId;
          }
        }
      }

      if (bestSub?.id) {
        const updated = applyStripeSubscription(bestSub, bestCustomerId);
        res.json({
          synced: true,
          subscription: updated,
          entitlements: getUserEntitlements(req.authUser),
        });
        return;
      }

      res.json({
        synced: false,
        subscription: existing,
        entitlements: getUserEntitlements(req.authUser),
      });
    } catch {
      res.status(502).json({ error: 'Erreur réseau lors de la synchronisation Stripe.' });
    }
  });

  router.post('/portal', billingLimiter, requireFirebaseAuth, async (req: AuthedRequest, res) => {
    const uid = req.authUser!.uid;
    const existing = getBillingSubscription(uid);
    if (!getStripeSecretKey()) {
      res.status(503).json({ error: 'Stripe n’est pas configuré sur ce serveur.' });
      return;
    }
    if (!existing?.stripeCustomerId) {
      res.status(404).json({ error: 'Aucun abonnement Stripe actif trouvé pour ce compte.' });
      return;
    }

    const baseUrl = buildSafeAppBaseUrl(req);
    try {
      const stripeRes = await callStripeApi('/billing_portal/sessions', 'POST', {
        customer: existing.stripeCustomerId,
        return_url: `${baseUrl}/?billing=portal`,
      });
      if (!stripeRes.ok || !stripeRes.data?.url) {
        res.status(502).json({
          error:
            stripeRes.data?.error?.message ||
            'Impossible d’ouvrir le portail de gestion Stripe.',
        });
        return;
      }
      res.json({ url: String(stripeRes.data.url) });
    } catch {
      res.status(502).json({ error: 'Erreur réseau lors de la connexion au portail Stripe.' });
    }
  });

  return router;
}
