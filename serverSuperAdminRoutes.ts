import express from 'express';
import {
  type BillingPlanId,
  type BillingSource,
  createPromoCodeAdmin,
  getAllPlanQuotaConfigs,
  getEngineDb,
  getPlanQuotaConfig,
  getSiteVisitorsAnalyticsForAdmin,
  grantAdminRoleByEmail,
  listAdminRoleRecords,
  listAllSubmissionsForAdmin,
  listPromoCodes,
  normalizeBillingPlanId,
  normalizeBillingSource,
  revokeAdminRoleByEmail,
  togglePromoCodeActiveAdmin,
  updatePlanQuotaConfig,
  writeAuditLog,
} from './serverEngineDb.ts';
import {
  ADMIN_STEPUP_COOKIE_NAME,
  createAdminStepUpOtp,
  getGeoAnalyticsForAdmin,
  getPlatformSettings,
  getRealStripePaymentStats,
  getSuperAdminDashboardOverview,
  getSuperAdminUserDossier,
  grantComplimentarySubscriptionAdmin,
  issueAdminStepUpToken,
  listAllSubscriptionsForAdmin,
  listFilteredAuditLogs,
  listRealStripeTransactions,
  listSuperAdminUsers,
  modifySubscriptionAdmin,
  resolveUserIdentityForAdmin,
  sanitizeCustomQuotas,
  updatePlatformSettings,
  updateSuperAdminUserAccount,
  verifyAdminStepUpOtp,
  verifyAdminStepUpToken,
} from './serverSuperAdminDb.ts';
import {
  ALL_ADMIN_PERMISSIONS,
  type AdminPermission,
  type AuthedRequest,
  PRIMARY_SUPER_ADMIN_EMAIL,
  clampStr,
  createRateLimiter,
  extractClientIp,
  hasAdminPermission,
  parseCookieValue,
  requireAdminAuth,
  requireAdminPermission,
  requireSuperAdminAuth,
  resolveAdminAccess,
} from './serverSecurity.ts';
import { syncRealStripeTransactionsFromApi } from './serverBillingEngine.ts';
import { getResendFromEmail } from './serverApplicationEngine.ts';

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

export function createSuperAdminRouter(): express.Router {
  const router = express.Router();

  const superAdminLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    maxAuthenticated: 300,
    maxGuest: 10,
    bucketPrefix: 'super_admin',
  });

  router.use(superAdminLimiter);

  // Prevent browser/proxy caching of any sensitive admin response
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    next();
  });

  const otpSendLimiter = createRateLimiter({
    windowMs: 10 * 60_000,
    maxAuthenticated: 5,
    maxGuest: 2,
    bucketPrefix: 'super_admin_otp_send',
  });

  const otpVerifyLimiter = createRateLimiter({
    windowMs: 10 * 60_000,
    maxAuthenticated: 12,
    maxGuest: 4,
    bucketPrefix: 'super_admin_otp_verify',
  });

  function isEmailDeliveryConfigured(): boolean {
    return Boolean((process.env.RESEND_API_KEY || '').trim() && getResendFromEmail());
  }

  function readAdminStepUpStatus(req: AuthedRequest): { valid: boolean; expiresAt: string | null } {
    if (!req.authUser?.uid || !req.authUser?.email) {
      return { valid: false, expiresAt: null };
    }
    const headerToken = clampStr(req.headers['x-admin-stepup-token'], 2048);
    const cookieToken = parseCookieValue(req.headers.cookie, ADMIN_STEPUP_COOKIE_NAME);
    return verifyAdminStepUpToken(
      headerToken || cookieToken,
      req.authUser.uid,
      req.authUser.email
    );
  }

  function setAdminStepUpCookie(req: express.Request, res: express.Response, token: string, maxAgeSec: number) {
    const isSecure =
      req.secure ||
      req.headers['x-forwarded-proto'] === 'https' ||
      process.env.NODE_ENV === 'production';
    const parts = [
      `${ADMIN_STEPUP_COOKIE_NAME}=${encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${maxAgeSec}`,
    ];
    if (isSecure) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  function clearAdminStepUpCookie(req: express.Request, res: express.Response) {
    const isSecure =
      req.secure ||
      req.headers['x-forwarded-proto'] === 'https' ||
      process.env.NODE_ENV === 'production';
    const parts = [
      `${ADMIN_STEPUP_COOKIE_NAME}=`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      'Max-Age=0',
    ];
    if (isSecure) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  // Enforce 2FA step-up verification on all mutating /api/super-admin/* requests when enabled in global settings
  router.use((req: AuthedRequest, res, next) => {
    const method = req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      next();
      return;
    }
    if ((req.path || '').startsWith('/security/')) {
      next();
      return;
    }
    const settings = getPlatformSettings();
    if (!settings.requireAdminStepUp2fa) {
      next();
      return;
    }
    // Let standard requireAdminAuth handle unauthenticated/non-admin first
    if (!req.authUser?.uid || !resolveAdminAccess(req.authUser).isAdmin) {
      next();
      return;
    }
    const stepUp = readAdminStepUpStatus(req);
    if (!stepUp.valid) {
      res.status(428).json({
        error:
          'Vérification 2FA Super Admin requise pour exécuter cette action sensible. Demandez un code à 6 chiffres dans l’en-tête sécurité.',
        code: 'ADMIN_2FA_REQUIRED',
      });
      return;
    }
    next();
  });

  // 1. Verified current Super Admin / Admin identity & permissions
  router.get('/me', requireAdminAuth, (req: AuthedRequest, res) => {
    const access = resolveAdminAccess(req.authUser);
    const stepUp = readAdminStepUpStatus(req);
    const settings = getPlatformSettings();
    res.json({
      uid: req.authUser!.uid,
      email: req.authUser!.email,
      role: access.role,
      isAdmin: access.isAdmin,
      isSuperAdmin: access.isSuperAdmin,
      isPrimarySuperAdmin: access.isPrimarySuperAdmin,
      permissions: access.permissions,
      primarySuperAdminEmail: PRIMARY_SUPER_ADMIN_EMAIL,
      stepUp2fa: {
        verified: stepUp.valid,
        expiresAt: stepUp.expiresAt,
        requiredForSensitiveActions: settings.requireAdminStepUp2fa,
        emailDeliveryConfigured: isEmailDeliveryConfigured(),
      },
    });
  });

  // 1b. Super Admin Step-Up 2FA (6-digit email OTP + 4h signed HttpOnly session)
  router.get('/security/status', requireAdminAuth, (req: AuthedRequest, res) => {
    const stepUp = readAdminStepUpStatus(req);
    const settings = getPlatformSettings();
    res.json({
      stepUpVerified: stepUp.valid,
      expiresAt: stepUp.expiresAt,
      emailDeliveryConfigured: isEmailDeliveryConfigured(),
      requireStepUpForSensitiveActions: settings.requireAdminStepUp2fa,
      adminEmail: req.authUser!.email,
    });
  });

  router.post(
    '/security/send-code',
    requireAdminAuth,
    otpSendLimiter,
    async (req: AuthedRequest, res) => {
      try {
        const apiKey = (process.env.RESEND_API_KEY || '').trim();
        const fromEmail = getResendFromEmail();
        if (!apiKey || !fromEmail) {
          res.status(503).json({
            error:
              'Le service d’envoi d’e-mail (RESEND_API_KEY / RESEND_FROM_EMAIL) n’est pas configuré sur le serveur. Configurez Resend pour recevoir le code 2FA.',
            emailDeliveryConfigured: false,
          });
          return;
        }

        const adminEmail = req.authUser!.email;
        const access = resolveAdminAccess(req.authUser);
        const { code, expiresAt } = createAdminStepUpOtp(req.authUser!.uid, adminEmail);

        const html = `<!doctype html>
<html lang="fr">
  <body style="margin:0;padding:24px;background:#F4F8FC;font-family:Inter,Segoe UI,Arial,sans-serif;color:#06132F;">
    <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #D9E6F2;border-radius:14px;overflow:hidden;">
      <tr>
        <td style="background:#06132F;padding:20px 26px;color:#FFFFFF;">
          <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#A9D8F5;font-weight:700;">JOBFOUNDS · SUPER ADMINISTRATION</div>
          <div style="font-size:18px;font-weight:700;margin-top:6px;">Code de vérification 2FA</div>
        </td>
      </tr>
      <tr>
        <td style="padding:26px;">
          <p style="margin:0 0 14px;font-size:14px;line-height:1.5;color:#334155;">
            Une vérification renforcée (2FA) a été demandée pour accéder aux actions sensibles de l’espace Super Administration JOBFOUNDS.
          </p>
          <div style="margin:20px 0;padding:18px;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:10px;text-align:center;">
            <span style="font-family:monospace;font-size:32px;font-weight:700;letter-spacing:0.25em;color:#06132F;">${code}</span>
          </div>
          <p style="margin:0;font-size:12px;color:#64748B;">
            Ce code à usage unique expire dans 10 minutes. Si vous n’êtes pas à l’origine de cette demande, ignorez cet e-mail et vérifiez votre journal d’audit.
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

        const sendRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [adminEmail],
            subject: `${code} — Code de sécurité 2FA Super Admin JOBFOUNDS`,
            html,
          }),
        });

        if (!sendRes.ok) {
          const errText = await sendRes.text().catch(() => '');
          res.status(502).json({
            error: `Échec d’envoi de l’e-mail 2FA via Resend (HTTP ${sendRes.status}). ${errText.slice(0, 140)}`,
          });
          return;
        }

        writeAuditLog({
          actorUid: req.authUser!.uid,
          actorEmail: adminEmail,
          actorRole: access.role,
          action: 'super_admin_2fa_code_sent',
          targetType: 'admin_security',
          targetId: req.authUser!.uid,
          details: { expiresAt },
          ipAddress: extractClientIp(req),
        });

        const [localPart, domainPart] = adminEmail.split('@');
        const maskedEmail = `${(localPart || '').slice(0, 2)}***@${domainPart || ''}`;
        res.json({
          ok: true,
          sent: true,
          expiresAt,
          maskedEmail,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erreur lors de l’envoi du code 2FA.',
        });
      }
    }
  );

  router.post(
    '/security/verify-code',
    requireAdminAuth,
    otpVerifyLimiter,
    (req: AuthedRequest, res) => {
      try {
        const rawCode = clampStr(req.body?.code || '', 12);
        const adminEmail = req.authUser!.email;
        const access = resolveAdminAccess(req.authUser);
        const verification = verifyAdminStepUpOtp(req.authUser!.uid, adminEmail, rawCode);

        if (!verification.ok) {
          writeAuditLog({
            actorUid: req.authUser!.uid,
            actorEmail: adminEmail,
            actorRole: access.role,
            action: 'super_admin_2fa_failed',
            targetType: 'admin_security',
            targetId: req.authUser!.uid,
            details: { remainingAttempts: verification.remainingAttempts ?? null },
            ipAddress: extractClientIp(req),
          });
          res.status(400).json({
            error: verification.error || 'Code 2FA invalide.',
            remainingAttempts: verification.remainingAttempts,
          });
          return;
        }

        const issued = issueAdminStepUpToken(req.authUser!.uid, adminEmail);
        setAdminStepUpCookie(req, res, issued.token, issued.maxAgeSeconds);

        writeAuditLog({
          actorUid: req.authUser!.uid,
          actorEmail: adminEmail,
          actorRole: access.role,
          action: 'super_admin_2fa_verified',
          targetType: 'admin_security',
          targetId: req.authUser!.uid,
          details: { expiresAt: issued.expiresAt },
          ipAddress: extractClientIp(req),
        });

        res.json({
          ok: true,
          stepUpVerified: true,
          expiresAt: issued.expiresAt,
          stepUpToken: issued.token,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erreur vérification code 2FA.',
        });
      }
    }
  );

  router.post('/security/revoke', requireAdminAuth, (req: AuthedRequest, res) => {
    const access = resolveAdminAccess(req.authUser);
    clearAdminStepUpCookie(req, res);
    writeAuditLog({
      actorUid: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      actorRole: access.role,
      action: 'super_admin_2fa_revoked',
      targetType: 'admin_security',
      targetId: req.authUser!.uid,
      ipAddress: extractClientIp(req),
    });
    res.json({ ok: true, stepUpVerified: false });
  });

  // 2. Super Admin KPI Overview (real data only)
  router.get('/overview', requireAdminAuth, (_req: AuthedRequest, res) => {
    try {
      res.json(getSuperAdminDashboardOverview());
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur chargement tableau de bord Super Admin.',
      });
    }
  });

  // 3. Users directory (searchable by email, name, country, city, type, status, plan)
  router.get('/users', requireAdminPermission('users.read'), (req: AuthedRequest, res) => {
    try {
      const includeIp = hasAdminPermission(req.authUser, 'geo.ip_read');
      const users = listSuperAdminUsers({
        includeIp,
        query: typeof req.query.q === 'string' ? req.query.q : '',
        email: typeof req.query.email === 'string' ? req.query.email : '',
        name: typeof req.query.name === 'string' ? req.query.name : '',
        country: typeof req.query.country === 'string' ? req.query.country : '',
        city: typeof req.query.city === 'string' ? req.query.city : '',
        accountRole: typeof req.query.accountRole === 'string' ? req.query.accountRole : '',
        moderationStatus:
          typeof req.query.moderationStatus === 'string' ? req.query.moderationStatus : '',
        planId: typeof req.query.planId === 'string' ? req.query.planId : '',
      });
      res.json({ count: users.length, users });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur récupération utilisateurs.',
      });
    }
  });

  // 4. Full user dossier (profile, subscription, quotas, geo/IP, campaigns, applications, audit)
  router.get('/users/:uid', requireAdminPermission('users.read'), (req: AuthedRequest, res) => {
    try {
      const uid = clampStr(req.params.uid, 160);
      const includeIp = hasAdminPermission(req.authUser, 'geo.ip_read');
      const dossier = getSuperAdminUserDossier(uid, includeIp);
      if (!dossier) {
        res.status(404).json({ error: 'Utilisateur introuvable.' });
        return;
      }
      res.json(dossier);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur récupération dossier utilisateur.',
      });
    }
  });

  // 5. Update user profile / suspend / reactivate / deactivate
  router.patch('/users/:uid', requireAdminAuth, (req: AuthedRequest, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const isProfileEdit =
        body.fullName !== undefined ||
        body.accountRole !== undefined ||
        body.companyName !== undefined ||
        body.companyWebsite !== undefined ||
        body.lang !== undefined;
      const isModeration = body.moderationStatus !== undefined;

      if (isProfileEdit && !hasAdminPermission(req.authUser, 'users.write')) {
        res.status(403).json({ error: 'Permission users.write requise.', code: 'PERMISSION_DENIED' });
        return;
      }
      if (isModeration && !hasAdminPermission(req.authUser, 'users.moderate')) {
        res.status(403).json({ error: 'Permission users.moderate requise.', code: 'PERMISSION_DENIED' });
        return;
      }

      const access = resolveAdminAccess(req.authUser);
      const uid = clampStr(req.params.uid, 160);
      const result = updateSuperAdminUserAccount({
        uid,
        patch: {
          fullName: typeof body.fullName === 'string' ? body.fullName : undefined,
          accountRole:
            body.accountRole === 'candidate' || body.accountRole === 'recruiter'
              ? body.accountRole
              : undefined,
          companyName: typeof body.companyName === 'string' ? body.companyName : undefined,
          companyWebsite: typeof body.companyWebsite === 'string' ? body.companyWebsite : undefined,
          lang: typeof body.lang === 'string' ? body.lang : undefined,
          moderationStatus:
            typeof body.moderationStatus === 'string' ? (body.moderationStatus as any) : undefined,
          moderationNote: typeof body.moderationNote === 'string' ? body.moderationNote : undefined,
        },
        actor: {
          uid: req.authUser!.uid,
          email: req.authUser!.email,
          role: access.role,
          ipAddress: extractClientIp(req),
        },
      });

      if (!result.ok) {
        res.status(400).json({ error: result.error || 'Modification impossible.' });
        return;
      }
      res.json({ ok: true, dossier: result.dossier });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur modification utilisateur.',
      });
    }
  });

  // 6. List all subscriptions (with real status + paid vs complimentary separation)
  router.get(
    '/subscriptions',
    requireAdminPermission('subscriptions.read'),
    (req: AuthedRequest, res) => {
      try {
        const subscriptions = listAllSubscriptionsForAdmin({
          planId: typeof req.query.planId === 'string' ? req.query.planId : '',
          status: typeof req.query.status === 'string' ? req.query.status : '',
          source: typeof req.query.source === 'string' ? req.query.source : '',
          query: typeof req.query.q === 'string' ? req.query.q : '',
        });
        res.json({ count: subscriptions.length, subscriptions });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erreur chargement abonnements.',
        });
      }
    }
  );

  // 7. Grant a complimentary / promotional / manual-override subscription WITHOUT Stripe payment
  router.post(
    '/subscriptions/grant',
    requireAdminPermission('subscriptions.manage'),
    (req: AuthedRequest, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const identifier = clampStr(body.uid || body.userId || body.email || '', 200);
        const reason = clampStr(body.reason || '', 400);
        if (!identifier) {
          res.status(400).json({ error: 'Identifiant utilisateur ou adresse e-mail requis.' });
          return;
        }
        if (reason.length < 3) {
          res.status(400).json({
            error: 'Une justification (minimum 3 caractères) est obligatoire pour attribuer un abonnement.',
          });
          return;
        }

        const resolvedUser = resolveUserIdentityForAdmin(identifier);
        if (!resolvedUser) {
          res.status(404).json({
            error: `Aucun compte utilisateur trouvé pour « ${identifier} ».`,
          });
          return;
        }

        const planId: BillingPlanId = normalizeBillingPlanId(body.planId || 'candidate_premium');
        const rawSource = normalizeBillingSource(body.billingSource || 'admin_granted', 'admin_granted');
        // Never allow admin grant endpoint to label an unpaid grant as paid_stripe
        const safeSource: 'admin_granted' | 'complimentary' | 'manual_override' | 'promotional' =
          rawSource === 'complimentary' ||
          rawSource === 'manual_override' ||
          rawSource === 'promotional'
            ? rawSource
            : 'admin_granted';

        const durationDays =
          body.durationDays !== undefined && body.durationDays !== null && body.durationDays !== ''
            ? Math.max(1, Math.min(3650, Math.round(Number(body.durationDays))))
            : null;

        const access = resolveAdminAccess(req.authUser);
        const subscription = grantComplimentarySubscriptionAdmin({
          uid: resolvedUser.uid,
          email: resolvedUser.email,
          planId,
          billingSource: safeSource,
          startedAt: typeof body.startedAt === 'string' && body.startedAt ? body.startedAt : null,
          expiresAt: typeof body.expiresAt === 'string' && body.expiresAt ? body.expiresAt : null,
          durationDays,
          reason,
          customQuotas:
            body.customQuotas && typeof body.customQuotas === 'object'
              ? sanitizeCustomQuotas(body.customQuotas)
              : undefined,
          actorUid: req.authUser!.uid,
          actorEmail: req.authUser!.email,
          actorRole: access.role,
          ipAddress: extractClientIp(req),
        });

        res.json({
          ok: true,
          subscription,
          user: resolvedUser,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erreur attribution abonnement.',
        });
      }
    }
  );

  // 8. Modify an existing subscription (change_plan, extend, reduce, suspend, reactivate, revoke, update_quotas)
  router.patch(
    '/subscriptions/:uid',
    requireAdminPermission('subscriptions.manage'),
    (req: AuthedRequest, res) => {
      try {
        const uidParam = clampStr(req.params.uid, 200);
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const operation = String(body.operation || '').trim();
        const allowedOps = [
          'change_plan',
          'extend',
          'reduce',
          'suspend',
          'reactivate',
          'revoke',
          'update_quotas',
        ];
        if (!allowedOps.includes(operation)) {
          res.status(400).json({ error: 'Opération d’abonnement invalide.' });
          return;
        }
        const reason = clampStr(body.reason || '', 400);
        if (reason.length < 3) {
          res.status(400).json({
            error: 'Une justification (minimum 3 caractères) est obligatoire.',
          });
          return;
        }

        const resolvedUser = resolveUserIdentityForAdmin(uidParam);
        const targetUid = resolvedUser?.uid || uidParam;
        const targetEmail = resolvedUser?.email || clampStr(body.email || '', 200);

        const rawSource = body.billingSource
          ? normalizeBillingSource(body.billingSource, 'manual_override')
          : undefined;
        // Prevent admin override from fabricating paid_stripe source
        const safeSource: BillingSource | undefined =
          rawSource === 'paid_stripe' ? 'manual_override' : rawSource;

        const access = resolveAdminAccess(req.authUser);
        const updated = modifySubscriptionAdmin({
          uid: targetUid,
          email: targetEmail,
          operation: operation as any,
          planId: body.planId ? normalizeBillingPlanId(body.planId) : undefined,
          billingSource: safeSource,
          deltaDays:
            body.deltaDays !== undefined ? Number(body.deltaDays) : undefined,
          startedAt: typeof body.startedAt === 'string' ? body.startedAt : undefined,
          expiresAt:
            body.expiresAt === null
              ? null
              : typeof body.expiresAt === 'string'
                ? body.expiresAt
                : undefined,
          customQuotas:
            body.customQuotas && typeof body.customQuotas === 'object'
              ? sanitizeCustomQuotas(body.customQuotas)
              : undefined,
          reason,
          actorUid: req.authUser!.uid,
          actorEmail: req.authUser!.email,
          actorRole: access.role,
          ipAddress: extractClientIp(req),
        });

        res.json({ ok: true, subscription: updated });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erreur modification abonnement.',
        });
      }
    }
  );

  // 8b. Promo codes management (list, create, disable/reactivate)
  router.get(
    '/promo-codes',
    requireAdminPermission('subscriptions.read'),
    (req: AuthedRequest, res) => {
      try {
        const allCodes = listPromoCodes();
        const filtered = listPromoCodes({
          status: typeof req.query.status === 'string' ? req.query.status : 'all',
          planId: typeof req.query.planId === 'string' ? req.query.planId : 'all',
          query: typeof req.query.q === 'string' ? req.query.q : '',
        });

        const platformUsers = listSuperAdminUsers({});
        const userByUid = new Map(platformUsers.map((u) => [u.uid, u]));
        const userByEmail = new Map(platformUsers.map((u) => [u.email.toLowerCase(), u]));

        const enriched = filtered.map((item) => {
          const matched =
            (item.usedByUid ? userByUid.get(item.usedByUid) : undefined) ||
            (item.usedByEmail ? userByEmail.get(item.usedByEmail.toLowerCase()) : undefined);
          return {
            ...item,
            usedByName: matched?.fullName || (item.usedByEmail ? item.usedByEmail.split('@')[0] : ''),
          };
        });

        const summary = {
          total: allCodes.length,
          available: allCodes.filter((c) => c.status === 'available').length,
          used: allCodes.filter((c) => c.status === 'used').length,
          disabled: allCodes.filter((c) => c.status === 'disabled').length,
          proTotal: allCodes.filter((c) => c.planId === 'candidate_starter').length,
          proAvailable: allCodes.filter(
            (c) => c.planId === 'candidate_starter' && c.status === 'available'
          ).length,
          premTotal: allCodes.filter((c) => c.planId === 'candidate_premium').length,
          premAvailable: allCodes.filter(
            (c) => c.planId === 'candidate_premium' && c.status === 'available'
          ).length,
        };

        res.json({
          count: enriched.length,
          summary,
          promoCodes: enriched,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erreur chargement codes promotionnels.',
        });
      }
    }
  );

  router.post(
    '/promo-codes',
    requireAdminPermission('subscriptions.manage'),
    (req: AuthedRequest, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const rawPlan = String(body.planId || '').trim().toLowerCase();
        const planId: 'candidate_starter' | 'candidate_premium' | null =
          rawPlan === 'candidate_premium' || rawPlan === 'premium'
            ? 'candidate_premium'
            : rawPlan === 'candidate_starter' ||
                rawPlan === 'professional' ||
                rawPlan === 'pro' ||
                rawPlan === 'starter'
              ? 'candidate_starter'
              : null;

        if (!planId) {
          res.status(400).json({
            error: 'Plan invalide. Sélectionnez Professional (candidate_starter) ou Premium (candidate_premium).',
          });
          return;
        }

        const durationDays =
          body.durationDays !== undefined && body.durationDays !== null && body.durationDays !== ''
            ? Number(body.durationDays)
            : null;
        if (durationDays !== null && (!Number.isFinite(durationDays) || durationDays < 1 || durationDays > 3650)) {
          res.status(400).json({
            error: 'La durée doit être vide (sans expiration) ou comprise entre 1 et 3650 jours.',
          });
          return;
        }

        const access = resolveAdminAccess(req.authUser);
        const result = createPromoCodeAdmin({
          planId,
          code: typeof body.code === 'string' && body.code.trim() ? body.code : undefined,
          durationDays,
          note: typeof body.note === 'string' ? body.note : '',
          actorUid: req.authUser!.uid,
          actorEmail: req.authUser!.email,
          actorRole: access.role,
          ipAddress: extractClientIp(req),
        });

        if (!result.ok) {
          res.status(result.status).json({ ok: false, error: result.error });
          return;
        }

        res.status(201).json({ ok: true, promoCode: result.promoCode });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erreur création code promotionnel.',
        });
      }
    }
  );

  router.patch(
    '/promo-codes/:code/toggle',
    requireAdminPermission('subscriptions.manage'),
    (req: AuthedRequest, res) => {
      try {
        const codeParam = clampStr(req.params.code, 64);
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        if (typeof body.isActive !== 'boolean') {
          res.status(400).json({ error: 'Paramètre isActive (booléen) requis.' });
          return;
        }

        const access = resolveAdminAccess(req.authUser);
        const result = togglePromoCodeActiveAdmin({
          code: codeParam,
          isActive: body.isActive,
          reason: typeof body.reason === 'string' ? body.reason : '',
          actorUid: req.authUser!.uid,
          actorEmail: req.authUser!.email,
          actorRole: access.role,
          ipAddress: extractClientIp(req),
        });

        if (!result.ok) {
          res.status(result.status).json({ ok: false, error: result.error });
          return;
        }

        res.json({ ok: true, promoCode: result.promoCode });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erreur mise à jour du code promotionnel.',
        });
      }
    }
  );

  // 9. Real Stripe Payments & Revenue (strictly excluding complimentary/admin-granted subscriptions)
  router.get('/payments', requireAdminPermission('payments.read'), (req: AuthedRequest, res) => {
    try {
      const stats = getRealStripePaymentStats();
      const transactions = listRealStripeTransactions({
        status: typeof req.query.status === 'string' ? req.query.status : 'all',
        query: typeof req.query.q === 'string' ? req.query.q : '',
        limit: Number(req.query.limit || 100),
      });
      res.json({
        stats,
        transactions,
        note: 'Seuls les paiements réels confirmés par Stripe sont comptabilisés ici. Les abonnements offerts par l’administration ne sont jamais inclus dans le chiffre d’affaires.',
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur récupération paiements Stripe.',
      });
    }
  });

  // 9b. Synchronize REAL historical Stripe invoices & refunds from Stripe API
  router.post(
    '/payments/sync-stripe',
    requireAdminPermission('payments.read'),
    async (req: AuthedRequest, res) => {
      try {
        const limit = Number(req.body?.limit || 50);
        const result = await syncRealStripeTransactionsFromApi(limit);
        if (!result.configured) {
          res.status(503).json({
            ok: false,
            configured: false,
            error: result.error,
          });
          return;
        }
        if (!result.ok) {
          res.status(502).json({
            ok: false,
            configured: true,
            error: result.error,
          });
          return;
        }
        const access = resolveAdminAccess(req.authUser);
        writeAuditLog({
          actorUid: req.authUser!.uid,
          actorEmail: req.authUser!.email,
          actorRole: access.role,
          action: 'super_admin_sync_stripe_payments',
          targetType: 'billing_transactions',
          targetId: 'stripe_api',
          details: { syncedCount: result.syncedCount, totalFetched: result.totalFetched },
          ipAddress: extractClientIp(req),
        });
        const stats = getRealStripePaymentStats();
        const transactions = listRealStripeTransactions({ limit: 100 });
        res.json({
          ok: true,
          configured: true,
          syncedCount: result.syncedCount,
          totalFetched: result.totalFetched,
          stats,
          transactions,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erreur synchronisation paiements Stripe.',
        });
      }
    }
  );

  // 10. Centralized Plan Quotas & Feature Controls
  router.get('/quotas', requireAdminAuth, (_req: AuthedRequest, res) => {
    try {
      res.json({ plans: getAllPlanQuotaConfigs() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur récupération quotas.',
      });
    }
  });

  router.put(
    '/quotas/:planId',
    requireAdminPermission('quotas.manage'),
    (req: AuthedRequest, res) => {
      try {
        const planId = clampStr(req.params.planId, 40);
        const before = getPlanQuotaConfig(planId);
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const updated = updatePlanQuotaConfig(planId, body, req.authUser!.email || req.authUser!.uid);
        const access = resolveAdminAccess(req.authUser);

        writeAuditLog({
          actorUid: req.authUser!.uid,
          actorEmail: req.authUser!.email,
          actorRole: access.role,
          action: 'super_admin_update_plan_quotas',
          targetType: 'plan_quota',
          targetId: updated.planId,
          oldValue: before,
          newValue: updated,
          ipAddress: extractClientIp(req),
        });

        res.json({ ok: true, plan: updated, plans: getAllPlanQuotaConfigs() });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erreur mise à jour quotas.',
        });
      }
    }
  );

  // 11. Geographic Analytics (IP estimate + explicit-consent GPS only; IP visible only with geo.ip_read)
  router.get('/geo', requireAdminPermission('geo.read'), (req: AuthedRequest, res) => {
    try {
      const includeIp = hasAdminPermission(req.authUser, 'geo.ip_read');
      const periodDays = Number(req.query.periodDays || 30);
      const data = getGeoAnalyticsForAdmin({ includeIp, periodDays });
      res.json({
        ...data,
        canViewIpAddresses: includeIp,
        disclaimer:
          'La géolocalisation par adresse IP fournit une estimation approximative (pays/ville/région) et ne constitue pas une position GPS exacte. Les coordonnées GPS précises ne sont collectées qu’avec le consentement explicite de l’utilisateur.',
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur chargement analytique géographique.',
      });
    }
  });

  // 11b. Site Visitors & Traffic Analytics (anonymous + authenticated visitors, country & device)
  router.get('/visitors', requireAdminAuth, (req: AuthedRequest, res) => {
    try {
      const periodDays = Number(req.query.days || req.query.periodDays || 30);
      const country = clampStr(req.query.country, 80);
      const deviceType = clampStr(req.query.deviceType || 'all', 30);
      const rawAuth = clampStr(req.query.authFilter || 'all', 20);
      const authFilter: 'all' | 'anonymous' | 'authenticated' =
        rawAuth === 'anonymous' || rawAuth === 'authenticated' ? rawAuth : 'all';
      const limit = Number(req.query.limit || 150);

      const analytics = getSiteVisitorsAnalyticsForAdmin({
        periodDays,
        country,
        deviceType,
        authFilter,
        limit,
      });
      res.json(analytics);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur chargement visiteurs du site.',
      });
    }
  });

  // 12. Admin & Super Admin Role Management (Mutations strictly SUPER_ADMIN only)
  router.get('/admins', requireAdminAuth, (_req: AuthedRequest, res) => {
    try {
      res.json({
        admins: listAdminRoleRecords(),
        availablePermissions: ALL_ADMIN_PERMISSIONS,
        primarySuperAdminEmail: PRIMARY_SUPER_ADMIN_EMAIL,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur chargement administrateurs.',
      });
    }
  });

  router.post('/admins', requireSuperAdminAuth, (req: AuthedRequest, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const email = clampStr(body.email || '', 200).toLowerCase();
      if (!EMAIL_REGEX.test(email)) {
        res.status(400).json({ error: 'Adresse e-mail administrateur invalide.' });
        return;
      }
      if (email === PRIMARY_SUPER_ADMIN_EMAIL) {
        res.status(400).json({
          error: 'Le Super Administrateur principal dispose déjà de tous les privilèges.',
        });
        return;
      }

      const access = resolveAdminAccess(req.authUser);
      // Only the primary SUPER_ADMIN can appoint another SUPER_ADMIN
      const requestedRole: 'SUPER_ADMIN' | 'ADMIN' =
        body.role === 'SUPER_ADMIN' && access.isPrimarySuperAdmin ? 'SUPER_ADMIN' : 'ADMIN';
      const rawPerms = Array.isArray(body.permissions) ? body.permissions : [];
      const permissions = rawPerms.filter((p: unknown): p is AdminPermission =>
        typeof p === 'string' && (ALL_ADMIN_PERMISSIONS as string[]).includes(p)
      );
      const note = clampStr(body.note || '', 240);

      const created = grantAdminRoleByEmail(email, req.authUser!.email, note, {
        role: requestedRole,
        permissions: permissions.length > 0 ? permissions : undefined,
      });

      writeAuditLog({
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email,
        actorRole: access.role,
        action: 'super_admin_grant_admin_role',
        targetType: 'admin_role',
        targetId: email,
        newValue: {
          email: created.email,
          role: created.role,
          permissions: created.permissions,
          note: created.note,
        },
        ipAddress: extractClientIp(req),
      });

      res.status(201).json({ ok: true, admin: created, admins: listAdminRoleRecords() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur ajout administrateur.',
      });
    }
  });

  router.patch('/admins/:email', requireSuperAdminAuth, (req: AuthedRequest, res) => {
    try {
      const email = decodeURIComponent(String(req.params.email || '')).trim().toLowerCase();
      if (!EMAIL_REGEX.test(email)) {
        res.status(400).json({ error: 'Adresse e-mail invalide.' });
        return;
      }
      if (email === PRIMARY_SUPER_ADMIN_EMAIL) {
        res.status(403).json({
          error: 'Les privilèges du Super Administrateur principal ne peuvent pas être modifiés ou restreints.',
        });
        return;
      }
      const existing = listAdminRoleRecords().find((a) => a.email === email);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const access = resolveAdminAccess(req.authUser);
      const requestedRole: 'SUPER_ADMIN' | 'ADMIN' =
        body.role === 'SUPER_ADMIN' && access.isPrimarySuperAdmin ? 'SUPER_ADMIN' : 'ADMIN';
      const rawPerms = Array.isArray(body.permissions) ? body.permissions : [];
      const permissions = rawPerms.filter((p: unknown): p is AdminPermission =>
        typeof p === 'string' && (ALL_ADMIN_PERMISSIONS as string[]).includes(p)
      );
      const note = clampStr(body.note ?? existing?.note ?? '', 240);

      const updated = grantAdminRoleByEmail(email, req.authUser!.email, note, {
        role: requestedRole,
        permissions: permissions.length > 0 ? permissions : undefined,
      });

      writeAuditLog({
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email,
        actorRole: access.role,
        action: 'super_admin_update_admin_permissions',
        targetType: 'admin_role',
        targetId: email,
        oldValue: existing
          ? { role: existing.role, permissions: existing.permissions, note: existing.note }
          : null,
        newValue: { role: updated.role, permissions: updated.permissions, note: updated.note },
        ipAddress: extractClientIp(req),
      });

      res.json({ ok: true, admin: updated, admins: listAdminRoleRecords() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur mise à jour administrateur.',
      });
    }
  });

  router.delete('/admins/:email', requireSuperAdminAuth, (req: AuthedRequest, res) => {
    try {
      const email = decodeURIComponent(String(req.params.email || '')).trim().toLowerCase();
      if (email === PRIMARY_SUPER_ADMIN_EMAIL) {
        res.status(403).json({
          error: 'Impossible de révoquer le Super Administrateur principal.',
        });
        return;
      }
      const existing = listAdminRoleRecords().find((a) => a.email === email);
      const result = revokeAdminRoleByEmail(email);
      if (!result.ok) {
        res.status(400).json({ error: result.reason || 'Révocation impossible.' });
        return;
      }
      const access = resolveAdminAccess(req.authUser);
      writeAuditLog({
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email,
        actorRole: access.role,
        action: 'super_admin_revoke_admin_role',
        targetType: 'admin_role',
        targetId: email,
        oldValue: existing ? { role: existing.role, permissions: existing.permissions } : null,
        newValue: { role: 'USER', permissions: [] },
        ipAddress: extractClientIp(req),
      });
      res.json({ ok: true, admins: listAdminRoleRecords() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur révocation administrateur.',
      });
    }
  });

  // 13. Global Platform Settings
  router.get('/settings', requireAdminAuth, (_req: AuthedRequest, res) => {
    res.json({ settings: getPlatformSettings() });
  });

  router.put(
    '/settings',
    requireAdminPermission('settings.manage'),
    (req: AuthedRequest, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const current = getPlatformSettings();
        // Prevent admin lockout: activating mandatory 2FA requires an already-verified 2FA step-up session
        if (body.requireAdminStepUp2fa === true && !current.requireAdminStepUp2fa) {
          const stepUp = readAdminStepUpStatus(req);
          if (!stepUp.valid) {
            res.status(400).json({
              error:
                'Pour activer la 2FA obligatoire sans risquer de vous bloquer, vérifiez d’abord un code 2FA envoyé à votre adresse e-mail.',
              code: 'VERIFY_2FA_BEFORE_ENABLING',
            });
            return;
          }
        }
        const access = resolveAdminAccess(req.authUser);
        const updated = updatePlatformSettings(body, {
          uid: req.authUser!.uid,
          email: req.authUser!.email,
          role: access.role,
          ipAddress: extractClientIp(req),
        });
        res.json({ ok: true, settings: updated });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erreur mise à jour paramètres globaux.',
        });
      }
    }
  );

  // 14. Audit Logs (with actor, action, target, oldValue, newValue, IP, timestamp)
  router.get('/audit-logs', requireAdminPermission('audit.read'), (req: AuthedRequest, res) => {
    try {
      const logs = listFilteredAuditLogs({
        action: typeof req.query.action === 'string' ? req.query.action : '',
        actorEmail: typeof req.query.actorEmail === 'string' ? req.query.actorEmail : '',
        targetId: typeof req.query.targetId === 'string' ? req.query.targetId : '',
        targetType: typeof req.query.targetType === 'string' ? req.query.targetType : '',
        limit: Number(req.query.limit || 120),
      });
      res.json({ count: logs.length, logs });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur chargement journal d’audit.',
      });
    }
  });

  // 15. Campaigns overview across all users
  router.get('/campaigns', requireAdminPermission('campaigns.read'), (req: AuthedRequest, res) => {
    try {
      const db = getEngineDb();
      const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)));
      const rows = db
        .prepare(
          `SELECT c.id, c.user_id, c.name, c.status, c.auto_apply_enabled, c.last_run_at,
                  c.created_at, c.updated_at, c.stats_json,
                  COALESCE(ad.email, au.email, '') AS user_email,
                  COALESCE(ad.full_name, au.full_name, '') AS user_name
           FROM campaigns c
           LEFT JOIN account_directory ad ON ad.uid = c.user_id
           LEFT JOIN auth_users au ON au.uid = c.user_id
           ORDER BY c.updated_at DESC
           LIMIT ?`
        )
        .all(limit) as Array<Record<string, any>>;

      const campaigns = rows.map((r) => {
        let stats: Record<string, any> = {};
        try {
          stats = JSON.parse(String(r.stats_json || '{}'));
        } catch {
          stats = {};
        }
        return {
          id: String(r.id),
          userId: String(r.user_id),
          userEmail: String(r.user_email || ''),
          userName: String(r.user_name || ''),
          name: String(r.name || ''),
          status: String(r.status || 'draft'),
          autoApplyEnabled: Boolean(r.auto_apply_enabled),
          lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
          createdAt: String(r.created_at || ''),
          updatedAt: String(r.updated_at || ''),
          stats,
        };
      });
      res.json({ count: campaigns.length, campaigns });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur chargement campagnes.',
      });
    }
  });

  // 16. Applications overview across all users
  router.get(
    '/applications',
    requireAdminPermission('applications.read'),
    (req: AuthedRequest, res) => {
      try {
        const limit = Math.min(250, Math.max(1, Number(req.query.limit || 120)));
        const applications = listAllSubmissionsForAdmin(limit);
        res.json({ count: applications.length, applications });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erreur chargement candidatures.',
        });
      }
    }
  );

  return router;
}
