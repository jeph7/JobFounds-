import crypto from 'node:crypto';
import express from 'express';
import {
  type BillingPlanId,
  type BillingSubscriptionRecord,
  type BillingSubscriptionStatus,
  getBillingSubscription,
  getBillingSubscriptionByCustomerId,
  getBillingSubscriptionBySubscriptionId,
  normalizeBillingPlanId,
  upsertBillingSubscription,
  writeAuditLog,
} from './serverEngineDb.ts';
import {
  type AuthedRequest,
  type VerifiedAuthUser,
  createRateLimiter,
  isAdminAuthUser,
  requireFirebaseAuth,
} from './serverSecurity.ts';

const STRIPE_API_BASE = 'https://api.stripe.com/v1';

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
}

function getStripeSecretKey(): string {
  return (process.env.STRIPE_SECRET_KEY || '').trim();
}

function getStripeWebhookSecret(): string {
  return (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
}

export function getPlanPriceId(planId: BillingPlanId): string {
  if (planId === 'candidate_starter') {
    return (process.env.STRIPE_PRICE_CANDIDATE_STARTER || '').trim();
  }
  if (planId === 'candidate_premium') {
    return (
      process.env.STRIPE_PRICE_CANDIDATE_PREMIUM ||
      process.env.STRIPE_PRICE_CANDIDATE_PRO ||
      ''
    ).trim();
  }
  return '';
}

export function isStripeBillingConfigured(): boolean {
  return Boolean(
    getStripeSecretKey() &&
      (getPlanPriceId('candidate_starter') || getPlanPriceId('candidate_premium'))
  );
}

function resolvePlanIdFromPriceId(priceId: string): BillingPlanId {
  const clean = (priceId || '').trim();
  if (!clean) return 'free';
  const starterPrice = getPlanPriceId('candidate_starter');
  const premiumPrice = getPlanPriceId('candidate_premium');
  if (starterPrice && clean === starterPrice) return 'candidate_starter';
  if (premiumPrice && clean === premiumPrice) return 'candidate_premium';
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

/**
 * Server-side authoritative entitlement resolver.
 * Never trusts client-supplied plan flags — evaluates SQLite Stripe subscription state + admin RBAC.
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
    };
  }

  const sub = getBillingSubscription(authUser.uid);
  const subStatus: BillingSubscriptionStatus = sub?.status || 'free';
  const isActiveStatus =
    (subStatus === 'active' || subStatus === 'trialing') && !(sub && isSubscriptionExpired(sub));

  const effectivePlanId: BillingPlanId = isActiveStatus && sub ? sub.planId : 'free';
  const isPremium = effectivePlanId === 'candidate_premium';
  const isStarterPaid = effectivePlanId === 'candidate_starter';
  // Starter capabilities are available to active Starter/Premium subscribers, and during pre-Stripe rollout
  // to authenticated users who don't have a past_due/canceled status, while Premium features ALWAYS require
  // an active candidate_premium subscription (or admin).
  const isStarterOrAbove =
    isPremium ||
    isStarterPaid ||
    (!stripeProdActive && subStatus !== 'past_due' && subStatus !== 'canceled');

  return {
    effectivePlanId,
    subscriptionStatus: subStatus,
    isAdmin: false,
    isStripeProductionActive: stripeProdActive,
    isStarterOrAbove,
    isPremium,
    canSearchAndApply: isStarterOrAbove,
    canImportAndEditCv: isStarterOrAbove,
    canUseProCvTemplates: isPremium,
    canGenerateCoverLetters: isPremium,
    canOptimizeCv: isPremium,
    canRunDeepProfileAnalysis: isPremium,
    canUseAdvancedMatching: isPremium,
    canUseAutoApply: isPremium,
    canUseAdvancedTracking: isPremium,
  };
}

/**
 * Express middleware enforcing server-side Plan Premium (25 $ / mois) entitlement.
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
        error: `Accès réservé au Plan Premium (25 $ / mois) : ${featureLabel}. Passez au Plan Premium dans Mon compte pour débloquer cette fonctionnalité.`,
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

export function requireStarterPlan(featureLabel = 'fonctionnalité Starter'): express.RequestHandler {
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
        error: `Abonnement Starter (10 $ / mois) ou Premium (25 $ / mois) requis pour : ${featureLabel}.`,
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
      priceMonthlyUsd: 10,
      priceLabelFr: '10 $ / mois',
      priceLabelEn: '$10 / month',
      nameFr: 'Plan Starter',
      nameEn: 'Starter Plan',
      descriptionFr:
        'L’essentiel pour rechercher des offres réelles, importer et mettre à jour votre CV et envoyer vos candidatures.',
      descriptionEn:
        'Essential tools to search real job openings, import and update your CV, and submit applications.',
      featuresFr: [
        'Rechercher et consulter les offres d’emploi',
        'Envoyer des candidatures aux offres disponibles',
        'Importer son CV (PDF, Word .docx ou texte)',
        'Modifier et actualiser son CV',
        'Compléter son profil professionnel',
        'Recevoir des notifications sur ses candidatures',
      ],
      featuresEn: [
        'Search and browse live job offers',
        'Submit applications to available openings',
        'Import your CV (PDF, Word .docx, or text)',
        'Edit and update your CV anytime',
        'Complete your professional profile',
        'Receive notifications about your applications',
      ],
      limitationsFr: [
        'Aucun accès aux modèles de CV professionnels JOBFOUNDS',
        'Aucun accès à la création de lettres de motivation',
        'Aucun accès aux fonctionnalités Premium (matching avancé, analyse approfondie, candidatures automatiques)',
      ],
      limitationsEn: [
        'No access to JOBFOUNDS professional CV templates',
        'No access to automatic cover letter creation',
        'No access to Premium features (advanced matching, deep analysis, automatic applications)',
      ],
    },
    {
      id: 'candidate_premium',
      audience: 'candidate',
      configured: hasSecret && Boolean(getPlanPriceId('candidate_premium')),
      priceMonthlyUsd: 25,
      priceLabelFr: '25 $ / mois',
      priceLabelEn: '$25 / month',
      nameFr: 'Plan Premium',
      nameEn: 'Premium Plan',
      recommended: true,
      descriptionFr:
        'Accès complet à toutes les fonctionnalités candidates JOBFOUNDS : modèles pro, lettres automatiques, analyse approfondie et candidatures automatiques.',
      descriptionEn:
        'Full access to all JOBFOUNDS candidate features: pro templates, tailored cover letters, deep analysis, and automatic applications.',
      featuresFr: [
        'Toutes les fonctionnalités du Plan Starter incluses',
        'Accès à tous les modèles professionnels de CV JOBFOUNDS',
        'Création et personnalisation avancée de CV',
        'Création automatique de lettres de motivation adaptées aux offres',
        'Optimisation du CV selon les exigences des recruteurs',
        'Analyse approfondie du profil professionnel et audit ATS',
        'Matching avancé sur 9 critères avec les offres d’emploi',
        'Candidatures automatiques selon vos préférences et critères',
        'Suivi avancé des candidatures et synchronisation des réponses recruteurs',
        'Accès à toutes les fonctionnalités Premium disponibles',
      ],
      featuresEn: [
        'All Starter Plan features included',
        'Access to all JOBFOUNDS professional CV templates',
        'Advanced CV creation and customization',
        'Automatic tailored cover letters for each job',
        'CV optimization aligned with recruiter requirements',
        'Deep professional profile analysis & ATS audit',
        'Advanced 9-criteria job matching',
        'Automatic applications based on your preferences and criteria',
        'Advanced application tracking and recruiter reply sync',
        'Access to all available Premium features',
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
  const init: RequestInit = { method, headers };
  if (method === 'POST' && params) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    init.body = new URLSearchParams(params).toString();
  }
  const response = await fetch(`${STRIPE_API_BASE}${endpoint}`, init);
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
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

  router.get('/status', billingLimiter, (req: AuthedRequest, res) => {
    const plans = getBillingCatalog();
    const stripeConfigured = isStripeBillingConfigured();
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

  router.post('/checkout', billingLimiter, requireFirebaseAuth, async (req: AuthedRequest, res) => {
    const uid = req.authUser!.uid;
    const email = req.authUser!.email || '';
    const planId = normalizeBillingPlanId(req.body?.planId);
    if (planId !== 'candidate_starter' && planId !== 'candidate_premium') {
      res.status(400).json({ error: 'Plan d’abonnement invalide.' });
      return;
    }

    const priceId = getPlanPriceId(planId);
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
      success_url: `${baseUrl}/?billing=success&plan=${encodeURIComponent(planId)}`,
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
      const stripeRes = await callStripeApi('/checkout/sessions', 'POST', params);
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
      const targetPriceId = getPlanPriceId(targetPlan);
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

  // Live Stripe subscription sync for immediate post-checkout confirmation
  router.post('/sync', billingLimiter, requireFirebaseAuth, async (req: AuthedRequest, res) => {
    const uid = req.authUser!.uid;
    const existing = getBillingSubscription(uid);
    if (!getStripeSecretKey() || !existing?.stripeSubscriptionId) {
      res.json({
        synced: false,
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
      if (!subFetch.ok || !subFetch.data?.id) {
        res.status(502).json({ error: 'Synchronisation Stripe indisponible pour le moment.' });
        return;
      }
      const priceId = String(subFetch.data?.items?.data?.[0]?.price?.id || '');
      const mappedPlan = resolvePlanIdFromPriceId(priceId);
      const status = normalizeStripeStatus(subFetch.data?.status);
      const periodEndUnix = Number(subFetch.data?.current_period_end || 0);
      const currentPeriodEnd =
        Number.isFinite(periodEndUnix) && periodEndUnix > 0
          ? new Date(periodEndUnix * 1000).toISOString()
          : existing.currentPeriodEnd;
      const planId: BillingPlanId =
        status === 'canceled'
          ? 'free'
          : mappedPlan !== 'free'
            ? mappedPlan
            : existing.planId;

      const updated = upsertBillingSubscription({
        uid,
        planId,
        status,
        stripeCustomerId: String(subFetch.data?.customer || existing.stripeCustomerId),
        stripeSubscriptionId: String(subFetch.data.id),
        currentPeriodEnd,
      });

      res.json({
        synced: true,
        subscription: updated,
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
