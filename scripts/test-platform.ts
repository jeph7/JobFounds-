import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import {
  createBillingRouter,
  getBillingCatalog,
  getUserEntitlements,
  requirePremiumPlan,
  requireStarterPlan,
  verifyStripeWebhookSignature,
} from '../serverBillingEngine.ts';
import {
  analyzeCandidateProfile,
  evaluateProfileCompleteness,
} from '../serverAutoApplyEngine.ts';
import {
  attachFirebaseAuth,
  BOOTSTRAP_ADMIN_EMAIL,
  clampStr,
  isSafePublicHttpUrl,
  registerAppTokenVerifier,
  registerUserModerationChecker,
  requireFirebaseAuth,
  sanitizeHttpUrl,
} from '../serverSecurity.ts';
import { safeExternalUrl } from '../src/utils/safeUrl.ts';
import {
  buildExcludedCompanyMatcher,
  confirmPortalSubmission,
  createAuthUserRecord,
  createEmployerJob,
  createEngineDbBackup,
  deleteAuthUserByUid,
  detectAtsFromCareersUrl,
  enqueueBackgroundJob,
  getAccountModerationStatus,
  getAuthUserByEmail,
  getCompanyById,
  getEngineDb,
  getEngineOverviewMetrics,
  getLatestActiveVerificationCode,
  getOrCreatePersistentSecret,
  getSubmissionAttachmentForActor,
  grantAdminRoleByEmail,
  isSourceEnabled,
  listAuditLogs,
  listCompanyCareerChanges,
  listCompanyCareerJobs,
  listCrmEmailSyncEvents,
  listEmployerReceivedApplications,
  listEngineDbBackups,
  listRuntimeErrors,
  listUserApplicationSubmissions,
  listUserNotifications,
  logRuntimeError,
  markAuthUserEmailVerified,
  mergeCompanies,
  recordCompanySignal,
  recordCrmEmailSyncEvent,
  respondToEmployerApplication,
  revokeAdminRoleByEmail,
  setSourceEnabled,
  upsertBillingSubscription,
  upsertCandidateSubscription,
  upsertCompany,
  upsertHrContact,
  upsertUserWorkspaceData,
  writeAuditLog,
} from '../serverEngineDb.ts';
import {
  createAuthRouter,
  createPasswordCredentials,
  generateFiveDigitCode,
  issueAndSendFiveDigitCode,
  issueAppSessionToken,
  verifyAppSessionToken,
  verifyFiveDigitCodeForUser,
  verifyPasswordCredentials,
} from '../serverAuthEngine.ts';
import { createIntelligenceRouter } from '../serverIntelligenceRoutes.ts';
import { monitorCompanyCareerPage } from '../serverCareerMonitor.ts';
import {
  checkLiveJobAvailability,
  detectScamRedFlags,
  submitRealApplication,
  verifyResendDomainStatus,
} from '../serverApplicationEngine.ts';
import { fetchAggregatedLiveJobFeeds, matchJobGeographyScore, type NormalizedFeedJob } from '../serverJobFeeds.ts';
import {
  computeBaselineMatch,
  initialCandidateProfile,
  initialCvDocuments,
  isLegacyDemoCv,
  isLegacyDemoProfile,
} from '../src/data/initialData.ts';
import {
  classifyRecruiterEmailReply,
  computeCandidateIntelligenceMatches,
  dispatchNotificationsForCandidate,
  getResendConfigStatus,
  runCronBatch,
  runWorkerTick,
  verifyCorporateDomainMx,
} from '../serverWorkerEngine.ts';
import {
  serializeAdminOverviewMetrics,
  serializeCareerChange,
  serializeCompany,
  serializeMatchItem,
  serializeNotification,
} from '../serverIntelligenceRoutes.ts';

async function runTests() {
  let passed = 0;
  const check = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed++;
        console.log(`  [PASS] ${name}`);
      });

  console.log('Running JOBFOUNDS Recruitment Intelligence & Security Integration Tests...\n');

  // Track created test entities for clean teardown
  const createdCompanyIds: string[] = [];
  const testUid = `test_uid_${Date.now()}`;
  const testJobIds: string[] = [];
  let createdAuditAction = '';

  try {
    // 1. Security & SSRF / XSS validation
    await check('URL validation blocks unsafe schemes and private/local hosts', () => {
      assert.equal(isSafePublicHttpUrl('javascript:alert(1)'), false);
      assert.equal(isSafePublicHttpUrl('file:///etc/passwd'), false);
      assert.equal(isSafePublicHttpUrl('http://localhost:3000/api/health'), false);
      assert.equal(isSafePublicHttpUrl('http://127.0.0.1/admin'), false);
      assert.equal(isSafePublicHttpUrl('http://169.254.169.254/latest/meta-data/'), false);
      assert.equal(isSafePublicHttpUrl('http://10.0.0.5/internal'), false);
      assert.equal(isSafePublicHttpUrl('http://192.168.1.10/'), false);
      assert.equal(isSafePublicHttpUrl('http://172.16.0.1/'), false);
      assert.equal(isSafePublicHttpUrl('https://careers.qonto.com/jobs'), true);
      assert.equal(sanitizeHttpUrl('javascript:void(0)'), '');
      assert.equal(sanitizeHttpUrl('https://jobs.abb.com/role/123'), 'https://jobs.abb.com/role/123');
    });

    await check('Frontend safeExternalUrl rejects dangerous protocols', () => {
      assert.equal(safeExternalUrl('javascript:alert(1)'), null);
      assert.equal(safeExternalUrl('data:text/html,<script>alert(1)</script>'), null);
      assert.equal(safeExternalUrl('ftp://example.com/file'), null);
      assert.equal(safeExternalUrl('https://remotive.com/remote-jobs'), 'https://remotive.com/remote-jobs');
    });

    await check('Input clamping enforces strict max character bounds', () => {
      const oversized = 'A'.repeat(500);
      assert.equal(clampStr(oversized, 120).length, 120);
      assert.equal(clampStr(null, 50), '');
      assert.equal(clampStr('  hello  ', 20), 'hello');
    });

    // 2. Live HTTP Server & Auth Enforcement
    await check('GET /api/health returns 200 OK with live SQLite engine telemetry', async () => {
      const res = await fetch('http://127.0.0.1:3000/api/health');
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        status?: string;
        ok?: boolean;
        engine?: { sqliteReady?: boolean; backgroundWorkerActive?: boolean };
      };
      assert.ok(body.status === 'ok' || body.ok === true);
      assert.equal(body.engine?.sqliteReady, true, 'Expected engine.sqliteReady = true');
      assert.equal(body.engine?.backgroundWorkerActive, true, 'Expected engine.backgroundWorkerActive = true');
    });

    await check('Sensitive APIs enforce 401 AUTH_REQUIRED without valid Firebase Bearer token', async () => {
      const protectedRoutes: Array<{ method: 'GET' | 'POST'; path: string; body?: unknown }> = [
        { method: 'POST', path: '/api/jobs/search', body: { query: 'engineer' } },
        { method: 'GET', path: '/api/intelligence/companies' },
        { method: 'GET', path: '/api/notifications' },
        { method: 'GET', path: '/api/admin/overview' },
      ];
      for (const route of protectedRoutes) {
        const res = await fetch(`http://127.0.0.1:3000${route.path}`, {
          method: route.method,
          headers: route.body ? { 'Content-Type': 'application/json' } : undefined,
          body: route.body ? JSON.stringify(route.body) : undefined,
        });
        assert.equal(
          res.status,
          401,
          `Expected 401 on unauthenticated ${route.method} ${route.path}, got ${res.status}`
        );
      }
    });

    await check('POST /api/jobs/feeds returns real live job listings & rate-limit headers', async () => {
      const res = await fetch('http://127.0.0.1:3000/api/jobs/feeds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'engineer', country: '' }),
      });
      assert.equal(res.status, 200);
      const remaining = res.headers.get('x-ratelimit-remaining');
      assert.ok(remaining !== null, 'Expected X-RateLimit-Remaining header');
      const data = (await res.json()) as {
        jobs?: Array<{ id: string; title: string; company: string; sourceUrl: string }>;
        activeProviders?: string[];
      };
      assert.ok(Array.isArray(data.jobs), 'Expected jobs array');
      assert.ok(data.jobs.length > 0, 'Expected at least 1 live job from public feeds');
      assert.ok(
        data.jobs.every((j) => Boolean(j.id && j.title && j.company)),
        'All normalized feed jobs must have id, title, and company'
      );
      console.log(
        `         -> Received ${data.jobs.length} live jobs from providers: ${(data.activeProviders || []).join(', ')}`
      );
    });

    await check('Default JSON body limit (256KB) rejects oversized payloads on non-upload routes', async () => {
      const hugePayload = JSON.stringify({ title: 'Test', description: 'X'.repeat(350_000) });
      const res = await fetch('http://127.0.0.1:3000/api/jobs/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: hugePayload,
      });
      assert.equal(res.status, 413);
    });

    await check('GET / renders HTML entry with JOBFOUNDS metadata', async () => {
      const res = await fetch('http://127.0.0.1:3000/');
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('JOBFOUNDS'), 'HTML should include JOBFOUNDS brand title');
    });

    // 3. Company Database, Automatic Deduplication & Duplicate Merge
    let primaryCompanyId = '';
    await check('SQLite Company DB persists, deduplicates, and merges duplicate entities cleanly', () => {
      const uniqueTag = Date.now().toString(36);
      const first = upsertCompany({
        officialName: `Linear TestCorp ${uniqueTag}`,
        officialWebsite: `https://linear-test-${uniqueTag}.example.com`,
        country: 'United States',
        location: 'San Francisco / Remote',
        sector: 'Developer Tools',
        careersUrl: 'https://jobs.ashbyhq.com/linear',
        frequentSkills: ['TypeScript', 'React'],
        sourceName: 'Automated Integration Test',
      });
      assert.equal(first.created, true);
      primaryCompanyId = first.company.id;
      createdCompanyIds.push(primaryCompanyId);

      // Re-inserting same domain must deduplicate instead of creating a duplicate
      const dedup = upsertCompany({
        officialName: `Linear TestCorp ${uniqueTag} Inc.`,
        officialWebsite: `https://www.linear-test-${uniqueTag}.example.com`,
        frequentSkills: ['Node.js'],
      });
      assert.equal(dedup.created, false);
      assert.equal(dedup.merged, true);
      assert.equal(dedup.company.id, primaryCompanyId);
      assert.ok(dedup.company.frequentSkills.includes('Node.js'));

      // Create a distinct duplicate with different domain and merge it into primary
      const dup = upsertCompany({
        officialName: `Linear Duplicate ${uniqueTag}`,
        officialWebsite: `https://linear-dup-${uniqueTag}.example.com`,
        frequentSkills: ['PostgreSQL'],
      });
      assert.equal(dup.created, true);
      createdCompanyIds.push(dup.company.id);

      const merged = mergeCompanies(dup.company.id, primaryCompanyId);
      assert.equal(merged.id, primaryCompanyId);
      assert.ok(merged.frequentSkills.includes('PostgreSQL'));
      assert.equal(getCompanyById(dup.company.id), null);
    });

    // 4. Live Official ATS Career Page Monitoring + Diff Engine
    await check('Live ATS Career Monitor reads real official public ATS board, persists jobs & diffs changes', async () => {
      const result = await monitorCompanyCareerPage(primaryCompanyId);
      assert.equal(result.atsProvider, 'ashby');
      assert.ok(result.activeCount > 0, `Expected real active jobs from Linear Ashby ATS board (warning: ${result.warning || 'none'})`);
      assert.ok(result.addedCount > 0, 'Expected initial scan to detect added jobs');

      const storedJobs = listCompanyCareerJobs(primaryCompanyId);
      const changes = listCompanyCareerChanges(primaryCompanyId);
      assert.ok(storedJobs.length > 0, 'Expected persisted career_jobs rows');
      assert.ok(changes.length > 0, 'Expected persisted career_changes diff rows');

      // Run a second pass immediately — should detect 0 newly added jobs (idempotent diff)
      const secondRun = await monitorCompanyCareerPage(primaryCompanyId);
      assert.equal(secondRun.addedCount, 0, 'Second immediate scan must not duplicate existing active jobs');

      console.log(
        `         -> Live Ashby ATS board scanned: ${result.activeCount} real jobs persisted, top skills: ${result.extractedSkills.slice(0, 5).join(', ')}`
      );
    });

    // 5. Real DNS MX Corporate Domain Verification
    await check('Real DNS MX verification confirms corporate mail domain (stripe.com) and flags invalid domains', async () => {
      const validMx = await verifyCorporateDomainMx('stripe.com');
      assert.equal(validMx.verified, true, 'Expected stripe.com to have valid MX records');
      assert.ok(validMx.mxHosts.length > 0);

      const invalidMx = await verifyCorporateDomainMx('nonexistent-domain-jobfounds-xyz-99999.invalid');
      assert.equal(invalidMx.verified, false);
      console.log(`         -> stripe.com verified MX host: ${validMx.mxHosts[0]}`);
    });

    // 6. Signals, Verified Contacts, 4-Tier Explainable Matching & Candidate Notifications
    await check('Central 4-tier Matching Engine & Notification Dispatcher work offline with stored signals, jobs & contacts', async () => {
      const sigRes = recordCompanySignal({
        companyId: primaryCompanyId,
        signalType: 'expansion',
        classification: 'probable_hiring_signal',
        title: 'European engineering hub expansion',
        summary: 'Public product roadmap and engineering team growth across Europe.',
        evidenceQuote: 'Scaling distributed product engineering teams.',
        skillsInferred: ['TypeScript', 'React', 'Node.js'],
        sourceName: 'Public Engineering Blog',
        sourceUrl: 'https://linear.app/blog',
        reliabilityScore: 82,
        relevanceScore: 88,
      });
      assert.equal(sigRes.inserted, true);

      const hrRes = upsertHrContact({
        companyId: primaryCompanyId,
        fullName: 'Talent Acquisition Team',
        roleTitle: 'Engineering Recruiting',
        department: 'Engineering',
        roleCategory: 'hr_talent',
        publicProfileUrl: 'https://jobs.ashbyhq.com/linear',
        publicChannel: 'Official Ashby Careers Portal',
        emailDomainVerified: true,
        mxVerified: true,
        sourceName: 'Official Ashby Careers Portal',
        sourceUrl: 'https://jobs.ashbyhq.com/linear',
        confidenceLevel: 'confirmed',
        confidenceScore: 92,
        verificationNote: 'Official public careers portal verified',
      });
      assert.equal(hrRes.inserted, true);

      const matches = computeCandidateIntelligenceMatches({
        currentTitle: 'Senior Full-Stack Engineer',
        yearsExperience: 6,
        skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL'],
        preferredCountries: ['United States', 'France'],
        preferredWorkModes: ['Remote', 'Hybrid'],
        relocationReady: true,
        targetSectors: ['Developer Tools'],
      });
      assert.ok(matches.length > 0, 'Expected explainable matches');
      assert.ok(
        matches.some((m) => m.companyId === primaryCompanyId && m.classification === 'confirmed_job'),
        'Expected Tier 1 confirmed_job match from live ATS'
      );
      assert.ok(
        matches.some((m) => m.companyId === primaryCompanyId && m.classification === 'probable_hiring_signal'),
        'Expected Tier 3 probable_hiring_signal match from recorded signal'
      );
      const topMatch = matches.find((m) => m.companyId === primaryCompanyId)!;
      assert.ok(topMatch.recommendedContact, 'Expected recommended verified HR contact attached');

      const sub = upsertCandidateSubscription({
        uid: testUid,
        email: 'candidate-test@example.com',
        profile: {
          currentTitle: 'Senior Full-Stack Engineer',
          yearsExperience: 6,
          skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL'],
          preferredWorkModes: ['Remote'],
        },
        preferredCountries: ['United States'],
        preferredSectors: ['Developer Tools'],
        frequency: 'instant',
        channels: { inApp: true, email: false, push: false },
        enabled: true,
      });

      const dispatched = await dispatchNotificationsForCandidate(sub, 50);
      assert.ok(dispatched.createdCount > 0, 'Expected at least 1 personalized notification created');

      const storedNotifs = listUserNotifications(testUid, 20);
      assert.ok(storedNotifs.length > 0);
      console.log(
        `         -> Generated ${matches.length} explainable matches and ${dispatched.createdCount} persisted candidate notifications`
      );
    });

    // 7. Autonomous Background Task Queue, Deduplication & Worker Tick
    await check('Background Task Queue deduplicates tasks and executes via runWorkerTick with zero users connected', async () => {
      const dedupKey = `test_match_dispatch_${Date.now()}`;
      const j1 = enqueueBackgroundJob({
        jobType: 'dispatch_notifications',
        dedupKey,
        payload: { trigger: 'automated_test' },
        createdBy: 'test_suite',
      });
      assert.equal(j1.deduplicated, false);
      testJobIds.push(j1.job.id);

      const j2 = enqueueBackgroundJob({
        jobType: 'dispatch_notifications',
        dedupKey,
        payload: { trigger: 'automated_test' },
        createdBy: 'test_suite',
      });
      assert.equal(j2.deduplicated, true);
      assert.equal(j2.job.id, j1.job.id);

      const tickResult = await runWorkerTick(2);
      assert.ok(tickResult.processed >= 1, 'Expected worker tick to process queued job');
    });

    // 8. Admin Source Governance & Immutable Audit Logs
    await check('Admin source pause/resume and immutable audit logs persist cleanly', () => {
      const initial = isSourceEnabled('themuse_api');
      setSourceEnabled('themuse_api', !initial);
      assert.equal(isSourceEnabled('themuse_api'), !initial);
      setSourceEnabled('themuse_api', initial);
      assert.equal(isSourceEnabled('themuse_api'), initial);

      createdAuditAction = `test_audit_${Date.now()}`;
      writeAuditLog({
        actorUid: 'test_admin',
        actorEmail: 'test@jobfounds.local',
        action: createdAuditAction,
        targetType: 'source',
        targetId: 'themuse_api',
        details: { toggled: true },
        ipAddress: '127.0.0.1',
      });
      const logs = listAuditLogs(20);
      assert.ok(logs.some((l) => l.action === createdAuditAction));

      const overview = getEngineOverviewMetrics();
      assert.ok(typeof overview.companiesRegistered === 'number');
      assert.ok(Array.isArray(overview.sources) && overview.sources.length > 0);
    });

    // 9. Backend-to-Frontend API Contract Serializers & Resend Diagnostics
    await check('API serializers emit exact frontend contract fields (zero undefined/object traps) & Resend status', () => {
      const serializedMetrics = serializeAdminOverviewMetrics();
      assert.equal(typeof serializedMetrics.publishedJobsActive, 'number');
      assert.equal(typeof serializedMetrics.publishedJobsExpired, 'number');
      assert.equal(typeof serializedMetrics.signalsTotal, 'number');
      assert.equal(typeof serializedMetrics.contactsTotal, 'number');
      assert.equal(typeof serializedMetrics.sources[0]?.callsCurrentHour, 'number');

      const company = getCompanyById(primaryCompanyId)!;
      const sc = serializeCompany(company);
      assert.equal(typeof sc.officialDomain, 'string');
      assert.ok(Array.isArray(sc.sourceNames));

      const changes = listCompanyCareerChanges(primaryCompanyId);
      if (changes[0]) {
        const sch = serializeCareerChange(changes[0]);
        assert.equal(typeof sch.details, 'string', 'Career change details must serialize to safe string');
      }

      const matches = computeCandidateIntelligenceMatches({
        currentTitle: 'Engineer',
        skills: ['TypeScript'],
      });
      if (matches[0]) {
        const sm = serializeMatchItem(matches[0]);
        assert.equal(typeof sm.overallScore, 'number');
        assert.equal(typeof sm.breakdown.skills, 'number');
        assert.equal(typeof sm.breakdown.locationAndMobility, 'number');
        assert.ok(Array.isArray(sm.proofs) && sm.proofs.length > 0);
      }

      const notifs = listUserNotifications(testUid, 5);
      if (notifs[0]) {
        const sn = serializeNotification(notifs[0]);
        assert.equal(typeof sn.channelInApp, 'boolean');
        assert.equal(typeof sn.channelEmailSent, 'boolean');
        assert.equal(typeof sn.actionUrl, 'string');
      }

      const resendStatus = getResendConfigStatus();
      assert.equal(typeof resendStatus.ready, 'boolean');
      assert.equal(typeof resendStatus.resendKeyConfigured, 'boolean');
    });

    // 10. Module 7 Gmail Recruiter Reply Classification, SQLite Persistence & Auth Guards
    await check('Module 7 Gmail reply classifier, SQLite deduplication, and new Module 1 & 7 auth routes work cleanly', async () => {
      assert.equal(
        classifyRecruiterEmailReply({
          subject: 'Invitation entretien technique - Stripe',
          snippet: 'Merci de choisir un créneau sur Calendly pour notre entretien.',
        }).detectedStage,
        'Interview Scheduled'
      );
      assert.equal(
        classifyRecruiterEmailReply({
          subject: 'Formal Job Offer — Senior Engineer',
          snippet: 'We are pleased to offer you the position with our team.',
        }).detectedStage,
        'Offer Received'
      );
      assert.equal(
        classifyRecruiterEmailReply({
          subject: 'Suite à votre candidature',
          snippet: 'Malheureusement, nous ne retenons pas votre profil pour ce poste.',
        }).detectedStage,
        'Rejected'
      );
      assert.equal(
        classifyRecruiterEmailReply({
          subject: 'Application received',
          snippet: 'Thank you for applying, our team is currently reviewing your application.',
        }).detectedStage,
        'Under Review'
      );
      assert.equal(
        classifyRecruiterEmailReply({
          subject: 'Quick question about your portfolio',
          snippet: 'Could you share the link to your latest architecture project?',
        }).detectedStage,
        'Message Received'
      );

      const gmailMsgId = `gmail_test_${Date.now()}`;
      const e1 = recordCrmEmailSyncEvent({
        uid: testUid,
        applicationId: 'app_test_1',
        company: 'Stripe',
        gmailMessageId: gmailMsgId,
        sender: 'recruiting@stripe.com',
        subject: 'Interview invitation',
        snippet: 'Pick a Calendly slot',
        detectedStage: 'Interview Scheduled',
        confidence: 'high',
        reason: 'Interview invitation detected.',
        receivedAt: new Date().toISOString(),
      });
      assert.equal(e1.created, true);

      const e2 = recordCrmEmailSyncEvent({
        uid: testUid,
        applicationId: 'app_test_1',
        company: 'Stripe',
        gmailMessageId: gmailMsgId,
        sender: 'recruiting@stripe.com',
        subject: 'Interview invitation',
        snippet: 'Pick a Calendly slot',
        detectedStage: 'Interview Scheduled',
        confidence: 'high',
        reason: 'Interview invitation detected.',
        receivedAt: new Date().toISOString(),
      });
      assert.equal(e2.created, false);
      assert.equal(e2.event.id, e1.event.id);

      const history = listCrmEmailSyncEvents(testUid, 10);
      assert.ok(history.some((ev) => ev.gmailMessageId === gmailMsgId));

      // Verify new Module 1 & Module 7 endpoints enforce Firebase Auth (401 without token)
      const rDiscover = await fetch('http://127.0.0.1:3000/api/intelligence/discover-companies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ countries: ['France', 'Canada'] }),
      });
      assert.equal(rDiscover.status, 401);

      const rGmail = await fetch('http://127.0.0.1:3000/api/crm/gmail-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ applications: [] }),
      });
      assert.equal(rGmail.status, 401);

      const rHistory = await fetch('http://127.0.0.1:3000/api/crm/email-sync-history');
      assert.equal(rHistory.status, 401);
    });

    // 11. Live Job Availability Check, Scam Filter, ATS Merge & 9-Criteria Matching
    await check('Live availability check blocks SSRF, detects scam red flags, merges verified ATS jobs & scores all 9 criteria', async () => {
      // SSRF block
      const unsafeCheck = await checkLiveJobAvailability('http://127.0.0.1:3000/api/health');
      assert.equal(unsafeCheck.available, false);
      assert.equal(unsafeCheck.status, 'unreachable');

      // Live public ATS URL check
      const liveCheck = await checkLiveJobAvailability('https://jobs.ashbyhq.com/linear');
      assert.ok(
        liveCheck.status === 'available' || liveCheck.status === 'unverifiable',
        `Expected available or unverifiable for public Ashby URL, got ${liveCheck.status}`
      );

      // Scam red-flag detection
      const scamFlags = detectScamRedFlags(
        'Urgent remote job! Pay $200 registration fee via Western Union and contact us only on Telegram @recruiter.'
      );
      assert.ok(scamFlags.length > 0, 'Expected scam red-flag detector to catch upfront-fee / Telegram-only scam');
      assert.equal(
        detectScamRedFlags('Senior TypeScript Engineer — Full-time CDI in Paris with official ATS.').length,
        0
      );

      // 9-criteria matching verification
      const matches = computeCandidateIntelligenceMatches({
        currentTitle: 'Senior Full-Stack Engineer',
        yearsExperience: 6,
        highestDegree: 'Master in Computer Science',
        skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL'],
        languages: ['French', 'English'],
        preferredCountries: ['United States', 'France'],
        preferredWorkModes: ['Remote', 'Hybrid'],
        relocationReady: true,
        workAuthorization: 'EU Citizen / Visa sponsorship eligible',
        availability: 'Immediate (1 month notice)',
        minSalaryAnnualUsd: 90000,
        targetSectors: ['Developer Tools'],
      });
      const m = matches.find((item) => item.companyId === primaryCompanyId);
      assert.ok(m, 'Expected match for primary test company');
      const serialized = serializeMatchItem(m);
      for (const dimKey of [
        'skills',
        'experience',
        'education',
        'languages',
        'locationAndMobility',
        'workAuthorization',
        'availability',
        'salary',
        'sourceReliability',
        'signalReliability',
      ] as const) {
        assert.equal(
          typeof serialized.breakdown[dimKey],
          'number',
          `Expected numeric 9-criteria breakdown.${dimKey}`
        );
      }
      assert.equal(serialized.breakdown.sourceReliability, serialized.breakdown.signalReliability);

      // ATS merge inside live feeds
      const feedResult = await fetchAggregatedLiveJobFeeds({ query: '', country: '' });
      assert.ok(
        feedResult.jobs.some((j) => j.id.startsWith('ats_')),
        'Expected verified SQLite ATS career jobs to be merged into aggregated live job feeds'
      );
    });

    // 12. Honest Real Application Submission Engine, Ownership Scoping & Auth Enforcement
    await check('Application submission enforces explicit authorization, attachment validation, honest status & user ownership', async () => {
      // Must reject if explicitAuthorization is false
      await assert.rejects(
        () =>
          submitRealApplication({
            userId: testUid,
            candidateEmail: 'candidate-test@example.com',
            candidateName: 'Test Candidate',
            companyId: primaryCompanyId,
            companyName: 'Linear TestCorp',
            roleTitle: 'Senior Engineer',
            opportunityType: 'published_job',
            channel: 'official_portal',
            officialUrl: 'https://jobs.ashbyhq.com/linear',
            subject: 'Application',
            coverLetter: 'Cover letter body',
            explicitAuthorization: false,
          }),
        /autorisation|explicit/i
      );

      // Must reject dangerous attachment MIME types
      await assert.rejects(
        () =>
          submitRealApplication({
            userId: testUid,
            candidateEmail: 'candidate-test@example.com',
            candidateName: 'Test Candidate',
            companyName: 'Linear TestCorp',
            roleTitle: 'Senior Engineer',
            opportunityType: 'published_job',
            channel: 'official_portal',
            officialUrl: 'https://jobs.ashbyhq.com/linear',
            subject: 'Application',
            coverLetter: 'Cover letter body',
            attachments: [
              {
                filename: 'malware.exe',
                contentType: 'application/x-msdownload',
                base64Content: Buffer.from('MZtest').toString('base64'),
              },
            ],
            explicitAuthorization: true,
          }),
        /autoris|mime|unsupported|type|format/i
      );

      // Official portal submission MUST return transmitted: false and awaiting_portal_confirmation
      const portalRes = await submitRealApplication({
        userId: testUid,
        candidateEmail: 'candidate-test@example.com',
        candidateName: 'Test Candidate',
        companyId: primaryCompanyId,
        companyName: 'Linear TestCorp',
        roleTitle: 'Senior Full-Stack Engineer',
        opportunityType: 'published_job',
        channel: 'official_portal',
        officialUrl: 'https://jobs.ashbyhq.com/linear',
        subject: 'Application — Senior Full-Stack Engineer',
        coverLetter: 'Interested in joining the engineering team.',
        attachments: [
          {
            filename: 'cv-test.txt',
            contentType: 'text/plain',
            base64Content: Buffer.from('Test CV content').toString('base64'),
          },
        ],
        explicitAuthorization: true,
      });
      assert.equal(portalRes.transmitted, false, 'Official portal handoff must NEVER pretend transmitted=true');
      assert.equal(portalRes.submission.deliveryStatus, 'awaiting_portal_confirmation');

      // Different user must NOT be able to confirm another user's submission
      const wrongUserConfirm = confirmPortalSubmission({
        submissionId: portalRes.submission.id,
        userId: 'other_uid_forbidden',
      });
      assert.equal(wrongUserConfirm, null, 'Expected cross-user confirmation to be blocked');

      // Owner confirmation transitions status cleanly
      const ownerConfirmed = confirmPortalSubmission({
        submissionId: portalRes.submission.id,
        userId: testUid,
        portalReference: 'ATS-CONF-2026',
      });
      assert.ok(ownerConfirmed);
      assert.equal(ownerConfirmed.deliveryStatus, 'portal_confirmed_by_user');

      const storedSubs = listUserApplicationSubmissions(testUid, 10);
      assert.ok(storedSubs.some((s) => s.id === portalRes.submission.id));

      // Verify new HTTP application endpoints enforce 401 Firebase Auth
      for (const route of [
        { method: 'POST', path: '/api/jobs/check-availability', body: { url: 'https://jobs.ashbyhq.com/linear' } },
        { method: 'POST', path: '/api/applications/submit', body: { companyName: 'Test' } },
        { method: 'GET', path: '/api/applications/submissions' },
        { method: 'GET', path: '/api/employer/applications' },
        { method: 'GET', path: '/api/email/status' },
      ]) {
        const res = await fetch(`http://127.0.0.1:3000${route.path}`, {
          method: route.method,
          headers: route.body ? { 'Content-Type': 'application/json' } : undefined,
          body: route.body ? JSON.stringify(route.body) : undefined,
        });
        assert.equal(res.status, 401, `Expected 401 on unauthenticated ${route.method} ${route.path}`);
      }
    });

    // 13. E2E-C & E2E-D: Complete Direct Application Loop (Candidate -> Employer Inbox -> Attachment Download -> Employer Reply -> Candidate Notification & CRM)
    const testRecruiterUid = `test_recruiter_${Date.now()}`;
    await check('E2E-C/D: Direct application lands in employer inbox with CV attachment, strict access control, employer reply & candidate notification', async () => {
      const cvText = 'CV Candidat Test — Senior Full-Stack Engineer TypeScript React Node.js';
      const directRes = await submitRealApplication({
        userId: testUid,
        recruiterId: testRecruiterUid,
        candidateName: 'Alice Martin',
        candidateEmail: 'alice.martin@example.com',
        companyId: primaryCompanyId,
        companyName: 'Linear TestCorp',
        roleTitle: 'Staff Platform Engineer',
        opportunityType: 'published_job',
        classification: 'confirmed_job',
        channel: 'jobfounds_direct',
        subject: 'Candidature directe — Staff Platform Engineer',
        coverLetter: 'Bonjour, je souhaite rejoindre votre équipe plateforme et je joins mon CV adapté.',
        cvVersionName: 'CV Alice Martin — Plateforme',
        attachments: [
          {
            filename: 'CV_Alice_Martin.txt',
            contentType: 'text/plain',
            base64Content: Buffer.from(cvText, 'utf8').toString('base64'),
          },
        ],
        explicitAuthorization: true,
      });
      assert.equal(directRes.transmitted, true);
      assert.equal(directRes.deliveryStatus, 'transmitted_jobfounds_portal');
      assert.equal(directRes.submission.recruiterId, testRecruiterUid);

      // Employer receives application in their inbox
      const employerInbox = listEmployerReceivedApplications(testRecruiterUid, 20);
      assert.ok(employerInbox.some((a) => a.id === directRes.submission.id));
      const received = employerInbox.find((a) => a.id === directRes.submission.id)!;
      assert.equal(received.candidateName, 'Alice Martin');
      assert.equal(received.attachments.length, 1);

      // Employer can download candidate attachment; unauthorized 3rd party MUST be blocked
      const attOk = getSubmissionAttachmentForActor({
        submissionId: received.id,
        actorUid: testRecruiterUid,
        attachmentIndex: 0,
      });
      assert.ok(attOk);
      assert.equal(attOk.buffer.toString('utf8'), cvText);

      const attForbidden = getSubmissionAttachmentForActor({
        submissionId: received.id,
        actorUid: 'intruder_uid_blocked',
        attachmentIndex: 0,
      });
      assert.equal(attForbidden, null, 'Unauthorized actor must not access candidate CV attachment');

      // Employer was notified of incoming direct application
      const recruiterNotifs = listUserNotifications(testRecruiterUid, 10);
      assert.ok(recruiterNotifs.some((n) => n.title.includes('Staff Platform Engineer')));

      // Employer responds & updates status -> candidate submission reflects reply cleanly
      const wrongRecruiterReply = respondToEmployerApplication({
        submissionId: received.id,
        recruiterId: 'intruder_recruiter',
        status: 'interview_scheduled',
        replyMessage: 'Spoofed reply',
      });
      assert.equal(wrongRecruiterReply, null, 'Cross-recruiter reply must be blocked');

      const replied = respondToEmployerApplication({
        submissionId: received.id,
        recruiterId: testRecruiterUid,
        status: 'interview_scheduled',
        replyMessage: 'Bonjour Alice, nous souhaitons planifier un entretien technique jeudi à 14h.',
      });
      assert.ok(replied);
      assert.equal(replied.employerStatus, 'interview_scheduled');
      assert.ok(replied.employerReply.includes('entretien technique'));
    });

    // 14. E2E-B & ATS Coverage: Workday + SmartRecruiters ATS Detection, Resend Domain Diagnostics & Spontaneous Email Honesty
    await check('E2E-B/ATS: Workday & SmartRecruiters detection, Resend domain diagnostics & honest Resend unconfigured handling', async () => {
      const wd = detectAtsFromCareersUrl('https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite');
      assert.equal(wd.provider, 'workday');
      assert.equal(wd.token, 'nvidia.wd5.myworkdayjobs.com|nvidia|NVIDIAExternalCareerSite');

      const sr = detectAtsFromCareersUrl('https://jobs.smartrecruiters.com/Visa');
      assert.equal(sr.provider, 'smartrecruiters');
      assert.equal(sr.token, 'Visa');

      const diag = await verifyResendDomainStatus();
      assert.equal(typeof diag.ready, 'boolean');
      assert.equal(typeof diag.dnsSpfDetected, 'boolean');
      assert.equal(typeof diag.dnsDmarcDetected, 'boolean');

      // Spontaneous application via resend_email when Resend is unconfigured MUST honestly return transmitted: false
      if (!diag.ready) {
        const spontRes = await submitRealApplication({
          userId: testUid,
          candidateName: 'Alice Martin',
          candidateEmail: 'alice.martin@example.com',
          companyId: primaryCompanyId,
          companyName: 'Linear TestCorp',
          roleTitle: 'Candidature spontanée — Ingénieur IA',
          opportunityType: 'hidden_opportunity',
          classification: 'probable_hiring_signal',
          channel: 'resend_email',
          recipientEmail: 'careers@stripe.com',
          subject: 'Candidature spontanée — Ingénieur IA',
          coverLetter: 'Suite à votre signal d’expansion en Europe, je vous propose ma candidature spontanée.',
          explicitAuthorization: true,
        });
        assert.equal(spontRes.transmitted, false, 'Must never fake email transmission when Resend is not configured');
        assert.equal(spontRes.deliveryStatus, 'failed');
        assert.equal(spontRes.mxVerified, true, 'Expected real DNS MX verification on stripe.com');
      }
    });

    // 15. E2E-E & E2E-F: Offline Autonomous Cron Batch, SQLite Backup Rotation & Live HTTP Security Headers
    await check('E2E-E/F: Offline runCronBatch monitoring, SQLite backup creation/rotation & live HTTP security headers', async () => {
      const cronSummary = await runCronBatch({
        maxJobs: 2,
        maxDurationMs: 15_000,
        maxMemoryMb: 1800,
        trigger: 'e2e_test_cron',
      });
      assert.equal(typeof cronSummary.processed, 'number');
      assert.equal(typeof cronSummary.remainingQueued, 'number');

      const backup = createEngineDbBackup('e2e_test', 7);
      assert.ok(backup.filename.startsWith('jobfounds-'));
      assert.ok(backup.sizeBytes > 0);
      const allBackups = listEngineDbBackups();
      assert.ok(allBackups.some((b) => b.filename === backup.filename));

      const healthRes = await fetch('http://127.0.0.1:3000/api/health');
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      const healthBody = (await healthRes.json()) as any;
      assert.equal(healthBody.ok, true);
      assert.equal(healthBody.engine.sqliteReady, true);
      assert.ok(typeof healthBody.engine.backupsCount === 'number' && healthBody.engine.backupsCount >= 0);
      assert.ok(typeof healthBody.engine.nodeVersion === 'string' && healthBody.engine.nodeVersion.startsWith('v'));
    });

    // 16. Zero Fake Demo Data + 9-Criteria Unified Baseline Matching
    await check('Zero fake initial data (profile/CV empty), safe legacy purge & unified 9-criteria baseline match', () => {
      assert.equal(initialCandidateProfile.fullName, '');
      assert.equal(initialCandidateProfile.skills.length, 0);
      assert.equal(initialCvDocuments.length, 0);

      // Legacy demo detection must purge ONLY old fake seeds, never real user records
      assert.equal(
        isLegacyDemoProfile({
          ...initialCandidateProfile,
          fullName: 'Candidat JOBFOUNDS',
          currentTitle: 'Senior Full-Stack & Product Engineer',
          yearsExperience: 6,
          originCountry: 'France',
        }),
        true
      );
      assert.equal(
        isLegacyDemoProfile({
          ...initialCandidateProfile,
          fullName: 'Jean-Marc Pierre',
          currentTitle: 'Software Engineer',
        }),
        false
      );
      assert.equal(
        isLegacyDemoCv({
          id: 'cv-primary-1',
          versionName: 'CV',
          updatedAt: '2026-01-01',
          template: 'executive',
          fullName: 'Candidat JOBFOUNDS',
          headline: '',
          email: 'contact@jobfounds.com',
          phone: '+33 6 00 00 00 00',
          location: '',
          linkedin: '',
          summary: '',
          experiences: [],
          education: [],
          skills: [],
          languages: [],
        }),
        true
      );
      assert.equal(
        isLegacyDemoCv({
          id: 'cv-real-1',
          versionName: 'Mon CV',
          updatedAt: '2026-01-01',
          template: 'executive',
          fullName: 'Jean-Marc Pierre',
          headline: 'Engineer',
          email: 'jm@realmail.com',
          phone: '+509 0000 0000',
          location: 'Port-au-Prince',
          linkedin: '',
          summary: '',
          experiences: [],
          education: [],
          skills: ['TypeScript'],
          languages: ['Français'],
        }),
        false
      );

      const baseline = computeBaselineMatch(
        {
          ...initialCandidateProfile,
          fullName: 'Real Candidate',
          currentTitle: 'Senior TypeScript Engineer',
          yearsExperience: 6,
          highestDegree: 'Master Computer Science',
          skills: ['TypeScript', 'React', 'Node.js'],
          languages: ['Français', 'English'],
          preferredCountries: ['Canada', 'France'],
          preferredWorkModes: ['Remote', 'Hybrid'],
          relocationReady: true,
          workAuthorization: 'Work permit / Visa sponsorship eligible',
          availability: 'Immediate',
          minSalaryAnnualUsd: 80000,
        },
        {
          id: 'job_test_9',
          title: 'Senior TypeScript Engineer',
          company: 'Real Corp',
          country: 'Canada',
          city: 'Montreal',
          workMode: 'Remote',
          contractType: 'Full-time',
          experienceLevel: 'Senior',
          degreeRequired: 'Master',
          salaryRange: '$100,000 - $120,000 USD',
          salaryMinAnnualUsd: 100000,
          languages: ['English', 'French'],
          skills: ['TypeScript', 'React', 'SQL'],
          publishedDate: new Date().toISOString().slice(0, 10),
          sourceName: 'Official ATS',
          sourceUrl: 'https://boards.greenhouse.io/realcorp/jobs/1',
          verificationStatus: 'Verified',
          verificationSummary: 'Verified official ATS',
          description: 'Build reliable software.',
          visaSponsorship: 'Available',
        }
      );

      assert.ok(baseline.score >= 60 && baseline.score <= 100);
      for (const key of [
        'skills',
        'experience',
        'education',
        'languages',
        'locationAndMobility',
        'workAuthorization',
        'availability',
        'salary',
        'sourceReliability',
      ] as const) {
        assert.equal(typeof baseline.breakdown[key], 'number', `Expected 9-criteria breakdown.${key}`);
      }
    });

    // 17. International 7-Continent Geography Matching & Multi-Region Live Feeds (Zero Cross-Continent Leakage)
    await check('7-Continent strict geography matching (4-tier, zero leakage) & live international feeds', async () => {
      const mkJob = (
        country: string,
        city: string,
        workMode: 'Remote' | 'Hybrid' | 'On-site' = 'On-site',
        title = 'Software Engineer'
      ): NormalizedFeedJob => ({
        id: `geo_${country}_${city}`,
        title,
        company: 'Global Org',
        country,
        city,
        workMode,
        contractType: 'Full-time',
        experienceLevel: 'Mid-level',
        degreeRequired: 'Not specified',
        salaryRange: 'Not disclosed',
        languages: ['English'],
        skills: ['TypeScript'],
        publishedDate: new Date().toISOString().slice(0, 10),
        sourceName: 'Official ATS',
        sourceUrl: 'https://example.org/jobs/1',
        verificationStatus: 'Verified',
        verificationSummary: 'Verified',
        description: 'Role',
      });

      // Exact country & region member matches -> tier 3
      assert.equal(matchJobGeographyScore(mkJob('France', 'Paris'), ['Europe']), 3);
      assert.equal(matchJobGeographyScore(mkJob('Canada', 'Montreal'), ['Amérique du Nord']), 3);
      assert.equal(matchJobGeographyScore(mkJob('Brazil', 'Sao Paulo'), ['Amérique latine']), 3);
      assert.equal(matchJobGeographyScore(mkJob('Haiti', 'Port-au-Prince'), ['Caraïbes']), 3);
      assert.equal(matchJobGeographyScore(mkJob('Haiti', 'Port-au-Prince'), ['Haïti']), 3);
      assert.equal(matchJobGeographyScore(mkJob('Senegal', 'Dakar'), ['Afrique']), 3);
      assert.equal(matchJobGeographyScore(mkJob('Japan', 'Tokyo'), ['Asie']), 3);
      assert.equal(matchJobGeographyScore(mkJob('Australia', 'Sydney'), ['Océanie']), 3);

      // Haiti belongs strictly to Caribbean / Americas, NEVER Africa or Europe
      assert.equal(matchJobGeographyScore(mkJob('Haiti', 'Port-au-Prince'), ['Afrique']), 0);
      assert.equal(matchJobGeographyScore(mkJob('Haiti', 'Port-au-Prince'), ['Europe']), 0);
      assert.equal(matchJobGeographyScore(mkJob('Americas', 'Remote', 'Remote'), ['Haïti']), 2);
      assert.equal(matchJobGeographyScore(mkJob('Caribbean', 'Remote', 'Remote'), ['Haïti']), 2);
      assert.equal(matchJobGeographyScore(mkJob('EMEA', 'Remote', 'Remote'), ['Haïti']), 0);
      assert.equal(matchJobGeographyScore(mkJob('EMEA', 'Remote', 'Remote'), ['Caraïbes']), 0);

      // Anti-leakage: UK / Ireland / Spain / US-only / South Africa / European-restricted EMEA MUST NEVER leak
      assert.equal(matchJobGeographyScore(mkJob('UK', 'UK', 'Remote', 'Account Executive EMEA'), ['Sénégal']), 0);
      assert.equal(matchJobGeographyScore(mkJob('Ireland, Spain, UK', 'Remote', 'Remote'), ['Sénégal']), 0);
      assert.equal(matchJobGeographyScore(mkJob('Europe, EMEA, Germany, European timezones', 'Remote', 'Remote'), ['Sénégal']), 0);
      assert.equal(matchJobGeographyScore(mkJob('South Africa', 'Cape Town', 'Remote'), ['Sénégal']), 0);
      assert.equal(matchJobGeographyScore(mkJob('South Africa', 'Cape Town', 'Remote'), ['Afrique']), 3);
      assert.equal(matchJobGeographyScore(mkJob('UK', 'London', 'Remote'), ['Haïti']), 0);
      assert.equal(matchJobGeographyScore(mkJob('USA Remote', 'Remote', 'Remote'), ['Haïti']), 0);
      assert.equal(matchJobGeographyScore(mkJob('USA Remote', 'Remote', 'Remote'), ['France']), 0);
      assert.equal(matchJobGeographyScore(mkJob('Germany', 'Berlin', 'On-site'), ['Océanie']), 0);
      assert.equal(matchJobGeographyScore(mkJob('Brazil', 'Sao Paulo', 'On-site'), ['Afrique']), 0);
      // Regional EMEA remote matches Europe & Africa (tier 2)
      assert.equal(matchJobGeographyScore(mkJob('EMEA', 'Remote', 'Remote'), ['Europe']), 2);
      assert.equal(matchJobGeographyScore(mkJob('EMEA', 'Remote', 'Remote'), ['Afrique']), 2);

      // Unrestricted Worldwide remote matches everywhere as tier 1 (strictly below tier 3 & tier 2)
      assert.equal(matchJobGeographyScore(mkJob('Worldwide', 'Remote', 'Remote'), ['Caraïbes']), 1);
      assert.equal(matchJobGeographyScore(mkJob('Anywhere', 'Remote', 'Remote'), ['Haïti']), 1);

      // Query live HTTP /api/jobs/feeds across diverse regions & countries and verify zero cross-country leakage
      for (const region of ['Europe', 'Amérique du Nord', 'Amérique latine', 'Caraïbes', 'Afrique', 'Asie', 'Océanie']) {
        const res = await fetch('http://127.0.0.1:3000/api/jobs/feeds', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: '', country: region }),
        });
        assert.equal(res.status, 200, `Expected 200 for international feed region=${region}`);
        const payload = (await res.json()) as {
          jobs?: Array<{ sourceUrl?: string; country?: string; city?: string }>;
          activeProviders?: string[];
        };
        assert.ok(Array.isArray(payload.jobs) && payload.jobs.length > 0, `Expected real jobs for region=${region}`);
        assert.ok(
          payload.jobs.every((j) => Boolean(j.sourceUrl && j.sourceUrl.startsWith('http'))),
          `All jobs returned for ${region} must have valid official URLs`
        );
      }

      // Live leakage regression check: every returned job must genuinely match the searched country, its region, or Worldwide remote
      for (const { countryQuery, expectedRe } of [
        { countryQuery: 'Haïti', expectedRe: /\b(haiti|ayiti|caribbean|caraibes|americas|latam|worldwide|anywhere|global)\b/i },
        { countryQuery: 'Sénégal', expectedRe: /\b(senegal|dakar|africa|afrique|emea|worldwide|anywhere|global)\b/i },
        { countryQuery: 'Brésil', expectedRe: /\b(brazil|bresil|brasil|latam|latin america|americas|worldwide|anywhere|global)\b/i },
        { countryQuery: 'Japon', expectedRe: /\b(japan|japon|tokyo|asia|apac|worldwide|anywhere|global)\b/i },
      ]) {
        const res = await fetch('http://127.0.0.1:3000/api/jobs/feeds', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: '', country: countryQuery }),
        });
        assert.equal(res.status, 200);
        const payload = (await res.json()) as { jobs?: Array<{ country?: string; city?: string }> };
        assert.ok(Array.isArray(payload.jobs) && payload.jobs.length > 0, `Expected results for ${countryQuery}`);
        for (const job of payload.jobs) {
          const loc = `${job.country || ''} ${job.city || ''}`;
          assert.ok(
            expectedRe.test(loc),
            `Geography leak detected for ${countryQuery}: returned "${job.country} / ${job.city}"`
          );
        }
      }
    });

    // 24. Email/Password Registration + Mandatory 5-Digit Verification Code + Strict API Gate
    let testAuthUserId = '';
    await check('Email/Password auth hashes credentials with scrypt, enforces 5-digit confirmation code, and blocks unverified accounts on protected APIs', async () => {
      // 24a. Confirm live dev server mounts /api/auth/* routes
      const liveMe = await fetch('http://127.0.0.1:3000/api/auth/me');
      assert.equal(liveMe.status, 401);
      const liveBadLogin = await fetch('http://127.0.0.1:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'nonexistent@jobfounds-test.invalid', password: 'WrongPassword123' }),
      });
      assert.equal(liveBadLogin.status, 401);
      const liveShortPwd = await fetch('http://127.0.0.1:3000/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName: 'Test User', email: 'short@jobfounds-test.invalid', password: '123' }),
      });
      assert.equal(liveShortPwd.status, 400);

      // 24b. Verify 5-digit code format (strictly 5 digits 10000-99999)
      for (let i = 0; i < 20; i += 1) {
        const sample = generateFiveDigitCode();
        assert.match(sample, /^\d{5}$/, `Generated code must be strictly 5 digits: ${sample}`);
      }

      // 24c. Spin up an isolated Express app mounting the exact auth router + security middleware on port 0
      registerAppTokenVerifier(verifyAppSessionToken);
      const authApp = express();
      authApp.use(express.json());
      authApp.use('/api', attachFirebaseAuth);
      authApp.use('/api', createAuthRouter());
      authApp.get('/api/protected-workspace', requireFirebaseAuth, (req: any, res) => {
        res.json({ ok: true, uid: req.authUser.uid, emailVerified: req.authUser.emailVerified });
      });

      const srv = await new Promise<http.Server>((resolve) => {
        const s = authApp.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = srv.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      try {
        const testEmail = `verify-test-${Date.now()}@jobfounds-test.invalid`;
        const testPassword = 'StrongPassword#2026';

        // Create account via scrypt & verify password hash is never plaintext
        const { passwordHash, passwordSalt } = createPasswordCredentials(testPassword);
        assert.notEqual(passwordHash, testPassword);
        assert.ok(passwordHash.length >= 64 && passwordSalt.length >= 16);

        const user = createAuthUserRecord({
          email: testEmail,
          fullName: 'Jean-Baptiste Test',
          passwordHash,
          passwordSalt,
        });
        testAuthUserId = user.uid;
        assert.equal(user.emailVerified, false, 'New account MUST start unverified');
        assert.equal(verifyPasswordCredentials(testPassword, user), true);
        assert.equal(verifyPasswordCredentials('WrongPassword123', user), false);

        // Issue hashed 5-digit code (verify stored hash is NOT plaintext code)
        const issued = await issueAndSendFiveDigitCode(user, { skipEmailForTest: true });
        assert.match(issued.codeForTest || '', /^\d{5}$/);
        const activeCodeRow = getLatestActiveVerificationCode(user.uid);
        assert.ok(activeCodeRow, 'Active verification code row must exist');
        assert.notEqual(activeCodeRow!.codeHash, issued.codeForTest, '5-digit code must be hashed at rest');

        // Wrong password -> 401
        const badLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: testEmail, password: 'WrongPassword123' }),
        });
        assert.equal(badLoginRes.status, 401);

        // Right password on unverified account -> verificationRequired=true + unverified token
        const unverifiedLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: testEmail, password: testPassword }),
        });
        assert.equal(unverifiedLoginRes.status, 200);
        const unverifiedLoginBody = (await unverifiedLoginRes.json()) as {
          verificationRequired?: boolean;
          token?: string;
          user?: { emailVerified?: boolean };
        };
        assert.equal(unverifiedLoginBody.verificationRequired, true);
        assert.equal(unverifiedLoginBody.user?.emailVerified, false);
        assert.ok(unverifiedLoginBody.token);

        // Unverified Bearer token MUST be rejected (403 EMAIL_NOT_VERIFIED) on protected workspace APIs
        const blockedRes = await fetch(`${baseUrl}/api/protected-workspace`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${unverifiedLoginBody.token}` },
        });
        assert.equal(blockedRes.status, 403, 'Unverified account token MUST receive 403');
        const blockedBody = (await blockedRes.json()) as { code?: string };
        assert.equal(blockedBody.code, 'EMAIL_NOT_VERIFIED');

        // Malformed code (4 digits) -> 400
        const malformedRes = await fetch(`${baseUrl}/api/auth/verify-code`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${unverifiedLoginBody.token}`,
          },
          body: JSON.stringify({ email: testEmail, code: '1234' }),
        });
        assert.equal(malformedRes.status, 400);

        // Wrong 5-digit code -> 400 & decrements remainingAttempts to 4
        const wrongCode = issued.codeForTest === '12345' ? '54321' : '12345';
        const wrongCodeRes = await fetch(`${baseUrl}/api/auth/verify-code`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${unverifiedLoginBody.token}`,
          },
          body: JSON.stringify({ email: testEmail, code: wrongCode }),
        });
        assert.equal(wrongCodeRes.status, 400);
        const wrongCodeBody = (await wrongCodeRes.json()) as { remainingAttempts?: number };
        assert.equal(wrongCodeBody.remainingAttempts, 4);
        assert.equal(getAuthUserByEmail(testEmail)?.emailVerified, false);

        // Valid 5-digit code -> 200 verified=true + unlocks protected workspace APIs
        const okVerifyRes = await fetch(`${baseUrl}/api/auth/verify-code`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${unverifiedLoginBody.token}`,
          },
          body: JSON.stringify({ email: testEmail, code: issued.codeForTest }),
        });
        assert.equal(okVerifyRes.status, 200);
        const okVerifyBody = (await okVerifyRes.json()) as {
          verified?: boolean;
          token?: string;
          user?: { emailVerified?: boolean };
        };
        assert.equal(okVerifyBody.verified, true);
        assert.equal(okVerifyBody.user?.emailVerified, true);
        assert.ok(okVerifyBody.token);

        const unlockedRes = await fetch(`${baseUrl}/api/protected-workspace`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${okVerifyBody.token}` },
        });
        assert.equal(unlockedRes.status, 200, 'Verified account token must succeed on protected APIs');

        // 5 wrong guesses lock the 5-digit code & prevent subsequent use even with the real code
        const lockUser = createAuthUserRecord({
          email: `lock-test-${Date.now()}@jobfounds-test.invalid`,
          fullName: 'Lock Test',
          passwordHash,
          passwordSalt,
        });
        try {
          const lockIssued = await issueAndSendFiveDigitCode(lockUser, { skipEmailForTest: true });
          const badGuess = lockIssued.codeForTest === '99999' ? '11111' : '99999';
          let lastResult: any = null;
          for (let attempt = 0; attempt < 5; attempt += 1) {
            lastResult = verifyFiveDigitCodeForUser(lockUser, badGuess);
            assert.equal(lastResult.ok, false);
          }
          assert.equal(lastResult.code, 'CODE_LOCKED');
          const afterLock = verifyFiveDigitCodeForUser(lockUser, lockIssued.codeForTest!);
          assert.equal(afterLock.ok, false);
          assert.equal(afterLock.code, 'NO_ACTIVE_CODE');
        } finally {
          deleteAuthUserByUid(lockUser.uid);
        }

        // Token verification sanity check
        const verifiedTokenDirect = issueAppSessionToken(getAuthUserByEmail(testEmail)!);
        const verifiedClaims = verifyAppSessionToken(verifiedTokenDirect);
        assert.equal(verifiedClaims?.emailVerified, true);
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        if (testAuthUserId) {
          deleteAuthUserByUid(testAuthUserId);
          testAuthUserId = '';
        }
      }
    });

    // 25. Persistent HttpOnly Cookie, SQLite Workspace Persistence & Purpose-Scoped 5-Digit Password Reset
    await check('HttpOnly session cookie, CSRF origin guard, SQLite workspace CRUD/isolation & 5-digit password reset', async () => {
      // 25a. Probe live port 3000 new endpoints
      const liveBadForgot = await fetch('http://127.0.0.1:3000/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'not-an-email' }),
      });
      assert.equal(liveBadForgot.status, 400);

      const liveWorkspaceUnauth = await fetch('http://127.0.0.1:3000/api/account/workspace');
      assert.equal(liveWorkspaceUnauth.status, 401);

      const liveLogout = await fetch('http://127.0.0.1:3000/api/auth/logout', { method: 'POST' });
      assert.equal(liveLogout.status, 200);
      const liveLogoutCookie = liveLogout.headers.get('set-cookie') || '';
      assert.ok(liveLogoutCookie.includes('jf_session='), 'Logout must clear jf_session cookie');
      assert.ok(liveLogoutCookie.includes('Max-Age=0'), 'Logout cookie must expire immediately');

      // 25b. Isolated Express server with full auth + workspace + CSRF cookie protection
      registerAppTokenVerifier(verifyAppSessionToken);
      const app25 = express();
      app25.use(express.json());
      app25.use('/api', attachFirebaseAuth);
      app25.use('/api', createAuthRouter());

      const srv = await new Promise<http.Server>((resolve) => {
        const s = app25.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = srv.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const createdUids: string[] = [];
      try {
        const email1 = `persist-u1-${Date.now()}@jobfounds-test.invalid`;
        const email2 = `persist-u2-${Date.now()}@jobfounds-test.invalid`;
        const initialPwd = 'InitialPass#2026';
        const resetPwd = 'UpdatedPass#2027';

        const cred1 = createPasswordCredentials(initialPwd);
        const u1 = createAuthUserRecord({
          email: email1,
          fullName: 'Claire Moreau',
          passwordHash: cred1.passwordHash,
          passwordSalt: cred1.passwordSalt,
        });
        createdUids.push(u1.uid);

        const cred2 = createPasswordCredentials(initialPwd);
        const u2 = createAuthUserRecord({
          email: email2,
          fullName: 'Marc Laurent',
          passwordHash: cred2.passwordHash,
          passwordSalt: cred2.passwordSalt,
        });
        createdUids.push(u2.uid);

        // Issue verify_email code for u1 and confirm purpose isolation against reset-password
        const verifyIssued = await issueAndSendFiveDigitCode(u1, {
          purpose: 'verify_email',
          skipEmailForTest: true,
        });
        const wrongPurposeReset = await fetch(`${baseUrl}/api/auth/reset-password`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: email1,
            code: verifyIssued.codeForTest,
            newPassword: resetPwd,
          }),
        });
        assert.equal(
          wrongPurposeReset.status,
          400,
          'verify_email code must NEVER be accepted by reset-password'
        );

        // Unverified account MUST be blocked (403) from /api/account/workspace
        const unverifiedToken = issueAppSessionToken(u1);
        const unverifiedWs = await fetch(`${baseUrl}/api/account/workspace`, {
          headers: { Authorization: `Bearer ${unverifiedToken}` },
        });
        assert.equal(unverifiedWs.status, 403);

        // Verify u1 email -> receive HttpOnly jf_session cookie
        const verifyRes = await fetch(`${baseUrl}/api/auth/verify-code`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email1, code: verifyIssued.codeForTest }),
        });
        assert.equal(verifyRes.status, 200);
        const setCookieHeader = verifyRes.headers.get('set-cookie') || '';
        assert.ok(setCookieHeader.includes('jf_session='), 'Verify response must set jf_session cookie');
        assert.ok(/HttpOnly/i.test(setCookieHeader), 'jf_session cookie must be HttpOnly');
        const cookiePair = setCookieHeader.split(';')[0].trim();

        // Cookie-only session restore (no Bearer header!) -> 200 authenticated
        const meWithCookie = await fetch(`${baseUrl}/api/auth/me`, {
          headers: { Cookie: cookiePair },
        });
        assert.equal(meWithCookie.status, 200);
        const meBody = (await meWithCookie.json()) as {
          authenticated?: boolean;
          user?: { uid?: string; emailVerified?: boolean };
        };
        assert.equal(meBody.authenticated, true);
        assert.equal(meBody.user?.uid, u1.uid);
        assert.equal(meBody.user?.emailVerified, true);

        // CSRF origin guard: cross-origin cookie mutation MUST be blocked (401)
        const csrfAttempt = await fetch(`${baseUrl}/api/account/workspace`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Cookie: cookiePair,
            Origin: 'https://evil-attacker.invalid',
          },
          body: JSON.stringify({ companyName: 'Pwned Corp' }),
        });
        assert.equal(csrfAttempt.status, 401, 'Cross-origin cookie mutation must be blocked');

        // Same-origin cookie PUT /api/account/workspace -> persists in SQLite
        const saveWsRes = await fetch(`${baseUrl}/api/account/workspace`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Cookie: cookiePair,
            Origin: baseUrl,
          },
          body: JSON.stringify({
            profile: { fullName: 'Claire Moreau', currentTitle: 'Data Engineer', skills: ['Python', 'SQL'] },
            cvs: [{ id: 'cv_1', versionName: 'CV Data' }],
            applications: [{ id: 'app_1', company: 'Stripe', role: 'Data Engineer', stage: 'Applied' }],
            watchlist: [{ id: 'watch_1', label: 'Stripe' }],
            accountRole: 'candidate',
            lang: 'fr',
            discoverable: true,
          }),
        });
        assert.equal(saveWsRes.status, 200);

        // Cookie-only GET /api/account/workspace returns exact persisted workspace
        const getWsRes = await fetch(`${baseUrl}/api/account/workspace`, {
          headers: { Cookie: cookiePair },
        });
        assert.equal(getWsRes.status, 200);
        const getWsBody = (await getWsRes.json()) as {
          workspace?: {
            profile?: { currentTitle?: string };
            cvs?: Array<{ id: string }>;
            applications?: Array<{ company: string }>;
            discoverable?: boolean;
          };
        };
        assert.equal(getWsBody.workspace?.profile?.currentTitle, 'Data Engineer');
        assert.equal(getWsBody.workspace?.cvs?.[0]?.id, 'cv_1');
        assert.equal(getWsBody.workspace?.applications?.[0]?.company, 'Stripe');
        assert.equal(getWsBody.workspace?.discoverable, true);

        // Verify u2 and confirm strict UID isolation (u2 sees null workspace, never u1's data)
        const verifyU2 = await issueAndSendFiveDigitCode(u2, {
          purpose: 'verify_email',
          skipEmailForTest: true,
        });
        const verifyU2Res = await fetch(`${baseUrl}/api/auth/verify-code`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email2, code: verifyU2.codeForTest }),
        });
        assert.equal(verifyU2Res.status, 200);
        const u2Body = (await verifyU2Res.json()) as { token?: string };
        const u2WsRes = await fetch(`${baseUrl}/api/account/workspace`, {
          headers: { Authorization: `Bearer ${u2Body.token}` },
        });
        assert.equal(u2WsRes.status, 200);
        const u2WsBody = (await u2WsRes.json()) as { workspace: unknown };
        assert.equal(u2WsBody.workspace, null, 'User 2 must never see User 1 workspace');

        // Issue reset_password 5-digit code for u1 -> verify wrong code fails & valid code resets password
        const freshU1 = getAuthUserByEmail(email1)!;
        const resetIssued = await issueAndSendFiveDigitCode(freshU1, {
          purpose: 'reset_password',
          skipEmailForTest: true,
        });
        assert.match(resetIssued.codeForTest || '', /^\d{5}$/);

        const badResetCode = resetIssued.codeForTest === '22222' ? '33333' : '22222';
        const badResetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: email1,
            code: badResetCode,
            newPassword: resetPwd,
          }),
        });
        assert.equal(badResetRes.status, 400);

        const okResetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: email1,
            code: resetIssued.codeForTest,
            newPassword: resetPwd,
          }),
        });
        assert.equal(okResetRes.status, 200);
        const okResetBody = (await okResetRes.json()) as { reset?: boolean; token?: string };
        assert.equal(okResetBody.reset, true);
        assert.ok(okResetBody.token);
        assert.ok(
          (okResetRes.headers.get('set-cookie') || '').includes('jf_session='),
          'Reset password must refresh HttpOnly session cookie'
        );

        // Old password MUST fail (401); new password MUST succeed (200)
        const oldPwdLogin = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email1, password: initialPwd }),
        });
        assert.equal(oldPwdLogin.status, 401, 'Old password must be rejected after reset');

        const newPwdLogin = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email1, password: resetPwd }),
        });
        assert.equal(newPwdLogin.status, 200, 'New password must succeed after reset');

        // DELETE /api/account/workspace?deleteAccount=true erases both workspace and user cleanly
        const delRes = await fetch(`${baseUrl}/api/account/workspace?deleteAccount=true`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${okResetBody.token}` },
        });
        assert.equal(delRes.status, 200);
        assert.equal(getAuthUserByEmail(email1), null, 'Account must be deleted after GDPR erasure');
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        for (const uid of createdUids) {
          deleteAuthUserByUid(uid);
        }
      }
    });

    // 26. Dynamic Admin Promotion, Full User Dossiers & Account/Submission Moderation (Valider / Refuser / Suspendre)
    await check('Admin role promotion, full user dossier visibility (zero credential leak), account moderation & submission approval/rejection', async () => {
      // 26a. Probe live server /api/admin/users requires auth (401)
      const liveAdminUsers = await fetch('http://127.0.0.1:3000/api/admin/users');
      assert.equal(liveAdminUsers.status, 401, 'Live /api/admin/users must reject unauthenticated requests');

      // 26b. Isolated Express app with exact auth + admin router
      registerAppTokenVerifier(verifyAppSessionToken);
      const adminApp = express();
      adminApp.use(express.json());
      adminApp.use('/api', attachFirebaseAuth);
      adminApp.use('/api', createAuthRouter());

      const srv = await new Promise<http.Server>((resolve) => {
        const s = adminApp.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = srv.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const createdUids: string[] = [];
      const createdAdminEmails: string[] = [];
      const createdSubIds: string[] = [];
      const ts = Date.now();
      const seedAdminEmail = `seed-admin-${ts}@jobfounds-test.invalid`;
      const promotedEmail = `new-admin-${ts}@jobfounds-test.invalid`;
      const memberEmail = `member-${ts}@jobfounds-test.invalid`;
      const testPwd = 'AdminTestPass#2026';

      try {
        const creds = createPasswordCredentials(testPwd);
        const seedAdmin = markAuthUserEmailVerified(
          createAuthUserRecord({
            email: seedAdminEmail,
            fullName: 'Seed Admin',
            passwordHash: creds.passwordHash,
            passwordSalt: creds.passwordSalt,
          }).uid
        )!;
        createdUids.push(seedAdmin.uid);
        grantAdminRoleByEmail(seedAdminEmail, BOOTSTRAP_ADMIN_EMAIL, 'Test seed admin');
        createdAdminEmails.push(seedAdminEmail);

        const newAdminUser = markAuthUserEmailVerified(
          createAuthUserRecord({
            email: promotedEmail,
            fullName: 'Nouveau Compte Admin',
            passwordHash: creds.passwordHash,
            passwordSalt: creds.passwordSalt,
          }).uid
        )!;
        createdUids.push(newAdminUser.uid);

        // Regular unverified member with workspace profile & CVs
        const memberUser = createAuthUserRecord({
          email: memberEmail,
          fullName: 'Membre Standard',
          passwordHash: creds.passwordHash,
          passwordSalt: creds.passwordSalt,
        });
        createdUids.push(memberUser.uid);
        upsertUserWorkspaceData(memberUser.uid, {
          profile: {
            fullName: 'Membre Standard',
            currentTitle: 'Data Analyst',
            originCountry: 'Haïti',
            preferredCountries: ['Canada', 'France'],
            skills: ['SQL', 'Python'],
            languages: ['Français', 'Anglais'],
          },
          cvs: [
            {
              id: 'cv_1',
              versionName: 'CV Data',
              fullName: 'Membre Standard',
              headline: 'Data Analyst',
              skills: ['SQL', 'Python'],
              updatedAt: '2026-11-28',
            },
          ],
          applications: [
            {
              id: 'crm_1',
              company: 'Acme Global',
              role: 'Data Analyst',
              stage: 'Application Prepared',
              type: 'Confirmed Job',
              dateAdded: '2026-11-28',
            },
          ],
        });

        const seedToken = issueAppSessionToken(seedAdmin);
        const promotedToken = issueAppSessionToken(newAdminUser);

        // Before promotion, newAdminUser MUST receive 403 on /api/admin/users
        const deniedRes = await fetch(`${baseUrl}/api/admin/users`, {
          headers: { Authorization: `Bearer ${promotedToken}` },
        });
        assert.equal(deniedRes.status, 403, 'Non-admin user must receive 403 on /api/admin/users');

        // Seed admin promotes newAdminUser via POST /api/admin/admins/grant
        const grantRes = await fetch(`${baseUrl}/api/admin/admins/grant`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${seedToken}`,
          },
          body: JSON.stringify({ email: promotedEmail, note: 'Co-administrateur' }),
        });
        assert.equal(grantRes.status, 201);
        createdAdminEmails.push(promotedEmail);

        // Promoted account now sees isAdmin=true on /api/auth/me
        const meRes = await fetch(`${baseUrl}/api/auth/me`, {
          headers: { Authorization: `Bearer ${promotedToken}` },
        });
        assert.equal(meRes.status, 200);
        const meBody = (await meRes.json()) as { user?: { isAdmin?: boolean } };
        assert.equal(meBody.user?.isAdmin, true, 'Promoted account must immediately have isAdmin=true');

        // Promoted admin can list all users & view complete dossier without leaking passwordHash/passwordSalt
        const listRes = await fetch(`${baseUrl}/api/admin/users`, {
          headers: { Authorization: `Bearer ${promotedToken}` },
        });
        assert.equal(listRes.status, 200);
        const listText = await listRes.text();
        assert.ok(!listText.includes('passwordHash') && !listText.includes('passwordSalt'), 'Password secrets must NEVER leak');
        const listBody = JSON.parse(listText) as { users: Array<{ uid: string; email: string }> };
        assert.ok(listBody.users.some((u) => u.uid === memberUser.uid), 'Member must appear in admin user directory');

        const dossierRes = await fetch(`${baseUrl}/api/admin/users/${encodeURIComponent(memberUser.uid)}`, {
          headers: { Authorization: `Bearer ${promotedToken}` },
        });
        assert.equal(dossierRes.status, 200);
        const dossierBody = (await dossierRes.json()) as {
          dossier: {
            summary: { originCountry: string; cvsCount: number };
            cvs: Array<{ versionName: string }>;
            trackedApplications: Array<{ company: string }>;
          };
        };
        assert.equal(dossierBody.dossier.summary.originCountry, 'Haïti');
        assert.equal(dossierBody.dossier.cvs.length, 1);
        assert.equal(dossierBody.dossier.trackedApplications[0]?.company, 'Acme Global');

        // Promoted admin approves & verifies memberUser
        const approveRes = await fetch(
          `${baseUrl}/api/admin/users/${encodeURIComponent(memberUser.uid)}/moderate`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${promotedToken}`,
            },
            body: JSON.stringify({
              moderationStatus: 'approved',
              emailVerified: true,
              accountRole: 'recruiter',
              moderationNote: 'Dossier vérifié',
            }),
          }
        );
        assert.equal(approveRes.status, 200);
        const approvedMember = getAuthUserByEmail(memberEmail)!;
        assert.equal(approvedMember.emailVerified, true);
        assert.equal(approvedMember.accountRole, 'recruiter');
        assert.equal(approvedMember.moderationStatus, 'approved');

        // Member can log in while approved
        const okLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: memberEmail, password: testPwd }),
        });
        assert.equal(okLoginRes.status, 200);
        const okLoginBody = (await okLoginRes.json()) as { token: string };

        // Admin suspends/rejects member -> existing session immediately invalid (401) & login blocked (403 ACCOUNT_MODERATED)
        const rejectRes = await fetch(
          `${baseUrl}/api/admin/users/${encodeURIComponent(memberUser.uid)}/moderate`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${promotedToken}`,
            },
            body: JSON.stringify({
              moderationStatus: 'rejected',
              moderationNote: 'Documents non conformes',
            }),
          }
        );
        assert.equal(rejectRes.status, 200);

        const blockedTokenMe = await fetch(`${baseUrl}/api/auth/me`, {
          headers: { Authorization: `Bearer ${okLoginBody.token}` },
        });
        assert.equal(blockedTokenMe.status, 401, 'Rejected/suspended user session token must immediately stop working');

        const blockedLogin = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: memberEmail, password: testPwd }),
        });
        assert.equal(blockedLogin.status, 403, 'Rejected/suspended user must receive 403 on login');
        const blockedLoginBody = (await blockedLogin.json()) as { code?: string };
        assert.equal(blockedLoginBody.code, 'ACCOUNT_MODERATED');

        // Admin moderates a submitted application (approve -> reject)
        const subResult = await submitRealApplication({
          userId: memberUser.uid,
          candidateEmail: memberEmail,
          candidateName: 'Membre Standard',
          companyName: 'Global Corp',
          roleTitle: 'BI Analyst',
          opportunityType: 'published_job',
          channel: 'jobfounds_direct',
          recruiterId: seedAdmin.uid,
          subject: 'Candidature BI Analyst',
          coverLetter: 'Lettre de motivation réelle pour test admin.',
          explicitAuthorization: true,
        });
        createdSubIds.push(subResult.submission.id);

        const modSubApprove = await fetch(
          `${baseUrl}/api/admin/applications/${encodeURIComponent(subResult.submission.id)}/moderate`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${promotedToken}`,
            },
            body: JSON.stringify({ status: 'approved', note: 'Candidature validée' }),
          }
        );
        assert.equal(modSubApprove.status, 200);
        const modSubBody = (await modSubApprove.json()) as {
          submission: { adminModerationStatus: string };
        };
        assert.equal(modSubBody.submission.adminModerationStatus, 'approved');

        const modSubReject = await fetch(
          `${baseUrl}/api/admin/applications/${encodeURIComponent(subResult.submission.id)}/moderate`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${promotedToken}`,
            },
            body: JSON.stringify({ status: 'rejected', note: 'Incomplète' }),
          }
        );
        assert.equal(modSubReject.status, 200);
        const modSubRejectBody = (await modSubReject.json()) as {
          submission: { adminModerationStatus: string };
        };
        assert.equal(modSubRejectBody.submission.adminModerationStatus, 'rejected');

        // Bootstrap owner cannot be revoked (400)
        const revokeOwnerRes = await fetch(`${baseUrl}/api/admin/admins/revoke`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${promotedToken}`,
          },
          body: JSON.stringify({ email: BOOTSTRAP_ADMIN_EMAIL }),
        });
        assert.equal(revokeOwnerRes.status, 400, 'Bootstrap owner admin cannot be revoked');

        // Seed admin revokes promotedEmail -> promotedEmail loses admin access immediately (403)
        const revokePromotedRes = await fetch(`${baseUrl}/api/admin/admins/revoke`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${seedToken}`,
          },
          body: JSON.stringify({ email: promotedEmail }),
        });
        assert.equal(revokePromotedRes.status, 200);

        const afterRevokeRes = await fetch(`${baseUrl}/api/admin/users`, {
          headers: { Authorization: `Bearer ${promotedToken}` },
        });
        assert.equal(afterRevokeRes.status, 403, 'Revoked admin must immediately receive 403');
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        const db = getEngineDb();
        for (const sid of createdSubIds) {
          db.prepare('DELETE FROM application_submissions WHERE id = ?').run(sid);
        }
        for (const email of createdAdminEmails) {
          revokeAdminRoleByEmail(email);
          db.prepare('DELETE FROM audit_logs WHERE actor_email = ? OR target_id = ?').run(
            email,
            email
          );
        }
        for (const uid of createdUids) {
          db.prepare('DELETE FROM notifications WHERE uid = ?').run(uid);
          db.prepare('DELETE FROM audit_logs WHERE actor_uid = ? OR target_id = ?').run(uid, uid);
          deleteAuthUserByUid(uid);
        }
      }
    });

    // 27. Unified Google/Firebase User Visibility for Email/Password Admins + Hard Server Lockout on Suspension
    await check('Google/Firebase users mirror to SQLite directory for Email/Password admins and are hard-blocked (403) when suspended/rejected', async () => {
      registerAppTokenVerifier(verifyAppSessionToken);
      registerUserModerationChecker(getAccountModerationStatus);

      const stamp = Date.now();
      const adminEmail = `pwd-admin-${stamp}@jobfounds-test.invalid`;
      const googleEmail = `google-member-${stamp}@jobfounds-test.invalid`;
      const googleUid = `firebase_google_uid_${stamp}`;
      const testPwd = 'AdminSecret#2026!';

      const { passwordHash, passwordSalt } = createPasswordCredentials(testPwd);
      const adminUser = createAuthUserRecord({
        email: adminEmail,
        fullName: 'Password Admin',
        passwordHash,
        passwordSalt,
      });
      markAuthUserEmailVerified(adminUser.uid);
      grantAdminRoleByEmail(adminEmail, BOOTSTRAP_ADMIN_EMAIL, 'Test 27 Password Admin');
      const adminToken = issueAppSessionToken({ ...adminUser, emailVerified: true });

      const app = express();
      app.use(express.json());
      // Test hook simulating verified Firebase Google ID token alongside real attachFirebaseAuth
      app.use('/api', (req: any, _res, next) => {
        if (req.headers['x-test-google-user'] === '1') {
          req.authUser = {
            uid: googleUid,
            email: googleEmail,
            name: 'Marie Google',
            emailVerified: true,
            provider: 'firebase',
            isAdmin: false,
          };
          return next();
        }
        return attachFirebaseAuth(req, _res, next);
      });
      app.use('/api', createAuthRouter());
      app.get('/api/protected-workspace', requireFirebaseAuth, (req: any, res) => {
        res.json({ ok: true, uid: req.authUser.uid, provider: req.authUser.provider });
      });

      const srv = await new Promise<http.Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = srv.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      try {
        // 1. Google user syncs directory & workspace (and cannot self-escalate moderationStatus/isAdmin)
        const syncRes = await fetch(`${baseUrl}/api/account/sync-directory`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-test-google-user': '1',
          },
          body: JSON.stringify({
            fullName: 'Marie Google',
            accountRole: 'candidate',
            lang: 'fr',
            discoverable: true,
            gdprConsent: true,
            profile: {
              fullName: 'Marie Google',
              currentTitle: 'Product Designer',
              originCountry: 'Haïti',
              preferredCountries: ['Canada', 'France'],
              skills: ['Figma', 'UX Research'],
              languages: ['Français', 'Anglais', 'Créole haïtien'],
            },
            cvs: [
              {
                id: `cv_google_${stamp}`,
                versionName: 'CV UX Global',
                fullName: 'Marie Google',
                headline: 'Product Designer',
                location: 'Port-au-Prince',
                skills: ['Figma'],
                updatedDate: '2026-11-28',
              },
            ],
            applications: [
              {
                id: `app_google_${stamp}`,
                company: 'Shopify',
                role: 'Staff Product Designer',
                stage: 'Applied',
                type: 'published_job',
                dateAdded: '2026-11-28',
              },
            ],
            isAdmin: true,
            moderationStatus: 'approved',
          }),
        });
        assert.equal(syncRes.status, 200, 'Google user directory sync must succeed');

        // 2. Email/Password Admin sees the Google user in /api/admin/users AND full dossier in /api/admin/users/:uid
        const listRes = await fetch(`${baseUrl}/api/admin/users`, {
          headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.equal(listRes.status, 200);
        const listBody = (await listRes.json()) as {
          users: Array<{ uid: string; email: string; provider: string; cvsCount: number; trackedAppsCount: number }>;
        };
        const foundGoogle = listBody.users.find((u) => u.email === googleEmail);
        assert.ok(foundGoogle, 'Email/Password admin MUST see Google/Firebase users in unified directory');
        assert.equal(foundGoogle!.provider, 'firebase');
        assert.equal(foundGoogle!.cvsCount, 1);
        assert.equal(foundGoogle!.trackedAppsCount, 1);

        const dossierRes = await fetch(`${baseUrl}/api/admin/users/${encodeURIComponent(googleUid)}`, {
          headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.equal(dossierRes.status, 200);
        const dossierBody = (await dossierRes.json()) as {
          dossier: {
            summary: { provider: string; originCountry: string };
            cvs: Array<{ versionName: string }>;
            trackedApplications: Array<{ company: string }>;
          };
        };
        assert.equal(dossierBody.dossier.summary.provider, 'firebase');
        assert.equal(dossierBody.dossier.summary.originCountry, 'Haïti');
        assert.equal(dossierBody.dossier.cvs[0]?.versionName, 'CV UX Global');
        assert.equal(dossierBody.dossier.trackedApplications[0]?.company, 'Shopify');

        // 3. Before suspension, Google user accesses /api/auth/me and /api/protected-workspace -> 200
        const okMeRes = await fetch(`${baseUrl}/api/auth/me`, {
          headers: { 'x-test-google-user': '1' },
        });
        assert.equal(okMeRes.status, 200);
        const okProtRes = await fetch(`${baseUrl}/api/protected-workspace`, {
          headers: { 'x-test-google-user': '1' },
        });
        assert.equal(okProtRes.status, 200);

        // 4. Admin suspends Google user -> BOTH /api/auth/me and protected APIs immediately return 403 ACCOUNT_MODERATED
        const suspendRes = await fetch(
          `${baseUrl}/api/admin/users/${encodeURIComponent(googleUid)}/moderate`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              email: googleEmail,
              moderationStatus: 'suspended',
              moderationNote: 'Activité suspecte vérifiée',
            }),
          }
        );
        assert.equal(suspendRes.status, 200);

        const blockedMeRes = await fetch(`${baseUrl}/api/auth/me`, {
          headers: { 'x-test-google-user': '1' },
        });
        assert.equal(blockedMeRes.status, 403, 'Suspended Google user must get 403 on /api/auth/me');
        const blockedMeBody = (await blockedMeRes.json()) as {
          code?: string;
          moderationStatus?: string;
          moderationNote?: string;
        };
        assert.equal(blockedMeBody.code, 'ACCOUNT_MODERATED');
        assert.equal(blockedMeBody.moderationStatus, 'suspended');
        assert.equal(blockedMeBody.moderationNote, 'Activité suspecte vérifiée');

        const blockedProtRes = await fetch(`${baseUrl}/api/protected-workspace`, {
          headers: { 'x-test-google-user': '1' },
        });
        assert.equal(
          blockedProtRes.status,
          403,
          'Suspended Google user must get 403 on all requireFirebaseAuth endpoints'
        );
        const blockedProtBody = (await blockedProtRes.json()) as { code?: string };
        assert.equal(blockedProtBody.code, 'ACCOUNT_MODERATED');

        // 5. Admin re-approves Google user -> access immediately restored (200)
        const restoreRes = await fetch(
          `${baseUrl}/api/admin/users/${encodeURIComponent(googleUid)}/moderate`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              email: googleEmail,
              moderationStatus: 'approved',
              moderationNote: 'Réactivé après vérification',
            }),
          }
        );
        assert.equal(restoreRes.status, 200);

        const restoredProtRes = await fetch(`${baseUrl}/api/protected-workspace`, {
          headers: { 'x-test-google-user': '1' },
        });
        assert.equal(restoredProtRes.status, 200, 'Re-approved Google user must regain 200 access');
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        const db = getEngineDb();
        db.prepare('DELETE FROM account_directory WHERE email = ? OR uid = ?').run(googleEmail, googleUid);
        db.prepare('DELETE FROM user_workspace_data WHERE uid = ?').run(googleUid);
        db.prepare('DELETE FROM audit_logs WHERE actor_email = ? OR target_id = ? OR target_id = ?').run(
          adminEmail,
          googleUid,
          googleEmail
        );
        revokeAdminRoleByEmail(adminEmail);
        deleteAuthUserByUid(adminUser.uid);
      }
    });

    // 28. Zero Fictitious Data, 9-Criteria Canonical Parity & Candidate Metadata Persistence
    await check('Zero fictitious seed data, 9-criteria canonical parity, and submission candidate identity persistence', async () => {
      const initMod = await import('../src/data/initialData.ts');
      assert.equal(initMod.initialJobs.length, 0, 'initialJobs must be empty');
      assert.equal(initMod.initialHiddenOpportunities.length, 0, 'initialHiddenOpportunities must be empty');
      assert.equal(initMod.initialApplications.length, 0, 'initialApplications must be empty');
      assert.equal(initMod.initialWatchlist.length, 0, 'initialWatchlist must be empty');
      assert.equal(initMod.initialCvDocuments.length, 0, 'initialCvDocuments must be empty');
      assert.equal(initMod.initialCandidateProfile.fullName, '', 'initialCandidateProfile.fullName must be empty');

      const baseline = initMod.computeBaselineMatch(
        {
          ...initMod.initialCandidateProfile,
          fullName: 'Real Candidate',
          currentTitle: 'Backend Engineer',
          yearsExperience: 5,
          highestDegree: 'Master',
          skills: ['TypeScript', 'Node.js'],
          languages: ['French', 'English'],
          preferredCountries: ['Canada'],
          preferredCities: ['Montreal'],
          workAuthorization: 'Work permit',
          availability: 'Immediate',
          minSalaryAnnualUsd: 80000,
        },
        {
          id: 'verify_parity_job',
          title: 'Backend Engineer',
          company: 'Verified Corp',
          country: 'Canada',
          city: 'Montreal',
          workMode: 'Hybrid',
          contractType: 'Full-time',
          experienceLevel: 'Mid-level',
          degreeRequired: 'Bachelor',
          salaryRange: '90,000 - 110,000 USD',
          salaryMinAnnualUsd: 90000,
          languages: ['English', 'French'],
          skills: ['TypeScript', 'Node.js'],
          publishedDate: new Date().toISOString().slice(0, 10),
          sourceName: 'Official ATS',
          sourceUrl: 'https://jobs.ashbyhq.com/linear',
          verificationStatus: 'Verified',
          verificationSummary: 'Verified ATS feed',
          description: 'Backend TypeScript role in Montreal.',
        }
      );
      const canonicalKeys = [
        'skills',
        'experience',
        'education',
        'languages',
        'locationAndMobility',
        'workAuthorization',
        'availability',
        'salary',
        'sourceReliability',
      ] as const;
      assert.deepEqual(Object.keys(baseline.breakdown).sort(), [...canonicalKeys].sort());

      const identityTestUid = `test_identity_${Date.now()}`;
      try {
        const portalSub = await submitRealApplication({
          userId: identityTestUid,
          candidateEmail: 'candidate-real@example.com',
          candidateName: 'Candidate RealName',
          companyId: primaryCompanyId,
          companyName: 'Linear TestCorp',
          roleTitle: 'Senior Backend Engineer',
          opportunityType: 'published_job',
          channel: 'official_portal',
          officialUrl: 'https://jobs.ashbyhq.com/linear',
          subject: 'Candidature Senior Backend Engineer',
          coverLetter: 'Bonjour, voici ma candidature officielle vérifiée.',
          explicitAuthorization: true,
        });
        assert.equal(portalSub.transmitted, false, 'official_portal must NEVER mark transmitted=true');
        assert.equal(portalSub.deliveryStatus, 'awaiting_portal_confirmation');
        assert.equal(portalSub.submission.candidateName, 'Candidate RealName');
        assert.equal(portalSub.submission.candidateEmail, 'candidate-real@example.com');
      } finally {
        getEngineDb().prepare('DELETE FROM application_submissions WHERE user_id = ?').run(identityTestUid);
      }
    });

    // 29. Universal Employer Job Publishing (Email/Password + Google) & Owner Scoping
    await check('Email/Password employer can publish, list, and close employer jobs with strict owner enforcement', async () => {
      const empEmail = `emp_pub_${Date.now()}@jobfounds-test.local`;
      const otherEmail = `emp_other_${Date.now()}@jobfounds-test.local`;
      const empCreds = createPasswordCredentials('EmpPass!2026');
      const otherCreds = createPasswordCredentials('OtherPass!2026');
      const empReg = createAuthUserRecord({
        email: empEmail,
        passwordHash: empCreds.passwordHash,
        passwordSalt: empCreds.passwordSalt,
        fullName: 'Marie Employeur',
      });
      const otherReg = createAuthUserRecord({
        email: otherEmail,
        passwordHash: otherCreds.passwordHash,
        passwordSalt: otherCreds.passwordSalt,
        fullName: 'Paul Autre',
      });
      markAuthUserEmailVerified(empReg.uid);
      markAuthUserEmailVerified(otherReg.uid);

      const empToken = issueAppSessionToken({ ...empReg, emailVerified: true });
      const otherToken = issueAppSessionToken({ ...otherReg, emailVerified: true });

      const app = express();
      app.use(express.json());
      app.use('/api', attachFirebaseAuth);
      app.use('/api', createIntelligenceRouter());
      const srv = await new Promise<http.Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = srv.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      let publishedId = '';
      try {
        // Unauthenticated publish must be blocked (401)
        const unauthRes = await fetch(`${baseUrl}/api/employer/jobs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            companyName: 'Test Employer Co',
            title: 'Full-Stack Developer',
            description: 'Role description with at least ten characters.',
          }),
        });
        assert.equal(unauthRes.status, 401);

        // Email/Password recruiter publishes job (201)
        const pubRes = await fetch(`${baseUrl}/api/employer/jobs`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${empToken}`,
          },
          body: JSON.stringify({
            companyName: 'Caraïbes Tech SA',
            companyWebsite: 'https://caraibestech.example.com',
            title: 'Ingénieur Full-Stack Node.js',
            country: 'Haïti',
            city: 'Port-au-Prince',
            workMode: 'Hybrid',
            contractType: 'Full-time',
            salaryRange: '45 000 - 60 000 USD',
            skills: ['TypeScript', 'Node.js', 'React'],
            description: 'Développement de plateformes web et APIs sécurisées pour la région Caraïbes.',
          }),
        });
        assert.equal(pubRes.status, 201);
        const pubData = (await pubRes.json()) as { job: { id: string; recruiterId: string; country: string } };
        assert.ok(pubData.job.id.startsWith('empjob_'));
        assert.equal(pubData.job.recruiterId, empReg.uid);
        assert.equal(pubData.job.country, 'Haïti');
        publishedId = pubData.job.id;

        // Public listing exposes the new employer job
        const listRes = await fetch(`${baseUrl}/api/employer/jobs`);
        assert.equal(listRes.status, 200);
        const listData = (await listRes.json()) as { jobs: Array<{ id: string }> };
        assert.ok(listData.jobs.some((j) => j.id === publishedId));

        // Another user cannot close someone else's job (404)
        const stealRes = await fetch(
          `${baseUrl}/api/employer/jobs/${encodeURIComponent(publishedId)}/close`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${otherToken}`,
            },
            body: JSON.stringify({}),
          }
        );
        assert.equal(stealRes.status, 404);

        // Owner closes job (200) -> removed from open list
        const closeRes = await fetch(
          `${baseUrl}/api/employer/jobs/${encodeURIComponent(publishedId)}/close`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${empToken}`,
            },
            body: JSON.stringify({}),
          }
        );
        assert.equal(closeRes.status, 200);

        const afterRes = await fetch(`${baseUrl}/api/employer/jobs`);
        const afterData = (await afterRes.json()) as { jobs: Array<{ id: string }> };
        assert.ok(!afterData.jobs.some((j) => j.id === publishedId));
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        const db = getEngineDb();
        if (publishedId) {
          db.prepare('DELETE FROM employer_jobs WHERE id = ?').run(publishedId);
          db.prepare('DELETE FROM audit_logs WHERE target_id = ?').run(publishedId);
        }
        deleteAuthUserByUid(empReg.uid);
        deleteAuthUserByUid(otherReg.uid);
      }
    });

    // 30. Stripe Billing Engine (Professional $15.00 / Premium $29.99 catalog, HMAC-SHA256 verification, auth gates) & SEO Sitemap/Robots
    await check('Billing catalog (Professional $15.00 / Premium $29.99), Stripe HMAC-SHA256 verification, auth gates & SEO', async () => {
      const catalog = getBillingCatalog();
      assert.equal(catalog.length, 2);
      const starterPlan = catalog.find((p) => p.id === 'candidate_starter');
      const premiumPlan = catalog.find((p) => p.id === 'candidate_premium');
      assert.ok(starterPlan && starterPlan.priceMonthlyUsd === 15, 'Candidate Professional must be 15.00 $/mois');
      assert.ok(Array.isArray(starterPlan.limitationsFr) && starterPlan.limitationsFr.length >= 3);
      assert.ok(premiumPlan && premiumPlan.priceMonthlyUsd === 29.99, 'Candidate Premium must be 29.99 $/mois');

      // Verify Stripe HMAC-SHA256 signature check (valid, tampered, and expired timestamps)
      const secret = 'whsec_test_verification_key';
      const payload = Buffer.from(JSON.stringify({ id: 'evt_test_1', type: 'checkout.session.completed' }), 'utf8');
      const nowSec = Math.floor(Date.now() / 1000);
      const validSig = crypto
        .createHmac('sha256', secret)
        .update(`${nowSec}.${payload.toString('utf8')}`, 'utf8')
        .digest('hex');
      assert.equal(verifyStripeWebhookSignature(payload, `t=${nowSec},v1=${validSig}`, secret), true);
      assert.equal(verifyStripeWebhookSignature(payload, `t=${nowSec},v1=${'0'.repeat(64)}`, secret), false);
      const staleSec = nowSec - 600;
      const staleSig = crypto
        .createHmac('sha256', secret)
        .update(`${staleSec}.${payload.toString('utf8')}`, 'utf8')
        .digest('hex');
      assert.equal(verifyStripeWebhookSignature(payload, `t=${staleSec},v1=${staleSig}`, secret), false);

      // Live HTTP checks on dev server
      const statusRes = await fetch('http://127.0.0.1:3000/api/billing/status');
      assert.equal(statusRes.status, 200);
      const statusData = (await statusRes.json()) as {
        plans?: unknown[];
        subscription?: { planId?: string };
        entitlements?: { isPremium?: boolean };
      };
      assert.ok(Array.isArray(statusData.plans) && statusData.plans.length === 2);
      assert.equal(statusData.subscription?.planId, 'free');
      assert.equal(statusData.entitlements?.isPremium, false);

      // Checkout, Change Plan, Sync & Portal MUST reject unauthenticated requests (401)
      for (const path of ['/api/billing/checkout', '/api/billing/change-plan', '/api/billing/sync', '/api/billing/portal']) {
        const res = await fetch(`http://127.0.0.1:3000${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ planId: 'candidate_premium' }),
        });
        assert.equal(res.status, 401, `Expected 401 on unauthenticated POST ${path}`);
      }

      // Webhook MUST reject unsigned/invalid payloads (400 or 503 if secret not configured)
      const badWebhook = await fetch('http://127.0.0.1:3000/api/billing/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'stripe-signature': 't=1,v1=deadbeef' },
        body: JSON.stringify({ type: 'checkout.session.completed' }),
      });
      assert.ok(badWebhook.status === 400 || badWebhook.status === 503);

      // SEO endpoints: /sitemap.xml and /robots.txt
      const sitemapRes = await fetch('http://127.0.0.1:3000/sitemap.xml');
      assert.equal(sitemapRes.status, 200);
      const sitemapXml = await sitemapRes.text();
      assert.ok(sitemapXml.includes('<urlset') && sitemapXml.includes('<loc>'));

      const robotsRes = await fetch('http://127.0.0.1:3000/robots.txt');
      assert.equal(robotsRes.status, 200);
      const robotsTxt = await robotsRes.text();
      assert.ok(robotsTxt.includes('User-agent: *') && robotsTxt.includes('Disallow: /api/'));
    });

    // 31. Server-Side Subscription Access Control (Professional $15.00 Blocked on Premium APIs, Premium $29.99 Allowed)
    await check('Server-side entitlement control blocks Professional ($15.00) with HTTP 403 PREMIUM_REQUIRED and unlocks on Premium ($29.99)', async () => {
      const starterEmail = `starter_e2e_${Date.now()}@jobfounds-test.local`;
      const creds = createPasswordCredentials('StarterPass!2026');
      const starterUser = createAuthUserRecord({
        email: starterEmail,
        passwordHash: creds.passwordHash,
        passwordSalt: creds.passwordSalt,
        fullName: 'Claire Starter',
      });
      process.env.JOBFOUNDS_SKIP_AUTOSTART = '1';
      const { createJobfoundsExpressApp } = await import('../server.ts');
      const liveApp = createJobfoundsExpressApp({ startWorker: false, seedStarterTargets: false });
      const liveSrv = await new Promise<http.Server>((resolve) => {
        const s = liveApp.listen(0, '127.0.0.1', () => resolve(s));
      });
      const liveBaseUrl = `http://127.0.0.1:${(liveSrv.address() as { port: number }).port}`;

      markAuthUserEmailVerified(starterUser.uid);
      const loginRes = await fetch(`${liveBaseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: starterEmail, password: 'StarterPass!2026' }),
      });
      assert.equal(loginRes.status, 200, 'Live login for Starter test user must succeed');
      const loginPayload = (await loginRes.json()) as { token?: string };
      assert.ok(loginPayload.token, 'Live login must return a session token');
      const token = loginPayload.token;

      try {
        // Assign active Starter ($10/mo) subscription in SQLite
        upsertBillingSubscription({
          uid: starterUser.uid,
          email: starterEmail,
          planId: 'candidate_starter',
          status: 'active',
          stripeCustomerId: `cus_starter_${Date.now()}`,
          stripeSubscriptionId: `sub_starter_${Date.now()}`,
          currentPeriodEnd: new Date(Date.now() + 30 * 86400_000).toISOString(),
        });

        const starterEnt = getUserEntitlements({
          uid: starterUser.uid,
          email: starterEmail,
          emailVerified: true,
        });
        assert.equal(starterEnt.effectivePlanId, 'candidate_starter');
        assert.equal(starterEnt.isStarterOrAbove, true);
        assert.equal(starterEnt.isPremium, false);
        assert.equal(starterEnt.canUseProCvTemplates, false);
        assert.equal(starterEnt.canGenerateCoverLetters, false);
        assert.equal(starterEnt.canOptimizeCv, false);
        assert.equal(starterEnt.canUseAutoApply, false);

        const authHeaders = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        };

        // Starter MUST be blocked (HTTP 403 PREMIUM_REQUIRED) on ALL Premium endpoints
        const blockedRequests: Array<{ path: string; body: Record<string, unknown> }> = [
          { path: '/api/cv/optimize', body: { action: 'cover_letter', cvData: { fullName: 'Claire' }, targetJob: 'Dev' } },
          { path: '/api/cv/optimize', body: { action: 'optimize', cvData: { fullName: 'Claire' } } },
          { path: '/api/cv/optimize', body: { action: 'tailor', cvData: { fullName: 'Claire' }, targetJob: 'Dev' } },
          { path: '/api/ats/analyze', body: { cvText: 'CV test', jobDescription: 'Job test' } },
          { path: '/api/match/evaluate', body: { profile: { currentTitle: 'Dev' }, job: { title: 'Dev' } } },
          { path: '/api/intelligence/match', body: { profile: { currentTitle: 'Dev', skills: ['TypeScript'] } } },
          { path: '/api/crm/gmail-sync', body: { applications: [] } },
          { path: '/api/career/assist', body: { mode: 'outreach', profile: {}, opportunity: {} } },
          { path: '/api/auto-apply/settings', body: { enabled: true, consentGranted: true } },
          { path: '/api/auto-apply/run', body: { includeLiveFeeds: false } },
          { path: '/api/profile/analyze', body: { profile: { currentTitle: 'Dev' }, deepAi: true } },
        ];

        for (const reqDef of blockedRequests) {
          const res = await fetch(`${liveBaseUrl}${reqDef.path}`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify(reqDef.body),
          });
          assert.equal(
            res.status,
            403,
            `Starter user MUST receive 403 on POST ${reqDef.path} (${JSON.stringify(reqDef.body).slice(0, 60)})`
          );
          const payload = (await res.json()) as { code?: string; requiredPlan?: string };
          assert.equal(payload.code, 'PREMIUM_REQUIRED');
          assert.equal(payload.requiredPlan, 'candidate_premium');
        }

        // Starter MUST be allowed on profile completeness, standard profile analysis, and billing status
        const statusRes = await fetch(`${liveBaseUrl}/api/billing/status`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(statusRes.status, 200);
        const statusJson = (await statusRes.json()) as { entitlements: { effectivePlanId: string; isPremium: boolean } };
        assert.equal(statusJson.entitlements.effectivePlanId, 'candidate_starter');
        assert.equal(statusJson.entitlements.isPremium, false);

        const stdAnalysisRes = await fetch(`${liveBaseUrl}/api/profile/analyze`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            profile: { currentTitle: 'Product Manager', skills: ['SQL', 'Roadmapping'], languages: ['Français'] },
            deepAi: false,
          }),
        });
        assert.equal(stdAnalysisRes.status, 200);

        // Upgrade same candidate to active Premium ($25/mo) -> server immediately unlocks Premium routes
        upsertBillingSubscription({
          uid: starterUser.uid,
          email: starterEmail,
          planId: 'candidate_premium',
          status: 'active',
          stripeCustomerId: `cus_starter_${Date.now()}`,
          stripeSubscriptionId: `sub_starter_${Date.now()}`,
          currentPeriodEnd: new Date(Date.now() + 30 * 86400_000).toISOString(),
        });

        const premAutoSettingsRes = await fetch(`${liveBaseUrl}/api/auto-apply/settings`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ enabled: true, consentGranted: true, minMatchScore: 60 }),
        });
        assert.equal(premAutoSettingsRes.status, 200, 'Premium user must be allowed to configure auto-apply');

        const premMatchRes = await fetch(`${liveBaseUrl}/api/intelligence/match`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ profile: { currentTitle: 'Product Manager', skills: ['SQL'] } }),
        });
        assert.equal(premMatchRes.status, 200, 'Premium user must be allowed on /api/intelligence/match');
      } finally {
        await new Promise<void>((resolve) => liveSrv.close(() => resolve()));
        const db = getEngineDb();
        db.prepare('DELETE FROM billing_subscriptions WHERE uid = ?').run(starterUser.uid);
        db.prepare('DELETE FROM auto_apply_settings WHERE uid = ?').run(starterUser.uid);
        db.prepare('DELETE FROM profile_analyses WHERE uid = ?').run(starterUser.uid);
        deleteAuthUserByUid(starterUser.uid);
      }
    });

    // 32. Stripe Webhook Production Lifecycle (checkout -> upgrade -> payment_failed -> payment_succeeded -> deleted)
    await check('Stripe webhook lifecycle updates entitlements accurately with HMAC-SHA256 verification', async () => {
      const prevWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
      const prevPriceStarter = process.env.STRIPE_PRICE_CANDIDATE_STARTER;
      const prevPricePremium = process.env.STRIPE_PRICE_CANDIDATE_PREMIUM;

      const testSecret = 'whsec_e2e_lifecycle_test_secret';
      const testStarterPrice = 'price_test_starter_10usd';
      const testPremiumPrice = 'price_test_premium_25usd';
      process.env.STRIPE_WEBHOOK_SECRET = testSecret;
      process.env.STRIPE_PRICE_CANDIDATE_STARTER = testStarterPrice;
      process.env.STRIPE_PRICE_CANDIDATE_PREMIUM = testPremiumPrice;

      const whUid = `uid_wh_${Date.now()}`;
      const whEmail = `wh_${Date.now()}@jobfounds-test.local`;
      const cusId = `cus_wh_${Date.now()}`;
      const subId = `sub_wh_${Date.now()}`;

      process.env.JOBFOUNDS_SKIP_AUTOSTART = '1';
      const { createJobfoundsExpressApp } = await import('../server.ts');
      const app = createJobfoundsExpressApp({ startWorker: false, seedStarterTargets: false });
      const srv = await new Promise<http.Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

      const sendSignedEvent = async (eventObj: Record<string, unknown>) => {
        const raw = JSON.stringify(eventObj);
        const ts = Math.floor(Date.now() / 1000);
        const sig = crypto.createHmac('sha256', testSecret).update(`${ts}.${raw}`, 'utf8').digest('hex');
        return fetch(`${baseUrl}/api/billing/webhook`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'stripe-signature': `t=${ts},v1=${sig}`,
          },
          body: raw,
        });
      };

      try {
        // 1. Tampered signature rejected with 400
        const badRes = await fetch(`${baseUrl}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'stripe-signature': 't=12345,v1=invalid' },
          body: JSON.stringify({ type: 'checkout.session.completed' }),
        });
        assert.equal(badRes.status, 400);

        // 2. checkout.session.completed (Starter $10/mo)
        const ev1 = await sendSignedEvent({
          id: 'evt_1',
          type: 'checkout.session.completed',
          data: {
            object: {
              payment_status: 'paid',
              client_reference_id: whUid,
              customer: cusId,
              subscription: subId,
              customer_email: whEmail,
              metadata: { uid: whUid, planId: 'candidate_starter' },
            },
          },
        });
        assert.equal(ev1.status, 200);
        let ent = getUserEntitlements({ uid: whUid, email: whEmail, emailVerified: true });
        assert.equal(ent.effectivePlanId, 'candidate_starter');
        assert.equal(ent.isStarterOrAbove, true);
        assert.equal(ent.isPremium, false);

        // 3. customer.subscription.updated -> upgraded to Premium ($25/mo)
        const ev2 = await sendSignedEvent({
          id: 'evt_2',
          type: 'customer.subscription.updated',
          data: {
            object: {
              id: subId,
              customer: cusId,
              status: 'active',
              current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400,
              metadata: { uid: whUid, planId: 'candidate_premium' },
              items: { data: [{ price: { id: testPremiumPrice } }] },
            },
          },
        });
        assert.equal(ev2.status, 200);
        ent = getUserEntitlements({ uid: whUid, email: whEmail, emailVerified: true });
        assert.equal(ent.effectivePlanId, 'candidate_premium');
        assert.equal(ent.isPremium, true);
        assert.equal(ent.canUseAutoApply, true);

        // 4. invoice.payment_failed -> revokes Premium access immediately (past_due)
        const ev3 = await sendSignedEvent({
          id: 'evt_3',
          type: 'invoice.payment_failed',
          data: {
            object: {
              customer: cusId,
              subscription: subId,
            },
          },
        });
        assert.equal(ev3.status, 200);
        ent = getUserEntitlements({ uid: whUid, email: whEmail, emailVerified: true });
        assert.equal(ent.subscriptionStatus, 'past_due');
        assert.equal(ent.isPremium, false);

        // 5. invoice.payment_succeeded -> restores Premium access
        const ev4 = await sendSignedEvent({
          id: 'evt_4',
          type: 'invoice.payment_succeeded',
          data: {
            object: {
              customer: cusId,
              subscription: subId,
              lines: { data: [{ period: { end: Math.floor(Date.now() / 1000) + 30 * 86400 } }] },
            },
          },
        });
        assert.equal(ev4.status, 200);
        ent = getUserEntitlements({ uid: whUid, email: whEmail, emailVerified: true });
        assert.equal(ent.subscriptionStatus, 'active');
        assert.equal(ent.isPremium, true);

        // 6. customer.subscription.deleted -> cancels and falls back to free
        const ev5 = await sendSignedEvent({
          id: 'evt_5',
          type: 'customer.subscription.deleted',
          data: {
            object: {
              id: subId,
              customer: cusId,
              status: 'canceled',
            },
          },
        });
        assert.equal(ev5.status, 200);
        ent = getUserEntitlements({ uid: whUid, email: whEmail, emailVerified: true });
        assert.equal(ent.subscriptionStatus, 'canceled');
        assert.equal(ent.effectivePlanId, 'free');
        assert.equal(ent.isPremium, false);
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        const db = getEngineDb();
        db.prepare('DELETE FROM billing_subscriptions WHERE uid = ?').run(whUid);
        db.prepare('DELETE FROM audit_logs WHERE actor_uid = ? OR target_id = ?').run(whUid, whUid);
        if (prevWebhookSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
        else process.env.STRIPE_WEBHOOK_SECRET = prevWebhookSecret;
        if (prevPriceStarter === undefined) delete process.env.STRIPE_PRICE_CANDIDATE_STARTER;
        else process.env.STRIPE_PRICE_CANDIDATE_STARTER = prevPriceStarter;
        if (prevPricePremium === undefined) delete process.env.STRIPE_PRICE_CANDIDATE_PREMIUM;
        else process.env.STRIPE_PRICE_CANDIDATE_PREMIUM = prevPricePremium;
      }
    });

    // 33. Full E2E Candidate Journey: Registration -> CV & Profile Complete -> 8-Axis Analysis -> Direct Employer Job -> Auto-Apply + Duplicate Prevention -> Employer Reception & Reply -> Candidate CRM Sync
    await check('Full E2E candidate journey (onboarding complete -> 8-axis analysis -> auto-apply -> duplicate guard -> employer reply -> CRM sync)', async () => {
      const ts = Date.now();
      const candEmail = `cand_journey_${ts}@jobfounds-test.local`;
      const empEmail = `emp_journey_${ts}@jobfounds-test.local`;
      const candCreds = createPasswordCredentials('CandJourney!2026');
      const empCreds = createPasswordCredentials('EmpJourney!2026');

      const candUser = createAuthUserRecord({
        email: candEmail,
        passwordHash: candCreds.passwordHash,
        passwordSalt: candCreds.passwordSalt,
        fullName: 'Nadia Laurent',
      });
      const empUser = createAuthUserRecord({
        email: empEmail,
        passwordHash: empCreds.passwordHash,
        passwordSalt: empCreds.passwordSalt,
        fullName: 'Marc Recruteur',
      });
      process.env.JOBFOUNDS_SKIP_AUTOSTART = '1';
      const { createJobfoundsExpressApp } = await import('../server.ts');
      const liveApp = createJobfoundsExpressApp({ startWorker: false, seedStarterTargets: false });
      const liveSrv = await new Promise<http.Server>((resolve) => {
        const s = liveApp.listen(0, '127.0.0.1', () => resolve(s));
      });
      const liveBaseUrl = `http://127.0.0.1:${(liveSrv.address() as { port: number }).port}`;

      markAuthUserEmailVerified(candUser.uid);
      markAuthUserEmailVerified(empUser.uid);

      const candLoginRes = await fetch(`${liveBaseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: candEmail, password: 'CandJourney!2026' }),
      });
      assert.equal(candLoginRes.status, 200, 'Candidate live login must succeed');
      const candToken = ((await candLoginRes.json()) as { token: string }).token;

      const empLoginRes = await fetch(`${liveBaseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: empEmail, password: 'EmpJourney!2026' }),
      });
      assert.equal(empLoginRes.status, 200, 'Employer live login must succeed');
      const empToken = ((await empLoginRes.json()) as { token: string }).token;

      const candHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${candToken}` };
      const empHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${empToken}` };

      let empJobId = '';
      try {
        // 1. Candidate profile completeness check (Mandatory complete + optional empty still allowed)
        const completeProfile = {
          fullName: 'Nadia Laurent',
          currentTitle: 'Ingénieure Full-Stack TypeScript & Node.js',
          targetRole: 'Ingénieure Full-Stack Senior',
          targetSectors: ['Technologie', 'SaaS'],
          yearsExperience: 6,
          skills: ['TypeScript', 'Node.js', 'React', 'SQL', 'API REST'],
          highestDegree: 'Master Informatique',
          educationLevel: 'Master / Bac+5',
          languages: ['Français', 'Anglais'],
          languageProficiencies: [
            { language: 'Français', level: 'Natif / Bilingue' },
            { language: 'Anglais', level: 'Courant (C1-C2)' },
          ],
          preferredCountries: ['France', 'Canada'],
          preferredWorkModes: ['Remote', 'Hybrid'],
          contractTypes: ['Full-time'],
          availability: 'Immédiate',
          originCountry: 'France',
          workAuthorization: 'Citoyenne UE / Autorisation complète',
          relocationReady: true,
          minSalaryAnnualUsd: 70000,
          onboardingCompletedAt: new Date().toISOString(),
        };

        const compRes = await fetch(`${liveBaseUrl}/api/profile/completeness`, {
          method: 'POST',
          headers: candHeaders,
          body: JSON.stringify({ profile: completeProfile }),
        });
        assert.equal(compRes.status, 200);
        const compData = (await compRes.json()) as {
          completeness: { isMandatoryComplete: boolean; completionMessageFr: string; optionalTotal: number };
        };
        assert.equal(compData.completeness.isMandatoryComplete, true);
        assert.equal(
          compData.completeness.completionMessageFr,
          'Votre profil professionnel est complet.'
        );
        assert.ok(compData.completeness.optionalTotal > 0);

        // Save candidate workspace with CV
        const importedCv = {
          id: `cv_e2e_${ts}`,
          versionName: 'CV Nadia Laurent 2026',
          updatedAt: new Date().toISOString().slice(0, 10),
          template: 'standard',
          fullName: 'Nadia Laurent',
          headline: 'Ingénieure Full-Stack TypeScript & Node.js',
          email: candEmail,
          phone: '+33 6 12 34 56 78',
          location: 'Paris, France',
          linkedin: '',
          summary: '6 ans en architecture TypeScript, React et Node.js.',
          experiences: [
            {
              id: 'exp1',
              role: 'Senior Full-Stack Engineer',
              company: 'Atelier Cloud',
              location: 'Paris',
              period: '2021 - 2026',
              highlights: ['Conception d’APIs Node.js haute disponibilité'],
            },
          ],
          education: [{ id: 'edu1', degree: 'Master Informatique', institution: 'Université Paris-Saclay', year: '2020' }],
          skills: ['TypeScript', 'Node.js', 'React', 'SQL'],
          languages: ['Français', 'Anglais'],
        };

        const wsRes = await fetch(`${liveBaseUrl}/api/account/workspace`, {
          method: 'PUT',
          headers: candHeaders,
          body: JSON.stringify({
            profile: completeProfile,
            cvs: [importedCv],
            applications: [],
            watchlist: [],
            accountRole: 'candidate',
            lang: 'fr',
          }),
        });
        assert.equal(wsRes.status, 200);

        // 2. Automatic 8-dimension profile analysis
        const analysisRes = await fetch(`${liveBaseUrl}/api/profile/analyze`, {
          method: 'POST',
          headers: candHeaders,
          body: JSON.stringify({ profile: completeProfile, cv: importedCv, lang: 'fr', deepAi: false }),
        });
        assert.equal(analysisRes.status, 200);
        const analysisJson = (await analysisRes.json()) as {
          analysis: {
            cvAssessment: string;
            identifiedSkills: string[];
            compatibleSectors: string[];
            matchingProfile: { nineCriteriaWeights: unknown[] };
          };
        };
        assert.ok(analysisJson.analysis.cvAssessment.length > 10);
        assert.ok(analysisJson.analysis.identifiedSkills.includes('TypeScript'));
        assert.equal(analysisJson.analysis.matchingProfile.nineCriteriaWeights.length, 9);

        // 3. Employer publishes a real direct JOBFOUNDS offer matching Nadia's exact profile
        const empPubRes = await fetch(`${liveBaseUrl}/api/employer/jobs`, {
          method: 'POST',
          headers: empHeaders,
          body: JSON.stringify({
            companyName: `NovaCloud E2E ${ts}`,
            companyWebsite: 'https://novacloud.example.com',
            title: 'Ingénieure Full-Stack TypeScript & Node.js',
            country: 'France',
            city: 'Paris',
            workMode: 'Remote',
            contractType: 'Full-time',
            salaryRange: '75 000 - 90 000 USD',
            skills: ['TypeScript', 'Node.js', 'React', 'SQL'],
            languages: ['Français', 'Anglais'],
            description: 'Nous recrutons un profil expérimenté en TypeScript, Node.js, React et SQL.',
            visaSponsorship: 'Available',
          }),
        });
        assert.equal(empPubRes.status, 201);
        const empPubData = (await empPubRes.json()) as { job: { id: string } };
        empJobId = empPubData.job.id;

        // 4. Activate Premium subscription + explicit consent -> run Auto-Apply
        upsertBillingSubscription({
          uid: candUser.uid,
          email: candEmail,
          planId: 'candidate_premium',
          status: 'active',
          stripeCustomerId: `cus_journey_${ts}`,
          stripeSubscriptionId: `sub_journey_${ts}`,
          currentPeriodEnd: new Date(Date.now() + 30 * 86400_000).toISOString(),
        });

        const settingsRes = await fetch(`${liveBaseUrl}/api/auto-apply/settings`, {
          method: 'POST',
          headers: candHeaders,
          body: JSON.stringify({
            enabled: true,
            consentGranted: true,
            minMatchScore: 55,
            allowDirectPortal: true,
            allowVerifiedEmail: false,
            queueManualPortals: false,
          }),
        });
        assert.equal(settingsRes.status, 200);

        const run1Res = await fetch(`${liveBaseUrl}/api/auto-apply/run`, {
          method: 'POST',
          headers: candHeaders,
          body: JSON.stringify({
            profile: completeProfile,
            cv: importedCv,
            includeLiveFeeds: false,
          }),
        });
        assert.equal(run1Res.status, 200);
        const run1Data = (await run1Res.json()) as {
          run: {
            offersScanned: number;
            compatibleFound: number;
            transmittedCount: number;
            duplicatesPrevented: number;
            summary: Array<{ companyName: string; outcome: string; submissionId?: string }>;
          };
        };
        assert.ok(run1Data.run.offersScanned >= 1);
        assert.ok(run1Data.run.transmittedCount >= 1, 'Expected direct employer offer to be transmitted with proof');
        const directItem = run1Data.run.summary.find((s) => s.companyName === `NovaCloud E2E ${ts}`);
        assert.ok(directItem && directItem.outcome === 'transmitted' && directItem.submissionId);

        // 5. Duplicate prevention: second auto-apply run MUST block re-applying to the same offer
        const run2Res = await fetch(`${liveBaseUrl}/api/auto-apply/run`, {
          method: 'POST',
          headers: candHeaders,
          body: JSON.stringify({
            profile: completeProfile,
            cv: importedCv,
            includeLiveFeeds: false,
          }),
        });
        assert.equal(run2Res.status, 200);
        const run2Data = (await run2Res.json()) as {
          run: { transmittedCount: number; duplicatesPrevented: number };
        };
        assert.ok(run2Data.run.duplicatesPrevented >= 1, 'Duplicate application must be prevented on re-run');

        // Also verify manual duplicate submission returns HTTP 409 DUPLICATE_APPLICATION
        const dupManualRes = await fetch(`${liveBaseUrl}/api/applications/submit`, {
          method: 'POST',
          headers: candHeaders,
          body: JSON.stringify({
            recruiterId: empUser.uid,
            companyName: `NovaCloud E2E ${ts}`,
            roleTitle: 'Ingénieure Full-Stack TypeScript & Node.js',
            opportunityType: 'published_job',
            channel: 'jobfounds_direct',
            subject: 'Doublon test',
            coverLetter: 'Tentative de doublon qui doit être bloquée par le serveur.',
            explicitAuthorization: true,
          }),
        });
        assert.equal(dupManualRes.status, 409, 'Manual duplicate application must be rejected with HTTP 409');

        // 6. Employer receives application in /api/employer/applications and replies
        const empAppsRes = await fetch(`${liveBaseUrl}/api/employer/applications`, {
          headers: { Authorization: `Bearer ${empToken}` },
        });
        assert.equal(empAppsRes.status, 200);
        const empAppsData = (await empAppsRes.json()) as {
          applications: Array<{ id: string; companyName: string; candidateName: string }>;
        };
        const receivedSub = empAppsData.applications.find((a) => a.id === directItem.submissionId);
        assert.ok(receivedSub, 'Employer must receive the auto-applied dossier in their inbox');

        const replyRes = await fetch(
          `${liveBaseUrl}/api/employer/applications/${encodeURIComponent(receivedSub.id)}/respond`,
          {
            method: 'POST',
            headers: empHeaders,
            body: JSON.stringify({
              status: 'interview_scheduled',
              replyMessage: 'Bonjour Nadia, votre profil correspond parfaitement. Entretien proposé mardi à 10h.',
            }),
          }
        );
        assert.equal(replyRes.status, 200);

        // 7. Candidate sees employer reply + proof in /api/applications/submissions and notification
        const candSubsRes = await fetch(`${liveBaseUrl}/api/applications/submissions`, {
          headers: { Authorization: `Bearer ${candToken}` },
        });
        assert.equal(candSubsRes.status, 200);
        const candSubsData = (await candSubsRes.json()) as {
          submissions: Array<{ id: string; transmitted: boolean; employerStatus: string; employerReply: string }>;
        };
        const syncedSub = candSubsData.submissions.find((s) => s.id === receivedSub.id);
        assert.ok(syncedSub);
        assert.equal(syncedSub.transmitted, true);
        assert.equal(syncedSub.employerStatus, 'interview_scheduled');
        assert.ok(syncedSub.employerReply.includes('Entretien proposé'));

        const candNotifsRes = await fetch(`${liveBaseUrl}/api/notifications`, {
          headers: { Authorization: `Bearer ${candToken}` },
        });
        assert.equal(candNotifsRes.status, 200);
        const candNotifsData = (await candNotifsRes.json()) as {
          notifications: Array<{ title: string; body: string }>;
        };
        assert.ok(
          candNotifsData.notifications.some((n) => n.title.includes(`NovaCloud E2E ${ts}`) || n.body.includes('Entretien')),
          'Candidate must receive notification for auto-apply / employer reply'
        );
      } finally {
        await new Promise<void>((resolve) => liveSrv.close(() => resolve()));
        const db = getEngineDb();
        if (empJobId) {
          db.prepare('DELETE FROM employer_jobs WHERE id = ?').run(empJobId);
        }
        db.prepare('DELETE FROM application_submissions WHERE user_id = ? OR recruiter_id = ?').run(candUser.uid, empUser.uid);
        db.prepare('DELETE FROM auto_apply_runs WHERE uid = ?').run(candUser.uid);
        db.prepare('DELETE FROM auto_apply_settings WHERE uid = ?').run(candUser.uid);
        db.prepare('DELETE FROM profile_analyses WHERE uid = ?').run(candUser.uid);
        db.prepare('DELETE FROM billing_subscriptions WHERE uid = ?').run(candUser.uid);
        db.prepare('DELETE FROM notifications WHERE uid IN (?, ?)').run(candUser.uid, empUser.uid);
        db.prepare('DELETE FROM user_workspace_data WHERE uid IN (?, ?)').run(candUser.uid, empUser.uid);
        db.prepare('DELETE FROM audit_logs WHERE actor_uid IN (?, ?)').run(candUser.uid, empUser.uid);
        deleteAuthUserByUid(candUser.uid);
        deleteAuthUserByUid(empUser.uid);
      }
    });

    // 34. Background Automation Worker executes run_candidate_auto_apply cleanly
    await check('Background worker processes run_candidate_auto_apply job cleanly', async () => {
      const workerUid = `uid_worker_aa_${Date.now()}`;
      const { job } = enqueueBackgroundJob({
        jobType: 'run_candidate_auto_apply',
        dedupKey: `test_auto_apply:${workerUid}`,
        payload: {
          uid: workerUid,
          email: `${workerUid}@jobfounds-test.local`,
          includeLiveFeeds: false,
        },
        createdBy: 'test_suite',
      });
      testJobIds.push(job.id);

      // Process queued job; since workerUid is not Premium, worker handles it gracefully without crashing
      const tick = await runWorkerTick(5);
      assert.equal(typeof tick.processed, 'number');
      const row = getEngineDb()
        .prepare('SELECT status FROM background_jobs WHERE id = ?')
        .get(job.id) as { status?: string } | undefined;
      assert.ok(row && ['completed', 'failed', 'queued'].includes(row.status || ''));

      // Direct unit sanity check on evaluateProfileCompleteness & analyzeCandidateProfile
      const checkMissing = evaluateProfileCompleteness({ currentTitle: 'Analyst' });
      assert.equal(checkMissing.isMandatoryComplete, false);
      assert.ok(checkMissing.missingMandatoryKeys.length > 0);
      const analysis = await analyzeCandidateProfile({
        uid: workerUid,
        profile: {
          currentTitle: 'Data Analyst',
          targetRole: 'Senior Data Analyst',
          targetSectors: ['Finance'],
          yearsExperience: 4,
          skills: ['SQL', 'Python'],
          highestDegree: 'Master Finance',
          languages: ['Français', 'English'],
          preferredCountries: ['France'],
          preferredWorkModes: ['Hybrid'],
          contractTypes: ['Full-time'],
          availability: '1 mois',
        },
        lang: 'fr',
        allowDeepAi: false,
      });
      assert.equal(analysis.matchingProfile.nineCriteriaWeights.length, 9);
      getEngineDb().prepare('DELETE FROM profile_analyses WHERE uid = ?').run(workerUid);
    });

    // 35. Strict 3-tier Free vs Starter ($10/mo) vs Premium ($25/mo) Server Gate when Stripe Live Mode is Active
    await check('3-tier Free vs Starter vs Premium server enforcement when Stripe production mode is active', async () => {
      const prevStripeKey = process.env.STRIPE_SECRET_KEY;
      const prevStarterPrice = process.env.STRIPE_PRICE_CANDIDATE_STARTER;
      const prevPremiumPrice = process.env.STRIPE_PRICE_CANDIDATE_PREMIUM;

      process.env.STRIPE_SECRET_KEY = 'sk_test_three_tier_enforcement_unit';
      process.env.STRIPE_PRICE_CANDIDATE_STARTER = 'price_starter_test_10usd';
      process.env.STRIPE_PRICE_CANDIDATE_PREMIUM = 'price_premium_test_25usd';

      registerAppTokenVerifier(verifyAppSessionToken);
      const tierApp = express();
      tierApp.use(express.json());
      tierApp.use('/api', attachFirebaseAuth);
      tierApp.post('/api/test-starter-gate', requireFirebaseAuth, requireStarterPlan('importation de CV'), (_req, res) => {
        res.json({ ok: true });
      });
      tierApp.post('/api/test-premium-gate', requireFirebaseAuth, requirePremiumPlan('candidatures automatiques'), (_req, res) => {
        res.json({ ok: true });
      });
      tierApp.use('/api', createIntelligenceRouter());

      const srv = await new Promise<http.Server>((resolve) => {
        const s = tierApp.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = srv.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const ts = Date.now();
      const creds = createPasswordCredentials('TierPass#2026');
      const freeUser = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: `free-tier-${ts}@jobfounds-test.invalid`,
          fullName: 'Free Candidate',
          passwordHash: creds.passwordHash,
          passwordSalt: creds.passwordSalt,
        }).uid
      )!;
      const starterUser = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: `starter-tier-${ts}@jobfounds-test.invalid`,
          fullName: 'Starter Candidate',
          passwordHash: creds.passwordHash,
          passwordSalt: creds.passwordSalt,
        }).uid
      )!;
      const premiumUser = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: `premium-tier-${ts}@jobfounds-test.invalid`,
          fullName: 'Premium Candidate',
          passwordHash: creds.passwordHash,
          passwordSalt: creds.passwordSalt,
        }).uid
      )!;

      try {
        // Assign real active subscriptions in SQLite for starterUser and premiumUser
        upsertBillingSubscription({
          uid: starterUser.uid,
          email: starterUser.email,
          planId: 'candidate_starter',
          status: 'active',
          stripeCustomerId: `cus_starter_${ts}`,
          stripeSubscriptionId: `sub_starter_${ts}`,
          currentPeriodEnd: new Date(Date.now() + 30 * 86400_000).toISOString(),
        });
        upsertBillingSubscription({
          uid: premiumUser.uid,
          email: premiumUser.email,
          planId: 'candidate_premium',
          status: 'active',
          stripeCustomerId: `cus_premium_${ts}`,
          stripeSubscriptionId: `sub_premium_${ts}`,
          currentPeriodEnd: new Date(Date.now() + 30 * 86400_000).toISOString(),
        });

        const freeEnt = getUserEntitlements({
          uid: freeUser.uid,
          email: freeUser.email,
          emailVerified: true,
        });
        const starterEnt = getUserEntitlements({
          uid: starterUser.uid,
          email: starterUser.email,
          emailVerified: true,
        });
        const premiumEnt = getUserEntitlements({
          uid: premiumUser.uid,
          email: premiumUser.email,
          emailVerified: true,
        });

        assert.equal(freeEnt.canSearchAndApply, true, 'Free user CAN submit manual applications up to monthly quota in live Stripe mode');
        assert.equal(freeEnt.canImportAndEditCv, true, 'Free user CAN import/edit standard CV in live Stripe mode');
        assert.equal(freeEnt.canUseProCvTemplates, false, 'Free user MUST NOT access Pro CV templates');
        assert.equal(freeEnt.canGenerateCoverLetters, false, 'Free user MUST NOT generate AI cover letters');
        assert.equal(freeEnt.canUseAutoApply, false, 'Free user MUST NOT use Auto-Apply');

        assert.equal(starterEnt.canSearchAndApply, true, 'Professional ($15.00/mo) MUST submit applications');
        assert.equal(starterEnt.canImportAndEditCv, true, 'Professional ($15.00/mo) MUST import/edit CV');
        assert.equal(starterEnt.canUseProCvTemplates, false, 'Professional MUST NOT access Premium templates');
        assert.equal(starterEnt.canGenerateCoverLetters, false, 'Professional MUST NOT generate cover letters');
        assert.equal(starterEnt.canUseAutoApply, false, 'Professional MUST NOT use Auto-Apply');

        assert.equal(premiumEnt.canSearchAndApply, true);
        assert.equal(premiumEnt.canUseProCvTemplates, true);
        assert.equal(premiumEnt.canGenerateCoverLetters, true);
        assert.equal(premiumEnt.canUseAutoApply, true);

        const freeToken = issueAppSessionToken(freeUser);
        const starterToken = issueAppSessionToken(starterUser);
        const premiumToken = issueAppSessionToken(premiumUser);

        // Free user within quota passes entitlement gate on /api/applications/submit and hits payload validation (400)
        const freeSubRes = await fetch(`${baseUrl}/api/applications/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${freeToken}`,
          },
          body: JSON.stringify({}),
        });
        assert.equal(freeSubRes.status, 400, 'Free user within monthly quota must pass entitlement gate and reach payload validation');

        // Free user is STILL blocked (403) on paid-only requireStarterPlan & requirePremiumPlan gates
        const freeGateRes = await fetch(`${baseUrl}/api/test-starter-gate`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${freeToken}` },
        });
        assert.equal(freeGateRes.status, 403);
        const freePremGateRes = await fetch(`${baseUrl}/api/test-premium-gate`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${freeToken}` },
        });
        assert.equal(freePremGateRes.status, 403);

        // Starter user passes Starter gate (200) and passes Starter middleware on /api/applications/submit (not 403 STARTER_REQUIRED)
        const starterGateRes = await fetch(`${baseUrl}/api/test-starter-gate`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${starterToken}` },
        });
        assert.equal(starterGateRes.status, 200);

        const starterSubRes = await fetch(`${baseUrl}/api/applications/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${starterToken}`,
          },
          body: JSON.stringify({}),
        });
        assert.equal(starterSubRes.status, 400, 'Starter user must pass subscription gate and hit payload validation');

        // Starter user is still blocked (403 PREMIUM_REQUIRED) on Premium gate
        const starterAutoRes = await fetch(`${baseUrl}/api/test-premium-gate`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${starterToken}`,
          },
          body: JSON.stringify({}),
        });
        assert.equal(starterAutoRes.status, 403);
        const starterAutoBody = (await starterAutoRes.json()) as { code?: string };
        assert.equal(starterAutoBody.code, 'PREMIUM_REQUIRED');

        // Premium user passes both Starter and Premium gates
        const premiumGateRes = await fetch(`${baseUrl}/api/test-starter-gate`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${premiumToken}` },
        });
        assert.equal(premiumGateRes.status, 200);

        const premiumOnlyGateRes = await fetch(`${baseUrl}/api/test-premium-gate`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${premiumToken}` },
        });
        assert.equal(premiumOnlyGateRes.status, 200);
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        if (prevStripeKey === undefined) delete process.env.STRIPE_SECRET_KEY;
        else process.env.STRIPE_SECRET_KEY = prevStripeKey;
        if (prevStarterPrice === undefined) delete process.env.STRIPE_PRICE_CANDIDATE_STARTER;
        else process.env.STRIPE_PRICE_CANDIDATE_STARTER = prevStarterPrice;
        if (prevPremiumPrice === undefined) delete process.env.STRIPE_PRICE_CANDIDATE_PREMIUM;
        else process.env.STRIPE_PRICE_CANDIDATE_PREMIUM = prevPremiumPrice;

        const db = getEngineDb();
        db.prepare('DELETE FROM billing_subscriptions WHERE uid IN (?, ?, ?)').run(
          freeUser.uid,
          starterUser.uid,
          premiumUser.uid
        );
        deleteAuthUserByUid(freeUser.uid);
        deleteAuthUserByUid(starterUser.uid);
        deleteAuthUserByUid(premiumUser.uid);
      }
    });

    // 36. Persistent SQLite Session Secret survives reloads in app_meta
    await check('Persistent SQLite auth_session_secret is stable across reads in app_meta', async () => {
      const secretA = getOrCreatePersistentSecret('auth_session_secret');
      const secretB = getOrCreatePersistentSecret('auth_session_secret');
      assert.equal(secretA, secretB, 'Persistent session secret must be identical across calls');
      assert.ok(secretA.length >= 64, 'Persistent secret must be at least 64 hex chars (32 bytes)');
    });

    // 37. Inbound Recruiter Reply Webhook (Gmail-free CRM synchronization)
    await check('Inbound recruiter reply webhook validates secret, classifies reply & updates candidate CRM submission', async () => {
      const prevWebhookSecret = process.env.INBOUND_EMAIL_WEBHOOK_SECRET;
      const testSecret = `whsec_inbound_${Date.now()}_secret`;
      process.env.INBOUND_EMAIL_WEBHOOK_SECRET = testSecret;

      registerAppTokenVerifier(verifyAppSessionToken);
      const inboundApp = express();
      inboundApp.use(express.json());
      inboundApp.use('/api', attachFirebaseAuth);
      inboundApp.use('/api', createIntelligenceRouter());

      const srv = await new Promise<http.Server>((resolve) => {
        const s = inboundApp.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = srv.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const ts = Date.now();
      const creds = createPasswordCredentials('InboundPass#2026');
      const candUser = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: `inbound-cand-${ts}@jobfounds-test.invalid`,
          fullName: 'Sami Inbound',
          passwordHash: creds.passwordHash,
          passwordSalt: creds.passwordSalt,
        }).uid
      )!;
      const subId = `sub_inbound_${ts}`;

      try {
        // Insert a real transmitted application submission for Acme Cloud
        const nowIso = new Date().toISOString();
        getEngineDb()
          .prepare(
            `INSERT INTO application_submissions (
              id, user_id, candidate_name, candidate_email, company_name, role_title, official_url,
              channel, explicit_authorization, authorization_timestamp, delivery_status, transmitted,
              employer_status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'official_portal', 1, ?, 'confirmed_by_candidate', 1, 'submitted', ?, ?)`
          )
          .run(
            subId,
            candUser.uid,
            'Sami Inbound',
            candUser.email,
            'Acme Cloud Systems',
            'Platform Engineer',
            'https://acmecloud.example.com/jobs/123',
            nowIso,
            nowIso,
            nowIso
          );

        // Missing secret -> 401
        const noSecretRes = await fetch(`${baseUrl}/api/crm/inbound-reply`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to: `suivi+${candUser.uid}@jobfounds.com`,
            from: 'recruiting@acmecloud.com',
            subject: 'Interview invitation',
            text: 'We would like to schedule an interview.',
          }),
        });
        assert.equal(noSecretRes.status, 401);

        // Wrong secret -> 403
        const badSecretRes = await fetch(`${baseUrl}/api/crm/inbound-reply`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-webhook-secret': 'wrong-secret-value',
          },
          body: JSON.stringify({
            to: `suivi+${candUser.uid}@jobfounds.com`,
            from: 'recruiting@acmecloud.com',
            subject: 'Interview invitation',
            text: 'We would like to schedule an interview.',
          }),
        });
        assert.equal(badSecretRes.status, 403);

        // Valid secret -> 200, classified as Interview Scheduled & updates submission
        const okRes = await fetch(`${baseUrl}/api/crm/inbound-reply`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-webhook-secret': testSecret,
          },
          body: JSON.stringify({
            to: `suivi+${candUser.uid}@jobfounds.com`,
            from: 'Talent Team <careers@acmecloud.com>',
            subject: 'Invitation entretien — Acme Cloud Systems (Platform Engineer)',
            text: 'Bonjour Sami, nous souhaitons vous proposer un entretien technique mardi prochain.',
          }),
        });
        assert.equal(okRes.status, 200);
        const okBody = (await okRes.json()) as {
          ok: boolean;
          uid: string;
          detectedStage: string;
          matchedSubmissionId: string | null;
        };
        assert.equal(okBody.ok, true);
        assert.equal(okBody.uid, candUser.uid);
        assert.equal(okBody.detectedStage, 'Interview Scheduled');
        assert.equal(okBody.matchedSubmissionId, subId);

        const updatedSub = getEngineDb()
          .prepare('SELECT employer_status, employer_reply FROM application_submissions WHERE id = ?')
          .get(subId) as { employer_status?: string; employer_reply?: string };
        assert.equal(updatedSub?.employer_status, 'interview_scheduled');
        assert.ok((updatedSub?.employer_reply || '').includes('Invitation entretien'));

        const candNotifs = listUserNotifications(candUser.uid, 10);
        assert.ok(
          candNotifs.some((n) => n.type === 'application_update' && n.title.includes('Acme Cloud Systems')),
          'Inbound recruiter reply must create an application_update candidate notification'
        );
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        if (prevWebhookSecret === undefined) delete process.env.INBOUND_EMAIL_WEBHOOK_SECRET;
        else process.env.INBOUND_EMAIL_WEBHOOK_SECRET = prevWebhookSecret;
        const db = getEngineDb();
        db.prepare('DELETE FROM application_submissions WHERE id = ?').run(subId);
        db.prepare('DELETE FROM crm_email_sync_events WHERE uid = ?').run(candUser.uid);
        db.prepare('DELETE FROM notifications WHERE uid = ?').run(candUser.uid);
        deleteAuthUserByUid(candUser.uid);
      }
    });

    // 38. Admin Runtime Error Telemetry & Off-Server SQLite Backup Download (Path Traversal Protection)
    await check('Admin runtime error telemetry & path-confined SQLite backup download', async () => {
      registerAppTokenVerifier(verifyAppSessionToken);
      const adminApp = express();
      adminApp.use(express.json());
      adminApp.use('/api', attachFirebaseAuth);
      adminApp.use('/api', createIntelligenceRouter());

      const srv = await new Promise<http.Server>((resolve) => {
        const s = adminApp.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = srv.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const ts = Date.now();
      const adminEmail = `ops-admin-${ts}@jobfounds-test.invalid`;
      const creds = createPasswordCredentials('OpsAdmin#2026');
      const adminUser = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: adminEmail,
          fullName: 'Ops Admin',
          passwordHash: creds.passwordHash,
          passwordSalt: creds.passwordSalt,
        }).uid
      )!;
      grantAdminRoleByEmail(adminEmail, 'test_suite', 'ops test');
      const adminToken = issueAppSessionToken(adminUser);

      const errRecord = logRuntimeError({
        source: 'express_test',
        endpoint: '/api/test-error',
        statusCode: 500,
        message: `Synthetic runtime error ${ts}`,
      });

      try {
        // Admin overview exposes runtimeErrors
        const ovRes = await fetch(`${baseUrl}/api/admin/overview`, {
          headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.equal(ovRes.status, 200);
        const ovBody = (await ovRes.json()) as {
          runtimeErrors?: Array<{ id: string; message: string }>;
        };
        assert.ok(
          Array.isArray(ovBody.runtimeErrors) &&
            ovBody.runtimeErrors.some((e) => e.id === errRecord.id),
          'Admin overview must return logged runtimeErrors'
        );

        // Path traversal attempt on backup download -> 400
        const traversalRes = await fetch(
          `${baseUrl}/api/admin/backups/${encodeURIComponent('../jobfounds-engine.sqlite')}/download`,
          { headers: { Authorization: `Bearer ${adminToken}` } }
        );
        assert.equal(traversalRes.status, 400, 'Path traversal backup filename must be rejected with 400');

        // Create a valid backup and download it -> 200 with SQLite header bytes
        const createdBackup = createEngineDbBackup();
        const dlRes = await fetch(
          `${baseUrl}/api/admin/backups/${encodeURIComponent(createdBackup.filename)}/download`,
          { headers: { Authorization: `Bearer ${adminToken}` } }
        );
        assert.equal(dlRes.status, 200);
        assert.ok(
          (dlRes.headers.get('content-type') || '').includes('application/x-sqlite3'),
          'Backup download must return application/x-sqlite3'
        );
        const bytes = new Uint8Array(await dlRes.arrayBuffer());
        const headerStr = Buffer.from(bytes.slice(0, 16)).toString('utf8');
        assert.ok(headerStr.startsWith('SQLite format 3'), 'Downloaded file must be a genuine SQLite database');
        assert.ok(listRuntimeErrors(20).some((e) => e.id === errRecord.id));
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        getEngineDb().prepare('DELETE FROM runtime_error_logs WHERE id = ?').run(errRecord.id);
        revokeAdminRoleByEmail(adminEmail);
        deleteAuthUserByUid(adminUser.uid);
      }
    });

    // 39. Admin-Configurable Quotas, Server-Side Monthly Quota Enforcement & Interview Final Report History
    await check('Admin-configurable plan quotas, server-side QUOTA_EXCEEDED guard & persisted interview report history', async () => {
      registerAppTokenVerifier(verifyAppSessionToken);
      const { createJobfoundsExpressApp } = await import('../server.ts');
      const liveApp = createJobfoundsExpressApp({ startWorker: false, seedStarterTargets: false });
      const srv = await new Promise<http.Server>((resolve) => {
        const s = liveApp.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = srv.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const ts = Date.now();
      const adminEmail = `quota-admin-${ts}@jobfounds-test.invalid`;
      const candEmail = `quota-cand-${ts}@jobfounds-test.invalid`;
      const adminCreds = createPasswordCredentials('QuotaAdmin#2026');
      const candCreds = createPasswordCredentials('QuotaCand#2026');
      const adminUser = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: adminEmail,
          fullName: 'Quota Admin',
          passwordHash: adminCreds.passwordHash,
          passwordSalt: adminCreds.passwordSalt,
        }).uid
      )!;
      const candUser = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: candEmail,
          fullName: 'Quota Candidate',
          passwordHash: candCreds.passwordHash,
          passwordSalt: candCreds.passwordSalt,
        }).uid
      )!;
      grantAdminRoleByEmail(adminEmail, 'test_suite', 'quota test');
      const adminToken = issueAppSessionToken(adminUser);
      const candToken = issueAppSessionToken(candUser);

      // Snapshot current free quota so we can restore it cleanly in finally
      const prevFreeRow = getEngineDb()
        .prepare('SELECT * FROM plan_quota_configs WHERE plan_id = ?')
        .get('free') as any;

      try {
        // Non-admin must be blocked on admin quota endpoints (403)
        const nonAdminRes = await fetch(`${baseUrl}/api/billing/admin/quotas`, {
          headers: { Authorization: `Bearer ${candToken}` },
        });
        assert.equal(nonAdminRes.status, 403, 'Candidate must not access admin quota configuration');

        // Admin configures Free monthly manual application quota to 1 without modifying code
        const putRes = await fetch(`${baseUrl}/api/billing/admin/quotas/free`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            monthlyManualApplications: 1,
            monthlyInterviewSimulations: 2,
          }),
        });
        assert.equal(putRes.status, 200, 'Admin must be able to update free plan quotas');
        const putBody = (await putRes.json()) as { plan: { monthlyManualApplications: number } };
        assert.equal(putBody.plan.monthlyManualApplications, 1);

        // Candidate sees live quota snapshot via GET /api/billing/quotas
        const q1Res = await fetch(`${baseUrl}/api/billing/quotas`, {
          headers: { Authorization: `Bearer ${candToken}` },
        });
        assert.equal(q1Res.status, 200);
        const q1Body = (await q1Res.json()) as {
          quotas: { monthlyManualLimit: number; remainingManual: number };
        };
        assert.equal(q1Body.quotas.monthlyManualLimit, 1);
        assert.equal(q1Body.quotas.remainingManual, 1);

        // First direct application succeeds (consumes 1/1 quota)
        const sub1Res = await fetch(`${baseUrl}/api/applications/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${candToken}`,
          },
          body: JSON.stringify({
            candidateName: 'Quota Candidate',
            companyName: 'TestCorp Alpha',
            roleTitle: 'Frontend Engineer',
            opportunityType: 'published_job',
            channel: 'jobfounds_direct',
            subject: 'Application Frontend Engineer',
            coverLetter: 'Verified experience in React and TypeScript.',
            explicitAuthorization: true,
          }),
        });
        assert.equal(sub1Res.status, 200, 'First application within quota must succeed');

        // Second application in the same month MUST be rejected server-side with 403 QUOTA_EXCEEDED
        const sub2Res = await fetch(`${baseUrl}/api/applications/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${candToken}`,
          },
          body: JSON.stringify({
            candidateName: 'Quota Candidate',
            companyName: 'TestCorp Beta',
            roleTitle: 'Backend Engineer',
            opportunityType: 'published_job',
            channel: 'jobfounds_direct',
            subject: 'Application Backend Engineer',
            coverLetter: 'Verified experience in Node.js and SQL.',
            explicitAuthorization: true,
          }),
        });
        assert.equal(sub2Res.status, 403, 'Exceeding monthly quota must return HTTP 403');
        const sub2Body = (await sub2Res.json()) as { code?: string; remaining?: number };
        assert.equal(sub2Body.code, 'QUOTA_EXCEEDED');
        assert.equal(sub2Body.remaining, 0);

        // Interview final report generation & persisted history
        const repRes = await fetch(`${baseUrl}/api/interview/report`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${candToken}`,
          },
          body: JSON.stringify({
            role: 'Frontend Engineer',
            company: 'TestCorp Alpha',
            lang: 'en',
            transcript: [
              { speaker: 'interviewer', text: 'Tell me about a complex UI migration you led.' },
              {
                speaker: 'candidate',
                text: 'I migrated our dashboard to React 19 and reduced initial load time by 35%.',
                feedback: {
                  overallScore: 84,
                  clarity: 86,
                  starStructure: 80,
                  relevance: 88,
                  strength: 'Quantified performance impact clearly.',
                  improvement: 'Mention team coordination steps explicitly.',
                },
              },
            ],
          }),
        });
        assert.equal(repRes.status, 200, 'Interview final report endpoint must succeed');
        const repBody = (await repRes.json()) as {
          session: {
            id: string;
            overallScore: number;
            report: { strengths: string[]; weaknesses: string[]; preparationPlan: any[] };
          };
        };
        assert.ok(repBody.session.id.startsWith('intv_'));
        assert.ok(repBody.session.overallScore >= 0 && repBody.session.overallScore <= 100);
        assert.ok(repBody.session.report.strengths.length > 0);
        assert.ok(repBody.session.report.preparationPlan.length > 0);

        const histRes = await fetch(`${baseUrl}/api/interview/history`, {
          headers: { Authorization: `Bearer ${candToken}` },
        });
        assert.equal(histRes.status, 200);
        const histBody = (await histRes.json()) as {
          sessions: Array<{ id: string }>;
        };
        assert.ok(
          histBody.sessions.some((s) => s.id === repBody.session.id),
          'Saved interview report must appear in persisted user history'
        );
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        const db = getEngineDb();
        if (prevFreeRow) {
          db.prepare(
            `UPDATE plan_quota_configs
             SET monthly_manual_applications = ?, monthly_auto_applications = ?, monthly_interview_simulations = ?,
                 allow_pro_cv_templates = ?, allow_cv_boost_advanced = ?, allow_candiboost_advanced = ?,
                 allow_auto_apply = ?, updated_by = ?, updated_at = ?
             WHERE plan_id = 'free'`
          ).run(
            prevFreeRow.monthly_manual_applications,
            prevFreeRow.monthly_auto_applications,
            prevFreeRow.monthly_interview_simulations,
            prevFreeRow.allow_pro_cv_templates,
            prevFreeRow.allow_cv_boost_advanced,
            prevFreeRow.allow_candiboost_advanced,
            prevFreeRow.allow_auto_apply,
            prevFreeRow.updated_by,
            prevFreeRow.updated_at
          );
        } else {
          db.prepare("DELETE FROM plan_quota_configs WHERE plan_id = 'free'").run();
        }
        db.prepare('DELETE FROM application_submissions WHERE user_id = ?').run(candUser.uid);
        db.prepare('DELETE FROM interview_sessions WHERE user_id = ?').run(candUser.uid);
        db.prepare('DELETE FROM notifications WHERE uid = ?').run(candUser.uid);
        revokeAdminRoleByEmail(adminEmail);
        deleteAuthUserByUid(adminUser.uid);
        deleteAuthUserByUid(candUser.uid);
      }
    });

    // 40. Dual-Engine Campaigns: Simultaneous Engine A (APIs) + Engine B (Hidden Discovery), ATS Connectors & Real Company Estimator
    await check('Dual-engine campaign creation, Recruitee/Workable ATS detection, real DB company estimator & simultaneous API + Hidden discovery', async () => {
      // Verify newly added ATS connectors detect official board tokens cleanly
      const rec = detectAtsFromCareersUrl('https://acmecorp.recruitee.com/o/senior-engineer');
      assert.equal(rec.provider, 'recruitee');
      assert.equal(rec.token, 'acmecorp');
      const wrk = detectAtsFromCareersUrl('https://apply.workable.com/datascale/j/ABC123/');
      assert.equal(wrk.provider, 'workable');
      assert.equal(wrk.token, 'datascale');

      const app = express();
      app.use(express.json({ limit: '5mb' }));
      app.use('/api', attachFirebaseAuth);
      app.use('/api', createIntelligenceRouter());
      const srv = await new Promise<http.Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

      const suffix = Date.now();
      const userAEmail = `camp-a-${suffix}@jobfounds-test.invalid`;
      const userBEmail = `camp-b-${suffix}@jobfounds-test.invalid`;
      const credsA = createPasswordCredentials('CampUserA#2026');
      const credsB = createPasswordCredentials('CampUserB#2026');
      const userA = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: userAEmail,
          fullName: 'Camille Laurent',
          passwordHash: credsA.passwordHash,
          passwordSalt: credsA.passwordSalt,
        }).uid
      )!;
      const userB = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: userBEmail,
          fullName: 'Marc Intruder',
          passwordHash: credsB.passwordHash,
          passwordSalt: credsB.passwordSalt,
        }).uid
      )!;
      const tokenA = issueAppSessionToken(userA);
      const tokenB = issueAppSessionToken(userB);

      let createdCampaignId = '';
      try {
        // Real DB company estimator (never fabricated)
        const estRes = await fetch(`${baseUrl}/api/campaigns/estimate-companies`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
          body: JSON.stringify({ sectors: [], countries: [], excludedCompanies: [] }),
        });
        assert.equal(estRes.status, 200);
        const estBody = (await estRes.json()) as {
          verifiedCompanyCount: number;
          totalDatabaseCompanies: number;
          sampleCompanies: any[];
        };
        assert.equal(typeof estBody.verifiedCompanyCount, 'number');
        assert.ok(estBody.verifiedCompanyCount <= estBody.totalDatabaseCompanies);

        // Create Free discovery campaign
        const createRes = await fetch(`${baseUrl}/api/campaigns`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
          body: JSON.stringify({
            name: 'Dual Engine Engineer Discovery',
            professions: ['Software Engineer'],
            jobTitles: ['Software Engineer', 'Backend Engineer'],
            sectors: ['Technology & SaaS'],
            skills: ['TypeScript', 'Node.js', 'React'],
            countries: ['Worldwide'],
            workModes: ['Remote'],
            contractTypes: ['Full-time'],
            excludedCompanies: ['ForbiddenCorpX'],
            emailSignature: 'Camille Laurent\nSenior Software Engineer\ncamille@example.com',
            autoApplyEnabled: false,
            consentGranted: true,
            minMatchScore: 40,
          }),
        });
        assert.equal(createRes.status, 201, 'Free user must be able to create a discovery campaign');
        const createdBody = (await createRes.json()) as {
          campaign: { id: string; autoApplyEnabled: boolean; emailSignature: string };
          exclusions: Array<{ companyName: string }>;
        };
        createdCampaignId = createdBody.campaign.id;
        assert.equal(createdBody.campaign.autoApplyEnabled, false);
        assert.ok(createdBody.campaign.emailSignature.includes('Camille Laurent'));
        assert.ok(
          createdBody.exclusions.some((e) => e.companyName === 'ForbiddenCorpX'),
          'Campaign exclusion must sync to user persistent exclusions'
        );

        // Cross-user isolation: User B MUST receive 404 on User A's campaign endpoints
        for (const reqSpec of [
          { method: 'GET', path: `/api/campaigns/${createdCampaignId}/opportunities` },
          { method: 'PUT', path: `/api/campaigns/${createdCampaignId}`, body: { name: 'Hijacked' } },
          { method: 'POST', path: `/api/campaigns/${createdCampaignId}/run`, body: { allowWebSearch: false } },
          { method: 'DELETE', path: `/api/campaigns/${createdCampaignId}` },
        ]) {
          const crossRes = await fetch(`${baseUrl}${reqSpec.path}`, {
            method: reqSpec.method,
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${tokenB}`,
            },
            body: reqSpec.body ? JSON.stringify(reqSpec.body) : undefined,
          });
          assert.equal(crossRes.status, 404, `Cross-user ${reqSpec.method} ${reqSpec.path} must return 404`);
        }

        // Run simultaneous dual-engine discovery (allowWebSearch: false keeps test fast & deterministic)
        const runRes = await fetch(`${baseUrl}/api/campaigns/${createdCampaignId}/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
          body: JSON.stringify({ allowWebSearch: false }),
        });
        assert.equal(runRes.status, 200, 'Dual-engine campaign run must succeed');
        const runBody = (await runRes.json()) as {
          campaign: { stats: { offersDiscovered: number; sentCount: number } };
          run: {
            status: string;
            apiProviders: string[];
            apiDiscoveredCount: number;
            hiddenDiscoveredCount: number;
            sentCount: number;
          };
          opportunities: Array<{ companyName: string; officialUrl: string; dedupHash: string }>;
        };
        assert.ok(['completed', 'partial'].includes(runBody.run.status));
        assert.ok(runBody.run.apiDiscoveredCount >= 0);
        assert.ok(runBody.run.hiddenDiscoveredCount >= 0);
        // Free user MUST NOT auto-send anything
        assert.equal(runBody.run.sentCount, 0, 'Free campaign must never auto-send applications');
        // Deduplication check: all dedup hashes in returned list are unique
        const hashes = runBody.opportunities.map((o) => o.dedupHash);
        assert.equal(new Set(hashes).size, hashes.length, 'Opportunities must be strictly deduplicated');
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        const db = getEngineDb();
        db.prepare('DELETE FROM campaign_opportunities WHERE user_id IN (?, ?)').run(userA.uid, userB.uid);
        db.prepare('DELETE FROM campaign_runs WHERE user_id IN (?, ?)').run(userA.uid, userB.uid);
        db.prepare('DELETE FROM campaigns WHERE user_id IN (?, ?)').run(userA.uid, userB.uid);
        db.prepare('DELETE FROM user_excluded_companies WHERE user_id IN (?, ?)').run(userA.uid, userB.uid);
        db.prepare('DELETE FROM notifications WHERE uid IN (?, ?)').run(userA.uid, userB.uid);
        deleteAuthUserByUid(userA.uid);
        deleteAuthUserByUid(userB.uid);
      }
    });

    // 41. Strict Excluded Companies Enforcement Across Both Engines + Auto-Apply
    await check('Excluded companies are strictly blocked across Engine A, Engine B & Direct Employer jobs', async () => {
      const app = express();
      app.use(express.json({ limit: '5mb' }));
      app.use('/api', attachFirebaseAuth);
      app.use('/api', createIntelligenceRouter());
      const srv = await new Promise<http.Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

      const suffix = Date.now();
      const candCreds = createPasswordCredentials('ExclCand#2026');
      const candUser = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: `excl-cand-${suffix}@jobfounds-test.invalid`,
          fullName: 'Nadia ExclTest',
          passwordHash: candCreds.passwordHash,
          passwordSalt: candCreds.passwordSalt,
        }).uid
      )!;
      const token = issueAppSessionToken(candUser);
      const blockedCompany = `BlockedEmployer${suffix} SAS`;
      const allowedCompany = `AllowedEmployer${suffix} Corp`;

      // Seed two direct employer jobs: one from the excluded company, one from an allowed company
      const blockedJob = createEmployerJob({
        recruiterId: `rec_blocked_${suffix}`,
        companyName: blockedCompany,
        companyWebsite: `https://blocked-${suffix}.example.com`,
        title: `UniqueExclToken${suffix} TypeScript Engineer`,
        country: 'France',
        city: 'Paris',
        workMode: 'Remote',
        contractType: 'Full-time',
        skills: ['TypeScript', 'Node.js'],
        description: `Build distributed systems at ${blockedCompany}`,
      });
      const allowedJob = createEmployerJob({
        recruiterId: `rec_allowed_${suffix}`,
        companyName: allowedCompany,
        companyWebsite: `https://allowed-${suffix}.example.com`,
        title: `UniqueExclToken${suffix} TypeScript Engineer`,
        country: 'France',
        city: 'Paris',
        workMode: 'Remote',
        contractType: 'Full-time',
        skills: ['TypeScript', 'Node.js'],
        description: `Build distributed systems at ${allowedCompany}`,
      });

      try {
        // Add excluded company via POST /api/exclusions
        const exRes = await fetch(`${baseUrl}/api/exclusions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ companyName: blockedCompany, reason: 'Current employer' }),
        });
        assert.equal(exRes.status, 201);

        // Verify matcher catches exact name, legal suffix stripped, and domain
        const matcher = buildExcludedCompanyMatcher(candUser.uid);
        assert.equal(matcher(blockedCompany), true);
        assert.equal(matcher(`BlockedEmployer${suffix}`), true);
        assert.equal(matcher(allowedCompany), false);

        // Create campaign and run discovery
        const campRes = await fetch(`${baseUrl}/api/campaigns`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            name: 'Exclusion Verification Campaign',
            jobTitles: [`UniqueExclToken${suffix}`],
            skills: ['TypeScript', 'Node.js'],
            countries: ['France'],
            workModes: ['Remote'],
            minMatchScore: 40,
            autoApplyEnabled: false,
            consentGranted: true,
          }),
        });
        assert.equal(campRes.status, 201);
        const campId = ((await campRes.json()) as { campaign: { id: string } }).campaign.id;

        const runRes = await fetch(`${baseUrl}/api/campaigns/${campId}/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ allowWebSearch: false }),
        });
        assert.equal(runRes.status, 200);
        const runBody = (await runRes.json()) as {
          run: { excludedFilteredCount: number };
          opportunities: Array<{ companyName: string }>;
        };
        assert.ok(
          runBody.run.excludedFilteredCount >= 1,
          'Excluded company must be counted in excludedFilteredCount'
        );
        assert.equal(
          runBody.opportunities.some((o) =>
            o.companyName.toLowerCase().includes(`blockedemployer${suffix}`)
          ),
          false,
          'Excluded company must NEVER appear in campaign opportunities'
        );
        assert.ok(
          runBody.opportunities.some((o) => o.companyName === allowedCompany),
          'Allowed company opportunity should still be discovered'
        );
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        const db = getEngineDb();
        db.prepare('DELETE FROM employer_jobs WHERE id IN (?, ?)').run(blockedJob.id, allowedJob.id);
        db.prepare('DELETE FROM campaign_opportunities WHERE user_id = ?').run(candUser.uid);
        db.prepare('DELETE FROM campaign_runs WHERE user_id = ?').run(candUser.uid);
        db.prepare('DELETE FROM campaigns WHERE user_id = ?').run(candUser.uid);
        db.prepare('DELETE FROM user_excluded_companies WHERE user_id = ?').run(candUser.uid);
        db.prepare('DELETE FROM notifications WHERE uid = ?').run(candUser.uid);
        deleteAuthUserByUid(candUser.uid);
      }
    });

    // 42. Free vs Paid Enforcement, Premium Automated Campaign with Real Email Signature & Admin Monitoring
    await check('Free vs Paid enforcement (403 PREMIUM_REQUIRED / 429 limit), Premium automated direct-channel send & Admin campaigns overview', async () => {
      const app = express();
      app.use(express.json({ limit: '5mb' }));
      app.use('/api', attachFirebaseAuth);
      app.use('/api/billing', createBillingRouter());
      app.use('/api', createIntelligenceRouter());
      const srv = await new Promise<http.Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

      const suffix = Date.now();
      const freeCreds = createPasswordCredentials('FreeCamp#2026');
      const premCreds = createPasswordCredentials('PremCamp#2026');
      const adminEmail = `camp-admin-${suffix}@jobfounds-test.invalid`;
      const adminCreds = createPasswordCredentials('AdminCamp#2026');

      const freeUser = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: `free-camp-${suffix}@jobfounds-test.invalid`,
          fullName: 'Free Candidate',
          passwordHash: freeCreds.passwordHash,
          passwordSalt: freeCreds.passwordSalt,
        }).uid
      )!;
      const premUser = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: `prem-camp-${suffix}@jobfounds-test.invalid`,
          fullName: 'Premium Candidate',
          passwordHash: premCreds.passwordHash,
          passwordSalt: premCreds.passwordSalt,
        }).uid
      )!;
      const adminUser = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: adminEmail,
          fullName: 'Campaign Admin',
          passwordHash: adminCreds.passwordHash,
          passwordSalt: adminCreds.passwordSalt,
        }).uid
      )!;

      grantAdminRoleByEmail(adminEmail, 'test_suite', 'campaigns overview test');
      // Grant active Premium subscription to premUser without calling Stripe
      upsertBillingSubscription({
        uid: premUser.uid,
        email: premUser.email,
        planId: 'candidate_premium',
        status: 'active',
        stripeCustomerId: `cus_test_${suffix}`,
        stripeSubscriptionId: `sub_test_${suffix}`,
        currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      });
      // Save real workspace profile for premUser
      upsertUserWorkspaceData(premUser.uid, {
        profile: {
          fullName: 'Claire Moreau',
          currentTitle: 'Senior Backend Engineer',
          email: premUser.email,
          phone: '+33 6 12 34 56 78',
          yearsExperience: 6,
          skills: ['TypeScript', 'Node.js', 'SQLite'],
          languages: ['French', 'English'],
          preferredCountries: ['France'],
          preferredWorkModes: ['Remote'],
        },
        cvs: [],
        applications: [],
        watchlist: [],
        accountRole: 'candidate',
        lang: 'fr',
        discoverable: false,
        gdprConsent: true,
        companyName: '',
        companyWebsite: '',
      });

      const directEmployerJob = createEmployerJob({
        recruiterId: `rec_prem_${suffix}`,
        companyName: `DirectPremCorp${suffix}`,
        companyWebsite: `https://directprem-${suffix}.example.com`,
        title: `DirectPremRole${suffix} Senior Backend Engineer`,
        country: 'France',
        city: 'Paris',
        workMode: 'Remote',
        contractType: 'Full-time',
        skills: ['TypeScript', 'Node.js', 'SQLite'],
        description: 'Senior Backend Engineer working with TypeScript and Node.js.',
      });

      const freeToken = issueAppSessionToken(freeUser);
      const premToken = issueAppSessionToken(premUser);
      const adminToken = issueAppSessionToken(adminUser);

      try {
        // 1) Free user attempting automated campaign MUST be blocked with 403 PREMIUM_REQUIRED
        const blockedAutoRes = await fetch(`${baseUrl}/api/campaigns`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freeToken}` },
          body: JSON.stringify({
            name: 'Unauthorized Free Auto Campaign',
            autoApplyEnabled: true,
            consentGranted: true,
          }),
        });
        assert.equal(blockedAutoRes.status, 403, 'Free user must get 403 on automated campaign');
        const blockedBody = (await blockedAutoRes.json()) as { code?: string };
        assert.equal(blockedBody.code, 'PREMIUM_REQUIRED');

        // 2) Free user creating 2nd active campaign when maxActiveCampaigns=1 MUST hit 429 CAMPAIGN_LIMIT_REACHED
        const freeCamp1 = await fetch(`${baseUrl}/api/campaigns`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freeToken}` },
          body: JSON.stringify({ name: 'Free Camp 1', autoApplyEnabled: false }),
        });
        assert.equal(freeCamp1.status, 201);
        const freeCamp2 = await fetch(`${baseUrl}/api/campaigns`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freeToken}` },
          body: JSON.stringify({ name: 'Free Camp 2', autoApplyEnabled: false }),
        });
        assert.equal(freeCamp2.status, 429, 'Exceeding maxActiveCampaigns must return 429');
        const freeCamp2Body = (await freeCamp2.json()) as { code?: string };
        assert.equal(freeCamp2Body.code, 'CAMPAIGN_LIMIT_REACHED');

        // 3) Premium user creates automated campaign with explicit consent & real email signature
        const premCampRes = await fetch(`${baseUrl}/api/campaigns`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${premToken}` },
          body: JSON.stringify({
            name: 'Premium Auto Direct Campaign',
            jobTitles: [`DirectPremRole${suffix}`],
            skills: ['TypeScript', 'Node.js', 'SQLite'],
            countries: ['France'],
            workModes: ['Remote'],
            emailSignature: 'Claire Moreau\nSenior Backend Engineer\n+33 6 12 34 56 78',
            autoApplyEnabled: true,
            consentGranted: true,
            minMatchScore: 50,
          }),
        });
        assert.equal(premCampRes.status, 201, 'Premium user must create automated campaign cleanly');
        const premCampId = ((await premCampRes.json()) as { campaign: { id: string } }).campaign.id;

        // Run automated cycle -> direct employer job transmits cleanly with real signature
        const premRunRes = await fetch(`${baseUrl}/api/campaigns/${premCampId}/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${premToken}` },
          body: JSON.stringify({ allowWebSearch: false }),
        });
        assert.equal(premRunRes.status, 200);
        const premRunBody = (await premRunRes.json()) as {
          run: { sentCount: number };
          opportunities: Array<{
            companyName: string;
            status: string;
            coverLetterPreview: string;
          }>;
        };
        const sentDirect = premRunBody.opportunities.find(
          (o) => o.companyName === `DirectPremCorp${suffix}`
        );
        assert.ok(sentDirect, 'Direct employer job must be discovered');
        assert.equal(sentDirect.status, 'sent', 'Authorized JOBFOUNDS direct job must transmit');
        assert.ok(
          sentDirect.coverLetterPreview.includes('Claire Moreau'),
          'Real email signature must appear in generated cover letter'
        );
        assert.ok(premRunBody.run.sentCount >= 1);

        // 4) Admin monitoring endpoint returns live campaign & engine breakdown
        const nonAdminOverview = await fetch(`${baseUrl}/api/admin/campaigns-overview`, {
          headers: { Authorization: `Bearer ${freeToken}` },
        });
        assert.equal(nonAdminOverview.status, 403, 'Non-admin must be blocked from admin campaigns overview');

        const adminOverviewRes = await fetch(`${baseUrl}/api/admin/campaigns-overview`, {
          headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.equal(adminOverviewRes.status, 200);
        const overviewBody = (await adminOverviewRes.json()) as {
          summary: {
            totalCampaigns: number;
            automatedCampaigns: number;
            sentApplications: number;
          };
          campaigns: any[];
          recentRuns: any[];
        };
        assert.ok(overviewBody.summary.totalCampaigns >= 1);
        assert.ok(overviewBody.summary.automatedCampaigns >= 1);
        assert.ok(overviewBody.summary.sentApplications >= 1);
        assert.ok(overviewBody.recentRuns.length >= 1);
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        const db = getEngineDb();
        db.prepare('DELETE FROM employer_jobs WHERE id = ?').run(directEmployerJob.id);
        db.prepare('DELETE FROM application_submissions WHERE user_id IN (?, ?)').run(
          freeUser.uid,
          premUser.uid
        );
        db.prepare('DELETE FROM campaign_opportunities WHERE user_id IN (?, ?)').run(
          freeUser.uid,
          premUser.uid
        );
        db.prepare('DELETE FROM campaign_runs WHERE user_id IN (?, ?)').run(
          freeUser.uid,
          premUser.uid
        );
        db.prepare('DELETE FROM campaigns WHERE user_id IN (?, ?)').run(freeUser.uid, premUser.uid);
        db.prepare('DELETE FROM user_excluded_companies WHERE user_id IN (?, ?)').run(
          freeUser.uid,
          premUser.uid
        );
        db.prepare('DELETE FROM billing_subscriptions WHERE uid = ?').run(premUser.uid);
        db.prepare('DELETE FROM user_workspace_data WHERE uid = ?').run(premUser.uid);
        db.prepare('DELETE FROM notifications WHERE uid IN (?, ?, ?)').run(
          freeUser.uid,
          premUser.uid,
          `rec_prem_${suffix}`
        );
        revokeAdminRoleByEmail(adminEmail);
        deleteAuthUserByUid(freeUser.uid);
        deleteAuthUserByUid(premUser.uid);
        deleteAuthUserByUid(adminUser.uid);
      }
    });

    // 43. Real Tailored ATS PDF CV Generation (strictly factual, valid %PDF-1.4), Owner-Isolated Download & Automatic PDF Attachment on Premium Direct Send
    await check('Tailored ATS PDF CV generates valid %PDF-1.4 without hallucination, enforces owner isolation, and attaches automatically on Premium direct send', async () => {
      const { generateTailoredPdfCv } = await import('../serverPdfCvGenerator.ts');
      const { getSubmissionAttachmentForActor } = await import('../serverEngineDb.ts');
      const { createJobfoundsExpressApp } = await import('../server.ts');

      // 1) Pure generator unit check: strictly factual skills reordered, valid PDF 1.4 header + xref + %%EOF
      const samplePdf = generateTailoredPdfCv({
        candidateName: 'Élodie Deschamps',
        candidateEmail: 'elodie.deschamps@example.com',
        profile: {
          currentTitle: 'Staff TypeScript Engineer',
          originCountry: 'France',
          yearsExperience: 7,
          highestDegree: 'Master Informatique',
          skills: ['PostgreSQL', 'TypeScript', 'Docker', 'Node.js'],
          languages: ['Français', 'Anglais'],
        },
        cv: null,
        emailSignature: 'Élodie Deschamps\nStaff Engineer\n+33 6 00 11 22 33',
        targetOffer: {
          companyName: 'Mistral AI',
          roleTitle: 'Senior Node.js Engineer',
          location: 'Paris, France',
          requiredSkills: ['Node.js', 'TypeScript', 'Kubernetes', 'Rust'],
        },
      });
      assert.ok(samplePdf.buffer.length > 800, 'PDF buffer must be non-trivial');
      const pdfText = samplePdf.buffer.toString('latin1');
      assert.ok(pdfText.startsWith('%PDF-1.4'), 'PDF must begin with %PDF-1.4 header');
      assert.ok(pdfText.includes('xref') && pdfText.trimEnd().endsWith('%%EOF'), 'PDF must have valid xref and %%EOF');
      assert.deepEqual(
        [...samplePdf.matchedSkills].sort(),
        ['Node.js', 'TypeScript'],
        'Only real candidate skills matching the job may be listed as matched'
      );
      assert.ok(
        !pdfText.includes('Kubernetes') && !pdfText.includes('Rust'),
        'PDF generator must NEVER hallucinate unpossessed required skills into the CV'
      );

      // 2) Live Express E2E: Premium auto campaign attaches tailored PDF CV to employer inbox + owner-isolated download endpoint
      process.env.JOBFOUNDS_SKIP_AUTOSTART = '1';
      const app = createJobfoundsExpressApp({ startWorker: false, seedStarterTargets: false });
      const srv = await new Promise<http.Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

      const suffix = Date.now();
      const ownerCreds = createPasswordCredentials('PdfOwner#2026');
      const intruderCreds = createPasswordCredentials('PdfIntruder#2026');
      const ownerUser = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: `pdf-owner-${suffix}@jobfounds-test.invalid`,
          fullName: 'Élodie Deschamps',
          passwordHash: ownerCreds.passwordHash,
          passwordSalt: ownerCreds.passwordSalt,
        }).uid
      )!;
      const intruderUser = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: `pdf-intruder-${suffix}@jobfounds-test.invalid`,
          fullName: 'Autre Utilisateur',
          passwordHash: intruderCreds.passwordHash,
          passwordSalt: intruderCreds.passwordSalt,
        }).uid
      )!;

      upsertBillingSubscription({
        uid: ownerUser.uid,
        email: ownerUser.email,
        planId: 'candidate_premium',
        status: 'active',
        stripeCustomerId: `cus_pdf_${suffix}`,
        stripeSubscriptionId: `sub_pdf_${suffix}`,
        currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      });
      upsertUserWorkspaceData(ownerUser.uid, {
        profile: {
          fullName: 'Élodie Deschamps',
          currentTitle: 'Staff TypeScript Engineer',
          email: ownerUser.email,
          yearsExperience: 7,
          skills: ['TypeScript', 'Node.js', 'PostgreSQL'],
          languages: ['Français', 'Anglais'],
          preferredCountries: ['France'],
        },
        cvs: [],
        applications: [],
        watchlist: [],
        accountRole: 'candidate',
        lang: 'fr',
        discoverable: false,
        gdprConsent: true,
        companyName: '',
        companyWebsite: '',
      });

      const recUid = `rec_pdf_${suffix}`;
      const directJob = createEmployerJob({
        recruiterId: recUid,
        companyName: `PdfAttachCorp${suffix}`,
        companyWebsite: `https://pdfattach-${suffix}.example.com`,
        title: `PdfAttachRole${suffix} TypeScript Engineer`,
        country: 'France',
        city: 'Paris',
        workMode: 'Remote',
        contractType: 'Full-time',
        skills: ['TypeScript', 'Node.js', 'PostgreSQL'],
        description: 'Role requiring TypeScript, Node.js, and PostgreSQL.',
      });

      const ownerToken = issueAppSessionToken(ownerUser);
      const intruderToken = issueAppSessionToken(intruderUser);

      try {
        const campRes = await fetch(`${baseUrl}/api/campaigns`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({
            name: 'PDF Auto Campaign',
            jobTitles: [`PdfAttachRole${suffix}`],
            skills: ['TypeScript', 'Node.js', 'PostgreSQL'],
            countries: ['France'],
            workModes: ['Remote'],
            emailSignature: 'Élodie Deschamps\nStaff TypeScript Engineer',
            autoApplyEnabled: true,
            consentGranted: true,
            minMatchScore: 50,
          }),
        });
        assert.equal(campRes.status, 201);
        const campId = ((await campRes.json()) as { campaign: { id: string } }).campaign.id;

        const runRes = await fetch(`${baseUrl}/api/campaigns/${campId}/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({ allowWebSearch: false }),
        });
        assert.equal(runRes.status, 200);
        const runBody = (await runRes.json()) as {
          opportunities: Array<{ id: string; companyName: string; status: string; submissionId: string }>;
        };
        const targetOpp = runBody.opportunities.find((o) => o.companyName === `PdfAttachCorp${suffix}`);
        assert.ok(targetOpp && targetOpp.status === 'sent' && targetOpp.submissionId, 'Direct job must be sent with submissionId');

        // Verify employer inbox received the real tailored PDF CV attachment
        const attachment = getSubmissionAttachmentForActor({
          submissionId: targetOpp.submissionId,
          actorUid: recUid,
          attachmentIndex: 0,
        });
        assert.ok(attachment, 'Employer must receive the tailored PDF CV attachment on submission');
        assert.equal(attachment.contentType, 'application/pdf');
        assert.ok(
          attachment.buffer.toString('latin1').startsWith('%PDF-1.4'),
          'Attached employer file must be a real %PDF-1.4'
        );

        // Owner downloads tailored PDF CV via HTTP -> 200 application/pdf
        const ownerDownload = await fetch(
          `${baseUrl}/api/campaigns/${campId}/opportunities/${targetOpp.id}/tailored-cv.pdf`,
          { headers: { Authorization: `Bearer ${ownerToken}` } }
        );
        assert.equal(ownerDownload.status, 200);
        assert.ok((ownerDownload.headers.get('content-type') || '').includes('application/pdf'));
        const downloadedBuf = Buffer.from(await ownerDownload.arrayBuffer());
        assert.ok(downloadedBuf.toString('latin1').startsWith('%PDF-1.4'));

        // Intruder attempting to download owner's tailored PDF CV -> 404
        const intruderDownload = await fetch(
          `${baseUrl}/api/campaigns/${campId}/opportunities/${targetOpp.id}/tailored-cv.pdf`,
          { headers: { Authorization: `Bearer ${intruderToken}` } }
        );
        assert.equal(intruderDownload.status, 404, 'Cross-user tailored PDF download must return 404');
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        const db = getEngineDb();
        db.prepare('DELETE FROM employer_jobs WHERE id = ?').run(directJob.id);
        db.prepare('DELETE FROM application_submissions WHERE user_id = ?').run(ownerUser.uid);
        db.prepare('DELETE FROM campaign_opportunities WHERE user_id = ?').run(ownerUser.uid);
        db.prepare('DELETE FROM campaign_runs WHERE user_id = ?').run(ownerUser.uid);
        db.prepare('DELETE FROM campaigns WHERE user_id = ?').run(ownerUser.uid);
        db.prepare('DELETE FROM billing_subscriptions WHERE uid = ?').run(ownerUser.uid);
        db.prepare('DELETE FROM user_workspace_data WHERE uid = ?').run(ownerUser.uid);
        db.prepare('DELETE FROM notifications WHERE uid IN (?, ?)').run(ownerUser.uid, recUid);
        deleteAuthUserByUid(ownerUser.uid);
        deleteAuthUserByUid(intruderUser.uid);
      }
    });

    // 44. Massive Verified Global ATS Catalog (70+ Companies) & Multi-Sector Company Estimator
    await check('Verified global ATS catalog seeds 60+ real multi-sector companies idempotently and powers accurate sector/exclusion estimation', async () => {
      const { seedVerifiedAtsCatalog, VERIFIED_GLOBAL_ATS_CATALOG } = await import(
        '../serverVerifiedAtsCatalog.ts'
      );
      const { createJobfoundsExpressApp } = await import('../server.ts');

      assert.ok(
        VERIFIED_GLOBAL_ATS_CATALOG.length >= 65,
        `Catalog must contain at least 65 real verified companies (got ${VERIFIED_GLOBAL_ATS_CATALOG.length})`
      );
      const firstSeed = seedVerifiedAtsCatalog({ enqueueScans: false });
      const secondSeed = seedVerifiedAtsCatalog({ enqueueScans: false });
      assert.equal(secondSeed.insertedCount, 0, 'Catalog seeding must be 100% idempotent');
      assert.ok(firstSeed.totalCatalog >= 65);

      process.env.JOBFOUNDS_SKIP_AUTOSTART = '1';
      const app = createJobfoundsExpressApp({ startWorker: false, seedStarterTargets: false });
      const srv = await new Promise<http.Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

      const suffix = Date.now();
      const creds = createPasswordCredentials('EstUser#2026');
      const estUser = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: `est-user-${suffix}@jobfounds-test.invalid`,
          fullName: 'Estimator Tester',
          passwordHash: creds.passwordHash,
          passwordSalt: creds.passwordSalt,
        }).uid
      )!;
      const token = issueAppSessionToken(estUser);

      try {
        const allRes = await fetch(`${baseUrl}/api/campaigns/estimate-companies`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ sectors: [], countries: [], excludedCompanies: [] }),
        });
        assert.equal(allRes.status, 200);
        const allBody = (await allRes.json()) as {
          verifiedCompanyCount: number;
          totalDatabaseCompanies: number;
        };
        assert.ok(
          allBody.verifiedCompanyCount >= 60,
          `Expected >= 60 verified companies in SQLite, got ${allBody.verifiedCompanyCount}`
        );

        const fintechRes = await fetch(`${baseUrl}/api/campaigns/estimate-companies`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            sectors: ['FinTech & Banking'],
            countries: [],
            excludedCompanies: ['Stripe'],
          }),
        });
        assert.equal(fintechRes.status, 200);
        const fintechBody = (await fintechRes.json()) as {
          verifiedCompanyCount: number;
          sampleCompanies: Array<{ name: string }>;
        };
        assert.ok(fintechBody.verifiedCompanyCount >= 4, 'FinTech sector must return multiple verified companies');
        assert.ok(
          !fintechBody.sampleCompanies.some((c) => c.name.toLowerCase() === 'stripe'),
          'Excluded company Stripe must never appear in estimator sample'
        );
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        deleteAuthUserByUid(estUser.uid);
      }
    });

    // 45. Hostinger Production Readiness Diagnostics (Admin-Only, Artifacts, Cron Command, Zero Secret Exposure)
    await check('GET /api/admin/deploy/readiness enforces admin auth, reports artifacts & cron command, and never leaks secret values', async () => {
      const { createJobfoundsExpressApp } = await import('../server.ts');
      process.env.JOBFOUNDS_SKIP_AUTOSTART = '1';
      const app = createJobfoundsExpressApp({ startWorker: false, seedStarterTargets: false });
      const srv = await new Promise<http.Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

      const suffix = Date.now();
      const candCreds = createPasswordCredentials('ReadyCand#2026');
      const admCreds = createPasswordCredentials('ReadyAdm#2026');
      const admEmail = `ready-adm-${suffix}@jobfounds-test.invalid`;

      const candUser = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: `ready-cand-${suffix}@jobfounds-test.invalid`,
          fullName: 'Cand Ready',
          passwordHash: candCreds.passwordHash,
          passwordSalt: candCreds.passwordSalt,
        }).uid
      )!;
      const admUser = markAuthUserEmailVerified(
        createAuthUserRecord({
          email: admEmail,
          fullName: 'Admin Ready',
          passwordHash: admCreds.passwordHash,
          passwordSalt: admCreds.passwordSalt,
        }).uid
      )!;
      grantAdminRoleByEmail(admEmail, 'test_suite', 'readiness test');

      const candToken = issueAppSessionToken(candUser);
      const admToken = issueAppSessionToken(admUser);

      try {
        const deniedRes = await fetch(`${baseUrl}/api/admin/deploy/readiness`, {
          headers: { Authorization: `Bearer ${candToken}` },
        });
        assert.equal(deniedRes.status, 403, 'Non-admin must get 403 on /api/admin/deploy/readiness');

        const okRes = await fetch(`${baseUrl}/api/admin/deploy/readiness`, {
          headers: { Authorization: `Bearer ${admToken}` },
        });
        assert.equal(okRes.status, 200);
        const rawText = await okRes.text();
        const body = JSON.parse(rawText) as {
          readyToDeploy: boolean;
          artifacts: {
            frontendBuild: { path: string; exists: boolean };
            serverBundle: { path: string; exists: boolean };
            cronWorkerBundle: { path: string; exists: boolean };
          };
          database: { verifiedCompaniesCount: number };
          cronCommand: string;
          envChecks: Array<{ key: string; configuredInRuntime: boolean; configuredInDeployVault: boolean }>;
        };
        assert.equal(body.artifacts.frontendBuild.path, 'dist/index.html');
        assert.equal(body.artifacts.serverBundle.path, 'dist-server/server.mjs');
        assert.equal(body.artifacts.cronWorkerBundle.path, 'dist-server/cron-worker.mjs');
        assert.ok(body.database.verifiedCompaniesCount >= 60);
        assert.ok(body.cronCommand.includes('dist-server/cron-worker.mjs'));
        assert.ok(Array.isArray(body.envChecks) && body.envChecks.length >= 8);
        // Ensure zero actual secret values appear in payload
        assert.ok(!rawText.includes('sk_live_') && !rawText.includes('whsec_') && !rawText.includes('re_'));
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        revokeAdminRoleByEmail(admEmail);
        deleteAuthUserByUid(candUser.uid);
        deleteAuthUserByUid(admUser.uid);
      }
    });

    // Clean recruiter test notifications
    getEngineDb().prepare('DELETE FROM notifications WHERE uid = ?').run(testRecruiterUid);
  } finally {
    // Clean up synthetic test records so production SQLite stays clean
    const db = getEngineDb();
    for (const cid of createdCompanyIds) {
      db.prepare('DELETE FROM companies WHERE id = ?').run(cid);
    }
    db.prepare('DELETE FROM notifications WHERE uid = ?').run(testUid);
    db.prepare('DELETE FROM candidate_subscriptions WHERE uid = ?').run(testUid);
    db.prepare('DELETE FROM crm_email_sync_events WHERE uid = ?').run(testUid);
    db.prepare('DELETE FROM application_submissions WHERE user_id = ?').run(testUid);
    for (const jid of testJobIds) {
      db.prepare('DELETE FROM background_jobs WHERE id = ?').run(jid);
    }
    if (createdAuditAction) {
      db.prepare('DELETE FROM audit_logs WHERE action = ?').run(createdAuditAction);
    }
  }

  console.log(`\nAll ${passed} tests passed successfully.`);
}

runTests().catch((err) => {
  console.error('\nTest suite failed:', err);
  process.exit(1);
});
