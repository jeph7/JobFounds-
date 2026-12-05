import assert from 'node:assert/strict';
import http from 'node:http';
import { createJobfoundsExpressApp } from '../server';
import {
  closeEngineDb,
  createAuthUserRecord,
  markAuthUserEmailVerified,
} from '../serverEngineDb';
import {
  createPasswordCredentials,
  issueAppSessionToken,
} from '../serverAuthEngine';
import { getUserEntitlements } from '../serverBillingEngine';
import { createAdminStepUpOtp } from '../serverSuperAdminDb';
import { PRIMARY_SUPER_ADMIN_EMAIL } from '../serverSecurity';

async function apiJson(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = {
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.headers || {}),
  };
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

async function run() {
  const app = createJobfoundsExpressApp({
    startWorker: false,
    seedStarterTargets: false,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address === 'object', 'Failed to bind ephemeral port');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // 1. Seed 3 real verified accounts in isolated test DB
    const creds = createPasswordCredentials('SuperSecurePass!2026');
    const superAdminRec = markAuthUserEmailVerified(
      createAuthUserRecord({
        email: PRIMARY_SUPER_ADMIN_EMAIL,
        fullName: 'Jeph Guerrier',
        passwordHash: creds.passwordHash,
        passwordSalt: creds.passwordSalt,
        accountRole: 'candidate',
      }).uid
    )!;
    const regularUserRec = markAuthUserEmailVerified(
      createAuthUserRecord({
        email: 'candidate.test@jobfounds.test',
        fullName: 'Alice Martin',
        passwordHash: creds.passwordHash,
        passwordSalt: creds.passwordSalt,
        accountRole: 'candidate',
      }).uid
    )!;
    const secondaryAdminRec = markAuthUserEmailVerified(
      createAuthUserRecord({
        email: 'ops.moderator@jobfounds.test',
        fullName: 'Marc Support',
        passwordHash: creds.passwordHash,
        passwordSalt: creds.passwordSalt,
        accountRole: 'candidate',
      }).uid
    )!;

    const superToken = issueAppSessionToken(superAdminRec);
    const userToken = issueAppSessionToken(regularUserRec);
    const secondaryToken = issueAppSessionToken(secondaryAdminRec);

    // 2. Unauthenticated access blocked (401)
    const unauthOverview = await apiJson(baseUrl, '/api/super-admin/overview');
    assert.equal(unauthOverview.status, 401, 'Unauthenticated /overview must return 401');

    // 3. Regular user cannot access any Super Admin route or escalate privileges (403)
    for (const [method, path, body] of [
      ['GET', '/api/super-admin/me', undefined],
      ['GET', '/api/super-admin/overview', undefined],
      ['GET', '/api/super-admin/users', undefined],
      [
        'POST',
        '/api/super-admin/admins',
        { email: 'candidate.test@jobfounds.test', role: 'SUPER_ADMIN', permissions: ['admins.manage'] },
      ],
      [
        'POST',
        '/api/super-admin/subscriptions/grant',
        { userId: regularUserRec.uid, planId: 'candidate_premium', reason: 'Self grant attempt' },
      ],
    ] as const) {
      const res = await apiJson(baseUrl, path, { method, token: userToken, body });
      assert.equal(res.status, 403, `Regular user ${method} ${path} must return 403`);
    }

    // 4. Primary Super Admin identity verification
    const meRes = await apiJson(baseUrl, '/api/super-admin/me', { token: superToken });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.email, 'guerrierjeph0@gmail.com');
    assert.equal(meRes.data.role, 'SUPER_ADMIN');
    assert.equal(meRes.data.isPrimarySuperAdmin, true);
    assert(meRes.data.permissions.length >= 14);

    // 5. Primary Super Admin cannot be suspended or revoked
    const suspendSuperRes = await apiJson(
      baseUrl,
      `/api/super-admin/users/${superAdminRec.uid}`,
      {
        method: 'PATCH',
        token: superToken,
        body: { moderationStatus: 'suspended', moderationNote: 'Attempt' },
      }
    );
    assert.equal(suspendSuperRes.status, 400, 'Primary Super Admin cannot be suspended');

    const revokeSuperRes = await apiJson(
      baseUrl,
      `/api/super-admin/admins/${encodeURIComponent(PRIMARY_SUPER_ADMIN_EMAIL)}`,
      { method: 'DELETE', token: superToken }
    );
    assert.equal(revokeSuperRes.status, 403, 'Primary Super Admin cannot be revoked');

    // 6. Grant complimentary Premium subscription (NO fake Stripe transaction!)
    const grantRes = await apiJson(baseUrl, '/api/super-admin/subscriptions/grant', {
      method: 'POST',
      token: superToken,
      body: {
        userId: regularUserRec.uid,
        planId: 'candidate_premium',
        billingSource: 'admin_granted',
        durationDays: 45,
        reason: 'Partenariat universitaire vérifié',
      },
    });
    assert.equal(grantRes.status, 200, `Grant failed: ${JSON.stringify(grantRes.data)}`);
    assert.equal(grantRes.data.subscription.planId, 'candidate_premium');
    assert.equal(grantRes.data.subscription.billingSource, 'admin_granted');
    assert.equal(grantRes.data.subscription.grantedBy, 'guerrierjeph0@gmail.com');

    const regularAuthUser = {
      uid: regularUserRec.uid,
      email: regularUserRec.email,
      emailVerified: true,
    };

    // Immediate server-side entitlement enforcement
    const entAfterGrant = getUserEntitlements(regularAuthUser);
    assert.equal(entAfterGrant.effectivePlanId, 'candidate_premium');
    assert.equal(entAfterGrant.isPremium, true);
    assert.equal(entAfterGrant.billingSource, 'admin_granted');
    assert.equal(entAfterGrant.isComplimentary, true);
    assert.equal(entAfterGrant.canUseAutoApply, true);

    // Verify ZERO fake Stripe transactions and ZERO revenue inflation
    const paymentsRes = await apiJson(baseUrl, '/api/super-admin/payments', {
      token: superToken,
    });
    assert.equal(paymentsRes.status, 200);
    assert.equal(paymentsRes.data.stats.realNetRevenueCents, 0);
    assert.equal(paymentsRes.data.stats.totalTransactionsCount, 0);
    assert.equal(paymentsRes.data.transactions.length, 0);

    // 7. Extend (+15d), Suspend, Reactivate, Custom Quotas, Revoke
    const extendRes = await apiJson(
      baseUrl,
      `/api/super-admin/subscriptions/${regularUserRec.uid}`,
      {
        method: 'PATCH',
        token: superToken,
        body: { operation: 'extend', deltaDays: 15, reason: 'Prolongation test' },
      }
    );
    assert.equal(extendRes.status, 200);

    const suspendSubRes = await apiJson(
      baseUrl,
      `/api/super-admin/subscriptions/${regularUserRec.uid}`,
      {
        method: 'PATCH',
        token: superToken,
        body: { operation: 'suspend', reason: 'Vérification temporaire' },
      }
    );
    assert.equal(suspendSubRes.status, 200);
    const entSuspended = getUserEntitlements(regularAuthUser);
    assert.equal(entSuspended.effectivePlanId, 'free', 'Suspended sub must immediately drop to free');
    assert.equal(entSuspended.isPremium, false);

    const reactivateSubRes = await apiJson(
      baseUrl,
      `/api/super-admin/subscriptions/${regularUserRec.uid}`,
      {
        method: 'PATCH',
        token: superToken,
        body: { operation: 'reactivate', reason: 'Vérification terminée' },
      }
    );
    assert.equal(reactivateSubRes.status, 200);
    assert.equal(getUserEntitlements(regularAuthUser).isPremium, true);

    const customQuotaRes = await apiJson(
      baseUrl,
      `/api/super-admin/subscriptions/${regularUserRec.uid}`,
      {
        method: 'PATCH',
        token: superToken,
        body: {
          operation: 'update_quotas',
          customQuotas: { monthlyAutoApplications: 333, allowSalaryAnalysis: false },
          reason: 'Quota personnalisé VIP',
        },
      }
    );
    assert.equal(customQuotaRes.status, 200);
    const entCustom = getUserEntitlements(regularAuthUser);
    assert.equal(entCustom.quotas?.monthlyAutoLimit, 333);
    assert.equal(entCustom.canUseSalaryAnalysis, false);

    const revokeSubRes = await apiJson(
      baseUrl,
      `/api/super-admin/subscriptions/${regularUserRec.uid}`,
      {
        method: 'PATCH',
        token: superToken,
        body: { operation: 'revoke', reason: 'Fin du programme' },
      }
    );
    assert.equal(revokeSubRes.status, 200);
    const entRevoked = getUserEntitlements(regularAuthUser);
    assert.equal(entRevoked.effectivePlanId, 'free');
    assert.equal(entRevoked.isPremium, false);

    // 8. Centralized plan quota update immediately applied server-side
    const quotaUpdateRes = await apiJson(baseUrl, '/api/super-admin/quotas/free', {
      method: 'PUT',
      token: superToken,
      body: {
        monthlyManualApplications: 12,
        allowSalaryAnalysis: true,
        allowAtsOptimization: true,
      },
    });
    assert.equal(quotaUpdateRes.status, 200);
    const entFreeUpdated = getUserEntitlements(regularAuthUser);
    assert.equal(entFreeUpdated.quotas?.monthlyManualLimit, 12);
    assert.equal(entFreeUpdated.canUseSalaryAnalysis, true);
    assert.equal(entFreeUpdated.canUseAtsOptimization, true);

    // 9. Secondary admin with granular permissions (users.read only)
    const addSecAdminRes = await apiJson(baseUrl, '/api/super-admin/admins', {
      method: 'POST',
      token: superToken,
      body: {
        email: secondaryAdminRec.email,
        role: 'ADMIN',
        permissions: ['users.read'],
        note: 'Support lecture seule',
      },
    });
    assert.equal(addSecAdminRes.status, 201);

    const secReadUsers = await apiJson(baseUrl, '/api/super-admin/users', {
      token: secondaryToken,
    });
    assert.equal(secReadUsers.status, 200, 'Secondary admin with users.read must read users');

    const secGrantSub = await apiJson(baseUrl, '/api/super-admin/subscriptions/grant', {
      method: 'POST',
      token: secondaryToken,
      body: { userId: regularUserRec.uid, planId: 'candidate_starter', reason: 'Unauthorized' },
    });
    assert.equal(secGrantSub.status, 403, 'Secondary admin without subscriptions.manage must get 403');

    const secManageAdmins = await apiJson(baseUrl, '/api/super-admin/admins', {
      method: 'POST',
      token: secondaryToken,
      body: { email: 'hacker@test.com', role: 'SUPER_ADMIN', permissions: ['admins.manage'] },
    });
    assert.equal(secManageAdmins.status, 403, 'Secondary admin cannot manage admins');

    // 10. Account suspension immediately blocks user API access, reactivation restores it
    const suspendUserRes = await apiJson(
      baseUrl,
      `/api/super-admin/users/${regularUserRec.uid}`,
      {
        method: 'PATCH',
        token: superToken,
        body: { moderationStatus: 'suspended', moderationNote: 'Audit sécurité' },
      }
    );
    assert.equal(suspendUserRes.status, 200);

    const blockedMeRes = await apiJson(baseUrl, '/api/auth/me', { token: userToken });
    assert(
      blockedMeRes.status === 401 || blockedMeRes.status === 403,
      `Suspended user must be blocked on /api/auth/me (got ${blockedMeRes.status})`
    );

    const reactivateUserRes = await apiJson(
      baseUrl,
      `/api/super-admin/users/${regularUserRec.uid}`,
      {
        method: 'PATCH',
        token: superToken,
        body: { moderationStatus: 'approved', moderationNote: 'Compte réactivé' },
      }
    );
    assert.equal(reactivateUserRes.status, 200);

    const restoredMeRes = await apiJson(baseUrl, '/api/auth/me', {
      token: userToken,
      headers: {
        'cf-ipcountry': 'FR',
        'x-vercel-ip-city': 'Paris',
        'x-vercel-ip-country-region': 'Ile-de-France',
        'x-vercel-ip-timezone': 'Europe/Paris',
      },
    });
    assert.equal(restoredMeRes.status, 200);

    // 11. Explicit-consent GPS opt-in & revocation/erasure + Geo analytics
    const gpsSaveRes = await apiJson(baseUrl, '/api/auth/geo-consent', {
      method: 'POST',
      token: userToken,
      body: {
        consentGranted: true,
        lat: 48.8566,
        lng: 2.3522,
        accuracyM: 25,
      },
    });
    assert.equal(gpsSaveRes.status, 200);
    assert.equal(gpsSaveRes.data.gpsConsentGranted, true);

    const geoAdminRes = await apiJson(baseUrl, '/api/super-admin/geo', { token: superToken });
    assert.equal(geoAdminRes.status, 200);
    assert.equal(geoAdminRes.data.withConsentedGpsCount, 1);
    const aliceGeo = geoAdminRes.data.users.find(
      (r: any) => r.uid === regularUserRec.uid
    );
    assert(aliceGeo, 'Expected geo record for Alice');
    assert.equal(aliceGeo.gpsConsentGranted, true);
    assert.equal(Math.round(aliceGeo.gpsLat * 100) / 100, 48.86);

    // Revoke GPS consent -> coordinates must be erased
    const gpsRevokeRes = await apiJson(baseUrl, '/api/auth/geo-consent', {
      method: 'POST',
      token: userToken,
      body: { consentGranted: false },
    });
    assert.equal(gpsRevokeRes.status, 200);
    assert.equal(gpsRevokeRes.data.gpsConsentGranted, false);

    const geoAfterRevoke = await apiJson(baseUrl, '/api/super-admin/geo', { token: superToken });
    assert.equal(geoAfterRevoke.data.withConsentedGpsCount, 0);
    const aliceGeoAfter = geoAfterRevoke.data.users.find(
      (r: any) => r.uid === regularUserRec.uid
    );
    assert.equal(aliceGeoAfter.gpsLat, null);
    assert.equal(aliceGeoAfter.gpsLng, null);

    // 12. Audit log captures actor, action, oldValue, newValue, IP
    const auditRes = await apiJson(baseUrl, '/api/super-admin/audit-logs?limit=50', {
      token: superToken,
    });
    assert.equal(auditRes.status, 200);
    const actions = new Set(auditRes.data.logs.map((l: any) => l.action));
    for (const expected of [
      'admin_grant_subscription',
      'admin_subscription_extend',
      'admin_subscription_suspend',
      'admin_subscription_reactivate',
      'admin_subscription_update_quotas',
      'admin_subscription_revoke',
      'super_admin_update_plan_quotas',
      'super_admin_grant_admin_role',
      'admin_user_suspended',
      'admin_user_approved',
    ]) {
      assert(actions.has(expected), `Missing audit log action: ${expected}`);
    }
    const grantAudit = auditRes.data.logs.find(
      (l: any) => l.action === 'admin_grant_subscription'
    );
    assert.equal(grantAudit.actorEmail, 'guerrierjeph0@gmail.com');
    assert(grantAudit.newValue && grantAudit.newValue.billingSource === 'admin_granted');

    // 13. Overview KPIs & all remaining Super Admin read/write endpoints
    const overviewRes = await apiJson(baseUrl, '/api/super-admin/overview', { token: superToken });
    assert.equal(overviewRes.status, 200, `Overview failed: ${JSON.stringify(overviewRes.data)}`);
    assert.equal(overviewRes.data.users.total, 3);
    assert.equal(overviewRes.data.payments.realNetRevenueCents, 0);

    const dossierRes = await apiJson(
      baseUrl,
      `/api/super-admin/users/${regularUserRec.uid}`,
      { token: superToken }
    );
    assert.equal(dossierRes.status, 200);
    assert.equal(dossierRes.data.user.email, regularUserRec.email);

    const campaignsRes = await apiJson(baseUrl, '/api/super-admin/campaigns', { token: superToken });
    assert.equal(campaignsRes.status, 200);

    const appsRes = await apiJson(baseUrl, '/api/super-admin/applications', { token: superToken });
    assert.equal(appsRes.status, 200);

    const settingsGetRes = await apiJson(baseUrl, '/api/super-admin/settings', { token: superToken });
    assert.equal(settingsGetRes.status, 200);

    const settingsPutRes = await apiJson(baseUrl, '/api/super-admin/settings', {
      method: 'PUT',
      token: superToken,
      body: { announcementBanner: 'Maintenance test', allowNewSignups: true },
    });
    assert.equal(settingsPutRes.status, 200);
    assert.equal(settingsPutRes.data.settings.announcementBanner, 'Maintenance test');

    // 14. Feature toggles genuinely enforced on live HTTP routes
    const disableFeaturesRes = await apiJson(baseUrl, '/api/super-admin/quotas/free', {
      method: 'PUT',
      token: superToken,
      body: {
        allowAtsOptimization: false,
        allowInterviewCoach: false,
        allowSalaryAnalysis: false,
        allowAdvancedSearch: false,
      },
    });
    assert.equal(disableFeaturesRes.status, 200);

    const atsBlocked = await apiJson(baseUrl, '/api/cv/offer-match', {
      method: 'POST',
      token: userToken,
      body: { cvData: {}, offerText: 'Engineer' },
    });
    assert.equal(atsBlocked.status, 403, 'ATS offer-match must be blocked when allowAtsOptimization=false');

    const interviewBlocked = await apiJson(baseUrl, '/api/interview/simulate', {
      method: 'POST',
      token: userToken,
      body: { role: 'Engineer' },
    });
    assert.equal(interviewBlocked.status, 403, 'Interview simulate must be blocked when allowInterviewCoach=false');

    const searchBlocked = await apiJson(baseUrl, '/api/jobs/search', {
      method: 'POST',
      token: userToken,
      body: { query: 'Engineer' },
    });
    assert.equal(searchBlocked.status, 403, 'Job search must be blocked when allowAdvancedSearch=false');

    const salaryBlocked = await apiJson(baseUrl, '/api/career/assist', {
      method: 'POST',
      token: userToken,
      body: { mode: 'salary_visa', payload: { role: 'Engineer', destinationCountry: 'France' } },
    });
    assert.equal(salaryBlocked.status, 403, 'Salary analysis must be blocked when allowSalaryAnalysis=false');

    // Global AI kill switch blocks non-admin AI routes with 503
    await apiJson(baseUrl, '/api/super-admin/settings', {
      method: 'PUT',
      token: superToken,
      body: { enableAiFeaturesGlobally: false },
    });
    const aiDisabledRes = await apiJson(baseUrl, '/api/interview/report', {
      method: 'POST',
      token: userToken,
      body: {},
    });
    assert.equal(aiDisabledRes.status, 503, 'Global AI kill switch must return 503');

    // 15. Global maintenanceMode blocks regular users (503) while keeping Super Admin & public status open
    await apiJson(baseUrl, '/api/super-admin/settings', {
      method: 'PUT',
      token: superToken,
      body: { maintenanceMode: true, announcementBanner: 'Mise à jour planifiée' },
    });
    const publicStatusRes = await apiJson(baseUrl, '/api/platform/public-status');
    assert.equal(publicStatusRes.status, 200);
    assert.equal(publicStatusRes.data.maintenanceMode, true);
    assert.equal(publicStatusRes.data.announcementBanner, 'Mise à jour planifiée');

    const userDuringMaint = await apiJson(baseUrl, '/api/campaigns', { token: userToken });
    assert.equal(userDuringMaint.status, 503, 'Regular user must get 503 during maintenanceMode');

    const adminDuringMaint = await apiJson(baseUrl, '/api/super-admin/overview', { token: superToken });
    assert.equal(adminDuringMaint.status, 200, 'Super Admin must keep full access during maintenanceMode');

    // Restore maintenanceMode & AI switch
    await apiJson(baseUrl, '/api/super-admin/settings', {
      method: 'PUT',
      token: superToken,
      body: { maintenanceMode: false, enableAiFeaturesGlobally: true },
    });

    // 16. Super Admin Step-Up 2FA OTP verification + anti-lockout + 428 enforcement
    const lockoutAttempt = await apiJson(baseUrl, '/api/super-admin/settings', {
      method: 'PUT',
      token: superToken,
      body: { requireAdminStepUp2fa: true },
    });
    assert.equal(lockoutAttempt.status, 400, 'Enabling 2FA without prior step-up must be blocked (anti-lockout)');

    const otp = createAdminStepUpOtp(superAdminRec.uid, superAdminRec.email);
    const wrongOtpRes = await apiJson(baseUrl, '/api/super-admin/security/verify-code', {
      method: 'POST',
      token: superToken,
      body: { code: '000000' === otp.code ? '999999' : '000000' },
    });
    assert.equal(wrongOtpRes.status, 400, 'Wrong 2FA OTP must fail');

    const rightOtpRes = await apiJson(baseUrl, '/api/super-admin/security/verify-code', {
      method: 'POST',
      token: superToken,
      body: { code: otp.code },
    });
    assert.equal(rightOtpRes.status, 200);
    assert.equal(rightOtpRes.data.stepUpVerified, true);
    const stepUpToken = String(rightOtpRes.data.stepUpToken);
    assert(stepUpToken.length > 20);

    // Enable mandatory 2FA with verified step-up token
    const enable2faRes = await apiJson(baseUrl, '/api/super-admin/settings', {
      method: 'PUT',
      token: superToken,
      headers: { 'X-Admin-StepUp-Token': stepUpToken },
      body: { requireAdminStepUp2fa: true },
    });
    assert.equal(enable2faRes.status, 200);

    // Mutating admin action WITHOUT step-up token must return 428
    const blockedWithout2fa = await apiJson(baseUrl, '/api/super-admin/settings', {
      method: 'PUT',
      token: superToken,
      body: { announcementBanner: 'Blocked' },
    });
    assert.equal(blockedWithout2fa.status, 428, 'Mutating admin route without 2FA must return 428');

    // Same action WITH step-up token succeeds
    const allowedWith2fa = await apiJson(baseUrl, '/api/super-admin/settings', {
      method: 'PUT',
      token: superToken,
      headers: { 'X-Admin-StepUp-Token': stepUpToken },
      body: { announcementBanner: 'Allowed with 2FA', requireAdminStepUp2fa: false },
    });
    assert.equal(allowedWith2fa.status, 200);

    // 17. Stripe sync endpoint honestly refuses when STRIPE_SECRET_KEY is not configured (no fake data)
    const savedStripeKey = process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_SECRET_KEY;
    const syncStripeRes = await apiJson(baseUrl, '/api/super-admin/payments/sync-stripe', {
      method: 'POST',
      token: superToken,
      body: { limit: 10 },
    });
    if (savedStripeKey) process.env.STRIPE_SECRET_KEY = savedStripeKey;
    assert.equal(syncStripeRes.status, 503, 'Stripe sync without key must return 503');
    assert.equal(syncStripeRes.data.configured, false);

    console.log('ALL 17 SUPER ADMIN END-TO-END SECURITY & FUNCTIONAL TESTS PASSED!');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeEngineDb();
  }
}

run().catch((err) => {
  console.error('SUPER ADMIN TEST FAILED:', err);
  process.exit(1);
});
