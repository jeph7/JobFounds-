import crypto from 'crypto';
import {
  type AuditLogRecord,
  type BillingPlanId,
  type BillingSource,
  type BillingSubscriptionRecord,
  type BillingSubscriptionStatus,
  type CustomUserQuotas,
  type UserModerationStatus,
  getAdminRoleByEmail,
  getBillingSubscription,
  getEngineDb,
  getPlatformUserDossierForAdmin,
  listAllPlatformUsersForAdmin,
  normalizeBillingPlanId,
  normalizeBillingSource,
  upsertBillingSubscription,
  writeAuditLog,
} from './serverEngineDb.ts';
import {
  PRIMARY_SUPER_ADMIN_EMAIL,
  type PlatformAdminRole,
  clampStr,
} from './serverSecurity.ts';

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

// =============================================================================
// REAL STRIPE TRANSACTIONS (NEVER WRITTEN TO BY COMPLIMENTARY ADMIN GRANTS)
// =============================================================================

export type StripeTransactionStatus = 'succeeded' | 'failed' | 'refunded' | 'disputed';

export interface BillingTransactionRecord {
  id: string;
  uid: string;
  email: string;
  stripeEventId: string;
  stripeInvoiceId: string;
  stripePaymentIntentId: string;
  stripeChargeId: string;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  planId: BillingPlanId;
  eventType: string;
  status: StripeTransactionStatus;
  amountCents: number;
  refundedAmountCents: number;
  currency: string;
  description: string;
  createdAt: string;
}

export function recordRealStripeTransaction(input: {
  uid?: string;
  email?: string;
  stripeEventId: string;
  stripeInvoiceId?: string;
  stripePaymentIntentId?: string;
  stripeChargeId?: string;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  planId?: BillingPlanId | string;
  eventType: string;
  status: StripeTransactionStatus;
  amountCents: number;
  refundedAmountCents?: number;
  currency?: string;
  description?: string;
  createdAt?: string;
}): BillingTransactionRecord | null {
  const db = getEngineDb();
  const cleanEventId = clampStr(input.stripeEventId, 160);
  if (!cleanEventId) return null;

  const id = `tx_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = input.createdAt || new Date().toISOString();
  const planId = normalizeBillingPlanId(input.planId || 'free');
  const amountCents = Math.max(0, Math.round(Number(input.amountCents || 0)));
  const refundedCents = Math.max(0, Math.round(Number(input.refundedAmountCents || 0)));

  db.prepare(
    `INSERT INTO billing_transactions (
      id, uid, email, stripe_event_id, stripe_invoice_id, stripe_payment_intent_id,
      stripe_charge_id, stripe_customer_id, stripe_subscription_id, plan_id,
      event_type, status, amount_cents, refunded_amount_cents, currency, description, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(stripe_event_id) DO UPDATE SET
      status = excluded.status,
      refunded_amount_cents = MAX(billing_transactions.refunded_amount_cents, excluded.refunded_amount_cents)`
  ).run(
    id,
    clampStr(input.uid || '', 128),
    clampStr(input.email || '', 180).toLowerCase(),
    cleanEventId,
    clampStr(input.stripeInvoiceId || '', 128),
    clampStr(input.stripePaymentIntentId || '', 128),
    clampStr(input.stripeChargeId || '', 128),
    clampStr(input.stripeCustomerId || '', 128),
    clampStr(input.stripeSubscriptionId || '', 128),
    planId,
    clampStr(input.eventType, 80),
    input.status,
    amountCents,
    refundedCents,
    clampStr((input.currency || 'usd').toLowerCase(), 10),
    clampStr(input.description || '', 300),
    now
  );

  const row = db
    .prepare('SELECT * FROM billing_transactions WHERE stripe_event_id = ? LIMIT 1')
    .get(cleanEventId) as Record<string, any> | undefined;
  return row ? mapTransactionRow(row) : null;
}

function mapTransactionRow(row: Record<string, any>): BillingTransactionRecord {
  const statusRaw = String(row.status || 'succeeded');
  const status: StripeTransactionStatus =
    statusRaw === 'failed' || statusRaw === 'refunded' || statusRaw === 'disputed'
      ? statusRaw
      : 'succeeded';
  return {
    id: String(row.id || ''),
    uid: String(row.uid || ''),
    email: String(row.email || ''),
    stripeEventId: String(row.stripe_event_id || ''),
    stripeInvoiceId: String(row.stripe_invoice_id || ''),
    stripePaymentIntentId: String(row.stripe_payment_intent_id || ''),
    stripeChargeId: String(row.stripe_charge_id || ''),
    stripeCustomerId: String(row.stripe_customer_id || ''),
    stripeSubscriptionId: String(row.stripe_subscription_id || ''),
    planId: normalizeBillingPlanId(row.plan_id),
    eventType: String(row.event_type || ''),
    status,
    amountCents: Number(row.amount_cents || 0),
    refundedAmountCents: Number(row.refunded_amount_cents || 0),
    currency: String(row.currency || 'usd'),
    description: String(row.description || ''),
    createdAt: String(row.created_at || ''),
  };
}

export function listRealStripeTransactions(filters?: {
  status?: string;
  query?: string;
  limit?: number;
}): BillingTransactionRecord[] {
  const db = getEngineDb();
  const clauses: string[] = [];
  const params: any[] = [];
  if (filters?.status && filters.status !== 'all') {
    clauses.push('status = ?');
    params.push(clampStr(filters.status, 30));
  }
  if (filters?.query && filters.query.trim()) {
    const q = `%${filters.query.trim().toLowerCase()}%`;
    clauses.push(
      '(LOWER(email) LIKE ? OR LOWER(stripe_invoice_id) LIKE ? OR LOWER(stripe_customer_id) LIKE ? OR LOWER(description) LIKE ?)'
    );
    params.push(q, q, q, q);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(200, Math.max(1, Number(filters?.limit || 100)));
  const rows = db
    .prepare(`SELECT * FROM billing_transactions ${where} ORDER BY created_at DESC LIMIT ?`)
    .all(...params, limit) as Array<Record<string, any>>;
  return rows.map(mapTransactionRow);
}

export function getRealStripePaymentStats(): {
  realGrossRevenueCents: number;
  realRefundedCents: number;
  realNetRevenueCents: number;
  succeededCount: number;
  failedCount: number;
  refundedCount: number;
  totalTransactionsCount: number;
  currency: string;
} {
  const db = getEngineDb();
  const row = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN status = 'succeeded' THEN amount_cents ELSE 0 END), 0) AS gross_cents,
        COALESCE(SUM(CASE WHEN status = 'refunded' THEN CASE WHEN refunded_amount_cents > 0 THEN refunded_amount_cents ELSE amount_cents END ELSE refunded_amount_cents END), 0) AS refunded_cents,
        COALESCE(SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END), 0) AS succeeded_count,
        COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed_count,
        COALESCE(SUM(CASE WHEN status = 'refunded' THEN 1 ELSE 0 END), 0) AS refunded_count,
        COUNT(*) AS total_count
      FROM billing_transactions`
    )
    .get() as Record<string, any>;

  const gross = Number(row?.gross_cents || 0);
  const refunded = Number(row?.refunded_cents || 0);
  return {
    realGrossRevenueCents: gross,
    realRefundedCents: refunded,
    realNetRevenueCents: Math.max(0, gross - refunded),
    succeededCount: Number(row?.succeeded_count || 0),
    failedCount: Number(row?.failed_count || 0),
    refundedCount: Number(row?.refunded_count || 0),
    totalTransactionsCount: Number(row?.total_count || 0),
    currency: 'usd',
  };
}

// =============================================================================
// SUBSCRIPTION MANAGEMENT & COMPLIMENTARY ADMIN GRANTS (NO FAKE STRIPE)
// =============================================================================

export interface EnrichedSubscriptionRecord extends BillingSubscriptionRecord {
  fullName: string;
  accountRole: string;
  effectiveStatus: BillingSubscriptionStatus;
  isComplimentary: boolean;
  isActiveNow: boolean;
}

export function computeEffectiveSubscriptionStatus(
  sub: BillingSubscriptionRecord | null
): BillingSubscriptionStatus {
  if (!sub || sub.planId === 'free') return 'free';
  if (sub.status === 'suspended') return 'suspended';
  if (sub.status === 'canceled') return 'canceled';
  if (sub.status === 'expired') return 'expired';
  if (sub.status === 'past_due' || sub.status === 'incomplete') return sub.status;
  const now = Date.now();
  const expIso = sub.expiresAt || sub.currentPeriodEnd;
  if (expIso) {
    const expMs = Date.parse(expIso);
    if (Number.isFinite(expMs)) {
      const graceMs = sub.billingSource === 'paid_stripe' ? 24 * 60 * 60 * 1000 : 0;
      if (expMs + graceMs < now) {
        return 'expired';
      }
    }
  }
  return sub.status;
}

export function isComplimentarySource(source: BillingSource): boolean {
  return (
    source === 'admin_granted' ||
    source === 'complimentary' ||
    source === 'manual_override' ||
    source === 'promotional'
  );
}

export function resolveUserIdentityForAdmin(uidOrEmail: string): {
  uid: string;
  email: string;
  fullName: string;
  accountRole: 'candidate' | 'recruiter';
} | null {
  const clean = clampStr(uidOrEmail, 200).trim();
  if (!clean) return null;
  const users = listAllPlatformUsersForAdmin();
  const lower = clean.toLowerCase();
  const matched = users.find(
    (u) => u.uid === clean || u.email.toLowerCase() === lower
  );
  if (matched) {
    return {
      uid: matched.uid,
      email: matched.email.toLowerCase(),
      fullName: matched.fullName,
      accountRole: matched.accountRole,
    };
  }
  return null;
}

export function listAllSubscriptionsForAdmin(filters?: {
  planId?: string;
  status?: string;
  source?: string;
  query?: string;
}): EnrichedSubscriptionRecord[] {
  const users = listAllPlatformUsersForAdmin();
  const db = getEngineDb();
  const subRows = db
    .prepare('SELECT * FROM billing_subscriptions ORDER BY updated_at DESC')
    .all() as Array<Record<string, any>>;

  const subByUid = new Map<string, BillingSubscriptionRecord>();
  const subByEmail = new Map<string, BillingSubscriptionRecord>();
  for (const row of subRows) {
    const sub = getBillingSubscription(String(row.uid || ''));
    if (sub) {
      subByUid.set(sub.uid, sub);
      if (sub.email) subByEmail.set(sub.email.toLowerCase(), sub);
    }
  }

  const seenUids = new Set<string>();
  const items: EnrichedSubscriptionRecord[] = [];

  for (const u of users) {
    seenUids.add(u.uid);
    const existing = subByUid.get(u.uid) || subByEmail.get(u.email.toLowerCase()) || null;
    const base: BillingSubscriptionRecord = existing || {
      uid: u.uid,
      email: u.email,
      planId: 'free',
      status: 'free',
      billingSource: 'free',
      stripeCustomerId: '',
      stripeSubscriptionId: '',
      startedAt: u.createdAt || null,
      expiresAt: null,
      currentPeriodEnd: null,
      suspendedAt: null,
      grantedBy: '',
      grantReason: '',
      customQuotas: {},
      updatedAt: u.updatedAt || u.createdAt || '',
    };
    const effectiveStatus = computeEffectiveSubscriptionStatus(base);
    const isActiveNow =
      base.planId !== 'free' &&
      (effectiveStatus === 'active' || effectiveStatus === 'trialing');
    items.push({
      ...base,
      email: u.email || base.email,
      fullName: u.fullName || u.email.split('@')[0],
      accountRole: u.accountRole,
      effectiveStatus,
      isComplimentary: isComplimentarySource(base.billingSource),
      isActiveNow,
    });
  }

  // Also include any orphaned billing rows not in user directory
  for (const [uid, sub] of subByUid.entries()) {
    if (seenUids.has(uid)) continue;
    const effectiveStatus = computeEffectiveSubscriptionStatus(sub);
    items.push({
      ...sub,
      fullName: sub.email ? sub.email.split('@')[0] : uid,
      accountRole: 'candidate',
      effectiveStatus,
      isComplimentary: isComplimentarySource(sub.billingSource),
      isActiveNow:
        sub.planId !== 'free' &&
        (effectiveStatus === 'active' || effectiveStatus === 'trialing'),
    });
  }

  let filtered = items;
  if (filters?.planId && filters.planId !== 'all') {
    const targetPlan = normalizeBillingPlanId(filters.planId);
    filtered = filtered.filter((i) => i.planId === targetPlan);
  }
  if (filters?.status && filters.status !== 'all') {
    filtered = filtered.filter((i) => i.effectiveStatus === filters.status);
  }
  if (filters?.source && filters.source !== 'all') {
    if (filters.source === 'complimentary_all') {
      filtered = filtered.filter((i) => i.isComplimentary);
    } else {
      filtered = filtered.filter((i) => i.billingSource === filters.source);
    }
  }
  if (filters?.query && filters.query.trim()) {
    const q = filters.query.trim().toLowerCase();
    filtered = filtered.filter(
      (i) =>
        i.email.toLowerCase().includes(q) ||
        i.fullName.toLowerCase().includes(q) ||
        i.uid.toLowerCase().includes(q) ||
        i.grantReason.toLowerCase().includes(q)
    );
  }

  filtered.sort((a, b) => {
    const aPaid = a.planId !== 'free' ? 1 : 0;
    const bPaid = b.planId !== 'free' ? 1 : 0;
    if (aPaid !== bPaid) return bPaid - aPaid;
    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });

  return filtered;
}

export function sanitizeCustomQuotas(raw: unknown): CustomUserQuotas {
  if (!raw || typeof raw !== 'object') return {};
  const input = raw as Record<string, unknown>;
  const out: CustomUserQuotas = {};
  const numKeys: Array<keyof CustomUserQuotas> = [
    'monthlySearches',
    'monthlyManualApplications',
    'monthlyAutoApplications',
    'maxActiveCampaigns',
    'maxTargetCompanies',
    'monthlyCvGenerations',
    'monthlyCoverLetters',
    'monthlyAiActions',
    'monthlyInterviewSimulations',
  ];
  for (const key of numKeys) {
    if (input[key] !== undefined && input[key] !== null && input[key] !== '') {
      const n = Number(input[key]);
      if (Number.isFinite(n)) {
        (out as any)[key] = Math.min(100_000, Math.max(-1, Math.trunc(n)));
      }
    }
  }
  const boolKeys: Array<keyof CustomUserQuotas> = [
    'allowProCvTemplates',
    'allowCvBoostAdvanced',
    'allowCandiboostAdvanced',
    'allowAutoApply',
    'allowAtsOptimization',
    'allowCvGenerator',
    'allowInterviewCoach',
    'allowAiFeatures',
    'allowSalaryAnalysis',
    'allowAdvancedSearch',
  ];
  for (const key of boolKeys) {
    if (typeof input[key] === 'boolean') {
      (out as any)[key] = input[key];
    }
  }
  return out;
}

/**
 * Grants a complimentary / promotional / manual-override subscription WITHOUT creating any fake Stripe transaction.
 */
export function grantComplimentarySubscriptionAdmin(params: {
  uid: string;
  email: string;
  planId: BillingPlanId;
  billingSource?: 'admin_granted' | 'complimentary' | 'manual_override' | 'promotional';
  startedAt?: string | null;
  expiresAt?: string | null;
  durationDays?: number | null;
  reason: string;
  customQuotas?: CustomUserQuotas;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  ipAddress?: string;
}): BillingSubscriptionRecord {
  const existing = getBillingSubscription(params.uid);
  const now = new Date();
  const startDate =
    params.startedAt && Number.isFinite(Date.parse(params.startedAt))
      ? new Date(params.startedAt)
      : now;

  let endIso: string | null = null;
  if (params.expiresAt && Number.isFinite(Date.parse(params.expiresAt))) {
    endIso = new Date(params.expiresAt).toISOString();
  } else if (typeof params.durationDays === 'number' && params.durationDays > 0) {
    const exp = new Date(startDate.getTime() + params.durationDays * 24 * 60 * 60 * 1000);
    endIso = exp.toISOString();
  } else if (params.planId !== 'free') {
    // Default 30 days if neither expiresAt nor durationDays specified
    const exp = new Date(startDate.getTime() + 30 * 24 * 60 * 60 * 1000);
    endIso = exp.toISOString();
  }

  const normalizedPlan = normalizeBillingPlanId(params.planId);
  const source: BillingSource =
    normalizedPlan === 'free'
      ? 'free'
      : normalizeBillingSource(params.billingSource || 'admin_granted', 'admin_granted');

  // IMPORTANT: Never create fake Stripe IDs or fake Stripe transactions!
  // Preserve any historical stripeCustomerId for billing portal continuity, but clear stripeSubscriptionId only if switching to free or keep real Stripe link untouched.
  const next = upsertBillingSubscription({
    uid: params.uid,
    email: params.email,
    planId: normalizedPlan,
    status: normalizedPlan === 'free' ? 'free' : 'active',
    billingSource: source,
    stripeCustomerId: existing?.stripeCustomerId || '',
    stripeSubscriptionId: existing?.stripeSubscriptionId || '',
    startedAt: startDate.toISOString(),
    expiresAt: endIso,
    currentPeriodEnd: endIso,
    suspendedAt: null,
    grantedBy: params.actorEmail,
    grantReason: clampStr(params.reason, 400),
    customQuotas:
      params.customQuotas !== undefined
        ? sanitizeCustomQuotas(params.customQuotas)
        : existing?.customQuotas ?? {},
  });

  writeAuditLog({
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    action: 'admin_grant_subscription',
    targetType: 'subscription',
    targetId: params.uid,
    details: {
      targetEmail: params.email,
      reason: clampStr(params.reason, 400),
      billingSource: source,
    },
    oldValue: existing
      ? {
          planId: existing.planId,
          status: existing.status,
          billingSource: existing.billingSource,
          startedAt: existing.startedAt,
          expiresAt: existing.expiresAt,
          customQuotas: existing.customQuotas,
        }
      : { planId: 'free', status: 'free', billingSource: 'free' },
    newValue: {
      planId: next.planId,
      status: next.status,
      billingSource: next.billingSource,
      startedAt: next.startedAt,
      expiresAt: next.expiresAt,
      grantedBy: next.grantedBy,
      grantReason: next.grantReason,
      customQuotas: next.customQuotas,
    },
    ipAddress: params.ipAddress,
  });

  return next;
}

export function modifySubscriptionAdmin(params: {
  uid: string;
  email: string;
  operation:
    | 'change_plan'
    | 'extend'
    | 'reduce'
    | 'suspend'
    | 'reactivate'
    | 'revoke'
    | 'update_quotas';
  planId?: BillingPlanId;
  billingSource?: BillingSource;
  deltaDays?: number;
  expiresAt?: string | null;
  startedAt?: string | null;
  customQuotas?: CustomUserQuotas;
  reason: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  ipAddress?: string;
}): BillingSubscriptionRecord {
  const existing = getBillingSubscription(params.uid);
  const nowIso = new Date().toISOString();
  const basePlan = existing?.planId || 'free';
  const baseStatus = existing?.status || 'free';
  const baseSource = existing?.billingSource || 'free';
  const baseStart = existing?.startedAt || nowIso;
  const baseExp = existing?.expiresAt || existing?.currentPeriodEnd || null;
  const baseQuotas = existing?.customQuotas || {};

  let nextPlan: BillingPlanId = basePlan;
  let nextStatus: BillingSubscriptionStatus = baseStatus;
  let nextSource: BillingSource = baseSource;
  let nextStart: string | null = baseStart;
  let nextExp: string | null = baseExp;
  let nextSuspendedAt: string | null = existing?.suspendedAt || null;
  let nextQuotas: CustomUserQuotas = baseQuotas;

  if (params.operation === 'change_plan') {
    nextPlan = normalizeBillingPlanId(params.planId || basePlan);
    nextStatus = nextPlan === 'free' ? 'free' : 'active';
    nextSource =
      nextPlan === 'free'
        ? 'free'
        : normalizeBillingSource(params.billingSource || 'manual_override', 'manual_override');
    if (params.startedAt && Number.isFinite(Date.parse(params.startedAt))) {
      nextStart = new Date(params.startedAt).toISOString();
    }
    if (params.expiresAt !== undefined) {
      nextExp =
        params.expiresAt && Number.isFinite(Date.parse(params.expiresAt))
          ? new Date(params.expiresAt).toISOString()
          : null;
    } else if (nextPlan !== 'free' && !nextExp) {
      nextExp = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    }
    nextSuspendedAt = null;
  } else if (params.operation === 'extend' || params.operation === 'reduce') {
    const days = Math.max(1, Math.min(3650, Math.round(Number(params.deltaDays || 30))));
    const sign = params.operation === 'extend' ? 1 : -1;
    const anchorMs =
      baseExp && Number.isFinite(Date.parse(baseExp))
        ? Math.max(Date.parse(baseExp), params.operation === 'extend' ? Date.now() : 0)
        : Date.now();
    const updatedMs = anchorMs + sign * days * 24 * 60 * 60 * 1000;
    nextExp = new Date(updatedMs).toISOString();
    if (params.operation === 'extend' && nextPlan !== 'free' && (baseStatus === 'expired' || baseStatus === 'canceled')) {
      nextStatus = 'active';
    }
    if (params.operation === 'reduce' && updatedMs <= Date.now() && nextPlan !== 'free') {
      nextStatus = 'expired';
    }
  } else if (params.operation === 'suspend') {
    nextStatus = 'suspended';
    nextSuspendedAt = nowIso;
  } else if (params.operation === 'reactivate') {
    nextStatus = nextPlan === 'free' ? 'free' : 'active';
    nextSuspendedAt = null;
    if (nextPlan !== 'free' && nextExp && Date.parse(nextExp) < Date.now()) {
      // If expired, keep or extend if expiresAt provided
      if (params.expiresAt && Number.isFinite(Date.parse(params.expiresAt))) {
        nextExp = new Date(params.expiresAt).toISOString();
      }
    }
  } else if (params.operation === 'revoke') {
    nextPlan = 'free';
    nextStatus = 'canceled';
    nextSource = 'free';
    nextExp = nowIso;
    nextSuspendedAt = null;
    nextQuotas = {};
  } else if (params.operation === 'update_quotas') {
    nextQuotas = sanitizeCustomQuotas(params.customQuotas || {});
  }

  const next = upsertBillingSubscription({
    uid: params.uid,
    email: params.email || existing?.email || '',
    planId: nextPlan,
    status: nextStatus,
    billingSource: nextSource,
    stripeCustomerId: existing?.stripeCustomerId || '',
    stripeSubscriptionId: existing?.stripeSubscriptionId || '',
    startedAt: nextStart,
    expiresAt: nextExp,
    currentPeriodEnd: nextExp,
    suspendedAt: nextSuspendedAt,
    grantedBy: params.actorEmail,
    grantReason: clampStr(params.reason || existing?.grantReason || '', 400),
    customQuotas: nextQuotas,
  });

  writeAuditLog({
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    action: `admin_subscription_${params.operation}`,
    targetType: 'subscription',
    targetId: params.uid,
    details: {
      targetEmail: next.email,
      operation: params.operation,
      reason: clampStr(params.reason, 400),
    },
    oldValue: existing
      ? {
          planId: existing.planId,
          status: existing.status,
          billingSource: existing.billingSource,
          expiresAt: existing.expiresAt,
          customQuotas: existing.customQuotas,
        }
      : { planId: 'free', status: 'free', billingSource: 'free' },
    newValue: {
      planId: next.planId,
      status: next.status,
      billingSource: next.billingSource,
      expiresAt: next.expiresAt,
      suspendedAt: next.suspendedAt,
      customQuotas: next.customQuotas,
    },
    ipAddress: params.ipAddress,
  });

  return next;
}

// =============================================================================
// USER GEOGRAPHIC TRACKING (IP ESTIMATE + EXPLICIT-CONSENT GPS ONLY)
// =============================================================================

export interface UserGeoProfileRecord {
  uid: string;
  email: string;
  signupIp?: string;
  signupCountry: string;
  signupCountryCode: string;
  signupRegion: string;
  signupCity: string;
  signupTimezone: string;
  signupLat: number | null;
  signupLng: number | null;
  signupGeoSource: 'ip_header' | 'ip_lookup' | 'none';
  signupAt: string;
  lastLoginAt: string;
  lastLoginIp?: string;
  lastLoginCountry: string;
  lastLoginCountryCode: string;
  lastLoginRegion: string;
  lastLoginCity: string;
  lastLoginTimezone: string;
  gpsLat: number | null;
  gpsLng: number | null;
  gpsAccuracyM: number | null;
  gpsConsentGranted: boolean;
  gpsConsentAt: string | null;
  signupDeviceType: string;
  signupDeviceLabel: string;
  signupOs: string;
  signupBrowser: string;
  lastDeviceType: string;
  lastDeviceLabel: string;
  lastOs: string;
  lastBrowser: string;
  updatedAt: string;
}

function mapUserGeoRow(row: Record<string, any>, includeIp: boolean): UserGeoProfileRecord {
  const srcRaw = String(row.signup_geo_source || 'none');
  const signupGeoSource: 'ip_header' | 'ip_lookup' | 'none' =
    srcRaw === 'ip_header' || srcRaw === 'ip_lookup' ? srcRaw : 'none';
  const rec: UserGeoProfileRecord = {
    uid: String(row.uid || ''),
    email: String(row.email || ''),
    signupCountry: String(row.signup_country || ''),
    signupCountryCode: String(row.signup_country_code || ''),
    signupRegion: String(row.signup_region || ''),
    signupCity: String(row.signup_city || ''),
    signupTimezone: String(row.signup_timezone || ''),
    signupLat: typeof row.signup_lat === 'number' ? row.signup_lat : null,
    signupLng: typeof row.signup_lng === 'number' ? row.signup_lng : null,
    signupGeoSource,
    signupAt: String(row.signup_at || ''),
    lastLoginAt: String(row.last_login_at || ''),
    lastLoginCountry: String(row.last_login_country || ''),
    lastLoginCountryCode: String(row.last_login_country_code || ''),
    lastLoginRegion: String(row.last_login_region || ''),
    lastLoginCity: String(row.last_login_city || ''),
    lastLoginTimezone: String(row.last_login_timezone || ''),
    gpsLat: row.gps_consent_granted && typeof row.gps_lat === 'number' ? row.gps_lat : null,
    gpsLng: row.gps_consent_granted && typeof row.gps_lng === 'number' ? row.gps_lng : null,
    gpsAccuracyM:
      row.gps_consent_granted && typeof row.gps_accuracy_m === 'number'
        ? row.gps_accuracy_m
        : null,
    gpsConsentGranted: Boolean(row.gps_consent_granted),
    gpsConsentAt: row.gps_consent_at ? String(row.gps_consent_at) : null,
    signupDeviceType: String(row.signup_device_type || ''),
    signupDeviceLabel: String(row.signup_device_label || ''),
    signupOs: String(row.signup_os || ''),
    signupBrowser: String(row.signup_browser || ''),
    lastDeviceType: String(row.last_device_type || ''),
    lastDeviceLabel: String(row.last_device_label || ''),
    lastOs: String(row.last_os || ''),
    lastBrowser: String(row.last_browser || ''),
    updatedAt: String(row.updated_at || ''),
  };
  if (includeIp) {
    rec.signupIp = String(row.signup_ip || '');
    rec.lastLoginIp = String(row.last_login_ip || '');
  }
  return rec;
}

export function getUserGeoProfile(uid: string, includeIp = false): UserGeoProfileRecord | null {
  const cleanUid = clampStr(uid, 128);
  if (!cleanUid) return null;
  const db = getEngineDb();
  const row = db
    .prepare('SELECT * FROM user_geo_profiles WHERE uid = ? LIMIT 1')
    .get(cleanUid) as Record<string, any> | undefined;
  return row ? mapUserGeoRow(row, includeIp) : null;
}

export function recordUserGeoEvent(input: {
  uid: string;
  email: string;
  isSignup?: boolean;
  ip: string;
  country: string;
  countryCode: string;
  region: string;
  city: string;
  timezone: string;
  lat: number | null;
  lng: number | null;
  source: 'ip_header' | 'ip_lookup' | 'none';
  deviceType?: string;
  deviceLabel?: string;
  osName?: string;
  browserName?: string;
}): void {
  const cleanUid = clampStr(input.uid, 128);
  if (!cleanUid) return;
  const db = getEngineDb();
  const now = new Date().toISOString();
  const deviceType = clampStr(input.deviceType || '', 30);
  const deviceLabel = clampStr(input.deviceLabel || '', 60);
  const osName = clampStr(input.osName || '', 40);
  const browserName = clampStr(input.browserName || '', 40);

  const existing = db
    .prepare('SELECT * FROM user_geo_profiles WHERE uid = ? LIMIT 1')
    .get(cleanUid) as Record<string, any> | undefined;

  if (!existing) {
    db.prepare(
      `INSERT INTO user_geo_profiles (
        uid, email,
        signup_ip, signup_country, signup_country_code, signup_region, signup_city, signup_timezone,
        signup_lat, signup_lng, signup_geo_source, signup_at,
        last_login_at, last_login_ip, last_login_country, last_login_country_code,
        last_login_region, last_login_city, last_login_timezone,
        signup_device_type, signup_device_label, signup_os, signup_browser,
        last_device_type, last_device_label, last_os, last_browser,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      cleanUid,
      clampStr(input.email, 180).toLowerCase(),
      clampStr(input.ip, 80),
      clampStr(input.country, 100),
      clampStr(input.countryCode, 8).toUpperCase(),
      clampStr(input.region, 100),
      clampStr(input.city, 100),
      clampStr(input.timezone, 80),
      typeof input.lat === 'number' && Number.isFinite(input.lat) ? input.lat : null,
      typeof input.lng === 'number' && Number.isFinite(input.lng) ? input.lng : null,
      input.source,
      now,
      now,
      clampStr(input.ip, 80),
      clampStr(input.country, 100),
      clampStr(input.countryCode, 8).toUpperCase(),
      clampStr(input.region, 100),
      clampStr(input.city, 100),
      clampStr(input.timezone, 80),
      deviceType,
      deviceLabel,
      osName,
      browserName,
      deviceType,
      deviceLabel,
      osName,
      browserName,
      now
    );
    return;
  }

  // Backfill signup geo & device if previously empty and we now have real data; always update last_login_*
  const fillSignup = !existing.signup_country && Boolean(input.country);
  const fillSignupDevice = !existing.signup_device_type && Boolean(deviceType);
  db.prepare(
    `UPDATE user_geo_profiles
     SET email = COALESCE(NULLIF(?, ''), email),
         signup_ip = CASE WHEN signup_ip = '' THEN ? ELSE signup_ip END,
         signup_country = CASE WHEN ? THEN ? ELSE signup_country END,
         signup_country_code = CASE WHEN ? THEN ? ELSE signup_country_code END,
         signup_region = CASE WHEN ? THEN ? ELSE signup_region END,
         signup_city = CASE WHEN ? THEN ? ELSE signup_city END,
         signup_timezone = CASE WHEN ? THEN ? ELSE signup_timezone END,
         signup_lat = CASE WHEN ? THEN ? ELSE signup_lat END,
         signup_lng = CASE WHEN ? THEN ? ELSE signup_lng END,
         signup_geo_source = CASE WHEN ? THEN ? ELSE signup_geo_source END,
         last_login_at = ?,
         last_login_ip = COALESCE(NULLIF(?, ''), last_login_ip),
         last_login_country = COALESCE(NULLIF(?, ''), last_login_country),
         last_login_country_code = COALESCE(NULLIF(?, ''), last_login_country_code),
         last_login_region = COALESCE(NULLIF(?, ''), last_login_region),
         last_login_city = COALESCE(NULLIF(?, ''), last_login_city),
         last_login_timezone = COALESCE(NULLIF(?, ''), last_login_timezone),
         signup_device_type = CASE WHEN ? THEN ? ELSE signup_device_type END,
         signup_device_label = CASE WHEN ? THEN ? ELSE signup_device_label END,
         signup_os = CASE WHEN ? THEN ? ELSE signup_os END,
         signup_browser = CASE WHEN ? THEN ? ELSE signup_browser END,
         last_device_type = COALESCE(NULLIF(?, ''), last_device_type),
         last_device_label = COALESCE(NULLIF(?, ''), last_device_label),
         last_os = COALESCE(NULLIF(?, ''), last_os),
         last_browser = COALESCE(NULLIF(?, ''), last_browser),
         updated_at = ?
     WHERE uid = ?`
  ).run(
    clampStr(input.email, 180).toLowerCase(),
    clampStr(input.ip, 80),
    fillSignup ? 1 : 0,
    clampStr(input.country, 100),
    fillSignup ? 1 : 0,
    clampStr(input.countryCode, 8).toUpperCase(),
    fillSignup ? 1 : 0,
    clampStr(input.region, 100),
    fillSignup ? 1 : 0,
    clampStr(input.city, 100),
    fillSignup ? 1 : 0,
    clampStr(input.timezone, 80),
    fillSignup ? 1 : 0,
    typeof input.lat === 'number' && Number.isFinite(input.lat) ? input.lat : null,
    fillSignup ? 1 : 0,
    typeof input.lng === 'number' && Number.isFinite(input.lng) ? input.lng : null,
    fillSignup ? 1 : 0,
    input.source,
    now,
    clampStr(input.ip, 80),
    clampStr(input.country, 100),
    clampStr(input.countryCode, 8).toUpperCase(),
    clampStr(input.region, 100),
    clampStr(input.city, 100),
    clampStr(input.timezone, 80),
    fillSignupDevice ? 1 : 0,
    deviceType,
    fillSignupDevice ? 1 : 0,
    deviceLabel,
    fillSignupDevice ? 1 : 0,
    osName,
    fillSignupDevice ? 1 : 0,
    browserName,
    deviceType,
    deviceLabel,
    osName,
    browserName,
    now,
    cleanUid
  );
}

/**
 * Stores or revokes explicit-consent GPS coordinates for a user.
 * Never saves coordinates unless consentGranted === true.
 */
export function saveUserExplicitGpsConsent(input: {
  uid: string;
  email: string;
  consentGranted: boolean;
  lat?: number | null;
  lng?: number | null;
  accuracyM?: number | null;
}): UserGeoProfileRecord {
  const db = getEngineDb();
  const cleanUid = clampStr(input.uid, 128);
  const now = new Date().toISOString();

  const existing = db
    .prepare('SELECT uid FROM user_geo_profiles WHERE uid = ? LIMIT 1')
    .get(cleanUid) as { uid?: string } | undefined;

  if (!existing) {
    db.prepare(
      `INSERT INTO user_geo_profiles (uid, email, signup_at, last_login_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(cleanUid, clampStr(input.email, 180).toLowerCase(), now, now, now);
  }

  if (
    input.consentGranted &&
    typeof input.lat === 'number' &&
    typeof input.lng === 'number' &&
    Number.isFinite(input.lat) &&
    Number.isFinite(input.lng) &&
    input.lat >= -90 &&
    input.lat <= 90 &&
    input.lng >= -180 &&
    input.lng <= 180
  ) {
    const acc =
      typeof input.accuracyM === 'number' && Number.isFinite(input.accuracyM)
        ? Math.max(0, Math.min(100_000, input.accuracyM))
        : null;
    db.prepare(
      `UPDATE user_geo_profiles
       SET gps_consent_granted = 1,
           gps_lat = ?,
           gps_lng = ?,
           gps_accuracy_m = ?,
           gps_consent_at = ?,
           updated_at = ?
       WHERE uid = ?`
    ).run(input.lat, input.lng, acc, now, now, cleanUid);
  } else {
    // Explicit revoke or consent not granted -> wipe GPS coordinates
    db.prepare(
      `UPDATE user_geo_profiles
       SET gps_consent_granted = 0,
           gps_lat = NULL,
           gps_lng = NULL,
           gps_accuracy_m = NULL,
           gps_consent_at = NULL,
           updated_at = ?
       WHERE uid = ?`
    ).run(now, cleanUid);
  }

  return getUserGeoProfile(cleanUid, false)!;
}

export function getGeoAnalyticsForAdmin(options?: {
  includeIp?: boolean;
  periodDays?: number;
}): {
  totalTrackedUsers: number;
  withIpGeoCount: number;
  withConsentedGpsCount: number;
  byCountry: Array<{
    country: string;
    countryCode: string;
    count: number;
    percent: number;
    lat: number | null;
    lng: number | null;
  }>;
  topCountries: Array<{
    country: string;
    countryCode: string;
    count: number;
    percent: number;
  }>;
  byCity: Array<{
    city: string;
    region: string;
    country: string;
    countryCode: string;
    count: number;
    lat: number | null;
    lng: number | null;
  }>;
  signupsByDay: Array<{ date: string; count: number }>;
  mapPoints: Array<{
    id: string;
    label: string;
    country: string;
    city: string;
    lat: number;
    lng: number;
    count: number;
    precision: 'ip_estimate' | 'consented_gps';
  }>;
  users: Array<
    UserGeoProfileRecord & {
      fullName: string;
      accountRole: string;
    }
  >;
} {
  const db = getEngineDb();
  const includeIp = Boolean(options?.includeIp);
  const periodDays = Math.min(365, Math.max(7, Number(options?.periodDays || 30)));
  const allUsers = listAllPlatformUsersForAdmin();
  const geoRows = db
    .prepare('SELECT * FROM user_geo_profiles ORDER BY updated_at DESC')
    .all() as Array<Record<string, any>>;

  const geoByUid = new Map<string, UserGeoProfileRecord>();
  const geoByEmail = new Map<string, UserGeoProfileRecord>();
  for (const r of geoRows) {
    const mapped = mapUserGeoRow(r, includeIp);
    geoByUid.set(mapped.uid, mapped);
    if (mapped.email) geoByEmail.set(mapped.email.toLowerCase(), mapped);
  }

  const countryMap = new Map<
    string,
    { country: string; countryCode: string; count: number; latSum: number; lngSum: number; coordCount: number }
  >();
  const cityMap = new Map<
    string,
    {
      city: string;
      region: string;
      country: string;
      countryCode: string;
      count: number;
      latSum: number;
      lngSum: number;
      coordCount: number;
    }
  >();
  const gpsPoints: Array<{
    id: string;
    label: string;
    country: string;
    city: string;
    lat: number;
    lng: number;
    count: number;
    precision: 'consented_gps';
  }> = [];

  // Initialize daily series for the requested period
  const dayCounts = new Map<string, number>();
  const today = new Date();
  for (let i = periodDays - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
    dayCounts.set(d.toISOString().slice(0, 10), 0);
  }

  let withIpGeoCount = 0;
  let withConsentedGpsCount = 0;

  const userGeoList: Array<UserGeoProfileRecord & { fullName: string; accountRole: string }> = [];

  for (const u of allUsers) {
    const geo = geoByUid.get(u.uid) || geoByEmail.get(u.email.toLowerCase()) || null;
    const signupAt = geo?.signupAt || u.createdAt || '';
    const dayKey = signupAt.slice(0, 10);
    if (dayKey && dayCounts.has(dayKey)) {
      dayCounts.set(dayKey, (dayCounts.get(dayKey) || 0) + 1);
    }

    const effectiveCountry = geo?.signupCountry || u.originCountry || '';
    const effectiveCountryCode = geo?.signupCountryCode || '';
    const effectiveCity = geo?.signupCity || '';
    const effectiveRegion = geo?.signupRegion || '';

    if (geo && geo.signupGeoSource !== 'none' && geo.signupCountry) {
      withIpGeoCount += 1;
    }
    if (geo?.gpsConsentGranted && geo.gpsLat !== null && geo.gpsLng !== null) {
      withConsentedGpsCount += 1;
      gpsPoints.push({
        id: `gps_${u.uid}`,
        label: `${u.fullName || u.email} (GPS consenti)`,
        country: effectiveCountry || 'GPS',
        city: effectiveCity || 'Position consentie',
        lat: geo.gpsLat,
        lng: geo.gpsLng,
        count: 1,
        precision: 'consented_gps',
      });
    }

    if (effectiveCountry) {
      const cKey = (effectiveCountryCode || effectiveCountry).toLowerCase();
      const entry = countryMap.get(cKey) || {
        country: effectiveCountry,
        countryCode: effectiveCountryCode,
        count: 0,
        latSum: 0,
        lngSum: 0,
        coordCount: 0,
      };
      entry.count += 1;
      if (geo?.signupLat !== null && geo?.signupLat !== undefined && geo?.signupLng !== null && geo?.signupLng !== undefined) {
        entry.latSum += geo.signupLat;
        entry.lngSum += geo.signupLng;
        entry.coordCount += 1;
      }
      countryMap.set(cKey, entry);
    }

    if (effectiveCity) {
      const cityKey = `${effectiveCity.toLowerCase()}|${(effectiveCountryCode || effectiveCountry).toLowerCase()}`;
      const entry = cityMap.get(cityKey) || {
        city: effectiveCity,
        region: effectiveRegion,
        country: effectiveCountry,
        countryCode: effectiveCountryCode,
        count: 0,
        latSum: 0,
        lngSum: 0,
        coordCount: 0,
      };
      entry.count += 1;
      if (geo?.signupLat !== null && geo?.signupLat !== undefined && geo?.signupLng !== null && geo?.signupLng !== undefined) {
        entry.latSum += geo.signupLat;
        entry.lngSum += geo.signupLng;
        entry.coordCount += 1;
      }
      cityMap.set(cityKey, entry);
    }

    userGeoList.push({
      uid: u.uid,
      email: u.email,
      fullName: u.fullName,
      accountRole: u.accountRole,
      ...(includeIp ? { signupIp: geo?.signupIp || '', lastLoginIp: geo?.lastLoginIp || '' } : {}),
      signupCountry: effectiveCountry,
      signupCountryCode: effectiveCountryCode,
      signupRegion: effectiveRegion,
      signupCity: effectiveCity,
      signupTimezone: geo?.signupTimezone || '',
      signupLat: geo?.signupLat ?? null,
      signupLng: geo?.signupLng ?? null,
      signupGeoSource: geo?.signupGeoSource || 'none',
      signupAt,
      lastLoginAt: geo?.lastLoginAt || u.updatedAt || '',
      lastLoginCountry: geo?.lastLoginCountry || '',
      lastLoginCountryCode: geo?.lastLoginCountryCode || '',
      lastLoginRegion: geo?.lastLoginRegion || '',
      lastLoginCity: geo?.lastLoginCity || '',
      lastLoginTimezone: geo?.lastLoginTimezone || '',
      signupDeviceType: geo?.signupDeviceType || '',
      signupDeviceLabel: geo?.signupDeviceLabel || '',
      signupOs: geo?.signupOs || '',
      signupBrowser: geo?.signupBrowser || '',
      lastDeviceType: geo?.lastDeviceType || '',
      lastDeviceLabel: geo?.lastDeviceLabel || '',
      lastOs: geo?.lastOs || '',
      lastBrowser: geo?.lastBrowser || '',
      gpsLat: geo?.gpsLat ?? null,
      gpsLng: geo?.gpsLng ?? null,
      gpsAccuracyM: geo?.gpsAccuracyM ?? null,
      gpsConsentGranted: Boolean(geo?.gpsConsentGranted),
      gpsConsentAt: geo?.gpsConsentAt || null,
      updatedAt: geo?.updatedAt || u.updatedAt || '',
    });
  }

  const totalCountryUsers = Array.from(countryMap.values()).reduce((acc, c) => acc + c.count, 0);
  const byCountry = Array.from(countryMap.values())
    .sort((a, b) => b.count - a.count)
    .map((c) => ({
      country: c.country,
      countryCode: c.countryCode,
      count: c.count,
      percent: totalCountryUsers > 0 ? Math.round((c.count / totalCountryUsers) * 1000) / 10 : 0,
      lat: c.coordCount > 0 ? c.latSum / c.coordCount : null,
      lng: c.coordCount > 0 ? c.lngSum / c.coordCount : null,
    }));

  const byCity = Array.from(cityMap.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 50)
    .map((c) => ({
      city: c.city,
      region: c.region,
      country: c.country,
      countryCode: c.countryCode,
      count: c.count,
      lat: c.coordCount > 0 ? c.latSum / c.coordCount : null,
      lng: c.coordCount > 0 ? c.lngSum / c.coordCount : null,
    }));

  const ipMapPoints: Array<{
    id: string;
    label: string;
    country: string;
    city: string;
    lat: number;
    lng: number;
    count: number;
    precision: 'ip_estimate' | 'consented_gps';
  }> = [];

  for (const c of byCity) {
    if (c.lat !== null && c.lng !== null) {
      ipMapPoints.push({
        id: `city_${c.city}_${c.countryCode || c.country}`,
        label: `${c.city}, ${c.country}`,
        country: c.country,
        city: c.city,
        lat: c.lat,
        lng: c.lng,
        count: c.count,
        precision: 'ip_estimate',
      });
    }
  }
  if (ipMapPoints.length === 0) {
    for (const c of byCountry) {
      if (c.lat !== null && c.lng !== null) {
        ipMapPoints.push({
          id: `country_${c.countryCode || c.country}`,
          label: c.country,
          country: c.country,
          city: '',
          lat: c.lat,
          lng: c.lng,
          count: c.count,
          precision: 'ip_estimate',
        });
      }
    }
  }

  return {
    totalTrackedUsers: allUsers.length,
    withIpGeoCount,
    withConsentedGpsCount,
    byCountry,
    topCountries: byCountry.slice(0, 10).map(({ country, countryCode, count, percent }) => ({
      country,
      countryCode,
      count,
      percent,
    })),
    byCity,
    signupsByDay: Array.from(dayCounts.entries()).map(([date, count]) => ({ date, count })),
    mapPoints: [...ipMapPoints, ...gpsPoints],
    users: userGeoList,
  };
}

// =============================================================================
// GLOBAL PLATFORM SETTINGS
// =============================================================================

export interface PlatformSettingsRecord {
  maintenanceMode: boolean;
  allowNewSignups: boolean;
  allowRecruiterSignups: boolean;
  requireEmailVerification: boolean;
  enableAutoApplyGlobally: boolean;
  enableAiFeaturesGlobally: boolean;
  requireAdminStepUp2fa: boolean;
  defaultComplimentaryDays: number;
  supportEmail: string;
  announcementBanner: string;
  updatedBy: string;
  updatedAt: string;
}

const DEFAULT_PLATFORM_SETTINGS: PlatformSettingsRecord = {
  maintenanceMode: false,
  allowNewSignups: true,
  allowRecruiterSignups: true,
  requireEmailVerification: true,
  enableAutoApplyGlobally: true,
  enableAiFeaturesGlobally: true,
  requireAdminStepUp2fa: false,
  defaultComplimentaryDays: 30,
  supportEmail: 'vadivan@scholarmindpro.com',
  announcementBanner: '',
  updatedBy: 'system',
  updatedAt: '',
};

export function getPlatformSettings(): PlatformSettingsRecord {
  const db = getEngineDb();
  const row = db
    .prepare("SELECT value_json, updated_by, updated_at FROM platform_settings WHERE key = 'global' LIMIT 1")
    .get() as { value_json?: string; updated_by?: string; updated_at?: string } | undefined;
  if (!row) return { ...DEFAULT_PLATFORM_SETTINGS };
  const parsed = safeJsonParse<Partial<PlatformSettingsRecord>>(row.value_json, {});
  return {
    ...DEFAULT_PLATFORM_SETTINGS,
    ...parsed,
    updatedBy: String(row.updated_by || 'system'),
    updatedAt: String(row.updated_at || ''),
  };
}

export function updatePlatformSettings(
  patch: Partial<Omit<PlatformSettingsRecord, 'updatedBy' | 'updatedAt'>>,
  actor: { uid: string; email: string; role: string; ipAddress?: string }
): PlatformSettingsRecord {
  const current = getPlatformSettings();
  const now = new Date().toISOString();
  const next: PlatformSettingsRecord = {
    maintenanceMode:
      typeof patch.maintenanceMode === 'boolean' ? patch.maintenanceMode : current.maintenanceMode,
    allowNewSignups:
      typeof patch.allowNewSignups === 'boolean' ? patch.allowNewSignups : current.allowNewSignups,
    allowRecruiterSignups:
      typeof patch.allowRecruiterSignups === 'boolean'
        ? patch.allowRecruiterSignups
        : current.allowRecruiterSignups,
    requireEmailVerification:
      typeof patch.requireEmailVerification === 'boolean'
        ? patch.requireEmailVerification
        : current.requireEmailVerification,
    enableAutoApplyGlobally:
      typeof patch.enableAutoApplyGlobally === 'boolean'
        ? patch.enableAutoApplyGlobally
        : current.enableAutoApplyGlobally,
    enableAiFeaturesGlobally:
      typeof patch.enableAiFeaturesGlobally === 'boolean'
        ? patch.enableAiFeaturesGlobally
        : current.enableAiFeaturesGlobally,
    requireAdminStepUp2fa:
      typeof patch.requireAdminStepUp2fa === 'boolean'
        ? patch.requireAdminStepUp2fa
        : current.requireAdminStepUp2fa,
    defaultComplimentaryDays:
      typeof patch.defaultComplimentaryDays === 'number' &&
      Number.isFinite(patch.defaultComplimentaryDays)
        ? Math.max(1, Math.min(3650, Math.round(patch.defaultComplimentaryDays)))
        : current.defaultComplimentaryDays,
    supportEmail:
      typeof patch.supportEmail === 'string' && patch.supportEmail.includes('@')
        ? clampStr(patch.supportEmail, 180)
        : current.supportEmail,
    announcementBanner:
      typeof patch.announcementBanner === 'string'
        ? clampStr(patch.announcementBanner, 300)
        : current.announcementBanner,
    updatedBy: actor.email,
    updatedAt: now,
  };

  const db = getEngineDb();
  db.prepare(
    `INSERT INTO platform_settings (key, value_json, updated_by, updated_at)
     VALUES ('global', ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`
  ).run(JSON.stringify(next), actor.email, now);

  writeAuditLog({
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'admin_update_platform_settings',
    targetType: 'platform_settings',
    targetId: 'global',
    oldValue: current,
    newValue: next,
    ipAddress: actor.ipAddress,
  });

  return next;
}

// =============================================================================
// SUPER ADMIN OVERVIEW, ENRICHED USERS & AUDIT LOG QUERIES
// =============================================================================

export interface SuperAdminUserListItem {
  uid: string;
  email: string;
  fullName: string;
  provider: 'password' | 'firebase';
  emailVerified: boolean;
  accountRole: 'candidate' | 'recruiter';
  platformAdminRole: PlatformAdminRole;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  moderationStatus: UserModerationStatus;
  moderationNote: string;
  companyName: string;
  companyWebsite: string;
  lang: string;
  country: string;
  countryCode: string;
  city: string;
  region: string;
  timezone: string;
  deviceType: string;
  deviceLabel: string;
  osName: string;
  browserName: string;
  signupDeviceType: string;
  signupDeviceLabel: string;
  signupIp?: string;
  lastLoginIp?: string;
  lastLoginAt: string;
  gpsConsentGranted: boolean;
  planId: BillingPlanId;
  subscriptionStatus: BillingSubscriptionStatus;
  billingSource: BillingSource;
  subscriptionStartedAt: string | null;
  subscriptionExpiresAt: string | null;
  subscriptionGrantedBy: string;
  subscriptionGrantReason: string;
  customQuotas: CustomUserQuotas;
  cvsCount: number;
  campaignsCount: number;
  submittedAppsCount: number;
  createdAt: string;
  updatedAt: string;
}

export function listSuperAdminUsers(options?: {
  includeIp?: boolean;
  query?: string;
  email?: string;
  name?: string;
  country?: string;
  city?: string;
  accountRole?: string;
  moderationStatus?: string;
  planId?: string;
}): SuperAdminUserListItem[] {
  const db = getEngineDb();
  const includeIp = Boolean(options?.includeIp);
  const baseUsers = listAllPlatformUsersForAdmin();

  const subMap = new Map<string, BillingSubscriptionRecord>();
  const subEmailMap = new Map<string, BillingSubscriptionRecord>();
  const subRows = db.prepare('SELECT uid FROM billing_subscriptions').all() as Array<{ uid: string }>;
  for (const r of subRows) {
    const sub = getBillingSubscription(r.uid);
    if (sub) {
      subMap.set(sub.uid, sub);
      if (sub.email) subEmailMap.set(sub.email.toLowerCase(), sub);
    }
  }

  const geoRows = db.prepare('SELECT * FROM user_geo_profiles').all() as Array<Record<string, any>>;
  const geoMap = new Map<string, UserGeoProfileRecord>();
  const geoEmailMap = new Map<string, UserGeoProfileRecord>();
  for (const r of geoRows) {
    const g = mapUserGeoRow(r, includeIp);
    geoMap.set(g.uid, g);
    if (g.email) geoEmailMap.set(g.email.toLowerCase(), g);
  }

  const campCountRows = db
    .prepare('SELECT user_id, COUNT(*) AS cnt FROM campaigns GROUP BY user_id')
    .all() as Array<{ user_id: string; cnt: number }>;
  const campCountMap = new Map<string, number>();
  for (const r of campCountRows) {
    campCountMap.set(String(r.user_id), Number(r.cnt || 0));
  }

  let items: SuperAdminUserListItem[] = baseUsers.map((u) => {
    const emailLower = u.email.toLowerCase();
    const sub = subMap.get(u.uid) || subEmailMap.get(emailLower) || null;
    const geo = geoMap.get(u.uid) || geoEmailMap.get(emailLower) || null;
    const roleInfo = getAdminRoleByEmail(emailLower);
    const platformAdminRole: PlatformAdminRole =
      emailLower === PRIMARY_SUPER_ADMIN_EMAIL
        ? 'SUPER_ADMIN'
        : roleInfo?.role || (u.isAdmin ? 'ADMIN' : 'USER');

    const effectiveSubStatus = computeEffectiveSubscriptionStatus(sub);

    return {
      uid: u.uid,
      email: u.email,
      fullName: u.fullName,
      provider: u.provider,
      emailVerified: u.emailVerified,
      accountRole: u.accountRole,
      platformAdminRole,
      isAdmin: platformAdminRole === 'SUPER_ADMIN' || platformAdminRole === 'ADMIN',
      isSuperAdmin: platformAdminRole === 'SUPER_ADMIN',
      moderationStatus: u.moderationStatus,
      moderationNote: u.moderationNote,
      companyName: u.companyName,
      companyWebsite: u.companyWebsite,
      lang: u.lang,
      country: geo?.signupCountry || u.originCountry || '',
      countryCode: geo?.signupCountryCode || '',
      city: geo?.signupCity || '',
      region: geo?.signupRegion || '',
      timezone: geo?.signupTimezone || '',
      deviceType: geo?.lastDeviceType || geo?.signupDeviceType || '',
      deviceLabel: geo?.lastDeviceLabel || geo?.signupDeviceLabel || '',
      osName: geo?.lastOs || geo?.signupOs || '',
      browserName: geo?.lastBrowser || geo?.signupBrowser || '',
      signupDeviceType: geo?.signupDeviceType || '',
      signupDeviceLabel: geo?.signupDeviceLabel || '',
      ...(includeIp ? { signupIp: geo?.signupIp || '', lastLoginIp: geo?.lastLoginIp || '' } : {}),
      lastLoginAt: geo?.lastLoginAt || u.updatedAt || u.createdAt || '',
      gpsConsentGranted: Boolean(geo?.gpsConsentGranted),
      planId: sub?.planId || 'free',
      subscriptionStatus: effectiveSubStatus,
      billingSource: sub?.billingSource || 'free',
      subscriptionStartedAt: sub?.startedAt || null,
      subscriptionExpiresAt: sub?.expiresAt || sub?.currentPeriodEnd || null,
      subscriptionGrantedBy: sub?.grantedBy || '',
      subscriptionGrantReason: sub?.grantReason || '',
      customQuotas: sub?.customQuotas || {},
      cvsCount: u.cvsCount,
      campaignsCount: campCountMap.get(u.uid) || 0,
      submittedAppsCount: u.submittedAppsCount,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    };
  });

  if (options?.query && options.query.trim()) {
    const q = options.query.trim().toLowerCase();
    items = items.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        u.fullName.toLowerCase().includes(q) ||
        u.country.toLowerCase().includes(q) ||
        u.city.toLowerCase().includes(q) ||
        u.companyName.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q)
    );
  }
  if (options?.email && options.email.trim()) {
    const q = options.email.trim().toLowerCase();
    items = items.filter((u) => u.email.toLowerCase().includes(q));
  }
  if (options?.name && options.name.trim()) {
    const q = options.name.trim().toLowerCase();
    items = items.filter((u) => u.fullName.toLowerCase().includes(q));
  }
  if (options?.country && options.country.trim() && options.country !== 'all') {
    const q = options.country.trim().toLowerCase();
    items = items.filter(
      (u) => u.country.toLowerCase().includes(q) || u.countryCode.toLowerCase() === q
    );
  }
  if (options?.city && options.city.trim()) {
    const q = options.city.trim().toLowerCase();
    items = items.filter((u) => u.city.toLowerCase().includes(q));
  }
  if (options?.accountRole && options.accountRole !== 'all') {
    if (options.accountRole === 'company') {
      items = items.filter((u) => u.accountRole === 'recruiter' && Boolean(u.companyName));
    } else {
      items = items.filter((u) => u.accountRole === options.accountRole);
    }
  }
  if (options?.moderationStatus && options.moderationStatus !== 'all') {
    items = items.filter((u) => u.moderationStatus === options.moderationStatus);
  }
  if (options?.planId && options.planId !== 'all') {
    const p = normalizeBillingPlanId(options.planId);
    items = items.filter((u) => u.planId === p);
  }

  return items;
}

export function getSuperAdminUserDossier(uid: string, includeIp = false) {
  const base = getPlatformUserDossierForAdmin(uid);
  if (!base) return null;
  const u = base.summary;
  const db = getEngineDb();
  const sub = getBillingSubscription(u.uid);
  const geo = getUserGeoProfile(u.uid, includeIp);
  const campaigns = db
    .prepare(
      `SELECT id, name, status, auto_apply_enabled, last_run_at, created_at, updated_at, stats_json
       FROM campaigns WHERE user_id = ? ORDER BY updated_at DESC LIMIT 30`
    )
    .all(u.uid) as Array<Record<string, any>>;

  const transactions = db
    .prepare(
      `SELECT * FROM billing_transactions WHERE uid = ? OR LOWER(email) = ? ORDER BY created_at DESC LIMIT 30`
    )
    .all(u.uid, u.email.toLowerCase()) as Array<Record<string, any>>;

  const auditTrail = db
    .prepare(
      `SELECT * FROM audit_logs WHERE target_id = ? OR LOWER(actor_email) = ? ORDER BY created_at DESC LIMIT 40`
    )
    .all(u.uid, u.email.toLowerCase()) as Array<Record<string, any>>;

  const emailLower = u.email.toLowerCase();
  const roleInfo = getAdminRoleByEmail(emailLower);
  const platformAdminRole: PlatformAdminRole =
    emailLower === PRIMARY_SUPER_ADMIN_EMAIL
      ? 'SUPER_ADMIN'
      : roleInfo?.role || (u.isAdmin ? 'ADMIN' : 'USER');

  return {
    ...base,
    user: u,
    platformAdminRole,
    adminPermissions: roleInfo?.permissions || [],
    isPrimarySuperAdmin: emailLower === PRIMARY_SUPER_ADMIN_EMAIL,
    subscription: sub
      ? {
          ...sub,
          effectiveStatus: computeEffectiveSubscriptionStatus(sub),
          isComplimentary: isComplimentarySource(sub.billingSource),
        }
      : {
          uid: u.uid,
          email: u.email,
          planId: 'free' as BillingPlanId,
          status: 'free' as BillingSubscriptionStatus,
          effectiveStatus: 'free' as BillingSubscriptionStatus,
          billingSource: 'free' as BillingSource,
          isComplimentary: false,
          stripeCustomerId: '',
          stripeSubscriptionId: '',
          startedAt: u.createdAt || null,
          expiresAt: null,
          currentPeriodEnd: null,
          suspendedAt: null,
          grantedBy: '',
          grantReason: '',
          customQuotas: {},
          updatedAt: u.updatedAt || '',
        },
    geo,
    campaigns: campaigns.map((c) => ({
      id: String(c.id),
      name: String(c.name || ''),
      status: String(c.status || 'draft'),
      autoApplyEnabled: Boolean(c.auto_apply_enabled),
      lastRunAt: c.last_run_at ? String(c.last_run_at) : null,
      createdAt: String(c.created_at || ''),
      updatedAt: String(c.updated_at || ''),
      stats: safeJsonParse(c.stats_json, {}),
    })),
    transactions: transactions.map(mapTransactionRow),
    auditTrail: auditTrail.map((r) => ({
      id: r.id,
      actorUid: r.actor_uid,
      actorEmail: r.actor_email,
      actorRole: r.actor_role,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      details: safeJsonParse(r.details_json, {}),
      oldValue: r.old_value_json ? safeJsonParse(r.old_value_json, null) : null,
      newValue: r.new_value_json ? safeJsonParse(r.new_value_json, null) : null,
      ipAddress: r.ip_address,
      createdAt: r.created_at,
    })),
  };
}

export function updateSuperAdminUserAccount(params: {
  uid: string;
  patch: {
    fullName?: string;
    accountRole?: 'candidate' | 'recruiter';
    companyName?: string;
    companyWebsite?: string;
    lang?: string;
    moderationStatus?: UserModerationStatus;
    moderationNote?: string;
  };
  actor: { uid: string; email: string; role: string; ipAddress?: string };
}): { ok: boolean; error?: string; dossier?: ReturnType<typeof getSuperAdminUserDossier> } {
  const existing = getPlatformUserDossierForAdmin(params.uid);
  if (!existing) return { ok: false, error: 'Utilisateur introuvable.' };
  const u = existing.summary;

  const emailLower = u.email.toLowerCase();
  const isPrimary = emailLower === PRIMARY_SUPER_ADMIN_EMAIL;

  if (
    isPrimary &&
    params.patch.moderationStatus &&
    params.patch.moderationStatus !== 'approved'
  ) {
    return {
      ok: false,
      error: 'Impossible de suspendre ou désactiver le Super Administrateur principal.',
    };
  }

  const db = getEngineDb();
  const now = new Date().toISOString();

  const nextFullName =
    params.patch.fullName !== undefined
      ? clampStr(params.patch.fullName, 120) || u.fullName
      : u.fullName;
  const nextRole: 'candidate' | 'recruiter' =
    params.patch.accountRole === 'recruiter' || params.patch.accountRole === 'candidate'
      ? params.patch.accountRole
      : u.accountRole;
  const nextCompanyName =
    params.patch.companyName !== undefined
      ? clampStr(params.patch.companyName, 140)
      : u.companyName;
  const nextCompanyWebsite =
    params.patch.companyWebsite !== undefined
      ? clampStr(params.patch.companyWebsite, 300)
      : u.companyWebsite;
  const nextLang =
    params.patch.lang !== undefined
      ? clampStr(params.patch.lang, 10) || u.lang
      : u.lang;
  const nextModStatus: UserModerationStatus = isPrimary
    ? 'approved'
    : params.patch.moderationStatus &&
        ['approved', 'pending', 'rejected', 'suspended'].includes(params.patch.moderationStatus)
      ? params.patch.moderationStatus
      : u.moderationStatus;
  const nextModNote =
    params.patch.moderationNote !== undefined
      ? clampStr(params.patch.moderationNote, 400)
      : u.moderationNote;

  db.prepare(
    `UPDATE auth_users
     SET full_name = ?, account_role = ?,
         moderation_status = ?, moderation_note = ?,
         moderated_by = ?, moderated_at = ?, updated_at = ?
     WHERE uid = ? OR LOWER(email) = ?`
  ).run(
    nextFullName,
    nextRole,
    nextModStatus,
    nextModNote,
    params.actor.email,
    now,
    now,
    u.uid,
    emailLower
  );

  db.prepare(
    `INSERT INTO account_directory (
      email, uid, full_name, provider, account_role,
      moderation_status, moderation_note, moderated_by, moderated_at,
      lang, company_name, company_website, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET
      full_name = excluded.full_name,
      account_role = excluded.account_role,
      moderation_status = excluded.moderation_status,
      moderation_note = excluded.moderation_note,
      moderated_by = excluded.moderated_by,
      moderated_at = excluded.moderated_at,
      lang = excluded.lang,
      company_name = excluded.company_name,
      company_website = excluded.company_website,
      updated_at = excluded.updated_at`
  ).run(
    emailLower,
    u.uid,
    nextFullName,
    u.provider || 'password',
    nextRole,
    nextModStatus,
    nextModNote,
    params.actor.email,
    now,
    nextLang,
    nextCompanyName,
    nextCompanyWebsite,
    u.createdAt || now,
    now
  );

  db.prepare('UPDATE user_workspace_data SET account_role = ?, updated_at = ? WHERE uid = ?').run(
    nextRole,
    now,
    u.uid
  );

  writeAuditLog({
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    actorRole: params.actor.role,
    action:
      nextModStatus !== u.moderationStatus
        ? `admin_user_${nextModStatus}`
        : 'admin_update_user_profile',
    targetType: 'user_account',
    targetId: u.uid,
    details: { targetEmail: u.email },
    oldValue: {
      fullName: u.fullName,
      accountRole: u.accountRole,
      companyName: u.companyName,
      moderationStatus: u.moderationStatus,
      moderationNote: u.moderationNote,
    },
    newValue: {
      fullName: nextFullName,
      accountRole: nextRole,
      companyName: nextCompanyName,
      moderationStatus: nextModStatus,
      moderationNote: nextModNote,
    },
    ipAddress: params.actor.ipAddress,
  });

  return { ok: true, dossier: getSuperAdminUserDossier(u.uid, true) };
}

export function getSuperAdminDashboardOverview() {
  const db = getEngineDb();
  const users = listSuperAdminUsers({ includeIp: false });
  const now = Date.now();
  const day7Ms = 7 * 24 * 60 * 60 * 1000;
  const day30Ms = 30 * 24 * 60 * 60 * 1000;

  let newUsers7d = 0;
  let newUsers30d = 0;
  let activeUsers = 0;
  let suspendedUsers = 0;
  let candidatesCount = 0;
  let recruitersCount = 0;
  const companyNames = new Set<string>();

  let freeCount = 0;
  let professionalActiveCount = 0;
  let premiumActiveCount = 0;
  let adminGrantedActiveCount = 0;
  let promotionalActiveCount = 0;
  let paidActiveCount = 0;
  let expiredSubsCount = 0;
  let suspendedSubsCount = 0;

  let totalCvsCreated = 0;

  for (const u of users) {
    const createdMs = Date.parse(u.createdAt || '');
    if (Number.isFinite(createdMs)) {
      if (now - createdMs <= day7Ms) newUsers7d += 1;
      if (now - createdMs <= day30Ms) newUsers30d += 1;
    }

    if (u.moderationStatus === 'suspended' || u.moderationStatus === 'rejected') {
      suspendedUsers += 1;
    } else {
      activeUsers += 1;
    }

    if (u.accountRole === 'recruiter') {
      recruitersCount += 1;
      if (u.companyName.trim()) {
        companyNames.add(u.companyName.trim().toLowerCase());
      }
    } else {
      candidatesCount += 1;
    }

    totalCvsCreated += Number(u.cvsCount || 0);

    if (u.planId === 'free') {
      freeCount += 1;
    } else if (u.subscriptionStatus === 'suspended') {
      suspendedSubsCount += 1;
    } else if (u.subscriptionStatus === 'expired' || u.subscriptionStatus === 'canceled') {
      expiredSubsCount += 1;
    } else if (u.subscriptionStatus === 'active' || u.subscriptionStatus === 'trialing') {
      if (u.planId === 'candidate_starter') professionalActiveCount += 1;
      if (u.planId === 'candidate_premium') premiumActiveCount += 1;
      if (u.billingSource === 'paid_stripe') {
        paidActiveCount += 1;
      } else if (u.billingSource === 'promotional') {
        promotionalActiveCount += 1;
      } else if (isComplimentarySource(u.billingSource)) {
        adminGrantedActiveCount += 1;
      }
    } else {
      freeCount += 1;
    }
  }

  // Real platform companies tracked in DB + recruiter companies
  const dbCompaniesCount = Number(
    (db.prepare('SELECT COUNT(*) AS cnt FROM companies').get() as { cnt?: number })?.cnt || 0
  );

  // Real platform activity counts
  const campaignsCreated = Number(
    (db.prepare('SELECT COUNT(*) AS cnt FROM campaigns').get() as { cnt?: number })?.cnt || 0
  );
  const offersDiscovered = Number(
    (
      db.prepare('SELECT COUNT(*) AS cnt FROM campaign_opportunities').get() as { cnt?: number }
    )?.cnt || 0
  );
  const appStats = db
    .prepare(
      `SELECT
        COUNT(*) AS total_apps,
        COALESCE(SUM(CASE WHEN transmitted = 1 OR delivery_status IN ('sent', 'delivered', 'opened', 'submitted_portal', 'sent_email') THEN 1 ELSE 0 END), 0) AS sent_apps,
        COALESCE(SUM(CASE WHEN (opportunity_type = 'auto_apply' OR channel LIKE '%auto%') AND (transmitted = 1 OR delivery_status IN ('sent', 'delivered', 'opened', 'submitted_portal', 'sent_email')) THEN 1 ELSE 0 END), 0) AS auto_sent_apps
      FROM application_submissions`
    )
    .get() as Record<string, any>;

  const autoApplyRunSent = Number(
    (
      db
        .prepare('SELECT COALESCE(SUM(transmitted_count), 0) AS cnt FROM auto_apply_runs')
        .get() as { cnt?: number }
    )?.cnt || 0
  );
  const campaignRunSent = Number(
    (
      db
        .prepare('SELECT COALESCE(SUM(sent_count), 0) AS cnt FROM campaign_runs')
        .get() as { cnt?: number }
    )?.cnt || 0
  );
  const aiUsageTotal = Number(
    (db.prepare('SELECT COUNT(*) AS cnt FROM ai_usage_logs').get() as { cnt?: number })?.cnt || 0
  );
  const interviewSessionsTotal = Number(
    (db.prepare('SELECT COUNT(*) AS cnt FROM interview_sessions').get() as { cnt?: number })?.cnt ||
      0
  );

  const paymentStats = getRealStripePaymentStats();

  return {
    generatedAt: new Date().toISOString(),
    users: {
      total: users.length,
      new7d: newUsers7d,
      new30d: newUsers30d,
      active: activeUsers,
      suspended: suspendedUsers,
      candidates: candidatesCount,
      recruiters: recruitersCount,
      recruiterCompanies: companyNames.size,
      indexedCompanies: dbCompaniesCount,
    },
    subscriptions: {
      free: freeCount,
      professionalActive: professionalActiveCount,
      premiumActive: premiumActiveCount,
      paidActive: paidActiveCount,
      adminGrantedActive: adminGrantedActiveCount,
      promotionalActive: promotionalActiveCount,
      expired: expiredSubsCount,
      suspended: suspendedSubsCount,
    },
    payments: paymentStats,
    activity: {
      campaignsCreated,
      offersViewedOrDiscovered: offersDiscovered,
      applicationsTotal: Number(appStats?.total_apps || 0),
      applicationsSent: Number(appStats?.sent_apps || 0),
      autoApplicationsSent: Math.max(
        Number(appStats?.auto_sent_apps || 0),
        autoApplyRunSent + campaignRunSent
      ),
      cvsCreated: totalCvsCreated,
      aiUsageCount: aiUsageTotal,
      interviewSessionsCount: interviewSessionsTotal,
    },
  };
}

export function listFilteredAuditLogs(filters?: {
  action?: string;
  actorEmail?: string;
  targetId?: string;
  targetType?: string;
  limit?: number;
}): AuditLogRecord[] {
  const db = getEngineDb();
  const clauses: string[] = [];
  const params: any[] = [];

  if (filters?.action && filters.action.trim() && filters.action !== 'all') {
    clauses.push('LOWER(action) LIKE ?');
    params.push(`%${filters.action.trim().toLowerCase()}%`);
  }
  if (filters?.actorEmail && filters.actorEmail.trim()) {
    clauses.push('LOWER(actor_email) LIKE ?');
    params.push(`%${filters.actorEmail.trim().toLowerCase()}%`);
  }
  if (filters?.targetId && filters.targetId.trim()) {
    clauses.push('LOWER(target_id) LIKE ?');
    params.push(`%${filters.targetId.trim().toLowerCase()}%`);
  }
  if (filters?.targetType && filters.targetType.trim() && filters.targetType !== 'all') {
    clauses.push('target_type = ?');
    params.push(clampStr(filters.targetType, 60));
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(250, Math.max(1, Number(filters?.limit || 100)));

  const rows = db
    .prepare(`SELECT * FROM audit_logs ${where} ORDER BY created_at DESC LIMIT ?`)
    .all(...params, limit) as Array<Record<string, any>>;

  return rows.map((r) => ({
    id: String(r.id),
    actorUid: String(r.actor_uid || ''),
    actorEmail: String(r.actor_email || ''),
    actorRole: String(r.actor_role || ''),
    action: String(r.action || ''),
    targetType: String(r.target_type || ''),
    targetId: String(r.target_id || ''),
    details: safeJsonParse(r.details_json, {}),
    oldValue: r.old_value_json ? safeJsonParse(r.old_value_json, null) : null,
    newValue: r.new_value_json ? safeJsonParse(r.new_value_json, null) : null,
    ipAddress: String(r.ip_address || ''),
    createdAt: String(r.created_at || ''),
  }));
}

// =============================================================================
// SUPER ADMIN STEP-UP 2FA (CRYPTOGRAPHIC 6-DIGIT EMAIL OTP + SIGNED SESSION)
// =============================================================================

export const ADMIN_STEPUP_COOKIE_NAME = 'jf_admin_stepup';
const ADMIN_STEPUP_TTL_SECONDS = 4 * 60 * 60; // 4 hours
const ADMIN_OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
let ephemeralAdminStepUpSecret = '';

function getAdminStepUpSecret(): string {
  const configured =
    (process.env.ADMIN_STEPUP_SECRET || process.env.AUTH_SESSION_SECRET || process.env.SESSION_SECRET || '').trim();
  if (configured.length >= 24) return configured;
  if (!ephemeralAdminStepUpSecret) {
    ephemeralAdminStepUpSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralAdminStepUpSecret;
}

function hashStepUpOtp(code: string, salt: string): string {
  return crypto.scryptSync(code, salt, 32).toString('hex');
}

export function createAdminStepUpOtp(uid: string, email: string): {
  code: string;
  expiresAt: string;
} {
  const db = getEngineDb();
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + ADMIN_OTP_TTL_MS).toISOString();
  const cleanEmail = email.trim().toLowerCase();
  const code = String(crypto.randomInt(100000, 1000000));
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashStepUpOtp(code, salt);
  const id = `otp_${crypto.randomBytes(10).toString('hex')}`;

  // Invalidate any previous unconsumed codes for this admin
  db.prepare(
    `UPDATE admin_stepup_codes SET consumed_at = ? WHERE uid = ? AND consumed_at IS NULL`
  ).run(nowIso, uid);

  db.prepare(
    `INSERT INTO admin_stepup_codes (
      id, uid, email, code_hash, code_salt, expires_at, attempts, max_attempts, consumed_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0, 5, NULL, ?)`
  ).run(id, uid, cleanEmail, hash, salt, expiresAt, nowIso);

  return { code, expiresAt };
}

export function verifyAdminStepUpOtp(
  uid: string,
  email: string,
  rawCode: string
): { ok: boolean; error?: string; remainingAttempts?: number } {
  const db = getEngineDb();
  const cleanCode = String(rawCode || '').replace(/\D/g, '');
  if (cleanCode.length !== 6) {
    return { ok: false, error: 'Le code 2FA doit contenir exactement 6 chiffres.' };
  }

  const cleanEmail = email.trim().toLowerCase();
  const row = db
    .prepare(
      `SELECT * FROM admin_stepup_codes
       WHERE uid = ? AND LOWER(email) = ? AND consumed_at IS NULL
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(uid, cleanEmail) as Record<string, any> | undefined;

  if (!row) {
    return { ok: false, error: 'Aucun code 2FA actif. Demandez un nouveau code par e-mail.' };
  }

  const nowIso = new Date().toISOString();
  if (Date.parse(String(row.expires_at)) < Date.now()) {
    db.prepare('UPDATE admin_stepup_codes SET consumed_at = ? WHERE id = ?').run(nowIso, row.id);
    return { ok: false, error: 'Ce code 2FA a expiré. Demandez un nouveau code.' };
  }

  const attempts = Number(row.attempts || 0);
  const maxAttempts = Number(row.max_attempts || 5);
  if (attempts >= maxAttempts) {
    db.prepare('UPDATE admin_stepup_codes SET consumed_at = ? WHERE id = ?').run(nowIso, row.id);
    return { ok: false, error: 'Trop de tentatives échouées. Demandez un nouveau code 2FA.' };
  }

  const expectedHex = String(row.code_hash || '');
  const actualHex = hashStepUpOtp(cleanCode, String(row.code_salt || ''));
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf = Buffer.from(actualHex, 'hex');

  const match =
    expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

  if (!match) {
    const nextAttempts = attempts + 1;
    db.prepare('UPDATE admin_stepup_codes SET attempts = ? WHERE id = ?').run(nextAttempts, row.id);
    const remaining = Math.max(0, maxAttempts - nextAttempts);
    if (remaining === 0) {
      db.prepare('UPDATE admin_stepup_codes SET consumed_at = ? WHERE id = ?').run(nowIso, row.id);
    }
    return {
      ok: false,
      error: `Code 2FA incorrect.${remaining > 0 ? ` (${remaining} tentative(s) restante(s))` : ' Code verrouillé.'}`,
      remainingAttempts: remaining,
    };
  }

  db.prepare('UPDATE admin_stepup_codes SET consumed_at = ? WHERE id = ?').run(nowIso, row.id);
  return { ok: true };
}

export function issueAdminStepUpToken(uid: string, email: string): {
  token: string;
  expiresAt: string;
  maxAgeSeconds: number;
} {
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + ADMIN_STEPUP_TTL_SECONDS;
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JF-ADMIN-2FA' })).toString('base64url');
  const payloadB64 = Buffer.from(
    JSON.stringify({ sub: uid, email: email.trim().toLowerCase(), iat: nowSec, exp: expSec })
  ).toString('base64url');
  const signingInput = `${headerB64}.${payloadB64}`;
  const sigB64 = crypto
    .createHmac('sha256', getAdminStepUpSecret())
    .update(signingInput)
    .digest('base64url');
  return {
    token: `${signingInput}.${sigB64}`,
    expiresAt: new Date(expSec * 1000).toISOString(),
    maxAgeSeconds: ADMIN_STEPUP_TTL_SECONDS,
  };
}

export function verifyAdminStepUpToken(
  token: string | undefined,
  expectedUid: string,
  expectedEmail: string
): { valid: boolean; expiresAt: string | null } {
  if (!token || token.length > 2048) return { valid: false, expiresAt: null };
  const parts = token.split('.');
  if (parts.length !== 3) return { valid: false, expiresAt: null };
  try {
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf-8')) as {
      alg?: string;
      typ?: string;
    };
    if (header.alg !== 'HS256' || header.typ !== 'JF-ADMIN-2FA') {
      return { valid: false, expiresAt: null };
    }
    const signingInput = `${headerB64}.${payloadB64}`;
    const expectedSig = crypto
      .createHmac('sha256', getAdminStepUpSecret())
      .update(signingInput)
      .digest();
    const providedSig = Buffer.from(sigB64, 'base64url');
    if (expectedSig.length !== providedSig.length || !crypto.timingSafeEqual(expectedSig, providedSig)) {
      return { valid: false, expiresAt: null };
    }
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as {
      sub?: string;
      email?: string;
      exp?: number;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      !payload.sub ||
      !payload.email ||
      !payload.exp ||
      payload.exp <= nowSec ||
      payload.sub !== expectedUid ||
      payload.email !== expectedEmail.trim().toLowerCase()
    ) {
      return { valid: false, expiresAt: null };
    }
    return { valid: true, expiresAt: new Date(payload.exp * 1000).toISOString() };
  } catch {
    return { valid: false, expiresAt: null };
  }
}
