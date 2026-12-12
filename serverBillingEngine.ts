import crypto from 'node:crypto';
import express from 'express';
import {
  type BillingPlanId,
  type BillingSource,
  type BillingSubscriptionRecord,
  type BillingSubscriptionStatus,
  type CustomUserQuotas,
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
  redeemPromoCodeForUser,
  updatePlanQuotaConfig,
  upsertBillingSubscription,
  writeAuditLog,
} from './serverEngineDb.ts';
import {
  computeEffectiveSubscriptionStatus,
  getPlatformSettings,
  isComplimentarySource,
  recordRealStripeTransaction,
} from './serverSuperAdminDb.ts';
import {
  type AuthedRequest,
  type VerifiedAuthUser,
  createRateLimiter,
  extractClientIp,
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
  const apiKey = readBillingEnv('RESEND_API_KEY');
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
  usedCoverLettersThisMonth: number;
  remainingCoverLetters: number | null; // null = unlimited
  usedCvGenerationsThisMonth: number;
  remainingCvGenerations: number | null; // null = unlimited
  config: PlanQuotaConfigRecord;
}

export interface UserEntitlements {
  effectivePlanId: BillingPlanId;
  subscriptionStatus: BillingSubscriptionStatus;
  billingSource: BillingSource;
  isComplimentary: boolean;
  subscriptionStartedAt: string | null;
  subscriptionExpiresAt: string | null;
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
  canUseAtsOptimization: boolean;
  canUseCvGenerator: boolean;
  canUseInterviewCoach: boolean;
  canUseAiFeatures: boolean;
  canUseSalaryAnalysis: boolean;
  canUseAdvancedSearch: boolean;
  quotas?: UserQuotaSnapshot;
}

function readBillingEnv(key: string): string {
  const clean = (raw: string) => raw.trim().replace(/^["']|["']$/g, '').trim();
  const fromProcess = clean(process.env[key] || '');
  if (fromProcess) return fromProcess;
  return clean(getDeployVaultEnvValue(key));
}

function readBillingEnvFirst(...keys: string[]): string {
  for (const key of keys) {
    const val = readBillingEnv(key);
    if (val) return val;
  }
  return '';
}

function getStripeSecretKey(): string {
  const raw = readBillingEnvFirst(
    'STRIPE_SECRET_KEY',
    'STRIPE_API_KEY',
    'STRIPE_LIVE_SECRET_KEY',
    'STRIPE_PRIVATE_KEY'
  );
  // Ignore accidentally pasted publishable keys (pk_...) so we fail honestly instead of 401 loops
  if (!raw || raw.startsWith('pk_')) return '';
  return raw;
}

function getStripeWebhookSecret(): string {
  return readBillingEnvFirst('STRIPE_WEBHOOK_SECRET', 'STRIPE_SIGNING_SECRET');
}

export function getPlanPriceId(planId: BillingPlanId): string {
  if (planId === 'candidate_starter') {
    return readBillingEnvFirst(
      'STRIPE_PRICE_CANDIDATE_STARTER',
      'STRIPE_PRICE_CANDIDATE_PROFESSIONAL',
      'STRIPE_PRICE_STARTER',
      'STRIPE_PRICE_PROFESSIONAL',
      'STRIPE_PRICE_PRO'
    );
  }
  if (planId === 'candidate_premium') {
    return readBillingEnvFirst(
      'STRIPE_PRICE_CANDIDATE_PREMIUM',
      'STRIPE_PRICE_PREMIUM',
      'STRIPE_PRICE_CANDIDATE_PRO'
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
  // With native Stripe inline price_data fallback, any valid Stripe secret key enables real checkout immediately
  return Boolean(getStripeSecretKey());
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

function mergeQuotaConfigWithOverrides(
  base: PlanQuotaConfigRecord,
  overrides?: CustomUserQuotas | null
): PlanQuotaConfigRecord {
  if (!overrides || typeof overrides !== 'object') return base;
  return {
    ...base,
    monthlySearches:
      typeof overrides.monthlySearches === 'number'
        ? overrides.monthlySearches
        : base.monthlySearches,
    monthlyManualApplications:
      typeof overrides.monthlyManualApplications === 'number'
        ? overrides.monthlyManualApplications
        : base.monthlyManualApplications,
    monthlyAutoApplications:
      typeof overrides.monthlyAutoApplications === 'number'
        ? overrides.monthlyAutoApplications
        : base.monthlyAutoApplications,
    maxActiveCampaigns:
      typeof overrides.maxActiveCampaigns === 'number'
        ? overrides.maxActiveCampaigns
        : base.maxActiveCampaigns,
    maxTargetCompanies:
      typeof overrides.maxTargetCompanies === 'number'
        ? overrides.maxTargetCompanies
        : base.maxTargetCompanies,
    monthlyCvGenerations:
      typeof overrides.monthlyCvGenerations === 'number'
        ? overrides.monthlyCvGenerations
        : base.monthlyCvGenerations,
    monthlyCoverLetters:
      typeof overrides.monthlyCoverLetters === 'number'
        ? overrides.monthlyCoverLetters
        : base.monthlyCoverLetters,
    monthlyAiActions:
      typeof overrides.monthlyAiActions === 'number'
        ? overrides.monthlyAiActions
        : base.monthlyAiActions,
    monthlyInterviewSimulations:
      typeof overrides.monthlyInterviewSimulations === 'number'
        ? overrides.monthlyInterviewSimulations
        : base.monthlyInterviewSimulations,
    allowProCvTemplates:
      typeof overrides.allowProCvTemplates === 'boolean'
        ? overrides.allowProCvTemplates
        : base.allowProCvTemplates,
    allowCvBoostAdvanced:
      typeof overrides.allowCvBoostAdvanced === 'boolean'
        ? overrides.allowCvBoostAdvanced
        : base.allowCvBoostAdvanced,
    allowCandiboostAdvanced:
      typeof overrides.allowCandiboostAdvanced === 'boolean'
        ? overrides.allowCandiboostAdvanced
        : base.allowCandiboostAdvanced,
    allowAutoApply:
      typeof overrides.allowAutoApply === 'boolean'
        ? overrides.allowAutoApply
        : base.allowAutoApply,
    allowAtsOptimization:
      typeof overrides.allowAtsOptimization === 'boolean'
        ? overrides.allowAtsOptimization
        : base.allowAtsOptimization,
    allowCvGenerator:
      typeof overrides.allowCvGenerator === 'boolean'
        ? overrides.allowCvGenerator
        : base.allowCvGenerator,
    allowInterviewCoach:
      typeof overrides.allowInterviewCoach === 'boolean'
        ? overrides.allowInterviewCoach
        : base.allowInterviewCoach,
    allowAiFeatures:
      typeof overrides.allowAiFeatures === 'boolean'
        ? overrides.allowAiFeatures
        : base.allowAiFeatures,
    allowSalaryAnalysis:
      typeof overrides.allowSalaryAnalysis === 'boolean'
        ? overrides.allowSalaryAnalysis
        : base.allowSalaryAnalysis,
    allowAdvancedSearch:
      typeof overrides.allowAdvancedSearch === 'boolean'
        ? overrides.allowAdvancedSearch
        : base.allowAdvancedSearch,
  };
}

export function buildUserQuotaSnapshot(
  uid: string | null | undefined,
  effectivePlanId: BillingPlanId,
  isAdmin: boolean,
  customQuotas?: CustomUserQuotas | null
): UserQuotaSnapshot {
  const baseConfig = getPlanQuotaConfig(effectivePlanId);
  const config = isAdmin ? baseConfig : mergeQuotaConfigWithOverrides(baseConfig, customQuotas);
  const usage = uid
    ? countUserApplicationsInCurrentMonth(uid)
    : { total: 0, manual: 0, auto: 0 };
  const interviewsUsed = uid ? countUserInterviewsInCurrentMonth(uid) : 0;
  const extraUsage = uid
    ? countUserMonthlyUsageMetrics(uid)
    : {
        searchesThisMonth: 0,
        aiActionsThisMonth: 0,
        activeCampaigns: 0,
        coverLettersThisMonth: 0,
        cvGenerationsThisMonth: 0,
      };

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
      usedCoverLettersThisMonth: extraUsage.coverLettersThisMonth,
      remainingCoverLetters: null,
      usedCvGenerationsThisMonth: extraUsage.cvGenerationsThisMonth,
      remainingCvGenerations: null,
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
  const remainingCoverLetters =
    config.monthlyCoverLetters < 0
      ? null
      : Math.max(0, config.monthlyCoverLetters - extraUsage.coverLettersThisMonth);
  const remainingCvGenerations =
    config.monthlyCvGenerations < 0
      ? null
      : Math.max(0, config.monthlyCvGenerations - extraUsage.cvGenerationsThisMonth);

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
    usedCoverLettersThisMonth: extraUsage.coverLettersThisMonth,
    remainingCoverLetters,
    usedCvGenerationsThisMonth: extraUsage.cvGenerationsThisMonth,
    remainingCvGenerations,
    config,
  };
}

/**
 * Server-side authoritative entitlement resolver.
 * Evaluates paid Stripe subscriptions, complimentary/admin-granted subscriptions, expiry/suspension,
 * centralized plan quotas, and per-user quota overrides.
 */
export function getUserEntitlements(authUser?: VerifiedAuthUser | null): UserEntitlements {
  const stripeProdActive = isStripeBillingConfigured();

  if (!authUser?.uid) {
    return {
      effectivePlanId: 'free',
      subscriptionStatus: 'free',
      billingSource: 'free',
      isComplimentary: false,
      subscriptionStartedAt: null,
      subscriptionExpiresAt: null,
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
      canUseAtsOptimization: false,
      canUseCvGenerator: false,
      canUseInterviewCoach: false,
      canUseAiFeatures: false,
      canUseSalaryAnalysis: false,
      canUseAdvancedSearch: false,
      quotas: buildUserQuotaSnapshot(null, 'free', false),
    };
  }

  if (isAdminAuthUser(authUser)) {
    return {
      effectivePlanId: 'candidate_premium',
      subscriptionStatus: 'active',
      billingSource: 'admin_granted',
      isComplimentary: true,
      subscriptionStartedAt: null,
      subscriptionExpiresAt: null,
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
      canUseAtsOptimization: true,
      canUseCvGenerator: true,
      canUseInterviewCoach: true,
      canUseAiFeatures: true,
      canUseSalaryAnalysis: true,
      canUseAdvancedSearch: true,
      quotas: buildUserQuotaSnapshot(authUser.uid, 'candidate_premium', true),
    };
  }

  const sub = getBillingSubscription(authUser.uid);
  const effectiveStatus = computeEffectiveSubscriptionStatus(sub);
  const billingSource: BillingSource = sub?.billingSource || 'free';
  const startNotYetReached = Boolean(
    sub?.startedAt &&
      Number.isFinite(Date.parse(sub.startedAt)) &&
      Date.parse(sub.startedAt) > Date.now()
  );

  const isActiveStatus =
    Boolean(sub) &&
    !startNotYetReached &&
    (effectiveStatus === 'active' || effectiveStatus === 'trialing') &&
    !(sub && isSubscriptionExpired(sub));

  const effectivePlanId: BillingPlanId = isActiveStatus && sub ? sub.planId : 'free';
  const isPremium = effectivePlanId === 'candidate_premium';
  const isStarterPaid = effectivePlanId === 'candidate_starter';
  const applyCustomQuotas =
    isActiveStatus || effectiveStatus === 'free' ? sub?.customQuotas : undefined;
  const quotaSnapshot = buildUserQuotaSnapshot(
    authUser.uid,
    effectivePlanId,
    false,
    applyCustomQuotas
  );
  const isBlockedSub = effectiveStatus === 'past_due' || effectiveStatus === 'suspended';
  const isStarterOrAbove =
    isPremium ||
    isStarterPaid ||
    (!stripeProdActive &&
      !isBlockedSub &&
      effectiveStatus !== 'canceled' &&
      effectiveStatus !== 'expired' &&
      effectivePlanId !== 'free');

  const canImportAndEditCv = !isBlockedSub && quotaSnapshot.config.allowCvGenerator;
  const canSearchAndApply =
    isStarterOrAbove || (!isBlockedSub && quotaSnapshot.config.monthlyManualApplications !== 0);

  const platformSettings = getPlatformSettings();
  const canUseAutoApply =
    (platformSettings.enableAutoApplyGlobally || false) &&
    quotaSnapshot.config.allowAutoApply &&
    quotaSnapshot.config.monthlyAutoApplications !== 0;
  const canUseAiFeatures =
    !isBlockedSub &&
    platformSettings.enableAiFeaturesGlobally &&
    quotaSnapshot.config.allowAiFeatures;

  return {
    effectivePlanId,
    subscriptionStatus: effectiveStatus,
    billingSource,
    isComplimentary: isComplimentarySource(billingSource),
    subscriptionStartedAt: sub?.startedAt || null,
    subscriptionExpiresAt: sub?.expiresAt || sub?.currentPeriodEnd || null,
    isAdmin: false,
    isStripeProductionActive: stripeProdActive,
    isStarterOrAbove,
    isPremium,
    canSearchAndApply,
    canImportAndEditCv,
    canUseProCvTemplates: isPremium && quotaSnapshot.config.allowProCvTemplates,
    canGenerateCoverLetters:
      (isPremium || quotaSnapshot.config.monthlyCoverLetters !== 0) &&
      quotaSnapshot.config.allowCvBoostAdvanced,
    canOptimizeCv:
      (isPremium || quotaSnapshot.config.allowAtsOptimization) &&
      quotaSnapshot.config.allowCvBoostAdvanced,
    canRunDeepProfileAnalysis: isPremium && canUseAiFeatures,
    canUseAdvancedMatching: isPremium && quotaSnapshot.config.allowCandiboostAdvanced,
    canUseAutoApply,
    canUseAdvancedTracking: isPremium,
    canUseAtsOptimization: !isBlockedSub && quotaSnapshot.config.allowAtsOptimization,
    canUseCvGenerator: !isBlockedSub && quotaSnapshot.config.allowCvGenerator,
    canUseInterviewCoach: !isBlockedSub && quotaSnapshot.config.allowInterviewCoach,
    canUseAiFeatures,
    canUseSalaryAnalysis: !isBlockedSub && quotaSnapshot.config.allowSalaryAnalysis,
    canUseAdvancedSearch: !isBlockedSub && quotaSnapshot.config.allowAdvancedSearch,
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

function formatQuotaCount(value: number, lang: 'fr' | 'en'): string {
  if (value < 0) return lang === 'fr' ? 'Illimité' : 'Unlimited';
  return String(value);
}

export function getBillingCatalog(): BillingPlanView[] {
  const hasSecret = Boolean(getStripeSecretKey());
  const starter = getPlanQuotaConfig('candidate_starter');
  const premium = getPlanQuotaConfig('candidate_premium');

  const starterFeaturesFr: string[] = [
    `${formatQuotaCount(starter.monthlyManualApplications, 'fr')} candidatures manuelles vérifiées / mois`,
    `Jusqu’à ${formatQuotaCount(starter.maxActiveCampaigns, 'fr')} campagnes actives dans Job-Boost (suivi Envoyés, Ouverts, badges et journal d’activité)`,
    starter.monthlyCvGenerations < 0
      ? 'Importation, édition et mise à jour illimitée de votre CV (PDF, DOCX, texte)'
      : `Importation, édition et création de CV : ${starter.monthlyCvGenerations} / mois`,
  ];
  const starterFeaturesEn: string[] = [
    `${formatQuotaCount(starter.monthlyManualApplications, 'en')} verified manual applications / month`,
    `Up to ${formatQuotaCount(starter.maxActiveCampaigns, 'en')} active Job-Boost campaigns (Sent, Opened, badges & activity log)`,
    starter.monthlyCvGenerations < 0
      ? 'Unlimited CV import, editing, and updates (PDF, DOCX, text)'
      : `CV import, editing, and generation: ${starter.monthlyCvGenerations} / month`,
  ];

  if (starter.allowInterviewCoach) {
    starterFeaturesFr.push(
      `Préparation et simulations d’entretien avec rapport : ${formatQuotaCount(starter.monthlyInterviewSimulations, 'fr')} / mois`
    );
    starterFeaturesEn.push(
      `Interview simulations with evaluation reports: ${formatQuotaCount(starter.monthlyInterviewSimulations, 'en')} / month`
    );
  }
  if (starter.allowAdvancedSearch) {
    starterFeaturesFr.push('Recherche internationale d’offres vérifiées et veille des entreprises');
    starterFeaturesEn.push('Verified international job search and active company monitoring');
  }
  if (starter.allowSalaryAnalysis) {
    starterFeaturesFr.push('Analyses salariales et repères visa / mobilité internationale');
    starterFeaturesEn.push('Salary benchmarks and international visa / mobility guidance');
  }
  if (starter.allowAtsOptimization) {
    starterFeaturesFr.push('Optimisation ATS incluse');
    starterFeaturesEn.push('ATS optimization included');
  }
  if (starter.allowAutoApply && starter.monthlyAutoApplications !== 0) {
    starterFeaturesFr.push(
      `Envoi encadré (canaux directs vérifiés) & préparation de formulaires : ${formatQuotaCount(starter.monthlyAutoApplications, 'fr')} / mois`
    );
    starterFeaturesEn.push(
      `Controlled dispatch (verified direct channels) & form prep: ${formatQuotaCount(starter.monthlyAutoApplications, 'en')} / month`
    );
  }
  starterFeaturesFr.push('Notifications en direct sur l’avancement de vos candidatures');
  starterFeaturesEn.push('Live notifications on your application progress');

  const starterLimitationsFr: string[] = [];
  const starterLimitationsEn: string[] = [];
  if (!starter.allowProCvTemplates) {
    starterLimitationsFr.push('Modèles de CV professionnels JOBFOUNDS réservés au Plan Premium');
    starterLimitationsEn.push('JOBFOUNDS Pro CV templates reserved for Premium');
  }
  if (!starter.allowAtsOptimization || !starter.allowCvBoostAdvanced) {
    starterLimitationsFr.push(
      'Optimisation ATS avancée et lettres de motivation générées réservées au Plan Premium'
    );
    starterLimitationsEn.push(
      'Advanced ATS optimization and automated cover letters reserved for Premium'
    );
  }
  if (!starter.allowAutoApply || starter.monthlyAutoApplications === 0) {
    starterLimitationsFr.push(
      'Envoi encadré & préparation automatique des formulaires réservés au Plan Premium'
    );
    starterLimitationsEn.push(
      'Controlled dispatch & automated form preparation reserved for Premium'
    );
  }

  const premiumFeaturesFr: string[] = [
    'Toutes les fonctionnalités du Plan Professionnel incluses',
    `${formatQuotaCount(premium.monthlyManualApplications, 'fr')} candidatures manuelles vérifiées / mois`,
  ];
  const premiumFeaturesEn: string[] = [
    'All Professional Plan features included',
    `${formatQuotaCount(premium.monthlyManualApplications, 'en')} verified manual applications / month`,
  ];

  if (premium.allowAutoApply && premium.monthlyAutoApplications !== 0) {
    premiumFeaturesFr.push(
      `Envoi encadré sur canaux directs vérifiés + préparation automatique des réponses aux formulaires employeurs : ${formatQuotaCount(premium.monthlyAutoApplications, 'fr')} / mois`
    );
    premiumFeaturesEn.push(
      `Controlled dispatch on verified direct channels + automated employer form preparation: ${formatQuotaCount(premium.monthlyAutoApplications, 'en')} / month`
    );
  }
  premiumFeaturesFr.push(
    `Jusqu’à ${formatQuotaCount(premium.maxActiveCampaigns, 'fr')} campagnes actives (formulaire multi-étapes, suivi chiffré Envoyés / Ouverts / badges)`
  );
  premiumFeaturesEn.push(
    `Up to ${formatQuotaCount(premium.maxActiveCampaigns, 'en')} active campaigns (multi-step form, Sent / Opened metrics & badges)`
  );

  if (premium.allowProCvTemplates || premium.allowAtsOptimization) {
    premiumFeaturesFr.push('Modèles de CV professionnels JOBFOUNDS et optimisation ATS complète');
    premiumFeaturesEn.push('JOBFOUNDS Pro CV templates and full ATS optimization');
  }
  if (premium.allowCvBoostAdvanced && premium.monthlyCoverLetters !== 0) {
    premiumFeaturesFr.push(
      `Adaptation ciblée du CV et lettres de motivation sur mesure (${formatQuotaCount(premium.monthlyCoverLetters, 'fr')} / mois)`
    );
    premiumFeaturesEn.push(
      `Role-tailored CVs and custom cover letters (${formatQuotaCount(premium.monthlyCoverLetters, 'en')} / month)`
    );
  }
  if (premium.allowInterviewCoach) {
    premiumFeaturesFr.push(
      `Simulations d’entretien étendues avec historique complet : ${formatQuotaCount(premium.monthlyInterviewSimulations, 'fr')} / mois`
    );
    premiumFeaturesEn.push(
      `Expanded interview simulations with full history: ${formatQuotaCount(premium.monthlyInterviewSimulations, 'en')} / month`
    );
  }
  premiumFeaturesFr.push(
    'Suivi avancé des candidatures et synchronisation des réponses recruteurs (avec Gmail connecté)'
  );
  premiumFeaturesEn.push(
    'Advanced application tracking and recruiter reply sync (when Gmail is connected)'
  );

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
        'Pour accélérer vos candidatures manuelles avec des quotas étendus, le suivi chiffré de vos envois, la création de CV et la préparation d’entretien.',
      descriptionEn:
        'Accelerate manual applications with expanded monthly quotas, structured tracking, CV creation, and interview preparation.',
      featuresFr: starterFeaturesFr,
      featuresEn: starterFeaturesEn,
      limitationsFr: starterLimitationsFr,
      limitationsEn: starterLimitationsEn,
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
        'Accès complet JOBFOUNDS : envoi encadré sur canaux directs vérifiés, préparation automatique des formulaires employeurs, CV Pro + ATS, lettres ciblées et simulations d’entretien.',
      descriptionEn:
        'Full JOBFOUNDS access: controlled dispatch on verified direct channels, automated employer form preparation, Pro CV + ATS optimization, tailored cover letters, and interview coaching.',
      featuresFr: premiumFeaturesFr,
      featuresEn: premiumFeaturesEn,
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
          const effectivePlan = resolvedPlan !== 'free' ? resolvedPlan : existing.planId;
          upsertBillingSubscription({
            uid: existing.uid,
            planId: effectivePlan,
            status: 'active',
            billingSource: 'paid_stripe',
            stripeCustomerId: customerId || existing.stripeCustomerId,
            stripeSubscriptionId: subscriptionId || existing.stripeSubscriptionId,
            expiresAt: currentPeriodEnd,
            currentPeriodEnd,
          });
          // Record real Stripe payment revenue (never written by complimentary admin grants)
          recordRealStripeTransaction({
            uid: existing.uid,
            email: String(obj.customer_email || existing.email || ''),
            stripeEventId: String(event?.id || `inv_ok_${obj.id || Date.now()}`),
            stripeInvoiceId: String(obj.id || ''),
            stripePaymentIntentId: String(obj.payment_intent || ''),
            stripeChargeId: String(obj.charge || ''),
            stripeCustomerId: customerId || existing.stripeCustomerId,
            stripeSubscriptionId: subscriptionId || existing.stripeSubscriptionId,
            planId: effectivePlan,
            eventType,
            status: 'succeeded',
            amountCents: Number(obj.amount_paid || obj.total || 0),
            currency: String(obj.currency || 'usd'),
            description: `Paiement facture Stripe (${getPlanDisplayName(effectivePlan)})`,
          });
          writeAuditLog({
            actorUid: existing.uid,
            actorRole: 'billing_webhook',
            action: 'billing.invoice_payment_succeeded',
            targetType: 'billing_subscription',
            targetId: subscriptionId || existing.uid,
            details: { planId: effectivePlan, currentPeriodEnd, amountPaid: Number(obj.amount_paid || 0) },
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
            billingSource: 'paid_stripe',
            stripeCustomerId: customerId || existing.stripeCustomerId,
            stripeSubscriptionId: subscriptionId || existing.stripeSubscriptionId,
            currentPeriodEnd: existing.currentPeriodEnd,
          });
          recordRealStripeTransaction({
            uid: existing.uid,
            email: String(obj.customer_email || existing.email || ''),
            stripeEventId: String(event?.id || `inv_fail_${obj.id || Date.now()}`),
            stripeInvoiceId: String(obj.id || ''),
            stripePaymentIntentId: String(obj.payment_intent || ''),
            stripeChargeId: String(obj.charge || ''),
            stripeCustomerId: customerId || existing.stripeCustomerId,
            stripeSubscriptionId: subscriptionId || existing.stripeSubscriptionId,
            planId: existing.planId,
            eventType,
            status: 'failed',
            amountCents: Number(obj.amount_due || obj.total || 0),
            currency: String(obj.currency || 'usd'),
            description: `Échec de paiement Stripe (${getPlanDisplayName(existing.planId)})`,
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
      } else if (eventType === 'charge.refunded' && obj) {
        const customerId = String(obj.customer || '').trim();
        const existing = customerId ? getBillingSubscriptionByCustomerId(customerId) : null;
        recordRealStripeTransaction({
          uid: existing?.uid || '',
          email: String(obj.billing_details?.email || obj.receipt_email || existing?.email || ''),
          stripeEventId: String(event?.id || `chg_ref_${obj.id || Date.now()}`),
          stripeInvoiceId: String(obj.invoice || ''),
          stripePaymentIntentId: String(obj.payment_intent || ''),
          stripeChargeId: String(obj.id || ''),
          stripeCustomerId: customerId,
          stripeSubscriptionId: existing?.stripeSubscriptionId || '',
          planId: existing?.planId || 'free',
          eventType,
          status: 'refunded',
          amountCents: Number(obj.amount || 0),
          refundedAmountCents: Number(obj.amount_refunded || obj.amount || 0),
          currency: String(obj.currency || 'usd'),
          description: 'Remboursement Stripe confirmé',
        });
        writeAuditLog({
          actorUid: existing?.uid || 'stripe_webhook',
          actorRole: 'billing_webhook',
          action: 'billing.charge_refunded',
          targetType: 'billing_transaction',
          targetId: String(obj.id || customerId || 'unknown'),
          details: { amountRefunded: Number(obj.amount_refunded || 0), currency: obj.currency || 'usd' },
        });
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
      if (!configuredPriceId) {
        needsCatalogLookup = true;
        continue;
      }
      // Auto-resolve accidentally configured Product IDs (prod_...) to their active monthly Price ID
      if (configuredPriceId.startsWith('prod_')) {
        try {
          const prodPrices = await callStripeApi(
            `/prices?product=${encodeURIComponent(configuredPriceId)}&active=true&limit=5`,
            'GET'
          );
          const list: any[] = Array.isArray(prodPrices.data?.data) ? prodPrices.data.data : [];
          const monthly = list.find((p) => p?.id && p?.recurring?.interval === 'month') || list[0];
          const unitAmount = Number(monthly?.unit_amount);
          if (monthly?.id && Number.isFinite(unitAmount) && unitAmount > 0) {
            amounts[planId] = Math.round(unitAmount) / 100;
            resolvedPriceIds[planId] = String(monthly.id);
            continue;
          }
        } catch {
          // Fall through to catalog lookup
        }
        needsCatalogLookup = true;
        continue;
      }
      if (!configuredPriceId.startsWith('price_')) {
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
        const monthlyPrices = items.filter(
          (p) => p?.id && p?.active !== false && p?.recurring?.interval === 'month' && Number(p.unit_amount) > 0
        );
        for (const price of monthlyPrices) {
          const unitAmount = Number(price.unit_amount);
          const productName = String(
            typeof price.product === 'object' ? price.product?.name || '' : ''
          ).toLowerCase();

          if (
            !resolvedPriceIds.candidate_premium &&
            (productName.includes('premium') || unitAmount === 2999 || unitAmount === 2500)
          ) {
            resolvedPriceIds.candidate_premium = String(price.id);
            amounts.candidate_premium = Math.round(unitAmount) / 100;
          } else if (
            !resolvedPriceIds.candidate_starter &&
            (productName.includes('professional') ||
              productName.includes('professionnel') ||
              productName.includes('starter') ||
              productName.includes('pro') ||
              unitAmount === 1500 ||
              unitAmount === 1000)
          ) {
            resolvedPriceIds.candidate_starter = String(price.id);
            amounts.candidate_starter = Math.round(unitAmount) / 100;
          }
        }
        // Final fallback: if 2+ active monthly prices exist under custom names, map lower -> starter, higher -> premium
        if ((!resolvedPriceIds.candidate_starter || !resolvedPriceIds.candidate_premium) && monthlyPrices.length >= 2) {
          const sorted = [...monthlyPrices].sort((a, b) => Number(a.unit_amount) - Number(b.unit_amount));
          if (!resolvedPriceIds.candidate_starter) {
            resolvedPriceIds.candidate_starter = String(sorted[0].id);
            amounts.candidate_starter = Math.round(Number(sorted[0].unit_amount)) / 100;
          }
          if (!resolvedPriceIds.candidate_premium) {
            const top = sorted[sorted.length - 1];
            if (String(top.id) !== resolvedPriceIds.candidate_starter) {
              resolvedPriceIds.candidate_premium = String(top.id);
              amounts.candidate_premium = Math.round(Number(top.unit_amount)) / 100;
            }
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
    const candidate = live.resolvedPriceIds[planId] || getPlanPriceId(planId);
    return candidate.startsWith('price_') ? candidate : '';
  }

  router.get('/status', billingLimiter, async (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const liveCatalog = await resolveLiveStripeCatalog();
    const hasSecret = Boolean(getStripeSecretKey());
    const plans = getBillingCatalog().map((plan) => {
      const liveUsd = liveCatalog.amounts[plan.id];
      // Whenever STRIPE_SECRET_KEY is configured, Checkout works via Price ID OR native inline price_data
      const effectiveConfigured = hasSecret;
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
    const stripeConfigured = hasSecret;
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
        billingSource: 'free',
        stripeCustomerId: '',
        stripeSubscriptionId: '',
        startedAt: null,
        expiresAt: null,
        currentPeriodEnd: null,
        grantReason: '',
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
  router.get('/admin/diagnostics', billingLimiter, requireAdminAuth, async (_req: AuthedRequest, res) => {
    const sk = getStripeSecretKey();
    const wh = getStripeWebhookSecret();
    const starter = getPlanPriceId('candidate_starter');
    const premium = getPlanPriceId('candidate_premium');

    const classifyKey = (val: string, kind: 'secret' | 'webhook' | 'price') => {
      if (!val) return 'missing';
      if (kind === 'secret') {
        if (val.startsWith('sk_live_')) return 'ok_live';
        if (val.startsWith('sk_test_')) return 'ok_test';
        if (val.startsWith('rk_live_') || val.startsWith('rk_test_')) return 'restricted_key';
        if (val.startsWith('pk_')) return 'invalid_publishable_key';
        return 'invalid_format';
      }
      if (kind === 'webhook') {
        return val.startsWith('whsec_') ? 'ok' : 'invalid_format';
      }
      if (val.startsWith('price_')) return 'ok';
      if (val.startsWith('prod_')) return 'invalid_product_id_need_price_id';
      return 'invalid_format';
    };

    let stripePingOk = false;
    let stripePingError = '';
    if (sk) {
      try {
        const ping = await callStripeApi('/prices?active=true&limit=3', 'GET');
        stripePingOk = ping.ok;
        if (!ping.ok) {
          stripePingError = String(ping.data?.error?.message || `HTTP ${ping.status}`);
        }
      } catch (err) {
        stripePingError = err instanceof Error ? err.message : 'Network error';
      }
    }

    res.json({
      stripeConfigured: isStripeBillingConfigured(),
      keys: {
        STRIPE_SECRET_KEY: classifyKey(sk, 'secret'),
        STRIPE_WEBHOOK_SECRET: classifyKey(wh, 'webhook'),
        STRIPE_PRICE_CANDIDATE_STARTER: classifyKey(starter, 'price'),
        STRIPE_PRICE_CANDIDATE_PREMIUM: classifyKey(premium, 'price'),
      },
      stripePingOk,
      stripePingError: stripePingError || null,
    });
  });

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
    if (!getStripeSecretKey()) {
      res.status(503).json({
        error:
          'Stripe n’est pas encore activé sur ce serveur. Ajoutez STRIPE_SECRET_KEY (sk_live_...) dans les variables d’environnement du serveur.',
      });
      return;
    }

    const existing = getBillingSubscription(uid);
    const baseUrl = buildSafeAppBaseUrl(req);
    const applyInlinePriceData = (target: Record<string, string>) => {
      delete target['line_items[0][price]'];
      const isPremium = planId === 'candidate_premium';
      target['line_items[0][price_data][currency]'] = 'usd';
      target['line_items[0][price_data][unit_amount]'] = isPremium ? '2999' : '1500';
      target['line_items[0][price_data][recurring][interval]'] = 'month';
      target['line_items[0][price_data][product_data][name]'] = isPremium
        ? 'JOBFOUNDS — Plan Premium'
        : 'JOBFOUNDS — Plan Professionnel';
    };

    const params: Record<string, string> = {
      mode: 'subscription',
      'line_items[0][quantity]': '1',
      success_url: `${baseUrl}/?billing=success&plan=${encodeURIComponent(planId)}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/?billing=cancel`,
      client_reference_id: uid,
      'metadata[uid]': uid,
      'metadata[planId]': planId,
      'subscription_data[metadata][uid]': uid,
      'subscription_data[metadata][planId]': planId,
    };

    if (priceId) {
      params['line_items[0][price]'] = priceId;
    } else {
      applyInlinePriceData(params);
    }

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

        if (/no such price|inactive price|price.*invalid/i.test(errMsg)) {
          const refreshedPriceId = await resolveEffectivePlanPriceId(planId, true);
          if (refreshedPriceId && refreshedPriceId !== params['line_items[0][price]']) {
            params['line_items[0][price]'] = refreshedPriceId;
            shouldRetry = true;
          } else {
            // Fall back to Stripe native inline price_data so Checkout ALWAYS succeeds even if Price IDs changed
            applyInlinePriceData(params);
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
      const unitAmount = Number(subObj?.items?.data?.[0]?.price?.unit_amount || 0);
      const mappedPlan = resolvePlanIdFromPriceId(priceId);
      const metaPlan = normalizeBillingPlanId(subObj?.metadata?.planId);
      const amountPlan: BillingPlanId =
        unitAmount >= 2000 ? 'candidate_premium' : unitAmount > 0 ? 'candidate_starter' : 'free';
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
                : amountPlan !== 'free'
                  ? amountPlan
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

  // Strict rate limiter for single-use promotional code redemption (blocks brute-force guessing)
  const promoRedeemLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    maxAuthenticated: 12,
    maxGuest: 6,
    bucketPrefix: 'promo-code-redeem',
  });

  // Exclusively server-side single-use promo code validation & plan activation (no Stripe charge / no card)
  router.post(
    '/promo/redeem',
    promoRedeemLimiter,
    requireFirebaseAuth,
    (req: AuthedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      try {
        const rawCode =
          req.body && typeof req.body === 'object' && typeof req.body.code === 'string'
            ? req.body.code
            : '';

        const result = redeemPromoCodeForUser({
          code: rawCode,
          uid: req.authUser!.uid,
          email: req.authUser!.email || '',
          ipAddress: extractClientIp(req),
        });

        if (!result.ok) {
          res.status(result.status).json({
            ok: false,
            code: result.errorCode,
            error: result.error,
          });
          return;
        }

        const planName =
          result.promoCode.planId === 'candidate_premium' ? 'Premium' : 'Professional';
        const notifyEmail = (req.authUser?.email || result.subscription.email || '').trim();
        if (notifyEmail) {
          void sendBillingLifecycleEmail({
            to: notifyEmail,
            subject: `[JOBFOUNDS] Abonnement ${planName} activé par code promotionnel`,
            headline: `Votre abonnement ${planName} (Promotionnel) est actif`,
            bodyText: `Votre code promotionnel (${result.promoCode.code}) a bien été validé.\n\nVotre plan ${planName} est activé gratuitement, sans carte bancaire et sans facturation Stripe. Toutes les fonctionnalités et quotas de votre formule sont disponibles immédiatement.`,
          }).catch(() => {});
        }

        res.json({
          ok: true,
          code: result.promoCode.code,
          planId: result.promoCode.planId,
          planName,
          billingSource: 'promotional',
          subscription: result.subscription,
          entitlements: getUserEntitlements(req.authUser),
        });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Erreur lors de la validation du code promotionnel.',
        });
      }
    }
  );

  return router;
}

/**
 * Synchronizes REAL historical Stripe invoices and refunded charges from the Stripe REST API
 * into billing_transactions (idempotent via deterministic stripe_event_id).
 * Never fabricates transactions when STRIPE_SECRET_KEY is not configured.
 */
export async function syncRealStripeTransactionsFromApi(limit = 50): Promise<{
  ok: boolean;
  configured: boolean;
  syncedCount: number;
  totalFetched: number;
  error?: string;
}> {
  if (!getStripeSecretKey()) {
    return {
      ok: false,
      configured: false,
      syncedCount: 0,
      totalFetched: 0,
      error:
        'Clé secrète Stripe (STRIPE_SECRET_KEY) non configurée sur le serveur. Impossible de synchroniser l’historique Stripe.',
    };
  }

  const safeLimit = Math.max(1, Math.min(100, Math.round(limit)));
  let syncedCount = 0;
  let totalFetched = 0;

  try {
    const invRes = await callStripeApi(`/invoices?limit=${safeLimit}`, 'GET');
    if (!invRes.ok) {
      return {
        ok: false,
        configured: true,
        syncedCount: 0,
        totalFetched: 0,
        error: invRes.data?.error?.message || 'Erreur API Stripe lors de la lecture des factures.',
      };
    }

    const invoices: any[] = Array.isArray(invRes.data?.data) ? invRes.data.data : [];
    totalFetched += invoices.length;

    for (const inv of invoices) {
      const invId = String(inv?.id || '');
      if (!invId) continue;
      const statusRaw = String(inv?.status || '').toLowerCase();
      if (statusRaw !== 'paid' && statusRaw !== 'open' && statusRaw !== 'uncollectible') {
        continue;
      }

      const customerId = typeof inv.customer === 'string' ? inv.customer : String(inv.customer?.id || '');
      const subId =
        typeof inv.subscription === 'string' ? inv.subscription : String(inv.subscription?.id || '');
      const mappedSub =
        (subId ? getBillingSubscriptionBySubscriptionId(subId) : null) ||
        (customerId ? getBillingSubscriptionByCustomerId(customerId) : null);

      const linePriceId = String(inv?.lines?.data?.[0]?.price?.id || '');
      const planId: BillingPlanId =
        mappedSub?.planId || resolvePlanIdFromPriceId(linePriceId) || 'free';
      const email = String(inv.customer_email || mappedSub?.email || '').toLowerCase();
      const amountCents =
        statusRaw === 'paid'
          ? Math.max(0, Number(inv.amount_paid || 0))
          : Math.max(0, Number(inv.amount_due || 0));

      // Skip zero-amount invoices (e.g., $0 trials)
      if (amountCents === 0) continue;

      const createdIso =
        typeof inv.created === 'number' && Number.isFinite(inv.created)
          ? new Date(inv.created * 1000).toISOString()
          : new Date().toISOString();

      recordRealStripeTransaction({
        uid: mappedSub?.uid || '',
        email,
        stripeEventId: `sync_inv_${invId}`,
        stripeInvoiceId: invId,
        stripePaymentIntentId: typeof inv.payment_intent === 'string' ? inv.payment_intent : '',
        stripeChargeId: typeof inv.charge === 'string' ? inv.charge : '',
        stripeCustomerId: customerId,
        stripeSubscriptionId: subId,
        planId,
        eventType: statusRaw === 'paid' ? 'invoice.payment_succeeded' : 'invoice.payment_failed',
        status: statusRaw === 'paid' ? 'succeeded' : 'failed',
        amountCents,
        refundedAmountCents: 0,
        currency: String(inv.currency || 'usd'),
        description: `Facture Stripe ${inv.number || invId} (${getPlanDisplayName(planId)})`,
        createdAt: createdIso,
      });
      syncedCount += 1;
    }

    // Also pull refunded charges so real refunds are always reflected
    const chRes = await callStripeApi(`/charges?limit=${safeLimit}`, 'GET');
    if (chRes.ok && Array.isArray(chRes.data?.data)) {
      const charges: any[] = chRes.data.data;
      totalFetched += charges.length;
      for (const ch of charges) {
        const refundedCents = Math.max(0, Number(ch?.amount_refunded || 0));
        if (!ch?.id || refundedCents <= 0) continue;
        const customerId = typeof ch.customer === 'string' ? ch.customer : '';
        const mappedSub = customerId ? getBillingSubscriptionByCustomerId(customerId) : null;
        const createdIso =
          typeof ch.created === 'number' && Number.isFinite(ch.created)
            ? new Date(ch.created * 1000).toISOString()
            : new Date().toISOString();

        recordRealStripeTransaction({
          uid: mappedSub?.uid || '',
          email: String(ch.billing_details?.email || ch.receipt_email || mappedSub?.email || '').toLowerCase(),
          stripeEventId: `sync_refund_${ch.id}`,
          stripeInvoiceId: typeof ch.invoice === 'string' ? ch.invoice : '',
          stripePaymentIntentId: typeof ch.payment_intent === 'string' ? ch.payment_intent : '',
          stripeChargeId: String(ch.id),
          stripeCustomerId: customerId,
          stripeSubscriptionId: mappedSub?.stripeSubscriptionId || '',
          planId: mappedSub?.planId || 'free',
          eventType: 'charge.refunded',
          status: 'refunded',
          amountCents: Math.max(0, Number(ch.amount || 0)),
          refundedAmountCents: refundedCents,
          currency: String(ch.currency || 'usd'),
          description: `Remboursement Stripe (${ch.id})`,
          createdAt: createdIso,
        });
        syncedCount += 1;
      }
    }

    return {
      ok: true,
      configured: true,
      syncedCount,
      totalFetched,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      syncedCount,
      totalFetched,
      error:
        err instanceof Error
          ? err.message
          : 'Erreur réseau lors de la synchronisation avec l’API Stripe.',
    };
  }
}
