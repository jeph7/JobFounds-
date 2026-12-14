import express from 'express';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import {
  type BackgroundJobRecord,
  type CareerChangeRecord,
  type CareerJobRecord,
  type CompanyRecord,
  type CompanySignalRecord,
  addUserExcludedCompany,
  applyInboundRecruiterReplyToSubmission,
  closeEmployerJobByOwner,
  confirmPortalSubmission,
  countUserActiveCampaigns,
  countVerifiedCompaniesMatchingFilters,
  createCampaign,
  createEmployerJob,
  createEngineDbBackup,
  createNotification,
  deleteCampaign,
  enqueueBackgroundJob,
  getAdminCampaignsOverview,
  getAuthUserByEmail,
  getCampaignById,
  getCandidateSubscription,
  getCompanyById,
  getEngineDb,
  getEngineOverviewMetrics,
  getSubmissionAttachmentForActor,
  getUserJobBoostDashboard,
  getUserWorkspaceData,
  type HrContactRecord,
  linkSubmissionToCampaignOpportunity,
  listAllActiveCareerJobs,
  listAuditLogs,
  listBackgroundJobs,
  listCampaignOpportunities,
  listCampaignRuns,
  listCompanies,
  listCompanyCareerChanges,
  listCompanyCareerJobs,
  listCrmEmailSyncEvents,
  listEmployerReceivedApplications,
  listEngineDbBackups,
  listHrContacts,
  listOpenEmployerJobs,
  listRuntimeErrors,
  listSignals,
  listUserApplicationSubmissions,
  listUserCampaignActivityLogs,
  listUserCampaigns,
  listUserExcludedCompanies,
  listUserNotifications,
  logCampaignActivity,
  markCampaignOpportunityOpened,
  markNotificationRead,
  mergeCompanies,
  type NotificationRecord,
  recordCrmEmailSyncEvent,
  recordSiteVisit,
  removeUserExcludedCompany,
  resolveEngineBackupFilePath,
  respondToEmployerApplication,
  retryFailedJob,
  reviewHrContactAdmin,
  reviewSignalAdmin,
  setSourceEnabled,
  type SourceConfigRecord,
  listNewsletterSubscribers,
  subscribeNewsletterEmail,
  updateCampaign,
  updateCampaignOpportunityStatus,
  updateCompanyMonitored,
  upsertCandidateSubscription,
  upsertCompany,
  writeAuditLog,
} from './serverEngineDb.ts';
import {
  parseDeviceInfoFromRequest,
  resolveIpGeoForRequest,
} from './serverGeoIp.ts';
import {
  DuplicateApplicationError,
  checkLiveJobAvailability,
  submitRealApplication,
  verifyResendDomainStatus,
} from './serverApplicationEngine.ts';
import {
  type AnsweredFormQuestion,
  type CandidateFormContext,
  generateScreeningQuestionAnswers,
  inspectEmployerApplicationForm,
} from './serverAtsFormEngine.ts';
import {
  getUserEntitlements,
  requirePremiumPlan,
} from './serverBillingEngine.ts';
import {
  analyzeCampaignSearchProfile,
  findRegisteredUserCv,
  hasSubstantiveServerCv,
  runDualEngineCampaignCycle,
} from './serverCampaignEngine.ts';
import {
  processCampaignAssistantTurn,
  synthesizeCampaignSearchSheet,
} from './serverCampaignAssistant.ts';
import { monitorCompanyCareerPage } from './serverCareerMonitor.ts';
import {
  classifyRecruiterEmailReply,
  computeCandidateIntelligenceMatches,
  discoverCompaniesMultiCountry,
  discoverVerifiedHrContacts,
  dispatchNotificationsForCandidate,
  drainDuePacedApplications,
  getResendConfigStatus,
  type IntelligenceMatchItem,
  notifyOwnerOfNewsletterSubscriber,
  runCronBatch,
  runWorkerTick,
  scanCompanySignals,
  schedulePacedDispatchDrain,
  sendTestResendEmail,
  syncGmailRecruiterReplies,
} from './serverWorkerEngine.ts';
import crypto from 'node:crypto';
import {
  type AuthedRequest,
  createRateLimiter,
  extractClientIp,
  isAdminAuthUser,
  requireAdminAuth,
  requireFirebaseAuth,
} from './serverSecurity.ts';
import {
  checkLiveDomainHealth,
  getDeployDashboardState,
  getDeployRunById,
  getHostingerConfigView,
  getLatestBundlePath,
  listDeployEnvVarsView,
  saveDeployEnvVars,
  saveHostingerConfig,
  startHostingerDeployment,
  testHostingerConnection,
} from './serverDeployEngine.ts';
import { generateTailoredPdfCv } from './serverPdfCvGenerator.ts';
import { seedVerifiedAtsCatalog } from './serverVerifiedAtsCatalog.ts';

// -----------------------------------------------------------------------------
// API Serializers (align SQLite / Worker records 1:1 with Frontend Contracts)
// -----------------------------------------------------------------------------
export function serializeCompany(c: CompanyRecord) {
  return {
    ...c,
    officialDomain: c.domain || '',
    lastVerifiedAt: c.verifiedAt || null,
    sourceNames: c.sourceName ? [c.sourceName] : [],
    activeJobsCount: c.activeJobsCount ?? 0,
    signalsCount: c.signalsCount ?? 0,
    contactsCount: c.contactsCount ?? 0,
  };
}

export function serializeSignal(s: CompanySignalRecord) {
  return {
    ...s,
    evidenceText: s.evidenceQuote || '',
    detectedDate: (s.detectedAt || '').slice(0, 10),
    inferredSkills: s.skillsInferred || [],
    inferredRoles: s.skillsInferred?.length
      ? [`${s.skillsInferred[0]} Specialist`, `${s.companySector || 'Core'} Lead`]
      : [],
    createdAt: s.detectedAt,
  };
}

export function serializeCareerJob(j: CareerJobRecord & { companyName?: string }) {
  return {
    ...j,
    externalJobId: j.externalId,
    applyUrl: j.url || '',
    salaryRange: '',
    status: j.status === 'active' ? 'active' : 'expired',
    expiredAt: j.removedAt || null,
  };
}

export function serializeCareerChange(ch: CareerChangeRecord) {
  let detailsText = '';
  if (typeof ch.details === 'string') {
    detailsText = ch.details;
  } else if (ch.details && typeof ch.details === 'object') {
    const parts: string[] = [];
    if (ch.details.location) parts.push(String(ch.details.location));
    if (ch.details.department) parts.push(String(ch.details.department));
    if (ch.details.workMode) parts.push(String(ch.details.workMode));
    if (ch.details.atsSource) parts.push(String(ch.details.atsSource));
    detailsText = parts.length > 0 ? parts.join(' · ') : JSON.stringify(ch.details);
  }
  return {
    id: ch.id,
    companyId: ch.companyId,
    jobId: ch.careerJobId,
    changeType: ch.changeType === 'expired' ? 'removed' : ch.changeType,
    jobTitle: ch.jobTitle,
    details: detailsText,
    detectedAt: ch.detectedAt,
  };
}

export function serializeHrContact(hc: HrContactRecord) {
  return {
    ...hc,
    location: hc.department || '',
    contactChannel: hc.publicChannel || hc.sourceName || '',
    publicUrl: hc.publicProfileUrl || hc.sourceUrl || '',
    corporateEmail: hc.publicEmail || '',
    domainMxVerified: Boolean(hc.mxVerified || hc.emailDomainVerified),
    createdAt: hc.verifiedAt || '',
  };
}

export function serializeMatchItem(m: IntelligenceMatchItem) {
  return {
    id: m.id,
    companyId: m.companyId,
    companyName: m.companyName,
    country: m.companyCountry || '',
    location: m.companyLocation || '',
    sector: m.companySector || '',
    classification: m.classification,
    title: m.title,
    summary: m.evidenceSummary || '',
    overallScore: m.score,
    breakdown: {
      skills: m.breakdown.skillsScore,
      experience: m.breakdown.experienceRoleScore,
      education: m.breakdown.educationScore,
      languages: m.breakdown.languagesScore,
      locationAndMobility: m.breakdown.locationMobilityScore,
      workAuthorization: m.breakdown.workAuthorizationScore,
      availability: m.breakdown.availabilityScore,
      salary: m.breakdown.salaryScore,
      sourceReliability: m.breakdown.signalReliabilityScore,
      sectorAndRole: m.breakdown.experienceRoleScore,
      signalReliability: m.breakdown.signalReliabilityScore,
    },
    matchedSkills: m.matchedSkills,
    missingSkills: m.missingSkills,
    proofs: [
      {
        label: m.evidenceSummary || 'Verified source',
        url: m.evidenceUrl || m.companyWebsite || '',
        date: (m.detectedAt || '').slice(0, 10),
      },
    ],
    explanation: m.explanation,
    recommendedContact: m.recommendedContact
      ? {
          fullName: m.recommendedContact.fullName,
          roleTitle: m.recommendedContact.roleTitle,
          channel: m.recommendedContact.publicEmail
            ? `Email officiel vérifié (${m.recommendedContact.publicEmail})`
            : m.recommendedContact.publicProfileUrl
              ? 'Official Portal / Public Profile'
              : 'Public Directory',
          publicUrl: m.recommendedContact.publicProfileUrl || '',
          corporateEmail: m.recommendedContact.publicEmail || '',
          confidenceLevel: m.recommendedContact.confidenceLevel,
        }
      : null,
    applyUrl: m.evidenceUrl || m.companyWebsite || '',
  };
}

export function serializeNotification(n: NotificationRecord) {
  const typeMap: Record<string, string> = {
    new_job: 'new_matching_job',
    hiring_signal: 'company_hiring_signal',
    hidden_opportunity: 'unpublished_opportunity',
    new_contact: 'new_hr_contact',
    profile_match: 'profile_match',
    spontaneous_invite: 'spontaneous_invite',
    application_update: 'application_update',
  };
  return {
    id: n.id,
    userId: n.uid,
    type: typeMap[n.type] || 'profile_match',
    title: n.title,
    body: n.body,
    companyId: n.companyId,
    companyName: n.companyName,
    classification: n.classification,
    actionUrl: n.evidenceUrl || '',
    channelInApp: Boolean(n.channelStatus?.inApp ?? true),
    channelEmailSent: Boolean(n.channelStatus?.emailSent ?? false),
    read: Boolean(n.read),
    createdAt: n.createdAt,
  };
}

export function serializeBackgroundJob(j: BackgroundJobRecord) {
  return {
    id: j.id,
    jobType: j.jobType,
    status: j.status === 'cancelled' ? 'failed' : j.status,
    dedupKey: j.dedupKey,
    payload: j.payload,
    resultSummary: j.result ? JSON.stringify(j.result).slice(0, 220) : '',
    errorMessage: j.errorMessage || '',
    attempts: j.attempts,
    maxAttempts: j.maxAttempts,
    nextRunAt: j.nextRunAt,
    startedAt: j.startedAt,
    completedAt: j.finishedAt,
    createdBy: j.createdBy,
    createdAt: j.createdAt,
  };
}

export function serializeSourceConfig(s: SourceConfigRecord) {
  return {
    id: s.id,
    name: s.name,
    category: s.category,
    enabled: s.enabled,
    rateLimitPerHour: s.rateLimitPerHour,
    callsCurrentHour: s.callsLastHour,
    lastSuccessAt: s.lastSuccessAt,
    lastErrorAt: s.lastError ? s.updatedAt : null,
    lastErrorMessage: s.lastError || '',
    updatedAt: s.updatedAt,
  };
}

export function serializeAdminOverviewMetrics() {
  const raw = getEngineOverviewMetrics();
  const db = getEngineDb();
  const scalar = (sql: string) => Number(((db.prepare(sql).get() as any)?.c) || 0);
  const signalsPending = scalar("SELECT COUNT(*) as c FROM company_signals WHERE admin_status = 'pending'");
  const publishedJobsExpired = scalar("SELECT COUNT(*) as c FROM career_jobs WHERE status != 'active'");

  return {
    companiesRegistered: raw.companiesRegistered,
    companiesMonitored: raw.companiesMonitored,
    signalsTotal: raw.signalsDetected,
    signalsPending,
    publishedJobsActive: raw.publishedCareerJobs,
    publishedJobsExpired,
    unpublishedOpportunities: raw.unpublishedOpportunities,
    contactsTotal: raw.contactsIdentified,
    contactsVerified: raw.contactsVerified,
    jobsQueued: raw.jobsQueued,
    jobsRunning: raw.jobsRunning,
    jobsFailed: raw.jobsFailed,
    jobsCompleted: raw.jobsCompleted,
    notificationsSent: raw.notificationsSent,
    candidateSubscribers: raw.subscribedCandidates,
    aiUsage: raw.aiUsage,
    sources: raw.sources.map(serializeSourceConfig),
  };
}

// -----------------------------------------------------------------------------
// Zod Validation Schemas
// -----------------------------------------------------------------------------
const CompanyUpsertSchema = z.object({
  officialName: z.string().trim().min(2).max(140),
  officialWebsite: z.string().trim().max(300).optional().default(''),
  country: z.string().trim().max(80).optional().default(''),
  location: z.string().trim().max(120).optional().default(''),
  sector: z.string().trim().max(120).optional().default(''),
  estimatedSize: z.string().trim().max(80).optional().default(''),
  careersUrl: z.string().trim().max(400).optional().default(''),
  monitored: z.boolean().optional().default(true),
  monitorIntervalMinutes: z.number().int().min(15).max(10080).optional().default(720),
  autoCheckNow: z.boolean().optional().default(false),
});

const CompanyPatchSchema = z.object({
  officialName: z.string().trim().min(2).max(140).optional(),
  officialWebsite: z.string().trim().max(300).optional(),
  careersUrl: z.string().trim().max(400).optional(),
  country: z.string().trim().max(80).optional(),
  location: z.string().trim().max(120).optional(),
  sector: z.string().trim().max(120).optional(),
  estimatedSize: z.string().trim().max(80).optional(),
  monitored: z.boolean().optional(),
  monitorIntervalMinutes: z.number().int().min(15).max(10080).optional(),
  verificationStatus: z.enum(['Verified', 'Partially Verified', 'Unverified']).optional(),
});

const MatchRequestSchema = z.object({
  profile: z.object({
    currentTitle: z.string().max(160).optional(),
    yearsExperience: z.number().min(0).max(60).optional(),
    highestDegree: z.string().max(160).optional(),
    skills: z.array(z.string().max(80)).max(40).optional(),
    languages: z.array(z.string().max(60)).max(15).optional(),
    preferredCountries: z.array(z.string().max(80)).max(20).optional(),
    preferredCities: z.array(z.string().max(80)).max(20).optional(),
    preferredWorkModes: z.array(z.string().max(30)).max(5).optional(),
    originCountry: z.string().max(80).optional(),
    workAuthorization: z.string().max(160).optional(),
    relocationReady: z.boolean().optional(),
    availability: z.string().max(120).optional(),
    minSalaryAnnualUsd: z.number().min(0).max(2_000_000).optional(),
    targetSectors: z.array(z.string().max(80)).max(20).optional(),
  }),
});

const NotificationPrefsSchema = z.object({
  profile: z.record(z.string(), z.any()).optional().default({}),
  preferredCountries: z.array(z.string().max(80)).max(20).optional().default([]),
  preferredSectors: z.array(z.string().max(80)).max(20).optional().default([]),
  frequency: z.enum(['instant', 'daily', 'weekly']).optional().default('instant'),
  channels: z
    .object({
      inApp: z.boolean().default(true),
      email: z.boolean().default(false),
      push: z.boolean().default(false),
    })
    .optional()
    .default({ inApp: true, email: false, push: false }),
  enabled: z.boolean().optional().default(true),
});

const SignalReviewSchema = z.object({
  adminStatus: z.enum(['pending', 'verified', 'rejected']),
  adminNote: z.string().max(500).optional().default(''),
  classification: z
    .enum(['confirmed_job', 'confirmed_hiring_need', 'probable_hiring_signal', 'potential_opportunity'])
    .optional(),
});

const ContactReviewSchema = z.object({
  adminStatus: z.enum(['pending', 'verified', 'rejected']),
  confidenceLevel: z.enum(['confirmed', 'probable', 'unverified']).optional(),
});

const MergeCompaniesSchema = z.object({
  sourceId: z.string().min(4).max(128),
  targetId: z.string().min(4).max(128),
});

const EnqueueJobSchema = z.object({
  jobType: z.enum([
    'monitor_career_page',
    'scan_company_signals',
    'discover_hr_contacts',
    'evaluate_candidate_matches',
    'dispatch_notifications',
  ]),
  companyId: z.string().max(128).optional(),
  department: z.string().max(100).optional(),
});

const TestEmailSchema = z.object({
  to: z.string().trim().email().max(200).optional(),
});

export function createIntelligenceRouter() {
  const router = express.Router();

  const standardLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    maxAuthenticated: 120,
    maxGuest: 20,
    bucketPrefix: 'intel_std',
  });

  const scanLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    maxAuthenticated: 30,
    maxGuest: 0,
    bucketPrefix: 'intel_scan',
  });

  // ---------------------------------------------------------------------------
  // 1. Company Intelligence Database (Protected by Firebase Auth)
  // ---------------------------------------------------------------------------
  router.get('/intelligence/companies', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const companies = listCompanies({
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      country: typeof req.query.country === 'string' ? req.query.country : undefined,
      sector: typeof req.query.sector === 'string' ? req.query.sector : undefined,
      monitoredOnly: req.query.monitored === 'true',
      limit: Number(req.query.limit) || 100,
    }).map(serializeCompany);
    res.json({ companies });
  });

  router.post('/intelligence/companies', requireFirebaseAuth, standardLimiter, async (req: AuthedRequest, res) => {
    const parsed = CompanyUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid company payload.', details: parsed.error.flatten() });
      return;
    }
    try {
      const { autoCheckNow, ...input } = parsed.data;
      const result = upsertCompany({
        ...input,
        sourceName: `User Registration (${req.authUser!.email || req.authUser!.uid})`,
      });
      writeAuditLog({
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email,
        actorRole: isAdminAuthUser(req.authUser) ? 'admin' : 'user',
        action: result.created ? 'company_created' : 'company_merged',
        targetType: 'company',
        targetId: result.company.id,
        details: { officialName: result.company.officialName, atsProvider: result.company.atsProvider },
        ipAddress: extractClientIp(req),
      });

      let monitorResult: any = null;
      if (autoCheckNow && (result.company.careersUrl || result.company.atsProvider !== 'none')) {
        try {
          monitorResult = await monitorCompanyCareerPage(result.company.id);
        } catch (err) {
          monitorResult = { error: err instanceof Error ? err.message : String(err) };
        }
      } else if (result.company.monitored && (result.company.careersUrl || result.company.atsProvider !== 'none')) {
        enqueueBackgroundJob({
          jobType: 'monitor_career_page',
          dedupKey: `initial_career_${result.company.id}`,
          payload: { companyId: result.company.id },
          createdBy: req.authUser!.uid,
        });
      }

      const fresh = getCompanyById(result.company.id) || result.company;
      res.status(result.created ? 201 : 200).json({
        company: serializeCompany(fresh),
        created: result.created,
        merged: result.merged,
        monitorResult,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to register company.' });
    }
  });

  router.get('/intelligence/companies/:id', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const company = getCompanyById(req.params.id);
    if (!company) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }
    res.json({
      company: serializeCompany(company),
      careerJobs: listCompanyCareerJobs(company.id, true).map(serializeCareerJob),
      careerChanges: listCompanyCareerChanges(company.id, 60).map(serializeCareerChange),
      signals: listSignals({ companyId: company.id, includeRejected: isAdminAuthUser(req.authUser), limit: 60 }).map(
        serializeSignal
      ),
      contacts: listHrContacts({
        companyId: company.id,
        includeRejected: isAdminAuthUser(req.authUser),
        limit: 60,
      }).map(serializeHrContact),
    });
  });

  router.patch('/intelligence/companies/:id', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const parsed = CompanyPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid update payload.', details: parsed.error.flatten() });
      return;
    }
    const data = { ...parsed.data };
    if (data.verificationStatus && !isAdminAuthUser(req.authUser)) {
      delete data.verificationStatus;
    }
    const updated = updateCompanyMonitored(req.params.id, data);
    if (!updated) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }
    writeAuditLog({
      actorUid: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      actorRole: isAdminAuthUser(req.authUser) ? 'admin' : 'user',
      action: 'company_updated',
      targetType: 'company',
      targetId: updated.id,
      details: data,
      ipAddress: extractClientIp(req),
    });
    res.json({ company: serializeCompany(updated) });
  });

  // ---------------------------------------------------------------------------
  // 2. Career Page Check, Signal Scan & HR Contact Discovery Triggers
  // ---------------------------------------------------------------------------
  router.post(
    '/intelligence/companies/:id/monitor-career',
    requireFirebaseAuth,
    scanLimiter,
    async (req: AuthedRequest, res) => {
      const company = getCompanyById(req.params.id);
      if (!company) {
        res.status(404).json({ error: 'Company not found.' });
        return;
      }
      const mode = req.body?.mode === 'queue' ? 'queue' : 'sync';
      if (mode === 'queue') {
        const queued = enqueueBackgroundJob({
          jobType: 'monitor_career_page',
          dedupKey: `manual_career_${company.id}`,
          payload: { companyId: company.id },
          createdBy: req.authUser!.uid,
        });
        res.json({ queued: true, job: serializeBackgroundJob(queued.job), deduplicated: queued.deduplicated });
        return;
      }
      try {
        const result = await monitorCompanyCareerPage(company.id);
        writeAuditLog({
          actorUid: req.authUser!.uid,
          actorEmail: req.authUser!.email,
          actorRole: isAdminAuthUser(req.authUser) ? 'admin' : 'user',
          action: 'career_page_monitored',
          targetType: 'company',
          targetId: company.id,
          details: { fetchedCount: result.fetchedCount, addedCount: result.addedCount, removedCount: result.removedCount },
          ipAddress: extractClientIp(req),
        });
        res.json({ result });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Career page check failed.' });
      }
    }
  );

  router.post(
    '/intelligence/companies/:id/scan-signals',
    requireFirebaseAuth,
    scanLimiter,
    async (req: AuthedRequest, res) => {
      const company = getCompanyById(req.params.id);
      if (!company) {
        res.status(404).json({ error: 'Company not found.' });
        return;
      }
      if (req.body?.mode === 'queue') {
        const queued = enqueueBackgroundJob({
          jobType: 'scan_company_signals',
          dedupKey: `manual_signals_${company.id}`,
          payload: { companyId: company.id },
          createdBy: req.authUser!.uid,
        });
        res.json({ queued: true, job: serializeBackgroundJob(queued.job), deduplicated: queued.deduplicated });
        return;
      }
      try {
        const result = await scanCompanySignals(company.id, req.authUser!.uid);
        writeAuditLog({
          actorUid: req.authUser!.uid,
          actorEmail: req.authUser!.email,
          actorRole: isAdminAuthUser(req.authUser) ? 'admin' : 'user',
          action: 'signals_scanned',
          targetType: 'company',
          targetId: company.id,
          details: { insertedSignals: result.insertedSignals },
          ipAddress: extractClientIp(req),
        });
        res.json({ result });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Signal scan failed.' });
      }
    }
  );

  router.post(
    '/intelligence/companies/:id/discover-contacts',
    requireFirebaseAuth,
    scanLimiter,
    async (req: AuthedRequest, res) => {
      const company = getCompanyById(req.params.id);
      if (!company) {
        res.status(404).json({ error: 'Company not found.' });
        return;
      }
      const department = typeof req.body?.department === 'string' ? req.body.department.slice(0, 100) : '';
      if (req.body?.mode === 'queue') {
        const queued = enqueueBackgroundJob({
          jobType: 'discover_hr_contacts',
          dedupKey: `manual_contacts_${company.id}`,
          payload: { companyId: company.id, department },
          createdBy: req.authUser!.uid,
        });
        res.json({ queued: true, job: serializeBackgroundJob(queued.job), deduplicated: queued.deduplicated });
        return;
      }
      try {
        const result = await discoverVerifiedHrContacts(company.id, department, req.authUser!.uid);
        writeAuditLog({
          actorUid: req.authUser!.uid,
          actorEmail: req.authUser!.email,
          actorRole: isAdminAuthUser(req.authUser) ? 'admin' : 'user',
          action: 'hr_contacts_discovered',
          targetType: 'company',
          targetId: company.id,
          details: { mxVerified: result.mxVerified, insertedCount: result.insertedCount },
          ipAddress: extractClientIp(req),
        });
        res.json({ result });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Contact discovery failed.' });
      }
    }
  );

  router.get('/intelligence/signals', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const signals = listSignals({
      companyId: typeof req.query.companyId === 'string' ? req.query.companyId : undefined,
      includeRejected: isAdminAuthUser(req.authUser) && req.query.includeRejected === 'true',
      limit: Number(req.query.limit) || 80,
    }).map(serializeSignal);
    res.json({ signals });
  });

  router.get('/intelligence/contacts', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const contacts = listHrContacts({
      companyId: typeof req.query.companyId === 'string' ? req.query.companyId : undefined,
      includeRejected: isAdminAuthUser(req.authUser) && req.query.includeRejected === 'true',
      limit: Number(req.query.limit) || 80,
    }).map(serializeHrContact);
    res.json({ contacts });
  });

  router.get('/intelligence/career-jobs', requireFirebaseAuth, standardLimiter, (req, res) => {
    res.json({ jobs: listAllActiveCareerJobs(Number(req.query.limit) || 120).map(serializeCareerJob) });
  });

  // ---------------------------------------------------------------------------
  // 3. Central Explainable Matching (Published Jobs + Non-Published Needs)
  // ---------------------------------------------------------------------------
  router.post(
    '/intelligence/match',
    requireFirebaseAuth,
    requirePremiumPlan('matching avancé avec les offres d’emploi'),
    standardLimiter,
    (req: AuthedRequest, res) => {
    const parsed = MatchRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid profile matching payload.', details: parsed.error.flatten() });
      return;
    }
    const rawMatches = computeCandidateIntelligenceMatches(parsed.data.profile);
    const matches = rawMatches.map(serializeMatchItem);
    res.json({
      matches,
      counts: {
        total: matches.length,
        confirmedJobs: matches.filter((m) => m.classification === 'confirmed_job').length,
        confirmedNeeds: matches.filter((m) => m.classification === 'confirmed_hiring_need').length,
        probableSignals: matches.filter((m) => m.classification === 'probable_hiring_signal').length,
        potentialOpportunities: matches.filter((m) => m.classification === 'potential_opportunity').length,
      },
      evaluatedAt: new Date().toISOString(),
    });
  });

  // ---------------------------------------------------------------------------
  // 4. Candidate Notifications & Offline Alert Preferences
  // ---------------------------------------------------------------------------
  router.get('/notifications', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const uid = req.authUser!.uid;
    const notifications = listUserNotifications(uid, 60).map(serializeNotification);
    const subscription = getCandidateSubscription(uid);
    const emailConfig = getResendConfigStatus();
    res.json({
      notifications,
      unreadCount: notifications.filter((n) => !n.read).length,
      subscription: subscription ? { ...subscription, lastMatchedAt: subscription.updatedAt } : null,
      emailDeliveryAvailable: emailConfig.ready,
    });
  });

  router.put('/notifications/preferences', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const parsed = NotificationPrefsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid notification preferences.', details: parsed.error.flatten() });
      return;
    }
    const sub = upsertCandidateSubscription({
      uid: req.authUser!.uid,
      email: req.authUser!.email || '',
      profile: parsed.data.profile,
      preferredCountries: parsed.data.preferredCountries,
      preferredSectors: parsed.data.preferredSectors,
      frequency: parsed.data.frequency,
      channels: parsed.data.channels,
      enabled: parsed.data.enabled,
    });
    res.json({ subscription: { ...sub, lastMatchedAt: sub.updatedAt } });
  });

  router.post('/notifications/read', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const notifId = typeof req.body?.id === 'string' ? req.body.id : undefined;
    const updated = markNotificationRead(req.authUser!.uid, notifId);
    res.json({ updated });
  });

  router.post('/notifications/run-match', requireFirebaseAuth, scanLimiter, async (req: AuthedRequest, res) => {
    const uid = req.authUser!.uid;
    let sub = getCandidateSubscription(uid);
    if (!sub) {
      sub = upsertCandidateSubscription({
        uid,
        email: req.authUser!.email || '',
        profile: req.body?.profile || {},
        preferredCountries: Array.isArray(req.body?.preferredCountries) ? req.body.preferredCountries : [],
        preferredSectors: Array.isArray(req.body?.preferredSectors) ? req.body.preferredSectors : [],
        frequency: 'instant',
        channels: { inApp: true, email: false, push: false },
        enabled: true,
      });
    }
    const result = await dispatchNotificationsForCandidate(sub, 55);
    const notifs = listUserNotifications(uid, 60).map(serializeNotification);
    res.json({
      created: result.createdCount,
      createdCount: result.createdCount,
      emailSent: notifs.some((n) => n.channelEmailSent),
      notifications: notifs,
    });
  });

  // ---------------------------------------------------------------------------
  // 5. Admin Engine Control, Source Governance, Email Diagnostics & Audit Logs
  // ---------------------------------------------------------------------------
  router.get('/admin/overview', requireAdminAuth, standardLimiter, (_req, res) => {
    res.json({
      metrics: serializeAdminOverviewMetrics(),
      emailConfig: getResendConfigStatus(),
      companies: listCompanies({ limit: 100 }).map(serializeCompany),
      signals: listSignals({ includeRejected: true, limit: 80 }).map(serializeSignal),
      contacts: listHrContacts({ includeRejected: true, limit: 80 }).map(serializeHrContact),
      backgroundJobs: listBackgroundJobs(60).map(serializeBackgroundJob),
      auditLogs: listAuditLogs(50),
      runtimeErrors: listRuntimeErrors(50),
    });
  });

  router.post('/admin/email/test', requireAdminAuth, scanLimiter, async (req: AuthedRequest, res) => {
    const parsed = TestEmailSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid recipient email address.', details: parsed.error.flatten() });
      return;
    }
    const recipient = parsed.data.to || req.authUser?.email || '';
    if (!recipient) {
      res.status(400).json({ error: 'No recipient email available.' });
      return;
    }
    const result = await sendTestResendEmail(recipient);
    writeAuditLog({
      actorUid: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      actorRole: 'admin',
      action: result.emailSent ? 'admin_email_test_sent' : 'admin_email_test_failed',
      targetType: 'notification_email',
      targetId: recipient,
      details: { emailSent: result.emailSent, emailReason: result.emailReason, messageId: result.messageId || null },
      ipAddress: extractClientIp(req),
    });
    res.json({ recipient, ...result });
  });

  router.post('/admin/companies/scan-all-careers', requireAdminAuth, scanLimiter, async (req: AuthedRequest, res) => {
    const monitored = listCompanies({ monitoredOnly: true, limit: 20 });
    const results: Array<{
      companyId: string;
      companyName: string;
      atsProvider: string;
      activeCount: number;
      addedCount: number;
      removedCount: number;
      error?: string;
    }> = [];
    for (const c of monitored) {
      if (!c.careersUrl && c.atsProvider === 'none') continue;
      try {
        const r = await monitorCompanyCareerPage(c.id);
        results.push({
          companyId: c.id,
          companyName: c.officialName,
          atsProvider: r.atsProvider,
          activeCount: r.activeCount,
          addedCount: r.addedCount,
          removedCount: r.removedCount,
        });
      } catch (err) {
        results.push({
          companyId: c.id,
          companyName: c.officialName,
          atsProvider: c.atsProvider,
          activeCount: 0,
          addedCount: 0,
          removedCount: 0,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    writeAuditLog({
      actorUid: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      actorRole: 'admin',
      action: 'admin_batch_career_scan',
      targetType: 'company',
      targetId: 'all_monitored',
      details: { scannedCount: results.length, totalActive: results.reduce((s, r) => s + r.activeCount, 0) },
      ipAddress: extractClientIp(req),
    });
    res.json({ scannedCount: results.length, results });
  });

  router.post('/admin/sources/:sourceId/toggle', requireAdminAuth, standardLimiter, (req: AuthedRequest, res) => {
    const enabled = Boolean(req.body?.enabled);
    const updated = setSourceEnabled(req.params.sourceId, enabled);
    if (!updated) {
      res.status(404).json({ error: 'Source not found.' });
      return;
    }
    writeAuditLog({
      actorUid: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      actorRole: 'admin',
      action: enabled ? 'source_resumed' : 'source_paused',
      targetType: 'source',
      targetId: updated.id,
      details: { enabled },
      ipAddress: extractClientIp(req),
    });
    res.json({ source: serializeSourceConfig(updated) });
  });

  router.post('/admin/signals/:signalId/review', requireAdminAuth, standardLimiter, (req: AuthedRequest, res) => {
    const parsed = SignalReviewSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid review payload.', details: parsed.error.flatten() });
      return;
    }
    const updated = reviewSignalAdmin(
      req.params.signalId,
      parsed.data.adminStatus,
      parsed.data.adminNote,
      parsed.data.classification
    );
    if (!updated) {
      res.status(404).json({ error: 'Signal not found.' });
      return;
    }
    writeAuditLog({
      actorUid: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      actorRole: 'admin',
      action: `signal_reviewed:${parsed.data.adminStatus}`,
      targetType: 'company_signal',
      targetId: updated.id,
      details: parsed.data,
      ipAddress: extractClientIp(req),
    });
    res.json({ signal: serializeSignal(updated) });
  });

  router.post('/admin/contacts/:contactId/review', requireAdminAuth, standardLimiter, (req: AuthedRequest, res) => {
    const parsed = ContactReviewSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid contact review payload.', details: parsed.error.flatten() });
      return;
    }
    const updated = reviewHrContactAdmin(
      req.params.contactId,
      parsed.data.adminStatus,
      parsed.data.confidenceLevel
    );
    if (!updated) {
      res.status(404).json({ error: 'Contact not found.' });
      return;
    }
    writeAuditLog({
      actorUid: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      actorRole: 'admin',
      action: `contact_reviewed:${parsed.data.adminStatus}`,
      targetType: 'hr_contact',
      targetId: updated.id,
      details: parsed.data,
      ipAddress: extractClientIp(req),
    });
    res.json({ contact: serializeHrContact(updated) });
  });

  router.post('/admin/companies/merge', requireAdminAuth, standardLimiter, (req: AuthedRequest, res) => {
    const parsed = MergeCompaniesSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid merge payload.', details: parsed.error.flatten() });
      return;
    }
    try {
      const merged = mergeCompanies(parsed.data.sourceId, parsed.data.targetId);
      writeAuditLog({
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email,
        actorRole: 'admin',
        action: 'companies_merged',
        targetType: 'company',
        targetId: merged.id,
        details: parsed.data,
        ipAddress: extractClientIp(req),
      });
      res.json({ company: serializeCompany(merged) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Merge failed.' });
    }
  });

  router.post('/admin/jobs/enqueue', requireAdminAuth, standardLimiter, (req: AuthedRequest, res) => {
    const parsed = EnqueueJobSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid background job payload.', details: parsed.error.flatten() });
      return;
    }
    const { jobType, companyId, department } = parsed.data;
    const result = enqueueBackgroundJob({
      jobType,
      dedupKey: `admin_${jobType}_${companyId || 'all'}`,
      payload: { companyId: companyId || '', department: department || '' },
      createdBy: req.authUser!.uid,
    });
    writeAuditLog({
      actorUid: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      actorRole: 'admin',
      action: `admin_job_enqueued:${jobType}`,
      targetType: 'background_job',
      targetId: result.job.id,
      details: parsed.data,
      ipAddress: extractClientIp(req),
    });
    res.json({ job: serializeBackgroundJob(result.job), deduplicated: result.deduplicated });
  });

  router.post('/admin/jobs/:jobId/retry', requireAdminAuth, standardLimiter, (req: AuthedRequest, res) => {
    const retried = retryFailedJob(req.params.jobId);
    if (!retried) {
      res.status(404).json({ error: 'Job not found or not retryable.' });
      return;
    }
    writeAuditLog({
      actorUid: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      actorRole: 'admin',
      action: 'admin_job_retried',
      targetType: 'background_job',
      targetId: retried.id,
      details: { jobType: retried.jobType },
      ipAddress: extractClientIp(req),
    });
    res.json({ job: serializeBackgroundJob(retried) });
  });

  router.post('/admin/worker/tick', requireAdminAuth, standardLimiter, async (req: AuthedRequest, res) => {
    const summary = await runWorkerTick(5);
    writeAuditLog({
      actorUid: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      actorRole: 'admin',
      action: 'admin_worker_tick',
      targetType: 'worker',
      targetId: 'manual',
      details: summary,
      ipAddress: extractClientIp(req),
    });
    res.json({ summary });
  });

  router.get('/admin/audit-logs', requireAdminAuth, standardLimiter, (req, res) => {
    res.json({ auditLogs: listAuditLogs(Number(req.query.limit) || 100) });
  });

  // ===========================================================================
  // MODULE 1: Multi-Country Automated Company Discovery
  // ===========================================================================
  const discoverCompaniesSchema = z.object({
    countries: z.array(z.string().min(2).max(60)).min(1).max(8),
    sector: z.string().max(100).optional(),
    keywords: z.string().max(140).optional(),
    lang: z.string().max(10).optional(),
  });

  router.post(
    '/intelligence/discover-companies',
    requireFirebaseAuth,
    scanLimiter,
    async (req: AuthedRequest, res) => {
      const parsed = discoverCompaniesSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid multi-country discovery payload.' });
        return;
      }
      try {
        const result = await discoverCompaniesMultiCountry({
          countries: parsed.data.countries,
          sector: parsed.data.sector,
          keywords: parsed.data.keywords,
          lang: parsed.data.lang || 'en',
          actorUid: req.authUser!.uid,
        });
        writeAuditLog({
          actorUid: req.authUser!.uid,
          actorEmail: req.authUser!.email,
          actorRole: isAdminAuthUser(req.authUser) ? 'admin' : 'user',
          action: 'discover_companies_multi_country',
          targetType: 'company_discovery',
          targetId: parsed.data.countries.join(','),
          details: {
            countries: result.countries,
            companiesDiscovered: result.companiesDiscovered,
            companiesCreated: result.companiesCreated,
            signalsRecorded: result.signalsRecorded,
            backgroundJobsQueued: result.backgroundJobsQueued,
          },
          ipAddress: extractClientIp(req),
        });
        res.json({
          ...result,
          companies: result.companies.map((c) => ({
            ...c,
            company: serializeCompany(c.company),
          })),
        });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Multi-country company discovery failed.',
        });
      }
    }
  );

  // ===========================================================================
  // MODULE 7: Real Authorized Gmail Read-Only Recruiter Reply Sync
  // ===========================================================================
  const gmailSyncSchema = z.object({
    applications: z
      .array(
        z.object({
          id: z.string().min(1).max(128),
          company: z.string().min(1).max(160),
          role: z.string().max(160).optional().default(''),
          stage: z.string().max(60).optional(),
          contactName: z.string().max(140).optional(),
          contactChannel: z.string().max(200).optional(),
        })
      )
      .max(50),
  });

  router.post(
    '/crm/gmail-sync',
    requireFirebaseAuth,
    requirePremiumPlan('suivi avancé des candidatures et synchronisation des réponses recruteurs'),
    scanLimiter,
    async (req: AuthedRequest, res) => {
      const gmailToken = String(req.headers['x-gmail-access-token'] || '').trim();
      if (!gmailToken) {
        res.status(400).json({
          error: 'Gmail read-only authorization token is required in X-Gmail-Access-Token header.',
        });
        return;
      }
      const parsed = gmailSyncSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid applications list for Gmail sync.' });
        return;
      }
      try {
        const result = await syncGmailRecruiterReplies({
          uid: req.authUser!.uid,
          gmailAccessToken: gmailToken,
          applications: parsed.data.applications,
        });
        res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gmail synchronization failed.';
        const status = msg.includes('authorization expired') ? 401 : 502;
        res.status(status).json({ error: msg });
      }
    }
  );

  router.get('/crm/email-sync-history', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const events = listCrmEmailSyncEvents(req.authUser!.uid, Number(req.query.limit) || 40);
    const inboundEmailEnabled = (process.env.INBOUND_EMAIL_WEBHOOK_SECRET || '').trim().length >= 16;
    res.json({ events, inboundEmailEnabled });
  });

  // ===========================================================================
  // INBOUND RECRUITER REPLY WEBHOOK (Email Forwarding -> CRM, Zero Gmail OAuth Needed)
  // Compatible with Cloudflare Email Routing, Resend Inbound, Postmark, or custom webhook
  // ===========================================================================
  const inboundReplyLimiter = createRateLimiter({
    windowMs: 60_000,
    maxAuthenticated: 60,
    maxGuest: 60,
    bucketPrefix: 'crm_inbound',
  });

  const InboundReplySchema = z.object({
    from: z.string().trim().min(3).max(240),
    to: z.union([z.string().trim().min(3).max(240), z.array(z.string().trim().min(3).max(240)).min(1)]),
    subject: z.string().trim().max(300).optional().default(''),
    text: z.string().max(15_000).optional().default(''),
    html: z.string().max(25_000).optional().default(''),
    messageId: z.string().trim().max(180).optional(),
    candidateEmail: z.string().trim().max(200).optional(),
  });

  router.post('/crm/inbound-reply', inboundReplyLimiter, (req, res) => {
    const expectedSecret = (process.env.INBOUND_EMAIL_WEBHOOK_SECRET || '').trim();
    if (expectedSecret.length < 16) {
      res.status(503).json({
        error:
          'INBOUND_EMAIL_WEBHOOK_SECRET non configuré (minimum 16 caractères requis sur le serveur).',
      });
      return;
    }

    const authHeader = String(req.headers.authorization || '').trim();
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const customSecret = String(req.headers['x-webhook-secret'] || '').trim();
    const provided = customSecret || bearer;
    if (!provided) {
      res.status(401).json({ error: 'Jeton webhook manquant.' });
      return;
    }
    const expBuf = Buffer.from(expectedSecret, 'utf8');
    const provBuf = Buffer.from(provided, 'utf8');
    if (expBuf.length !== provBuf.length || !crypto.timingSafeEqual(expBuf, provBuf)) {
      res.status(403).json({ error: 'Signature webhook invalide.' });
      return;
    }

    const parsed = InboundReplySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Payload e-mail entrant invalide.', details: parsed.error.flatten() });
      return;
    }

    const toList = Array.isArray(parsed.data.to) ? parsed.data.to : [parsed.data.to];
    let targetUid = '';
    for (const addr of toList) {
      const m = addr.match(/suivi\+([a-zA-Z0-9_-]{4,128})@/i);
      if (m?.[1]) {
        targetUid = m[1];
        break;
      }
    }
    if (!targetUid && parsed.data.candidateEmail) {
      const found = getAuthUserByEmail(parsed.data.candidateEmail.toLowerCase());
      if (found) targetUid = found.uid;
    }
    if (!targetUid) {
      res.status(404).json({
        error: 'Destinataire candidat introuvable (utilisez suivi+<uid>@jobfounds.com ou candidateEmail).',
      });
      return;
    }

    const plainBody = (
      parsed.data.text ||
      parsed.data.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    ).trim();
    const snippet = plainBody.slice(0, 500);
    const classification = classifyRecruiterEmailReply({
      sender: parsed.data.from,
      subject: parsed.data.subject,
      snippet,
    });

    const stageForDb: 'Interview' | 'Offer' | 'Rejected' | 'Follow-up' =
      classification.detectedStage === 'Interview Scheduled'
        ? 'Interview'
        : classification.detectedStage === 'Offer Received'
          ? 'Offer'
          : classification.detectedStage === 'Rejected'
            ? 'Rejected'
            : 'Follow-up';

    const matchedSub = applyInboundRecruiterReplyToSubmission({
      uid: targetUid,
      sender: parsed.data.from,
      subject: parsed.data.subject,
      snippet,
      detectedStage: stageForDb,
    });

    const msgId =
      parsed.data.messageId ||
      `inbound_${crypto
        .createHash('sha256')
        .update(`${targetUid}|${parsed.data.from}|${parsed.data.subject}|${snippet.slice(0, 120)}`)
        .digest('hex')
        .slice(0, 24)}`;

    const persisted = recordCrmEmailSyncEvent({
      uid: targetUid,
      applicationId: matchedSub?.id || 'inbound_unmatched',
      company: matchedSub?.companyName || parsed.data.from,
      gmailMessageId: msgId,
      sender: parsed.data.from,
      subject: parsed.data.subject,
      snippet,
      detectedStage: classification.detectedStage,
      confidence: classification.confidence,
      reason: classification.reason,
      receivedAt: new Date().toISOString(),
    });

    if (persisted.created) {
      createNotification({
        uid: targetUid,
        type: 'application_update',
        title: `Réponse recruteur détectée · ${matchedSub?.companyName || parsed.data.from} (${classification.detectedStage})`,
        body: `${parsed.data.subject || parsed.data.from} : ${snippet}`.slice(0, 420),
        companyId: matchedSub?.companyId || '',
        companyName: matchedSub?.companyName || parsed.data.from,
        classification: 'confirmed_job',
        channelStatus: { inApp: true, emailSent: false, pushReady: true },
        dedupKey: `inbound_${msgId}`,
      });
    }

    res.json({
      ok: true,
      uid: targetUid,
      matchedSubmissionId: matchedSub?.id || null,
      matchedCompany: matchedSub?.companyName || null,
      detectedStage: classification.detectedStage,
      confidence: classification.confidence,
      isNew: persisted.created,
    });
  });

  // ===========================================================================
  // REAL LIVE JOB AVAILABILITY CHECK & APPLICATION SUBMISSION ENGINE
  // ===========================================================================
  const applicationSubmitLimiter = createRateLimiter({
    windowMs: 60 * 60_000,
    maxAuthenticated: 15,
    maxGuest: 0,
    bucketPrefix: 'app_submit',
  });

  const CheckAvailabilitySchema = z.object({
    url: z.string().trim().min(8).max(600),
  });

  const ApplicationAttachmentSchema = z.object({
    filename: z.string().trim().min(1).max(160),
    contentType: z.string().trim().min(3).max(120),
    base64Content: z.string().min(4).max(6_000_000),
  });

  const FormAnswerItemSchema = z.object({
    id: z.string().trim().min(1).max(120).optional(),
    questionId: z.string().trim().min(1).max(120).optional(),
    fieldName: z.string().trim().max(120).optional().default(''),
    label: z.string().trim().min(1).max(260),
    inputType: z
      .enum(['text', 'textarea', 'select', 'multi_select', 'boolean', 'number', 'url', 'file'])
      .optional()
      .default('text'),
    answer: z.string().trim().max(1600),
    selectedOptionValue: z.string().trim().max(260).optional(),
    required: z.boolean().optional().default(false),
    source: z
      .enum(['profile_cv', 'ai_grounded', 'user_edited', 'profile_match', 'fallback'])
      .optional()
      .default('user_edited'),
  });

  const InspectEmployerFormSchema = z.object({
    officialUrl: z.string().trim().min(8).max(800),
    roleTitle: z.string().trim().max(180).optional().default(''),
    companyName: z.string().trim().max(160).optional().default(''),
    jobDescription: z.string().trim().max(4000).optional().default(''),
    campaignId: z.string().trim().max(128).optional(),
    campaignOpportunityId: z.string().trim().max(128).optional(),
    coverLetter: z.string().trim().max(6000).optional().default(''),
  });

  const ApplicationSubmitSchema = z.object({
    applicationId: z.string().max(128).optional(),
    companyId: z.string().max(128).optional(),
    recruiterId: z.string().max(128).optional(),
    campaignId: z.string().max(128).optional(),
    campaignOpportunityId: z.string().max(128).optional(),
    companyName: z.string().trim().min(1).max(160),
    roleTitle: z.string().trim().min(1).max(180),
    opportunityType: z.enum(['published_job', 'hidden_opportunity']).default('published_job'),
    classification: z
      .enum(['confirmed_job', 'confirmed_hiring_need', 'probable_hiring_signal', 'potential_opportunity', ''])
      .optional()
      .default(''),
    channel: z.enum(['resend_email', 'official_portal', 'jobfounds_direct', 'ats_form']),
    recipientEmail: z.string().trim().max(200).optional(),
    recipientName: z.string().trim().max(140).optional(),
    officialUrl: z.string().trim().max(600).optional(),
    subject: z.string().trim().min(2).max(240),
    coverLetter: z.string().trim().min(20).max(10_000),
    cvVersionName: z.string().trim().max(160).optional(),
    candidateName: z.string().trim().min(1).max(140).optional(),
    candidatePhone: z.string().trim().max(60).optional(),
    candidateLinkedin: z.string().trim().max(200).optional(),
    attachments: z.array(ApplicationAttachmentSchema).max(3).optional(),
    formAnswers: z.array(FormAnswerItemSchema).max(30).optional(),
    explicitAuthorization: z.literal(true),
  });

  const ConfirmPortalSchema = z.object({
    portalReference: z.string().trim().max(140).optional().default(''),
  });

  const EmployerRespondSchema = z.object({
    status: z.enum([
      'received',
      'under_review',
      'interview_scheduled',
      'offer_received',
      'rejected',
      'message_received',
    ]),
    replyMessage: z.string().trim().min(2).max(4000),
  });

  router.post(
    '/jobs/check-availability',
    requireFirebaseAuth,
    scanLimiter,
    async (req: AuthedRequest, res) => {
      const parsed = CheckAvailabilitySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'URL d’offre invalide.' });
        return;
      }
      const result = await checkLiveJobAvailability(parsed.data.url);
      res.json({ result });
    }
  );

  router.post(
    '/applications/inspect-form',
    requireFirebaseAuth,
    scanLimiter,
    async (req: AuthedRequest, res) => {
      const parsed = InspectEmployerFormSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Lien de formulaire employeur invalide.' });
        return;
      }

      try {
        const uid = req.authUser!.uid;
        const inspected = await inspectEmployerApplicationForm(parsed.data.officialUrl);
        const workspace = getUserWorkspaceData(uid);
        const profile = workspace?.profile || {};
        const cvs = Array.isArray(workspace?.cvs) ? workspace.cvs : [];
        const selectedCv =
          cvs.find((c: any) => hasSubstantiveServerCv(c)) || cvs[0] || null;

        const linkedCampaign = parsed.data.campaignId ? getCampaignById(parsed.data.campaignId) : null;
        const safeCampaign = linkedCampaign && linkedCampaign.userId === uid ? linkedCampaign : null;

        const candidateCtx: CandidateFormContext = {
          userId: uid,
          candidateName: String(selectedCv?.fullName || profile?.fullName || req.authUser!.email || '').trim(),
          candidateEmail: String(selectedCv?.email || profile?.email || req.authUser!.email || '').trim(),
          candidatePhone: String(selectedCv?.phone || profile?.phone || '').trim(),
          candidateLocation: String(selectedCv?.location || profile?.location || '').trim(),
          linkedinUrl: String(selectedCv?.linkedin || profile?.linkedinUrl || '').trim(),
          portfolioUrl: String(selectedCv?.portfolio || profile?.portfolioUrl || '').trim(),
          profile,
          cv: selectedCv,
          campaign: safeCampaign
            ? {
                workAuthorization: safeCampaign.workAuthorization,
                visaSponsorshipRequired: safeCampaign.visaSponsorshipRequired,
                availability: safeCampaign.availability,
                salaryMin: safeCampaign.salaryMin,
                salaryMax: safeCampaign.salaryMax,
                salaryCurrency: safeCampaign.salaryCurrency,
                languages: safeCampaign.languages,
                experienceLevel: safeCampaign.experienceLevel,
                educationLevel: safeCampaign.educationLevel,
                certifications: safeCampaign.certifications,
              }
            : null,
        };

        const answers: AnsweredFormQuestion[] =
          inspected.questions.length > 0
            ? await generateScreeningQuestionAnswers({
                questions: inspected.questions,
                ctx: candidateCtx,
                target: {
                  companyName: parsed.data.companyName || inspected.boardToken || 'Employeur',
                  roleTitle: parsed.data.roleTitle || 'Poste ciblé',
                  description: parsed.data.jobDescription,
                },
              })
            : [];

        if (safeCampaign && parsed.data.campaignOpportunityId && answers.length > 0) {
          updateCampaignOpportunityStatus({
            campaignId: safeCampaign.id,
            opportunityId: parsed.data.campaignOpportunityId,
            userId: uid,
            status: 'action_required',
            formAnswers: answers.map((a) => ({
              questionId: a.id,
              label: a.label,
              answer: a.answer,
              required: a.required,
              source: a.source,
            })),
            note: `Formulaire ${inspected.providerLabel} analysé (${answers.length} question(s) pré-remplie(s)).`,
          });
        }

        res.json({ form: inspected, answers });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Impossible d’analyser le formulaire de cette offre.',
        });
      }
    }
  );

  router.post(
    '/applications/submit',
    requireFirebaseAuth,
    applicationSubmitLimiter,
    async (req: AuthedRequest, res) => {
      const entitlements = getUserEntitlements(req.authUser);
      const q = entitlements.quotas;
      if (!entitlements.canSearchAndApply) {
        res.status(403).json({
          error:
            'Abonnement Professionnel (15,00 $ / mois) ou Premium (29,99 $ / mois) requis pour envoyer des candidatures.',
          code: 'STARTER_REQUIRED',
          requiredPlan: 'candidate_starter',
          currentPlan: entitlements.effectivePlanId,
          subscriptionStatus: entitlements.subscriptionStatus,
          feature: 'envoi de candidatures',
        });
        return;
      }
      if (
        !entitlements.isAdmin &&
        q &&
        q.monthlyManualLimit >= 0 &&
        q.usedManualThisMonth >= q.monthlyManualLimit
      ) {
        res.status(403).json({
          error: `Monthly application quota reached (${q.usedManualThisMonth}/${q.monthlyManualLimit}). Upgrade your plan to continue applying.`,
          code: 'QUOTA_EXCEEDED',
          used: q.usedManualThisMonth,
          limit: q.monthlyManualLimit,
          remaining: 0,
          planId: entitlements.effectivePlanId,
        });
        return;
      }

      const parsed = ApplicationSubmitSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error:
            'Données de candidature incomplètes ou autorisation explicite manquante.',
          details: parsed.error.flatten(),
        });
        return;
      }

      try {
        const normalizedFormAnswers: AnsweredFormQuestion[] | undefined = Array.isArray(
          parsed.data.formAnswers
        )
          ? parsed.data.formAnswers.map((a, idx) => ({
              id: a.id || a.questionId || `q_${idx}`,
              fieldName: a.fieldName || a.id || a.questionId || `q_${idx}`,
              label: a.label,
              inputType: a.inputType || 'text',
              required: Boolean(a.required),
              answer: a.answer,
              selectedOptionValue: a.selectedOptionValue,
              source:
                a.source === 'profile_cv' || a.source === 'ai_grounded' || a.source === 'user_edited'
                  ? a.source
                  : 'user_edited',
            }))
          : undefined;

        const result = await submitRealApplication({
          userId: req.authUser!.uid,
          recruiterId: parsed.data.recruiterId,
          candidateName:
            parsed.data.candidateName ||
            req.authUser!.email ||
            'Candidat',
          candidateEmail: req.authUser!.email || '',
          candidatePhone: parsed.data.candidatePhone,
          candidateLinkedin: parsed.data.candidateLinkedin,
          applicationId: parsed.data.applicationId,
          companyId: parsed.data.companyId,
          companyName: parsed.data.companyName,
          roleTitle: parsed.data.roleTitle,
          opportunityType: parsed.data.opportunityType,
          classification: parsed.data.classification,
          channel: parsed.data.channel,
          recipientEmail: parsed.data.recipientEmail,
          recipientName: parsed.data.recipientName,
          officialUrl: parsed.data.officialUrl,
          subject: parsed.data.subject,
          coverLetter: parsed.data.coverLetter,
          cvVersionName: parsed.data.cvVersionName,
          attachments: parsed.data.attachments,
          formAnswers: normalizedFormAnswers,
          explicitAuthorization: parsed.data.explicitAuthorization,
          submissionSource: 'manual',
        });

        // Link manual submission back to its campaign opportunity card (if any) so card status & open tracking stay synced
        linkSubmissionToCampaignOpportunity({
          userId: req.authUser!.uid,
          submissionId: result.submission.id,
          campaignId: parsed.data.campaignId,
          campaignOpportunityId: parsed.data.campaignOpportunityId,
          companyName: parsed.data.companyName,
          roleTitle: parsed.data.roleTitle,
          officialUrl: parsed.data.officialUrl,
          transmitted: result.transmitted,
          channel: parsed.data.channel,
        });

        if (
          parsed.data.campaignId &&
          parsed.data.campaignOpportunityId &&
          normalizedFormAnswers &&
          normalizedFormAnswers.length > 0
        ) {
          updateCampaignOpportunityStatus({
            campaignId: parsed.data.campaignId,
            opportunityId: parsed.data.campaignOpportunityId,
            userId: req.authUser!.uid,
            status: result.transmitted ? 'sent' : 'action_required',
            submissionId: result.submission.id,
            deliveryMethod: parsed.data.channel,
            formAnswers: normalizedFormAnswers.map((a) => ({
              questionId: a.id,
              label: a.label,
              answer: a.answer,
              required: a.required,
              source: a.source,
            })),
            note: result.message,
          });
        }

        writeAuditLog({
          actorUid: req.authUser!.uid,
          actorEmail: req.authUser!.email,
          actorRole: isAdminAuthUser(req.authUser) ? 'admin' : 'user',
          action: result.transmitted
            ? `application_transmitted:${parsed.data.channel}`
            : `application_prepared:${parsed.data.channel}`,
          targetType: 'application_submission',
          targetId: result.submission.id,
          details: {
            companyName: parsed.data.companyName,
            roleTitle: parsed.data.roleTitle,
            channel: parsed.data.channel,
            deliveryStatus: result.deliveryStatus,
            transmitted: result.transmitted,
            attachmentsCount: result.submission.attachments.length,
          },
          ipAddress: extractClientIp(req),
        });

        const updatedEntitlements = getUserEntitlements(req.authUser);
        res.json({
          ...result,
          quotas: updatedEntitlements.quotas,
        });
      } catch (err) {
        if (err instanceof DuplicateApplicationError) {
          res.status(409).json({
            error: err.message,
            code: err.code,
            existingId: err.existingId,
            existingStatus: err.existingStatus,
          });
          return;
        }
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Impossible de traiter cette candidature.',
        });
      }
    }
  );

  router.get(
    '/applications/submissions',
    requireFirebaseAuth,
    standardLimiter,
    (req: AuthedRequest, res) => {
      const submissions = listUserApplicationSubmissions(
        req.authUser!.uid,
        Number(req.query.limit) || 60
      );
      const emailConfig = getResendConfigStatus();
      res.json({
        submissions,
        emailRelayReady: emailConfig.ready,
      });
    }
  );

  router.post(
    '/applications/submissions/:id/confirm-portal',
    requireFirebaseAuth,
    standardLimiter,
    (req: AuthedRequest, res) => {
      const parsed = ConfirmPortalSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Référence portail invalide.' });
        return;
      }
      const updated = confirmPortalSubmission({
        submissionId: String(req.params.id || ''),
        userId: req.authUser!.uid,
        portalReference: parsed.data.portalReference,
      });
      if (!updated) {
        res.status(404).json({ error: 'Dossier de candidature introuvable.' });
        return;
      }
      writeAuditLog({
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email,
        actorRole: isAdminAuthUser(req.authUser) ? 'admin' : 'user',
        action: 'application_portal_confirmed',
        targetType: 'application_submission',
        targetId: updated.id,
        details: {
          companyName: updated.companyName,
          roleTitle: updated.roleTitle,
          portalReference: updated.portalReference,
        },
        ipAddress: extractClientIp(req),
      });
      res.json({ submission: updated });
    }
  );

  // ===========================================================================
  // EMPLOYER DIRECT JOB POSTINGS (UNIVERSAL: EMAIL/PASSWORD + GOOGLE ACCOUNTS)
  // ===========================================================================
  const CreateEmployerJobSchema = z.object({
    companyName: z.string().trim().min(2).max(140),
    companyWebsite: z.string().trim().max(260).optional().default(''),
    title: z.string().trim().min(2).max(180),
    country: z.string().trim().max(100).optional().default('International'),
    city: z.string().trim().max(100).optional().default('Remote'),
    workMode: z.enum(['Remote', 'Hybrid', 'On-site']).optional().default('Hybrid'),
    contractType: z
      .enum(['Full-time', 'Part-time', 'Contract', 'Internship', 'Freelance'])
      .optional()
      .default('Full-time'),
    experienceLevel: z.string().trim().max(60).optional().default('Mid-Senior'),
    degreeRequired: z.string().trim().max(80).optional().default('Non spécifié'),
    salaryRange: z.string().trim().max(100).optional().default('Non communiqué'),
    skills: z.array(z.string().trim().max(60)).max(20).optional().default([]),
    languages: z.array(z.string().trim().max(40)).max(10).optional().default(['Français', 'Anglais']),
    description: z.string().trim().min(10).max(4000),
    visaSponsorship: z.string().trim().max(80).optional().default('Case-by-case'),
  });

  router.get('/employer/jobs', standardLimiter, (req, res) => {
    const jobs = listOpenEmployerJobs(Number(req.query.limit) || 100);
    res.json({ jobs });
  });

  router.post(
    '/employer/jobs',
    requireFirebaseAuth,
    standardLimiter,
    (req: AuthedRequest, res) => {
      const parsed = CreateEmployerJobSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: 'Veuillez renseigner l’entreprise, le titre et une description complète (min. 10 caractères).',
          details: parsed.error.flatten(),
        });
        return;
      }
      const job = createEmployerJob({
        recruiterId: req.authUser!.uid,
        ...parsed.data,
      });
      writeAuditLog({
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email,
        actorRole: isAdminAuthUser(req.authUser) ? 'admin' : 'user',
        action: 'employer_job_published',
        targetType: 'employer_job',
        targetId: job.id,
        details: { companyName: job.companyName, title: job.title, country: job.country },
        ipAddress: extractClientIp(req),
      });
      res.status(201).json({ job });
    }
  );

  router.post(
    '/employer/jobs/:id/close',
    requireFirebaseAuth,
    standardLimiter,
    (req: AuthedRequest, res) => {
      const jobId = String(req.params.id || '').trim();
      const closed = closeEmployerJobByOwner({
        jobId,
        actorUid: req.authUser!.uid,
        isAdmin: isAdminAuthUser(req.authUser),
      });
      if (!closed) {
        res.status(404).json({ error: 'Offre introuvable ou autorisation refusée.' });
        return;
      }
      writeAuditLog({
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email,
        actorRole: isAdminAuthUser(req.authUser) ? 'admin' : 'user',
        action: 'employer_job_closed',
        targetType: 'employer_job',
        targetId: jobId,
        details: {},
        ipAddress: extractClientIp(req),
      });
      res.json({ ok: true, id: jobId });
    }
  );

  // ===========================================================================
  // EMPLOYER DIRECT APPLICATION INBOX, ATTACHMENTS & REPLIES (STRICT OWNERSHIP)
  // ===========================================================================
  router.get(
    '/employer/applications',
    requireFirebaseAuth,
    standardLimiter,
    (req: AuthedRequest, res) => {
      const applications = listEmployerReceivedApplications(
        req.authUser!.uid,
        Number(req.query.limit) || 60
      );
      res.json({ applications });
    }
  );

  router.get(
    '/employer/applications/:id/attachments/:index',
    requireFirebaseAuth,
    standardLimiter,
    (req: AuthedRequest, res) => {
      const idx = Number(req.params.index);
      if (!Number.isInteger(idx) || idx < 0 || idx > 5) {
        res.status(400).json({ error: 'Index de pièce jointe invalide.' });
        return;
      }
      const att = getSubmissionAttachmentForActor({
        submissionId: String(req.params.id || ''),
        actorUid: req.authUser!.uid,
        attachmentIndex: idx,
      });
      if (!att) {
        res.status(404).json({ error: 'Pièce jointe introuvable ou accès non autorisé.' });
        return;
      }
      res.setHeader('Content-Type', att.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${att.filename}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(att.buffer);
    }
  );

  router.post(
    '/employer/applications/:id/respond',
    requireFirebaseAuth,
    standardLimiter,
    (req: AuthedRequest, res) => {
      const parsed = EmployerRespondSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: 'Réponse employeur ou statut invalide.',
          details: parsed.error.flatten(),
        });
        return;
      }
      const updated = respondToEmployerApplication({
        submissionId: String(req.params.id || ''),
        recruiterId: req.authUser!.uid,
        status: parsed.data.status,
        replyMessage: parsed.data.replyMessage,
      });
      if (!updated) {
        res.status(404).json({ error: 'Candidature directe introuvable ou non autorisée.' });
        return;
      }
      createNotification({
        uid: updated.userId,
        type: 'application_update',
        title: `Réponse employeur · ${updated.companyName} (${updated.roleTitle})`,
        body: parsed.data.replyMessage.slice(0, 600),
        companyId: updated.companyId,
        companyName: updated.companyName,
        classification: 'confirmed_job',
        channelStatus: { inApp: true, emailSent: false, pushReady: false },
        dedupKey: `emp_reply_${updated.id}_${Date.now()}`,
      });
      writeAuditLog({
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email,
        actorRole: isAdminAuthUser(req.authUser) ? 'admin' : 'recruiter',
        action: `employer_replied:${parsed.data.status}`,
        targetType: 'application_submission',
        targetId: updated.id,
        details: {
          companyName: updated.companyName,
          roleTitle: updated.roleTitle,
          status: parsed.data.status,
        },
        ipAddress: extractClientIp(req),
      });
      res.json({ submission: updated });
    }
  );

  // ===========================================================================
  // RESEND EMAIL DOMAIN DIAGNOSTICS & ADMIN SQLITE BACKUPS
  // ===========================================================================
  router.get(
    '/email/status',
    requireFirebaseAuth,
    standardLimiter,
    async (_req: AuthedRequest, res) => {
      const diagnostics = await verifyResendDomainStatus();
      res.json({ diagnostics });
    }
  );

  router.post(
    '/email/test-delivery',
    requireAdminAuth,
    scanLimiter,
    async (req: AuthedRequest, res) => {
      const recipient =
        typeof req.body?.to === 'string' && req.body.to.includes('@')
          ? req.body.to.trim()
          : req.authUser?.email || '';
      if (!recipient) {
        res.status(400).json({ error: 'Adresse destinataire requise pour le test e-mail.' });
        return;
      }
      const testCv = Buffer.from(
        `CV TEST JOBFOUNDS\nCandidat : ${req.authUser?.email || 'Admin'}\nDate UTC : ${new Date().toISOString()}`,
        'utf8'
      ).toString('base64');
      const result = await submitRealApplication({
        userId: req.authUser!.uid,
        candidateName: 'Test Livraison JOBFOUNDS',
        candidateEmail: req.authUser!.email || recipient,
        companyName: 'JOBFOUNDS Verification',
        roleTitle: 'Test livraison candidature avec pièce jointe',
        opportunityType: 'published_job',
        channel: 'resend_email',
        recipientEmail: recipient,
        recipientName: 'Destinataire Test',
        subject: '[JOBFOUNDS] Test réel d’envoi de candidature + CV joint',
        coverLetter:
          'Ceci est un test réel de transmission de candidature via Resend avec CV en pièce jointe afin de vérifier la remise effective et la conservation de la preuve fournisseur.',
        cvVersionName: 'CV-Test-Verification.txt',
        attachments: [
          {
            filename: 'CV-Test-JOBFOUNDS.txt',
            contentType: 'text/plain',
            base64Content: testCv,
          },
        ],
        explicitAuthorization: true,
      });
      res.json(result);
    }
  );

  router.get('/admin/backups', requireAdminAuth, standardLimiter, (_req, res) => {
    res.json({ backups: listEngineDbBackups() });
  });

  router.post('/admin/backups/create', requireAdminAuth, scanLimiter, (req: AuthedRequest, res) => {
    const backup = createEngineDbBackup('manual');
    writeAuditLog({
      actorUid: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      actorRole: 'admin',
      action: 'sqlite_backup_created',
      targetType: 'database',
      targetId: backup.filename,
      details: backup,
      ipAddress: extractClientIp(req),
    });
    res.json({ backup, backups: listEngineDbBackups() });
  });

  router.get(
    '/admin/backups/:filename/download',
    requireAdminAuth,
    standardLimiter,
    (req: AuthedRequest, res) => {
      const rawFilename = String(req.params.filename || '').trim();
      if (!/^[a-zA-Z0-9._-]+\.sqlite$/.test(rawFilename) || rawFilename.includes('..')) {
        res.status(400).json({ error: 'Nom de fichier de sauvegarde invalide.' });
        return;
      }
      const filePath = resolveEngineBackupFilePath(rawFilename);
      if (!filePath) {
        res.status(404).json({ error: 'Sauvegarde SQLite introuvable.' });
        return;
      }
      writeAuditLog({
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email,
        actorRole: 'admin',
        action: 'sqlite_backup_downloaded',
        targetType: 'database',
        targetId: rawFilename,
        details: { filename: rawFilename },
        ipAddress: extractClientIp(req),
      });
      res.setHeader('Content-Type', 'application/x-sqlite3');
      res.setHeader('Content-Disposition', `attachment; filename="${rawFilename}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      fs.createReadStream(filePath).pipe(res);
    }
  );

  // ===========================================================================
  // ADMIN ONLY: HOSTINGER PRODUCTION DEPLOYMENT CENTER
  // ===========================================================================
  const deployLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    maxAuthenticated: 40,
    maxGuest: 0,
    bucketPrefix: 'admin_deploy',
  });

  const DeployConfigSchema = z.object({
    protocol: z.enum(['ssh', 'ftps']),
    host: z.string().trim().max(253),
    port: z.number().int().min(1).max(65535),
    username: z.string().trim().max(80),
    remotePath: z.string().trim().min(2).max(220),
    domain: z.string().trim().min(3).max(160),
    environment: z.enum(['production', 'staging']),
    nodeVersion: z.string().trim().min(1).max(24),
    authMethod: z.enum(['ssh_key', 'password']),
    sshPrivateKey: z.string().max(16_000).optional(),
    sshPassphrase: z.string().max(500).optional(),
    clearSshKey: z.boolean().optional(),
  });

  const DeployEnvUpdateSchema = z.object({
    entries: z
      .array(
        z.object({
          key: z.string().trim().min(2).max(80),
          value: z.string().max(16_000).optional(),
          clear: z.boolean().optional(),
        })
      )
      .min(1)
      .max(30),
  });

  const DeployTransientAuthSchema = z.object({
    oneTimePassword: z.string().max(500).optional(),
  });

  const DomainCheckSchema = z.object({
    domain: z.string().trim().min(3).max(160).optional(),
  });

  router.get('/admin/deploy/state', requireAdminAuth, standardLimiter, (_req: AuthedRequest, res) => {
    try {
      res.json(getDeployDashboardState());
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to load deployment state.',
      });
    }
  });

  router.put('/admin/deploy/config', requireAdminAuth, deployLimiter, (req: AuthedRequest, res) => {
    const parsed = DeployConfigSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'Configuration Hostinger invalide.',
        details: parsed.error.flatten(),
      });
      return;
    }
    try {
      const config = saveHostingerConfig(parsed.data);
      writeAuditLog({
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email,
        actorRole: 'admin',
        action: 'hostinger_config_updated',
        targetType: 'deployment',
        targetId: config.domain,
        details: {
          protocol: config.protocol,
          host: config.host,
          port: config.port,
          remotePath: config.remotePath,
          domain: config.domain,
          environment: config.environment,
          authMethod: config.authMethod,
          hasSshKey: config.hasSshKey,
        },
        ipAddress: extractClientIp(req),
      });
      res.json({ config, state: getDeployDashboardState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Impossible d’enregistrer la configuration Hostinger.',
      });
    }
  });

  router.put('/admin/deploy/env', requireAdminAuth, deployLimiter, (req: AuthedRequest, res) => {
    const parsed = DeployEnvUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Format de variables d’environnement invalide.' });
      return;
    }
    try {
      const envVars = saveDeployEnvVars(parsed.data.entries);
      writeAuditLog({
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email,
        actorRole: 'admin',
        action: 'hostinger_env_updated',
        targetType: 'deployment',
        targetId: 'env_vault',
        details: {
          updatedKeys: parsed.data.entries.map((e) => e.key),
        },
        ipAddress: extractClientIp(req),
      });
      res.json({ envVars, state: getDeployDashboardState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Impossible d’enregistrer les variables d’environnement.',
      });
    }
  });

  router.post('/admin/deploy/test-connection', requireAdminAuth, deployLimiter, async (req: AuthedRequest, res) => {
    const parsed = DeployTransientAuthSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Paramètres de test de connexion invalides.' });
      return;
    }
    try {
      const result = await testHostingerConnection(parsed.data.oneTimePassword);
      writeAuditLog({
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email,
        actorRole: 'admin',
        action: 'hostinger_connection_tested',
        targetType: 'deployment',
        targetId: result.host || 'unconfigured',
        details: {
          protocol: result.protocol,
          connected: result.connected,
          remoteNodeVersion: result.remoteNodeVersion,
          remotePathAccessible: result.remotePathAccessible,
        },
        ipAddress: extractClientIp(req),
      });
      res.json({ result, state: getDeployDashboardState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Échec du test de connexion Hostinger.',
      });
    }
  });

  router.post('/admin/deploy/check-domain', requireAdminAuth, deployLimiter, async (req: AuthedRequest, res) => {
    const parsed = DomainCheckSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Nom de domaine invalide.' });
      return;
    }
    try {
      const result = await checkLiveDomainHealth(parsed.data.domain);
      res.json({ result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Vérification du domaine impossible.',
      });
    }
  });

  router.post('/admin/deploy/run', requireAdminAuth, deployLimiter, (req: AuthedRequest, res) => {
    const parsed = DeployTransientAuthSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Paramètres de déploiement invalides.' });
      return;
    }
    try {
      const run = startHostingerDeployment({
        triggeredBy: req.authUser!.email || req.authUser!.uid,
        oneTimePassword: parsed.data.oneTimePassword,
      });
      writeAuditLog({
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email,
        actorRole: 'admin',
        action: 'hostinger_deploy_started',
        targetType: 'deployment',
        targetId: run.id,
        details: {
          domain: run.domain,
          protocol: run.protocol,
        },
        ipAddress: extractClientIp(req),
      });
      res.status(202).json({ run });
    } catch (err) {
      res.status(409).json({
        error: err instanceof Error ? err.message : 'Impossible de lancer le déploiement.',
      });
    }
  });

  router.get('/admin/deploy/runs/:runId', requireAdminAuth, standardLimiter, (req: AuthedRequest, res) => {
    const runId = String(req.params.runId || '');
    if (!/^deploy_[0-9]+_[a-f0-9]+$/.test(runId)) {
      res.status(400).json({ error: 'Identifiant de déploiement invalide.' });
      return;
    }
    const run = getDeployRunById(runId);
    if (!run) {
      res.status(404).json({ error: 'Déploiement introuvable.' });
      return;
    }
    res.json({ run });
  });

  router.get('/admin/deploy/package', requireAdminAuth, deployLimiter, (_req: AuthedRequest, res) => {
    const bundlePath = getLatestBundlePath();
    if (!bundlePath || !fs.existsSync(bundlePath)) {
      res.status(404).json({
        error: 'Aucune archive de production disponible. Lancez un déploiement pour générer le bundle.',
      });
      return;
    }
    const filename = path.basename(bundlePath);
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(bundlePath).pipe(res);
  });

  // ===========================================================================
  // HOSTINGER UNLIMITED CRON JOB ENDPOINT (Secured by CRON_SECRET header)
  // ===========================================================================
  const cronLimiter = createRateLimiter({
    windowMs: 60_000,
    maxAuthenticated: 10,
    maxGuest: 10,
    bucketPrefix: 'hostinger_cron',
  });

  function isValidCronSecret(req: express.Request): { ok: boolean; misconfigured?: boolean } {
    const expected = (process.env.CRON_SECRET || '').trim();
    if (expected.length < 16) {
      return { ok: false, misconfigured: true };
    }
    const authHeader = String(req.headers.authorization || '').trim();
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const customHeader = String(req.headers['x-cron-secret'] || '').trim();
    const candidate = customHeader || bearerToken;
    if (!candidate) return { ok: false };

    const expectedBuf = Buffer.from(expected, 'utf8');
    const candidateBuf = Buffer.from(candidate, 'utf8');
    if (expectedBuf.length !== candidateBuf.length) return { ok: false };
    return { ok: crypto.timingSafeEqual(expectedBuf, candidateBuf) };
  }

  const handleCronTick = async (req: express.Request, res: express.Response) => {
    const check = isValidCronSecret(req);
    if (check.misconfigured) {
      res.status(503).json({
        error: 'CRON_SECRET non configuré (minimum 16 caractères requis dans les variables Hostinger).',
      });
      return;
    }
    if (!check.ok) {
      res.status(401).json({ error: 'Jeton CRON_SECRET invalide ou manquant.' });
      return;
    }
    try {
      // HTTP requests stay well under Hostinger proxy timeout (25s), resuming remaining queue on next Cron tick
      const summary = await runCronBatch({
        maxJobs: 5,
        maxDurationMs: 25_000,
        maxMemoryMb: 1800,
        trigger: 'hostinger_http_cron',
      });
      res.json({ ok: true, summary });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erreur lors de l’exécution du cycle Cron.',
      });
    }
  };

  router.post('/cron/tick', cronLimiter, handleCronTick);
  router.get('/cron/tick', cronLimiter, handleCronTick);

  // ===========================================================================
  // PUBLIC NEWSLETTER SUBSCRIPTION (SQLite-persisted, rate-limited & validated)
  // ===========================================================================
  const newsletterLimiter = createRateLimiter({
    windowMs: 60 * 60_000,
    maxAuthenticated: 10,
    maxGuest: 6,
    bucketPrefix: 'newsletter_sub',
  });

  const NewsletterSchema = z.object({
    email: z.string().trim().email().max(200),
    lang: z.string().trim().max(8).optional().default('fr'),
    source: z.string().trim().max(40).optional().default('homepage'),
    websiteHp: z.string().max(120).optional().default(''),
    elapsedMs: z.number().finite().min(0).max(86_400_000).optional(),
  });

  const DISPOSABLE_EMAIL_DOMAINS = new Set([
    'mailinator.com',
    'guerrillamail.com',
    '10minutemail.com',
    'temp-mail.org',
    'yopmail.com',
    'trashmail.com',
    'throwawaymail.com',
  ]);

  const VisitTelemetrySchema = z.object({
    visitorId: z.string().trim().min(6).max(80),
    path: z.string().trim().min(1).max(200).optional().default('/'),
    referrer: z.string().trim().max(200).optional().default(''),
    lang: z.string().trim().max(8).optional().default('fr'),
  });

  // Public site-visit beacon (tracks anonymous visitors AND signed-in sessions with server-side geo + device)
  router.post('/telemetry/visit', standardLimiter, async (req: AuthedRequest, res) => {
    const parsed = VisitTelemetrySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false });
      return;
    }
    try {
      const device = parseDeviceInfoFromRequest(req);
      const geo = await resolveIpGeoForRequest(req);
      recordSiteVisit({
        visitorId: parsed.data.visitorId,
        isAuthenticated: Boolean(req.authUser?.uid),
        uid: req.authUser?.uid || '',
        email: req.authUser?.email || '',
        path: parsed.data.path,
        referrer: parsed.data.referrer,
        lang: parsed.data.lang,
        country: geo.country,
        countryCode: geo.countryCode,
        region: geo.region,
        city: geo.city,
        timezone: geo.timezone,
        geoSource: geo.source,
        deviceType: device.deviceType,
        deviceLabel: device.deviceLabel,
        osName: device.osName,
        browserName: device.browserName,
        ipAddress: geo.ip,
      });
      res.json({ ok: true });
    } catch {
      res.json({ ok: false });
    }
  });

  router.post('/newsletter/subscribe', newsletterLimiter, async (req, res) => {
    const parsed = NewsletterSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Adresse e-mail invalide.' });
      return;
    }
    // Anti-spam: reject invisible honeypot fills and instantaneous bot submissions (< 700ms)
    if (parsed.data.websiteHp.trim().length > 0) {
      res.status(400).json({ error: 'Soumission rejetée par le filtre anti-spam.' });
      return;
    }
    if (typeof parsed.data.elapsedMs === 'number' && parsed.data.elapsedMs < 700) {
      res.status(400).json({ error: 'Veuillez patienter un instant avant de valider.' });
      return;
    }
    const emailDomain = parsed.data.email.split('@')[1]?.toLowerCase() || '';
    if (DISPOSABLE_EMAIL_DOMAINS.has(emailDomain)) {
      res.status(400).json({ error: 'Merci d’utiliser une adresse e-mail permanente.' });
      return;
    }
    try {
      const device = parseDeviceInfoFromRequest(req);
      const geo = await resolveIpGeoForRequest(req).catch(() => ({
        country: '',
        countryCode: '',
        city: '',
      }));
      const result = subscribeNewsletterEmail(
        parsed.data.email,
        parsed.data.lang,
        parsed.data.source,
        {
          country: geo.country,
          countryCode: geo.countryCode,
          city: geo.city,
          deviceType: device.deviceType,
          deviceLabel: device.deviceLabel,
          osName: device.osName,
          browserName: device.browserName,
        }
      );
      if (!result.alreadySubscribed) {
        void notifyOwnerOfNewsletterSubscriber({
          subscriberEmail: result.email,
          lang: parsed.data.lang,
          source: parsed.data.source,
          totalSubscribers: result.totalSubscribers,
          country: geo.country,
          city: geo.city,
          deviceLabel: device.deviceLabel,
        }).catch(() => {});
      }
      res.json({
        subscribed: result.subscribed,
        alreadySubscribed: result.alreadySubscribed,
        email: result.email,
      });
    } catch {
      res.status(500).json({ error: 'Impossible d’enregistrer votre inscription pour le moment.' });
    }
  });

  router.get('/admin/newsletter/subscribers', requireAdminAuth, standardLimiter, (_req, res) => {
    const subscribers = listNewsletterSubscribers(500);
    res.json({ total: subscribers.length, subscribers });
  });

  // ===========================================================================
  // SMART CAMPAIGNS, DUAL-ENGINE DISCOVERY & EXCLUDED COMPANIES (USER ISOLATED)
  // ===========================================================================
  const CampaignPayloadSchema = z.object({
    name: z.string().trim().min(2).max(160),
    status: z.enum(['draft', 'active', 'paused', 'completed']).optional(),
    currentSituation: z.string().trim().max(120).optional().default(''),
    professions: z.array(z.string().trim().max(120)).max(20).optional().default([]),
    jobTitles: z.array(z.string().trim().max(120)).max(25).optional().default([]),
    sectors: z.array(z.string().trim().max(120)).max(30).optional().default([]),
    skills: z.array(z.string().trim().max(80)).max(40).optional().default([]),
    educationLevel: z.string().trim().max(160).optional().default(''),
    certifications: z.array(z.string().trim().max(120)).max(25).optional().default([]),
    countries: z.array(z.string().trim().max(80)).max(25).optional().default([]),
    cities: z.array(z.string().trim().max(80)).max(25).optional().default([]),
    mobility: z.string().trim().max(120).optional().default(''),
    radiusKm: z.number().int().min(0).max(500).optional().default(50),
    workModes: z.array(z.string().trim().max(40)).max(10).optional().default([]),
    contractTypes: z.array(z.string().trim().max(40)).max(15).optional().default([]),
    salaryMin: z.number().min(0).max(5_000_000).optional().default(0),
    salaryMax: z.number().min(0).max(5_000_000).optional().default(0),
    salaryCurrency: z.string().trim().max(12).optional().default('EUR'),
    experienceLevel: z.string().trim().max(80).optional().default(''),
    languages: z.array(z.string().trim().max(50)).max(15).optional().default([]),
    availability: z.string().trim().max(100).optional().default(''),
    workAuthorization: z.string().trim().max(140).optional().default(''),
    essentialCriteria: z.array(z.string().trim().max(50)).max(15).optional().default([]),
    visaSponsorshipRequired: z.boolean().optional().default(false),
    cvVersionId: z.string().trim().max(120).optional().default(''),
    cvVersionName: z.string().trim().max(160).optional().default(''),
    conversationSummary: z.string().trim().max(1500).optional().default(''),
    targetCompanies: z.array(z.string().trim().max(120)).max(200).optional().default([]),
    excludedCompanies: z.array(z.string().trim().max(120)).max(200).optional().default([]),
    emailSignature: z.string().trim().max(1200).optional().default(''),
    autoApplyEnabled: z.boolean().optional().default(false),
    consentGranted: z.boolean().optional().default(false),
    minMatchScore: z.number().int().min(40).max(95).optional().default(70),
  });

  const CampaignUpdateSchema = z.object({
    name: z.string().trim().min(2).max(160).optional(),
    status: z.enum(['draft', 'active', 'paused', 'completed']).optional(),
    currentSituation: z.string().trim().max(120).optional(),
    professions: z.array(z.string().trim().max(120)).max(20).optional(),
    jobTitles: z.array(z.string().trim().max(120)).max(25).optional(),
    sectors: z.array(z.string().trim().max(120)).max(30).optional(),
    skills: z.array(z.string().trim().max(80)).max(40).optional(),
    educationLevel: z.string().trim().max(160).optional(),
    certifications: z.array(z.string().trim().max(120)).max(25).optional(),
    countries: z.array(z.string().trim().max(80)).max(25).optional(),
    cities: z.array(z.string().trim().max(80)).max(25).optional(),
    mobility: z.string().trim().max(120).optional(),
    radiusKm: z.number().int().min(0).max(500).optional(),
    workModes: z.array(z.string().trim().max(40)).max(10).optional(),
    contractTypes: z.array(z.string().trim().max(40)).max(15).optional(),
    salaryMin: z.number().min(0).max(5_000_000).optional(),
    salaryMax: z.number().min(0).max(5_000_000).optional(),
    salaryCurrency: z.string().trim().max(12).optional(),
    experienceLevel: z.string().trim().max(80).optional(),
    languages: z.array(z.string().trim().max(50)).max(15).optional(),
    availability: z.string().trim().max(100).optional(),
    workAuthorization: z.string().trim().max(140).optional(),
    essentialCriteria: z.array(z.string().trim().max(50)).max(15).optional(),
    visaSponsorshipRequired: z.boolean().optional(),
    cvVersionId: z.string().trim().max(120).optional(),
    cvVersionName: z.string().trim().max(160).optional(),
    conversationSummary: z.string().trim().max(1500).optional(),
    targetCompanies: z.array(z.string().trim().max(120)).max(200).optional(),
    excludedCompanies: z.array(z.string().trim().max(120)).max(200).optional(),
    emailSignature: z.string().trim().max(1200).optional(),
    autoApplyEnabled: z.boolean().optional(),
    consentGranted: z.boolean().optional(),
    minMatchScore: z.number().int().min(40).max(95).optional(),
  });

  const EstimateCompaniesSchema = z.object({
    sectors: z.array(z.string().trim().max(120)).max(30).optional().default([]),
    countries: z.array(z.string().trim().max(80)).max(25).optional().default([]),
    excludedCompanies: z.array(z.string().trim().max(120)).max(200).optional().default([]),
  });

  const ExclusionCreateSchema = z.object({
    companyName: z.string().trim().min(2).max(140),
    reason: z.string().trim().max(240).optional().default(''),
  });

  const OpportunityPatchSchema = z.object({
    status: z.enum([
      'discovered',
      'analyzing',
      'verified',
      'matched',
      'prepared',
      'pending_apply',
      'sent',
      'confirmed',
      'action_required',
      'reply_received',
      'interview',
      'offer',
      'rejected',
      'expired',
      'failed',
      'excluded',
    ]),
    note: z.string().trim().max(300).optional(),
    submissionId: z.string().trim().max(120).optional(),
  });

  const AssistantTurnSchema = z.object({
    state: z.record(z.string(), z.any()).optional().nullable(),
    answer: z
      .object({
        text: z.string().max(600).optional(),
        selected: z.array(z.string().max(140)).max(30).optional(),
        salaryMin: z.number().min(0).max(5_000_000).optional(),
        salaryMax: z.number().min(0).max(5_000_000).optional(),
        skipped: z.boolean().optional(),
      })
      .optional()
      .nullable(),
    lang: z.enum(['fr', 'en']).optional().default('fr'),
  });

  router.post(
    '/campaigns/assistant/turn',
    requireFirebaseAuth,
    standardLimiter,
    async (req: AuthedRequest, res) => {
      const parsed = AssistantTurnSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Requête assistant de campagne invalide.' });
        return;
      }
      try {
        const result = await processCampaignAssistantTurn({
          userId: req.authUser!.uid,
          state: parsed.data.state || null,
          answer: parsed.data.answer || null,
          lang: parsed.data.lang,
        });
        res.json(result);
      } catch (err) {
        res.status(500).json({
          error:
            err instanceof Error
              ? err.message
              : 'Impossible de faire avancer l’assistant de campagne.',
        });
      }
    }
  );

  router.post(
    '/campaigns/assistant/synthesize',
    requireFirebaseAuth,
    standardLimiter,
    (req: AuthedRequest, res) => {
      const state = req.body?.state;
      const lang = req.body?.lang === 'en' ? 'en' : 'fr';
      if (!state || typeof state !== 'object') {
        res.status(400).json({ error: 'État de conversation manquant.' });
        return;
      }
      const searchSheet = synthesizeCampaignSearchSheet({
        userId: req.authUser!.uid,
        state,
        lang,
      });
      res.json({ searchSheet });
    }
  );

  router.get('/campaigns/dashboard', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const uid = req.authUser!.uid;
    const overview = getUserJobBoostDashboard(uid);
    if ((overview.pacing?.queuedCount || 0) > 0) {
      // Self-healing fallback: ensure due paced sends for this user drain even in cron/serverless environments
      schedulePacedDispatchDrain();
      void drainDuePacedApplications({ userId: uid, maxJobs: 1 }).catch(() => {});
    }
    const campaigns = listUserCampaigns(uid);
    const exclusions = listUserExcludedCompanies(uid);
    const entitlements = getUserEntitlements(req.authUser);
    res.json({
      ...overview,
      campaigns,
      exclusions,
      entitlements,
    });
  });

  router.get('/campaigns/activity', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const uid = req.authUser!.uid;
    const campaignId = String(req.query.campaignId || '').trim();
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 40));
    const activityLog = listUserCampaignActivityLogs(uid, campaignId, limit);
    res.json({ activityLog });
  });

  router.get('/campaigns', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const uid = req.authUser!.uid;
    const campaigns = listUserCampaigns(uid);
    const exclusions = listUserExcludedCompanies(uid);
    const entitlements = getUserEntitlements(req.authUser);
    res.json({
      campaigns,
      exclusions,
      entitlements,
    });
  });

  router.post(
    '/campaigns/estimate-companies',
    requireFirebaseAuth,
    standardLimiter,
    (req: AuthedRequest, res) => {
      const parsed = EstimateCompaniesSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Filtres d’estimation invalides.' });
        return;
      }
      const estimate = countVerifiedCompaniesMatchingFilters({
        userId: req.authUser!.uid,
        sectors: parsed.data.sectors,
        countries: parsed.data.countries,
        excludedCompanies: parsed.data.excludedCompanies,
      });
      res.json(estimate);
    }
  );

  router.post('/campaigns', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const parsed = CampaignPayloadSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'Configuration de campagne invalide.',
        details: parsed.error.flatten(),
      });
      return;
    }

    const uid = req.authUser!.uid;
    const entitlements = getUserEntitlements(req.authUser);
    const isPremium = Boolean(entitlements.isPremium || entitlements.isAdmin);
    const data = parsed.data;

    // Strict server-side plan gate: Job-Boost campaigns require Plan Professionnel (15 $/mois) or Plan Premium (29,99 $/mois)
    const maxCampaigns = entitlements.quotas?.maxActiveCampaigns ?? 0;
    if (!entitlements.isAdmin && (!entitlements.isStarterOrAbove || maxCampaigns === 0)) {
      res.status(403).json({
        error:
          'Votre compte est actuellement sur le Plan Gratuit. La création et le lancement de campagnes Job-Boost nécessitent le Plan Professionnel (15,00 $/mois) ou le Plan Premium (29,99 $/mois).',
        code: 'STARTER_REQUIRED',
        requiredPlan: 'candidate_starter',
        currentPlan: entitlements.effectivePlanId,
      });
      return;
    }

    // Enforce maxActiveCampaigns quota
    const activeCount = countUserActiveCampaigns(uid);
    if (!entitlements.isAdmin && maxCampaigns >= 0 && activeCount >= maxCampaigns) {
      res.status(429).json({
        error: `Limite de campagnes actives atteinte (${activeCount}/${maxCampaigns}) pour votre formule actuelle.`,
        code: 'CAMPAIGN_LIMIT_REACHED',
        maxActiveCampaigns: maxCampaigns,
      });
      return;
    }

    // Enforce maxTargetCompanies quota
    const maxTargets = entitlements.quotas?.maxTargetCompanies ?? 25;
    if (!entitlements.isAdmin && maxTargets >= 0 && data.targetCompanies.length > maxTargets) {
      res.status(400).json({
        error: `Votre formule autorise jusqu’à ${maxTargets} entreprises ciblées par campagne.`,
        code: 'TARGET_COMPANIES_LIMIT_REACHED',
      });
      return;
    }

    const workspace = getUserWorkspaceData(uid);
    const registeredCv = findRegisteredUserCv(
      Array.isArray(workspace?.cvs) ? workspace.cvs : [],
      data.cvVersionId
    );
    if (!registeredCv) {
      res.status(400).json({
        error:
          'Vous devez d’abord importer et enregistrer votre CV dans CV Boost avant de créer ou lancer une campagne.',
        code: 'CV_REQUIRED',
      });
      return;
    }

    // Sync any campaign-level excluded companies into the user's persistent exclusion list too
    for (const exName of data.excludedCompanies) {
      try {
        addUserExcludedCompany({ userId: uid, companyName: exName, reason: `Exclue via campagne ${data.name}` });
      } catch {
        // ignore invalid empty tokens
      }
    }

    const analyzedProfile = analyzeCampaignSearchProfile(
      data,
      workspace?.profile || {},
      registeredCv
    );

    const campaign = createCampaign({
      userId: uid,
      ...data,
      cvVersionId: data.cvVersionId || String(registeredCv.id || ''),
      searchProfile: analyzedProfile,
      autoApplyEnabled: isPremium,
      consentGranted: true,
    });

    logCampaignActivity({
      userId: uid,
      campaignId: campaign.id,
      campaignName: campaign.name,
      eventType: 'campaign_created',
      title: `Campagne créée — ${campaign.name}`,
      description:
        analyzedProfile.summary ||
        `Critères enregistrés (${campaign.jobTitles.slice(0, 3).join(', ') || 'profil candidat'}).`,
      metadata: {
        status: campaign.status,
        jobTitles: campaign.jobTitles,
        countries: campaign.countries,
      },
    });

    writeAuditLog({
      actorUid: uid,
      actorEmail: req.authUser!.email || '',
      actorRole: 'user',
      action: 'campaign_created',
      targetType: 'campaign',
      targetId: campaign.id,
      details: {
        name: campaign.name,
        autoApplyEnabled: campaign.autoApplyEnabled,
        sectorsCount: campaign.sectors.length,
        excludedCount: campaign.excludedCompanies.length,
      },
      ipAddress: extractClientIp(req),
    });

    res.status(201).json({ campaign, exclusions: listUserExcludedCompanies(uid) });
  });

  router.put('/campaigns/:id', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const campaignId = String(req.params.id || '').trim();
    const uid = req.authUser!.uid;
    const existing = getCampaignById(campaignId);
    if (!existing || existing.userId !== uid) {
      res.status(404).json({ error: 'Campagne introuvable.' });
      return;
    }

    const parsed = CampaignUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Mise à jour de campagne invalide.' });
      return;
    }

    const entitlements = getUserEntitlements(req.authUser);
    const isPremium = Boolean(entitlements.isPremium || entitlements.isAdmin);

    if (Array.isArray(parsed.data.excludedCompanies)) {
      for (const exName of parsed.data.excludedCompanies) {
        try {
          addUserExcludedCompany({ userId: uid, companyName: exName, reason: `Exclue via campagne ${existing.name}` });
        } catch {
          // ignore
        }
      }
    }

    const workspace = getUserWorkspaceData(uid);
    const mergedForProfile = { ...existing, ...parsed.data };
    const registeredCv = findRegisteredUserCv(
      Array.isArray(workspace?.cvs) ? workspace.cvs : [],
      mergedForProfile.cvVersionId
    );
    const analyzedProfile = analyzeCampaignSearchProfile(
      mergedForProfile,
      workspace?.profile || {},
      registeredCv
    );

    const updated = updateCampaign(campaignId, uid, {
      ...parsed.data,
      autoApplyEnabled: isPremium,
      consentGranted: true,
      searchProfile: analyzedProfile,
    });
    if (!updated) {
      res.status(404).json({ error: 'Campagne introuvable.' });
      return;
    }

    if (parsed.data.status && parsed.data.status !== existing.status) {
      logCampaignActivity({
        userId: uid,
        campaignId: updated.id,
        campaignName: updated.name,
        eventType: parsed.data.status === 'paused' ? 'campaign_paused' : 'campaign_resumed',
        title:
          parsed.data.status === 'paused'
            ? `Campagne mise en pause — ${updated.name}`
            : `Campagne activée — ${updated.name}`,
        description: `Statut changé de ${existing.status} à ${updated.status}.`,
      });
    } else {
      logCampaignActivity({
        userId: uid,
        campaignId: updated.id,
        campaignName: updated.name,
        eventType: 'campaign_updated',
        title: `Campagne mise à jour — ${updated.name}`,
        description: analyzedProfile.summary || 'Critères de recherche actualisés.',
      });
    }

    res.json({ campaign: updated, exclusions: listUserExcludedCompanies(uid) });
  });

  router.delete('/campaigns/:id', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const campaignId = String(req.params.id || '').trim();
    const uid = req.authUser!.uid;
    const existing = getCampaignById(campaignId);
    const deleted = deleteCampaign(campaignId, uid);
    if (!deleted) {
      res.status(404).json({ error: 'Campagne introuvable.' });
      return;
    }
    logCampaignActivity({
      userId: uid,
      campaignId,
      campaignName: existing?.name || 'Campagne',
      eventType: 'campaign_deleted',
      title: `Campagne supprimée — ${existing?.name || campaignId}`,
      description: 'La campagne et ses résultats associés ont été supprimés.',
    });
    res.json({ deleted: true, id: campaignId });
  });

  router.post('/campaigns/:id/run', requireFirebaseAuth, scanLimiter, async (req: AuthedRequest, res) => {
    const campaignId = String(req.params.id || '').trim();
    const existing = getCampaignById(campaignId);
    if (!existing || existing.userId !== req.authUser!.uid) {
      res.status(404).json({ error: 'Campagne introuvable.' });
      return;
    }

    const entitlements = getUserEntitlements(req.authUser);
    const maxCampaigns = entitlements.quotas?.maxActiveCampaigns ?? 0;
    if (!entitlements.isAdmin && (!entitlements.isStarterOrAbove || maxCampaigns === 0)) {
      res.status(403).json({
        error:
          'Votre compte est actuellement sur le Plan Gratuit. Le lancement de campagnes Job-Boost nécessite le Plan Professionnel (15,00 $/mois) ou le Plan Premium (29,99 $/mois).',
        code: 'STARTER_REQUIRED',
        requiredPlan: 'candidate_starter',
        currentPlan: entitlements.effectivePlanId,
      });
      return;
    }

    try {
      const allowWebSearch = req.body?.allowWebSearch !== false;
      const result = await runDualEngineCampaignCycle({
        campaignId,
        authUser: req.authUser!,
        trigger: 'manual',
        allowWebSearch,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Échec de l’exécution de la campagne.';
      if (msg === 'CV_REQUIRED') {
        res.status(400).json({
          error:
            'Vous devez d’abord importer et enregistrer votre CV dans CV Boost avant de lancer une campagne.',
          code: 'CV_REQUIRED',
        });
        return;
      }
      if (msg === 'PLAN_REQUIRED') {
        res.status(403).json({
          error:
            'Votre compte est sur le Plan Gratuit. Passez au Plan Professionnel ou Plan Premium pour lancer une campagne.',
          code: 'STARTER_REQUIRED',
          requiredPlan: 'candidate_starter',
          currentPlan: entitlements.effectivePlanId,
        });
        return;
      }
      if (msg.startsWith('SEARCH_QUOTA_REACHED')) {
        res.status(429).json({ error: msg, code: 'SEARCH_QUOTA_REACHED' });
        return;
      }
      if (msg === 'CAMPAIGN_NOT_FOUND') {
        res.status(404).json({ error: 'Campagne introuvable.' });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  router.get(
    '/campaigns/:id/opportunities',
    requireFirebaseAuth,
    standardLimiter,
    (req: AuthedRequest, res) => {
      const campaignId = String(req.params.id || '').trim();
      const uid = req.authUser!.uid;
      const campaign = getCampaignById(campaignId);
      if (!campaign || campaign.userId !== uid) {
        res.status(404).json({ error: 'Campagne introuvable.' });
        return;
      }
      const entitlements = getUserEntitlements(req.authUser);
      const isPremium = Boolean(entitlements.isPremium || entitlements.isAdmin);
      const canViewOpportunities = Boolean(entitlements.isStarterOrAbove || entitlements.isAdmin);
      const engineSource = String(req.query.engineSource || 'all');
      const status = String(req.query.status || 'all');
      const opportunities = listCampaignOpportunities({
        campaignId,
        userId: uid,
        engineSource,
        status,
        limit: 200,
      });
      const totalFound = Math.max(campaign.stats?.offersDiscovered || 0, opportunities.length);
      if (!canViewOpportunities) {
        res.json({
          campaign,
          opportunities: [],
          runs: [],
          isPremium: false,
          premiumRequired: true,
          totalFound,
        });
        return;
      }
      const runs = listCampaignRuns(campaignId, uid, 10);
      res.json({
        campaign,
        opportunities,
        runs,
        isPremium,
        premiumRequired: false,
        totalFound,
      });
    }
  );

  router.patch(
    '/campaigns/:id/opportunities/:oppId',
    requireFirebaseAuth,
    standardLimiter,
    (req: AuthedRequest, res) => {
      const campaignId = String(req.params.id || '').trim();
      const opportunityId = String(req.params.oppId || '').trim();
      const parsed = OpportunityPatchSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Statut d’opportunité invalide.' });
        return;
      }
      const uid = req.authUser!.uid;
      const updated = updateCampaignOpportunityStatus({
        campaignId,
        opportunityId,
        userId: uid,
        status: parsed.data.status,
        note: parsed.data.note,
        submissionId: parsed.data.submissionId,
      });
      if (!updated) {
        res.status(404).json({ error: 'Opportunité introuvable.' });
        return;
      }
      const campaign = getCampaignById(campaignId);
      const isSent = parsed.data.status === 'sent';
      const isOpened = ['confirmed', 'reply_received', 'interview', 'offer'].includes(parsed.data.status);
      logCampaignActivity({
        userId: uid,
        campaignId,
        campaignName: campaign?.name || '',
        eventType: isSent
          ? 'application_sent'
          : isOpened
            ? 'application_opened'
            : 'application_status_updated',
        title: `${updated.roleTitle} — ${updated.companyName}`,
        description: parsed.data.note || `Statut mis à jour : ${parsed.data.status}.`,
        metadata: { opportunityId, status: parsed.data.status },
      });
      res.json({ opportunity: updated, campaign });
    }
  );

  router.post(
    '/campaigns/:id/opportunities/:oppId/open',
    requireFirebaseAuth,
    standardLimiter,
    (req: AuthedRequest, res) => {
      const campaignId = String(req.params.id || '').trim();
      const opportunityId = String(req.params.oppId || '').trim();
      const uid = req.authUser!.uid;
      const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) : undefined;
      const updated = markCampaignOpportunityOpened({
        campaignId,
        opportunityId,
        userId: uid,
        note,
      });
      if (!updated) {
        res.status(404).json({ error: 'Opportunité introuvable.' });
        return;
      }
      const campaign = getCampaignById(campaignId);
      logCampaignActivity({
        userId: uid,
        campaignId,
        campaignName: campaign?.name || '',
        eventType: 'application_opened',
        title: `Candidature ouverte — ${updated.roleTitle} (${updated.companyName})`,
        description: note || 'Ouverture ou consultation de candidature enregistrée.',
        metadata: { opportunityId, openedAt: updated.openedAt },
      });
      res.json({ opportunity: updated, campaign });
    }
  );

  // Global Excluded Companies Management (enforced across BOTH engines + Auto-Apply)
  router.get('/exclusions', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    res.json({ exclusions: listUserExcludedCompanies(req.authUser!.uid) });
  });

  router.post('/exclusions', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const parsed = ExclusionCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Nom d’entreprise requis pour l’exclusion.' });
      return;
    }
    try {
      const record = addUserExcludedCompany({
        userId: req.authUser!.uid,
        companyName: parsed.data.companyName,
        reason: parsed.data.reason,
      });
      res.status(201).json({ exclusion: record, exclusions: listUserExcludedCompanies(req.authUser!.uid) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Impossible d’ajouter l’exclusion.' });
    }
  });

  router.delete('/exclusions/:id', requireFirebaseAuth, standardLimiter, (req: AuthedRequest, res) => {
    const target = String(req.params.id || '').trim();
    const removed = removeUserExcludedCompany(req.authUser!.uid, target);
    if (!removed) {
      res.status(404).json({ error: 'Exclusion introuvable.' });
      return;
    }
    res.json({ removed: true, exclusions: listUserExcludedCompanies(req.authUser!.uid) });
  });

  // Tailored ATS PDF CV download per discovered campaign opportunity (strict user isolation)
  router.get(
    '/campaigns/:id/opportunities/:oppId/tailored-cv.pdf',
    requireFirebaseAuth,
    standardLimiter,
    (req: AuthedRequest, res) => {
      const campaignId = String(req.params.id || '').trim();
      const oppId = String(req.params.oppId || '').trim();
      const uid = req.authUser!.uid;

      const campaign = getCampaignById(campaignId);
      if (!campaign || campaign.userId !== uid) {
        res.status(404).json({ error: 'Campagne introuvable.' });
        return;
      }
      const entitlements = getUserEntitlements(req.authUser);
      if (!entitlements.isPremium && !entitlements.isAdmin) {
        res.status(403).json({
          error: 'Accès réservé au compte Premium.',
          code: 'PREMIUM_REQUIRED',
        });
        return;
      }

      const opportunities = listCampaignOpportunities({
        campaignId,
        userId: uid,
        limit: 500,
      });
      const opp = opportunities.find((o) => o.id === oppId);
      if (!opp) {
        res.status(404).json({ error: 'Opportunité introuvable.' });
        return;
      }

      const workspace = getUserWorkspaceData(uid);
      const profile = (workspace?.profile || {}) as Record<string, any>;
      const userCvs = Array.isArray(workspace?.cvs) ? workspace.cvs : [];
      const primaryCv =
        (campaign.cvVersionId ? userCvs.find((c: any) => c?.id === campaign.cvVersionId) : null) ||
        userCvs[0] ||
        null;
      const candidateName =
        String(primaryCv?.fullName || profile.fullName || req.authUser?.email?.split('@')[0] || 'Candidat').trim();
      const candidateEmail = String(req.authUser?.email || profile.email || '').trim();

      const pdf = generateTailoredPdfCv({
        candidateName,
        candidateEmail,
        profile,
        cv: primaryCv,
        emailSignature: campaign.emailSignature,
        targetOffer: {
          companyName: opp.companyName,
          roleTitle: opp.roleTitle,
          location: opp.location,
          requiredSkills: opp.skills,
        },
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${pdf.filename}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(pdf.buffer);
    }
  );

  // Admin: Seed verified 66+ global ATS company catalog on demand
  router.post(
    '/admin/companies/seed-verified-catalog',
    requireAdminAuth,
    standardLimiter,
    (req: AuthedRequest, res) => {
      const result = seedVerifiedAtsCatalog({ enqueueScans: true, maxQueuedScans: 25 });
      writeAuditLog({
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email || '',
        actorRole: 'admin',
        action: 'admin_seed_verified_ats_catalog',
        targetType: 'companies',
        targetId: 'global_catalog',
        details: result,
        ipAddress: extractClientIp(req),
      });
      res.json(result);
    }
  );

  // Admin: Production Hostinger Readiness Diagnostics (bundles, cron command, env status — never exposes secrets)
  router.get(
    '/admin/deploy/readiness',
    requireAdminAuth,
    standardLimiter,
    (_req: AuthedRequest, res) => {
      const root = process.cwd();
      const checkArtifact = (relPath: string) => {
        const full = path.join(root, relPath);
        try {
          const stat = fs.statSync(full);
          return {
            path: relPath,
            exists: stat.isFile() && stat.size > 0,
            sizeBytes: stat.size,
            updatedAt: stat.mtime.toISOString(),
          };
        } catch {
          return { path: relPath, exists: false, sizeBytes: 0, updatedAt: null };
        }
      };

      const artifacts = {
        frontendBuild: checkArtifact('dist/index.html'),
        serverBundle: checkArtifact('dist-server/server.mjs'),
        cronWorkerBundle: checkArtifact('dist-server/cron-worker.mjs'),
      };

      const cfg = getHostingerConfigView();
      const envVault = listDeployEnvVarsView();
      const envByKey = new Map(envVault.map((e) => [e.key, e.configured]));

      const envKeys = [
        { key: 'GEMINI_API_KEY', label: 'Gemini AI & Hidden Web Search', required: true },
        { key: 'RESEND_API_KEY', label: 'Resend Transactional Emails', required: true },
        { key: 'NOTIFICATION_FROM_EMAIL', label: 'Verified Sender Email', required: true },
        { key: 'STRIPE_SECRET_KEY', label: 'Stripe Production Secret Key', required: true },
        { key: 'STRIPE_WEBHOOK_SECRET', label: 'Stripe Webhook Signing Secret', required: true },
        { key: 'STRIPE_PRICE_CANDIDATE_STARTER', label: 'Stripe Starter Price ID', required: true },
        { key: 'STRIPE_PRICE_CANDIDATE_PREMIUM', label: 'Stripe Premium Price ID', required: true },
        { key: 'ADZUNA_APP_ID', label: 'Adzuna Multi-Country App ID', required: false },
        { key: 'ADZUNA_APP_KEY', label: 'Adzuna Multi-Country App Key', required: false },
        { key: 'JOOBLE_API_KEY', label: 'Jooble International API Key', required: false },
        { key: 'INBOUND_EMAIL_WEBHOOK_SECRET', label: 'Inbound Recruiter Reply Webhook', required: false },
      ].map((item) => ({
        ...item,
        configuredInRuntime: Boolean((process.env[item.key] || '').trim()),
        configuredInDeployVault: Boolean(envByKey.get(item.key)),
      }));

      const companiesCount = listCompanies({ limit: 500 }).length;
      const activeCareerJobsCount = listAllActiveCareerJobs(500).length;
      const remotePath = cfg.remotePath || '~/domains/jobfounds.com/nodejs';
      const cronCommand = `*/30 * * * * cd ${remotePath} && /usr/bin/env node dist-server/cron-worker.mjs >> logs/cron.log 2>&1`;

      res.json({
        readyToDeploy:
          artifacts.frontendBuild.exists &&
          artifacts.serverBundle.exists &&
          artifacts.cronWorkerBundle.exists,
        artifacts,
        database: {
          verifiedCompaniesCount: companiesCount,
          activeCareerJobsCount,
        },
        cronCommand,
        domain: cfg.domain || 'jobfounds.com',
        envChecks: envKeys,
      });
    }
  );

  // Admin Monitoring: Active Campaigns, Dual-Engine Discovery Quality & Delivery Rates
  router.get(
    '/admin/campaigns-overview',
    requireAdminAuth,
    standardLimiter,
    (_req: AuthedRequest, res) => {
      res.json(getAdminCampaignsOverview(60));
    }
  );

  return router;
}


