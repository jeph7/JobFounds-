import crypto from 'crypto';
import fs from 'fs';
import os from 'node:os';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'url';
import {
  ALL_ADMIN_PERMISSIONS,
  BOOTSTRAP_ADMIN_EMAIL,
  DEFAULT_SECONDARY_ADMIN_PERMISSIONS,
  PRIMARY_SUPER_ADMIN_EMAIL,
  type AdminPermission,
  type PlatformAdminRole,
  clampStr,
  extractDomainFromUrl,
  getConfiguredEnvAdminEmails,
  normalizeCanonicalName,
  sanitizeHttpUrl,
} from './serverSecurity.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type AtsProvider =
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'workday'
  | 'smartrecruiters'
  | 'recruitee'
  | 'workable'
  | 'custom_jsonld'
  | 'none';
export type SignalType =
  | 'expansion'
  | 'new_office'
  | 'contract_project'
  | 'new_department'
  | 'frequent_hiring'
  | 'growth_announcement'
  | 'skill_demand'
  | 'career_page_surge';

export type NeedClassification =
  | 'confirmed_job'
  | 'confirmed_hiring_need'
  | 'probable_hiring_signal'
  | 'potential_opportunity';

export type ContactConfidenceLevel = 'confirmed' | 'probable' | 'unverified';
export type AdminReviewStatus = 'pending' | 'verified' | 'rejected';

export type BackgroundJobType =
  | 'monitor_career_page'
  | 'scan_company_signals'
  | 'discover_hr_contacts'
  | 'evaluate_candidate_matches'
  | 'dispatch_notifications'
  | 'run_candidate_auto_apply'
  | 'run_campaign_cycle'
  | 'dispatch_campaign_application';

export interface CompanyRecord {
  id: string;
  canonicalKey: string;
  officialName: string;
  officialWebsite: string;
  domain: string;
  country: string;
  location: string;
  sector: string;
  estimatedSize: string;
  careersUrl: string;
  atsProvider: AtsProvider;
  atsBoardToken: string;
  monitored: boolean;
  monitorIntervalMinutes: number;
  lastMonitoredAt: string | null;
  frequentSkills: string[];
  hiringVelocity: 'High' | 'Moderate' | 'Low' | 'Unknown';
  verificationStatus: 'Verified' | 'Partially Verified' | 'Unverified';
  verifiedAt: string | null;
  sourceName: string;
  createdAt: string;
  updatedAt: string;
  activeJobsCount?: number;
  signalsCount?: number;
  contactsCount?: number;
}

export interface CompanySignalRecord {
  id: string;
  companyId: string;
  companyName?: string;
  companyCountry?: string;
  companySector?: string;
  signalType: SignalType;
  classification: NeedClassification;
  title: string;
  summary: string;
  evidenceQuote: string;
  skillsInferred: string[];
  sourceName: string;
  sourceUrl: string;
  detectedAt: string;
  reliabilityScore: number;
  relevanceScore: number;
  adminStatus: AdminReviewStatus;
  adminNote: string;
}

export interface CareerJobRecord {
  id: string;
  companyId: string;
  externalId: string;
  title: string;
  department: string;
  location: string;
  country: string;
  workMode: 'Remote' | 'Hybrid' | 'On-site';
  contractType: string;
  skills: string[];
  url: string;
  atsSource: string;
  contentHash: string;
  status: 'active' | 'removed' | 'expired';
  applicationDeadline?: string;
  firstSeenAt: string;
  lastSeenAt: string;
  removedAt: string | null;
}

export interface CareerChangeRecord {
  id: string;
  companyId: string;
  careerJobId: string;
  changeType: 'added' | 'modified' | 'removed' | 'expired';
  jobTitle: string;
  details: Record<string, any>;
  detectedAt: string;
}

export interface HrContactRecord {
  id: string;
  companyId: string;
  companyName?: string;
  fullName: string;
  roleTitle: string;
  department: string;
  roleCategory: string;
  publicProfileUrl: string;
  publicChannel: string;
  publicEmail?: string;
  emailDomainVerified: boolean;
  mxVerified: boolean;
  sourceName: string;
  sourceUrl: string;
  verifiedAt: string;
  confidenceLevel: ContactConfidenceLevel;
  confidenceScore: number;
  verificationNote: string;
  adminStatus: AdminReviewStatus;
}

export type ApplicationSubmissionChannel =
  | 'resend_email'
  | 'official_portal'
  | 'jobfounds_direct'
  | 'ats_form';

export type ApplicationDeliveryStatus =
  | 'transmitted_email'
  | 'transmitted_jobfounds_portal'
  | 'transmitted_ats_form'
  | 'awaiting_portal_confirmation'
  | 'portal_confirmed_by_user'
  | 'failed';

export interface StoredFormQuestionAnswer {
  questionId: string;
  label: string;
  answer: string;
  required?: boolean;
  source?: string;
}

export type EmployerApplicationStatus =
  | 'received'
  | 'under_review'
  | 'interview_scheduled'
  | 'offer_received'
  | 'rejected'
  | 'message_received';

export interface ApplicationSubmissionRecord {
  id: string;
  userId: string;
  recruiterId: string;
  candidateName: string;
  candidateEmail: string;
  applicationId: string;
  companyId: string;
  companyName: string;
  roleTitle: string;
  opportunityType: 'published_job' | 'hidden_opportunity';
  classification: NeedClassification | '';
  channel: ApplicationSubmissionChannel;
  recipientEmail: string;
  recipientName: string;
  officialUrl: string;
  subject: string;
  coverLetterPreview: string;
  coverLetterFull: string;
  cvVersionName: string;
  attachments: Array<{ filename: string; contentType: string; sizeBytes: number }>;
  formAnswers?: StoredFormQuestionAnswer[];
  explicitAuthorization: boolean;
  authorizationTimestamp: string;
  transmitted: boolean;
  deliveryStatus: ApplicationDeliveryStatus;
  providerMessageId: string;
  portalConfirmedAt: string | null;
  portalReference: string;
  employerStatus: EmployerApplicationStatus;
  employerReply: string;
  employerRepliedAt: string | null;
  openedAt: string | null;
  lastOpenedAt: string | null;
  openCount: number;
  errorMessage: string;
  createdAt: string;
  updatedAt: string;
}

export interface BackgroundJobRecord {
  id: string;
  jobType: BackgroundJobType;
  dedupKey: string;
  payload: Record<string, any>;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  attempts: number;
  maxAttempts: number;
  nextRunAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  result: Record<string, any> | null;
  errorMessage: string | null;
  createdBy: string;
  createdAt: string;
}

export interface SourceConfigRecord {
  id: string;
  name: string;
  category: 'ats' | 'job_feed' | 'ai_search' | 'verification' | 'notification';
  enabled: boolean;
  rateLimitPerHour: number;
  callsLastHour: number;
  lastSuccessAt: string | null;
  lastError: string | null;
  status: 'active' | 'degraded' | 'paused';
  updatedAt: string;
}

export interface CandidateSubscriptionRecord {
  uid: string;
  email: string;
  profile: Record<string, any>;
  preferredCountries: string[];
  preferredSectors: string[];
  frequency: 'instant' | 'daily' | 'weekly';
  channels: { inApp: boolean; email: boolean; push: boolean };
  enabled: boolean;
  updatedAt: string;
}

export interface NotificationRecord {
  id: string;
  uid: string;
  type:
    | 'new_job'
    | 'hiring_signal'
    | 'hidden_opportunity'
    | 'new_contact'
    | 'profile_match'
    | 'spontaneous_invite'
    | 'application_update';
  title: string;
  body: string;
  companyId: string;
  companyName: string;
  classification: NeedClassification | '';
  matchScore: number | null;
  evidenceUrl: string;
  channelStatus: {
    inApp: boolean;
    emailSent: boolean;
    emailReason?: string;
    pushReady: boolean;
  };
  read: boolean;
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  details: Record<string, any>;
  oldValue: Record<string, any> | null;
  newValue: Record<string, any> | null;
  ipAddress: string;
  createdAt: string;
}

const PROJECT_ROOT = fs.existsSync(path.join(__dirname, 'package.json'))
  ? __dirname
  : path.resolve(__dirname, '..');
const DEFAULT_DATA_DIR = path.resolve(PROJECT_ROOT, 'data');

export function resolveEngineDataDir(): string {
  const configured = (process.env.JOBFOUNDS_DATA_DIR || '').trim();
  if (configured) {
    const resolved = path.resolve(configured);
    const tmpRoot = path.resolve(os.tmpdir());
    const distRoot = path.resolve(PROJECT_ROOT, 'dist');
    if (
      resolved === tmpRoot ||
      resolved.startsWith(`${tmpRoot}${path.sep}`) ||
      resolved === distRoot ||
      resolved.startsWith(`${distRoot}${path.sep}`)
    ) {
      console.warn(
        `[JOBFOUNDS DB] Ignoring unsafe JOBFOUNDS_DATA_DIR inside temp/build directory (${resolved}); falling back to ${DEFAULT_DATA_DIR}.`
      );
      return DEFAULT_DATA_DIR;
    }
    return resolved;
  }
  return DEFAULT_DATA_DIR;
}

export function getEngineDbPath(): string {
  return path.join(resolveEngineDataDir(), 'jobfonds_engine.sqlite');
}

export function getEngineStorageInfo(): {
  dataDir: string;
  dbPath: string;
  usesExternalPersistentDir: boolean;
  dbExists: boolean;
  dbSizeBytes: number;
} {
  const dataDir = resolveEngineDataDir();
  const dbPath = getEngineDbPath();
  const dbExists = fs.existsSync(dbPath);
  const dbSizeBytes = dbExists ? fs.statSync(dbPath).size : 0;
  return {
    dataDir,
    dbPath,
    usesExternalPersistentDir: path.resolve(dataDir) !== path.resolve(DEFAULT_DATA_DIR),
    dbExists,
    dbSizeBytes,
  };
}

let dbInstance: DatabaseSync | null = null;

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getEngineDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  const dataDir = resolveEngineDataDir();
  const dbPath = getEngineDbPath();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA cache_size = -16000;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id TEXT PRIMARY KEY,
      canonical_key TEXT NOT NULL UNIQUE,
      official_name TEXT NOT NULL,
      official_website TEXT DEFAULT '',
      domain TEXT DEFAULT '',
      country TEXT DEFAULT '',
      location TEXT DEFAULT '',
      sector TEXT DEFAULT '',
      estimated_size TEXT DEFAULT '',
      careers_url TEXT DEFAULT '',
      ats_provider TEXT DEFAULT 'none',
      ats_board_token TEXT DEFAULT '',
      monitored INTEGER DEFAULT 1,
      monitor_interval_minutes INTEGER DEFAULT 360,
      last_monitored_at TEXT,
      frequent_skills_json TEXT DEFAULT '[]',
      hiring_velocity TEXT DEFAULT 'Unknown',
      verification_status TEXT DEFAULT 'Partially Verified',
      verified_at TEXT,
      source_name TEXT DEFAULT 'Manual Registration',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS company_signals (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      signal_type TEXT NOT NULL,
      classification TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      evidence_quote TEXT DEFAULT '',
      skills_inferred_json TEXT DEFAULT '[]',
      source_name TEXT NOT NULL,
      source_url TEXT DEFAULT '',
      detected_at TEXT NOT NULL,
      reliability_score INTEGER DEFAULT 50,
      relevance_score INTEGER DEFAULT 50,
      admin_status TEXT DEFAULT 'pending',
      admin_note TEXT DEFAULT '',
      dedup_hash TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS career_jobs (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      external_id TEXT NOT NULL,
      title TEXT NOT NULL,
      department TEXT DEFAULT '',
      location TEXT DEFAULT '',
      country TEXT DEFAULT '',
      work_mode TEXT DEFAULT 'Hybrid',
      contract_type TEXT DEFAULT 'Full-time',
      skills_json TEXT DEFAULT '[]',
      url TEXT DEFAULT '',
      ats_source TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      status TEXT DEFAULT 'active',
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      removed_at TEXT,
      UNIQUE(company_id, external_id)
    );

    CREATE TABLE IF NOT EXISTS career_changes (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      career_job_id TEXT NOT NULL,
      change_type TEXT NOT NULL,
      job_title TEXT NOT NULL,
      details_json TEXT DEFAULT '{}',
      detected_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hr_contacts (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      role_title TEXT NOT NULL,
      department TEXT DEFAULT '',
      role_category TEXT DEFAULT 'Other',
      public_profile_url TEXT DEFAULT '',
      public_channel TEXT DEFAULT '',
      email_domain_verified INTEGER DEFAULT 0,
      mx_verified INTEGER DEFAULT 0,
      source_name TEXT NOT NULL,
      source_url TEXT DEFAULT '',
      verified_at TEXT NOT NULL,
      confidence_level TEXT DEFAULT 'unverified',
      confidence_score INTEGER DEFAULT 40,
      verification_note TEXT DEFAULT '',
      admin_status TEXT DEFAULT 'pending',
      dedup_key TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS background_jobs (
      id TEXT PRIMARY KEY,
      job_type TEXT NOT NULL,
      dedup_key TEXT NOT NULL,
      payload_json TEXT DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'queued',
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      next_run_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT,
      result_json TEXT,
      error_message TEXT,
      created_by TEXT DEFAULT 'scheduler',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_bg_jobs_status_next ON background_jobs(status, next_run_at);
    CREATE INDEX IF NOT EXISTS idx_bg_jobs_dedup ON background_jobs(dedup_key, status);

    CREATE TABLE IF NOT EXISTS source_configs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      rate_limit_per_hour INTEGER NOT NULL DEFAULT 60,
      calls_last_hour INTEGER NOT NULL DEFAULT 0,
      hour_bucket TEXT DEFAULT '',
      last_success_at TEXT,
      last_error TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS candidate_subscriptions (
      uid TEXT PRIMARY KEY,
      email TEXT DEFAULT '',
      profile_json TEXT DEFAULT '{}',
      preferred_countries_json TEXT DEFAULT '[]',
      preferred_sectors_json TEXT DEFAULT '[]',
      frequency TEXT DEFAULT 'instant',
      channels_json TEXT DEFAULT '{"inApp":true,"email":false,"push":false}',
      enabled INTEGER DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      company_id TEXT DEFAULT '',
      company_name TEXT DEFAULT '',
      classification TEXT DEFAULT '',
      match_score INTEGER,
      evidence_url TEXT DEFAULT '',
      channel_status_json TEXT DEFAULT '{}',
      read INTEGER DEFAULT 0,
      dedup_key TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_notifications_uid ON notifications(uid, created_at DESC);

    CREATE TABLE IF NOT EXISTS ai_usage_logs (
      id TEXT PRIMARY KEY,
      uid TEXT DEFAULT 'system',
      endpoint TEXT NOT NULL,
      model TEXT NOT NULL,
      prompt_tokens INTEGER DEFAULT 0,
      output_tokens INTEGER DEFAULT 0,
      estimated_cost_usd REAL DEFAULT 0,
      status TEXT NOT NULL,
      latency_ms INTEGER DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_uid TEXT NOT NULL,
      actor_email TEXT DEFAULT '',
      actor_role TEXT DEFAULT 'user',
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT DEFAULT '',
      details_json TEXT DEFAULT '{}',
      ip_address TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS crm_email_sync_events (
      id TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      application_id TEXT NOT NULL,
      company TEXT NOT NULL,
      gmail_message_id TEXT NOT NULL,
      sender TEXT NOT NULL,
      subject TEXT DEFAULT '',
      snippet TEXT DEFAULT '',
      detected_stage TEXT NOT NULL,
      confidence TEXT NOT NULL DEFAULT 'medium',
      reason TEXT DEFAULT '',
      received_at TEXT NOT NULL,
      synced_at TEXT NOT NULL,
      UNIQUE(uid, gmail_message_id)
    );

    CREATE INDEX IF NOT EXISTS idx_crm_email_sync_uid ON crm_email_sync_events(uid, synced_at DESC);

    CREATE TABLE IF NOT EXISTS deploy_config (
      id TEXT PRIMARY KEY,
      protocol TEXT NOT NULL DEFAULT 'ssh',
      host TEXT DEFAULT '',
      port INTEGER NOT NULL DEFAULT 65002,
      username TEXT DEFAULT '',
      remote_path TEXT NOT NULL DEFAULT '~/domains/jobfounds.com/nodejs',
      domain TEXT NOT NULL DEFAULT 'jobfounds.com',
      environment TEXT NOT NULL DEFAULT 'production',
      node_version TEXT NOT NULL DEFAULT '22.x',
      auth_method TEXT NOT NULL DEFAULT 'ssh_key',
      encrypted_ssh_key TEXT DEFAULT '',
      encrypted_passphrase TEXT DEFAULT '',
      has_ssh_key INTEGER NOT NULL DEFAULT 0,
      last_connection_status TEXT DEFAULT 'untested',
      last_connection_message TEXT DEFAULT '',
      last_connection_checked_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS deploy_env_vars (
      env_key TEXT PRIMARY KEY,
      is_secret INTEGER NOT NULL DEFAULT 1,
      encrypted_value TEXT DEFAULT '',
      plain_value TEXT DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS deploy_runs (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'running',
      triggered_by TEXT DEFAULT '',
      domain TEXT DEFAULT 'jobfounds.com',
      protocol TEXT DEFAULT 'ssh',
      started_at TEXT NOT NULL,
      finished_at TEXT,
      build_status TEXT DEFAULT 'pending',
      server_status TEXT DEFAULT 'unknown',
      steps_json TEXT NOT NULL DEFAULT '[]',
      logs_json TEXT NOT NULL DEFAULT '[]',
      error_message TEXT DEFAULT '',
      backup_path TEXT DEFAULT '',
      bundle_path TEXT DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_deploy_runs_started ON deploy_runs(started_at DESC);

    CREATE TABLE IF NOT EXISTS application_submissions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      application_id TEXT DEFAULT '',
      company_id TEXT DEFAULT '',
      company_name TEXT NOT NULL,
      role_title TEXT NOT NULL,
      opportunity_type TEXT NOT NULL DEFAULT 'published_job',
      classification TEXT DEFAULT '',
      channel TEXT NOT NULL,
      recipient_email TEXT DEFAULT '',
      recipient_name TEXT DEFAULT '',
      official_url TEXT DEFAULT '',
      subject TEXT DEFAULT '',
      cover_letter_preview TEXT DEFAULT '',
      cv_version_name TEXT DEFAULT '',
      attachments_json TEXT DEFAULT '[]',
      explicit_authorization INTEGER NOT NULL DEFAULT 0,
      authorization_timestamp TEXT NOT NULL,
      transmitted INTEGER NOT NULL DEFAULT 0,
      delivery_status TEXT NOT NULL,
      provider_message_id TEXT DEFAULT '',
      portal_confirmed_at TEXT,
      portal_reference TEXT DEFAULT '',
      error_message TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS employer_jobs (
      id TEXT PRIMARY KEY,
      recruiter_id TEXT NOT NULL,
      company_name TEXT NOT NULL,
      company_website TEXT DEFAULT '',
      title TEXT NOT NULL,
      country TEXT NOT NULL DEFAULT 'International',
      city TEXT NOT NULL DEFAULT 'Remote',
      work_mode TEXT NOT NULL DEFAULT 'Hybrid',
      contract_type TEXT NOT NULL DEFAULT 'Full-time',
      experience_level TEXT NOT NULL DEFAULT 'Mid-Senior',
      degree_required TEXT NOT NULL DEFAULT 'Non spécifié',
      salary_range TEXT NOT NULL DEFAULT 'Non communiqué',
      skills_json TEXT NOT NULL DEFAULT '[]',
      languages_json TEXT NOT NULL DEFAULT '["Français","Anglais"]',
      description TEXT NOT NULL,
      visa_sponsorship TEXT NOT NULL DEFAULT 'Case-by-case',
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_employer_jobs_status_created ON employer_jobs(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_employer_jobs_recruiter ON employer_jobs(recruiter_id);

    CREATE INDEX IF NOT EXISTS idx_app_submissions_user ON application_submissions(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS auth_users (
      uid TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      verified_at TEXT,
      account_role TEXT NOT NULL DEFAULT 'candidate',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_auth_users_email ON auth_users(email);

    CREATE TABLE IF NOT EXISTS email_verification_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES auth_users(uid) ON DELETE CASCADE,
      email TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      code_salt TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      consumed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_email_verif_user ON email_verification_codes(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_email_verif_email ON email_verification_codes(email, created_at DESC);
  `);

  // Safe additive column migrations for existing production SQLite databases
  const safeAddColumn = (table: string, colDef: string) => {
    try {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${colDef};`);
    } catch {
      // Column already exists
    }
  };
  safeAddColumn('career_jobs', "application_deadline TEXT DEFAULT ''");
  safeAddColumn('hr_contacts', "public_email TEXT DEFAULT ''");
  safeAddColumn('application_submissions', "recruiter_id TEXT DEFAULT ''");
  safeAddColumn('application_submissions', "candidate_name TEXT DEFAULT ''");
  safeAddColumn('application_submissions', "candidate_email TEXT DEFAULT ''");
  safeAddColumn('application_submissions', "cover_letter_full TEXT DEFAULT ''");
  safeAddColumn('application_submissions', "attachments_data_json TEXT DEFAULT '[]'");
  safeAddColumn('application_submissions', "employer_status TEXT DEFAULT 'received'");
  safeAddColumn('application_submissions', "employer_reply TEXT DEFAULT ''");
  safeAddColumn('application_submissions', 'employer_replied_at TEXT');
  safeAddColumn('application_submissions', "admin_moderation_status TEXT NOT NULL DEFAULT 'pending'");
  safeAddColumn('application_submissions', "admin_moderation_note TEXT NOT NULL DEFAULT ''");
  safeAddColumn('application_submissions', "admin_moderated_by TEXT NOT NULL DEFAULT ''");
  safeAddColumn('application_submissions', 'admin_moderated_at TEXT');
  safeAddColumn('email_verification_codes', "purpose TEXT NOT NULL DEFAULT 'verify_email'");
  safeAddColumn('auth_users', 'is_admin INTEGER NOT NULL DEFAULT 0');
  safeAddColumn('auth_users', "moderation_status TEXT NOT NULL DEFAULT 'approved'");
  safeAddColumn('auth_users', "moderation_note TEXT NOT NULL DEFAULT ''");
  safeAddColumn('auth_users', "moderated_by TEXT NOT NULL DEFAULT ''");
  safeAddColumn('auth_users', 'moderated_at TEXT');
  safeAddColumn('application_submissions', "submission_source TEXT NOT NULL DEFAULT 'manual'");
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_app_submissions_recruiter ON application_submissions(recruiter_id, created_at DESC);'
  );
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_workspace_data (
      uid TEXT PRIMARY KEY,
      profile_json TEXT NOT NULL DEFAULT '{}',
      cvs_json TEXT NOT NULL DEFAULT '[]',
      applications_json TEXT NOT NULL DEFAULT '[]',
      watchlist_json TEXT NOT NULL DEFAULT '[]',
      account_role TEXT NOT NULL DEFAULT 'candidate',
      lang TEXT NOT NULL DEFAULT 'en',
      discoverable INTEGER NOT NULL DEFAULT 0,
      gdpr_consent INTEGER NOT NULL DEFAULT 1,
      company_name TEXT NOT NULL DEFAULT '',
      company_website TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_roles (
      email TEXT PRIMARY KEY,
      granted_by TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS account_directory (
      email TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      full_name TEXT NOT NULL DEFAULT '',
      provider TEXT NOT NULL DEFAULT 'firebase',
      account_role TEXT NOT NULL DEFAULT 'candidate',
      moderation_status TEXT NOT NULL DEFAULT 'approved',
      moderation_note TEXT NOT NULL DEFAULT '',
      moderated_by TEXT NOT NULL DEFAULT '',
      moderated_at TEXT,
      lang TEXT NOT NULL DEFAULT 'en',
      discoverable INTEGER NOT NULL DEFAULT 0,
      gdpr_consent INTEGER NOT NULL DEFAULT 1,
      company_name TEXT NOT NULL DEFAULT '',
      company_website TEXT NOT NULL DEFAULT '',
      profile_json TEXT NOT NULL DEFAULT '{}',
      cvs_count INTEGER NOT NULL DEFAULT 0,
      tracked_apps_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_account_directory_uid ON account_directory(uid);

    CREATE TABLE IF NOT EXISTS billing_subscriptions (
      uid TEXT PRIMARY KEY,
      email TEXT NOT NULL DEFAULT '',
      plan_id TEXT NOT NULL DEFAULT 'free',
      status TEXT NOT NULL DEFAULT 'free',
      stripe_customer_id TEXT NOT NULL DEFAULT '',
      stripe_subscription_id TEXT NOT NULL DEFAULT '',
      current_period_end TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_billing_customer_id ON billing_subscriptions(stripe_customer_id);
    CREATE INDEX IF NOT EXISTS idx_billing_sub_id ON billing_subscriptions(stripe_subscription_id);

    CREATE TABLE IF NOT EXISTS promo_codes (
      code TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      max_uses INTEGER NOT NULL DEFAULT 1,
      used_count INTEGER NOT NULL DEFAULT 0,
      used_by_uid TEXT NOT NULL DEFAULT '',
      used_by_email TEXT NOT NULL DEFAULT '',
      used_at TEXT,
      duration_days INTEGER,
      note TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_promo_codes_used_by_uid ON promo_codes(used_by_uid);
    CREATE INDEX IF NOT EXISTS idx_promo_codes_plan_id ON promo_codes(plan_id);

    CREATE TABLE IF NOT EXISTS auto_apply_settings (
      uid TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 0,
      consent_granted INTEGER NOT NULL DEFAULT 0,
      consent_timestamp TEXT DEFAULT '',
      min_match_score INTEGER NOT NULL DEFAULT 68,
      allow_direct_portal INTEGER NOT NULL DEFAULT 1,
      allow_verified_email INTEGER NOT NULL DEFAULT 1,
      queue_manual_portals INTEGER NOT NULL DEFAULT 1,
      last_run_at TEXT,
      total_sent INTEGER NOT NULL DEFAULT 0,
      total_manual_queued INTEGER NOT NULL DEFAULT 0,
      total_skipped INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auto_apply_runs (
      id TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed',
      offers_scanned INTEGER NOT NULL DEFAULT 0,
      compatible_found INTEGER NOT NULL DEFAULT 0,
      transmitted_count INTEGER NOT NULL DEFAULT 0,
      manual_required_count INTEGER NOT NULL DEFAULT 0,
      skipped_count INTEGER NOT NULL DEFAULT 0,
      duplicates_prevented INTEGER NOT NULL DEFAULT 0,
      summary_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      completed_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auto_apply_runs_uid ON auto_apply_runs(uid, created_at DESC);

    CREATE TABLE IF NOT EXISTS profile_analyses (
      uid TEXT PRIMARY KEY,
      profile_hash TEXT NOT NULL DEFAULT '',
      analysis_json TEXT NOT NULL DEFAULT '{}',
      completion_percent INTEGER NOT NULL DEFAULT 0,
      mandatory_complete INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS runtime_error_logs (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL DEFAULT 'server',
      endpoint TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      status_code INTEGER NOT NULL DEFAULT 500,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_runtime_errors_created ON runtime_error_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS plan_quota_configs (
      plan_id TEXT PRIMARY KEY,
      monthly_manual_applications INTEGER NOT NULL DEFAULT 5,
      monthly_auto_applications INTEGER NOT NULL DEFAULT 0,
      monthly_interview_simulations INTEGER NOT NULL DEFAULT 3,
      allow_pro_cv_templates INTEGER NOT NULL DEFAULT 0,
      allow_cv_boost_advanced INTEGER NOT NULL DEFAULT 0,
      allow_candiboost_advanced INTEGER NOT NULL DEFAULT 0,
      allow_auto_apply INTEGER NOT NULL DEFAULT 0,
      updated_by TEXT NOT NULL DEFAULT 'system',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS interview_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      role_title TEXT NOT NULL,
      company_name TEXT NOT NULL DEFAULT '',
      lang TEXT NOT NULL DEFAULT 'en',
      overall_score INTEGER NOT NULL DEFAULT 0,
      clarity_score INTEGER NOT NULL DEFAULT 0,
      star_score INTEGER NOT NULL DEFAULT 0,
      relevance_score INTEGER NOT NULL DEFAULT 0,
      questions_answered INTEGER NOT NULL DEFAULT 0,
      report_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_interview_sessions_user ON interview_sessions(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS newsletter_subscribers (
      email TEXT PRIMARY KEY,
      lang TEXT NOT NULL DEFAULT 'en',
      source TEXT NOT NULL DEFAULT 'homepage',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      professions_json TEXT NOT NULL DEFAULT '[]',
      job_titles_json TEXT NOT NULL DEFAULT '[]',
      sectors_json TEXT NOT NULL DEFAULT '[]',
      skills_json TEXT NOT NULL DEFAULT '[]',
      countries_json TEXT NOT NULL DEFAULT '[]',
      cities_json TEXT NOT NULL DEFAULT '[]',
      radius_km INTEGER NOT NULL DEFAULT 50,
      work_modes_json TEXT NOT NULL DEFAULT '[]',
      contract_types_json TEXT NOT NULL DEFAULT '[]',
      salary_min INTEGER NOT NULL DEFAULT 0,
      salary_max INTEGER NOT NULL DEFAULT 0,
      experience_level TEXT NOT NULL DEFAULT '',
      languages_json TEXT NOT NULL DEFAULT '[]',
      target_companies_json TEXT NOT NULL DEFAULT '[]',
      excluded_companies_json TEXT NOT NULL DEFAULT '[]',
      email_signature TEXT NOT NULL DEFAULT '',
      auto_apply_enabled INTEGER NOT NULL DEFAULT 0,
      consent_granted INTEGER NOT NULL DEFAULT 0,
      consent_timestamp TEXT,
      min_match_score INTEGER NOT NULL DEFAULT 65,
      last_run_at TEXT,
      next_run_at TEXT,
      stats_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_campaigns_user ON campaigns(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_campaigns_status ON campaigns(status, auto_apply_enabled);

    CREATE TABLE IF NOT EXISTS campaign_opportunities (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      engine_source TEXT NOT NULL DEFAULT 'api_discovery',
      source_name TEXT NOT NULL DEFAULT '',
      company_id TEXT NOT NULL DEFAULT '',
      company_name TEXT NOT NULL,
      role_title TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT '',
      work_mode TEXT NOT NULL DEFAULT 'Hybrid',
      contract_type TEXT NOT NULL DEFAULT 'Full-time',
      salary_range TEXT NOT NULL DEFAULT '',
      official_url TEXT NOT NULL,
      published_date TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      skills_json TEXT NOT NULL DEFAULT '[]',
      match_score INTEGER NOT NULL DEFAULT 0,
      verification_status TEXT NOT NULL DEFAULT 'Verified',
      dedup_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'discovered',
      submission_id TEXT NOT NULL DEFAULT '',
      tailored_cv_note TEXT NOT NULL DEFAULT '',
      cover_letter_preview TEXT NOT NULL DEFAULT '',
      delivery_method TEXT NOT NULL DEFAULT '',
      error_message TEXT NOT NULL DEFAULT '',
      events_json TEXT NOT NULL DEFAULT '[]',
      discovered_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(campaign_id, dedup_hash)
    );
    CREATE INDEX IF NOT EXISTS idx_campaign_opps_campaign ON campaign_opportunities(campaign_id, match_score DESC);
    CREATE INDEX IF NOT EXISTS idx_campaign_opps_user ON campaign_opportunities(user_id, status);

    CREATE TABLE IF NOT EXISTS campaign_runs (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      trigger TEXT NOT NULL DEFAULT 'manual',
      status TEXT NOT NULL DEFAULT 'running',
      api_providers_json TEXT NOT NULL DEFAULT '[]',
      hidden_sources_json TEXT NOT NULL DEFAULT '[]',
      api_discovered_count INTEGER NOT NULL DEFAULT 0,
      hidden_discovered_count INTEGER NOT NULL DEFAULT 0,
      verified_count INTEGER NOT NULL DEFAULT 0,
      matched_count INTEGER NOT NULL DEFAULT 0,
      excluded_filtered_count INTEGER NOT NULL DEFAULT 0,
      duplicates_removed_count INTEGER NOT NULL DEFAULT 0,
      companies_identified_count INTEGER NOT NULL DEFAULT 0,
      prepared_count INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      action_required_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      engine_a_error TEXT NOT NULL DEFAULT '',
      engine_b_error TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_campaign_runs_campaign ON campaign_runs(campaign_id, started_at DESC);

    CREATE TABLE IF NOT EXISTS user_excluded_companies (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      company_name TEXT NOT NULL,
      normalized_key TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(user_id, normalized_key)
    );
    CREATE INDEX IF NOT EXISTS idx_user_excluded_user ON user_excluded_companies(user_id);

    CREATE TABLE IF NOT EXISTS campaign_activity_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      campaign_id TEXT NOT NULL DEFAULT '',
      campaign_name TEXT NOT NULL DEFAULT '',
      event_type TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_campaign_activity_user_created ON campaign_activity_logs(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_campaign_activity_campaign ON campaign_activity_logs(campaign_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS billing_transactions (
      id TEXT PRIMARY KEY,
      uid TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      stripe_event_id TEXT UNIQUE,
      stripe_invoice_id TEXT NOT NULL DEFAULT '',
      stripe_payment_intent_id TEXT NOT NULL DEFAULT '',
      stripe_charge_id TEXT NOT NULL DEFAULT '',
      stripe_customer_id TEXT NOT NULL DEFAULT '',
      stripe_subscription_id TEXT NOT NULL DEFAULT '',
      plan_id TEXT NOT NULL DEFAULT 'free',
      event_type TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'succeeded',
      amount_cents INTEGER NOT NULL DEFAULT 0,
      refunded_amount_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'usd',
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_billing_tx_uid ON billing_transactions(uid, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_billing_tx_status ON billing_transactions(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS user_geo_profiles (
      uid TEXT PRIMARY KEY,
      email TEXT NOT NULL DEFAULT '',
      signup_ip TEXT NOT NULL DEFAULT '',
      signup_country TEXT NOT NULL DEFAULT '',
      signup_country_code TEXT NOT NULL DEFAULT '',
      signup_region TEXT NOT NULL DEFAULT '',
      signup_city TEXT NOT NULL DEFAULT '',
      signup_timezone TEXT NOT NULL DEFAULT '',
      signup_lat REAL,
      signup_lng REAL,
      signup_geo_source TEXT NOT NULL DEFAULT 'none',
      signup_at TEXT NOT NULL DEFAULT '',
      last_login_at TEXT NOT NULL DEFAULT '',
      last_login_ip TEXT NOT NULL DEFAULT '',
      last_login_country TEXT NOT NULL DEFAULT '',
      last_login_country_code TEXT NOT NULL DEFAULT '',
      last_login_region TEXT NOT NULL DEFAULT '',
      last_login_city TEXT NOT NULL DEFAULT '',
      last_login_timezone TEXT NOT NULL DEFAULT '',
      gps_lat REAL,
      gps_lng REAL,
      gps_accuracy_m REAL,
      gps_consent_granted INTEGER NOT NULL DEFAULT 0,
      gps_consent_at TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_user_geo_country ON user_geo_profiles(signup_country_code, signup_country);
    CREATE INDEX IF NOT EXISTS idx_user_geo_city ON user_geo_profiles(signup_city);
    CREATE INDEX IF NOT EXISTS idx_user_geo_email ON user_geo_profiles(email);

    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL DEFAULT '{}',
      updated_by TEXT NOT NULL DEFAULT 'system',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_stepup_codes (
      id TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      email TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      code_salt TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      consumed_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_admin_stepup_uid ON admin_stepup_codes(uid, created_at DESC);

    CREATE TABLE IF NOT EXISTS site_visits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      visitor_id TEXT NOT NULL DEFAULT '',
      is_authenticated INTEGER NOT NULL DEFAULT 0,
      uid TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      path TEXT NOT NULL DEFAULT '/',
      referrer TEXT NOT NULL DEFAULT '',
      lang TEXT NOT NULL DEFAULT 'fr',
      country TEXT NOT NULL DEFAULT '',
      country_code TEXT NOT NULL DEFAULT '',
      region TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      timezone TEXT NOT NULL DEFAULT '',
      geo_source TEXT NOT NULL DEFAULT 'none',
      device_type TEXT NOT NULL DEFAULT 'Other',
      device_label TEXT NOT NULL DEFAULT 'Inconnu',
      os_name TEXT NOT NULL DEFAULT 'Inconnu',
      browser_name TEXT NOT NULL DEFAULT 'Inconnu',
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_site_visits_created ON site_visits(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_site_visits_country ON site_visits(country_code, country);
    CREATE INDEX IF NOT EXISTS idx_site_visits_device ON site_visits(device_type);
    CREATE INDEX IF NOT EXISTS idx_site_visits_visitor ON site_visits(visitor_id, created_at DESC);
  `);

  // Safe additive migration for expanded plan_quota_configs columns
  const quotaCols = new Set(
    (
      db.prepare('PRAGMA table_info(plan_quota_configs)').all() as Array<{ name: string }>
    ).map((c) => c.name)
  );
  const ensureQuotaCol = (name: string, ddl: string) => {
    if (!quotaCols.has(name)) {
      db.exec(`ALTER TABLE plan_quota_configs ADD COLUMN ${name} ${ddl}`);
    }
  };
  ensureQuotaCol('monthly_searches', 'INTEGER NOT NULL DEFAULT 100');
  ensureQuotaCol('max_active_campaigns', 'INTEGER NOT NULL DEFAULT 1');
  ensureQuotaCol('max_target_companies', 'INTEGER NOT NULL DEFAULT 25');
  ensureQuotaCol('monthly_cv_generations', 'INTEGER NOT NULL DEFAULT 5');
  ensureQuotaCol('monthly_cover_letters', 'INTEGER NOT NULL DEFAULT 5');
  ensureQuotaCol('monthly_ai_actions', 'INTEGER NOT NULL DEFAULT 20');
  ensureQuotaCol('allow_ats_optimization', 'INTEGER NOT NULL DEFAULT 0');
  ensureQuotaCol('allow_cv_generator', 'INTEGER NOT NULL DEFAULT 1');
  ensureQuotaCol('allow_interview_coach', 'INTEGER NOT NULL DEFAULT 1');
  ensureQuotaCol('allow_ai_features', 'INTEGER NOT NULL DEFAULT 1');
  ensureQuotaCol('allow_salary_analysis', 'INTEGER NOT NULL DEFAULT 0');
  ensureQuotaCol('allow_advanced_search', 'INTEGER NOT NULL DEFAULT 0');

  // Safe additive migration for device columns on user_geo_profiles
  const userGeoCols = new Set(
    (
      db.prepare('PRAGMA table_info(user_geo_profiles)').all() as Array<{ name: string }>
    ).map((c) => c.name)
  );
  const ensureUserGeoCol = (name: string, ddl: string) => {
    if (!userGeoCols.has(name)) {
      db.exec(`ALTER TABLE user_geo_profiles ADD COLUMN ${name} ${ddl}`);
    }
  };
  ensureUserGeoCol('signup_device_type', "TEXT NOT NULL DEFAULT ''");
  ensureUserGeoCol('signup_device_label', "TEXT NOT NULL DEFAULT ''");
  ensureUserGeoCol('signup_os', "TEXT NOT NULL DEFAULT ''");
  ensureUserGeoCol('signup_browser', "TEXT NOT NULL DEFAULT ''");
  ensureUserGeoCol('last_device_type', "TEXT NOT NULL DEFAULT ''");
  ensureUserGeoCol('last_device_label', "TEXT NOT NULL DEFAULT ''");
  ensureUserGeoCol('last_os', "TEXT NOT NULL DEFAULT ''");
  ensureUserGeoCol('last_browser', "TEXT NOT NULL DEFAULT ''");

  // Safe additive migration for country & device columns on newsletter_subscribers
  const newsletterCols = new Set(
    (
      db.prepare('PRAGMA table_info(newsletter_subscribers)').all() as Array<{ name: string }>
    ).map((c) => c.name)
  );
  const ensureNewsletterCol = (name: string, ddl: string) => {
    if (!newsletterCols.has(name)) {
      db.exec(`ALTER TABLE newsletter_subscribers ADD COLUMN ${name} ${ddl}`);
    }
  };
  ensureNewsletterCol('country', "TEXT NOT NULL DEFAULT ''");
  ensureNewsletterCol('country_code', "TEXT NOT NULL DEFAULT ''");
  ensureNewsletterCol('city', "TEXT NOT NULL DEFAULT ''");
  ensureNewsletterCol('device_type', "TEXT NOT NULL DEFAULT ''");
  ensureNewsletterCol('device_label', "TEXT NOT NULL DEFAULT ''");
  ensureNewsletterCol('os_name', "TEXT NOT NULL DEFAULT ''");
  ensureNewsletterCol('browser_name', "TEXT NOT NULL DEFAULT ''");

  // Keep unedited system-seeded quota rows aligned with current plan promises (never overwrite admin edits)
  db.prepare(
    `UPDATE plan_quota_configs
     SET monthly_cover_letters = 0, allow_ats_optimization = 0, max_active_campaigns = 0, max_target_companies = 0, allow_auto_apply = 0, monthly_auto_applications = 0
     WHERE plan_id = 'free' AND updated_by = 'system'`
  ).run();
  db.prepare(
    `UPDATE plan_quota_configs
     SET monthly_cv_generations = -1, monthly_cover_letters = 0, allow_ats_optimization = 0
     WHERE plan_id = 'candidate_starter' AND updated_by = 'system'`
  ).run();
  db.prepare(
    `UPDATE plan_quota_configs
     SET monthly_cv_generations = -1, allow_ats_optimization = 1
     WHERE plan_id = 'candidate_premium' AND updated_by = 'system'`
  ).run();

  // Safe additive migration for admin_roles RBAC (role + granular permissions)
  const adminRoleCols = new Set(
    (db.prepare('PRAGMA table_info(admin_roles)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!adminRoleCols.has('role')) {
    db.exec("ALTER TABLE admin_roles ADD COLUMN role TEXT NOT NULL DEFAULT 'ADMIN'");
  }
  if (!adminRoleCols.has('permissions_json')) {
    db.exec("ALTER TABLE admin_roles ADD COLUMN permissions_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!adminRoleCols.has('updated_at')) {
    db.exec("ALTER TABLE admin_roles ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''");
  }
  // Ensure primary SUPER_ADMIN (guerrierjeph0@gmail.com) is always persisted in DB with full privileges
  const nowIsoSeed = new Date().toISOString();
  db.prepare(
    `INSERT INTO admin_roles (email, granted_by, note, role, permissions_json, created_at, updated_at)
     VALUES (?, 'system', 'Super Administrateur principal JOBFOUNDS', 'SUPER_ADMIN', ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET
       role = 'SUPER_ADMIN',
       permissions_json = excluded.permissions_json,
       updated_at = excluded.updated_at`
  ).run(
    PRIMARY_SUPER_ADMIN_EMAIL,
    JSON.stringify(ALL_ADMIN_PERMISSIONS),
    nowIsoSeed,
    nowIsoSeed
  );

  // Safe additive migration for billing_subscriptions (complimentary grants, expiry, custom quotas)
  const billingCols = new Set(
    (db.prepare('PRAGMA table_info(billing_subscriptions)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  const ensureBillingCol = (name: string, ddl: string) => {
    if (!billingCols.has(name)) {
      db.exec(`ALTER TABLE billing_subscriptions ADD COLUMN ${name} ${ddl}`);
    }
  };
  ensureBillingCol('billing_source', "TEXT NOT NULL DEFAULT 'free'");
  ensureBillingCol('started_at', 'TEXT');
  ensureBillingCol('expires_at', 'TEXT');
  ensureBillingCol('suspended_at', 'TEXT');
  ensureBillingCol('granted_by', "TEXT NOT NULL DEFAULT ''");
  ensureBillingCol('grant_reason', "TEXT NOT NULL DEFAULT ''");
  ensureBillingCol('custom_quotas_json', "TEXT NOT NULL DEFAULT '{}'");
  // Backfill real Stripe subscriptions so they are cleanly labeled paid_stripe
  db.exec(`
    UPDATE billing_subscriptions
    SET billing_source = 'paid_stripe'
    WHERE billing_source = 'free'
      AND (stripe_subscription_id != '' OR stripe_customer_id != '')
      AND plan_id != 'free'
  `);

  // Idempotent seed of the 10 official single-use JOBFOUNDS promo codes (6 Professional + 4 Premium)
  const officialPromoCodes: Array<{ code: string; planId: 'candidate_starter' | 'candidate_premium'; note: string }> = [
    { code: 'JF-PRO-7K9M2X', planId: 'candidate_starter', note: 'Code promotionnel officiel Professional' },
    { code: 'JF-PRO-4Q8N6B', planId: 'candidate_starter', note: 'Code promotionnel officiel Professional' },
    { code: 'JF-PRO-9T3W5L', planId: 'candidate_starter', note: 'Code promotionnel officiel Professional' },
    { code: 'JF-PRO-2H7P8D', planId: 'candidate_starter', note: 'Code promotionnel officiel Professional' },
    { code: 'JF-PRO-6R4Y9C', planId: 'candidate_starter', note: 'Code promotionnel officiel Professional' },
    { code: 'JF-PRO-8M5K3V', planId: 'candidate_starter', note: 'Code promotionnel officiel Professional' },
    { code: 'JF-PREM-9X4T7K', planId: 'candidate_premium', note: 'Code promotionnel officiel Premium' },
    { code: 'JF-PREM-6B8N2Q', planId: 'candidate_premium', note: 'Code promotionnel officiel Premium' },
    { code: 'JF-PREM-3W7M5P', planId: 'candidate_premium', note: 'Code promotionnel officiel Premium' },
    { code: 'JF-PREM-8D2R6Y', planId: 'candidate_premium', note: 'Code promotionnel officiel Premium' },
  ];
  const insertOfficialPromoStmt = db.prepare(
    `INSERT OR IGNORE INTO promo_codes (
      code, plan_id, is_active, max_uses, used_count,
      used_by_uid, used_by_email, used_at, duration_days, note,
      created_by, created_at, updated_at
    ) VALUES (?, ?, 1, 1, 0, '', '', NULL, NULL, ?, 'system', ?, ?)`
  );
  for (const item of officialPromoCodes) {
    insertOfficialPromoStmt.run(item.code, item.planId, item.note, nowIsoSeed, nowIsoSeed);
  }

  // Safe additive migration for audit_logs (old/new values)
  const auditCols = new Set(
    (db.prepare('PRAGMA table_info(audit_logs)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!auditCols.has('old_value_json')) {
    db.exec("ALTER TABLE audit_logs ADD COLUMN old_value_json TEXT NOT NULL DEFAULT ''");
  }
  if (!auditCols.has('new_value_json')) {
    db.exec("ALTER TABLE audit_logs ADD COLUMN new_value_json TEXT NOT NULL DEFAULT ''");
  }

  // Safe additive migration for campaigns & campaign_opportunities structured profile columns
  const campCols = new Set(
    (db.prepare('PRAGMA table_info(campaigns)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  const ensureCampCol = (name: string, ddl: string) => {
    if (!campCols.has(name)) {
      db.exec(`ALTER TABLE campaigns ADD COLUMN ${name} ${ddl}`);
    }
  };
  ensureCampCol('essential_criteria_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureCampCol('visa_sponsorship_required', 'INTEGER NOT NULL DEFAULT 0');
  ensureCampCol('cv_version_id', "TEXT NOT NULL DEFAULT ''");
  ensureCampCol('cv_version_name', "TEXT NOT NULL DEFAULT ''");
  ensureCampCol('conversation_summary', "TEXT NOT NULL DEFAULT ''");
  ensureCampCol('current_situation', "TEXT NOT NULL DEFAULT ''");
  ensureCampCol('education_level', "TEXT NOT NULL DEFAULT ''");
  ensureCampCol('certifications_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureCampCol('mobility', "TEXT NOT NULL DEFAULT ''");
  ensureCampCol('salary_currency', "TEXT NOT NULL DEFAULT 'EUR'");
  ensureCampCol('availability', "TEXT NOT NULL DEFAULT ''");
  ensureCampCol('work_authorization', "TEXT NOT NULL DEFAULT ''");
  ensureCampCol('search_profile_json', "TEXT NOT NULL DEFAULT '{}'");

  const campOppCols = new Set(
    (db.prepare('PRAGMA table_info(campaign_opportunities)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  const ensureCampOppCol = (name: string, ddl: string) => {
    if (!campOppCols.has(name)) {
      db.exec(`ALTER TABLE campaign_opportunities ADD COLUMN ${name} ${ddl}`);
    }
  };
  ensureCampOppCol('match_tier', "TEXT NOT NULL DEFAULT 'low'");
  ensureCampOppCol('match_reasons_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureCampOppCol('opened_at', 'TEXT');
  ensureCampOppCol('form_answers_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureCampOppCol('scheduled_send_at', 'TEXT');

  const subCols = new Set(
    (db.prepare('PRAGMA table_info(application_submissions)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!subCols.has('opened_at')) {
    db.exec('ALTER TABLE application_submissions ADD COLUMN opened_at TEXT');
  }
  if (!subCols.has('last_opened_at')) {
    db.exec('ALTER TABLE application_submissions ADD COLUMN last_opened_at TEXT');
  }
  if (!subCols.has('open_count')) {
    db.exec('ALTER TABLE application_submissions ADD COLUMN open_count INTEGER NOT NULL DEFAULT 0');
  }
  if (!subCols.has('tracking_token')) {
    db.exec("ALTER TABLE application_submissions ADD COLUMN tracking_token TEXT NOT NULL DEFAULT ''");
  }
  if (!subCols.has('form_answers_json')) {
    db.exec("ALTER TABLE application_submissions ADD COLUMN form_answers_json TEXT NOT NULL DEFAULT '[]'");
  }

  // Safe idempotent cleanup of legacy technical wording in stored activity logs
  db.exec(`
    UPDATE campaign_activity_logs
    SET
      title = TRIM(
        REPLACE(
          REPLACE(
            REPLACE(
              REPLACE(
                REPLACE(
                  REPLACE(title, 'offres compatibles', 'offres'),
                'offre compatible', 'offre'),
              'campagnes intelligentes', 'campagnes'),
            'campagne intelligente', 'campagne'),
          ' vérifiées', ''),
        ' vérifiée', '')
      ),
      description = TRIM(
        REPLACE(
          REPLACE(
            REPLACE(
              REPLACE(
                REPLACE(
                  REPLACE(description, 'offres compatibles', 'offres'),
                'offre compatible', 'offre'),
              'campagnes intelligentes', 'campagnes'),
            'campagne intelligente', 'campagne'),
          ' vérifiées', ''),
        ' vérifiée', '')
      )
    WHERE title LIKE '%compatible%'
       OR title LIKE '%intelligente%'
       OR title LIKE '%vérifiée%'
       OR description LIKE '%compatible%'
       OR description LIKE '%intelligente%'
       OR description LIKE '%vérifiée%';
  `);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_app_sub_provider_msg_id ON application_submissions(provider_message_id);
    CREATE INDEX IF NOT EXISTS idx_app_sub_tracking_token ON application_submissions(tracking_token);
  `);

  // Safe idempotent migration for account_directory if created with earlier draft columns
  const dirColsInitial = new Set(
    (
      db.prepare('PRAGMA table_info(account_directory)').all() as Array<{ name: string }>
    ).map((c) => c.name)
  );
  if (dirColsInitial.has('last_seen_at') && !dirColsInitial.has('profile_json')) {
    db.exec(`
      DROP TABLE IF EXISTS account_directory;
      CREATE TABLE account_directory (
        email TEXT PRIMARY KEY,
        uid TEXT NOT NULL,
        full_name TEXT NOT NULL DEFAULT '',
        provider TEXT NOT NULL DEFAULT 'firebase',
        account_role TEXT NOT NULL DEFAULT 'candidate',
        moderation_status TEXT NOT NULL DEFAULT 'approved',
        moderation_note TEXT NOT NULL DEFAULT '',
        moderated_by TEXT NOT NULL DEFAULT '',
        moderated_at TEXT,
        lang TEXT NOT NULL DEFAULT 'en',
        discoverable INTEGER NOT NULL DEFAULT 0,
        gdpr_consent INTEGER NOT NULL DEFAULT 1,
        company_name TEXT NOT NULL DEFAULT '',
        company_website TEXT NOT NULL DEFAULT '',
        profile_json TEXT NOT NULL DEFAULT '{}',
        cvs_count INTEGER NOT NULL DEFAULT 0,
        tracked_apps_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_account_directory_uid ON account_directory(uid);
    `);
  }
  const dirCols = new Set(
    (
      db.prepare('PRAGMA table_info(account_directory)').all() as Array<{ name: string }>
    ).map((c) => c.name)
  );
  const ensureDirCol = (name: string, ddl: string) => {
    if (!dirCols.has(name)) {
      db.exec(`ALTER TABLE account_directory ADD COLUMN ${name} ${ddl}`);
    }
  };
  ensureDirCol('moderated_by', "TEXT NOT NULL DEFAULT ''");
  ensureDirCol('moderated_at', 'TEXT');
  ensureDirCol('lang', "TEXT NOT NULL DEFAULT 'en'");
  ensureDirCol('discoverable', 'INTEGER NOT NULL DEFAULT 0');
  ensureDirCol('gdpr_consent', 'INTEGER NOT NULL DEFAULT 1');
  ensureDirCol('profile_json', "TEXT NOT NULL DEFAULT '{}'");
  ensureDirCol('cvs_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureDirCol('tracked_apps_count', 'INTEGER NOT NULL DEFAULT 0');

  // Initialize real external source registry (connector definitions only — zero fake business data)
  const defaultSources: Array<{
    id: string;
    name: string;
    category: SourceConfigRecord['category'];
    rateLimitPerHour: number;
  }> = [
    { id: 'greenhouse_api', name: 'Greenhouse Official Job Board API', category: 'ats', rateLimitPerHour: 120 },
    { id: 'lever_api', name: 'Lever Official Postings API', category: 'ats', rateLimitPerHour: 120 },
    { id: 'ashby_api', name: 'Ashby Public Job Board API', category: 'ats', rateLimitPerHour: 120 },
    { id: 'workday_api', name: 'Workday Official CXS Careers API', category: 'ats', rateLimitPerHour: 90 },
    { id: 'smartrecruiters_api', name: 'SmartRecruiters Official Postings API', category: 'ats', rateLimitPerHour: 120 },
    { id: 'recruitee_api', name: 'Recruitee Official Public Offers API', category: 'ats', rateLimitPerHour: 120 },
    { id: 'workable_api', name: 'Workable Official Public Widget API', category: 'ats', rateLimitPerHour: 120 },
    { id: 'custom_career_jsonld', name: 'Official Career Page JSON-LD & Embedded ATS Checker', category: 'ats', rateLimitPerHour: 90 },
    { id: 'hidden_career_crawler', name: 'Hidden Discovery — Official Sitemap & Career Pages', category: 'ats', rateLimitPerHour: 90 },
    { id: 'arbeitnow_api', name: 'Arbeitnow Public Job Feed', category: 'job_feed', rateLimitPerHour: 300 },
    { id: 'remotive_api', name: 'Remotive Remote Job Feed', category: 'job_feed', rateLimitPerHour: 300 },
    { id: 'themuse_api', name: 'The Muse Public Job API', category: 'job_feed', rateLimitPerHour: 300 },
    { id: 'jobicy_api', name: 'Jobicy International Job Feed', category: 'job_feed', rateLimitPerHour: 300 },
    { id: 'himalayas_api', name: 'Himalayas Global Job Feed', category: 'job_feed', rateLimitPerHour: 300 },
    { id: 'workingnomads_api', name: 'Working Nomads Multi-Sector Global Feed', category: 'job_feed', rateLimitPerHour: 300 },
    { id: 'remoteok_api', name: 'RemoteOK Public JSON Job Feed', category: 'job_feed', rateLimitPerHour: 300 },
    { id: 'weworkremotely_rss', name: 'We Work Remotely Official RSS Feed', category: 'job_feed', rateLimitPerHour: 300 },
    { id: 'reliefweb_api', name: 'ReliefWeb UN OCHA v2 Global Jobs (requires RELIEFWEB_APPNAME)', category: 'job_feed', rateLimitPerHour: 300 },
    { id: 'adzuna_api', name: 'Adzuna Global Multi-Sector Job API', category: 'job_feed', rateLimitPerHour: 240 },
    { id: 'jooble_api', name: 'Jooble International Multi-Sector API', category: 'job_feed', rateLimitPerHour: 240 },
    { id: 'gemini_google_search', name: 'Official Web Search & Signal Indexing', category: 'ai_search', rateLimitPerHour: 100 },
    { id: 'hidden_web_discovery', name: 'Hidden Discovery — Public Career & ATS Web Search', category: 'ai_search', rateLimitPerHour: 80 },
    { id: 'dns_mx_verifier', name: 'DNS MX Corporate Domain Verifier', category: 'verification', rateLimitPerHour: 240 },
    { id: 'gmail_api', name: 'Gmail Read-Only Recruiter Reply Sync', category: 'verification', rateLimitPerHour: 120 },
    { id: 'resend_email', name: 'Transactional Email Relay (Resend)', category: 'notification', rateLimitPerHour: 100 },
  ];

  const now = new Date().toISOString();
  const insertSource = db.prepare(`
    INSERT OR IGNORE INTO source_configs (id, name, category, enabled, rate_limit_per_hour, calls_last_hour, status, updated_at)
    VALUES (?, ?, ?, 1, ?, 0, 'active', ?)
  `);
  for (const s of defaultSources) {
    insertSource.run(s.id, s.name, s.category, s.rateLimitPerHour, now);
  }
  db.prepare(
    "UPDATE source_configs SET rate_limit_per_hour = 300 WHERE category = 'job_feed' AND rate_limit_per_hour < 300"
  ).run();
  db.prepare(
    "UPDATE source_configs SET name = 'Official Web Search & Signal Indexing' WHERE id = 'gemini_google_search' AND name LIKE '%Gemini%'"
  ).run();

  dbInstance = db;
  return db;
}

// -----------------------------------------------------------------------------
// Source Governance & Quotas
// -----------------------------------------------------------------------------
export function listSourceConfigs(): SourceConfigRecord[] {
  const db = getEngineDb();
  const rows = db.prepare('SELECT * FROM source_configs ORDER BY category, name').all() as any[];
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    category: r.category,
    enabled: Boolean(r.enabled),
    rateLimitPerHour: Number(r.rate_limit_per_hour || 60),
    callsLastHour: Number(r.calls_last_hour || 0),
    lastSuccessAt: r.last_success_at || null,
    lastError: r.last_error || null,
    status: r.status || 'active',
    updatedAt: r.updated_at,
  }));
}

export function isSourceEnabled(sourceId: string): boolean {
  const db = getEngineDb();
  const row = db
    .prepare('SELECT enabled, rate_limit_per_hour, calls_last_hour, hour_bucket FROM source_configs WHERE id = ?')
    .get(sourceId) as any;
  if (!row) return true;
  if (!row.enabled) return false;
  const bucket = new Date().toISOString().slice(0, 13);
  if (row.hour_bucket === bucket && Number(row.calls_last_hour) >= Number(row.rate_limit_per_hour)) {
    return false;
  }
  return true;
}

export function recordSourceCall(sourceId: string, ok: boolean, errorMsg?: string): void {
  const db = getEngineDb();
  const now = new Date().toISOString();
  const bucket = now.slice(0, 13);
  const row = db
    .prepare('SELECT calls_last_hour, hour_bucket, enabled FROM source_configs WHERE id = ?')
    .get(sourceId) as any;
  if (!row) return;
  const nextCount = row.hour_bucket === bucket ? Number(row.calls_last_hour || 0) + 1 : 1;
  const nextStatus = !row.enabled ? 'paused' : ok ? 'active' : 'degraded';
  db.prepare(`
    UPDATE source_configs
    SET calls_last_hour = ?,
        hour_bucket = ?,
        last_success_at = CASE WHEN ? = 1 THEN ? ELSE last_success_at END,
        last_error = CASE WHEN ? = 1 THEN NULL ELSE ? END,
        status = ?,
        updated_at = ?
    WHERE id = ?
  `).run(nextCount, bucket, ok ? 1 : 0, now, ok ? 1 : 0, errorMsg ? clampStr(errorMsg, 400) : null, nextStatus, now, sourceId);
}

export function setSourceEnabled(sourceId: string, enabled: boolean): SourceConfigRecord | null {
  const db = getEngineDb();
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE source_configs
    SET enabled = ?, status = ?, updated_at = ?
    WHERE id = ?
  `).run(enabled ? 1 : 0, enabled ? 'active' : 'paused', now, sourceId);
  return listSourceConfigs().find((s) => s.id === sourceId) || null;
}

// -----------------------------------------------------------------------------
// AI Usage & Budget Governance
// -----------------------------------------------------------------------------
export function getDailyAiUsageSummary(): {
  callsToday: number;
  tokensToday: number;
  estimatedCostUsdToday: number;
  maxCallsPerDay: number;
  maxCostUsdPerDay: number;
  withinBudget: boolean;
} {
  const db = getEngineDb();
  const dayPrefix = new Date().toISOString().slice(0, 10);
  const row = db
    .prepare(`
      SELECT
        COUNT(*) as cnt,
        COALESCE(SUM(prompt_tokens + output_tokens), 0) as toks,
        COALESCE(SUM(estimated_cost_usd), 0) as cost
      FROM ai_usage_logs
      WHERE created_at LIKE ?
    `)
    .get(`${dayPrefix}%`) as any;

  const maxCallsPerDay = Number(process.env.AI_DAILY_MAX_CALLS) || 500;
  const maxCostUsdPerDay = Number(process.env.AI_DAILY_MAX_COST_USD) || 15;
  const callsToday = Number(row?.cnt || 0);
  const estimatedCostUsdToday = Number(Number(row?.cost || 0).toFixed(4));
  return {
    callsToday,
    tokensToday: Number(row?.toks || 0),
    estimatedCostUsdToday,
    maxCallsPerDay,
    maxCostUsdPerDay,
    withinBudget: callsToday < maxCallsPerDay && estimatedCostUsdToday < maxCostUsdPerDay,
  };
}

export function logAiUsage(params: {
  uid?: string;
  endpoint: string;
  model: string;
  promptTokens?: number;
  outputTokens?: number;
  status: 'ok' | 'error';
  latencyMs: number;
}): void {
  const db = getEngineDb();
  const pTok = Math.max(0, Math.round(params.promptTokens || 0));
  const oTok = Math.max(0, Math.round(params.outputTokens || 0));
  // Conservative estimate for Flash-class Gemini models ($0.15 / 1M input, $0.60 / 1M output)
  const cost = (pTok / 1_000_000) * 0.15 + (oTok / 1_000_000) * 0.6;
  db.prepare(`
    INSERT INTO ai_usage_logs (id, uid, endpoint, model, prompt_tokens, output_tokens, estimated_cost_usd, status, latency_ms, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `ai_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    clampStr(params.uid || 'system', 128),
    clampStr(params.endpoint, 120),
    clampStr(params.model, 80),
    pTok,
    oTok,
    Number(cost.toFixed(6)),
    params.status,
    Math.max(0, Math.round(params.latencyMs)),
    new Date().toISOString()
  );
}

// -----------------------------------------------------------------------------
// Audit Logs (Immutable Trail)
// -----------------------------------------------------------------------------
export function writeAuditLog(params: {
  actorUid: string;
  actorEmail?: string;
  actorRole?: string;
  action: string;
  targetType: string;
  targetId?: string;
  details?: Record<string, any>;
  oldValue?: Record<string, any> | null;
  newValue?: Record<string, any> | null;
  ipAddress?: string;
}): void {
  const db = getEngineDb();
  const oldJson =
    params.oldValue && typeof params.oldValue === 'object'
      ? JSON.stringify(params.oldValue).slice(0, 4000)
      : '';
  const newJson =
    params.newValue && typeof params.newValue === 'object'
      ? JSON.stringify(params.newValue).slice(0, 4000)
      : '';
  db.prepare(`
    INSERT INTO audit_logs (
      id, actor_uid, actor_email, actor_role, action, target_type, target_id,
      details_json, old_value_json, new_value_json, ip_address, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    clampStr(params.actorUid || 'system', 128),
    clampStr(params.actorEmail || '', 200),
    clampStr(params.actorRole || 'user', 40),
    clampStr(params.action, 120),
    clampStr(params.targetType, 60),
    clampStr(params.targetId || '', 128),
    JSON.stringify(params.details || {}).slice(0, 4000),
    oldJson,
    newJson,
    clampStr(params.ipAddress || '', 80),
    new Date().toISOString()
  );
}

export function listAuditLogs(limit = 50): AuditLogRecord[] {
  const db = getEngineDb();
  const rows = db
    .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?')
    .all(Math.min(250, Math.max(1, limit))) as any[];
  return rows.map((r) => ({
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
  }));
}

// -----------------------------------------------------------------------------
// Companies DB with Deduplication & Merge
// -----------------------------------------------------------------------------
export function detectAtsFromCareersUrl(careersUrl: string): {
  provider: AtsProvider;
  token: string;
} {
  if (!careersUrl) return { provider: 'none', token: '' };
  try {
    const parsed = new URL(careersUrl);
    const host = parsed.hostname.toLowerCase();
    const parts = parsed.pathname.split('/').filter(Boolean);

    if (host.includes('greenhouse.io') && parts.length > 0) {
      // boards.greenhouse.io/{token} or job-boards.greenhouse.io/{token}
      const token = parts[0] === 'embed' && parts[1] === 'job_board'
        ? parsed.searchParams.get('for') || ''
        : parts[0];
      if (token && /^[a-zA-Z0-9_-]+$/.test(token)) {
        return { provider: 'greenhouse', token: token.toLowerCase() };
      }
    }
    if (host.includes('lever.co') && parts.length > 0) {
      // jobs.lever.co/{token}
      const token = parts[0];
      if (token && /^[a-zA-Z0-9_-]+$/.test(token)) {
        return { provider: 'lever', token: token.toLowerCase() };
      }
    }
    if (host.includes('ashbyhq.com') && parts.length > 0) {
      // jobs.ashbyhq.com/{token}
      const token = parts[0];
      if (token && /^[a-zA-Z0-9_-]+$/.test(token)) {
        return { provider: 'ashby', token };
      }
    }
    if (host.endsWith('.myworkdayjobs.com') || host.endsWith('.myworkdaysite.com')) {
      // Example: https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite
      const hostSub = host.split('.')[0] || '';
      const filteredParts = parts.filter(
        (p) => !/^[a-z]{2}(-[A-Z]{2})?$/i.test(p) && p.toLowerCase() !== 'recruiting'
      );
      const site =
        host.endsWith('.myworkdaysite.com') && filteredParts.length >= 2
          ? filteredParts[1]
          : filteredParts[0] || '';
      const tenant =
        host.endsWith('.myworkdaysite.com') && filteredParts.length >= 2
          ? filteredParts[0]
          : hostSub;
      if (tenant && site && /^[a-zA-Z0-9_-]+$/.test(tenant) && /^[a-zA-Z0-9_-]+$/.test(site)) {
        return { provider: 'workday', token: `${host}|${tenant}|${site}` };
      }
    }
    if (host.includes('smartrecruiters.com') && parts.length > 0) {
      // Example: https://jobs.smartrecruiters.com/Visa or careers.smartrecruiters.com/Company
      const token = parts[0];
      if (token && /^[a-zA-Z0-9._-]+$/.test(token)) {
        return { provider: 'smartrecruiters', token };
      }
    }
    if (host.endsWith('.recruitee.com')) {
      const token = host.replace(/\.recruitee\.com$/i, '').split('.').pop() || '';
      if (token && /^[a-zA-Z0-9_-]+$/.test(token)) {
        return { provider: 'recruitee', token: token.toLowerCase() };
      }
    }
    if ((host === 'apply.workable.com' || host.endsWith('.workable.com')) && parts.length > 0) {
      const token = parts[0];
      if (token && /^[a-zA-Z0-9_-]+$/.test(token) && token.toLowerCase() !== 'j') {
        return { provider: 'workable', token: token.toLowerCase() };
      }
    }
    return { provider: 'custom_jsonld', token: '' };
  } catch {
    return { provider: 'none', token: '' };
  }
}

function mapCompanyRow(r: any): CompanyRecord {
  return {
    id: r.id,
    canonicalKey: r.canonical_key,
    officialName: r.official_name,
    officialWebsite: r.official_website || '',
    domain: r.domain || '',
    country: r.country || '',
    location: r.location || '',
    sector: r.sector || '',
    estimatedSize: r.estimated_size || '',
    careersUrl: r.careers_url || '',
    atsProvider: (r.ats_provider || 'none') as AtsProvider,
    atsBoardToken: r.ats_board_token || '',
    monitored: Boolean(r.monitored),
    monitorIntervalMinutes: Number(r.monitor_interval_minutes || 360),
    lastMonitoredAt: r.last_monitored_at || null,
    frequentSkills: safeJsonParse<string[]>(r.frequent_skills_json, []),
    hiringVelocity: (r.hiring_velocity || 'Unknown') as CompanyRecord['hiringVelocity'],
    verificationStatus: (r.verification_status || 'Partially Verified') as CompanyRecord['verificationStatus'],
    verifiedAt: r.verified_at || null,
    sourceName: r.source_name || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    activeJobsCount: r.active_jobs_count !== undefined ? Number(r.active_jobs_count) : undefined,
    signalsCount: r.signals_count !== undefined ? Number(r.signals_count) : undefined,
    contactsCount: r.contacts_count !== undefined ? Number(r.contacts_count) : undefined,
  };
}

export function upsertCompany(input: {
  officialName: string;
  officialWebsite?: string;
  country?: string;
  location?: string;
  sector?: string;
  estimatedSize?: string;
  careersUrl?: string;
  atsProvider?: AtsProvider;
  atsBoardToken?: string;
  monitored?: boolean;
  monitorIntervalMinutes?: number;
  frequentSkills?: string[];
  hiringVelocity?: CompanyRecord['hiringVelocity'];
  verificationStatus?: CompanyRecord['verificationStatus'];
  sourceName?: string;
}): { company: CompanyRecord; created: boolean; merged: boolean } {
  const db = getEngineDb();
  const cleanName = clampStr(input.officialName, 140);
  if (!cleanName) {
    throw new Error('Company officialName is required.');
  }
  const website = sanitizeHttpUrl(input.officialWebsite);
  const careersUrl = sanitizeHttpUrl(input.careersUrl);
  const domain = extractDomainFromUrl(website) || extractDomainFromUrl(careersUrl);
  const detectedAts = detectAtsFromCareersUrl(careersUrl);
  const atsProvider = input.atsProvider && input.atsProvider !== 'none' ? input.atsProvider : detectedAts.provider;
  const atsBoardToken = clampStr(input.atsBoardToken || detectedAts.token, 120);

  const canonicalKey = domain && !/(greenhouse|lever|ashbyhq|linkedin|workday|smartrecruiters)\./i.test(domain)
    ? `dom:${domain}`
    : `name:${normalizeCanonicalName(cleanName)}`;

  // Deduplication check: match by canonicalKey, exact domain, or normalized name
  let existing = db.prepare('SELECT * FROM companies WHERE canonical_key = ?').get(canonicalKey) as any;
  if (!existing && domain && !/(greenhouse|lever|ashbyhq|linkedin)\./i.test(domain)) {
    existing = db.prepare('SELECT * FROM companies WHERE domain = ?').get(domain) as any;
  }
  if (!existing) {
    const norm = normalizeCanonicalName(cleanName);
    const all = db.prepare('SELECT * FROM companies').all() as any[];
    existing = all.find((c) => normalizeCanonicalName(c.official_name) === norm) || null;
  }

  const now = new Date().toISOString();
  if (existing) {
    const mergedSkills = Array.from(
      new Set([
        ...safeJsonParse<string[]>(existing.frequent_skills_json, []),
        ...(input.frequentSkills || []).map((s) => clampStr(s, 60)).filter(Boolean),
      ])
    ).slice(0, 40);

    db.prepare(`
      UPDATE companies SET
        official_name = COALESCE(NULLIF(?, ''), official_name),
        official_website = CASE WHEN ? != '' THEN ? ELSE official_website END,
        domain = CASE WHEN ? != '' THEN ? ELSE domain END,
        country = CASE WHEN ? != '' THEN ? ELSE country END,
        location = CASE WHEN ? != '' THEN ? ELSE location END,
        sector = CASE WHEN ? != '' THEN ? ELSE sector END,
        estimated_size = CASE WHEN ? != '' THEN ? ELSE estimated_size END,
        careers_url = CASE WHEN ? != '' THEN ? ELSE careers_url END,
        ats_provider = CASE WHEN ? != 'none' THEN ? ELSE ats_provider END,
        ats_board_token = CASE WHEN ? != '' THEN ? ELSE ats_board_token END,
        monitored = CASE WHEN ? IS NOT NULL THEN ? ELSE monitored END,
        monitor_interval_minutes = CASE WHEN ? IS NOT NULL THEN ? ELSE monitor_interval_minutes END,
        frequent_skills_json = ?,
        hiring_velocity = CASE WHEN ? != '' THEN ? ELSE hiring_velocity END,
        verification_status = CASE WHEN ? != '' THEN ? ELSE verification_status END,
        verified_at = ?,
        updated_at = ?
      WHERE id = ?
    `).run(
      cleanName,
      website, website,
      domain, domain,
      clampStr(input.country, 80), clampStr(input.country, 80),
      clampStr(input.location, 120), clampStr(input.location, 120),
      clampStr(input.sector, 120), clampStr(input.sector, 120),
      clampStr(input.estimatedSize, 80), clampStr(input.estimatedSize, 80),
      careersUrl, careersUrl,
      atsProvider, atsProvider,
      atsBoardToken, atsBoardToken,
      input.monitored !== undefined ? 1 : null,
      input.monitored !== undefined ? (input.monitored ? 1 : 0) : null,
      input.monitorIntervalMinutes !== undefined ? 1 : null,
      input.monitorIntervalMinutes !== undefined
        ? Math.max(15, Math.min(10080, Math.round(input.monitorIntervalMinutes)))
        : null,
      JSON.stringify(mergedSkills),
      input.hiringVelocity || '', input.hiringVelocity || '',
      input.verificationStatus || '', input.verificationStatus || '',
      now,
      now,
      existing.id
    );

    const updated = getCompanyById(existing.id)!;
    return { company: updated, created: false, merged: true };
  }

  const id = `cmp_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const interval = Math.max(
    15,
    Math.min(10080, Math.round(input.monitorIntervalMinutes || Number(process.env.ENGINE_DEFAULT_MONITOR_MINUTES) || 360))
  );
  const skills = Array.from(
    new Set((input.frequentSkills || []).map((s) => clampStr(s, 60)).filter(Boolean))
  ).slice(0, 40);

  db.prepare(`
    INSERT INTO companies (
      id, canonical_key, official_name, official_website, domain, country, location,
      sector, estimated_size, careers_url, ats_provider, ats_board_token,
      monitored, monitor_interval_minutes, frequent_skills_json, hiring_velocity,
      verification_status, verified_at, source_name, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    canonicalKey,
    cleanName,
    website,
    domain,
    clampStr(input.country, 80),
    clampStr(input.location, 120),
    clampStr(input.sector, 120),
    clampStr(input.estimatedSize, 80),
    careersUrl,
    atsProvider,
    atsBoardToken,
    input.monitored === false ? 0 : 1,
    interval,
    JSON.stringify(skills),
    input.hiringVelocity || 'Unknown',
    input.verificationStatus || (website || careersUrl ? 'Partially Verified' : 'Unverified'),
    now,
    clampStr(input.sourceName || 'Manual Registration', 120),
    now,
    now
  );

  return { company: getCompanyById(id)!, created: true, merged: false };
}

export function getCompanyById(id: string): CompanyRecord | null {
  const db = getEngineDb();
  const row = db
    .prepare(`
      SELECT c.*,
        (SELECT COUNT(*) FROM career_jobs cj WHERE cj.company_id = c.id AND cj.status = 'active') as active_jobs_count,
        (SELECT COUNT(*) FROM company_signals cs WHERE cs.company_id = c.id AND cs.admin_status != 'rejected') as signals_count,
        (SELECT COUNT(*) FROM hr_contacts hc WHERE hc.company_id = c.id AND hc.admin_status != 'rejected') as contacts_count
      FROM companies c
      WHERE c.id = ?
    `)
    .get(id) as any;
  return row ? mapCompanyRow(row) : null;
}

export function listCompanies(filters?: {
  search?: string;
  country?: string;
  sector?: string;
  monitoredOnly?: boolean;
  limit?: number;
}): CompanyRecord[] {
  const db = getEngineDb();
  const clauses: string[] = [];
  const params: any[] = [];
  if (filters?.monitoredOnly) {
    clauses.push('c.monitored = 1');
  }
  if (filters?.country) {
    clauses.push('LOWER(c.country) LIKE ?');
    params.push(`%${filters.country.toLowerCase()}%`);
  }
  if (filters?.sector) {
    clauses.push('LOWER(c.sector) LIKE ?');
    params.push(`%${filters.sector.toLowerCase()}%`);
  }
  if (filters?.search) {
    const q = `%${filters.search.toLowerCase()}%`;
    clauses.push('(LOWER(c.official_name) LIKE ? OR LOWER(c.domain) LIKE ? OR LOWER(c.sector) LIKE ? OR LOWER(c.location) LIKE ?)');
    params.push(q, q, q, q);
  }
  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(200, Math.max(1, filters?.limit || 100));
  const rows = db
    .prepare(`
      SELECT c.*,
        (SELECT COUNT(*) FROM career_jobs cj WHERE cj.company_id = c.id AND cj.status = 'active') as active_jobs_count,
        (SELECT COUNT(*) FROM company_signals cs WHERE cs.company_id = c.id AND cs.admin_status != 'rejected') as signals_count,
        (SELECT COUNT(*) FROM hr_contacts hc WHERE hc.company_id = c.id AND hc.admin_status != 'rejected') as contacts_count
      FROM companies c
      ${whereSql}
      ORDER BY c.updated_at DESC
      LIMIT ?
    `)
    .all(...params, limit) as any[];
  return rows.map(mapCompanyRow);
}

export function mergeCompanies(sourceId: string, targetId: string): CompanyRecord {
  if (sourceId === targetId) throw new Error('Cannot merge a company with itself.');
  const db = getEngineDb();
  const source = getCompanyById(sourceId);
  const target = getCompanyById(targetId);
  if (!source || !target) throw new Error('Source or target company not found.');

  const mergedSkills = Array.from(new Set([...target.frequentSkills, ...source.frequentSkills])).slice(0, 40);
  const now = new Date().toISOString();

  db.exec('BEGIN');
  try {
    // Reassign child records, ignoring duplicates
    db.prepare('UPDATE OR IGNORE company_signals SET company_id = ? WHERE company_id = ?').run(targetId, sourceId);
    db.prepare('UPDATE OR IGNORE career_jobs SET company_id = ? WHERE company_id = ?').run(targetId, sourceId);
    db.prepare('UPDATE career_changes SET company_id = ? WHERE company_id = ?').run(targetId, sourceId);
    db.prepare('UPDATE OR IGNORE hr_contacts SET company_id = ? WHERE company_id = ?').run(targetId, sourceId);

    db.prepare(`
      UPDATE companies SET
        official_website = COALESCE(NULLIF(official_website, ''), ?),
        domain = COALESCE(NULLIF(domain, ''), ?),
        careers_url = COALESCE(NULLIF(careers_url, ''), ?),
        ats_provider = CASE WHEN ats_provider = 'none' THEN ? ELSE ats_provider END,
        ats_board_token = COALESCE(NULLIF(ats_board_token, ''), ?),
        country = COALESCE(NULLIF(country, ''), ?),
        location = COALESCE(NULLIF(location, ''), ?),
        sector = COALESCE(NULLIF(sector, ''), ?),
        estimated_size = COALESCE(NULLIF(estimated_size, ''), ?),
        frequent_skills_json = ?,
        updated_at = ?
      WHERE id = ?
    `).run(
      source.officialWebsite,
      source.domain,
      source.careersUrl,
      source.atsProvider,
      source.atsBoardToken,
      source.country,
      source.location,
      source.sector,
      source.estimatedSize,
      JSON.stringify(mergedSkills),
      now,
      targetId
    );

    db.prepare('DELETE FROM companies WHERE id = ?').run(sourceId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getCompanyById(targetId)!;
}

export function updateCompanyMonitored(companyId: string, updates: Partial<{
  officialName: string;
  officialWebsite: string;
  careersUrl: string;
  country: string;
  location: string;
  sector: string;
  estimatedSize: string;
  monitored: boolean;
  monitorIntervalMinutes: number;
  verificationStatus: CompanyRecord['verificationStatus'];
  lastMonitoredAt: string;
  hiringVelocity: CompanyRecord['hiringVelocity'];
  frequentSkills: string[];
}>): CompanyRecord | null {
  const db = getEngineDb();
  const current = getCompanyById(companyId);
  if (!current) return null;

  const careersUrl = updates.careersUrl !== undefined ? sanitizeHttpUrl(updates.careersUrl) : current.careersUrl;
  const website = updates.officialWebsite !== undefined ? sanitizeHttpUrl(updates.officialWebsite) : current.officialWebsite;
  const detectedAts = detectAtsFromCareersUrl(careersUrl);
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE companies SET
      official_name = ?,
      official_website = ?,
      domain = ?,
      careers_url = ?,
      ats_provider = ?,
      ats_board_token = ?,
      country = ?,
      location = ?,
      sector = ?,
      estimated_size = ?,
      monitored = ?,
      monitor_interval_minutes = ?,
      verification_status = ?,
      last_monitored_at = ?,
      hiring_velocity = ?,
      frequent_skills_json = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    updates.officialName ? clampStr(updates.officialName, 140) : current.officialName,
    website,
    extractDomainFromUrl(website) || current.domain,
    careersUrl,
    updates.careersUrl !== undefined ? detectedAts.provider : current.atsProvider,
    updates.careersUrl !== undefined ? detectedAts.token : current.atsBoardToken,
    updates.country !== undefined ? clampStr(updates.country, 80) : current.country,
    updates.location !== undefined ? clampStr(updates.location, 120) : current.location,
    updates.sector !== undefined ? clampStr(updates.sector, 120) : current.sector,
    updates.estimatedSize !== undefined ? clampStr(updates.estimatedSize, 80) : current.estimatedSize,
    updates.monitored !== undefined ? (updates.monitored ? 1 : 0) : current.monitored ? 1 : 0,
    updates.monitorIntervalMinutes !== undefined
      ? Math.max(15, Math.min(10080, Math.round(updates.monitorIntervalMinutes)))
      : current.monitorIntervalMinutes,
    updates.verificationStatus || current.verificationStatus,
    updates.lastMonitoredAt !== undefined ? updates.lastMonitoredAt : current.lastMonitoredAt,
    updates.hiringVelocity || current.hiringVelocity,
    JSON.stringify(updates.frequentSkills || current.frequentSkills),
    now,
    companyId
  );

  return getCompanyById(companyId);
}

// -----------------------------------------------------------------------------
// Signals CRUD & Moderation
// -----------------------------------------------------------------------------
export function recordCompanySignal(input: {
  companyId: string;
  signalType: SignalType;
  classification: NeedClassification;
  title: string;
  summary: string;
  evidenceQuote?: string;
  skillsInferred?: string[];
  sourceName: string;
  sourceUrl?: string;
  detectedAt?: string;
  reliabilityScore: number;
  relevanceScore: number;
}): { signal: CompanySignalRecord; inserted: boolean } {
  const db = getEngineDb();
  const cleanTitle = clampStr(input.title, 220);
  const cleanSummary = clampStr(input.summary, 1500);
  const cleanUrl = sanitizeHttpUrl(input.sourceUrl);
  const dedupHash = crypto
    .createHash('sha256')
    .update(`${input.companyId}|${input.signalType}|${cleanTitle.toLowerCase()}|${cleanUrl.toLowerCase()}`)
    .digest('hex')
    .slice(0, 32);

  const existing = db.prepare('SELECT * FROM company_signals WHERE dedup_hash = ?').get(dedupHash) as any;
  if (existing) {
    return { signal: mapSignalRow(existing), inserted: false };
  }

  const id = `sig_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const now = input.detectedAt || new Date().toISOString();
  const skills = Array.from(
    new Set((input.skillsInferred || []).map((s) => clampStr(s, 60)).filter(Boolean))
  ).slice(0, 20);

  db.prepare(`
    INSERT INTO company_signals (
      id, company_id, signal_type, classification, title, summary, evidence_quote,
      skills_inferred_json, source_name, source_url, detected_at,
      reliability_score, relevance_score, admin_status, dedup_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `).run(
    id,
    input.companyId,
    input.signalType,
    input.classification,
    cleanTitle,
    cleanSummary,
    clampStr(input.evidenceQuote || '', 600),
    JSON.stringify(skills),
    clampStr(input.sourceName || 'Public Source', 120),
    cleanUrl,
    now,
    Math.min(100, Math.max(0, Math.round(input.reliabilityScore))),
    Math.min(100, Math.max(0, Math.round(input.relevanceScore))),
    dedupHash
  );

  const row = db.prepare('SELECT * FROM company_signals WHERE id = ?').get(id) as any;
  return { signal: mapSignalRow(row), inserted: true };
}

function mapSignalRow(r: any): CompanySignalRecord {
  return {
    id: r.id,
    companyId: r.company_id,
    companyName: r.company_name,
    companyCountry: r.company_country,
    companySector: r.company_sector,
    signalType: r.signal_type,
    classification: r.classification,
    title: r.title,
    summary: r.summary,
    evidenceQuote: r.evidence_quote || '',
    skillsInferred: safeJsonParse<string[]>(r.skills_inferred_json, []),
    sourceName: r.source_name,
    sourceUrl: r.source_url || '',
    detectedAt: r.detected_at,
    reliabilityScore: Number(r.reliability_score || 50),
    relevanceScore: Number(r.relevance_score || 50),
    adminStatus: r.admin_status || 'pending',
    adminNote: r.admin_note || '',
  };
}

export function listSignals(filters?: {
  companyId?: string;
  includeRejected?: boolean;
  limit?: number;
}): CompanySignalRecord[] {
  const db = getEngineDb();
  const clauses: string[] = [];
  const params: any[] = [];
  if (filters?.companyId) {
    clauses.push('cs.company_id = ?');
    params.push(filters.companyId);
  }
  if (!filters?.includeRejected) {
    clauses.push("cs.admin_status != 'rejected'");
  }
  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(200, Math.max(1, filters?.limit || 80));
  const rows = db
    .prepare(`
      SELECT cs.*, c.official_name as company_name, c.country as company_country, c.sector as company_sector
      FROM company_signals cs
      JOIN companies c ON c.id = cs.company_id
      ${whereSql}
      ORDER BY cs.detected_at DESC
      LIMIT ?
    `)
    .all(...params, limit) as any[];
  return rows.map(mapSignalRow);
}

export function reviewSignalAdmin(
  signalId: string,
  status: AdminReviewStatus,
  adminNote = '',
  classification?: NeedClassification
): CompanySignalRecord | null {
  const db = getEngineDb();
  db.prepare(`
    UPDATE company_signals
    SET admin_status = ?,
        admin_note = ?,
        classification = COALESCE(?, classification)
    WHERE id = ?
  `).run(status, clampStr(adminNote, 500), classification || null, signalId);
  const row = db
    .prepare(`
      SELECT cs.*, c.official_name as company_name, c.country as company_country, c.sector as company_sector
      FROM company_signals cs
      JOIN companies c ON c.id = cs.company_id
      WHERE cs.id = ?
    `)
    .get(signalId) as any;
  return row ? mapSignalRow(row) : null;
}

// -----------------------------------------------------------------------------
// Career Jobs & Changes
// -----------------------------------------------------------------------------
export function listCompanyCareerJobs(companyId: string, includeRemoved = false): CareerJobRecord[] {
  const db = getEngineDb();
  const whereStatus = includeRemoved ? '' : "AND status = 'active'";
  const rows = db
    .prepare(`SELECT * FROM career_jobs WHERE company_id = ? ${whereStatus} ORDER BY last_seen_at DESC LIMIT 200`)
    .all(companyId) as any[];
  return rows.map((r) => ({
    id: r.id,
    companyId: r.company_id,
    externalId: r.external_id,
    title: r.title,
    department: r.department || '',
    location: r.location || '',
    country: r.country || '',
    workMode: (r.work_mode || 'Hybrid') as CareerJobRecord['workMode'],
    contractType: r.contract_type || 'Full-time',
    skills: safeJsonParse<string[]>(r.skills_json, []),
    url: r.url || '',
    atsSource: r.ats_source,
    contentHash: r.content_hash,
    status: r.status,
    applicationDeadline: r.application_deadline || '',
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
    removedAt: r.removed_at || null,
  }));
}

export function listAllActiveCareerJobs(limit = 150): Array<CareerJobRecord & { companyName: string; companySector: string }> {
  const db = getEngineDb();
  const rows = db
    .prepare(`
      SELECT cj.*, c.official_name as company_name, c.sector as company_sector
      FROM career_jobs cj
      JOIN companies c ON c.id = cj.company_id
      WHERE cj.status = 'active'
      ORDER BY cj.first_seen_at DESC
      LIMIT ?
    `)
    .all(Math.min(300, Math.max(1, limit))) as any[];
  return rows.map((r) => ({
    id: r.id,
    companyId: r.company_id,
    companyName: r.company_name,
    companySector: r.company_sector || '',
    externalId: r.external_id,
    title: r.title,
    department: r.department || '',
    location: r.location || '',
    country: r.country || '',
    workMode: (r.work_mode || 'Hybrid') as CareerJobRecord['workMode'],
    contractType: r.contract_type || 'Full-time',
    skills: safeJsonParse<string[]>(r.skills_json, []),
    url: r.url || '',
    atsSource: r.ats_source,
    contentHash: r.content_hash,
    status: r.status,
    applicationDeadline: r.application_deadline || '',
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
    removedAt: r.removed_at || null,
  }));
}

export function listCompanyCareerChanges(companyId: string, limit = 50): CareerChangeRecord[] {
  const db = getEngineDb();
  const rows = db
    .prepare('SELECT * FROM career_changes WHERE company_id = ? ORDER BY detected_at DESC LIMIT ?')
    .all(companyId, Math.min(200, Math.max(1, limit))) as any[];
  return rows.map((r) => ({
    id: r.id,
    companyId: r.company_id,
    careerJobId: r.career_job_id,
    changeType: r.change_type,
    jobTitle: r.job_title,
    details: safeJsonParse(r.details_json, {}),
    detectedAt: r.detected_at,
  }));
}

// -----------------------------------------------------------------------------
// HR Contacts CRUD & Verification
// -----------------------------------------------------------------------------
export function upsertHrContact(input: {
  companyId: string;
  fullName: string;
  roleTitle: string;
  department?: string;
  roleCategory?: string;
  publicProfileUrl?: string;
  publicChannel?: string;
  publicEmail?: string;
  emailDomainVerified?: boolean;
  mxVerified?: boolean;
  sourceName: string;
  sourceUrl?: string;
  confidenceLevel: ContactConfidenceLevel;
  confidenceScore: number;
  verificationNote?: string;
}): { contact: HrContactRecord; inserted: boolean } {
  const db = getEngineDb();
  const cleanName = clampStr(input.fullName, 120);
  const cleanRole = clampStr(input.roleTitle, 140);
  if (!cleanName || !cleanRole) {
    throw new Error('Contact fullName and roleTitle are required.');
  }
  const dedupKey = `${input.companyId}::${cleanName.toLowerCase()}::${cleanRole.toLowerCase()}`;
  const now = new Date().toISOString();
  const profileUrl = sanitizeHttpUrl(input.publicProfileUrl);
  const srcUrl = sanitizeHttpUrl(input.sourceUrl);
  const cleanPublicEmail =
    typeof input.publicEmail === 'string' &&
    /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(input.publicEmail.trim())
      ? input.publicEmail.trim().toLowerCase().slice(0, 160)
      : '';

  const existing = db.prepare('SELECT * FROM hr_contacts WHERE dedup_key = ?').get(dedupKey) as any;
  if (existing) {
    db.prepare(`
      UPDATE hr_contacts SET
        department = COALESCE(NULLIF(?, ''), department),
        public_profile_url = COALESCE(NULLIF(?, ''), public_profile_url),
        public_channel = COALESCE(NULLIF(?, ''), public_channel),
        public_email = COALESCE(NULLIF(?, ''), public_email),
        email_domain_verified = ?,
        mx_verified = ?,
        source_name = ?,
        source_url = COALESCE(NULLIF(?, ''), source_url),
        verified_at = ?,
        confidence_level = ?,
        confidence_score = ?,
        verification_note = ?
      WHERE id = ?
    `).run(
      clampStr(input.department || '', 100),
      profileUrl,
      clampStr(input.publicChannel || '', 120),
      cleanPublicEmail,
      input.emailDomainVerified ? 1 : 0,
      input.mxVerified ? 1 : 0,
      clampStr(input.sourceName, 120),
      srcUrl,
      now,
      input.confidenceLevel,
      Math.min(100, Math.max(0, Math.round(input.confidenceScore))),
      clampStr(input.verificationNote || '', 400),
      existing.id
    );
    const updated = db.prepare('SELECT * FROM hr_contacts WHERE id = ?').get(existing.id) as any;
    return { contact: mapContactRow(updated), inserted: false };
  }

  const id = `cnt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  db.prepare(`
    INSERT INTO hr_contacts (
      id, company_id, full_name, role_title, department, role_category,
      public_profile_url, public_channel, public_email, email_domain_verified, mx_verified,
      source_name, source_url, verified_at, confidence_level, confidence_score,
      verification_note, admin_status, dedup_key
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `).run(
    id,
    input.companyId,
    cleanName,
    cleanRole,
    clampStr(input.department || '', 100),
    clampStr(input.roleCategory || 'Other', 80),
    profileUrl,
    clampStr(input.publicChannel || 'Public Profile', 120),
    cleanPublicEmail,
    input.emailDomainVerified ? 1 : 0,
    input.mxVerified ? 1 : 0,
    clampStr(input.sourceName, 120),
    srcUrl,
    now,
    input.confidenceLevel,
    Math.min(100, Math.max(0, Math.round(input.confidenceScore))),
    clampStr(input.verificationNote || '', 400),
    dedupKey
  );
  const created = db.prepare('SELECT * FROM hr_contacts WHERE id = ?').get(id) as any;
  return { contact: mapContactRow(created), inserted: true };
}

function mapContactRow(r: any): HrContactRecord {
  return {
    id: r.id,
    companyId: r.company_id,
    companyName: r.company_name,
    fullName: r.full_name,
    roleTitle: r.role_title,
    department: r.department || '',
    roleCategory: r.role_category || 'Other',
    publicProfileUrl: r.public_profile_url || '',
    publicChannel: r.public_channel || '',
    publicEmail: r.public_email || '',
    emailDomainVerified: Boolean(r.email_domain_verified),
    mxVerified: Boolean(r.mx_verified),
    sourceName: r.source_name,
    sourceUrl: r.source_url || '',
    verifiedAt: r.verified_at,
    confidenceLevel: (r.confidence_level || 'unverified') as ContactConfidenceLevel,
    confidenceScore: Number(r.confidence_score || 40),
    verificationNote: r.verification_note || '',
    adminStatus: (r.admin_status || 'pending') as AdminReviewStatus,
  };
}

export function listHrContacts(filters?: {
  companyId?: string;
  includeRejected?: boolean;
  limit?: number;
}): HrContactRecord[] {
  const db = getEngineDb();
  const clauses: string[] = [];
  const params: any[] = [];
  if (filters?.companyId) {
    clauses.push('hc.company_id = ?');
    params.push(filters.companyId);
  }
  if (!filters?.includeRejected) {
    clauses.push("hc.admin_status != 'rejected'");
  }
  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(200, Math.max(1, filters?.limit || 80));
  const rows = db
    .prepare(`
      SELECT hc.*, c.official_name as company_name
      FROM hr_contacts hc
      JOIN companies c ON c.id = hc.company_id
      ${whereSql}
      ORDER BY hc.confidence_score DESC, hc.verified_at DESC
      LIMIT ?
    `)
    .all(...params, limit) as any[];
  return rows.map(mapContactRow);
}

export function reviewHrContactAdmin(
  contactId: string,
  adminStatus: AdminReviewStatus,
  confidenceLevel?: ContactConfidenceLevel
): HrContactRecord | null {
  const db = getEngineDb();
  db.prepare(`
    UPDATE hr_contacts
    SET admin_status = ?,
        confidence_level = COALESCE(?, confidence_level)
    WHERE id = ?
  `).run(adminStatus, confidenceLevel || null, contactId);
  const row = db
    .prepare(`
      SELECT hc.*, c.official_name as company_name
      FROM hr_contacts hc
      JOIN companies c ON c.id = hc.company_id
      WHERE hc.id = ?
    `)
    .get(contactId) as any;
  return row ? mapContactRow(row) : null;
}

// -----------------------------------------------------------------------------
// Background Task Queue (Deduplicated, Retried, Persistent)
// -----------------------------------------------------------------------------
export function enqueueBackgroundJob(params: {
  jobType: BackgroundJobType;
  dedupKey: string;
  payload: Record<string, any>;
  createdBy?: string;
  maxAttempts?: number;
  delaySeconds?: number;
}): { job: BackgroundJobRecord; deduplicated: boolean } {
  const db = getEngineDb();
  const cleanDedup = clampStr(params.dedupKey, 200);
  const existing = db
    .prepare("SELECT * FROM background_jobs WHERE dedup_key = ? AND status IN ('queued', 'running') LIMIT 1")
    .get(cleanDedup) as any;
  if (existing) {
    return { job: mapBgJobRow(existing), deduplicated: true };
  }

  const id = `job_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date();
  const nextRun = new Date(now.getTime() + Math.max(0, params.delaySeconds || 0) * 1000).toISOString();
  db.prepare(`
    INSERT INTO background_jobs (
      id, job_type, dedup_key, payload_json, status, attempts, max_attempts,
      next_run_at, created_by, created_at
    ) VALUES (?, ?, ?, ?, 'queued', 0, ?, ?, ?, ?)
  `).run(
    id,
    params.jobType,
    cleanDedup,
    JSON.stringify(params.payload || {}),
    Math.min(5, Math.max(1, params.maxAttempts || 3)),
    nextRun,
    clampStr(params.createdBy || 'scheduler', 128),
    now.toISOString()
  );
  const created = db.prepare('SELECT * FROM background_jobs WHERE id = ?').get(id) as any;
  return { job: mapBgJobRow(created), deduplicated: false };
}

function mapBgJobRow(r: any): BackgroundJobRecord {
  return {
    id: r.id,
    jobType: r.job_type,
    dedupKey: r.dedup_key,
    payload: safeJsonParse(r.payload_json, {}),
    status: r.status,
    attempts: Number(r.attempts || 0),
    maxAttempts: Number(r.max_attempts || 3),
    nextRunAt: r.next_run_at,
    startedAt: r.started_at || null,
    finishedAt: r.finished_at || null,
    result: safeJsonParse(r.result_json, null),
    errorMessage: r.error_message || null,
    createdBy: r.created_by || 'scheduler',
    createdAt: r.created_at,
  };
}

export function listBackgroundJobs(limit = 60): BackgroundJobRecord[] {
  const db = getEngineDb();
  const rows = db
    .prepare('SELECT * FROM background_jobs ORDER BY created_at DESC LIMIT ?')
    .all(Math.min(200, Math.max(1, limit))) as any[];
  return rows.map(mapBgJobRow);
}

export function claimNextDueJob(): BackgroundJobRecord | null {
  const db = getEngineDb();
  const now = new Date().toISOString();
  const row = db
    .prepare(`
      SELECT * FROM background_jobs
      WHERE status = 'queued' AND next_run_at <= ?
      ORDER BY next_run_at ASC
      LIMIT 1
    `)
    .get(now) as any;
  if (!row) return null;

  const res = db
    .prepare(`
      UPDATE background_jobs
      SET status = 'running', attempts = attempts + 1, started_at = ?
      WHERE id = ? AND status = 'queued'
    `)
    .run(now, row.id);
  if (res.changes === 0) return null;

  const claimed = db.prepare('SELECT * FROM background_jobs WHERE id = ?').get(row.id) as any;
  return claimed ? mapBgJobRow(claimed) : null;
}

export function getNextQueuedPacedDispatchTime(): string | null {
  const db = getEngineDb();
  const row = db
    .prepare(`
      SELECT MIN(next_run_at) AS next_at
      FROM background_jobs
      WHERE status = 'queued' AND job_type = 'dispatch_campaign_application'
    `)
    .get() as { next_at?: string | null } | undefined;
  return row?.next_at ? String(row.next_at) : null;
}

export function claimNextDuePacedDispatchJob(userId?: string): BackgroundJobRecord | null {
  const db = getEngineDb();
  const now = new Date().toISOString();
  const rows = db
    .prepare(`
      SELECT * FROM background_jobs
      WHERE status = 'queued' AND job_type = 'dispatch_campaign_application' AND next_run_at <= ?
      ORDER BY next_run_at ASC
      LIMIT 20
    `)
    .all(now) as any[];

  const cleanUid = String(userId || '').trim();
  const candidate = cleanUid
    ? rows.find((r) => {
        const payload = safeJsonParse<Record<string, any>>(r.payload_json, {});
        return String(payload?.userId || '').trim() === cleanUid;
      })
    : rows[0];

  if (!candidate) return null;

  const res = db
    .prepare(`
      UPDATE background_jobs
      SET status = 'running', attempts = attempts + 1, started_at = ?
      WHERE id = ? AND status = 'queued'
    `)
    .run(now, candidate.id);
  if (res.changes === 0) return null;

  const claimed = db.prepare('SELECT * FROM background_jobs WHERE id = ?').get(candidate.id) as any;
  return claimed ? mapBgJobRow(claimed) : null;
}

export function completeBackgroundJob(jobId: string, result: Record<string, any>): void {
  const db = getEngineDb();
  db.prepare(`
    UPDATE background_jobs
    SET status = 'completed', finished_at = ?, result_json = ?, error_message = NULL
    WHERE id = ?
  `).run(new Date().toISOString(), JSON.stringify(result).slice(0, 8000), jobId);
}

export function recoverStaleRunningJobs(staleAfterMinutes = 25): {
  requeued: number;
  failed: number;
} {
  const db = getEngineDb();
  const cutoffIso = new Date(Date.now() - Math.max(5, staleAfterMinutes) * 60_000).toISOString();
  const staleRows = db
    .prepare(`
      SELECT * FROM background_jobs
      WHERE status = 'running' AND started_at IS NOT NULL AND started_at <= ?
    `)
    .all(cutoffIso) as any[];

  let requeued = 0;
  let failed = 0;
  const nowIso = new Date().toISOString();

  for (const row of staleRows) {
    const attempts = Number(row.attempts || 0);
    const maxAttempts = Number(row.max_attempts || 3);
    if (attempts < maxAttempts) {
      db.prepare(`
        UPDATE background_jobs
        SET status = 'queued', next_run_at = ?, error_message = ?
        WHERE id = ? AND status = 'running'
      `).run(nowIso, 'Reprise automatique après interruption précédente (limite de temps Hostinger).', row.id);
      requeued++;
    } else {
      db.prepare(`
        UPDATE background_jobs
        SET status = 'failed', finished_at = ?, error_message = ?
        WHERE id = ? AND status = 'running'
      `).run(nowIso, 'Interruption répétée dépassant le nombre maximal de tentatives.', row.id);
      failed++;
    }
  }

  return { requeued, failed };
}

export function countQueuedBackgroundJobs(): number {
  const db = getEngineDb();
  const row = db
    .prepare("SELECT COUNT(*) as c FROM background_jobs WHERE status = 'queued'")
    .get() as any;
  return Number(row?.c || 0);
}

export function closeEngineDb(): void {
  if (!dbInstance) return;
  try {
    dbInstance.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // ignore checkpoint errors during shutdown
  }
  try {
    dbInstance.close();
  } catch {
    // ignore close errors
  }
  dbInstance = null;
}

export function failBackgroundJob(job: BackgroundJobRecord, errorMessage: string): void {
  const db = getEngineDb();
  const now = Date.now();
  const cleanErr = clampStr(errorMessage, 1000);
  if (job.attempts < job.maxAttempts) {
    // Exponential backoff: 30s, 120s, 480s
    const backoffMs = 30_000 * Math.pow(4, Math.max(0, job.attempts - 1));
    db.prepare(`
      UPDATE background_jobs
      SET status = 'queued', next_run_at = ?, error_message = ?
      WHERE id = ?
    `).run(new Date(now + backoffMs).toISOString(), cleanErr, job.id);
  } else {
    db.prepare(`
      UPDATE background_jobs
      SET status = 'failed', finished_at = ?, error_message = ?
      WHERE id = ?
    `).run(new Date(now).toISOString(), cleanErr, job.id);
  }
}

export function retryFailedJob(jobId: string): BackgroundJobRecord | null {
  const db = getEngineDb();
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE background_jobs
    SET status = 'queued', attempts = 0, next_run_at = ?, error_message = NULL, finished_at = NULL
    WHERE id = ? AND status IN ('failed', 'cancelled')
  `).run(now, jobId);
  const row = db.prepare('SELECT * FROM background_jobs WHERE id = ?').get(jobId) as any;
  return row ? mapBgJobRow(row) : null;
}

// -----------------------------------------------------------------------------
// Candidate Subscriptions & Personalized Notifications
// -----------------------------------------------------------------------------
export function upsertCandidateSubscription(input: {
  uid: string;
  email: string;
  profile: Record<string, any>;
  preferredCountries: string[];
  preferredSectors: string[];
  frequency: 'instant' | 'daily' | 'weekly';
  channels: { inApp: boolean; email: boolean; push: boolean };
  enabled: boolean;
}): CandidateSubscriptionRecord {
  const db = getEngineDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO candidate_subscriptions (
      uid, email, profile_json, preferred_countries_json, preferred_sectors_json,
      frequency, channels_json, enabled, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET
      email = excluded.email,
      profile_json = excluded.profile_json,
      preferred_countries_json = excluded.preferred_countries_json,
      preferred_sectors_json = excluded.preferred_sectors_json,
      frequency = excluded.frequency,
      channels_json = excluded.channels_json,
      enabled = excluded.enabled,
      updated_at = excluded.updated_at
  `).run(
    clampStr(input.uid, 128),
    clampStr(input.email, 200),
    JSON.stringify(input.profile || {}).slice(0, 12000),
    JSON.stringify((input.preferredCountries || []).slice(0, 20)),
    JSON.stringify((input.preferredSectors || []).slice(0, 20)),
    input.frequency || 'instant',
    JSON.stringify({
      inApp: Boolean(input.channels?.inApp ?? true),
      email: Boolean(input.channels?.email ?? false),
      push: Boolean(input.channels?.push ?? false),
    }),
    input.enabled ? 1 : 0,
    now
  );
  return getCandidateSubscription(input.uid)!;
}

export function getCandidateSubscription(uid: string): CandidateSubscriptionRecord | null {
  const db = getEngineDb();
  const r = db.prepare('SELECT * FROM candidate_subscriptions WHERE uid = ?').get(uid) as any;
  if (!r) return null;
  return {
    uid: r.uid,
    email: r.email || '',
    profile: safeJsonParse(r.profile_json, {}),
    preferredCountries: safeJsonParse(r.preferred_countries_json, []),
    preferredSectors: safeJsonParse(r.preferred_sectors_json, []),
    frequency: (r.frequency || 'instant') as CandidateSubscriptionRecord['frequency'],
    channels: safeJsonParse(r.channels_json, { inApp: true, email: false, push: false }),
    enabled: Boolean(r.enabled),
    updatedAt: r.updated_at,
  };
}

export function listActiveCandidateSubscriptions(): CandidateSubscriptionRecord[] {
  const db = getEngineDb();
  const rows = db.prepare('SELECT * FROM candidate_subscriptions WHERE enabled = 1').all() as any[];
  return rows.map((r) => ({
    uid: r.uid,
    email: r.email || '',
    profile: safeJsonParse(r.profile_json, {}),
    preferredCountries: safeJsonParse(r.preferred_countries_json, []),
    preferredSectors: safeJsonParse(r.preferred_sectors_json, []),
    frequency: (r.frequency || 'instant') as CandidateSubscriptionRecord['frequency'],
    channels: safeJsonParse(r.channels_json, { inApp: true, email: false, push: false }),
    enabled: Boolean(r.enabled),
    updatedAt: r.updated_at,
  }));
}

export function createNotification(input: {
  uid: string;
  type: NotificationRecord['type'];
  title: string;
  body: string;
  companyId?: string;
  companyName?: string;
  classification?: NeedClassification | '';
  matchScore?: number | null;
  evidenceUrl?: string;
  channelStatus: NotificationRecord['channelStatus'];
  dedupKey?: string;
}): { notification: NotificationRecord; created: boolean } {
  const db = getEngineDb();
  if (input.dedupKey) {
    const existing = db
      .prepare('SELECT * FROM notifications WHERE uid = ? AND dedup_key = ? LIMIT 1')
      .get(input.uid, input.dedupKey) as any;
    if (existing) {
      return { notification: mapNotificationRow(existing), created: false };
    }
  }
  const id = `ntf_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO notifications (
      id, uid, type, title, body, company_id, company_name, classification,
      match_score, evidence_url, channel_status_json, read, dedup_key, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id,
    clampStr(input.uid, 128),
    input.type,
    clampStr(input.title, 200),
    clampStr(input.body, 1200),
    clampStr(input.companyId || '', 128),
    clampStr(input.companyName || '', 140),
    input.classification || '',
    input.matchScore !== undefined && input.matchScore !== null ? Math.round(input.matchScore) : null,
    sanitizeHttpUrl(input.evidenceUrl),
    JSON.stringify(input.channelStatus || { inApp: true, emailSent: false, pushReady: false }),
    input.dedupKey ? clampStr(input.dedupKey, 200) : null,
    now
  );
  const row = db.prepare('SELECT * FROM notifications WHERE id = ?').get(id) as any;
  return { notification: mapNotificationRow(row), created: true };
}

function mapNotificationRow(r: any): NotificationRecord {
  return {
    id: r.id,
    uid: r.uid,
    type: r.type,
    title: r.title,
    body: r.body,
    companyId: r.company_id || '',
    companyName: r.company_name || '',
    classification: (r.classification || '') as NotificationRecord['classification'],
    matchScore: r.match_score !== null && r.match_score !== undefined ? Number(r.match_score) : null,
    evidenceUrl: r.evidence_url || '',
    channelStatus: safeJsonParse(r.channel_status_json, {
      inApp: true,
      emailSent: false,
      pushReady: false,
    }),
    read: Boolean(r.read),
    createdAt: r.created_at,
  };
}

export function listUserNotifications(uid: string, limit = 60): NotificationRecord[] {
  const db = getEngineDb();
  const rows = db
    .prepare('SELECT * FROM notifications WHERE uid = ? ORDER BY created_at DESC LIMIT ?')
    .all(uid, Math.min(200, Math.max(1, limit))) as any[];
  return rows.map(mapNotificationRow);
}

export function markNotificationRead(uid: string, notificationId?: string): number {
  const db = getEngineDb();
  if (notificationId) {
    const res = db
      .prepare('UPDATE notifications SET read = 1 WHERE uid = ? AND id = ?')
      .run(uid, notificationId);
    return Number(res.changes || 0);
  }
  const res = db.prepare('UPDATE notifications SET read = 1 WHERE uid = ? AND read = 0').run(uid);
  return Number(res.changes || 0);
}

// -----------------------------------------------------------------------------
// CRM Recruiter Email Sync Events (Real Authorized Gmail Replies)
// -----------------------------------------------------------------------------
export interface CrmEmailSyncEventRecord {
  id: string;
  uid: string;
  applicationId: string;
  company: string;
  gmailMessageId: string;
  sender: string;
  subject: string;
  snippet: string;
  detectedStage: string;
  confidence: 'high' | 'medium';
  reason: string;
  receivedAt: string;
  syncedAt: string;
}

function mapCrmEmailSyncRow(r: any): CrmEmailSyncEventRecord {
  return {
    id: r.id,
    uid: r.uid,
    applicationId: r.application_id,
    company: r.company,
    gmailMessageId: r.gmail_message_id,
    sender: r.sender,
    subject: r.subject || '',
    snippet: r.snippet || '',
    detectedStage: r.detected_stage,
    confidence: r.confidence === 'high' ? 'high' : 'medium',
    reason: r.reason || '',
    receivedAt: r.received_at,
    syncedAt: r.synced_at,
  };
}

export function recordCrmEmailSyncEvent(input: {
  uid: string;
  applicationId: string;
  company: string;
  gmailMessageId: string;
  sender: string;
  subject: string;
  snippet: string;
  detectedStage: string;
  confidence: 'high' | 'medium';
  reason: string;
  receivedAt: string;
}): { event: CrmEmailSyncEventRecord; created: boolean } {
  const db = getEngineDb();
  const cleanMsgId = clampStr(input.gmailMessageId, 200);
  const existing = db
    .prepare('SELECT * FROM crm_email_sync_events WHERE uid = ? AND gmail_message_id = ?')
    .get(input.uid, cleanMsgId) as any;
  if (existing) {
    return { event: mapCrmEmailSyncRow(existing), created: false };
  }

  const now = new Date().toISOString();
  const id = `esync_${crypto.randomBytes(6).toString('hex')}`;
  db.prepare(
    `INSERT INTO crm_email_sync_events (
      id, uid, application_id, company, gmail_message_id, sender, subject,
      snippet, detected_stage, confidence, reason, received_at, synced_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    clampStr(input.uid, 128),
    clampStr(input.applicationId, 128),
    clampStr(input.company, 160),
    cleanMsgId,
    clampStr(input.sender, 240),
    clampStr(input.subject, 300),
    clampStr(input.snippet, 600),
    clampStr(input.detectedStage, 60),
    input.confidence === 'high' ? 'high' : 'medium',
    clampStr(input.reason, 300),
    clampStr(input.receivedAt, 64),
    now
  );

  const createdRow = db.prepare('SELECT * FROM crm_email_sync_events WHERE id = ?').get(id) as any;
  return { event: mapCrmEmailSyncRow(createdRow), created: true };
}

export function listCrmEmailSyncEvents(uid: string, limit = 50): CrmEmailSyncEventRecord[] {
  const db = getEngineDb();
  const rows = db
    .prepare('SELECT * FROM crm_email_sync_events WHERE uid = ? ORDER BY synced_at DESC LIMIT ?')
    .all(uid, Math.min(200, Math.max(1, limit))) as any[];
  return rows.map(mapCrmEmailSyncRow);
}

// -----------------------------------------------------------------------------
// Admin Global Metrics Aggregation
// -----------------------------------------------------------------------------
export function getEngineOverviewMetrics() {
  const db = getEngineDb();
  const scalar = (sql: string) => Number(((db.prepare(sql).get() as any)?.c) || 0);
  const aiToday = getDailyAiUsageSummary();
  return {
    companiesRegistered: scalar('SELECT COUNT(*) as c FROM companies'),
    companiesMonitored: scalar('SELECT COUNT(*) as c FROM companies WHERE monitored = 1'),
    signalsDetected: scalar("SELECT COUNT(*) as c FROM company_signals WHERE admin_status != 'rejected'"),
    unpublishedOpportunities: scalar(
      "SELECT COUNT(*) as c FROM company_signals WHERE classification != 'confirmed_job' AND admin_status != 'rejected'"
    ),
    publishedCareerJobs: scalar("SELECT COUNT(*) as c FROM career_jobs WHERE status = 'active'"),
    careerChangesLogged: scalar('SELECT COUNT(*) as c FROM career_changes'),
    contactsIdentified: scalar("SELECT COUNT(*) as c FROM hr_contacts WHERE admin_status != 'rejected'"),
    contactsVerified: scalar(
      "SELECT COUNT(*) as c FROM hr_contacts WHERE confidence_level = 'confirmed' AND admin_status != 'rejected'"
    ),
    jobsQueued: scalar("SELECT COUNT(*) as c FROM background_jobs WHERE status = 'queued'"),
    jobsRunning: scalar("SELECT COUNT(*) as c FROM background_jobs WHERE status = 'running'"),
    jobsCompleted: scalar("SELECT COUNT(*) as c FROM background_jobs WHERE status = 'completed'"),
    jobsFailed: scalar("SELECT COUNT(*) as c FROM background_jobs WHERE status = 'failed'"),
    notificationsSent: scalar('SELECT COUNT(*) as c FROM notifications'),
    subscribedCandidates: scalar('SELECT COUNT(*) as c FROM candidate_subscriptions WHERE enabled = 1'),
    crmEmailRepliesDetected: scalar('SELECT COUNT(*) as c FROM crm_email_sync_events'),
    applicationsSubmittedCount: scalar("SELECT COUNT(*) as c FROM application_submissions WHERE transmitted = 1 OR delivery_status = 'portal_confirmed_by_user'"),
    aiUsage: aiToday,
    sources: listSourceConfigs(),
  };
}

// -----------------------------------------------------------------------------
// Real Application Submissions & Verifiable Delivery Receipts
// -----------------------------------------------------------------------------
function mapApplicationSubmissionRow(r: any): ApplicationSubmissionRecord {
  return {
    id: r.id,
    userId: r.user_id,
    recruiterId: r.recruiter_id || '',
    candidateName: r.candidate_name || '',
    candidateEmail: r.candidate_email || '',
    applicationId: r.application_id || '',
    companyId: r.company_id || '',
    companyName: r.company_name,
    roleTitle: r.role_title,
    opportunityType:
      r.opportunity_type === 'hidden_opportunity' ? 'hidden_opportunity' : 'published_job',
    classification: (r.classification || '') as NeedClassification | '',
    channel: r.channel as ApplicationSubmissionChannel,
    recipientEmail: r.recipient_email || '',
    recipientName: r.recipient_name || '',
    officialUrl: r.official_url || '',
    subject: r.subject || '',
    coverLetterPreview: r.cover_letter_preview || '',
    coverLetterFull: r.cover_letter_full || r.cover_letter_preview || '',
    cvVersionName: r.cv_version_name || '',
    attachments: safeJsonParse<Array<{ filename: string; contentType: string; sizeBytes: number }>>(
      r.attachments_json,
      []
    ),
    formAnswers: safeJsonParse<StoredFormQuestionAnswer[]>(r.form_answers_json, []),
    explicitAuthorization: Boolean(r.explicit_authorization),
    authorizationTimestamp: r.authorization_timestamp,
    transmitted: Boolean(r.transmitted),
    deliveryStatus: r.delivery_status as ApplicationDeliveryStatus,
    providerMessageId: r.provider_message_id || '',
    portalConfirmedAt: r.portal_confirmed_at || null,
    portalReference: r.portal_reference || '',
    employerStatus: (r.employer_status || 'received') as EmployerApplicationStatus,
    employerReply: r.employer_reply || '',
    employerRepliedAt: r.employer_replied_at || null,
    openedAt: r.opened_at || null,
    lastOpenedAt: r.last_opened_at || null,
    openCount: Number(r.open_count || 0),
    errorMessage: r.error_message || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function createApplicationSubmission(input: {
  userId: string;
  recruiterId?: string;
  candidateName?: string;
  candidateEmail?: string;
  applicationId?: string;
  companyId?: string;
  companyName: string;
  roleTitle: string;
  opportunityType: 'published_job' | 'hidden_opportunity';
  classification?: NeedClassification | '';
  channel: ApplicationSubmissionChannel;
  recipientEmail?: string;
  recipientName?: string;
  officialUrl?: string;
  subject?: string;
  coverLetterPreview?: string;
  coverLetterFull?: string;
  cvVersionName?: string;
  attachments?: Array<{ filename: string; contentType: string; sizeBytes: number }>;
  attachmentsData?: Array<{ filename: string; contentType: string; base64Content: string }>;
  formAnswers?: StoredFormQuestionAnswer[];
  explicitAuthorization: boolean;
  authorizationTimestamp: string;
  transmitted: boolean;
  deliveryStatus: ApplicationDeliveryStatus;
  providerMessageId?: string;
  trackingToken?: string;
  errorMessage?: string;
  submissionSource?: 'manual' | 'auto_apply';
}): ApplicationSubmissionRecord {
  const db = getEngineDb();
  const id = `sub_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();
  const safeSource = input.submissionSource === 'auto_apply' ? 'auto_apply' : 'manual';
  const safeToken = clampStr(input.trackingToken || '', 96);
  const safeFormAnswers = Array.isArray(input.formAnswers)
    ? input.formAnswers.slice(0, 30).map((a) => ({
        questionId: clampStr(a.questionId || '', 120),
        label: clampStr(a.label || '', 260),
        answer: clampStr(a.answer || '', 1600),
        required: Boolean(a.required),
        source: clampStr(a.source || '', 40),
      }))
    : [];
  db.prepare(`
    INSERT INTO application_submissions (
      id, user_id, recruiter_id, candidate_name, candidate_email,
      application_id, company_id, company_name, role_title,
      opportunity_type, classification, channel, recipient_email, recipient_name,
      official_url, subject, cover_letter_preview, cover_letter_full, cv_version_name,
      attachments_json, attachments_data_json, form_answers_json,
      explicit_authorization, authorization_timestamp, transmitted, delivery_status,
      provider_message_id, tracking_token, employer_status, error_message, submission_source, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received', ?, ?, ?, ?)
  `).run(
    id,
    clampStr(input.userId, 128),
    clampStr(input.recruiterId || '', 128),
    clampStr(input.candidateName || '', 140),
    clampStr(input.candidateEmail || '', 200),
    clampStr(input.applicationId || '', 128),
    clampStr(input.companyId || '', 128),
    clampStr(input.companyName, 160),
    clampStr(input.roleTitle, 180),
    input.opportunityType,
    input.classification || '',
    input.channel,
    clampStr(input.recipientEmail || '', 200),
    clampStr(input.recipientName || '', 140),
    sanitizeHttpUrl(input.officialUrl),
    clampStr(input.subject || '', 240),
    clampStr(input.coverLetterPreview || '', 1200),
    clampStr(input.coverLetterFull || input.coverLetterPreview || '', 10_000),
    clampStr(input.cvVersionName || '', 160),
    JSON.stringify((input.attachments || []).slice(0, 5)),
    JSON.stringify((input.attachmentsData || []).slice(0, 3)),
    JSON.stringify(safeFormAnswers),
    input.explicitAuthorization ? 1 : 0,
    clampStr(input.authorizationTimestamp, 64),
    input.transmitted ? 1 : 0,
    input.deliveryStatus,
    clampStr(input.providerMessageId || '', 160),
    safeToken,
    clampStr(input.errorMessage || '', 500),
    safeSource,
    now,
    now
  );
  const row = db.prepare('SELECT * FROM application_submissions WHERE id = ?').get(id) as any;
  return mapApplicationSubmissionRow(row);
}

export function getApplicationSubmissionById(
  submissionId: string,
  userId: string
): ApplicationSubmissionRecord | null {
  const db = getEngineDb();
  const row = db
    .prepare('SELECT * FROM application_submissions WHERE id = ? AND user_id = ?')
    .get(submissionId, userId) as any;
  return row ? mapApplicationSubmissionRow(row) : null;
}

export function listUserApplicationSubmissions(
  userId: string,
  limit = 60
): ApplicationSubmissionRecord[] {
  const db = getEngineDb();
  const rows = db
    .prepare('SELECT * FROM application_submissions WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(userId, Math.min(200, Math.max(1, limit))) as any[];
  return rows.map(mapApplicationSubmissionRow);
}

export function listEmployerReceivedApplications(
  recruiterId: string,
  limit = 60
): ApplicationSubmissionRecord[] {
  const db = getEngineDb();
  const rows = db
    .prepare(
      "SELECT * FROM application_submissions WHERE recruiter_id = ? AND channel = 'jobfounds_direct' ORDER BY created_at DESC LIMIT ?"
    )
    .all(recruiterId, Math.min(200, Math.max(1, limit))) as any[];
  return rows.map(mapApplicationSubmissionRow);
}

export function getSubmissionAttachmentForActor(params: {
  submissionId: string;
  actorUid: string;
  attachmentIndex: number;
}): { filename: string; contentType: string; buffer: Buffer } | null {
  const db = getEngineDb();
  const row = db
    .prepare('SELECT user_id, recruiter_id, attachments_data_json FROM application_submissions WHERE id = ?')
    .get(params.submissionId) as any;
  if (!row) return null;
  if (row.user_id !== params.actorUid && row.recruiter_id !== params.actorUid) {
    return null;
  }
  const items = safeJsonParse<Array<{ filename: string; contentType: string; base64Content: string }>>(
    row.attachments_data_json,
    []
  );
  const target = items[params.attachmentIndex];
  if (!target || !target.base64Content) return null;
  return {
    filename: target.filename || 'document',
    contentType: target.contentType || 'application/octet-stream',
    buffer: Buffer.from(target.base64Content, 'base64'),
  };
}

export function respondToEmployerApplication(params: {
  submissionId: string;
  recruiterId: string;
  status: EmployerApplicationStatus;
  replyMessage: string;
}): ApplicationSubmissionRecord | null {
  const db = getEngineDb();
  const existing = db
    .prepare(
      "SELECT * FROM application_submissions WHERE id = ? AND recruiter_id = ? AND channel = 'jobfounds_direct'"
    )
    .get(params.submissionId, params.recruiterId) as any;
  if (!existing) return null;
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE application_submissions
    SET employer_status = ?,
        employer_reply = ?,
        employer_replied_at = ?,
        updated_at = ?
    WHERE id = ? AND recruiter_id = ?
  `).run(
    params.status,
    clampStr(params.replyMessage, 4000),
    now,
    now,
    params.submissionId,
    params.recruiterId
  );
  const updated = db
    .prepare('SELECT * FROM application_submissions WHERE id = ?')
    .get(params.submissionId) as any;
  return updated ? mapApplicationSubmissionRow(updated) : null;
}

export function confirmPortalSubmission(params: {
  submissionId: string;
  userId: string;
  portalReference?: string;
}): ApplicationSubmissionRecord | null {
  const db = getEngineDb();
  const existing = getApplicationSubmissionById(params.submissionId, params.userId);
  if (!existing) return null;
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE application_submissions
    SET delivery_status = 'portal_confirmed_by_user',
        transmitted = 1,
        portal_confirmed_at = ?,
        portal_reference = ?,
        updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(now, clampStr(params.portalReference || '', 140), now, params.submissionId, params.userId);

  // Sync any campaign opportunity linked to this portal submission
  const linkedOpps = db
    .prepare(
      `SELECT co.*, c.name AS campaign_name
       FROM campaign_opportunities co
       LEFT JOIN campaigns c ON c.id = co.campaign_id
       WHERE co.submission_id = ? AND co.user_id = ?`
    )
    .all(params.submissionId, params.userId) as any[];
  const advancedStatuses = new Set(['sent', 'confirmed', 'reply_received', 'interview', 'offer', 'rejected']);
  for (const oppRow of linkedOpps) {
    const opp = mapCampaignOpportunityRow(oppRow);
    const nextStatus: CampaignOpportunityStatus = advancedStatuses.has(opp.status) ? opp.status : 'sent';
    const refNote = params.portalReference
      ? `Soumission portail confirmée (réf. ${clampStr(params.portalReference, 80)})`
      : 'Soumission portail employeur confirmée par le candidat';
    const nextEvents = [
      ...opp.events,
      { at: now, status: nextStatus, note: refNote },
    ].slice(-25);
    db.prepare(
      `UPDATE campaign_opportunities
       SET status = ?, events_json = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(nextStatus, JSON.stringify(nextEvents), now, opp.id, params.userId);
    refreshCampaignStatsFromDb(opp.campaignId, params.userId);
    if (!advancedStatuses.has(opp.status)) {
      logCampaignActivity({
        userId: params.userId,
        campaignId: opp.campaignId,
        campaignName: String(oppRow.campaign_name || ''),
        eventType: 'application_sent',
        title: `Candidature confirmée chez ${existing.companyName}`,
        description: `${existing.roleTitle} — ${refNote}.`,
        metadata: { submissionId: params.submissionId, opportunityId: opp.id, channel: 'official_portal' },
      });
    }
  }

  return getApplicationSubmissionById(params.submissionId, params.userId);
}

// -----------------------------------------------------------------------------
// SQLite Automated Backup & Rotation (Hostinger Production Reliability)
// -----------------------------------------------------------------------------
export interface EngineDbBackupInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

export function getEngineBackupDir(): string {
  return path.join(resolveEngineDataDir(), 'backups');
}

export function listEngineDbBackups(): EngineDbBackupInfo[] {
  const backupDir = getEngineBackupDir();
  if (!fs.existsSync(backupDir)) return [];
  return fs
    .readdirSync(backupDir)
    .filter((f) => f.endsWith('.sqlite') && f.startsWith('jobfounds-'))
    .map((filename) => {
      const fullPath = path.join(backupDir, filename);
      const stat = fs.statSync(fullPath);
      return {
        filename,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function createEngineDbBackup(reason = 'scheduled', keepLatest = 7): EngineDbBackupInfo {
  const db = getEngineDb();
  const backupDir = getEngineBackupDir();
  fs.mkdirSync(backupDir, { recursive: true });
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // Non-fatal if another reader holds WAL
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeReason = reason.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'backup';
  const filename = `jobfounds-${stamp}-${safeReason}.sqlite`;
  const targetPath = path.join(backupDir, filename);
  fs.copyFileSync(getEngineDbPath(), targetPath);

  // Rotate older backups to bound disk usage
  const all = listEngineDbBackups();
  for (const stale of all.slice(Math.max(1, keepLatest))) {
    try {
      fs.unlinkSync(path.join(backupDir, stale.filename));
    } catch {
      // ignore cleanup error
    }
  }
  const stat = fs.statSync(targetPath);
  return {
    filename,
    sizeBytes: stat.size,
    createdAt: stat.mtime.toISOString(),
  };
}

export function ensureDailyEngineDbBackup(keepLatest = 7): EngineDbBackupInfo | null {
  try {
    const existing = listEngineDbBackups();
    const newest = existing[0];
    if (newest) {
      const ageMs = Date.now() - Date.parse(newest.createdAt);
      if (Number.isFinite(ageMs) && ageMs < 24 * 60 * 60_000) {
        return null;
      }
    }
    return createEngineDbBackup('daily_auto', keepLatest);
  } catch {
    return null;
  }
}

// =============================================================================
// AUTHENTICATION ACCOUNTS & 5-DIGIT EMAIL VERIFICATION CODE STORAGE
// =============================================================================

export type UserModerationStatus = 'approved' | 'pending' | 'rejected' | 'suspended';

export interface AuthUserRecord {
  uid: string;
  email: string;
  fullName: string;
  passwordHash: string;
  passwordSalt: string;
  emailVerified: boolean;
  verifiedAt: string | null;
  accountRole: 'candidate' | 'recruiter';
  isAdmin: boolean;
  moderationStatus: UserModerationStatus;
  moderationNote: string;
  moderatedBy: string;
  moderatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type VerificationCodePurpose = 'verify_email' | 'reset_password';

export interface EmailVerificationCodeRecord {
  id: string;
  userId: string;
  email: string;
  purpose: VerificationCodePurpose;
  codeHash: string;
  codeSalt: string;
  expiresAt: string;
  attempts: number;
  maxAttempts: number;
  consumedAt: string | null;
  createdAt: string;
}

export interface UserWorkspaceRecord {
  uid: string;
  profile: Record<string, any> | null;
  cvs: Array<Record<string, any>>;
  applications: Array<Record<string, any>>;
  watchlist: Array<Record<string, any>>;
  accountRole: 'candidate' | 'recruiter';
  lang: string;
  discoverable: boolean;
  gdprConsent: boolean;
  companyName: string;
  companyWebsite: string;
  updatedAt: string;
}

function mapAuthUserRow(row: Record<string, any>): AuthUserRecord {
  const rawMod = String(row.moderation_status || 'approved');
  const moderationStatus: UserModerationStatus =
    rawMod === 'pending' || rawMod === 'rejected' || rawMod === 'suspended' ? rawMod : 'approved';
  return {
    uid: String(row.uid),
    email: String(row.email),
    fullName: String(row.full_name || ''),
    passwordHash: String(row.password_hash || ''),
    passwordSalt: String(row.password_salt || ''),
    emailVerified: Boolean(row.email_verified),
    verifiedAt: row.verified_at ? String(row.verified_at) : null,
    accountRole: row.account_role === 'recruiter' ? 'recruiter' : 'candidate',
    isAdmin: Boolean(row.is_admin),
    moderationStatus,
    moderationNote: String(row.moderation_note || ''),
    moderatedBy: String(row.moderated_by || ''),
    moderatedAt: row.moderated_at ? String(row.moderated_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapVerificationCodeRow(row: Record<string, any>): EmailVerificationCodeRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    email: String(row.email),
    purpose: row.purpose === 'reset_password' ? 'reset_password' : 'verify_email',
    codeHash: String(row.code_hash),
    codeSalt: String(row.code_salt),
    expiresAt: String(row.expires_at),
    attempts: Number(row.attempts || 0),
    maxAttempts: Number(row.max_attempts || 5),
    consumedAt: row.consumed_at ? String(row.consumed_at) : null,
    createdAt: String(row.created_at),
  };
}

export function getAuthUserByEmail(email: string): AuthUserRecord | null {
  const db = getEngineDb();
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  const row = db
    .prepare('SELECT * FROM auth_users WHERE email = ? LIMIT 1')
    .get(normalized) as Record<string, any> | undefined;
  return row ? mapAuthUserRow(row) : null;
}

export function getAuthUserByUid(uid: string): AuthUserRecord | null {
  const db = getEngineDb();
  const cleanUid = uid.trim();
  if (!cleanUid) return null;
  const row = db
    .prepare('SELECT * FROM auth_users WHERE uid = ? LIMIT 1')
    .get(cleanUid) as Record<string, any> | undefined;
  return row ? mapAuthUserRow(row) : null;
}

export function createAuthUserRecord(input: {
  email: string;
  fullName: string;
  passwordHash: string;
  passwordSalt: string;
  accountRole?: 'candidate' | 'recruiter';
}): AuthUserRecord {
  const db = getEngineDb();
  const now = new Date().toISOString();
  const uid = `jf_${crypto.randomBytes(12).toString('hex')}`;
  const email = input.email.trim().toLowerCase();
  const fullName = clampStr(input.fullName, 120) || email.split('@')[0];
  const accountRole = input.accountRole === 'recruiter' ? 'recruiter' : 'candidate';

  db.prepare(
    `INSERT INTO auth_users (
      uid, email, full_name, password_hash, password_salt,
      email_verified, verified_at, account_role, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?, ?)`
  ).run(uid, email, fullName, input.passwordHash, input.passwordSalt, accountRole, now, now);

  return getAuthUserByUid(uid)!;
}

export function markAuthUserEmailVerified(uid: string): AuthUserRecord | null {
  const db = getEngineDb();
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE auth_users SET email_verified = 1, verified_at = ?, updated_at = ? WHERE uid = ?'
  ).run(now, now, uid);
  return getAuthUserByUid(uid);
}

export function updateAuthUserPassword(
  uid: string,
  passwordHash: string,
  passwordSalt: string
): AuthUserRecord | null {
  const db = getEngineDb();
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE auth_users
     SET password_hash = ?, password_salt = ?, email_verified = 1,
         verified_at = COALESCE(verified_at, ?), updated_at = ?
     WHERE uid = ?`
  ).run(passwordHash, passwordSalt, now, now, uid);
  return getAuthUserByUid(uid);
}

export function deleteAuthUserByUid(uid: string): void {
  const db = getEngineDb();
  db.prepare('DELETE FROM user_workspace_data WHERE uid = ?').run(uid);
  db.prepare('DELETE FROM auth_users WHERE uid = ?').run(uid);
}

export function createEmailVerificationCodeRecord(input: {
  userId: string;
  email: string;
  purpose?: VerificationCodePurpose;
  codeHash: string;
  codeSalt: string;
  expiresAt: string;
  maxAttempts?: number;
}): EmailVerificationCodeRecord {
  const db = getEngineDb();
  const now = new Date().toISOString();
  const id = `evc_${crypto.randomBytes(10).toString('hex')}`;
  const email = input.email.trim().toLowerCase();
  const purpose: VerificationCodePurpose =
    input.purpose === 'reset_password' ? 'reset_password' : 'verify_email';
  const maxAttempts = Math.max(1, Math.min(10, input.maxAttempts ?? 5));

  // Invalidate any prior unconsumed codes for this user + purpose
  db.prepare(
    'UPDATE email_verification_codes SET consumed_at = ? WHERE user_id = ? AND purpose = ? AND consumed_at IS NULL'
  ).run(now, input.userId, purpose);

  db.prepare(
    `INSERT INTO email_verification_codes (
      id, user_id, email, purpose, code_hash, code_salt, expires_at, attempts, max_attempts, consumed_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?)`
  ).run(id, input.userId, email, purpose, input.codeHash, input.codeSalt, input.expiresAt, maxAttempts, now);

  const row = db
    .prepare('SELECT * FROM email_verification_codes WHERE id = ? LIMIT 1')
    .get(id) as Record<string, any>;
  return mapVerificationCodeRow(row);
}

export function getLatestActiveVerificationCode(
  userId: string,
  purpose: VerificationCodePurpose = 'verify_email'
): EmailVerificationCodeRecord | null {
  const db = getEngineDb();
  const row = db
    .prepare(
      `SELECT * FROM email_verification_codes
       WHERE user_id = ? AND purpose = ? AND consumed_at IS NULL
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(userId, purpose) as Record<string, any> | undefined;
  return row ? mapVerificationCodeRow(row) : null;
}

export function getLatestVerificationCodeAny(
  userId: string,
  purpose: VerificationCodePurpose = 'verify_email'
): EmailVerificationCodeRecord | null {
  const db = getEngineDb();
  const row = db
    .prepare(
      `SELECT * FROM email_verification_codes
       WHERE user_id = ? AND purpose = ?
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(userId, purpose) as Record<string, any> | undefined;
  return row ? mapVerificationCodeRow(row) : null;
}

export function incrementVerificationCodeAttempts(codeId: string): number {
  const db = getEngineDb();
  db.prepare(
    'UPDATE email_verification_codes SET attempts = attempts + 1 WHERE id = ?'
  ).run(codeId);
  const row = db
    .prepare('SELECT attempts FROM email_verification_codes WHERE id = ? LIMIT 1')
    .get(codeId) as { attempts?: number } | undefined;
  return Number(row?.attempts || 0);
}

export function consumeVerificationCode(codeId: string): void {
  const db = getEngineDb();
  const now = new Date().toISOString();
  db.prepare('UPDATE email_verification_codes SET consumed_at = ? WHERE id = ?').run(now, codeId);
}

export function getUserWorkspaceData(uid: string): UserWorkspaceRecord | null {
  const db = getEngineDb();
  const cleanUid = uid.trim();
  if (!cleanUid) return null;
  const row = db
    .prepare('SELECT * FROM user_workspace_data WHERE uid = ? LIMIT 1')
    .get(cleanUid) as Record<string, any> | undefined;
  if (!row) return null;
  const parsedProfile = safeJsonParse<Record<string, any> | null>(row.profile_json, null);
  return {
    uid: String(row.uid),
    profile: parsedProfile && Object.keys(parsedProfile).length > 0 ? parsedProfile : null,
    cvs: safeJsonParse<Array<Record<string, any>>>(row.cvs_json, []),
    applications: safeJsonParse<Array<Record<string, any>>>(row.applications_json, []),
    watchlist: safeJsonParse<Array<Record<string, any>>>(row.watchlist_json, []),
    accountRole: row.account_role === 'recruiter' ? 'recruiter' : 'candidate',
    lang: String(row.lang || 'en'),
    discoverable: Boolean(row.discoverable),
    gdprConsent: row.gdpr_consent !== 0,
    companyName: String(row.company_name || ''),
    companyWebsite: String(row.company_website || ''),
    updatedAt: String(row.updated_at),
  };
}

export function upsertUserWorkspaceData(
  uid: string,
  patch: Partial<{
    profile: Record<string, any> | null;
    cvs: Array<Record<string, any>>;
    applications: Array<Record<string, any>>;
    watchlist: Array<Record<string, any>>;
    accountRole: 'candidate' | 'recruiter';
    lang: string;
    discoverable: boolean;
    gdprConsent: boolean;
    companyName: string;
    companyWebsite: string;
  }>
): UserWorkspaceRecord {
  const db = getEngineDb();
  const existing = getUserWorkspaceData(uid);
  const now = new Date().toISOString();

  const nextProfile = patch.profile !== undefined ? patch.profile : existing?.profile ?? null;
  const nextCvs = Array.isArray(patch.cvs) ? patch.cvs.slice(0, 25) : existing?.cvs ?? [];
  const nextApps = Array.isArray(patch.applications)
    ? patch.applications.slice(0, 200)
    : existing?.applications ?? [];
  const nextWatch = Array.isArray(patch.watchlist)
    ? patch.watchlist.slice(0, 100)
    : existing?.watchlist ?? [];
  const nextRole =
    patch.accountRole === 'recruiter'
      ? 'recruiter'
      : patch.accountRole === 'candidate'
        ? 'candidate'
        : existing?.accountRole ?? 'candidate';
  const allowedLangs = new Set(['fr', 'en', 'es', 'de', 'pt', 'ar']);
  const nextLang =
    typeof patch.lang === 'string' && allowedLangs.has(patch.lang)
      ? patch.lang
      : existing?.lang ?? 'en';
  const nextDiscoverable =
    typeof patch.discoverable === 'boolean' ? patch.discoverable : existing?.discoverable ?? false;
  const nextGdpr =
    typeof patch.gdprConsent === 'boolean' ? patch.gdprConsent : existing?.gdprConsent ?? true;
  const nextCompName =
    typeof patch.companyName === 'string'
      ? clampStr(patch.companyName, 140)
      : existing?.companyName ?? '';
  const nextCompWeb =
    typeof patch.companyWebsite === 'string'
      ? clampStr(patch.companyWebsite, 300)
      : existing?.companyWebsite ?? '';

  db.prepare(
    `INSERT INTO user_workspace_data (
      uid, profile_json, cvs_json, applications_json, watchlist_json,
      account_role, lang, discoverable, gdpr_consent, company_name, company_website, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET
      profile_json = excluded.profile_json,
      cvs_json = excluded.cvs_json,
      applications_json = excluded.applications_json,
      watchlist_json = excluded.watchlist_json,
      account_role = excluded.account_role,
      lang = excluded.lang,
      discoverable = excluded.discoverable,
      gdpr_consent = excluded.gdpr_consent,
      company_name = excluded.company_name,
      company_website = excluded.company_website,
      updated_at = excluded.updated_at`
  ).run(
    uid,
    JSON.stringify(nextProfile || {}),
    JSON.stringify(nextCvs),
    JSON.stringify(nextApps),
    JSON.stringify(nextWatch),
    nextRole,
    nextLang,
    nextDiscoverable ? 1 : 0,
    nextGdpr ? 1 : 0,
    nextCompName,
    nextCompWeb,
    now
  );

  // Keep account_role synced on auth_users if present
  db.prepare('UPDATE auth_users SET account_role = ?, updated_at = ? WHERE uid = ?').run(
    nextRole,
    now,
    uid
  );

  return getUserWorkspaceData(uid)!;
}

export function deleteUserWorkspaceData(uid: string): void {
  const db = getEngineDb();
  db.prepare('DELETE FROM user_workspace_data WHERE uid = ?').run(uid);
}

// =============================================================================
// ADMIN ROLES, FULL USER INSPECTION & PLATFORM MODERATION (SQLite)
// =============================================================================

export interface AdminRoleRecord {
  email: string;
  role: 'SUPER_ADMIN' | 'ADMIN';
  permissions: AdminPermission[];
  source: 'bootstrap' | 'env' | 'database';
  grantedBy: string;
  note: string;
  createdAt: string;
  updatedAt?: string;
  removable: boolean;
  isPrimarySuperAdmin: boolean;
}

export interface AdminPlatformUserSummary {
  uid: string;
  email: string;
  fullName: string;
  provider: 'password' | 'firebase';
  emailVerified: boolean;
  verifiedAt: string | null;
  accountRole: 'candidate' | 'recruiter';
  isAdmin: boolean;
  moderationStatus: UserModerationStatus;
  moderationNote: string;
  moderatedBy: string;
  moderatedAt: string | null;
  lang: string;
  discoverable: boolean;
  gdprConsent: boolean;
  companyName: string;
  companyWebsite: string;
  currentTitle: string;
  originCountry: string;
  preferredCountries: string[];
  skills: string[];
  languages: string[];
  cvsCount: number;
  trackedAppsCount: number;
  watchlistCount: number;
  submittedAppsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminSubmissionView {
  id: string;
  userId: string;
  candidateName: string;
  candidateEmail: string;
  companyName: string;
  roleTitle: string;
  opportunityType: string;
  channel: string;
  recipientEmail: string;
  officialUrl: string;
  deliveryStatus: string;
  transmitted: boolean;
  employerStatus: string;
  attachmentsCount: number;
  adminModerationStatus: 'pending' | 'approved' | 'rejected';
  adminModerationNote: string;
  adminModeratedBy: string;
  adminModeratedAt: string | null;
  createdAt: string;
}

export function getAdminRoleByEmail(
  email: string
): { role: PlatformAdminRole; permissions: AdminPermission[] } | null {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === PRIMARY_SUPER_ADMIN_EMAIL) {
    return { role: 'SUPER_ADMIN', permissions: [...ALL_ADMIN_PERMISSIONS] };
  }
  try {
    const db = getEngineDb();
    const roleRow = db
      .prepare('SELECT email, role, permissions_json FROM admin_roles WHERE email = ? LIMIT 1')
      .get(normalized) as { email?: string; role?: string; permissions_json?: string } | undefined;
    if (roleRow?.email) {
      const role: PlatformAdminRole =
        String(roleRow.role || '').toUpperCase() === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'ADMIN';
      if (role === 'SUPER_ADMIN') {
        return { role: 'SUPER_ADMIN', permissions: [...ALL_ADMIN_PERMISSIONS] };
      }
      const parsed = safeJsonParse<string[]>(roleRow.permissions_json, []);
      const valid = Array.isArray(parsed)
        ? parsed.filter((p): p is AdminPermission =>
            (ALL_ADMIN_PERMISSIONS as string[]).includes(p)
          )
        : [];
      return {
        role: 'ADMIN',
        permissions: valid.length > 0 ? valid : [...DEFAULT_SECONDARY_ADMIN_PERMISSIONS],
      };
    }

    const userRow = db
      .prepare('SELECT is_admin FROM auth_users WHERE email = ? LIMIT 1')
      .get(normalized) as { is_admin?: number } | undefined;
    if (userRow?.is_admin) {
      return { role: 'ADMIN', permissions: [...DEFAULT_SECONDARY_ADMIN_PERMISSIONS] };
    }
    return null;
  } catch {
    return null;
  }
}

export function isEmailInAdminRoles(email: string): boolean {
  return getAdminRoleByEmail(email) !== null;
}

export function listAdminRoleRecords(): AdminRoleRecord[] {
  const db = getEngineDb();
  const map = new Map<string, AdminRoleRecord>();

  map.set(PRIMARY_SUPER_ADMIN_EMAIL, {
    email: PRIMARY_SUPER_ADMIN_EMAIL,
    role: 'SUPER_ADMIN',
    permissions: [...ALL_ADMIN_PERMISSIONS],
    source: 'bootstrap',
    grantedBy: 'system',
    note: 'Super Administrateur principal JOBFOUNDS (non révocable)',
    createdAt: '',
    removable: false,
    isPrimarySuperAdmin: true,
  });

  for (const envEmail of getConfiguredEnvAdminEmails()) {
    if (!map.has(envEmail)) {
      map.set(envEmail, {
        email: envEmail,
        role: 'ADMIN',
        permissions: [...DEFAULT_SECONDARY_ADMIN_PERMISSIONS],
        source: 'env',
        grantedBy: 'ADMIN_EMAILS',
        note: 'Configuré via variable d’environnement',
        createdAt: '',
        removable: false,
        isPrimarySuperAdmin: false,
      });
    }
  }

  const rows = db
    .prepare(
      'SELECT email, role, permissions_json, granted_by, note, created_at, updated_at FROM admin_roles ORDER BY created_at DESC'
    )
    .all() as Array<Record<string, any>>;

  for (const row of rows) {
    const email = String(row.email || '').trim().toLowerCase();
    if (!email) continue;
    if (email === PRIMARY_SUPER_ADMIN_EMAIL) {
      const existing = map.get(email)!;
      existing.createdAt = String(row.created_at || '');
      existing.updatedAt = String(row.updated_at || '');
      continue;
    }
    if (map.has(email)) continue;
    const role: 'SUPER_ADMIN' | 'ADMIN' =
      String(row.role || '').toUpperCase() === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'ADMIN';
    const rawPerms = safeJsonParse<string[]>(row.permissions_json, []);
    const perms =
      role === 'SUPER_ADMIN'
        ? [...ALL_ADMIN_PERMISSIONS]
        : rawPerms.filter((p): p is AdminPermission =>
            (ALL_ADMIN_PERMISSIONS as string[]).includes(p)
          );
    map.set(email, {
      email,
      role,
      permissions: perms.length > 0 ? perms : [...DEFAULT_SECONDARY_ADMIN_PERMISSIONS],
      source: 'database',
      grantedBy: String(row.granted_by || ''),
      note: String(row.note || ''),
      createdAt: String(row.created_at || ''),
      updatedAt: String(row.updated_at || ''),
      removable: email !== PRIMARY_SUPER_ADMIN_EMAIL,
      isPrimarySuperAdmin: false,
    });
  }

  return Array.from(map.values());
}

export function grantAdminRoleByEmail(
  email: string,
  grantedBy: string,
  note = '',
  options?: { role?: 'SUPER_ADMIN' | 'ADMIN'; permissions?: AdminPermission[] }
): AdminRoleRecord {
  const db = getEngineDb();
  const normalized = email.trim().toLowerCase();
  const now = new Date().toISOString();
  const safeNote = clampStr(note, 240);
  const safeBy = clampStr(grantedBy, 200);
  const isPrimary = normalized === PRIMARY_SUPER_ADMIN_EMAIL;
  const role: 'SUPER_ADMIN' | 'ADMIN' = isPrimary
    ? 'SUPER_ADMIN'
    : options?.role === 'SUPER_ADMIN'
      ? 'SUPER_ADMIN'
      : 'ADMIN';
  const sanitizedPerms =
    role === 'SUPER_ADMIN'
      ? [...ALL_ADMIN_PERMISSIONS]
      : Array.isArray(options?.permissions) && options!.permissions.length > 0
        ? options!.permissions.filter((p): p is AdminPermission =>
            (ALL_ADMIN_PERMISSIONS as string[]).includes(p)
          )
        : [...DEFAULT_SECONDARY_ADMIN_PERMISSIONS];

  db.prepare(
    `INSERT INTO admin_roles (email, role, permissions_json, granted_by, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET
       role = excluded.role,
       permissions_json = excluded.permissions_json,
       granted_by = excluded.granted_by,
       note = excluded.note,
       updated_at = excluded.updated_at`
  ).run(normalized, role, JSON.stringify(sanitizedPerms), safeBy, safeNote, now, now);

  // If a password account already exists with this email, mark it admin & verified immediately
  db.prepare(
    `UPDATE auth_users
     SET is_admin = 1,
         email_verified = 1,
         verified_at = COALESCE(verified_at, ?),
         moderation_status = 'approved',
         updated_at = ?
     WHERE email = ?`
  ).run(now, now, normalized);

  return {
    email: normalized,
    role,
    permissions: sanitizedPerms,
    source: isPrimary ? 'bootstrap' : 'database',
    grantedBy: safeBy,
    note: safeNote,
    createdAt: now,
    updatedAt: now,
    removable: !isPrimary,
    isPrimarySuperAdmin: isPrimary,
  };
}

export function revokeAdminRoleByEmail(email: string): { ok: boolean; reason?: string } {
  const normalized = email.trim().toLowerCase();
  if (normalized === PRIMARY_SUPER_ADMIN_EMAIL) {
    return {
      ok: false,
      reason: 'Impossible de retirer les droits du Super Administrateur principal.',
    };
  }
  const db = getEngineDb();
  const now = new Date().toISOString();
  db.prepare('DELETE FROM admin_roles WHERE email = ?').run(normalized);
  db.prepare('UPDATE auth_users SET is_admin = 0, updated_at = ? WHERE email = ?').run(
    now,
    normalized
  );
  return { ok: true };
}

export function upsertAccountDirectoryEntry(input: {
  uid: string;
  email: string;
  fullName?: string;
  provider?: 'firebase' | 'password';
  accountRole?: 'candidate' | 'recruiter';
  lang?: string;
  discoverable?: boolean;
  gdprConsent?: boolean;
  companyName?: string;
  companyWebsite?: string;
  profile?: Record<string, any> | null;
  cvsCount?: number;
  trackedAppsCount?: number;
}): void {
  const email = input.email.trim().toLowerCase();
  if (!email || !email.includes('@')) return;
  const db = getEngineDb();
  const now = new Date().toISOString();
  const existing = db
    .prepare('SELECT * FROM account_directory WHERE email = ? LIMIT 1')
    .get(email) as Record<string, any> | undefined;

  const nextUid = clampStr(input.uid || String(existing?.uid || ''), 128);
  const nextName = clampStr(
    input.fullName || String(existing?.full_name || email.split('@')[0] || 'Membre'),
    120
  );
  const nextProvider =
    input.provider || (existing?.provider === 'password' ? 'password' : 'firebase');
  const nextRole =
    input.accountRole === 'recruiter' || input.accountRole === 'candidate'
      ? input.accountRole
      : existing?.account_role === 'recruiter'
        ? 'recruiter'
        : 'candidate';
  const nextLang = clampStr(input.lang || String(existing?.lang || 'en'), 10) || 'en';
  const nextDiscoverable =
    typeof input.discoverable === 'boolean'
      ? input.discoverable
        ? 1
        : 0
      : Number(existing?.discoverable || 0);
  const nextGdpr =
    typeof input.gdprConsent === 'boolean'
      ? input.gdprConsent
        ? 1
        : 0
      : existing
        ? Number(existing.gdpr_consent ?? 1)
        : 1;
  const nextCompany =
    typeof input.companyName === 'string'
      ? clampStr(input.companyName, 140)
      : String(existing?.company_name || '');
  const nextWebsite =
    typeof input.companyWebsite === 'string'
      ? clampStr(input.companyWebsite, 300)
      : String(existing?.company_website || '');
  const nextProfileJson =
    input.profile !== undefined && input.profile !== null
      ? JSON.stringify(input.profile)
      : String(existing?.profile_json || '{}');
  const nextCvsCount =
    typeof input.cvsCount === 'number'
      ? Math.max(0, Math.round(input.cvsCount))
      : Number(existing?.cvs_count || 0);
  const nextTrackedCount =
    typeof input.trackedAppsCount === 'number'
      ? Math.max(0, Math.round(input.trackedAppsCount))
      : Number(existing?.tracked_apps_count || 0);

  if (!existing) {
    db.prepare(
      `INSERT INTO account_directory (
        email, uid, full_name, provider, account_role, moderation_status, moderation_note,
        moderated_by, moderated_at, lang, discoverable, gdpr_consent, company_name,
        company_website, profile_json, cvs_count, tracked_apps_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'approved', '', '', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      email,
      nextUid,
      nextName,
      nextProvider,
      nextRole,
      nextLang,
      nextDiscoverable,
      nextGdpr,
      nextCompany,
      nextWebsite,
      nextProfileJson,
      nextCvsCount,
      nextTrackedCount,
      now,
      now
    );
  } else {
    // NEVER overwrite moderation_status or moderation_note on user-initiated sync
    db.prepare(
      `UPDATE account_directory
       SET uid = ?,
           full_name = ?,
           provider = ?,
           account_role = ?,
           lang = ?,
           discoverable = ?,
           gdpr_consent = ?,
           company_name = ?,
           company_website = ?,
           profile_json = ?,
           cvs_count = ?,
           tracked_apps_count = ?,
           updated_at = ?
       WHERE email = ?`
    ).run(
      nextUid,
      nextName,
      nextProvider,
      nextRole,
      nextLang,
      nextDiscoverable,
      nextGdpr,
      nextCompany,
      nextWebsite,
      nextProfileJson,
      nextCvsCount,
      nextTrackedCount,
      now,
      email
    );
  }
}

export function getAccountModerationStatus(
  uid: string,
  email: string
): {
  blocked: boolean;
  moderationStatus: UserModerationStatus;
  moderationNote: string;
} {
  const cleanEmail = (email || '').trim().toLowerCase();
  const cleanUid = (uid || '').trim();
  if (cleanEmail === BOOTSTRAP_ADMIN_EMAIL) {
    return { blocked: false, moderationStatus: 'approved', moderationNote: '' };
  }
  const db = getEngineDb();

  // Check password auth_users first
  const authRow = (
    cleanUid
      ? db
          .prepare('SELECT moderation_status, moderation_note FROM auth_users WHERE uid = ? LIMIT 1')
          .get(cleanUid)
      : cleanEmail
        ? db
            .prepare(
              'SELECT moderation_status, moderation_note FROM auth_users WHERE email = ? LIMIT 1'
            )
            .get(cleanEmail)
        : undefined
  ) as { moderation_status?: string; moderation_note?: string } | undefined;

  if (authRow?.moderation_status === 'rejected' || authRow?.moderation_status === 'suspended') {
    return {
      blocked: true,
      moderationStatus: authRow.moderation_status,
      moderationNote: String(authRow.moderation_note || ''),
    };
  }

  // Check unified account_directory (covers Google/Firebase accounts too)
  const dirRow = (
    cleanEmail
      ? db
          .prepare(
            'SELECT moderation_status, moderation_note FROM account_directory WHERE email = ? LIMIT 1'
          )
          .get(cleanEmail)
      : cleanUid
        ? db
            .prepare(
              'SELECT moderation_status, moderation_note FROM account_directory WHERE uid = ? LIMIT 1'
            )
            .get(cleanUid)
        : undefined
  ) as { moderation_status?: string; moderation_note?: string } | undefined;

  if (dirRow?.moderation_status === 'rejected' || dirRow?.moderation_status === 'suspended') {
    return {
      blocked: true,
      moderationStatus: dirRow.moderation_status,
      moderationNote: String(dirRow.moderation_note || ''),
    };
  }

  const resolvedStatus = (dirRow?.moderation_status ||
    authRow?.moderation_status ||
    'approved') as UserModerationStatus;
  const resolvedNote = String(dirRow?.moderation_note || authRow?.moderation_note || '');
  return {
    blocked: false,
    moderationStatus: resolvedStatus,
    moderationNote: resolvedNote,
  };
}

export function moderateAccountDirectoryAdmin(params: {
  uid?: string;
  email?: string;
  moderationStatus?: UserModerationStatus;
  moderationNote?: string;
  accountRole?: 'candidate' | 'recruiter';
  isAdmin?: boolean;
  moderatedBy: string;
}): {
  uid: string;
  email: string;
  fullName: string;
  accountRole: 'candidate' | 'recruiter';
  moderationStatus: UserModerationStatus;
  moderationNote: string;
  isAdmin: boolean;
} | null {
  const db = getEngineDb();
  const cleanUid = clampStr(params.uid || '', 128);
  const cleanEmail = clampStr(params.email || '', 200).toLowerCase();

  let existing = (
    cleanEmail
      ? db.prepare('SELECT * FROM account_directory WHERE email = ? LIMIT 1').get(cleanEmail)
      : cleanUid
        ? db.prepare('SELECT * FROM account_directory WHERE uid = ? LIMIT 1').get(cleanUid)
        : undefined
  ) as Record<string, any> | undefined;

  const resolvedEmail = cleanEmail || String(existing?.email || '').toLowerCase();
  const resolvedUid = cleanUid || String(existing?.uid || '');
  if (!resolvedEmail) return null;

  const now = new Date().toISOString();
  const isOwner = resolvedEmail === BOOTSTRAP_ADMIN_EMAIL;
  const nextMod: UserModerationStatus = isOwner
    ? 'approved'
    : params.moderationStatus &&
        ['approved', 'pending', 'rejected', 'suspended'].includes(params.moderationStatus)
      ? params.moderationStatus
      : ((existing?.moderation_status || 'approved') as UserModerationStatus);
  const nextNote =
    typeof params.moderationNote === 'string'
      ? clampStr(params.moderationNote, 400)
      : String(existing?.moderation_note || '');
  const nextRole: 'candidate' | 'recruiter' =
    params.accountRole === 'recruiter' || params.accountRole === 'candidate'
      ? params.accountRole
      : existing?.account_role === 'recruiter'
        ? 'recruiter'
        : 'candidate';

  if (!existing) {
    db.prepare(
      `INSERT INTO account_directory (
        email, uid, full_name, provider, account_role, moderation_status, moderation_note,
        moderated_by, moderated_at, lang, discoverable, gdpr_consent, company_name,
        company_website, profile_json, cvs_count, tracked_apps_count, created_at, updated_at
      ) VALUES (?, ?, ?, 'firebase', ?, ?, ?, ?, ?, 'fr', 0, 1, '', '', '{}', 0, 0, ?, ?)`
    ).run(
      resolvedEmail,
      resolvedUid,
      resolvedEmail.split('@')[0] || 'Membre',
      nextRole,
      nextMod,
      nextNote,
      clampStr(params.moderatedBy, 200),
      now,
      now,
      now
    );
  } else {
    db.prepare(
      `UPDATE account_directory
       SET uid = COALESCE(NULLIF(?, ''), uid),
           account_role = ?,
           moderation_status = ?,
           moderation_note = ?,
           moderated_by = ?,
           moderated_at = ?,
           updated_at = ?
       WHERE email = ?`
    ).run(
      resolvedUid,
      nextRole,
      nextMod,
      nextNote,
      clampStr(params.moderatedBy, 200),
      now,
      now,
      resolvedEmail
    );
  }

  if (typeof params.isAdmin === 'boolean' && !isOwner) {
    if (params.isAdmin) {
      grantAdminRoleByEmail(resolvedEmail, params.moderatedBy, nextNote || 'Promu depuis Admin');
    } else {
      revokeAdminRoleByEmail(resolvedEmail);
    }
  }

  existing = db
    .prepare('SELECT * FROM account_directory WHERE email = ? LIMIT 1')
    .get(resolvedEmail) as Record<string, any>;

  const isNowAdmin =
    isOwner ||
    getConfiguredEnvAdminEmails().includes(resolvedEmail) ||
    isEmailInAdminRoles(resolvedEmail);

  return {
    uid: String(existing.uid || resolvedUid),
    email: resolvedEmail,
    fullName: String(existing.full_name || ''),
    accountRole: existing.account_role === 'recruiter' ? 'recruiter' : 'candidate',
    moderationStatus: (existing.moderation_status || 'approved') as UserModerationStatus,
    moderationNote: String(existing.moderation_note || ''),
    isAdmin: isNowAdmin,
  };
}

export function listAllPlatformUsersForAdmin(
  search = '',
  limit = 200
): AdminPlatformUserSummary[] {
  const db = getEngineDb();
  const cappedLimit = Math.max(1, Math.min(500, Math.round(limit)));
  const q = search.trim().toLowerCase();

  const authRows = db
    .prepare('SELECT * FROM auth_users ORDER BY created_at DESC LIMIT ?')
    .all(cappedLimit) as Array<Record<string, any>>;

  const dirRows = db
    .prepare('SELECT * FROM account_directory ORDER BY updated_at DESC LIMIT ?')
    .all(cappedLimit) as Array<Record<string, any>>;

  const wsRows = db
    .prepare('SELECT * FROM user_workspace_data')
    .all() as Array<Record<string, any>>;
  const wsMap = new Map<string, Record<string, any>>();
  for (const r of wsRows) wsMap.set(String(r.uid), r);

  const subCountRows = db
    .prepare('SELECT user_id, COUNT(*) AS cnt FROM application_submissions GROUP BY user_id')
    .all() as Array<{ user_id: string; cnt: number }>;
  const subCountMap = new Map<string, number>();
  for (const r of subCountRows) subCountMap.set(String(r.user_id), Number(r.cnt || 0));

  const envAdmins = new Set(getConfiguredEnvAdminEmails());
  const dbAdmins = new Set(
    (
      db.prepare('SELECT email FROM admin_roles').all() as Array<{ email: string }>
    ).map((r) => String(r.email || '').toLowerCase())
  );

  const summaries: AdminPlatformUserSummary[] = [];
  const seenUids = new Set<string>();
  const seenEmails = new Set<string>();

  for (const row of authRows) {
    const user = mapAuthUserRow(row);
    seenUids.add(user.uid);
    seenEmails.add(user.email.toLowerCase());
    const ws = wsMap.get(user.uid);
    const profile = ws ? safeJsonParse<Record<string, any>>(ws.profile_json, {}) : {};
    const cvs = ws ? safeJsonParse<Array<any>>(ws.cvs_json, []) : [];
    const apps = ws ? safeJsonParse<Array<any>>(ws.applications_json, []) : [];
    const watch = ws ? safeJsonParse<Array<any>>(ws.watchlist_json, []) : [];
    const emailLower = user.email.toLowerCase();
    const isAdmin =
      emailLower === BOOTSTRAP_ADMIN_EMAIL ||
      envAdmins.has(emailLower) ||
      dbAdmins.has(emailLower) ||
      user.isAdmin;

    summaries.push({
      uid: user.uid,
      email: user.email,
      fullName: user.fullName || String(profile?.fullName || ''),
      provider: 'password',
      emailVerified: user.emailVerified,
      verifiedAt: user.verifiedAt,
      accountRole: user.accountRole,
      isAdmin,
      moderationStatus: user.moderationStatus,
      moderationNote: user.moderationNote,
      moderatedBy: user.moderatedBy,
      moderatedAt: user.moderatedAt,
      lang: ws ? String(ws.lang || 'en') : 'en',
      discoverable: ws ? Boolean(ws.discoverable) : false,
      gdprConsent: ws ? ws.gdpr_consent !== 0 : true,
      companyName: ws ? String(ws.company_name || '') : '',
      companyWebsite: ws ? String(ws.company_website || '') : '',
      currentTitle: String(profile?.currentTitle || ''),
      originCountry: String(profile?.originCountry || ''),
      preferredCountries: Array.isArray(profile?.preferredCountries)
        ? profile.preferredCountries.slice(0, 10).map(String)
        : [],
      skills: Array.isArray(profile?.skills) ? profile.skills.slice(0, 15).map(String) : [],
      languages: Array.isArray(profile?.languages)
        ? profile.languages.slice(0, 10).map(String)
        : [],
      cvsCount: cvs.length,
      trackedAppsCount: apps.length,
      watchlistCount: watch.length,
      submittedAppsCount: subCountMap.get(user.uid) || 0,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    });
  }

  // Merge Google / Firebase accounts mirrored into account_directory so ALL admins see them
  for (const row of dirRows) {
    const emailLower = String(row.email || '').toLowerCase();
    const uid = String(row.uid || emailLower);
    if (!emailLower || seenEmails.has(emailLower) || seenUids.has(uid)) continue;
    seenEmails.add(emailLower);
    if (uid) seenUids.add(uid);

    const ws = wsMap.get(uid);
    const dirProfile = safeJsonParse<Record<string, any>>(row.profile_json, {});
    const wsProfile = ws ? safeJsonParse<Record<string, any>>(ws.profile_json, {}) : {};
    const profile = Object.keys(wsProfile).length > 0 ? wsProfile : dirProfile;
    const cvs = ws ? safeJsonParse<Array<any>>(ws.cvs_json, []) : [];
    const apps = ws ? safeJsonParse<Array<any>>(ws.applications_json, []) : [];
    const watch = ws ? safeJsonParse<Array<any>>(ws.watchlist_json, []) : [];
    const isAdmin =
      emailLower === BOOTSTRAP_ADMIN_EMAIL ||
      envAdmins.has(emailLower) ||
      dbAdmins.has(emailLower);
    const rawMod = String(row.moderation_status || 'approved');
    const moderationStatus: UserModerationStatus =
      rawMod === 'pending' || rawMod === 'rejected' || rawMod === 'suspended'
        ? rawMod
        : 'approved';

    summaries.push({
      uid,
      email: emailLower,
      fullName: String(row.full_name || profile?.fullName || emailLower.split('@')[0] || 'Membre'),
      provider: row.provider === 'password' ? 'password' : 'firebase',
      emailVerified: true,
      verifiedAt: null,
      accountRole: row.account_role === 'recruiter' ? 'recruiter' : 'candidate',
      isAdmin,
      moderationStatus,
      moderationNote: String(row.moderation_note || ''),
      moderatedBy: String(row.moderated_by || ''),
      moderatedAt: row.moderated_at ? String(row.moderated_at) : null,
      lang: String(row.lang || (ws ? ws.lang : 'en') || 'en'),
      discoverable: Boolean(row.discoverable || (ws ? ws.discoverable : 0)),
      gdprConsent: row.gdpr_consent !== 0,
      companyName: String(row.company_name || (ws ? ws.company_name : '') || ''),
      companyWebsite: String(row.company_website || (ws ? ws.company_website : '') || ''),
      currentTitle: String(profile?.currentTitle || ''),
      originCountry: String(profile?.originCountry || ''),
      preferredCountries: Array.isArray(profile?.preferredCountries)
        ? profile.preferredCountries.slice(0, 10).map(String)
        : [],
      skills: Array.isArray(profile?.skills) ? profile.skills.slice(0, 15).map(String) : [],
      languages: Array.isArray(profile?.languages)
        ? profile.languages.slice(0, 10).map(String)
        : [],
      cvsCount: Math.max(cvs.length, Number(row.cvs_count || 0)),
      trackedAppsCount: Math.max(apps.length, Number(row.tracked_apps_count || 0)),
      watchlistCount: watch.length,
      submittedAppsCount: subCountMap.get(uid) || 0,
      createdAt: String(row.created_at || ''),
      updatedAt: String(row.updated_at || ''),
    });
  }

  // Also include legacy Firebase/Google users who interacted with server subscriptions
  const subRows = db
    .prepare('SELECT uid, email, profile_json, updated_at FROM candidate_subscriptions')
    .all() as Array<Record<string, any>>;
  for (const row of subRows) {
    const uid = String(row.uid || '');
    const email = String(row.email || '').toLowerCase();
    if (!uid || seenUids.has(uid) || (email && seenEmails.has(email))) continue;
    seenUids.add(uid);
    if (email) seenEmails.add(email);
    const profile = safeJsonParse<Record<string, any>>(row.profile_json, {});
    const isAdmin =
      email === BOOTSTRAP_ADMIN_EMAIL || envAdmins.has(email) || dbAdmins.has(email);
    summaries.push({
      uid,
      email,
      fullName: String(profile?.fullName || email.split('@')[0] || 'Utilisateur'),
      provider: 'firebase',
      emailVerified: true,
      verifiedAt: null,
      accountRole: 'candidate',
      isAdmin,
      moderationStatus: 'approved',
      moderationNote: '',
      moderatedBy: '',
      moderatedAt: null,
      lang: 'fr',
      discoverable: false,
      gdprConsent: true,
      companyName: '',
      companyWebsite: '',
      currentTitle: String(profile?.currentTitle || ''),
      originCountry: String(profile?.originCountry || ''),
      preferredCountries: Array.isArray(profile?.preferredCountries)
        ? profile.preferredCountries.slice(0, 10).map(String)
        : [],
      skills: Array.isArray(profile?.skills) ? profile.skills.slice(0, 15).map(String) : [],
      languages: Array.isArray(profile?.languages)
        ? profile.languages.slice(0, 10).map(String)
        : [],
      cvsCount: 0,
      trackedAppsCount: 0,
      watchlistCount: 0,
      submittedAppsCount: subCountMap.get(uid) || 0,
      createdAt: String(row.updated_at || ''),
      updatedAt: String(row.updated_at || ''),
    });
  }

  if (!q) return summaries;
  return summaries.filter((u) =>
    `${u.fullName} ${u.email} ${u.accountRole} ${u.companyName} ${u.currentTitle} ${u.originCountry} ${u.moderationStatus}`
      .toLowerCase()
      .includes(q)
  );
}

export function getPlatformUserDossierForAdmin(uid: string): {
  summary: AdminPlatformUserSummary;
  profile: Record<string, any> | null;
  cvs: Array<{
    id: string;
    versionName: string;
    fullName: string;
    headline: string;
    location: string;
    skillsCount: number;
    updatedAt: string;
  }>;
  trackedApplications: Array<{
    id: string;
    company: string;
    role: string;
    stage: string;
    type: string;
    dateAdded: string;
  }>;
  submittedApplications: AdminSubmissionView[];
  notificationsCount: number;
} | null {
  const cleanUid = uid.trim();
  if (!cleanUid) return null;
  const all = listAllPlatformUsersForAdmin('', 500);
  const summary = all.find(
    (u) => u.uid === cleanUid || u.email.toLowerCase() === cleanUid.toLowerCase()
  );
  if (!summary) return null;

  const db = getEngineDb();
  const ws = getUserWorkspaceData(summary.uid);
  const dirRow = summary.email
    ? (db
        .prepare('SELECT profile_json FROM account_directory WHERE email = ? LIMIT 1')
        .get(summary.email.toLowerCase()) as { profile_json?: string } | undefined)
    : undefined;
  const dirProfile = dirRow?.profile_json
    ? safeJsonParse<Record<string, any>>(dirRow.profile_json, {})
    : null;

  const cvs = (ws?.cvs || []).map((c) => ({
    id: String(c.id || ''),
    versionName: String(c.versionName || 'CV'),
    fullName: String(c.fullName || ''),
    headline: String(c.headline || ''),
    location: String(c.location || ''),
    skillsCount: Array.isArray(c.skills) ? c.skills.length : 0,
    updatedAt: String(c.updatedAt || ''),
  }));
  const trackedApplications = (ws?.applications || []).slice(0, 50).map((a) => ({
    id: String(a.id || ''),
    company: String(a.company || ''),
    role: String(a.role || ''),
    stage: String(a.stage || ''),
    type: String(a.type || ''),
    dateAdded: String(a.dateAdded || ''),
  }));

  const subRows = db
    .prepare(
      `SELECT * FROM application_submissions WHERE user_id = ? OR LOWER(candidate_email) = ? ORDER BY created_at DESC LIMIT 30`
    )
    .all(summary.uid, summary.email.toLowerCase()) as Array<Record<string, any>>;

  const submittedApplications = subRows.map(mapAdminSubmissionRow);

  const notifRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE uid = ?')
    .get(summary.uid) as { cnt?: number } | undefined;

  return {
    summary,
    profile: ws?.profile || (dirProfile && Object.keys(dirProfile).length > 0 ? dirProfile : null),
    cvs,
    trackedApplications,
    submittedApplications,
    notificationsCount: Number(notifRow?.cnt || 0),
  };
}

export function moderateAuthUserAdmin(
  uid: string,
  patch: {
    moderationStatus?: UserModerationStatus;
    moderationNote?: string;
    emailVerified?: boolean;
    accountRole?: 'candidate' | 'recruiter';
    isAdmin?: boolean;
    moderatedBy: string;
  }
): AuthUserRecord | null {
  const existing = getAuthUserByUid(uid);
  if (!existing) return null;

  const db = getEngineDb();
  const now = new Date().toISOString();
  const nextMod: UserModerationStatus =
    patch.moderationStatus &&
    ['approved', 'pending', 'rejected', 'suspended'].includes(patch.moderationStatus)
      ? patch.moderationStatus
      : existing.moderationStatus;
  const nextNote =
    typeof patch.moderationNote === 'string'
      ? clampStr(patch.moderationNote, 400)
      : existing.moderationNote;
  const nextVerified =
    typeof patch.emailVerified === 'boolean' ? patch.emailVerified : existing.emailVerified;
  const nextRole =
    patch.accountRole === 'recruiter' || patch.accountRole === 'candidate'
      ? patch.accountRole
      : existing.accountRole;
  const isOwner = existing.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
  const nextIsAdmin = isOwner
    ? true
    : typeof patch.isAdmin === 'boolean'
      ? patch.isAdmin
      : existing.isAdmin;

  db.prepare(
    `UPDATE auth_users
     SET moderation_status = ?,
         moderation_note = ?,
         moderated_by = ?,
         moderated_at = ?,
         email_verified = ?,
         verified_at = CASE WHEN ? = 1 THEN COALESCE(verified_at, ?) ELSE verified_at END,
         account_role = ?,
         is_admin = ?,
         updated_at = ?
     WHERE uid = ?`
  ).run(
    nextMod,
    nextNote,
    clampStr(patch.moderatedBy, 200),
    now,
    nextVerified ? 1 : 0,
    nextVerified ? 1 : 0,
    now,
    nextRole,
    nextIsAdmin ? 1 : 0,
    now,
    uid
  );

  // Sync admin_roles table when isAdmin explicitly toggled
  if (typeof patch.isAdmin === 'boolean' && !isOwner) {
    if (patch.isAdmin) {
      grantAdminRoleByEmail(existing.email, patch.moderatedBy, nextNote || 'Promu depuis le tableau Admin');
    } else {
      revokeAdminRoleByEmail(existing.email);
    }
  }

  // Keep workspace role synced
  db.prepare('UPDATE user_workspace_data SET account_role = ?, updated_at = ? WHERE uid = ?').run(
    nextRole,
    now,
    uid
  );

  return getAuthUserByUid(uid);
}

function mapAdminSubmissionRow(row: Record<string, any>): AdminSubmissionView {
  const attachments = safeJsonParse<Array<any>>(row.attachments_json, []);
  const rawMod = String(row.admin_moderation_status || 'pending');
  const adminModerationStatus: 'pending' | 'approved' | 'rejected' =
    rawMod === 'approved' || rawMod === 'rejected' ? rawMod : 'pending';
  return {
    id: String(row.id),
    userId: String(row.user_id || ''),
    candidateName: String(row.candidate_name || ''),
    candidateEmail: String(row.candidate_email || ''),
    companyName: String(row.company_name || ''),
    roleTitle: String(row.role_title || ''),
    opportunityType: String(row.opportunity_type || 'published_job'),
    channel: String(row.channel || ''),
    recipientEmail: String(row.recipient_email || ''),
    officialUrl: String(row.official_url || ''),
    deliveryStatus: String(row.delivery_status || ''),
    transmitted: Boolean(row.transmitted),
    employerStatus: String(row.employer_status || 'received'),
    attachmentsCount: attachments.length,
    adminModerationStatus,
    adminModerationNote: String(row.admin_moderation_note || ''),
    adminModeratedBy: String(row.admin_moderated_by || ''),
    adminModeratedAt: row.admin_moderated_at ? String(row.admin_moderated_at) : null,
    createdAt: String(row.created_at || ''),
  };
}

export function listAllSubmissionsForAdmin(limit = 100): AdminSubmissionView[] {
  const db = getEngineDb();
  const capped = Math.max(1, Math.min(300, Math.round(limit)));
  const rows = db
    .prepare('SELECT * FROM application_submissions ORDER BY created_at DESC LIMIT ?')
    .all(capped) as Array<Record<string, any>>;
  return rows.map(mapAdminSubmissionRow);
}

export function moderateSubmissionAdmin(
  submissionId: string,
  patch: {
    status: 'pending' | 'approved' | 'rejected';
    note?: string;
    moderatedBy: string;
  }
): AdminSubmissionView | null {
  const db = getEngineDb();
  const existing = db
    .prepare('SELECT * FROM application_submissions WHERE id = ? LIMIT 1')
    .get(submissionId) as Record<string, any> | undefined;
  if (!existing) return null;

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE application_submissions
     SET admin_moderation_status = ?,
         admin_moderation_note = ?,
         admin_moderated_by = ?,
         admin_moderated_at = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(
    patch.status,
    clampStr(patch.note || '', 400),
    clampStr(patch.moderatedBy, 200),
    now,
    now,
    submissionId
  );

  const updated = db
    .prepare('SELECT * FROM application_submissions WHERE id = ? LIMIT 1')
    .get(submissionId) as Record<string, any>;
  return mapAdminSubmissionRow(updated);
}

// =============================================================================
// DIRECT EMPLOYER JOB POSTINGS (UNIVERSAL: EMAIL/PASSWORD + GOOGLE ACCOUNTS)
// =============================================================================
export interface EmployerJobRecord {
  id: string;
  recruiterId: string;
  companyName: string;
  companyWebsite: string;
  title: string;
  country: string;
  city: string;
  workMode: 'Remote' | 'Hybrid' | 'On-site';
  contractType: 'Full-time' | 'Part-time' | 'Contract' | 'Internship' | 'Freelance';
  experienceLevel: string;
  degreeRequired: string;
  salaryRange: string;
  skills: string[];
  languages: string[];
  description: string;
  visaSponsorship: string;
  status: 'open' | 'closed';
  createdAt: string;
}

function mapEmployerJobRow(row: Record<string, any>): EmployerJobRecord {
  let skills: string[] = [];
  let languages: string[] = [];
  try {
    const parsedSkills = JSON.parse(String(row.skills_json || '[]'));
    if (Array.isArray(parsedSkills)) skills = parsedSkills.map((s) => String(s)).filter(Boolean);
  } catch {
    skills = [];
  }
  try {
    const parsedLangs = JSON.parse(String(row.languages_json || '[]'));
    if (Array.isArray(parsedLangs)) languages = parsedLangs.map((s) => String(s)).filter(Boolean);
  } catch {
    languages = ['Français', 'Anglais'];
  }
  return {
    id: String(row.id),
    recruiterId: String(row.recruiter_id || ''),
    companyName: String(row.company_name || ''),
    companyWebsite: String(row.company_website || ''),
    title: String(row.title || ''),
    country: String(row.country || 'International'),
    city: String(row.city || 'Remote'),
    workMode:
      row.work_mode === 'Remote' || row.work_mode === 'Hybrid' || row.work_mode === 'On-site'
        ? row.work_mode
        : 'Hybrid',
    contractType:
      row.contract_type === 'Full-time' ||
      row.contract_type === 'Part-time' ||
      row.contract_type === 'Contract' ||
      row.contract_type === 'Internship' ||
      row.contract_type === 'Freelance'
        ? row.contract_type
        : 'Full-time',
    experienceLevel: String(row.experience_level || 'Mid-Senior'),
    degreeRequired: String(row.degree_required || 'Non spécifié'),
    salaryRange: String(row.salary_range || 'Non communiqué'),
    skills,
    languages,
    description: String(row.description || ''),
    visaSponsorship: String(row.visa_sponsorship || 'Case-by-case'),
    status: row.status === 'closed' ? 'closed' : 'open',
    createdAt: String(row.created_at || ''),
  };
}

export function createEmployerJob(input: {
  recruiterId: string;
  companyName: string;
  companyWebsite?: string;
  title: string;
  country?: string;
  city?: string;
  workMode?: 'Remote' | 'Hybrid' | 'On-site';
  contractType?: 'Full-time' | 'Part-time' | 'Contract' | 'Internship' | 'Freelance';
  experienceLevel?: string;
  degreeRequired?: string;
  salaryRange?: string;
  skills?: string[];
  languages?: string[];
  description: string;
  visaSponsorship?: string;
}): EmployerJobRecord {
  const db = getEngineDb();
  const id = `empjob_${crypto.randomBytes(8).toString('hex')}`;
  const now = new Date().toISOString();
  const safeWebsite = input.companyWebsite ? sanitizeHttpUrl(input.companyWebsite) : '';
  const skills = (input.skills || []).map((s) => clampStr(s, 60)).filter(Boolean).slice(0, 20);
  const languages = (input.languages && input.languages.length > 0
    ? input.languages
    : ['Français', 'Anglais']
  )
    .map((s) => clampStr(s, 40))
    .filter(Boolean)
    .slice(0, 10);

  db.prepare(
    `INSERT INTO employer_jobs (
      id, recruiter_id, company_name, company_website, title, country, city,
      work_mode, contract_type, experience_level, degree_required, salary_range,
      skills_json, languages_json, description, visa_sponsorship, status,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`
  ).run(
    id,
    clampStr(input.recruiterId, 128),
    clampStr(input.companyName, 140),
    safeWebsite,
    clampStr(input.title, 180),
    clampStr(input.country || 'International', 100),
    clampStr(input.city || 'Remote', 100),
    input.workMode || 'Hybrid',
    input.contractType || 'Full-time',
    clampStr(input.experienceLevel || 'Mid-Senior', 60),
    clampStr(input.degreeRequired || 'Non spécifié', 80),
    clampStr(input.salaryRange || 'Non communiqué', 100),
    JSON.stringify(skills),
    JSON.stringify(languages),
    clampStr(input.description, 4000),
    clampStr(input.visaSponsorship || 'Case-by-case', 80),
    now,
    now
  );

  const row = db.prepare('SELECT * FROM employer_jobs WHERE id = ? LIMIT 1').get(id) as Record<string, any>;
  return mapEmployerJobRow(row);
}

export function listOpenEmployerJobs(limit = 100): EmployerJobRecord[] {
  const db = getEngineDb();
  const safeLimit = Math.min(200, Math.max(1, Math.floor(limit || 100)));
  const rows = db
    .prepare("SELECT * FROM employer_jobs WHERE status = 'open' ORDER BY created_at DESC LIMIT ?")
    .all(safeLimit) as Array<Record<string, any>>;
  return rows.map(mapEmployerJobRow);
}

export function closeEmployerJobByOwner(params: {
  jobId: string;
  actorUid: string;
  isAdmin?: boolean;
}): boolean {
  const db = getEngineDb();
  const existing = db
    .prepare('SELECT id, recruiter_id FROM employer_jobs WHERE id = ? LIMIT 1')
    .get(params.jobId) as { id: string; recruiter_id: string } | undefined;
  if (!existing) return false;
  if (!params.isAdmin && existing.recruiter_id !== params.actorUid) return false;
  const now = new Date().toISOString();
  db.prepare("UPDATE employer_jobs SET status = 'closed', updated_at = ? WHERE id = ?").run(
    now,
    params.jobId
  );
  return true;
}

// =============================================================================
// BILLING SUBSCRIPTIONS (STRIPE SYNCED, PARAMETERIZED SQLITE STORAGE)
// =============================================================================

export type BillingPlanId = 'free' | 'candidate_starter' | 'candidate_premium';
export type BillingSubscriptionStatus =
  | 'free'
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'canceled'
  | 'incomplete'
  | 'suspended'
  | 'expired';

export type BillingSource =
  | 'free'
  | 'paid_stripe'
  | 'admin_granted'
  | 'complimentary'
  | 'manual_override'
  | 'promotional';

export interface CustomUserQuotas {
  monthlySearches?: number;
  monthlyManualApplications?: number;
  monthlyAutoApplications?: number;
  maxActiveCampaigns?: number;
  maxTargetCompanies?: number;
  monthlyCvGenerations?: number;
  monthlyCoverLetters?: number;
  monthlyAiActions?: number;
  monthlyInterviewSimulations?: number;
  allowProCvTemplates?: boolean;
  allowCvBoostAdvanced?: boolean;
  allowCandiboostAdvanced?: boolean;
  allowAutoApply?: boolean;
  allowAtsOptimization?: boolean;
  allowCvGenerator?: boolean;
  allowInterviewCoach?: boolean;
  allowAiFeatures?: boolean;
  allowSalaryAnalysis?: boolean;
  allowAdvancedSearch?: boolean;
}

export interface BillingSubscriptionRecord {
  uid: string;
  email: string;
  planId: BillingPlanId;
  status: BillingSubscriptionStatus;
  billingSource: BillingSource;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  startedAt: string | null;
  expiresAt: string | null;
  currentPeriodEnd: string | null;
  suspendedAt: string | null;
  grantedBy: string;
  grantReason: string;
  customQuotas: CustomUserQuotas;
  updatedAt: string;
}

export function normalizeBillingPlanId(raw: unknown): BillingPlanId {
  const s = String(raw || 'free').trim().toLowerCase();
  if (s === 'candidate_starter' || s === 'starter' || s === 'professional') return 'candidate_starter';
  if (s === 'candidate_premium' || s === 'candidate_pro' || s === 'premium' || s === 'pro') {
    return 'candidate_premium';
  }
  return 'free';
}

export function normalizeBillingSource(raw: unknown, fallback: BillingSource = 'free'): BillingSource {
  const s = String(raw || '').trim().toLowerCase();
  if (
    s === 'free' ||
    s === 'paid_stripe' ||
    s === 'admin_granted' ||
    s === 'complimentary' ||
    s === 'manual_override' ||
    s === 'promotional'
  ) {
    return s;
  }
  return fallback;
}

function mapBillingRow(row: Record<string, any>): BillingSubscriptionRecord {
  const planId = normalizeBillingPlanId(row.plan_id);
  const statusRaw = String(row.status || 'free');
  const status: BillingSubscriptionStatus =
    statusRaw === 'active' ||
    statusRaw === 'trialing' ||
    statusRaw === 'past_due' ||
    statusRaw === 'canceled' ||
    statusRaw === 'incomplete' ||
    statusRaw === 'suspended' ||
    statusRaw === 'expired'
      ? statusRaw
      : 'free';

  const hasStripeSub = Boolean(String(row.stripe_subscription_id || '').trim());
  const defaultSource: BillingSource =
    planId === 'free' ? 'free' : hasStripeSub ? 'paid_stripe' : 'admin_granted';
  const billingSource = normalizeBillingSource(row.billing_source, defaultSource);
  const expiresAt = row.expires_at
    ? String(row.expires_at)
    : row.current_period_end
      ? String(row.current_period_end)
      : null;

  return {
    uid: String(row.uid || ''),
    email: String(row.email || ''),
    planId,
    status,
    billingSource,
    stripeCustomerId: String(row.stripe_customer_id || ''),
    stripeSubscriptionId: String(row.stripe_subscription_id || ''),
    startedAt: row.started_at ? String(row.started_at) : null,
    expiresAt,
    currentPeriodEnd: row.current_period_end ? String(row.current_period_end) : expiresAt,
    suspendedAt: row.suspended_at ? String(row.suspended_at) : null,
    grantedBy: String(row.granted_by || ''),
    grantReason: String(row.grant_reason || ''),
    customQuotas: safeJsonParse<CustomUserQuotas>(row.custom_quotas_json, {}),
    updatedAt: String(row.updated_at || ''),
  };
}

export function getBillingSubscription(uid: string): BillingSubscriptionRecord | null {
  const cleanUid = clampStr(uid, 128);
  if (!cleanUid) return null;
  const db = getEngineDb();
  const row = db
    .prepare('SELECT * FROM billing_subscriptions WHERE uid = ? LIMIT 1')
    .get(cleanUid) as Record<string, any> | undefined;
  return row ? mapBillingRow(row) : null;
}

export function getBillingSubscriptionByCustomerId(
  stripeCustomerId: string
): BillingSubscriptionRecord | null {
  const cleanId = clampStr(stripeCustomerId, 128);
  if (!cleanId) return null;
  const db = getEngineDb();
  const row = db
    .prepare('SELECT * FROM billing_subscriptions WHERE stripe_customer_id = ? LIMIT 1')
    .get(cleanId) as Record<string, any> | undefined;
  return row ? mapBillingRow(row) : null;
}

export function getBillingSubscriptionBySubscriptionId(
  stripeSubscriptionId: string
): BillingSubscriptionRecord | null {
  const cleanId = clampStr(stripeSubscriptionId, 128);
  if (!cleanId) return null;
  const db = getEngineDb();
  const row = db
    .prepare('SELECT * FROM billing_subscriptions WHERE stripe_subscription_id = ? LIMIT 1')
    .get(cleanId) as Record<string, any> | undefined;
  return row ? mapBillingRow(row) : null;
}

export function upsertBillingSubscription(input: {
  uid: string;
  email?: string;
  planId: BillingPlanId;
  status: BillingSubscriptionStatus;
  billingSource?: BillingSource;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  startedAt?: string | null;
  expiresAt?: string | null;
  currentPeriodEnd?: string | null;
  suspendedAt?: string | null;
  grantedBy?: string;
  grantReason?: string;
  customQuotas?: CustomUserQuotas;
}): BillingSubscriptionRecord {
  const db = getEngineDb();
  const cleanUid = clampStr(input.uid, 128);
  const now = new Date().toISOString();
  const existing = getBillingSubscription(cleanUid);

  const normalizedPlan = normalizeBillingPlanId(input.planId);
  const email = clampStr(input.email ?? existing?.email ?? '', 180).toLowerCase();
  const stripeCustomerId = clampStr(
    input.stripeCustomerId ?? existing?.stripeCustomerId ?? '',
    128
  );
  const stripeSubscriptionId = clampStr(
    input.stripeSubscriptionId ?? existing?.stripeSubscriptionId ?? '',
    128
  );
  const inferredSource: BillingSource =
    input.billingSource ??
    (input.stripeSubscriptionId || (stripeSubscriptionId && normalizedPlan !== 'free')
      ? 'paid_stripe'
      : normalizedPlan === 'free'
        ? 'free'
        : existing?.billingSource ?? 'paid_stripe');
  const startedAt =
    input.startedAt !== undefined
      ? input.startedAt
        ? clampStr(input.startedAt, 40)
        : null
      : existing?.startedAt ?? now;
  const currentPeriodEnd =
    input.currentPeriodEnd !== undefined
      ? input.currentPeriodEnd
        ? clampStr(input.currentPeriodEnd, 40)
        : null
      : input.expiresAt !== undefined
        ? input.expiresAt
          ? clampStr(input.expiresAt, 40)
          : null
        : existing?.currentPeriodEnd ?? null;
  const expiresAt =
    input.expiresAt !== undefined
      ? input.expiresAt
        ? clampStr(input.expiresAt, 40)
        : null
      : currentPeriodEnd;
  const suspendedAt =
    input.suspendedAt !== undefined
      ? input.suspendedAt
        ? clampStr(input.suspendedAt, 40)
        : null
      : input.status === 'suspended'
        ? existing?.suspendedAt || now
        : null;
  const grantedBy = clampStr(input.grantedBy ?? existing?.grantedBy ?? '', 200);
  const grantReason = clampStr(input.grantReason ?? existing?.grantReason ?? '', 400);
  const customQuotas =
    input.customQuotas !== undefined ? input.customQuotas : existing?.customQuotas ?? {};

  db.prepare(
    `INSERT INTO billing_subscriptions (
      uid, email, plan_id, status, billing_source,
      stripe_customer_id, stripe_subscription_id,
      started_at, expires_at, current_period_end, suspended_at,
      granted_by, grant_reason, custom_quotas_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET
      email = excluded.email,
      plan_id = excluded.plan_id,
      status = excluded.status,
      billing_source = excluded.billing_source,
      stripe_customer_id = excluded.stripe_customer_id,
      stripe_subscription_id = excluded.stripe_subscription_id,
      started_at = excluded.started_at,
      expires_at = excluded.expires_at,
      current_period_end = excluded.current_period_end,
      suspended_at = excluded.suspended_at,
      granted_by = excluded.granted_by,
      grant_reason = excluded.grant_reason,
      custom_quotas_json = excluded.custom_quotas_json,
      updated_at = excluded.updated_at`
  ).run(
    cleanUid,
    email,
    normalizedPlan,
    input.status,
    inferredSource,
    stripeCustomerId,
    stripeSubscriptionId,
    startedAt,
    expiresAt,
    currentPeriodEnd,
    suspendedAt,
    grantedBy,
    grantReason,
    JSON.stringify(customQuotas || {}),
    now
  );

  return getBillingSubscription(cleanUid)!;
}

// =============================================================================
// PROMOTIONAL CODES (SERVER-AUTHORITATIVE SINGLE-USE SUBSCRIPTION ACTIVATION)
// =============================================================================

export type PromoCodePlanId = 'candidate_starter' | 'candidate_premium';
export type PromoCodeEffectiveStatus = 'available' | 'used' | 'disabled';

export interface PromoCodeRecord {
  code: string;
  planId: PromoCodePlanId;
  isActive: boolean;
  status: PromoCodeEffectiveStatus;
  maxUses: number;
  usedCount: number;
  usedByUid: string;
  usedByEmail: string;
  usedAt: string | null;
  durationDays: number | null;
  note: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export function normalizePromoCodeInput(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

function mapPromoCodeRow(row: Record<string, any>): PromoCodeRecord {
  const isActive = Number(row.is_active) === 1;
  const maxUses = Math.max(1, Number(row.max_uses || 1));
  const usedCount = Math.max(0, Number(row.used_count || 0));
  const usedByUid = String(row.used_by_uid || '');
  const isUsed = usedCount >= maxUses || Boolean(usedByUid);
  const status: PromoCodeEffectiveStatus = isUsed ? 'used' : isActive ? 'available' : 'disabled';
  const rawPlan = normalizeBillingPlanId(row.plan_id);
  const planId: PromoCodePlanId =
    rawPlan === 'candidate_premium' ? 'candidate_premium' : 'candidate_starter';
  const durationVal =
    row.duration_days !== null && row.duration_days !== undefined && row.duration_days !== ''
      ? Number(row.duration_days)
      : null;

  return {
    code: String(row.code || ''),
    planId,
    isActive,
    status,
    maxUses,
    usedCount,
    usedByUid,
    usedByEmail: String(row.used_by_email || ''),
    usedAt: row.used_at ? String(row.used_at) : null,
    durationDays:
      durationVal !== null && Number.isFinite(durationVal) && durationVal > 0
        ? Math.trunc(durationVal)
        : null,
    note: String(row.note || ''),
    createdBy: String(row.created_by || 'system'),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

export function getPromoCodeByCode(code: string): PromoCodeRecord | null {
  const normalized = normalizePromoCodeInput(code);
  if (!normalized || normalized.length > 64) return null;
  const db = getEngineDb();
  const row = db
    .prepare('SELECT * FROM promo_codes WHERE code = ? LIMIT 1')
    .get(normalized) as Record<string, any> | undefined;
  return row ? mapPromoCodeRow(row) : null;
}

export function listPromoCodes(filters?: {
  status?: string;
  planId?: string;
  query?: string;
}): PromoCodeRecord[] {
  const db = getEngineDb();
  const rows = db
    .prepare(
      `SELECT * FROM promo_codes
       ORDER BY
         CASE WHEN used_count = 0 AND is_active = 1 THEN 0 WHEN used_count > 0 THEN 1 ELSE 2 END ASC,
         plan_id ASC,
         created_at DESC,
         code ASC`
    )
    .all() as Array<Record<string, any>>;

  let items = rows.map(mapPromoCodeRow);

  if (filters?.status && filters.status !== 'all') {
    const s = filters.status.trim().toLowerCase();
    items = items.filter((item) => item.status === s);
  }
  if (filters?.planId && filters.planId !== 'all') {
    const p = normalizeBillingPlanId(filters.planId);
    items = items.filter((item) => item.planId === p);
  }
  if (filters?.query && filters.query.trim()) {
    const q = filters.query.trim().toLowerCase();
    items = items.filter(
      (item) =>
        item.code.toLowerCase().includes(q) ||
        item.usedByEmail.toLowerCase().includes(q) ||
        item.usedByUid.toLowerCase().includes(q) ||
        item.note.toLowerCase().includes(q)
    );
  }

  return items;
}

function generateRandomPromoSegment(len = 6): string {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function createPromoCodeAdmin(params: {
  planId: PromoCodePlanId;
  code?: string;
  durationDays?: number | null;
  note?: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  ipAddress?: string;
}): { ok: true; promoCode: PromoCodeRecord } | { ok: false; status: number; error: string } {
  const db = getEngineDb();
  const planId: PromoCodePlanId =
    params.planId === 'candidate_premium' ? 'candidate_premium' : 'candidate_starter';
  const prefix = planId === 'candidate_premium' ? 'JF-PREM-' : 'JF-PRO-';

  let code = params.code ? normalizePromoCodeInput(params.code) : '';
  if (code) {
    if (!/^[A-Z0-9][A-Z0-9-]{3,47}$/.test(code)) {
      return {
        ok: false,
        status: 400,
        error:
          'Format de code invalide. Utilisez entre 4 et 48 caractères alphanumériques majuscules et tirets (ex: JF-PRO-9X4K2M).',
      };
    }
    const exists = getPromoCodeByCode(code);
    if (exists) {
      return {
        ok: false,
        status: 409,
        error: `Le code promotionnel « ${code} » existe déjà.`,
      };
    }
  } else {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const candidate = `${prefix}${generateRandomPromoSegment(6)}`;
      if (!getPromoCodeByCode(candidate)) {
        code = candidate;
        break;
      }
    }
    if (!code) {
      return {
        ok: false,
        status: 500,
        error: 'Impossible de générer un code unique. Réessayez.',
      };
    }
  }

  const durationDays =
    params.durationDays !== null &&
    params.durationDays !== undefined &&
    Number.isFinite(Number(params.durationDays)) &&
    Number(params.durationDays) > 0
      ? Math.min(3650, Math.max(1, Math.trunc(Number(params.durationDays))))
      : null;

  const note = clampStr(params.note || '', 300);
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO promo_codes (
      code, plan_id, is_active, max_uses, used_count,
      used_by_uid, used_by_email, used_at, duration_days, note,
      created_by, created_at, updated_at
    ) VALUES (?, ?, 1, 1, 0, '', '', NULL, ?, ?, ?, ?, ?)`
  ).run(
    code,
    planId,
    durationDays,
    note,
    clampStr(params.actorEmail || params.actorUid || 'admin', 180),
    now,
    now
  );

  const created = getPromoCodeByCode(code)!;

  writeAuditLog({
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    action: 'promo_code_created',
    targetType: 'promo_code',
    targetId: created.code,
    details: {
      planId: created.planId,
      durationDays: created.durationDays,
      note: created.note,
    },
    oldValue: null,
    newValue: {
      code: created.code,
      planId: created.planId,
      isActive: created.isActive,
      durationDays: created.durationDays,
      note: created.note,
    },
    ipAddress: params.ipAddress,
  });

  return { ok: true, promoCode: created };
}

export function togglePromoCodeActiveAdmin(params: {
  code: string;
  isActive: boolean;
  reason?: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  ipAddress?: string;
}): { ok: true; promoCode: PromoCodeRecord } | { ok: false; status: number; error: string } {
  const existing = getPromoCodeByCode(params.code);
  if (!existing) {
    return {
      ok: false,
      status: 404,
      error: `Code promotionnel introuvable : ${normalizePromoCodeInput(params.code)}`,
    };
  }
  if (existing.status === 'used') {
    return {
      ok: false,
      status: 409,
      error:
        'Ce code a déjà été utilisé par un compte et reste définitivement consommé (usage unique).',
    };
  }

  const db = getEngineDb();
  const now = new Date().toISOString();
  const nextActive = params.isActive ? 1 : 0;

  db.prepare(
    `UPDATE promo_codes
     SET is_active = ?, updated_at = ?
     WHERE code = ? AND used_count = 0 AND used_by_uid = ''`
  ).run(nextActive, now, existing.code);

  const updated = getPromoCodeByCode(existing.code)!;

  writeAuditLog({
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    action: params.isActive ? 'promo_code_reactivated' : 'promo_code_deactivated',
    targetType: 'promo_code',
    targetId: updated.code,
    details: {
      planId: updated.planId,
      reason: clampStr(params.reason || '', 300),
    },
    oldValue: {
      isActive: existing.isActive,
      status: existing.status,
    },
    newValue: {
      isActive: updated.isActive,
      status: updated.status,
    },
    ipAddress: params.ipAddress,
  });

  return { ok: true, promoCode: updated };
}

export function redeemPromoCodeForUser(params: {
  code: string;
  uid: string;
  email: string;
  ipAddress?: string;
}):
  | { ok: true; promoCode: PromoCodeRecord; subscription: BillingSubscriptionRecord }
  | { ok: false; status: number; errorCode: string; error: string } {
  const cleanCode = normalizePromoCodeInput(params.code);
  const cleanUid = clampStr(params.uid, 128).trim();
  const cleanEmail = clampStr(params.email || '', 180).trim().toLowerCase();

  if (!cleanUid) {
    return {
      ok: false,
      status: 401,
      errorCode: 'AUTH_REQUIRED',
      error: 'Vous devez être connecté pour valider un code promotionnel.',
    };
  }
  if (!cleanCode || !/^[A-Z0-9][A-Z0-9-]{3,63}$/.test(cleanCode)) {
    return {
      ok: false,
      status: 400,
      errorCode: 'INVALID_CODE_FORMAT',
      error: 'Veuillez saisir un code promotionnel valide (ex : JF-PRO-7K9M2X).',
    };
  }

  const db = getEngineDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const rawRow = db
      .prepare('SELECT * FROM promo_codes WHERE code = ? LIMIT 1')
      .get(cleanCode) as Record<string, any> | undefined;

    if (!rawRow) {
      db.exec('ROLLBACK');
      return {
        ok: false,
        status: 404,
        errorCode: 'PROMO_NOT_FOUND',
        error: 'Code promotionnel invalide ou inexistant.',
      };
    }

    const promo = mapPromoCodeRow(rawRow);
    if (promo.status === 'used') {
      db.exec('ROLLBACK');
      return {
        ok: false,
        status: 409,
        errorCode: 'PROMO_ALREADY_USED',
        error: 'Ce code promotionnel a déjà été utilisé.',
      };
    }
    if (!promo.isActive || promo.status === 'disabled') {
      db.exec('ROLLBACK');
      return {
        ok: false,
        status: 409,
        errorCode: 'PROMO_DISABLED',
        error: 'Ce code promotionnel est actuellement désactivé.',
      };
    }

    // Prevent the same user (by uid or email) from redeeming more than one promo code
    const priorByUser = db
      .prepare(
        `SELECT code, plan_id, used_at FROM promo_codes
         WHERE used_by_uid = ? OR (? != '' AND LOWER(used_by_email) = ?)
         LIMIT 1`
      )
      .get(cleanUid, cleanEmail, cleanEmail) as
      | { code: string; plan_id: string; used_at: string | null }
      | undefined;

    if (priorByUser) {
      db.exec('ROLLBACK');
      return {
        ok: false,
        status: 409,
        errorCode: 'USER_ALREADY_REDEEMED',
        error: `Votre compte a déjà utilisé un code promotionnel (${priorByUser.code}). Un même utilisateur ne peut pas utiliser un second code.`,
      };
    }

    // Protect existing active paid Stripe subscriptions from accidental modification
    const existingSub = getBillingSubscription(cleanUid);
    if (
      existingSub &&
      existingSub.billingSource === 'paid_stripe' &&
      existingSub.planId !== 'free' &&
      (existingSub.status === 'active' || existingSub.status === 'trialing')
    ) {
      const expIso = existingSub.expiresAt || existingSub.currentPeriodEnd;
      const expMs = expIso ? Date.parse(expIso) : NaN;
      const stillValidPaid = !Number.isFinite(expMs) || expMs + 24 * 60 * 60 * 1000 >= Date.now();
      if (stillValidPaid) {
        db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          errorCode: 'ACTIVE_PAID_SUBSCRIPTION',
          error:
            'Vous disposez déjà d’un abonnement payant Stripe actif. Les codes promotionnels ne modifient pas les abonnements payants existants.',
        };
      }
    }

    const now = new Date().toISOString();
    const updateRes = db
      .prepare(
        `UPDATE promo_codes
         SET used_count = used_count + 1,
             used_by_uid = ?,
             used_by_email = ?,
             used_at = ?,
             updated_at = ?
         WHERE code = ? AND is_active = 1 AND used_count < max_uses AND used_by_uid = ''`
      )
      .run(cleanUid, cleanEmail, now, now, promo.code);

    if (Number(updateRes.changes || 0) !== 1) {
      db.exec('ROLLBACK');
      return {
        ok: false,
        status: 409,
        errorCode: 'PROMO_ALREADY_USED',
        error: 'Ce code promotionnel vient d’être utilisé et n’est plus disponible.',
      };
    }

    const expiresAt =
      promo.durationDays && promo.durationDays > 0
        ? new Date(Date.now() + promo.durationDays * 24 * 60 * 60 * 1000).toISOString()
        : null;

    // Activate subscription strictly as 'promotional' without creating any Stripe IDs or transactions
    const updatedSub = upsertBillingSubscription({
      uid: cleanUid,
      email: cleanEmail || existingSub?.email || '',
      planId: promo.planId,
      status: 'active',
      billingSource: 'promotional',
      stripeCustomerId: existingSub?.stripeCustomerId || '',
      stripeSubscriptionId: '',
      startedAt: now,
      expiresAt,
      currentPeriodEnd: expiresAt,
      suspendedAt: null,
      grantedBy: 'promo_code',
      grantReason: `Code promotionnel : ${promo.code}`,
      customQuotas: existingSub?.customQuotas ?? {},
    });

    writeAuditLog({
      actorUid: cleanUid,
      actorEmail: cleanEmail,
      actorRole: 'user',
      action: 'promo_code_redeemed',
      targetType: 'promo_code',
      targetId: promo.code,
      details: {
        code: promo.code,
        planId: promo.planId,
        billingSource: 'promotional',
        userEmail: cleanEmail,
        expiresAt,
      },
      oldValue: existingSub
        ? {
            planId: existingSub.planId,
            status: existingSub.status,
            billingSource: existingSub.billingSource,
          }
        : { planId: 'free', status: 'free', billingSource: 'free' },
      newValue: {
        planId: updatedSub.planId,
        status: updatedSub.status,
        billingSource: updatedSub.billingSource,
        grantReason: updatedSub.grantReason,
        startedAt: updatedSub.startedAt,
        expiresAt: updatedSub.expiresAt,
      },
      ipAddress: params.ipAddress,
    });

    const consumedPromo = getPromoCodeByCode(promo.code)!;
    db.exec('COMMIT');
    return {
      ok: true,
      promoCode: consumedPromo,
      subscription: updatedSub,
    };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Already rolled back
    }
    throw err;
  }
}

// =============================================================================
// DUPLICATE APPLICATION GUARD, AUTO-APPLY SETTINGS/RUNS & PROFILE ANALYSES
// =============================================================================

export function hasUserAppliedToOffer(params: {
  userId: string;
  companyName: string;
  roleTitle: string;
  officialUrl?: string;
}): { duplicate: boolean; existingId?: string; existingStatus?: string; createdAt?: string } {
  const db = getEngineDb();
  const uid = clampStr(params.userId, 128);
  const companyNorm = clampStr(params.companyName, 180).toLowerCase().trim();
  const roleNorm = clampStr(params.roleTitle, 180).toLowerCase().trim();
  const urlNorm = clampStr(params.officialUrl || '', 1200).trim().toLowerCase();
  if (!uid) return { duplicate: false };

  if (urlNorm) {
    const byUrl = db
      .prepare(
        `SELECT id, delivery_status, created_at FROM application_submissions
         WHERE user_id = ? AND LOWER(TRIM(official_url)) = ? AND delivery_status != 'failed'
         LIMIT 1`
      )
      .get(uid, urlNorm) as { id: string; delivery_status: string; created_at: string } | undefined;
    if (byUrl) {
      return {
        duplicate: true,
        existingId: byUrl.id,
        existingStatus: byUrl.delivery_status,
        createdAt: byUrl.created_at,
      };
    }
  }

  if (companyNorm && roleNorm) {
    const byName = db
      .prepare(
        `SELECT id, delivery_status, created_at FROM application_submissions
         WHERE user_id = ?
           AND LOWER(TRIM(company_name)) = ?
           AND LOWER(TRIM(role_title)) = ?
           AND delivery_status != 'failed'
         LIMIT 1`
      )
      .get(uid, companyNorm, roleNorm) as
      | { id: string; delivery_status: string; created_at: string }
      | undefined;
    if (byName) {
      return {
        duplicate: true,
        existingId: byName.id,
        existingStatus: byName.delivery_status,
        createdAt: byName.created_at,
      };
    }
  }

  return { duplicate: false };
}

/**
 * Anti-spam company-level cooldown guard:
 * Prevents sending multiple automated applications to the same company or the same recipient inbox
 * within `withinDays` (default 30 days).
 */
export function hasUserAppliedToCompanyRecently(params: {
  userId: string;
  companyName: string;
  recipientEmail?: string;
  withinDays?: number;
}): { recent: boolean; existingId?: string; createdAt?: string; reason?: string } {
  const db = getEngineDb();
  const uid = clampStr(params.userId, 128);
  const companyNorm = normalizeCanonicalName(params.companyName || '');
  const emailNorm = clampStr(params.recipientEmail || '', 200).trim().toLowerCase();
  if (!uid) return { recent: false };

  const days = Math.max(1, Math.min(180, params.withinDays ?? 30));
  const cutoffIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  if (emailNorm && emailNorm.includes('@')) {
    const byEmail = db
      .prepare(
        `SELECT id, created_at FROM application_submissions
         WHERE user_id = ?
           AND LOWER(TRIM(recipient_email)) = ?
           AND transmitted = 1
           AND created_at >= ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(uid, emailNorm, cutoffIso) as { id: string; created_at: string } | undefined;
    if (byEmail) {
      return {
        recent: true,
        existingId: byEmail.id,
        createdAt: byEmail.created_at,
        reason: `Un e-mail a déjà été envoyé à ${emailNorm} il y a moins de ${days} jours.`,
      };
    }
  }

  if (companyNorm) {
    const rows = db
      .prepare(
        `SELECT id, company_name, created_at FROM application_submissions
         WHERE user_id = ?
           AND transmitted = 1
           AND created_at >= ?
         ORDER BY created_at DESC LIMIT 200`
      )
      .all(uid, cutoffIso) as Array<{ id: string; company_name: string; created_at: string }>;
    for (const r of rows) {
      if (normalizeCanonicalName(r.company_name || '') === companyNorm) {
        return {
          recent: true,
          existingId: r.id,
          createdAt: r.created_at,
          reason: `Une candidature a déjà été transmise à ${r.company_name} au cours des ${days} derniers jours.`,
        };
      }
    }
  }

  return { recent: false };
}

export interface AutoApplySettingsRecord {
  uid: string;
  enabled: boolean;
  consentGranted: boolean;
  consentTimestamp: string;
  minMatchScore: number;
  allowDirectPortal: boolean;
  allowVerifiedEmail: boolean;
  queueManualPortals: boolean;
  lastRunAt: string | null;
  totalSent: number;
  totalManualQueued: number;
  totalSkipped: number;
  updatedAt: string;
}

function mapAutoApplySettingsRow(row: Record<string, any>): AutoApplySettingsRecord {
  return {
    uid: String(row.uid || ''),
    enabled: Boolean(row.enabled),
    consentGranted: Boolean(row.consent_granted),
    consentTimestamp: String(row.consent_timestamp || ''),
    minMatchScore: Math.max(40, Math.min(95, Number(row.min_match_score || 68))),
    allowDirectPortal: Boolean(row.allow_direct_portal ?? 1),
    allowVerifiedEmail: Boolean(row.allow_verified_email ?? 1),
    queueManualPortals: Boolean(row.queue_manual_portals ?? 1),
    lastRunAt: row.last_run_at ? String(row.last_run_at) : null,
    totalSent: Number(row.total_sent || 0),
    totalManualQueued: Number(row.total_manual_queued || 0),
    totalSkipped: Number(row.total_skipped || 0),
    updatedAt: String(row.updated_at || ''),
  };
}

export function getAutoApplySettings(uid: string): AutoApplySettingsRecord {
  const cleanUid = clampStr(uid, 128);
  const db = getEngineDb();
  const row = db
    .prepare('SELECT * FROM auto_apply_settings WHERE uid = ? LIMIT 1')
    .get(cleanUid) as Record<string, any> | undefined;
  if (row) return mapAutoApplySettingsRow(row);
  return {
    uid: cleanUid,
    enabled: false,
    consentGranted: false,
    consentTimestamp: '',
    minMatchScore: 68,
    allowDirectPortal: true,
    allowVerifiedEmail: true,
    queueManualPortals: true,
    lastRunAt: null,
    totalSent: 0,
    totalManualQueued: 0,
    totalSkipped: 0,
    updatedAt: '',
  };
}

export function upsertAutoApplySettings(input: {
  uid: string;
  enabled?: boolean;
  consentGranted?: boolean;
  consentTimestamp?: string;
  minMatchScore?: number;
  allowDirectPortal?: boolean;
  allowVerifiedEmail?: boolean;
  queueManualPortals?: boolean;
  lastRunAt?: string | null;
  addSent?: number;
  addManualQueued?: number;
  addSkipped?: number;
}): AutoApplySettingsRecord {
  const db = getEngineDb();
  const cleanUid = clampStr(input.uid, 128);
  const existing = getAutoApplySettings(cleanUid);
  const now = new Date().toISOString();

  const consentGranted =
    input.consentGranted !== undefined ? Boolean(input.consentGranted) : existing.consentGranted;
  // Cannot enable auto-apply without explicit candidate consent
  const enabled = consentGranted
    ? input.enabled !== undefined
      ? Boolean(input.enabled)
      : existing.enabled
    : false;
  const consentTimestamp =
    consentGranted && !existing.consentTimestamp
      ? input.consentTimestamp || now
      : consentGranted
        ? input.consentTimestamp || existing.consentTimestamp
        : '';
  const minMatchScore = Math.max(
    45,
    Math.min(95, Math.round(input.minMatchScore ?? existing.minMatchScore ?? 68))
  );
  const allowDirectPortal =
    input.allowDirectPortal !== undefined
      ? Boolean(input.allowDirectPortal)
      : existing.allowDirectPortal;
  const allowVerifiedEmail =
    input.allowVerifiedEmail !== undefined
      ? Boolean(input.allowVerifiedEmail)
      : existing.allowVerifiedEmail;
  const queueManualPortals =
    input.queueManualPortals !== undefined
      ? Boolean(input.queueManualPortals)
      : existing.queueManualPortals;
  const lastRunAt = input.lastRunAt !== undefined ? input.lastRunAt : existing.lastRunAt;
  const totalSent = existing.totalSent + Math.max(0, Number(input.addSent || 0));
  const totalManualQueued =
    existing.totalManualQueued + Math.max(0, Number(input.addManualQueued || 0));
  const totalSkipped = existing.totalSkipped + Math.max(0, Number(input.addSkipped || 0));

  db.prepare(
    `INSERT INTO auto_apply_settings (
      uid, enabled, consent_granted, consent_timestamp, min_match_score,
      allow_direct_portal, allow_verified_email, queue_manual_portals,
      last_run_at, total_sent, total_manual_queued, total_skipped, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET
      enabled = excluded.enabled,
      consent_granted = excluded.consent_granted,
      consent_timestamp = excluded.consent_timestamp,
      min_match_score = excluded.min_match_score,
      allow_direct_portal = excluded.allow_direct_portal,
      allow_verified_email = excluded.allow_verified_email,
      queue_manual_portals = excluded.queue_manual_portals,
      last_run_at = excluded.last_run_at,
      total_sent = excluded.total_sent,
      total_manual_queued = excluded.total_manual_queued,
      total_skipped = excluded.total_skipped,
      updated_at = excluded.updated_at`
  ).run(
    cleanUid,
    enabled ? 1 : 0,
    consentGranted ? 1 : 0,
    consentTimestamp,
    minMatchScore,
    allowDirectPortal ? 1 : 0,
    allowVerifiedEmail ? 1 : 0,
    queueManualPortals ? 1 : 0,
    lastRunAt,
    totalSent,
    totalManualQueued,
    totalSkipped,
    now
  );

  return getAutoApplySettings(cleanUid);
}

export function listEnabledAutoApplyUsers(limit = 50): AutoApplySettingsRecord[] {
  const db = getEngineDb();
  const safeLimit = Math.min(200, Math.max(1, Math.floor(limit || 50)));
  const rows = db
    .prepare(
      `SELECT * FROM auto_apply_settings
       WHERE enabled = 1 AND consent_granted = 1
       ORDER BY COALESCE(last_run_at, '') ASC
       LIMIT ?`
    )
    .all(safeLimit) as Array<Record<string, any>>;
  return rows.map(mapAutoApplySettingsRow);
}

export interface AutoApplyRunRecord {
  id: string;
  uid: string;
  status: string;
  offersScanned: number;
  compatibleFound: number;
  transmittedCount: number;
  manualRequiredCount: number;
  skippedCount: number;
  duplicatesPrevented: number;
  summary: Array<{
    companyName: string;
    roleTitle: string;
    officialUrl: string;
    publishedDate?: string;
    score: number;
    outcome:
      | 'transmitted'
      | 'manual_portal_required'
      | 'duplicate_prevented'
      | 'quota_reached'
      | 'skipped';
    channel: string;
    reason: string;
    submissionId?: string;
    proofId?: string;
    stage: string;
  }>;
  createdAt: string;
  completedAt: string;
}

export function createAutoApplyRun(input: {
  uid: string;
  status?: string;
  offersScanned: number;
  compatibleFound: number;
  transmittedCount: number;
  manualRequiredCount: number;
  skippedCount: number;
  duplicatesPrevented: number;
  summary: AutoApplyRunRecord['summary'];
}): AutoApplyRunRecord {
  const db = getEngineDb();
  const id = `aarun_${crypto.randomBytes(8).toString('hex')}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO auto_apply_runs (
      id, uid, status, offers_scanned, compatible_found, transmitted_count,
      manual_required_count, skipped_count, duplicates_prevented, summary_json,
      created_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    clampStr(input.uid, 128),
    clampStr(input.status || 'completed', 40),
    Math.max(0, Math.floor(input.offersScanned)),
    Math.max(0, Math.floor(input.compatibleFound)),
    Math.max(0, Math.floor(input.transmittedCount)),
    Math.max(0, Math.floor(input.manualRequiredCount)),
    Math.max(0, Math.floor(input.skippedCount)),
    Math.max(0, Math.floor(input.duplicatesPrevented)),
    JSON.stringify((input.summary || []).slice(0, 150)),
    now,
    now
  );
  return {
    id,
    uid: clampStr(input.uid, 128),
    status: clampStr(input.status || 'completed', 40),
    offersScanned: Math.max(0, Math.floor(input.offersScanned)),
    compatibleFound: Math.max(0, Math.floor(input.compatibleFound)),
    transmittedCount: Math.max(0, Math.floor(input.transmittedCount)),
    manualRequiredCount: Math.max(0, Math.floor(input.manualRequiredCount)),
    skippedCount: Math.max(0, Math.floor(input.skippedCount)),
    duplicatesPrevented: Math.max(0, Math.floor(input.duplicatesPrevented)),
    summary: (input.summary || []).slice(0, 150),
    createdAt: now,
    completedAt: now,
  };
}

export function listAutoApplyRuns(uid: string, limit = 10): AutoApplyRunRecord[] {
  const db = getEngineDb();
  const cleanUid = clampStr(uid, 128);
  const safeLimit = Math.min(50, Math.max(1, Math.floor(limit || 10)));
  const rows = db
    .prepare('SELECT * FROM auto_apply_runs WHERE uid = ? ORDER BY created_at DESC LIMIT ?')
    .all(cleanUid, safeLimit) as Array<Record<string, any>>;
  return rows.map((r) => {
    let summary: AutoApplyRunRecord['summary'] = [];
    try {
      const parsed = JSON.parse(String(r.summary_json || '[]'));
      if (Array.isArray(parsed)) summary = parsed;
    } catch {
      summary = [];
    }
    return {
      id: String(r.id || ''),
      uid: String(r.uid || ''),
      status: String(r.status || 'completed'),
      offersScanned: Number(r.offers_scanned || 0),
      compatibleFound: Number(r.compatible_found || 0),
      transmittedCount: Number(r.transmitted_count || 0),
      manualRequiredCount: Number(r.manual_required_count || 0),
      skippedCount: Number(r.skipped_count || 0),
      duplicatesPrevented: Number(r.duplicates_prevented || 0),
      summary,
      createdAt: String(r.created_at || ''),
      completedAt: String(r.completed_at || ''),
    };
  });
}

export interface StoredProfileAnalysis {
  uid: string;
  profileHash: string;
  analysis: Record<string, any>;
  completionPercent: number;
  mandatoryComplete: boolean;
  updatedAt: string;
}

export function upsertProfileAnalysis(input: {
  uid: string;
  profileHash: string;
  analysis: Record<string, any>;
  completionPercent: number;
  mandatoryComplete: boolean;
}): StoredProfileAnalysis {
  const db = getEngineDb();
  const cleanUid = clampStr(input.uid, 128);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO profile_analyses (
      uid, profile_hash, analysis_json, completion_percent, mandatory_complete, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET
      profile_hash = excluded.profile_hash,
      analysis_json = excluded.analysis_json,
      completion_percent = excluded.completion_percent,
      mandatory_complete = excluded.mandatory_complete,
      updated_at = excluded.updated_at`
  ).run(
    cleanUid,
    clampStr(input.profileHash, 64),
    JSON.stringify(input.analysis || {}),
    Math.max(0, Math.min(100, Math.round(input.completionPercent))),
    input.mandatoryComplete ? 1 : 0,
    now
  );
  return {
    uid: cleanUid,
    profileHash: clampStr(input.profileHash, 64),
    analysis: input.analysis || {},
    completionPercent: Math.max(0, Math.min(100, Math.round(input.completionPercent))),
    mandatoryComplete: Boolean(input.mandatoryComplete),
    updatedAt: now,
  };
}

export function getProfileAnalysis(uid: string): StoredProfileAnalysis | null {
  const db = getEngineDb();
  const cleanUid = clampStr(uid, 128);
  if (!cleanUid) return null;
  const row = db
    .prepare('SELECT * FROM profile_analyses WHERE uid = ? LIMIT 1')
    .get(cleanUid) as Record<string, any> | undefined;
  if (!row) return null;
  let analysis: Record<string, any> = {};
  try {
    analysis = JSON.parse(String(row.analysis_json || '{}'));
  } catch {
    analysis = {};
  }
  return {
    uid: String(row.uid || ''),
    profileHash: String(row.profile_hash || ''),
    analysis,
    completionPercent: Number(row.completion_percent || 0),
    mandatoryComplete: Boolean(row.mandatory_complete),
    updatedAt: String(row.updated_at || ''),
  };
}

// =============================================================================
// Persistent App Meta (e.g. Auto-Generated Session Secret & Weekly Digest Locks)
// =============================================================================
export function getAppMeta(key: string): string | null {
  const cleanKey = clampStr(key, 120);
  if (!cleanKey) return null;
  const db = getEngineDb();
  const row = db
    .prepare('SELECT value FROM app_meta WHERE key = ? LIMIT 1')
    .get(cleanKey) as { value?: string } | undefined;
  return row && typeof row.value === 'string' ? row.value : null;
}

export function setAppMeta(key: string, value: string): void {
  const cleanKey = clampStr(key, 120);
  if (!cleanKey) return;
  const db = getEngineDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO app_meta (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(cleanKey, String(value ?? '').slice(0, 4000), now);
}

export function getOrCreatePersistentSecret(key: string): string {
  const existing = getAppMeta(key);
  if (existing && existing.length >= 32) {
    return existing;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  const db = getEngineDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT OR IGNORE INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)`
  ).run(clampStr(key, 120), generated, now);
  return getAppMeta(key) || generated;
}

// =============================================================================
// Production Runtime Error Telemetry (Auto-Pruned to Latest 200 Entries)
// =============================================================================
export interface RuntimeErrorLogRecord {
  id: string;
  source: string;
  endpoint: string;
  message: string;
  statusCode: number;
  createdAt: string;
}

export function logRuntimeError(input: {
  source: string;
  endpoint?: string;
  message: string;
  statusCode?: number;
}): RuntimeErrorLogRecord {
  const db = getEngineDb();
  const id = `err_${crypto.randomBytes(8).toString('hex')}`;
  const now = new Date().toISOString();
  const source = clampStr(input.source || 'server', 60);
  const endpoint = clampStr(input.endpoint || '', 180);
  const message = clampStr(input.message || 'Unknown error', 500);
  const statusCode = Number.isFinite(Number(input.statusCode)) ? Number(input.statusCode) : 500;

  try {
    db.prepare(
      `INSERT INTO runtime_error_logs (id, source, endpoint, message, status_code, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, source, endpoint, message, statusCode, now);

    // Keep table compact (latest 200 rows)
    db.prepare(
      `DELETE FROM runtime_error_logs
       WHERE id NOT IN (
         SELECT id FROM runtime_error_logs ORDER BY created_at DESC LIMIT 200
       )`
    ).run();
  } catch {
    // Never crash caller on telemetry write failure
  }

  return { id, source, endpoint, message, statusCode, createdAt: now };
}

export function listRuntimeErrors(limit = 50): RuntimeErrorLogRecord[] {
  const db = getEngineDb();
  const safeLimit = Math.min(200, Math.max(1, Math.floor(limit || 50)));
  const rows = db
    .prepare('SELECT * FROM runtime_error_logs ORDER BY created_at DESC LIMIT ?')
    .all(safeLimit) as Array<Record<string, any>>;
  return rows.map((r) => ({
    id: String(r.id || ''),
    source: String(r.source || 'server'),
    endpoint: String(r.endpoint || ''),
    message: String(r.message || ''),
    statusCode: Number(r.status_code || 500),
    createdAt: String(r.created_at || ''),
  }));
}

// =============================================================================
// Off-Server Backup Download Confinement Helper (Strict Path Traversal Guard)
// =============================================================================
export function resolveEngineBackupFilePath(filename: string): string | null {
  const clean = String(filename || '').trim();
  if (!/^[a-zA-Z0-9._-]+\.sqlite$/.test(clean) || clean.includes('..')) {
    return null;
  }
  const backupsDir = path.resolve(resolveEngineDataDir(), 'backups');
  const resolved = path.resolve(backupsDir, clean);
  if (!resolved.startsWith(backupsDir + path.sep)) {
    return null;
  }
  if (!fs.existsSync(resolved)) {
    return null;
  }
  return resolved;
}

// =============================================================================
// Inbound Recruiter Reply Matching Helper (Email Forwarding -> SQLite CRM)
// =============================================================================
export function applyInboundRecruiterReplyToSubmission(params: {
  uid: string;
  sender: string;
  subject: string;
  snippet: string;
  detectedStage: 'Interview' | 'Offer' | 'Rejected' | 'Follow-up';
}): ApplicationSubmissionRecord | null {
  const submissions = listUserApplicationSubmissions(params.uid, 100);
  if (submissions.length === 0) return null;

  const searchSpace = `${params.sender} ${params.subject} ${params.snippet}`.toLowerCase();
  const senderDomain = (params.sender.match(/@([a-z0-9.-]+)/i)?.[1] || '').toLowerCase();

  const matched = submissions.find((sub) => {
    const compLower = sub.companyName.trim().toLowerCase();
    const compSlug = compLower.replace(/[^a-z0-9]/g, '');
    const roleLower = sub.roleTitle.trim().toLowerCase();
    if (compLower.length >= 3 && searchSpace.includes(compLower)) return true;
    if (compSlug.length >= 4 && senderDomain && senderDomain.includes(compSlug)) return true;
    if (roleLower.length >= 6 && params.subject.toLowerCase().includes(roleLower)) return true;
    return false;
  });

  if (!matched) return null;

  const employerStatus: EmployerApplicationStatus =
    params.detectedStage === 'Interview'
      ? 'interview_scheduled'
      : params.detectedStage === 'Offer'
        ? 'offer_received'
        : params.detectedStage === 'Rejected'
          ? 'rejected'
          : 'message_received';

  const now = new Date().toISOString();
  const replySummary = clampStr(
    `[E-mail recruteur — ${params.sender}] ${params.subject}: ${params.snippet}`,
    2000
  );

  const db = getEngineDb();
  db.prepare(
    `UPDATE application_submissions
     SET employer_status = ?, employer_reply = ?, employer_replied_at = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`
  ).run(employerStatus, replySummary, now, now, matched.id, params.uid);

  return {
    ...matched,
    employerStatus,
    employerReply: replySummary,
    employerRepliedAt: now,
    updatedAt: now,
  };
}

export function subscribeNewsletterEmail(
  rawEmail: string,
  lang = 'en',
  source = 'homepage',
  meta?: {
    country?: string;
    countryCode?: string;
    city?: string;
    deviceType?: string;
    deviceLabel?: string;
    osName?: string;
    browserName?: string;
  }
): { subscribed: boolean; alreadySubscribed: boolean; email: string; totalSubscribers: number } {
  const email = rawEmail.trim().toLowerCase();
  const safeLang = clampStr(lang, 8) || 'en';
  const safeSource = clampStr(source, 40) || 'homepage';
  const country = clampStr(meta?.country || '', 100);
  const countryCode = clampStr(meta?.countryCode || '', 8).toUpperCase();
  const city = clampStr(meta?.city || '', 100);
  const deviceType = clampStr(meta?.deviceType || '', 30);
  const deviceLabel = clampStr(meta?.deviceLabel || '', 60);
  const osName = clampStr(meta?.osName || '', 40);
  const browserName = clampStr(meta?.browserName || '', 40);

  const db = getEngineDb();
  const existing = db
    .prepare('SELECT email FROM newsletter_subscribers WHERE email = ? LIMIT 1')
    .get(email) as { email?: string } | undefined;
  if (existing?.email) {
    // Enrich existing subscriber if geo/device metadata was previously empty
    if (country || deviceType) {
      db.prepare(
        `UPDATE newsletter_subscribers
         SET country = CASE WHEN country = '' THEN ? ELSE country END,
             country_code = CASE WHEN country_code = '' THEN ? ELSE country_code END,
             city = CASE WHEN city = '' THEN ? ELSE city END,
             device_type = CASE WHEN device_type = '' THEN ? ELSE device_type END,
             device_label = CASE WHEN device_label = '' THEN ? ELSE device_label END,
             os_name = CASE WHEN os_name = '' THEN ? ELSE os_name END,
             browser_name = CASE WHEN browser_name = '' THEN ? ELSE browser_name END
         WHERE email = ?`
      ).run(country, countryCode, city, deviceType, deviceLabel, osName, browserName, email);
    }
    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM newsletter_subscribers').get() as { cnt?: number };
    return {
      subscribed: true,
      alreadySubscribed: true,
      email,
      totalSubscribers: Number(countRow?.cnt || 1),
    };
  }
  db.prepare(
    `INSERT INTO newsletter_subscribers (
       email, lang, source, country, country_code, city, device_type, device_label, os_name, browser_name, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    email,
    safeLang,
    safeSource,
    country,
    countryCode,
    city,
    deviceType,
    deviceLabel,
    osName,
    browserName,
    new Date().toISOString()
  );
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM newsletter_subscribers').get() as { cnt?: number };
  return {
    subscribed: true,
    alreadySubscribed: false,
    email,
    totalSubscribers: Number(countRow?.cnt || 1),
  };
}

export function listNewsletterSubscribers(limit = 200): Array<{
  email: string;
  lang: string;
  source: string;
  country: string;
  countryCode: string;
  city: string;
  deviceType: string;
  deviceLabel: string;
  osName: string;
  browserName: string;
  createdAt: string;
}> {
  const db = getEngineDb();
  const rows = db
    .prepare(
      `SELECT email, lang, source, country, country_code, city, device_type, device_label, os_name, browser_name, created_at
       FROM newsletter_subscribers
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(Math.min(1000, Math.max(1, limit))) as Array<Record<string, any>>;
  return rows.map((r) => ({
    email: String(r.email || ''),
    lang: String(r.lang || 'fr'),
    source: String(r.source || 'homepage'),
    country: String(r.country || ''),
    countryCode: String(r.country_code || ''),
    city: String(r.city || ''),
    deviceType: String(r.device_type || ''),
    deviceLabel: String(r.device_label || ''),
    osName: String(r.os_name || ''),
    browserName: String(r.browser_name || ''),
    createdAt: String(r.created_at || ''),
  }));
}

export interface SiteVisitRecord {
  id: number;
  visitorId: string;
  isAuthenticated: boolean;
  uid: string;
  email: string;
  path: string;
  referrer: string;
  lang: string;
  country: string;
  countryCode: string;
  region: string;
  city: string;
  timezone: string;
  geoSource: string;
  deviceType: string;
  deviceLabel: string;
  osName: string;
  browserName: string;
  createdAt: string;
}

export function recordSiteVisit(input: {
  visitorId: string;
  isAuthenticated: boolean;
  uid?: string;
  email?: string;
  path: string;
  referrer?: string;
  lang?: string;
  country?: string;
  countryCode?: string;
  region?: string;
  city?: string;
  timezone?: string;
  geoSource?: string;
  deviceType?: string;
  deviceLabel?: string;
  osName?: string;
  browserName?: string;
  ipAddress?: string;
}): void {
  const db = getEngineDb();
  const visitorId = clampStr(input.visitorId, 80);
  const path = clampStr(input.path || '/', 200) || '/';
  const now = new Date();
  const nowIso = now.toISOString();

  // Deduplicate rapid duplicate pings from the same visitor on the same path within 15 minutes
  if (visitorId) {
    const cutoff = new Date(now.getTime() - 15 * 60 * 1000).toISOString();
    const recent = db
      .prepare(
        `SELECT id, is_authenticated FROM site_visits
         WHERE visitor_id = ? AND path = ? AND created_at >= ?
         ORDER BY id DESC LIMIT 1`
      )
      .get(visitorId, path, cutoff) as { id?: number; is_authenticated?: number } | undefined;
    if (recent?.id) {
      if (input.isAuthenticated && !recent.is_authenticated && input.uid) {
        db.prepare(
          `UPDATE site_visits SET is_authenticated = 1, uid = ?, email = ? WHERE id = ?`
        ).run(clampStr(input.uid, 128), clampStr(input.email || '', 180).toLowerCase(), recent.id);
      }
      return;
    }
  }

  db.prepare(
    `INSERT INTO site_visits (
      visitor_id, is_authenticated, uid, email, path, referrer, lang,
      country, country_code, region, city, timezone, geo_source,
      device_type, device_label, os_name, browser_name, ip_address, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    visitorId,
    input.isAuthenticated ? 1 : 0,
    clampStr(input.uid || '', 128),
    clampStr(input.email || '', 180).toLowerCase(),
    path,
    clampStr(input.referrer || '', 200),
    clampStr(input.lang || 'fr', 8),
    clampStr(input.country || '', 100),
    clampStr(input.countryCode || '', 8).toUpperCase(),
    clampStr(input.region || '', 100),
    clampStr(input.city || '', 100),
    clampStr(input.timezone || '', 80),
    clampStr(input.geoSource || 'none', 20),
    clampStr(input.deviceType || 'Other', 30),
    clampStr(input.deviceLabel || 'Inconnu', 60),
    clampStr(input.osName || 'Inconnu', 40),
    clampStr(input.browserName || 'Inconnu', 40),
    clampStr(input.ipAddress || '', 80),
    nowIso
  );

  // Keep table bounded to 25,000 most recent visits so SQLite stays compact
  db.prepare(
    `DELETE FROM site_visits
     WHERE id < (
       SELECT id FROM site_visits ORDER BY id DESC LIMIT 1 OFFSET 25000
     )`
  ).run();
}

export function getSiteVisitorsAnalyticsForAdmin(options?: {
  periodDays?: number;
  country?: string;
  deviceType?: string;
  authFilter?: 'all' | 'anonymous' | 'authenticated';
  limit?: number;
}): {
  summary: {
    totalVisits: number;
    uniqueVisitors: number;
    anonymousVisits: number;
    authenticatedVisits: number;
    visitsToday: number;
    visitsLast7d: number;
    newsletterTotal: number;
  };
  byDevice: Array<{ deviceType: string; count: number; percent: number }>;
  byCountry: Array<{ country: string; countryCode: string; visits: number; uniqueVisitors: number }>;
  recentVisits: SiteVisitRecord[];
} {
  const db = getEngineDb();
  const periodDays = Math.min(365, Math.max(1, Number(options?.periodDays || 30)));
  const limit = Math.min(300, Math.max(10, Number(options?.limit || 120)));
  const now = Date.now();
  const sinceIso = new Date(now - periodDays * 24 * 60 * 60 * 1000).toISOString();
  const todayIso = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  const last7dIso = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();

  const summaryRow = db
    .prepare(
      `SELECT
         COUNT(*) AS totalVisits,
         COUNT(DISTINCT CASE WHEN visitor_id != '' THEN visitor_id ELSE CAST(id AS TEXT) END) AS uniqueVisitors,
         SUM(CASE WHEN is_authenticated = 0 THEN 1 ELSE 0 END) AS anonymousVisits,
         SUM(CASE WHEN is_authenticated = 1 THEN 1 ELSE 0 END) AS authenticatedVisits
       FROM site_visits
       WHERE created_at >= ?`
    )
    .get(sinceIso) as Record<string, number> | undefined;

  const todayRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM site_visits WHERE created_at >= ?')
    .get(todayIso) as { cnt?: number } | undefined;
  const last7dRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM site_visits WHERE created_at >= ?')
    .get(last7dIso) as { cnt?: number } | undefined;
  const newsletterRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM newsletter_subscribers')
    .get() as { cnt?: number } | undefined;

  const totalVisits = Number(summaryRow?.totalVisits || 0);

  const deviceRows = db
    .prepare(
      `SELECT COALESCE(NULLIF(device_type, ''), 'Other') AS deviceType, COUNT(*) AS cnt
       FROM site_visits
       WHERE created_at >= ?
       GROUP BY deviceType
       ORDER BY cnt DESC`
    )
    .all(sinceIso) as Array<{ deviceType: string; cnt: number }>;

  const byDevice = deviceRows.map((r) => ({
    deviceType: String(r.deviceType || 'Other'),
    count: Number(r.cnt || 0),
    percent: totalVisits > 0 ? Math.round((Number(r.cnt || 0) / totalVisits) * 100) : 0,
  }));

  const countryRows = db
    .prepare(
      `SELECT
         COALESCE(NULLIF(country, ''), 'Non localisé') AS country,
         COALESCE(country_code, '') AS countryCode,
         COUNT(*) AS visits,
         COUNT(DISTINCT CASE WHEN visitor_id != '' THEN visitor_id ELSE CAST(id AS TEXT) END) AS uniqueVisitors
       FROM site_visits
       WHERE created_at >= ?
       GROUP BY country, countryCode
       ORDER BY visits DESC
       LIMIT 40`
    )
    .all(sinceIso) as Array<{ country: string; countryCode: string; visits: number; uniqueVisitors: number }>;

  const whereClauses: string[] = ['created_at >= ?'];
  const params: Array<string | number> = [sinceIso];
  if (options?.country && options.country.trim()) {
    whereClauses.push('(LOWER(country) LIKE ? OR LOWER(country_code) = ?)');
    const q = options.country.trim().toLowerCase();
    params.push(`%${q}%`, q);
  }
  if (options?.deviceType && options.deviceType !== 'all') {
    whereClauses.push('device_type = ?');
    params.push(options.deviceType);
  }
  if (options?.authFilter === 'anonymous') {
    whereClauses.push('is_authenticated = 0');
  } else if (options?.authFilter === 'authenticated') {
    whereClauses.push('is_authenticated = 1');
  }
  params.push(limit);

  const recentRows = db
    .prepare(
      `SELECT id, visitor_id, is_authenticated, uid, email, path, referrer, lang,
              country, country_code, region, city, timezone, geo_source,
              device_type, device_label, os_name, browser_name, created_at
       FROM site_visits
       WHERE ${whereClauses.join(' AND ')}
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(...params) as Array<Record<string, any>>;

  return {
    summary: {
      totalVisits,
      uniqueVisitors: Number(summaryRow?.uniqueVisitors || 0),
      anonymousVisits: Number(summaryRow?.anonymousVisits || 0),
      authenticatedVisits: Number(summaryRow?.authenticatedVisits || 0),
      visitsToday: Number(todayRow?.cnt || 0),
      visitsLast7d: Number(last7dRow?.cnt || 0),
      newsletterTotal: Number(newsletterRow?.cnt || 0),
    },
    byDevice,
    byCountry: countryRows.map((r) => ({
      country: String(r.country || 'Non localisé'),
      countryCode: String(r.countryCode || ''),
      visits: Number(r.visits || 0),
      uniqueVisitors: Number(r.uniqueVisitors || 0),
    })),
    recentVisits: recentRows.map((r) => ({
      id: Number(r.id || 0),
      visitorId: String(r.visitor_id || ''),
      isAuthenticated: Boolean(r.is_authenticated),
      uid: String(r.uid || ''),
      email: String(r.email || ''),
      path: String(r.path || '/'),
      referrer: String(r.referrer || ''),
      lang: String(r.lang || 'fr'),
      country: String(r.country || ''),
      countryCode: String(r.country_code || ''),
      region: String(r.region || ''),
      city: String(r.city || ''),
      timezone: String(r.timezone || ''),
      geoSource: String(r.geo_source || 'none'),
      deviceType: String(r.device_type || 'Other'),
      deviceLabel: String(r.device_label || 'Inconnu'),
      osName: String(r.os_name || 'Inconnu'),
      browserName: String(r.browser_name || 'Inconnu'),
      createdAt: String(r.created_at || ''),
    })),
  };
}

// =============================================================================
// Admin-Configurable Plan Quotas & Monthly Usage Counters
// =============================================================================
export type QuotaPlanId = 'free' | 'candidate_starter' | 'candidate_premium';

export interface PlanQuotaConfigRecord {
  planId: QuotaPlanId;
  monthlySearches: number; // -1 = unlimited
  monthlyManualApplications: number; // -1 = unlimited
  monthlyAutoApplications: number; // 0 = disabled, -1 = unlimited
  maxActiveCampaigns: number; // -1 = unlimited
  maxTargetCompanies: number; // -1 = unlimited
  monthlyCvGenerations: number; // -1 = unlimited
  monthlyCoverLetters: number; // -1 = unlimited
  monthlyAiActions: number; // -1 = unlimited
  monthlyInterviewSimulations: number; // -1 = unlimited
  allowProCvTemplates: boolean;
  allowCvBoostAdvanced: boolean;
  allowCandiboostAdvanced: boolean;
  allowAutoApply: boolean;
  allowAtsOptimization: boolean;
  allowCvGenerator: boolean;
  allowInterviewCoach: boolean;
  allowAiFeatures: boolean;
  allowSalaryAnalysis: boolean;
  allowAdvancedSearch: boolean;
  updatedBy: string;
  updatedAt: string;
}

const DEFAULT_PLAN_QUOTAS: Record<QuotaPlanId, Omit<PlanQuotaConfigRecord, 'updatedBy' | 'updatedAt'>> = {
  free: {
    planId: 'free',
    monthlySearches: 60,
    monthlyManualApplications: 5,
    monthlyAutoApplications: 0,
    maxActiveCampaigns: 0,
    maxTargetCompanies: 0,
    monthlyCvGenerations: 3,
    monthlyCoverLetters: 0,
    monthlyAiActions: 10,
    monthlyInterviewSimulations: 3,
    allowProCvTemplates: false,
    allowCvBoostAdvanced: false,
    allowCandiboostAdvanced: false,
    allowAutoApply: false,
    allowAtsOptimization: false,
    allowCvGenerator: true,
    allowInterviewCoach: true,
    allowAiFeatures: true,
    allowSalaryAnalysis: false,
    allowAdvancedSearch: false,
  },
  candidate_starter: {
    planId: 'candidate_starter',
    monthlySearches: 500,
    monthlyManualApplications: 50,
    monthlyAutoApplications: 0,
    maxActiveCampaigns: 3,
    maxTargetCompanies: 150,
    monthlyCvGenerations: -1,
    monthlyCoverLetters: 0,
    monthlyAiActions: 80,
    monthlyInterviewSimulations: 15,
    allowProCvTemplates: false,
    allowCvBoostAdvanced: false,
    allowCandiboostAdvanced: true,
    allowAutoApply: false,
    allowAtsOptimization: false,
    allowCvGenerator: true,
    allowInterviewCoach: true,
    allowAiFeatures: true,
    allowSalaryAnalysis: true,
    allowAdvancedSearch: true,
  },
  candidate_premium: {
    planId: 'candidate_premium',
    monthlySearches: -1,
    monthlyManualApplications: 250,
    monthlyAutoApplications: 100,
    maxActiveCampaigns: 10,
    maxTargetCompanies: 1000,
    monthlyCvGenerations: -1,
    monthlyCoverLetters: 200,
    monthlyAiActions: 500,
    monthlyInterviewSimulations: 100,
    allowProCvTemplates: true,
    allowCvBoostAdvanced: true,
    allowCandiboostAdvanced: true,
    allowAutoApply: true,
    allowAtsOptimization: true,
    allowCvGenerator: true,
    allowInterviewCoach: true,
    allowAiFeatures: true,
    allowSalaryAnalysis: true,
    allowAdvancedSearch: true,
  },
};

export function normalizeQuotaPlanId(raw: string): QuotaPlanId {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'candidate_starter' || s === 'starter' || s === 'professional') {
    return 'candidate_starter';
  }
  if (s === 'candidate_premium' || s === 'candidate_pro' || s === 'premium' || s === 'pro') {
    return 'candidate_premium';
  }
  return 'free';
}

export function getDefaultPlanQuotaConfig(planId: QuotaPlanId): PlanQuotaConfigRecord {
  const base = DEFAULT_PLAN_QUOTAS[planId] || DEFAULT_PLAN_QUOTAS.free;
  return {
    ...base,
    updatedBy: 'system',
    updatedAt: '',
  };
}

function mapPlanQuotaRow(row: any, fallbackPlanId: QuotaPlanId): PlanQuotaConfigRecord {
  const def = DEFAULT_PLAN_QUOTAS[fallbackPlanId] || DEFAULT_PLAN_QUOTAS.free;
  if (!row) return getDefaultPlanQuotaConfig(fallbackPlanId);
  return {
    planId: normalizeQuotaPlanId(row.plan_id),
    monthlySearches: Number(row.monthly_searches ?? def.monthlySearches),
    monthlyManualApplications: Number(row.monthly_manual_applications ?? def.monthlyManualApplications),
    monthlyAutoApplications: Number(row.monthly_auto_applications ?? def.monthlyAutoApplications),
    maxActiveCampaigns: Number(row.max_active_campaigns ?? def.maxActiveCampaigns),
    maxTargetCompanies: Number(row.max_target_companies ?? def.maxTargetCompanies),
    monthlyCvGenerations: Number(row.monthly_cv_generations ?? def.monthlyCvGenerations),
    monthlyCoverLetters: Number(row.monthly_cover_letters ?? def.monthlyCoverLetters),
    monthlyAiActions: Number(row.monthly_ai_actions ?? def.monthlyAiActions),
    monthlyInterviewSimulations: Number(row.monthly_interview_simulations ?? def.monthlyInterviewSimulations),
    allowProCvTemplates: Boolean(row.allow_pro_cv_templates),
    allowCvBoostAdvanced: Boolean(row.allow_cv_boost_advanced),
    allowCandiboostAdvanced: Boolean(row.allow_candiboost_advanced),
    allowAutoApply: Boolean(row.allow_auto_apply),
    allowAtsOptimization:
      row.allow_ats_optimization !== undefined && row.allow_ats_optimization !== null
        ? Boolean(row.allow_ats_optimization)
        : def.allowAtsOptimization,
    allowCvGenerator:
      row.allow_cv_generator !== undefined && row.allow_cv_generator !== null
        ? Boolean(row.allow_cv_generator)
        : def.allowCvGenerator,
    allowInterviewCoach:
      row.allow_interview_coach !== undefined && row.allow_interview_coach !== null
        ? Boolean(row.allow_interview_coach)
        : def.allowInterviewCoach,
    allowAiFeatures:
      row.allow_ai_features !== undefined && row.allow_ai_features !== null
        ? Boolean(row.allow_ai_features)
        : def.allowAiFeatures,
    allowSalaryAnalysis:
      row.allow_salary_analysis !== undefined && row.allow_salary_analysis !== null
        ? Boolean(row.allow_salary_analysis)
        : def.allowSalaryAnalysis,
    allowAdvancedSearch:
      row.allow_advanced_search !== undefined && row.allow_advanced_search !== null
        ? Boolean(row.allow_advanced_search)
        : def.allowAdvancedSearch,
    updatedBy: String(row.updated_by || 'system'),
    updatedAt: String(row.updated_at || ''),
  };
}

export function getPlanQuotaConfig(rawPlanId: string): PlanQuotaConfigRecord {
  const planId = normalizeQuotaPlanId(rawPlanId);
  const db = getEngineDb();
  const row = db
    .prepare('SELECT * FROM plan_quota_configs WHERE plan_id = ? LIMIT 1')
    .get(planId) as any;
  return mapPlanQuotaRow(row, planId);
}

export function getAllPlanQuotaConfigs(): PlanQuotaConfigRecord[] {
  const order: QuotaPlanId[] = ['free', 'candidate_starter', 'candidate_premium'];
  return order.map((planId) => getPlanQuotaConfig(planId));
}

export function updatePlanQuotaConfig(
  rawPlanId: string,
  patch: Partial<Omit<PlanQuotaConfigRecord, 'planId' | 'updatedBy' | 'updatedAt'>>,
  updatedBy: string
): PlanQuotaConfigRecord {
  const planId = normalizeQuotaPlanId(rawPlanId);
  const current = getPlanQuotaConfig(planId);
  const clampQuota = (v: unknown, fallback: number, maxVal = 100_000): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    const rounded = Math.trunc(n);
    if (rounded < -1) return -1;
    return Math.min(maxVal, rounded);
  };

  const next: PlanQuotaConfigRecord = {
    planId,
    monthlySearches: clampQuota(patch.monthlySearches, current.monthlySearches),
    monthlyManualApplications: clampQuota(
      patch.monthlyManualApplications,
      current.monthlyManualApplications
    ),
    monthlyAutoApplications: clampQuota(
      patch.monthlyAutoApplications,
      current.monthlyAutoApplications
    ),
    maxActiveCampaigns: clampQuota(patch.maxActiveCampaigns, current.maxActiveCampaigns, 500),
    maxTargetCompanies: clampQuota(patch.maxTargetCompanies, current.maxTargetCompanies, 50_000),
    monthlyCvGenerations: clampQuota(patch.monthlyCvGenerations, current.monthlyCvGenerations),
    monthlyCoverLetters: clampQuota(patch.monthlyCoverLetters, current.monthlyCoverLetters),
    monthlyAiActions: clampQuota(patch.monthlyAiActions, current.monthlyAiActions),
    monthlyInterviewSimulations: clampQuota(
      patch.monthlyInterviewSimulations,
      current.monthlyInterviewSimulations
    ),
    allowProCvTemplates:
      typeof patch.allowProCvTemplates === 'boolean'
        ? patch.allowProCvTemplates
        : current.allowProCvTemplates,
    allowCvBoostAdvanced:
      typeof patch.allowCvBoostAdvanced === 'boolean'
        ? patch.allowCvBoostAdvanced
        : current.allowCvBoostAdvanced,
    allowCandiboostAdvanced:
      typeof patch.allowCandiboostAdvanced === 'boolean'
        ? patch.allowCandiboostAdvanced
        : current.allowCandiboostAdvanced,
    allowAutoApply:
      typeof patch.allowAutoApply === 'boolean' ? patch.allowAutoApply : current.allowAutoApply,
    allowAtsOptimization:
      typeof patch.allowAtsOptimization === 'boolean'
        ? patch.allowAtsOptimization
        : current.allowAtsOptimization,
    allowCvGenerator:
      typeof patch.allowCvGenerator === 'boolean'
        ? patch.allowCvGenerator
        : current.allowCvGenerator,
    allowInterviewCoach:
      typeof patch.allowInterviewCoach === 'boolean'
        ? patch.allowInterviewCoach
        : current.allowInterviewCoach,
    allowAiFeatures:
      typeof patch.allowAiFeatures === 'boolean' ? patch.allowAiFeatures : current.allowAiFeatures,
    allowSalaryAnalysis:
      typeof patch.allowSalaryAnalysis === 'boolean'
        ? patch.allowSalaryAnalysis
        : current.allowSalaryAnalysis,
    allowAdvancedSearch:
      typeof patch.allowAdvancedSearch === 'boolean'
        ? patch.allowAdvancedSearch
        : current.allowAdvancedSearch,
    updatedBy: clampStr(updatedBy || 'admin', 160),
    updatedAt: new Date().toISOString(),
  };

  const db = getEngineDb();
  db.prepare(
    `INSERT INTO plan_quota_configs (
      plan_id, monthly_searches, monthly_manual_applications, monthly_auto_applications,
      max_active_campaigns, max_target_companies, monthly_cv_generations,
      monthly_cover_letters, monthly_ai_actions, monthly_interview_simulations,
      allow_pro_cv_templates, allow_cv_boost_advanced, allow_candiboost_advanced,
      allow_auto_apply, allow_ats_optimization, allow_cv_generator,
      allow_interview_coach, allow_ai_features, allow_salary_analysis, allow_advanced_search,
      updated_by, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(plan_id) DO UPDATE SET
      monthly_searches = excluded.monthly_searches,
      monthly_manual_applications = excluded.monthly_manual_applications,
      monthly_auto_applications = excluded.monthly_auto_applications,
      max_active_campaigns = excluded.max_active_campaigns,
      max_target_companies = excluded.max_target_companies,
      monthly_cv_generations = excluded.monthly_cv_generations,
      monthly_cover_letters = excluded.monthly_cover_letters,
      monthly_ai_actions = excluded.monthly_ai_actions,
      monthly_interview_simulations = excluded.monthly_interview_simulations,
      allow_pro_cv_templates = excluded.allow_pro_cv_templates,
      allow_cv_boost_advanced = excluded.allow_cv_boost_advanced,
      allow_candiboost_advanced = excluded.allow_candiboost_advanced,
      allow_auto_apply = excluded.allow_auto_apply,
      allow_ats_optimization = excluded.allow_ats_optimization,
      allow_cv_generator = excluded.allow_cv_generator,
      allow_interview_coach = excluded.allow_interview_coach,
      allow_ai_features = excluded.allow_ai_features,
      allow_salary_analysis = excluded.allow_salary_analysis,
      allow_advanced_search = excluded.allow_advanced_search,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at`
  ).run(
    next.planId,
    next.monthlySearches,
    next.monthlyManualApplications,
    next.monthlyAutoApplications,
    next.maxActiveCampaigns,
    next.maxTargetCompanies,
    next.monthlyCvGenerations,
    next.monthlyCoverLetters,
    next.monthlyAiActions,
    next.monthlyInterviewSimulations,
    next.allowProCvTemplates ? 1 : 0,
    next.allowCvBoostAdvanced ? 1 : 0,
    next.allowCandiboostAdvanced ? 1 : 0,
    next.allowAutoApply ? 1 : 0,
    next.allowAtsOptimization ? 1 : 0,
    next.allowCvGenerator ? 1 : 0,
    next.allowInterviewCoach ? 1 : 0,
    next.allowAiFeatures ? 1 : 0,
    next.allowSalaryAnalysis ? 1 : 0,
    next.allowAdvancedSearch ? 1 : 0,
    next.updatedBy,
    next.updatedAt
  );

  writeAuditLog({
    actorUid: next.updatedBy,
    actorEmail: next.updatedBy.includes('@') ? next.updatedBy : '',
    actorRole: 'admin',
    action: 'admin_update_plan_quota',
    targetType: 'plan_quota',
    targetId: next.planId,
    details: {
      monthlySearches: next.monthlySearches,
      monthlyManualApplications: next.monthlyManualApplications,
      monthlyAutoApplications: next.monthlyAutoApplications,
      maxActiveCampaigns: next.maxActiveCampaigns,
      maxTargetCompanies: next.maxTargetCompanies,
      monthlyCvGenerations: next.monthlyCvGenerations,
      monthlyCoverLetters: next.monthlyCoverLetters,
      monthlyAiActions: next.monthlyAiActions,
      monthlyInterviewSimulations: next.monthlyInterviewSimulations,
      allowProCvTemplates: next.allowProCvTemplates,
      allowCvBoostAdvanced: next.allowCvBoostAdvanced,
      allowCandiboostAdvanced: next.allowCandiboostAdvanced,
      allowAutoApply: next.allowAutoApply,
    },
  });

  return next;
}

export function getCurrentMonthStartIso(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)).toISOString();
}

export function countUserApplicationsInCurrentMonth(userId: string): {
  total: number;
  manual: number;
  auto: number;
} {
  const cleanUid = clampStr(userId, 128);
  if (!cleanUid) return { total: 0, manual: 0, auto: 0 };
  const db = getEngineDb();
  const monthStart = getCurrentMonthStartIso();
  const rows = db
    .prepare(
      `SELECT submission_source, COUNT(*) AS cnt
       FROM application_submissions
       WHERE user_id = ?
         AND delivery_status != 'failed'
         AND created_at >= ?
       GROUP BY submission_source`
    )
    .all(cleanUid, monthStart) as Array<{ submission_source?: string; cnt?: number }>;

  let manual = 0;
  let auto = 0;
  for (const row of rows) {
    const count = Number(row.cnt || 0);
    if (row.submission_source === 'auto_apply') {
      auto += count;
    } else {
      manual += count;
    }
  }
  return { total: manual + auto, manual, auto };
}

// =============================================================================
// Interview Simulation Final Evaluation Reports & Progress Tracking
// =============================================================================
export interface InterviewAnswerImprovement {
  question: string;
  userAnswerSummary: string;
  issue: string;
  betterPhrasing: string;
}

export interface InterviewPracticeExercise {
  title: string;
  duration: string;
  instructions: string;
}

export interface InterviewBehavioralInsights {
  consentGranted: boolean;
  disclaimer: string;
  wordsPerMinute: number;
  hesitationCount: number;
  longPauseCount: number;
  avgPauseSeconds: number;
  vocalEnergyStability: string;
  cameraObserved: boolean;
  gazeNote?: string;
  postureNote?: string;
  observations: string[];
  exercises: string[];
}

export interface InterviewVigilanceIndicators {
  consentGranted: boolean;
  disclaimer: string;
  tabSwitchCount: number;
  windowBlurCount: number;
  pasteEventCount: number;
  notes: string[];
}

export interface InterviewFinalReport {
  overallScore: number;
  clarityScore: number;
  starScore: number;
  relevanceScore: number;
  answerQualityScore?: number;
  oralCommunicationScore?: number;
  hesitationManagementScore?: number;
  executiveSummary: string;
  strengths: string[];
  weaknesses: string[];
  answersToImprove: InterviewAnswerImprovement[];
  recommendations: string[];
  preparationPlan: Array<{ step: string; focus: string; action: string }>;
  practiceExercises?: InterviewPracticeExercise[];
  behavioralInsights?: InterviewBehavioralInsights | null;
  vigilanceIndicators?: InterviewVigilanceIndicators | null;
}

export interface InterviewSessionRecord {
  id: string;
  userId: string;
  roleTitle: string;
  companyName: string;
  lang: string;
  overallScore: number;
  clarityScore: number;
  starScore: number;
  relevanceScore: number;
  questionsAnswered: number;
  report: InterviewFinalReport;
  createdAt: string;
}

export function saveInterviewSession(input: {
  userId: string;
  roleTitle: string;
  companyName?: string;
  lang?: string;
  questionsAnswered: number;
  report: InterviewFinalReport;
}): InterviewSessionRecord {
  const db = getEngineDb();
  const id = `intv_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();
  const clampScore = (v: unknown) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));

  const rawBehavioral = input.report.behavioralInsights;
  const cleanBehavioral: InterviewBehavioralInsights | null =
    rawBehavioral && rawBehavioral.consentGranted
      ? {
          consentGranted: true,
          disclaimer: clampStr(rawBehavioral.disclaimer || '', 600),
          wordsPerMinute: Math.max(0, Math.min(300, Math.round(Number(rawBehavioral.wordsPerMinute) || 0))),
          hesitationCount: Math.max(0, Math.min(500, Math.round(Number(rawBehavioral.hesitationCount) || 0))),
          longPauseCount: Math.max(0, Math.min(200, Math.round(Number(rawBehavioral.longPauseCount) || 0))),
          avgPauseSeconds: Math.max(0, Math.min(60, Number(rawBehavioral.avgPauseSeconds) || 0)),
          vocalEnergyStability: clampStr(String(rawBehavioral.vocalEnergyStability || 'insufficient_data'), 40),
          cameraObserved: Boolean(rawBehavioral.cameraObserved),
          gazeNote: rawBehavioral.gazeNote ? clampStr(rawBehavioral.gazeNote, 320) : undefined,
          postureNote: rawBehavioral.postureNote ? clampStr(rawBehavioral.postureNote, 320) : undefined,
          observations: (Array.isArray(rawBehavioral.observations) ? rawBehavioral.observations : [])
            .map((s) => clampStr(String(s || ''), 400))
            .filter(Boolean)
            .slice(0, 6),
          exercises: (Array.isArray(rawBehavioral.exercises) ? rawBehavioral.exercises : [])
            .map((s) => clampStr(String(s || ''), 400))
            .filter(Boolean)
            .slice(0, 5),
        }
      : null;

  const rawVigilance = input.report.vigilanceIndicators;
  const cleanVigilance: InterviewVigilanceIndicators | null =
    rawVigilance && rawVigilance.consentGranted
      ? {
          consentGranted: true,
          disclaimer: clampStr(rawVigilance.disclaimer || '', 600),
          tabSwitchCount: Math.max(0, Math.min(500, Math.round(Number(rawVigilance.tabSwitchCount) || 0))),
          windowBlurCount: Math.max(0, Math.min(500, Math.round(Number(rawVigilance.windowBlurCount) || 0))),
          pasteEventCount: Math.max(0, Math.min(500, Math.round(Number(rawVigilance.pasteEventCount) || 0))),
          notes: (Array.isArray(rawVigilance.notes) ? rawVigilance.notes : [])
            .map((s) => clampStr(String(s || ''), 400))
            .filter(Boolean)
            .slice(0, 6),
        }
      : null;

  const cleanReport: InterviewFinalReport = {
    overallScore: clampScore(input.report.overallScore),
    clarityScore: clampScore(input.report.clarityScore),
    starScore: clampScore(input.report.starScore),
    relevanceScore: clampScore(input.report.relevanceScore),
    answerQualityScore:
      typeof input.report.answerQualityScore === 'number'
        ? clampScore(input.report.answerQualityScore)
        : clampScore(input.report.overallScore),
    oralCommunicationScore:
      typeof input.report.oralCommunicationScore === 'number'
        ? clampScore(input.report.oralCommunicationScore)
        : clampScore(input.report.clarityScore),
    hesitationManagementScore:
      typeof input.report.hesitationManagementScore === 'number'
        ? clampScore(input.report.hesitationManagementScore)
        : clampScore(input.report.clarityScore),
    executiveSummary: clampStr(input.report.executiveSummary || '', 2000),
    strengths: (Array.isArray(input.report.strengths) ? input.report.strengths : [])
      .map((s) => clampStr(String(s || ''), 400))
      .filter(Boolean)
      .slice(0, 8),
    weaknesses: (Array.isArray(input.report.weaknesses) ? input.report.weaknesses : [])
      .map((s) => clampStr(String(s || ''), 400))
      .filter(Boolean)
      .slice(0, 8),
    answersToImprove: (Array.isArray(input.report.answersToImprove)
      ? input.report.answersToImprove
      : []
    )
      .slice(0, 6)
      .map((item) => ({
        question: clampStr(String(item?.question || ''), 400),
        userAnswerSummary: clampStr(String(item?.userAnswerSummary || ''), 500),
        issue: clampStr(String(item?.issue || ''), 400),
        betterPhrasing: clampStr(String(item?.betterPhrasing || ''), 900),
      }))
      .filter((item) => item.question || item.betterPhrasing),
    recommendations: (Array.isArray(input.report.recommendations)
      ? input.report.recommendations
      : []
    )
      .map((s) => clampStr(String(s || ''), 400))
      .filter(Boolean)
      .slice(0, 8),
    preparationPlan: (Array.isArray(input.report.preparationPlan)
      ? input.report.preparationPlan
      : []
    )
      .slice(0, 6)
      .map((step) => ({
        step: clampStr(String(step?.step || ''), 80),
        focus: clampStr(String(step?.focus || ''), 160),
        action: clampStr(String(step?.action || ''), 400),
      }))
      .filter((step) => step.action),
    practiceExercises: (Array.isArray(input.report.practiceExercises)
      ? input.report.practiceExercises
      : []
    )
      .slice(0, 5)
      .map((ex) => ({
        title: clampStr(String(ex?.title || ''), 140),
        duration: clampStr(String(ex?.duration || ''), 40),
        instructions: clampStr(String(ex?.instructions || ''), 450),
      }))
      .filter((ex) => ex.title && ex.instructions),
    behavioralInsights: cleanBehavioral,
    vigilanceIndicators: cleanVigilance,
  };

  db.prepare(
    `INSERT INTO interview_sessions (
      id, user_id, role_title, company_name, lang,
      overall_score, clarity_score, star_score, relevance_score,
      questions_answered, report_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    clampStr(input.userId, 128),
    clampStr(input.roleTitle || 'General Role', 180),
    clampStr(input.companyName || '', 160),
    clampStr(input.lang || 'en', 8),
    cleanReport.overallScore,
    cleanReport.clarityScore,
    cleanReport.starScore,
    cleanReport.relevanceScore,
    Math.max(0, Math.min(50, Math.round(Number(input.questionsAnswered) || 0))),
    JSON.stringify(cleanReport),
    now
  );

  return {
    id,
    userId: clampStr(input.userId, 128),
    roleTitle: clampStr(input.roleTitle || 'General Role', 180),
    companyName: clampStr(input.companyName || '', 160),
    lang: clampStr(input.lang || 'en', 8),
    overallScore: cleanReport.overallScore,
    clarityScore: cleanReport.clarityScore,
    starScore: cleanReport.starScore,
    relevanceScore: cleanReport.relevanceScore,
    questionsAnswered: Math.max(0, Math.min(50, Math.round(Number(input.questionsAnswered) || 0))),
    report: cleanReport,
    createdAt: now,
  };
}

export function listUserInterviewSessions(userId: string, limit = 25): InterviewSessionRecord[] {
  const cleanUid = clampStr(userId, 128);
  if (!cleanUid) return [];
  const db = getEngineDb();
  const safeLimit = Math.max(1, Math.min(100, Math.round(limit)));
  const rows = db
    .prepare(
      `SELECT * FROM interview_sessions
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(cleanUid, safeLimit) as any[];

  return rows.map((row) => {
    let parsedReport: InterviewFinalReport = {
      overallScore: Number(row.overall_score || 0),
      clarityScore: Number(row.clarity_score || 0),
      starScore: Number(row.star_score || 0),
      relevanceScore: Number(row.relevance_score || 0),
      executiveSummary: '',
      strengths: [],
      weaknesses: [],
      answersToImprove: [],
      recommendations: [],
      preparationPlan: [],
    };
    try {
      const obj = JSON.parse(String(row.report_json || '{}'));
      if (obj && typeof obj === 'object') {
        parsedReport = { ...parsedReport, ...obj };
      }
    } catch {
      // ignore malformed JSON
    }
    return {
      id: String(row.id),
      userId: String(row.user_id),
      roleTitle: String(row.role_title || ''),
      companyName: String(row.company_name || ''),
      lang: String(row.lang || 'en'),
      overallScore: Number(row.overall_score || 0),
      clarityScore: Number(row.clarity_score || 0),
      starScore: Number(row.star_score || 0),
      relevanceScore: Number(row.relevance_score || 0),
      questionsAnswered: Number(row.questions_answered || 0),
      report: parsedReport,
      createdAt: String(row.created_at || ''),
    };
  });
}

export function deleteUserInterviewSession(userId: string, sessionId: string): boolean {
  const cleanUid = clampStr(userId, 128);
  const cleanId = clampStr(sessionId, 128);
  if (!cleanUid || !cleanId) return false;
  const db = getEngineDb();
  const info = db
    .prepare(`DELETE FROM interview_sessions WHERE id = ? AND user_id = ?`)
    .run(cleanId, cleanUid);
  return Number(info.changes || 0) > 0;
}

export function countUserInterviewsInCurrentMonth(userId: string): number {
  const cleanUid = clampStr(userId, 128);
  if (!cleanUid) return 0;
  const db = getEngineDb();
  const monthStart = getCurrentMonthStartIso();
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM interview_sessions
       WHERE user_id = ? AND created_at >= ?`
    )
    .get(cleanUid, monthStart) as { cnt?: number } | undefined;
  return Number(row?.cnt || 0);
}

// =============================================================================
// Smart Campaigns, Dual-Engine Discovery Opportunities & Excluded Companies
// =============================================================================

export type CampaignStatus = 'draft' | 'active' | 'paused' | 'completed';
export type CampaignEngineSource = 'api_discovery' | 'hidden_discovery' | 'employer_direct';
export type CampaignMatchTier = 'excellent' | 'strong' | 'interesting' | 'low';
export type CampaignOpportunityStatus =
  | 'discovered'
  | 'analyzing'
  | 'verified'
  | 'matched'
  | 'prepared'
  | 'pending_apply'
  | 'sent'
  | 'confirmed'
  | 'action_required'
  | 'reply_received'
  | 'interview'
  | 'offer'
  | 'rejected'
  | 'expired'
  | 'failed'
  | 'excluded';

export interface CampaignStatsSnapshot {
  apisQueried: number;
  hiddenSourcesExplored: number;
  offersDiscovered: number;
  apiDiscovered: number;
  hiddenDiscovered: number;
  verifiedOffers: number;
  matchedOffers: number;
  companiesIdentified: number;
  preparedCount: number;
  pendingCount: number;
  sentCount: number;
  openedCount: number;
  confirmedCount: number;
  repliesReceived: number;
  interviewsCount: number;
  offersCount: number;
  responseRate: number;
  actionRequiredCount: number;
  failedCount: number;
  excludedFiltered: number;
}

export interface CampaignSearchProfile {
  primaryRoles: string[];
  expandedRoles: string[];
  coreSkills: string[];
  qualificationKeywords: string[];
  targetLocations: string[];
  workModes: string[];
  contractTypes: string[];
  summary: string;
  analyzedAt: string;
}

export interface CampaignRecord {
  id: string;
  userId: string;
  name: string;
  status: CampaignStatus;
  currentSituation: string;
  professions: string[];
  jobTitles: string[];
  sectors: string[];
  skills: string[];
  educationLevel: string;
  certifications: string[];
  countries: string[];
  cities: string[];
  mobility: string;
  radiusKm: number;
  workModes: string[];
  contractTypes: string[];
  salaryMin: number;
  salaryMax: number;
  salaryCurrency: string;
  experienceLevel: string;
  languages: string[];
  availability: string;
  workAuthorization: string;
  essentialCriteria: string[];
  visaSponsorshipRequired: boolean;
  cvVersionId: string;
  cvVersionName: string;
  conversationSummary: string;
  searchProfile: CampaignSearchProfile | null;
  targetCompanies: string[];
  excludedCompanies: string[];
  emailSignature: string;
  autoApplyEnabled: boolean;
  consentGranted: boolean;
  consentTimestamp: string | null;
  minMatchScore: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
  stats: CampaignStatsSnapshot;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignOpportunityEvent {
  at: string;
  status: string;
  note: string;
}

export interface CampaignOpportunityRecord {
  id: string;
  campaignId: string;
  userId: string;
  engineSource: CampaignEngineSource;
  sourceName: string;
  companyId: string;
  companyName: string;
  roleTitle: string;
  location: string;
  country: string;
  workMode: string;
  contractType: string;
  salaryRange: string;
  officialUrl: string;
  publishedDate: string;
  description: string;
  skills: string[];
  matchScore: number;
  matchTier: CampaignMatchTier;
  matchReasons: string[];
  verificationStatus: string;
  dedupHash: string;
  status: CampaignOpportunityStatus;
  submissionId: string;
  tailoredCvNote: string;
  coverLetterPreview: string;
  deliveryMethod: string;
  errorMessage: string;
  openedAt: string | null;
  formAnswers: StoredFormQuestionAnswer[];
  scheduledSendAt: string | null;
  events: CampaignOpportunityEvent[];
  discoveredAt: string;
  updatedAt: string;
}

export interface CampaignRunRecord {
  id: string;
  campaignId: string;
  userId: string;
  trigger: 'manual' | 'worker' | 'cron';
  status: 'running' | 'completed' | 'partial' | 'failed';
  apiProviders: string[];
  hiddenSources: string[];
  apiDiscoveredCount: number;
  hiddenDiscoveredCount: number;
  verifiedCount: number;
  matchedCount: number;
  excludedFilteredCount: number;
  duplicatesRemovedCount: number;
  companiesIdentifiedCount: number;
  preparedCount: number;
  sentCount: number;
  actionRequiredCount: number;
  failedCount: number;
  engineAError: string;
  engineBError: string;
  startedAt: string;
  finishedAt: string | null;
}

export interface UserExcludedCompanyRecord {
  id: string;
  userId: string;
  companyName: string;
  normalizedKey: string;
  reason: string;
  createdAt: string;
}

export type CampaignActivityEventType =
  | 'campaign_created'
  | 'campaign_updated'
  | 'campaign_paused'
  | 'campaign_resumed'
  | 'campaign_deleted'
  | 'search_started'
  | 'search_completed'
  | 'opportunities_discovered'
  | 'application_sent'
  | 'application_opened'
  | 'application_status_updated'
  | 'background_run_completed';

export interface CampaignActivityLogRecord {
  id: string;
  userId: string;
  campaignId: string;
  campaignName: string;
  eventType: CampaignActivityEventType;
  title: string;
  description: string;
  metadata: Record<string, any>;
  createdAt: string;
}

export interface JobBoostBadgeRecord {
  id: string;
  titleFr: string;
  titleEn: string;
  descriptionFr: string;
  descriptionEn: string;
  unlocked: boolean;
  current: number;
  target: number;
  unlockedAt: string | null;
}

export interface JobBoostDashboardOverview {
  metrics: {
    thisMonth: number;
    thisMonthRuns: number;
    thisMonthSent: number;
    thisMonthDiscovered: number;
    sent: number;
    opened: number;
    activeCampaigns: number;
    totalCampaigns: number;
    totalOpportunities: number;
    repliesReceived: number;
    interviewsCount: number;
    offersCount: number;
    monthKey: string;
  };
  pacing?: {
    queuedCount: number;
    nextScheduledSendAt: string | null;
    perCampaignQueued: Record<string, number>;
  };
  badges: JobBoostBadgeRecord[];
  activityLog: CampaignActivityLogRecord[];
}

function safeJsonArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((x) => clampStr(String(x || ''), 120)).filter(Boolean);
  }
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed)
      ? parsed.map((x) => clampStr(String(x || ''), 120)).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

export function defaultCampaignStats(): CampaignStatsSnapshot {
  return {
    apisQueried: 0,
    hiddenSourcesExplored: 0,
    offersDiscovered: 0,
    apiDiscovered: 0,
    hiddenDiscovered: 0,
    verifiedOffers: 0,
    matchedOffers: 0,
    companiesIdentified: 0,
    preparedCount: 0,
    pendingCount: 0,
    sentCount: 0,
    openedCount: 0,
    confirmedCount: 0,
    repliesReceived: 0,
    interviewsCount: 0,
    offersCount: 0,
    responseRate: 0,
    actionRequiredCount: 0,
    failedCount: 0,
    excludedFiltered: 0,
  };
}

export function classifyMatchTier(score: number): CampaignMatchTier {
  if (score >= 95) return 'excellent';
  if (score >= 85) return 'strong';
  if (score >= 70) return 'interesting';
  return 'low';
}

function mapCampaignRow(row: any): CampaignRecord {
  let stats = defaultCampaignStats();
  try {
    const parsed = JSON.parse(String(row.stats_json || '{}'));
    if (parsed && typeof parsed === 'object') {
      stats = { ...stats, ...parsed };
    }
  } catch {
    // keep default
  }
  let searchProfile: CampaignSearchProfile | null = null;
  try {
    const parsedProfile = JSON.parse(String(row.search_profile_json || '{}'));
    if (parsedProfile && typeof parsedProfile === 'object' && Array.isArray(parsedProfile.primaryRoles)) {
      searchProfile = parsedProfile as CampaignSearchProfile;
    }
  } catch {
    searchProfile = null;
  }
  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name || 'Campagne'),
    status: (['draft', 'active', 'paused', 'completed'].includes(String(row.status))
      ? String(row.status)
      : 'draft') as CampaignStatus,
    currentSituation: String(row.current_situation || ''),
    professions: safeJsonArray(row.professions_json),
    jobTitles: safeJsonArray(row.job_titles_json),
    sectors: safeJsonArray(row.sectors_json),
    skills: safeJsonArray(row.skills_json),
    educationLevel: String(row.education_level || ''),
    certifications: safeJsonArray(row.certifications_json),
    countries: safeJsonArray(row.countries_json),
    cities: safeJsonArray(row.cities_json),
    mobility: String(row.mobility || ''),
    radiusKm: Number(row.radius_km || 50),
    workModes: safeJsonArray(row.work_modes_json),
    contractTypes: safeJsonArray(row.contract_types_json),
    salaryMin: Number(row.salary_min || 0),
    salaryMax: Number(row.salary_max || 0),
    salaryCurrency: String(row.salary_currency || 'EUR'),
    experienceLevel: String(row.experience_level || ''),
    languages: safeJsonArray(row.languages_json),
    availability: String(row.availability || ''),
    workAuthorization: String(row.work_authorization || ''),
    essentialCriteria: safeJsonArray(row.essential_criteria_json),
    visaSponsorshipRequired: Boolean(row.visa_sponsorship_required),
    cvVersionId: String(row.cv_version_id || ''),
    cvVersionName: String(row.cv_version_name || ''),
    conversationSummary: String(row.conversation_summary || ''),
    searchProfile,
    targetCompanies: safeJsonArray(row.target_companies_json),
    excludedCompanies: safeJsonArray(row.excluded_companies_json),
    emailSignature: String(row.email_signature || ''),
    autoApplyEnabled: Boolean(row.auto_apply_enabled),
    consentGranted: Boolean(row.consent_granted),
    consentTimestamp: row.consent_timestamp ? String(row.consent_timestamp) : null,
    minMatchScore: Number(row.min_match_score || 70),
    lastRunAt: row.last_run_at ? String(row.last_run_at) : null,
    nextRunAt: row.next_run_at ? String(row.next_run_at) : null,
    stats,
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function mapCampaignOpportunityRow(row: any): CampaignOpportunityRecord {
  let events: CampaignOpportunityEvent[] = [];
  try {
    const parsed = JSON.parse(String(row.events_json || '[]'));
    if (Array.isArray(parsed)) events = parsed;
  } catch {
    events = [];
  }
  const matchScore = Number(row.match_score || 0);
  const rawTier = String(row.match_tier || '');
  const matchTier: CampaignMatchTier =
    rawTier === 'excellent' || rawTier === 'strong' || rawTier === 'interesting' || rawTier === 'low'
      ? rawTier
      : classifyMatchTier(matchScore);
  return {
    id: String(row.id),
    campaignId: String(row.campaign_id),
    userId: String(row.user_id),
    engineSource: (['api_discovery', 'hidden_discovery', 'employer_direct'].includes(String(row.engine_source))
      ? String(row.engine_source)
      : 'api_discovery') as CampaignEngineSource,
    sourceName: String(row.source_name || ''),
    companyId: String(row.company_id || ''),
    companyName: String(row.company_name || ''),
    roleTitle: String(row.role_title || ''),
    location: String(row.location || ''),
    country: String(row.country || ''),
    workMode: String(row.work_mode || 'Hybrid'),
    contractType: String(row.contract_type || 'Full-time'),
    salaryRange: String(row.salary_range || ''),
    officialUrl: String(row.official_url || ''),
    publishedDate: String(row.published_date || ''),
    description: String(row.description || ''),
    skills: safeJsonArray(row.skills_json),
    matchScore,
    matchTier,
    matchReasons: safeJsonArray(row.match_reasons_json),
    verificationStatus: String(row.verification_status || 'Verified'),
    dedupHash: String(row.dedup_hash || ''),
    status: String(row.status || 'discovered') as CampaignOpportunityStatus,
    submissionId: String(row.submission_id || ''),
    tailoredCvNote: String(row.tailored_cv_note || ''),
    coverLetterPreview: String(row.cover_letter_preview || ''),
    deliveryMethod: String(row.delivery_method || ''),
    errorMessage: String(row.error_message || ''),
    openedAt: row.opened_at ? String(row.opened_at) : null,
    formAnswers: safeJsonParse<StoredFormQuestionAnswer[]>(row.form_answers_json, []),
    scheduledSendAt: row.scheduled_send_at ? String(row.scheduled_send_at) : null,
    events,
    discoveredAt: String(row.discovered_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function mapCampaignRunRow(row: any): CampaignRunRecord {
  return {
    id: String(row.id),
    campaignId: String(row.campaign_id),
    userId: String(row.user_id),
    trigger: (['manual', 'worker', 'cron'].includes(String(row.trigger))
      ? String(row.trigger)
      : 'manual') as CampaignRunRecord['trigger'],
    status: (['running', 'completed', 'partial', 'failed'].includes(String(row.status))
      ? String(row.status)
      : 'completed') as CampaignRunRecord['status'],
    apiProviders: safeJsonArray(row.api_providers_json),
    hiddenSources: safeJsonArray(row.hidden_sources_json),
    apiDiscoveredCount: Number(row.api_discovered_count || 0),
    hiddenDiscoveredCount: Number(row.hidden_discovered_count || 0),
    verifiedCount: Number(row.verified_count || 0),
    matchedCount: Number(row.matched_count || 0),
    excludedFilteredCount: Number(row.excluded_filtered_count || 0),
    duplicatesRemovedCount: Number(row.duplicates_removed_count || 0),
    companiesIdentifiedCount: Number(row.companies_identified_count || 0),
    preparedCount: Number(row.prepared_count || 0),
    sentCount: Number(row.sent_count || 0),
    actionRequiredCount: Number(row.action_required_count || 0),
    failedCount: Number(row.failed_count || 0),
    engineAError: String(row.engine_a_error || ''),
    engineBError: String(row.engine_b_error || ''),
    startedAt: String(row.started_at || ''),
    finishedAt: row.finished_at ? String(row.finished_at) : null,
  };
}

export function normalizeExclusionKey(companyNameOrDomain: string): string {
  return normalizeCanonicalName(
    String(companyNameOrDomain || '')
      .replace(/^https?:\/\//i, '')
      .replace(/^www\./i, '')
      .split('/')[0] || ''
  );
}

export function listUserExcludedCompanies(userId: string): UserExcludedCompanyRecord[] {
  const cleanUid = clampStr(userId, 128);
  if (!cleanUid) return [];
  const db = getEngineDb();
  const rows = db
    .prepare('SELECT * FROM user_excluded_companies WHERE user_id = ? ORDER BY created_at DESC')
    .all(cleanUid) as any[];
  return rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    companyName: String(r.company_name),
    normalizedKey: String(r.normalized_key),
    reason: String(r.reason || ''),
    createdAt: String(r.created_at || ''),
  }));
}

export function addUserExcludedCompany(input: {
  userId: string;
  companyName: string;
  reason?: string;
}): UserExcludedCompanyRecord {
  const cleanUid = clampStr(input.userId, 128);
  const companyName = clampStr(input.companyName, 140);
  const normalizedKey = normalizeExclusionKey(companyName);
  if (!cleanUid || !companyName || !normalizedKey) {
    throw new Error('Company name is required for exclusion.');
  }
  const db = getEngineDb();
  const id = `excl_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO user_excluded_companies (id, user_id, company_name, normalized_key, reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, normalized_key) DO UPDATE SET
       company_name = excluded.company_name,
       reason = excluded.reason`
  ).run(id, cleanUid, companyName, normalizedKey, clampStr(input.reason || '', 240), now);

  const row = db
    .prepare('SELECT * FROM user_excluded_companies WHERE user_id = ? AND normalized_key = ? LIMIT 1')
    .get(cleanUid, normalizedKey) as any;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    companyName: String(row.company_name),
    normalizedKey: String(row.normalized_key),
    reason: String(row.reason || ''),
    createdAt: String(row.created_at || now),
  };
}

export function removeUserExcludedCompany(userId: string, exclusionIdOrName: string): boolean {
  const cleanUid = clampStr(userId, 128);
  const cleanTarget = clampStr(exclusionIdOrName, 140);
  if (!cleanUid || !cleanTarget) return false;
  const db = getEngineDb();
  const norm = normalizeExclusionKey(cleanTarget);
  const res = db
    .prepare('DELETE FROM user_excluded_companies WHERE user_id = ? AND (id = ? OR normalized_key = ?)')
    .run(cleanUid, cleanTarget, norm);
  return Number(res.changes || 0) > 0;
}

export function buildExcludedCompanyMatcher(
  userId: string,
  extraExcluded: string[] = []
): (companyName: string, url?: string) => boolean {
  const globalItems = listUserExcludedCompanies(userId).map((x) => x.normalizedKey);
  const extraKeys = extraExcluded.map(normalizeExclusionKey).filter(Boolean);
  const keySet = new Set<string>([...globalItems, ...extraKeys].filter((k) => k.length >= 2));
  if (keySet.size === 0) return () => false;

  const keys = Array.from(keySet);
  return (companyName: string, url = ''): boolean => {
    const compKey = normalizeExclusionKey(companyName);
    const domain = url ? extractDomainFromUrl(url) : '';
    const domainKey = domain ? normalizeExclusionKey(domain.split('.')[0] || domain) : '';
    for (const k of keys) {
      if (compKey && (compKey === k || compKey.includes(k) || (k.length >= 4 && k.includes(compKey)))) {
        return true;
      }
      if (domainKey && domainKey.length >= 3 && (domainKey === k || domainKey.includes(k))) {
        return true;
      }
    }
    return false;
  };
}

export function createCampaign(input: {
  userId: string;
  name: string;
  status?: CampaignStatus;
  currentSituation?: string;
  professions?: string[];
  jobTitles?: string[];
  sectors?: string[];
  skills?: string[];
  educationLevel?: string;
  certifications?: string[];
  countries?: string[];
  cities?: string[];
  mobility?: string;
  radiusKm?: number;
  workModes?: string[];
  contractTypes?: string[];
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  experienceLevel?: string;
  languages?: string[];
  availability?: string;
  workAuthorization?: string;
  essentialCriteria?: string[];
  visaSponsorshipRequired?: boolean;
  cvVersionId?: string;
  cvVersionName?: string;
  conversationSummary?: string;
  searchProfile?: CampaignSearchProfile | null;
  targetCompanies?: string[];
  excludedCompanies?: string[];
  emailSignature?: string;
  autoApplyEnabled?: boolean;
  consentGranted?: boolean;
  minMatchScore?: number;
}): CampaignRecord {
  const db = getEngineDb();
  const id = `cmp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();
  const cleanList = (arr?: string[], limit = 40) =>
    Array.from(
      new Set((Array.isArray(arr) ? arr : []).map((x) => clampStr(String(x || ''), 120)).filter(Boolean))
    ).slice(0, limit);

  const consentGranted = Boolean(input.consentGranted);
  const autoApplyEnabled = Boolean(input.autoApplyEnabled && consentGranted);
  const status: CampaignStatus = input.status || 'active';
  const nextRunAt = status === 'active' ? now : null;

  db.prepare(
    `INSERT INTO campaigns (
      id, user_id, name, status, current_situation, professions_json, job_titles_json, sectors_json,
      skills_json, education_level, certifications_json, countries_json, cities_json, mobility, radius_km,
      work_modes_json, contract_types_json, salary_min, salary_max, salary_currency, experience_level,
      languages_json, availability, work_authorization, essential_criteria_json, visa_sponsorship_required,
      cv_version_id, cv_version_name, conversation_summary, search_profile_json,
      target_companies_json, excluded_companies_json, email_signature,
      auto_apply_enabled, consent_granted, consent_timestamp, min_match_score,
      last_run_at, next_run_at, stats_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`
  ).run(
    id,
    clampStr(input.userId, 128),
    clampStr(input.name || 'Campagne de recherche', 160),
    status,
    clampStr(input.currentSituation || '', 120),
    JSON.stringify(cleanList(input.professions, 20)),
    JSON.stringify(cleanList(input.jobTitles, 25)),
    JSON.stringify(cleanList(input.sectors, 30)),
    JSON.stringify(cleanList(input.skills, 40)),
    clampStr(input.educationLevel || '', 160),
    JSON.stringify(cleanList(input.certifications, 25)),
    JSON.stringify(cleanList(input.countries, 25)),
    JSON.stringify(cleanList(input.cities, 25)),
    clampStr(input.mobility || '', 120),
    Math.max(0, Math.min(500, Math.round(Number(input.radiusKm) || 50))),
    JSON.stringify(cleanList(input.workModes, 10)),
    JSON.stringify(cleanList(input.contractTypes, 15)),
    Math.max(0, Math.round(Number(input.salaryMin) || 0)),
    Math.max(0, Math.round(Number(input.salaryMax) || 0)),
    clampStr(input.salaryCurrency || 'EUR', 12),
    clampStr(input.experienceLevel || '', 80),
    JSON.stringify(cleanList(input.languages, 15)),
    clampStr(input.availability || '', 100),
    clampStr(input.workAuthorization || '', 140),
    JSON.stringify(cleanList(input.essentialCriteria, 15)),
    input.visaSponsorshipRequired ? 1 : 0,
    clampStr(input.cvVersionId || '', 120),
    clampStr(input.cvVersionName || '', 140),
    clampStr(input.conversationSummary || '', 1500),
    JSON.stringify(input.searchProfile || {}),
    JSON.stringify(cleanList(input.targetCompanies, 200)),
    JSON.stringify(cleanList(input.excludedCompanies, 200)),
    clampStr(input.emailSignature || '', 1200),
    autoApplyEnabled ? 1 : 0,
    consentGranted ? 1 : 0,
    consentGranted ? now : null,
    Math.max(40, Math.min(95, Math.round(Number(input.minMatchScore) || 70))),
    nextRunAt,
    JSON.stringify(defaultCampaignStats()),
    now,
    now
  );

  return getCampaignById(id)!;
}

export function getCampaignById(id: string): CampaignRecord | null {
  const db = getEngineDb();
  const row = db.prepare('SELECT * FROM campaigns WHERE id = ? LIMIT 1').get(clampStr(id, 128)) as any;
  return row ? mapCampaignRow(row) : null;
}

export function listUserCampaigns(userId: string): CampaignRecord[] {
  const cleanUid = clampStr(userId, 128);
  if (!cleanUid) return [];
  const db = getEngineDb();
  const rows = db
    .prepare('SELECT * FROM campaigns WHERE user_id = ? ORDER BY updated_at DESC')
    .all(cleanUid) as any[];
  return rows.map(mapCampaignRow);
}

export function countUserActiveCampaigns(userId: string): number {
  const cleanUid = clampStr(userId, 128);
  if (!cleanUid) return 0;
  const db = getEngineDb();
  const row = db
    .prepare("SELECT COUNT(*) AS cnt FROM campaigns WHERE user_id = ? AND status IN ('active', 'draft')")
    .get(cleanUid) as { cnt?: number } | undefined;
  return Number(row?.cnt || 0);
}

export function listActiveAutomatedCampaigns(limit = 50): CampaignRecord[] {
  const db = getEngineDb();
  const rows = db
    .prepare(
      `SELECT * FROM campaigns
       WHERE status = 'active' AND auto_apply_enabled = 1 AND consent_granted = 1
       ORDER BY COALESCE(last_run_at, '1970-01-01') ASC
       LIMIT ?`
    )
    .all(Math.max(1, Math.min(200, limit))) as any[];
  return rows.map(mapCampaignRow);
}

export function listActiveCampaignsDueForBackgroundRefresh(limit = 30): CampaignRecord[] {
  const db = getEngineDb();
  const now = Date.now();
  const autoCutoff = new Date(now - 60 * 60 * 1000).toISOString(); // 1h for auto-apply
  const discoveryCutoff = new Date(now - 6 * 60 * 60 * 1000).toISOString(); // 6h for background discovery refresh
  const rows = db
    .prepare(
      `SELECT * FROM campaigns
       WHERE status = 'active'
         AND (
           last_run_at IS NULL
           OR (auto_apply_enabled = 1 AND consent_granted = 1 AND last_run_at <= ?)
           OR (last_run_at <= ?)
         )
       ORDER BY COALESCE(last_run_at, '1970-01-01') ASC
       LIMIT ?`
    )
    .all(autoCutoff, discoveryCutoff, Math.max(1, Math.min(200, limit))) as any[];
  return rows.map(mapCampaignRow);
}

export function updateCampaign(
  id: string,
  userId: string,
  patch: Partial<{
    name: string;
    status: CampaignStatus;
    currentSituation: string;
    professions: string[];
    jobTitles: string[];
    sectors: string[];
    skills: string[];
    educationLevel: string;
    certifications: string[];
    countries: string[];
    cities: string[];
    mobility: string;
    radiusKm: number;
    workModes: string[];
    contractTypes: string[];
    salaryMin: number;
    salaryMax: number;
    salaryCurrency: string;
    experienceLevel: string;
    languages: string[];
    availability: string;
    workAuthorization: string;
    essentialCriteria: string[];
    visaSponsorshipRequired: boolean;
    cvVersionId: string;
    cvVersionName: string;
    conversationSummary: string;
    searchProfile: CampaignSearchProfile | null;
    targetCompanies: string[];
    excludedCompanies: string[];
    emailSignature: string;
    autoApplyEnabled: boolean;
    consentGranted: boolean;
    minMatchScore: number;
    lastRunAt: string | null;
    nextRunAt: string | null;
    stats: CampaignStatsSnapshot;
  }>
): CampaignRecord | null {
  const existing = getCampaignById(id);
  if (!existing || existing.userId !== userId) return null;

  const cleanList = (arr: string[] | undefined, fallback: string[], limit = 40) =>
    arr === undefined
      ? fallback
      : Array.from(new Set(arr.map((x) => clampStr(String(x || ''), 120)).filter(Boolean))).slice(0, limit);

  const now = new Date().toISOString();
  const nextConsent =
    patch.consentGranted !== undefined ? Boolean(patch.consentGranted) : existing.consentGranted;
  const nextAuto =
    patch.autoApplyEnabled !== undefined
      ? Boolean(patch.autoApplyEnabled && nextConsent)
      : existing.autoApplyEnabled && nextConsent;
  const nextStatus: CampaignStatus = patch.status || existing.status;

  const db = getEngineDb();
  db.prepare(
    `UPDATE campaigns SET
      name = ?, status = ?, current_situation = ?, professions_json = ?, job_titles_json = ?, sectors_json = ?,
      skills_json = ?, education_level = ?, certifications_json = ?, countries_json = ?, cities_json = ?,
      mobility = ?, radius_km = ?, work_modes_json = ?, contract_types_json = ?,
      salary_min = ?, salary_max = ?, salary_currency = ?, experience_level = ?,
      languages_json = ?, availability = ?, work_authorization = ?,
      essential_criteria_json = ?, visa_sponsorship_required = ?,
      cv_version_id = ?, cv_version_name = ?, conversation_summary = ?, search_profile_json = ?,
      target_companies_json = ?, excluded_companies_json = ?,
      email_signature = ?, auto_apply_enabled = ?, consent_granted = ?, consent_timestamp = ?,
      min_match_score = ?, last_run_at = ?, next_run_at = ?, stats_json = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`
  ).run(
    patch.name !== undefined ? clampStr(patch.name, 160) : existing.name,
    nextStatus,
    patch.currentSituation !== undefined ? clampStr(patch.currentSituation, 120) : existing.currentSituation,
    JSON.stringify(cleanList(patch.professions, existing.professions, 20)),
    JSON.stringify(cleanList(patch.jobTitles, existing.jobTitles, 25)),
    JSON.stringify(cleanList(patch.sectors, existing.sectors, 30)),
    JSON.stringify(cleanList(patch.skills, existing.skills, 40)),
    patch.educationLevel !== undefined ? clampStr(patch.educationLevel, 160) : existing.educationLevel,
    JSON.stringify(cleanList(patch.certifications, existing.certifications, 25)),
    JSON.stringify(cleanList(patch.countries, existing.countries, 25)),
    JSON.stringify(cleanList(patch.cities, existing.cities, 25)),
    patch.mobility !== undefined ? clampStr(patch.mobility, 120) : existing.mobility,
    patch.radiusKm !== undefined
      ? Math.max(0, Math.min(500, Math.round(Number(patch.radiusKm) || 50)))
      : existing.radiusKm,
    JSON.stringify(cleanList(patch.workModes, existing.workModes, 10)),
    JSON.stringify(cleanList(patch.contractTypes, existing.contractTypes, 15)),
    patch.salaryMin !== undefined ? Math.max(0, Math.round(Number(patch.salaryMin) || 0)) : existing.salaryMin,
    patch.salaryMax !== undefined ? Math.max(0, Math.round(Number(patch.salaryMax) || 0)) : existing.salaryMax,
    patch.salaryCurrency !== undefined ? clampStr(patch.salaryCurrency, 12) : existing.salaryCurrency,
    patch.experienceLevel !== undefined ? clampStr(patch.experienceLevel, 80) : existing.experienceLevel,
    JSON.stringify(cleanList(patch.languages, existing.languages, 15)),
    patch.availability !== undefined ? clampStr(patch.availability, 100) : existing.availability,
    patch.workAuthorization !== undefined ? clampStr(patch.workAuthorization, 140) : existing.workAuthorization,
    JSON.stringify(cleanList(patch.essentialCriteria, existing.essentialCriteria, 15)),
    patch.visaSponsorshipRequired !== undefined
      ? patch.visaSponsorshipRequired
        ? 1
        : 0
      : existing.visaSponsorshipRequired
        ? 1
        : 0,
    patch.cvVersionId !== undefined ? clampStr(patch.cvVersionId, 120) : existing.cvVersionId,
    patch.cvVersionName !== undefined ? clampStr(patch.cvVersionName, 140) : existing.cvVersionName,
    patch.conversationSummary !== undefined
      ? clampStr(patch.conversationSummary, 1500)
      : existing.conversationSummary,
    JSON.stringify(
      patch.searchProfile !== undefined ? patch.searchProfile || {} : existing.searchProfile || {}
    ),
    JSON.stringify(cleanList(patch.targetCompanies, existing.targetCompanies, 200)),
    JSON.stringify(cleanList(patch.excludedCompanies, existing.excludedCompanies, 200)),
    patch.emailSignature !== undefined ? clampStr(patch.emailSignature, 1200) : existing.emailSignature,
    nextAuto ? 1 : 0,
    nextConsent ? 1 : 0,
    nextConsent && !existing.consentTimestamp ? now : existing.consentTimestamp,
    patch.minMatchScore !== undefined
      ? Math.max(40, Math.min(95, Math.round(Number(patch.minMatchScore) || 70)))
      : existing.minMatchScore,
    patch.lastRunAt !== undefined ? patch.lastRunAt : existing.lastRunAt,
    patch.nextRunAt !== undefined ? patch.nextRunAt : existing.nextRunAt,
    JSON.stringify(patch.stats || existing.stats),
    now,
    existing.id,
    userId
  );

  return getCampaignById(existing.id);
}

export function deleteCampaign(id: string, userId: string): boolean {
  const existing = getCampaignById(id);
  if (!existing || existing.userId !== userId) return false;
  const db = getEngineDb();
  db.prepare('DELETE FROM campaign_opportunities WHERE campaign_id = ? AND user_id = ?').run(id, userId);
  db.prepare('DELETE FROM campaign_runs WHERE campaign_id = ? AND user_id = ?').run(id, userId);
  const res = db.prepare('DELETE FROM campaigns WHERE id = ? AND user_id = ?').run(id, userId);
  return Number(res.changes || 0) > 0;
}

export function createCampaignRun(input: {
  campaignId: string;
  userId: string;
  trigger: 'manual' | 'worker' | 'cron';
}): CampaignRunRecord {
  const db = getEngineDb();
  const id = `crun_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO campaign_runs (id, campaign_id, user_id, trigger, status, started_at)
     VALUES (?, ?, ?, ?, 'running', ?)`
  ).run(id, input.campaignId, input.userId, input.trigger, now);
  const row = db.prepare('SELECT * FROM campaign_runs WHERE id = ?').get(id) as any;
  return mapCampaignRunRow(row);
}

export function finishCampaignRun(
  runId: string,
  data: {
    status: 'completed' | 'partial' | 'failed';
    apiProviders: string[];
    hiddenSources: string[];
    apiDiscoveredCount: number;
    hiddenDiscoveredCount: number;
    verifiedCount: number;
    matchedCount: number;
    excludedFilteredCount: number;
    duplicatesRemovedCount: number;
    companiesIdentifiedCount: number;
    preparedCount: number;
    sentCount: number;
    actionRequiredCount: number;
    failedCount: number;
    engineAError?: string;
    engineBError?: string;
  }
): CampaignRunRecord | null {
  const db = getEngineDb();
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE campaign_runs SET
      status = ?, api_providers_json = ?, hidden_sources_json = ?,
      api_discovered_count = ?, hidden_discovered_count = ?,
      verified_count = ?, matched_count = ?, excluded_filtered_count = ?,
      duplicates_removed_count = ?, companies_identified_count = ?,
      prepared_count = ?, sent_count = ?, action_required_count = ?,
      failed_count = ?, engine_a_error = ?, engine_b_error = ?, finished_at = ?
     WHERE id = ?`
  ).run(
    data.status,
    JSON.stringify(data.apiProviders.slice(0, 30)),
    JSON.stringify(data.hiddenSources.slice(0, 30)),
    data.apiDiscoveredCount,
    data.hiddenDiscoveredCount,
    data.verifiedCount,
    data.matchedCount,
    data.excludedFilteredCount,
    data.duplicatesRemovedCount,
    data.companiesIdentifiedCount,
    data.preparedCount,
    data.sentCount,
    data.actionRequiredCount,
    data.failedCount,
    clampStr(data.engineAError || '', 400),
    clampStr(data.engineBError || '', 400),
    now,
    runId
  );
  const row = db.prepare('SELECT * FROM campaign_runs WHERE id = ?').get(runId) as any;
  return row ? mapCampaignRunRow(row) : null;
}

export function listCampaignRuns(campaignId: string, userId: string, limit = 12): CampaignRunRecord[] {
  const db = getEngineDb();
  const rows = db
    .prepare(
      `SELECT * FROM campaign_runs
       WHERE campaign_id = ? AND user_id = ?
       ORDER BY started_at DESC
       LIMIT ?`
    )
    .all(campaignId, userId, Math.max(1, Math.min(50, limit))) as any[];
  return rows.map(mapCampaignRunRow);
}

export function computeOpportunityDedupHash(companyName: string, roleTitle: string, officialUrl: string): string {
  const normComp = normalizeCanonicalName(companyName);
  const normRole = normalizeCanonicalName(roleTitle);
  const cleanUrl = sanitizeHttpUrl(officialUrl).split('?')[0].toLowerCase();
  return crypto
    .createHash('sha256')
    .update(`${normComp}::${normRole}::${cleanUrl}`)
    .digest('hex')
    .slice(0, 24);
}

export function upsertCampaignOpportunity(input: {
  campaignId: string;
  userId: string;
  engineSource: CampaignEngineSource;
  sourceName: string;
  companyId?: string;
  companyName: string;
  roleTitle: string;
  location?: string;
  country?: string;
  workMode?: string;
  contractType?: string;
  salaryRange?: string;
  officialUrl: string;
  publishedDate?: string;
  description?: string;
  skills?: string[];
  matchScore: number;
  matchTier?: CampaignMatchTier;
  matchReasons?: string[];
  verificationStatus?: string;
  status?: CampaignOpportunityStatus;
  submissionId?: string;
  tailoredCvNote?: string;
  coverLetterPreview?: string;
  deliveryMethod?: string;
  errorMessage?: string;
  formAnswers?: StoredFormQuestionAnswer[];
  scheduledSendAt?: string | null;
  eventNote?: string;
}): { record: CampaignOpportunityRecord; inserted: boolean } {
  const db = getEngineDb();
  const now = new Date().toISOString();
  const dedupHash = computeOpportunityDedupHash(input.companyName, input.roleTitle, input.officialUrl);
  const clampedScore = Math.min(100, Math.max(0, Math.round(input.matchScore)));
  const computedTier: CampaignMatchTier = input.matchTier || classifyMatchTier(clampedScore);
  const cleanReasons = (input.matchReasons || []).map((r) => clampStr(r, 120)).filter(Boolean).slice(0, 10);
  const cleanFormAnswers = Array.isArray(input.formAnswers)
    ? input.formAnswers.slice(0, 30).map((a) => ({
        questionId: clampStr(a.questionId || '', 120),
        label: clampStr(a.label || '', 260),
        answer: clampStr(a.answer || '', 1600),
        required: Boolean(a.required),
        source: clampStr(a.source || '', 40),
      }))
    : undefined;

  const existing = db
    .prepare('SELECT * FROM campaign_opportunities WHERE campaign_id = ? AND dedup_hash = ? LIMIT 1')
    .get(input.campaignId, dedupHash) as any;

  if (existing) {
    const prev = mapCampaignOpportunityRow(existing);
    const progressedOrder: Record<string, number> = {
      discovered: 1,
      analyzing: 1,
      verified: 2,
      matched: 2,
      prepared: 3,
      pending_apply: 3,
      action_required: 4,
      sent: 5,
      confirmed: 6,
      reply_received: 7,
      interview: 8,
      offer: 9,
      rejected: 9,
      expired: 9,
      failed: 3,
      excluded: 10,
    };
    const nextStatus: CampaignOpportunityStatus =
      input.status && (progressedOrder[input.status] || 0) >= (progressedOrder[prev.status] || 0)
        ? input.status
        : prev.status;

    const events = [...prev.events];
    if (input.eventNote && nextStatus !== prev.status) {
      events.push({ at: now, status: nextStatus, note: clampStr(input.eventNote, 300) });
    }

    const nextScore = clampedScore;
    const nextTier = classifyMatchTier(nextScore);
    const nextFormAnswers = cleanFormAnswers && cleanFormAnswers.length > 0 ? cleanFormAnswers : prev.formAnswers;
    const nextScheduledSendAt =
      input.scheduledSendAt !== undefined
        ? input.scheduledSendAt
        : nextStatus === 'pending_apply'
          ? prev.scheduledSendAt
          : null;

    db.prepare(
      `UPDATE campaign_opportunities SET
        match_score = ?, match_tier = ?, match_reasons_json = ?, status = ?, submission_id = ?,
        tailored_cv_note = ?, cover_letter_preview = ?, delivery_method = ?, error_message = ?,
        form_answers_json = ?, scheduled_send_at = ?, events_json = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextScore,
      nextTier,
      JSON.stringify(cleanReasons.length > 0 ? cleanReasons : prev.matchReasons),
      nextStatus,
      input.submissionId || prev.submissionId,
      input.tailoredCvNote ? clampStr(input.tailoredCvNote, 600) : prev.tailoredCvNote,
      input.coverLetterPreview ? clampStr(input.coverLetterPreview, 2500) : prev.coverLetterPreview,
      input.deliveryMethod || prev.deliveryMethod,
      input.errorMessage !== undefined ? clampStr(input.errorMessage, 400) : prev.errorMessage,
      JSON.stringify(nextFormAnswers || []),
      nextScheduledSendAt,
      JSON.stringify(events.slice(-20)),
      now,
      prev.id
    );
    const updatedRow = db.prepare('SELECT * FROM campaign_opportunities WHERE id = ?').get(prev.id) as any;
    return { record: mapCampaignOpportunityRow(updatedRow), inserted: false };
  }

  const id = `copp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const status: CampaignOpportunityStatus = input.status || 'verified';
  const initialEvents: CampaignOpportunityEvent[] = [
    {
      at: now,
      status,
      note: clampStr(
        input.eventNote ||
          `Offre vérifiée (${
            input.engineSource === 'hidden_discovery' ? 'Page carrière officielle' : input.sourceName
          })`,
        300
      ),
    },
  ];

  db.prepare(
    `INSERT INTO campaign_opportunities (
      id, campaign_id, user_id, engine_source, source_name, company_id,
      company_name, role_title, location, country, work_mode, contract_type,
      salary_range, official_url, published_date, description, skills_json,
      match_score, match_tier, match_reasons_json, verification_status, dedup_hash,
      status, submission_id, tailored_cv_note, cover_letter_preview,
      delivery_method, error_message, form_answers_json, scheduled_send_at, events_json, discovered_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.campaignId,
    input.userId,
    input.engineSource,
    clampStr(input.sourceName, 120),
    clampStr(input.companyId || '', 120),
    clampStr(input.companyName, 160),
    clampStr(input.roleTitle, 200),
    clampStr(input.location || '', 140),
    clampStr(input.country || '', 100),
    clampStr(input.workMode || 'Hybrid', 40),
    clampStr(input.contractType || 'Full-time', 60),
    clampStr(input.salaryRange || '', 100),
    sanitizeHttpUrl(input.officialUrl),
    clampStr(input.publishedDate || now.slice(0, 10), 40),
    clampStr(input.description || '', 2000),
    JSON.stringify((input.skills || []).map((s) => clampStr(s, 60)).filter(Boolean).slice(0, 15)),
    clampedScore,
    computedTier,
    JSON.stringify(cleanReasons),
    clampStr(input.verificationStatus || 'Verified', 40),
    dedupHash,
    status,
    clampStr(input.submissionId || '', 120),
    clampStr(input.tailoredCvNote || '', 600),
    clampStr(input.coverLetterPreview || '', 2500),
    clampStr(input.deliveryMethod || '', 60),
    clampStr(input.errorMessage || '', 400),
    JSON.stringify(cleanFormAnswers || []),
    input.scheduledSendAt || null,
    JSON.stringify(initialEvents),
    now,
    now
  );

  const row = db.prepare('SELECT * FROM campaign_opportunities WHERE id = ?').get(id) as any;
  return { record: mapCampaignOpportunityRow(row), inserted: true };
}

export function getCampaignOpportunityById(
  opportunityId: string,
  userId?: string
): CampaignOpportunityRecord | null {
  const db = getEngineDb();
  const row = userId
    ? (db
        .prepare('SELECT * FROM campaign_opportunities WHERE id = ? AND user_id = ? LIMIT 1')
        .get(opportunityId, userId) as any)
    : (db.prepare('SELECT * FROM campaign_opportunities WHERE id = ? LIMIT 1').get(opportunityId) as any);
  return row ? mapCampaignOpportunityRow(row) : null;
}

export function listCampaignOpportunities(params: {
  campaignId: string;
  userId: string;
  engineSource?: string;
  status?: string;
  limit?: number;
}): CampaignOpportunityRecord[] {
  const db = getEngineDb();
  const clauses = ['campaign_id = ?', 'user_id = ?'];
  const args: any[] = [params.campaignId, params.userId];
  if (params.engineSource && params.engineSource !== 'all') {
    clauses.push('engine_source = ?');
    args.push(params.engineSource);
  }
  if (params.status && params.status !== 'all') {
    clauses.push('status = ?');
    args.push(params.status);
  }
  const safeLimit = Math.max(1, Math.min(300, params.limit || 150));
  args.push(safeLimit);
  const rows = db
    .prepare(
      `SELECT * FROM campaign_opportunities
       WHERE ${clauses.join(' AND ')}
       ORDER BY match_score DESC, updated_at DESC
       LIMIT ?`
    )
    .all(...args) as any[];
  return rows.map(mapCampaignOpportunityRow);
}

export function updateCampaignOpportunityStatus(params: {
  campaignId: string;
  opportunityId: string;
  userId: string;
  status: CampaignOpportunityStatus;
  note?: string;
  submissionId?: string;
  markOpened?: boolean;
  deliveryMethod?: string;
  errorMessage?: string;
  tailoredCvNote?: string;
  coverLetterPreview?: string;
  formAnswers?: StoredFormQuestionAnswer[];
  scheduledSendAt?: string | null;
}): CampaignOpportunityRecord | null {
  const db = getEngineDb();
  const row = db
    .prepare(
      'SELECT * FROM campaign_opportunities WHERE id = ? AND campaign_id = ? AND user_id = ? LIMIT 1'
    )
    .get(params.opportunityId, params.campaignId, params.userId) as any;
  if (!row) return null;
  const existing = mapCampaignOpportunityRow(row);
  const now = new Date().toISOString();
  const nextEvents = [
    ...existing.events,
    { at: now, status: params.status, note: clampStr(params.note || `Statut mis à jour : ${params.status}`, 300) },
  ].slice(-25);

  const impliesOpened =
    params.markOpened || ['confirmed', 'reply_received', 'interview', 'offer'].includes(params.status);
  const nextOpenedAt = existing.openedAt || (impliesOpened ? now : null);
  const nextFormAnswers =
    Array.isArray(params.formAnswers) && params.formAnswers.length > 0
      ? params.formAnswers.slice(0, 30).map((a) => ({
          questionId: clampStr(a.questionId || '', 120),
          label: clampStr(a.label || '', 260),
          answer: clampStr(a.answer || '', 1600),
          required: Boolean(a.required),
          source: clampStr(a.source || '', 40),
        }))
      : existing.formAnswers;
  const nextScheduled =
    params.scheduledSendAt !== undefined
      ? params.scheduledSendAt
      : params.status === 'pending_apply'
        ? existing.scheduledSendAt
        : null;

  db.prepare(
    `UPDATE campaign_opportunities
     SET status = ?, submission_id = ?, opened_at = ?, delivery_method = ?, error_message = ?,
         tailored_cv_note = ?, cover_letter_preview = ?, form_answers_json = ?, scheduled_send_at = ?,
         events_json = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`
  ).run(
    params.status,
    params.submissionId || existing.submissionId,
    nextOpenedAt,
    params.deliveryMethod !== undefined ? clampStr(params.deliveryMethod, 60) : existing.deliveryMethod,
    params.errorMessage !== undefined ? clampStr(params.errorMessage, 400) : existing.errorMessage,
    params.tailoredCvNote ? clampStr(params.tailoredCvNote, 600) : existing.tailoredCvNote,
    params.coverLetterPreview ? clampStr(params.coverLetterPreview, 2500) : existing.coverLetterPreview,
    JSON.stringify(nextFormAnswers || []),
    nextScheduled,
    JSON.stringify(nextEvents),
    now,
    existing.id,
    params.userId
  );

  refreshCampaignStatsFromDb(params.campaignId, params.userId);
  const updated = db.prepare('SELECT * FROM campaign_opportunities WHERE id = ?').get(existing.id) as any;
  return updated ? mapCampaignOpportunityRow(updated) : null;
}

/**
 * Links a manually submitted application (`application_submissions.id`) back to its
 * corresponding `campaign_opportunities` row (strictly scoped to `user_id`), so subsequent
 * Resend webhook / tracking pixel open events & portal confirmations update the exact card.
 */
export function linkSubmissionToCampaignOpportunity(params: {
  userId: string;
  submissionId: string;
  campaignId?: string;
  campaignOpportunityId?: string;
  companyName: string;
  roleTitle: string;
  officialUrl?: string;
  transmitted: boolean;
  channel: ApplicationSubmissionChannel;
}): CampaignOpportunityRecord | null {
  const db = getEngineDb();
  const cleanUid = clampStr(params.userId, 128);
  const cleanSubId = clampStr(params.submissionId, 128);
  if (!cleanUid || !cleanSubId) return null;

  let row: any = null;
  const cleanCampId = clampStr(params.campaignId || '', 128);
  const cleanOppId = clampStr(params.campaignOpportunityId || '', 128);

  if (cleanOppId && cleanCampId) {
    row = db
      .prepare(
        `SELECT co.*, c.name AS campaign_name
         FROM campaign_opportunities co
         LEFT JOIN campaigns c ON c.id = co.campaign_id
         WHERE co.id = ? AND co.campaign_id = ? AND co.user_id = ?
         LIMIT 1`
      )
      .get(cleanOppId, cleanCampId, cleanUid);
  }

  // Fallback: match an unlinked opportunity in one of the user's campaigns for the same company + role or URL
  if (!row) {
    const cleanUrl = sanitizeHttpUrl(params.officialUrl);
    const normComp = clampStr(params.companyName, 160).trim().toLowerCase();
    const normRole = clampStr(params.roleTitle, 180).trim().toLowerCase();
    if (cleanUrl) {
      row = db
        .prepare(
          `SELECT co.*, c.name AS campaign_name
           FROM campaign_opportunities co
           LEFT JOIN campaigns c ON c.id = co.campaign_id
           WHERE co.user_id = ? AND co.submission_id = '' AND co.official_url = ?
           ORDER BY co.updated_at DESC LIMIT 1`
        )
        .get(cleanUid, cleanUrl);
    }
    if (!row && normComp && normRole) {
      row = db
        .prepare(
          `SELECT co.*, c.name AS campaign_name
           FROM campaign_opportunities co
           LEFT JOIN campaigns c ON c.id = co.campaign_id
           WHERE co.user_id = ? AND co.submission_id = ''
             AND LOWER(TRIM(co.company_name)) = ? AND LOWER(TRIM(co.role_title)) = ?
           ORDER BY co.updated_at DESC LIMIT 1`
        )
        .get(cleanUid, normComp, normRole);
    }
  }

  if (!row) return null;

  const existing = mapCampaignOpportunityRow(row);
  const now = new Date().toISOString();
  const advancedStatuses = new Set(['confirmed', 'reply_received', 'interview', 'offer', 'rejected']);
  const nextStatus: CampaignOpportunityStatus = advancedStatuses.has(existing.status)
    ? existing.status
    : params.transmitted
      ? 'sent'
      : 'pending_apply';

  const note = params.transmitted
    ? params.channel === 'resend_email'
      ? 'Candidature envoyée par e-mail vérifié depuis Job-Boost'
      : params.channel === 'jobfounds_direct'
        ? 'Candidature transmise directement à l’employeur JOBFOUNDS'
        : 'Candidature enregistrée comme envoyée'
    : 'Dossier préparé — en attente de confirmation sur le portail officiel';

  const nextEvents = [
    ...existing.events,
    { at: now, status: nextStatus, note },
  ].slice(-25);

  db.prepare(
    `UPDATE campaign_opportunities
     SET status = ?, submission_id = ?, events_json = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`
  ).run(nextStatus, cleanSubId, JSON.stringify(nextEvents), now, existing.id, cleanUid);

  refreshCampaignStatsFromDb(existing.campaignId, cleanUid);

  if (params.transmitted && existing.status !== 'sent' && !advancedStatuses.has(existing.status)) {
    logCampaignActivity({
      userId: cleanUid,
      campaignId: existing.campaignId,
      campaignName: String(row.campaign_name || ''),
      eventType: 'application_sent',
      title: `Candidature envoyée chez ${existing.companyName}`,
      description: `${existing.roleTitle} — ${note}.`,
      metadata: {
        submissionId: cleanSubId,
        opportunityId: existing.id,
        channel: params.channel,
      },
    });
  }

  const updated = db.prepare('SELECT * FROM campaign_opportunities WHERE id = ?').get(existing.id) as any;
  return updated ? mapCampaignOpportunityRow(updated) : null;
}

export type EmailTrackingEventType =
  | 'sent'
  | 'delivered'
  | 'delivery_delayed'
  | 'opened'
  | 'clicked'
  | 'bounced'
  | 'complained';

export interface EmailTrackingResult {
  matched: boolean;
  firstOpen: boolean;
  submissionId: string;
  userId: string;
  linkedCampaignIds: string[];
  eventType: EmailTrackingEventType;
}

/**
 * Records a real, verifiable email tracking event from either:
 *  - Resend official webhook (`providerMessageId` verified via Svix HMAC-SHA256)
 *  - Embedded 1x1 open-tracking pixel (`trackingToken`, 192-bit opaque hex)
 * Synchronizes `application_submissions`, linked `campaign_opportunities`,
 * Job-Boost stats, `campaign_activity_logs`, and candidate notifications.
 */
export function recordEmailTrackingEvent(params: {
  providerMessageId?: string;
  trackingToken?: string;
  eventType: EmailTrackingEventType;
  source: 'resend_webhook' | 'tracking_pixel';
  occurredAt?: string;
  detail?: string;
  minElapsedSecondsForPixel?: number;
}): EmailTrackingResult {
  const db = getEngineDb();
  const cleanMsgId = clampStr(params.providerMessageId || '', 160);
  const cleanToken = clampStr(params.trackingToken || '', 96);

  let row: any = null;
  if (cleanMsgId) {
    row = db
      .prepare(
        `SELECT * FROM application_submissions
         WHERE provider_message_id = ? AND transmitted = 1
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(cleanMsgId);
  } else if (cleanToken) {
    row = db
      .prepare(
        `SELECT * FROM application_submissions
         WHERE tracking_token = ? AND transmitted = 1
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(cleanToken);
  }

  if (!row) {
    return {
      matched: false,
      firstOpen: false,
      submissionId: '',
      userId: '',
      linkedCampaignIds: [],
      eventType: params.eventType,
    };
  }

  const subId = String(row.id);
  const userId = String(row.user_id);
  const companyName = String(row.company_name || '');
  const roleTitle = String(row.role_title || '');
  const recipientEmail = String(row.recipient_email || '');
  const now = params.occurredAt && !Number.isNaN(Date.parse(params.occurredAt))
    ? new Date(params.occurredAt).toISOString()
    : new Date().toISOString();

  // Corporate email security scanners (Proofpoint, Mimecast, Defender, Barracuda, etc.)
  // automatically prefetch images within seconds of delivery, causing false "opened" alerts.
  if (
    params.source === 'tracking_pixel' &&
    params.eventType === 'opened' &&
    row.created_at
  ) {
    const minSeconds = Math.max(0, params.minElapsedSecondsForPixel ?? 25);
    const createdMs = Date.parse(String(row.created_at));
    const eventMs = Date.parse(now);
    if (Number.isFinite(createdMs) && Number.isFinite(eventMs) && eventMs - createdMs < minSeconds * 1000) {
      return {
        matched: false,
        firstOpen: false,
        submissionId: subId,
        userId,
        linkedCampaignIds: [],
        eventType: params.eventType,
      };
    }
  }

  const linkedOpps = db
    .prepare(
      `SELECT co.*, c.name AS campaign_name
       FROM campaign_opportunities co
       LEFT JOIN campaigns c ON c.id = co.campaign_id
       WHERE co.submission_id = ? AND co.user_id = ?`
    )
    .all(subId, userId) as any[];
  const linkedCampaignIds = Array.from(new Set(linkedOpps.map((o) => String(o.campaign_id))));

  if (params.eventType === 'opened' || params.eventType === 'clicked') {
    const firstOpen = !row.opened_at;
    const nextOpenedAt = row.opened_at ? String(row.opened_at) : now;
    const nextOpenCount = Number(row.open_count || 0) + 1;
    const currentEmpStatus = String(row.employer_status || 'received');
    const nextEmpStatus = currentEmpStatus === 'received' ? 'viewed' : currentEmpStatus;

    db.prepare(
      `UPDATE application_submissions
       SET opened_at = ?, last_opened_at = ?, open_count = ?, employer_status = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(nextOpenedAt, now, nextOpenCount, nextEmpStatus, now, subId, userId);

    const sourceLabel =
      params.source === 'resend_webhook'
        ? params.eventType === 'clicked'
          ? 'Lien consulté par le recruteur (suivi e-mail Resend)'
          : 'E-mail de candidature ouvert par le recruteur (suivi Resend)'
        : 'E-mail de candidature ouvert par le recruteur';

    for (const oppRow of linkedOpps) {
      const opp = mapCampaignOpportunityRow(oppRow);
      const nextOppStatus: CampaignOpportunityStatus =
        opp.status === 'sent' ? 'confirmed' : opp.status;
      const oppFirstOpen = !opp.openedAt;
      const nextOppOpenedAt = opp.openedAt || now;
      const nextEvents = oppFirstOpen
        ? [
            ...opp.events,
            {
              at: now,
              status: nextOppStatus,
              note: clampStr(params.detail ? `${sourceLabel} — ${params.detail}` : sourceLabel, 300),
            },
          ].slice(-25)
        : opp.events;

      db.prepare(
        `UPDATE campaign_opportunities
         SET status = ?, opened_at = ?, events_json = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      ).run(nextOppStatus, nextOppOpenedAt, JSON.stringify(nextEvents), now, opp.id, userId);

      refreshCampaignStatsFromDb(opp.campaignId, userId);

      if (oppFirstOpen) {
        logCampaignActivity({
          userId,
          campaignId: opp.campaignId,
          campaignName: String(oppRow.campaign_name || ''),
          eventType: 'application_opened',
          title: `Candidature ouverte par ${companyName}`,
          description: `${roleTitle} (${recipientEmail || companyName}) — ${sourceLabel}.`,
          metadata: {
            submissionId: subId,
            opportunityId: opp.id,
            source: params.source,
            eventType: params.eventType,
            openedAt: nextOppOpenedAt,
          },
        });
      }
    }

    if (firstOpen) {
      // Log standalone open in Job-Boost activity feed if not already linked to a campaign opportunity
      if (linkedOpps.length === 0) {
        logCampaignActivity({
          userId,
          campaignId: '',
          campaignName: 'Candidature directe',
          eventType: 'application_opened',
          title: `Candidature ouverte par ${companyName}`,
          description: `${roleTitle} (${recipientEmail || companyName}) — ${sourceLabel}.`,
          metadata: {
            submissionId: subId,
            source: params.source,
            eventType: params.eventType,
            openedAt: nextOpenedAt,
          },
        });
      }

      createNotification({
        uid: userId,
        type: 'application_update',
        title: `Candidature ouverte : ${roleTitle}`,
        body: `Votre e-mail de candidature chez ${companyName} a été ouvert par le destinataire.`,
        companyId: String(row.company_id || ''),
        companyName,
        classification: 'confirmed_job',
        channelStatus: { inApp: true, emailSent: false, pushReady: false },
        dedupKey: `email_opened_${subId}`,
      });
    }

    return {
      matched: true,
      firstOpen,
      submissionId: subId,
      userId,
      linkedCampaignIds,
      eventType: params.eventType,
    };
  }

  if (params.eventType === 'bounced' || params.eventType === 'complained') {
    const reason = clampStr(
      params.detail ||
        (params.eventType === 'bounced'
          ? 'E-mail rejeté par le serveur destinataire (bounce).'
          : 'Signalement anti-spam reçu via Resend.'),
      400
    );
    db.prepare(
      `UPDATE application_submissions
       SET delivery_status = 'failed', error_message = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(reason, now, subId, userId);

    for (const oppRow of linkedOpps) {
      const opp = mapCampaignOpportunityRow(oppRow);
      const nextEvents = [
        ...opp.events,
        { at: now, status: 'failed', note: reason },
      ].slice(-25);
      db.prepare(
        `UPDATE campaign_opportunities
         SET status = 'failed', events_json = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      ).run(JSON.stringify(nextEvents), now, opp.id, userId);
      refreshCampaignStatsFromDb(opp.campaignId, userId);
      logCampaignActivity({
        userId,
        campaignId: opp.campaignId,
        campaignName: String(oppRow.campaign_name || ''),
        eventType: 'application_status_updated',
        title: `Échec de livraison e-mail — ${companyName}`,
        description: `${roleTitle} (${recipientEmail}) : ${reason}`,
        metadata: { submissionId: subId, opportunityId: opp.id, eventType: params.eventType },
      });
    }

    createNotification({
      uid: userId,
      type: 'application_update',
      title: `Livraison e-mail échouée : ${companyName}`,
      body: `L’e-mail envoyé à ${recipientEmail || companyName} pour « ${roleTitle} » n’a pas pu être délivré (${reason}).`,
      companyId: String(row.company_id || ''),
      companyName,
      classification: 'confirmed_job',
      channelStatus: { inApp: true, emailSent: false, pushReady: false },
      dedupKey: `email_bounce_${subId}`,
    });

    return {
      matched: true,
      firstOpen: false,
      submissionId: subId,
      userId,
      linkedCampaignIds,
      eventType: params.eventType,
    };
  }

  if (params.eventType === 'delivery_delayed') {
    const delayNote = clampStr(
      params.detail
        ? `Livraison e-mail temporairement retardée par le serveur destinataire — ${params.detail}`
        : 'Livraison e-mail temporairement retardée par le serveur destinataire (nouvelle tentative en cours).',
      300
    );
    db.prepare(`UPDATE application_submissions SET updated_at = ? WHERE id = ? AND user_id = ?`).run(
      now,
      subId,
      userId
    );

    for (const oppRow of linkedOpps) {
      const opp = mapCampaignOpportunityRow(oppRow);
      const alreadyLoggedDelay = opp.events.some((ev) =>
        ev.note.includes('temporairement retardée')
      );
      if (!alreadyLoggedDelay) {
        const nextEvents = [
          ...opp.events,
          { at: now, status: opp.status, note: delayNote },
        ].slice(-25);
        db.prepare(
          `UPDATE campaign_opportunities
           SET events_json = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`
        ).run(JSON.stringify(nextEvents), now, opp.id, userId);

        logCampaignActivity({
          userId,
          campaignId: opp.campaignId,
          campaignName: String(oppRow.campaign_name || ''),
          eventType: 'application_status_updated',
          title: `Livraison e-mail retardée — ${companyName}`,
          description: `${roleTitle} (${recipientEmail || companyName}) : ${delayNote}`,
          metadata: {
            submissionId: subId,
            opportunityId: opp.id,
            source: params.source,
            eventType: 'delivery_delayed',
          },
        });
      }
    }

    return {
      matched: true,
      firstOpen: false,
      submissionId: subId,
      userId,
      linkedCampaignIds,
      eventType: 'delivery_delayed',
    };
  }

  if (params.eventType === 'sent') {
    db.prepare(`UPDATE application_submissions SET updated_at = ? WHERE id = ? AND user_id = ?`).run(
      now,
      subId,
      userId
    );

    const advancedStatuses = new Set(['sent', 'confirmed', 'reply_received', 'interview', 'offer', 'rejected']);
    for (const oppRow of linkedOpps) {
      const opp = mapCampaignOpportunityRow(oppRow);
      if (!advancedStatuses.has(opp.status)) {
        const nextEvents = [
          ...opp.events,
          { at: now, status: 'sent', note: 'E-mail pris en charge pour expédition (Resend)' },
        ].slice(-25);
        db.prepare(
          `UPDATE campaign_opportunities
           SET status = 'sent', events_json = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`
        ).run(JSON.stringify(nextEvents), now, opp.id, userId);
        refreshCampaignStatsFromDb(opp.campaignId, userId);
      }
    }

    return {
      matched: true,
      firstOpen: false,
      submissionId: subId,
      userId,
      linkedCampaignIds,
      eventType: 'sent',
    };
  }

  // `delivered` event: keep submission transmitted cleanly, record subtle audit update without counting as opened
  db.prepare(`UPDATE application_submissions SET updated_at = ? WHERE id = ? AND user_id = ?`).run(
    now,
    subId,
    userId
  );
  return {
    matched: true,
    firstOpen: false,
    submissionId: subId,
    userId,
    linkedCampaignIds,
    eventType: 'delivered',
  };
}

export function markCampaignOpportunityOpened(params: {
  campaignId: string;
  opportunityId: string;
  userId: string;
  note?: string;
}): CampaignOpportunityRecord | null {
  const db = getEngineDb();
  const row = db
    .prepare(
      'SELECT * FROM campaign_opportunities WHERE id = ? AND campaign_id = ? AND user_id = ? LIMIT 1'
    )
    .get(params.opportunityId, params.campaignId, params.userId) as any;
  if (!row) return null;
  const existing = mapCampaignOpportunityRow(row);
  const now = new Date().toISOString();
  const nextOpenedAt = existing.openedAt || now;
  const nextStatus: CampaignOpportunityStatus =
    existing.status === 'sent' ? 'confirmed' : existing.status;
  const nextEvents = [
    ...existing.events,
    {
      at: now,
      status: nextStatus,
      note: clampStr(params.note || 'Candidature ouverte / consultée', 300),
    },
  ].slice(-25);

  db.prepare(
    `UPDATE campaign_opportunities
     SET status = ?, opened_at = ?, events_json = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`
  ).run(nextStatus, nextOpenedAt, JSON.stringify(nextEvents), now, existing.id, params.userId);

  refreshCampaignStatsFromDb(params.campaignId, params.userId);
  const updated = db.prepare('SELECT * FROM campaign_opportunities WHERE id = ?').get(existing.id) as any;
  return updated ? mapCampaignOpportunityRow(updated) : null;
}

export function logCampaignActivity(input: {
  userId: string;
  campaignId?: string;
  campaignName?: string;
  eventType: CampaignActivityEventType;
  title: string;
  description?: string;
  metadata?: Record<string, any>;
}): CampaignActivityLogRecord {
  const db = getEngineDb();
  const id = `cact_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();
  const cleanUid = clampStr(input.userId, 128);
  const cleanCid = clampStr(input.campaignId || '', 128);
  const cleanCname = clampStr(input.campaignName || '', 160);
  const cleanTitle = clampStr(input.title, 200);
  const cleanDesc = clampStr(input.description || '', 500);
  const metaJson = JSON.stringify(input.metadata || {});
  db.prepare(
    `INSERT INTO campaign_activity_logs (
      id, user_id, campaign_id, campaign_name, event_type, title, description, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, cleanUid, cleanCid, cleanCname, input.eventType, cleanTitle, cleanDesc, metaJson, now);
  return {
    id,
    userId: cleanUid,
    campaignId: cleanCid,
    campaignName: cleanCname,
    eventType: input.eventType,
    title: cleanTitle,
    description: cleanDesc,
    metadata: input.metadata || {},
    createdAt: now,
  };
}

export function listUserCampaignActivityLogs(
  userId: string,
  campaignId = '',
  limit = 40
): CampaignActivityLogRecord[] {
  const cleanUid = clampStr(userId, 128);
  if (!cleanUid) return [];
  const db = getEngineDb();
  const safeLimit = Math.max(1, Math.min(100, limit));
  const rows = campaignId
    ? (db
        .prepare(
          `SELECT * FROM campaign_activity_logs
           WHERE user_id = ? AND campaign_id = ?
           ORDER BY created_at DESC
           LIMIT ?`
        )
        .all(cleanUid, clampStr(campaignId, 128), safeLimit) as any[])
    : (db
        .prepare(
          `SELECT * FROM campaign_activity_logs
           WHERE user_id = ?
           ORDER BY created_at DESC
           LIMIT ?`
        )
        .all(cleanUid, safeLimit) as any[]);

  const stripLegacyJargon = (text: string): string =>
    text
      .replace(/campagnes?\s+intelligentes?/gi, (m) => (/s$/i.test(m) ? 'campagnes' : 'campagne'))
      .replace(/offres?\s+compatibles?/gi, (m) => (/s$/i.test(m) ? 'offres' : 'offre'))
      .replace(/\s+vérifiées?/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

  return rows.map((r) => {
    let metadata: Record<string, any> = {};
    try {
      const parsed = JSON.parse(String(r.metadata_json || '{}'));
      if (parsed && typeof parsed === 'object') metadata = parsed;
    } catch {
      metadata = {};
    }
    const eventType = String(r.event_type || 'campaign_updated') as CampaignActivityEventType;
    const campaignName = String(r.campaign_name || '');
    let title = stripLegacyJargon(String(r.title || ''));
    let description = stripLegacyJargon(String(r.description || ''));

    // Normalize legacy verbose search logs into concise numeric-first entries
    if (eventType === 'search_started' && /sources|carrière|ATS|flux|analyse/i.test(`${title} ${description}`)) {
      title = campaignName ? `Campagne lancée — ${campaignName}` : 'Campagne lancée';
      description = '';
    } else if (
      (eventType === 'search_completed' || eventType === 'background_run_completed') &&
      /sources|carrière|ATS|flux|compatib|préparé/i.test(`${title} ${description}`)
    ) {
      const total = Number(metadata.totalDiscovered ?? metadata.totalFound ?? 0);
      const sent = Number(metadata.autoSent ?? metadata.sentCount ?? 0);
      title = campaignName ? `${campaignName} — ${total} offre(s)` : `${total} offre(s)`;
      description = sent > 0 ? `${total} offre(s) · ${sent} envoyé(s)` : `${total} offre(s)`;
    }

    return {
      id: String(r.id),
      userId: String(r.user_id),
      campaignId: String(r.campaign_id || ''),
      campaignName,
      eventType,
      title,
      description,
      metadata,
      createdAt: String(r.created_at || ''),
    };
  });
}

export function getUserJobBoostDashboard(userId: string): JobBoostDashboardOverview {
  const cleanUid = clampStr(userId, 128);
  const monthStart = getCurrentMonthStartIso();
  const monthKey = monthStart.slice(0, 7);
  if (!cleanUid) {
    return {
      metrics: {
        thisMonth: 0,
        thisMonthRuns: 0,
        thisMonthSent: 0,
        thisMonthDiscovered: 0,
        sent: 0,
        opened: 0,
        activeCampaigns: 0,
        totalCampaigns: 0,
        totalOpportunities: 0,
        repliesReceived: 0,
        interviewsCount: 0,
        offersCount: 0,
        monthKey,
      },
      badges: [],
      activityLog: [],
    };
  }

  const db = getEngineDb();

  const campSummary = db
    .prepare(
      `SELECT
        COUNT(*) AS totalCampaigns,
        SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS activeCampaigns,
        MIN(created_at) AS firstCampaignAt
       FROM campaigns WHERE user_id = ?`
    )
    .get(cleanUid) as any;

  const oppSummary = db
    .prepare(
      `SELECT
        COUNT(*) AS totalOpportunities,
        SUM(CASE WHEN verification_status != 'Unverified' THEN 1 ELSE 0 END) AS verifiedOpportunities,
        SUM(CASE WHEN status IN ('sent', 'confirmed', 'reply_received', 'interview', 'offer', 'rejected') THEN 1 ELSE 0 END) AS sentCount,
        SUM(CASE WHEN opened_at IS NOT NULL OR status IN ('confirmed', 'reply_received', 'interview', 'offer') THEN 1 ELSE 0 END) AS openedCount,
        SUM(CASE WHEN status IN ('reply_received', 'interview', 'offer', 'rejected') THEN 1 ELSE 0 END) AS repliesReceived,
        SUM(CASE WHEN status = 'interview' THEN 1 ELSE 0 END) AS interviewsCount,
        SUM(CASE WHEN status = 'offer' THEN 1 ELSE 0 END) AS offersCount,
        SUM(CASE WHEN discovered_at >= ? THEN 1 ELSE 0 END) AS monthDiscovered,
        SUM(CASE WHEN status IN ('sent', 'confirmed', 'reply_received', 'interview', 'offer', 'rejected') AND updated_at >= ? THEN 1 ELSE 0 END) AS monthSent,
        MIN(CASE WHEN status IN ('sent', 'confirmed', 'reply_received', 'interview', 'offer', 'rejected') THEN updated_at END) AS firstSentAt,
        MIN(CASE WHEN opened_at IS NOT NULL OR status IN ('confirmed', 'reply_received', 'interview', 'offer') THEN COALESCE(opened_at, updated_at) END) AS firstOpenedAt
       FROM campaign_opportunities WHERE user_id = ?`
    )
    .get(monthStart, monthStart, cleanUid) as any;

  const subSummary = db
    .prepare(
      `SELECT
        SUM(CASE WHEN transmitted = 1 OR delivery_status IN ('sent', 'confirmed_by_candidate', 'delivered_direct', 'transmitted_email', 'transmitted_jobfounds_portal', 'transmitted_ats_form', 'portal_confirmed_by_user') THEN 1 ELSE 0 END) AS subSent,
        SUM(CASE WHEN (transmitted = 1 OR delivery_status IN ('sent', 'confirmed_by_candidate', 'delivered_direct', 'transmitted_email', 'transmitted_jobfounds_portal', 'transmitted_ats_form', 'portal_confirmed_by_user')) AND created_at >= ? THEN 1 ELSE 0 END) AS subMonthSent,
        SUM(CASE WHEN opened_at IS NOT NULL OR employer_status IN ('viewed', 'shortlisted', 'interview_scheduled', 'offer_received', 'message_received') THEN 1 ELSE 0 END) AS subOpened,
        MIN(CASE WHEN transmitted = 1 OR delivery_status IN ('sent', 'confirmed_by_candidate', 'delivered_direct', 'transmitted_email', 'transmitted_jobfounds_portal', 'transmitted_ats_form', 'portal_confirmed_by_user') THEN created_at END) AS firstSubSentAt,
        MIN(CASE WHEN opened_at IS NOT NULL OR employer_status IN ('viewed', 'shortlisted', 'interview_scheduled', 'offer_received', 'message_received') THEN COALESCE(opened_at, updated_at) END) AS firstSubOpenedAt
       FROM application_submissions
       WHERE user_id = ?
         AND id NOT IN (
           SELECT submission_id FROM campaign_opportunities WHERE user_id = ? AND submission_id != ''
         )`
    )
    .get(monthStart, cleanUid, cleanUid) as any;

  const runsSummary = db
    .prepare(
      `SELECT
        COUNT(*) AS totalRuns,
        SUM(CASE WHEN started_at >= ? THEN 1 ELSE 0 END) AS monthRuns,
        MIN(started_at) AS firstRunAt
       FROM campaign_runs WHERE user_id = ?`
    )
    .get(monthStart, cleanUid) as any;

  const pacing = getUserPacedQueueSummary(cleanUid);

  const totalCampaigns = Number(campSummary?.totalCampaigns || 0);
  const activeCampaigns = Number(campSummary?.activeCampaigns || 0);
  const totalOpportunities = Number(oppSummary?.totalOpportunities || 0);
  const verifiedOpportunities = Number(oppSummary?.verifiedOpportunities || 0);
  const totalRuns = Number(runsSummary?.totalRuns || 0);
  const thisMonthRuns = Number(runsSummary?.monthRuns || 0);
  const thisMonthDiscovered = Number(oppSummary?.monthDiscovered || 0);
  const sent = Number(oppSummary?.sentCount || 0) + Number(subSummary?.subSent || 0);
  const thisMonthSent = Number(oppSummary?.monthSent || 0) + Number(subSummary?.subMonthSent || 0);
  const opened = Number(oppSummary?.openedCount || 0) + Number(subSummary?.subOpened || 0);
  const repliesReceived = Number(oppSummary?.repliesReceived || 0);
  const interviewsCount = Number(oppSummary?.interviewsCount || 0);
  const offersCount = Number(oppSummary?.offersCount || 0);

  // "Ce mois-ci" strictly reflects real applications sent during the current month
  const thisMonth = thisMonthSent;

  const firstSentAt = oppSummary?.firstSentAt || subSummary?.firstSubSentAt || null;

  const badges: JobBoostBadgeRecord[] = [
    {
      id: 'first_send',
      titleFr: 'Premier envoi',
      titleEn: 'First send',
      descriptionFr: 'Envoyer votre première candidature.',
      descriptionEn: 'Send your first application.',
      unlocked: sent >= 1,
      current: Math.min(sent, 1),
      target: 1,
      unlockedAt: sent >= 1 ? String(firstSentAt || '') || null : null,
    },
    {
      id: 'fifty_sends',
      titleFr: '50 envois',
      titleEn: '50 sends',
      descriptionFr: 'Atteindre 50 candidatures envoyées.',
      descriptionEn: 'Reach 50 sent applications.',
      unlocked: sent >= 50,
      current: Math.min(sent, 50),
      target: 50,
      unlockedAt: sent >= 50 ? new Date().toISOString() : null,
    },
    {
      id: 'hundred_sends',
      titleFr: '100 envois',
      titleEn: '100 sends',
      descriptionFr: 'Atteindre 100 candidatures envoyées.',
      descriptionEn: 'Reach 100 sent applications.',
      unlocked: sent >= 100,
      current: Math.min(sent, 100),
      target: 100,
      unlockedAt: sent >= 100 ? new Date().toISOString() : null,
    },
    {
      id: 'first_open',
      titleFr: '1ère ouverture',
      titleEn: '1st open',
      descriptionFr: 'Obtenir votre première candidature ouverte ou confirmée.',
      descriptionEn: 'Receive your first opened or confirmed application.',
      unlocked: opened >= 1,
      current: Math.min(opened, 1),
      target: 1,
      unlockedAt: opened >= 1 ? String(oppSummary?.firstOpenedAt || subSummary?.firstSubOpenedAt || '') || null : null,
    },
    {
      id: 'three_campaigns',
      titleFr: '3 campagnes',
      titleEn: '3 campaigns',
      descriptionFr: 'Créer 3 campagnes de recherche sur votre compte.',
      descriptionEn: 'Create 3 job search campaigns on your account.',
      unlocked: totalCampaigns >= 3,
      current: Math.min(totalCampaigns, 3),
      target: 3,
      unlockedAt: totalCampaigns >= 3 ? new Date().toISOString() : null,
    },
    {
      id: 'thousand_sends',
      titleFr: '1 000 envois',
      titleEn: '1,000 sends',
      descriptionFr: 'Atteindre 1 000 candidatures envoyées.',
      descriptionEn: 'Reach 1,000 sent applications.',
      unlocked: sent >= 1000,
      current: Math.min(sent, 1000),
      target: 1000,
      unlockedAt: sent >= 1000 ? new Date().toISOString() : null,
    },
  ];

  const activityLog = listUserCampaignActivityLogs(cleanUid, '', 40);

  return {
    metrics: {
      thisMonth,
      thisMonthRuns,
      thisMonthSent,
      thisMonthDiscovered,
      sent,
      opened,
      activeCampaigns,
      totalCampaigns,
      totalOpportunities,
      repliesReceived,
      interviewsCount,
      offersCount,
      monthKey,
    },
    pacing,
    badges,
    activityLog,
  };
}

export function getUserPacedQueueSummary(userId: string): {
  queuedCount: number;
  nextScheduledSendAt: string | null;
  perCampaignQueued: Record<string, number>;
} {
  const cleanUid = clampStr(userId, 128);
  if (!cleanUid) {
    return { queuedCount: 0, nextScheduledSendAt: null, perCampaignQueued: {} };
  }
  const db = getEngineDb();
  const oppRows = db
    .prepare(
      `SELECT campaign_id, scheduled_send_at
       FROM campaign_opportunities
       WHERE user_id = ? AND status = 'pending_apply'
       ORDER BY COALESCE(scheduled_send_at, updated_at) ASC`
    )
    .all(cleanUid) as Array<{ campaign_id: string; scheduled_send_at: string | null }>;

  const perCampaignQueued: Record<string, number> = {};
  let nextScheduledSendAt: string | null = null;
  for (const r of oppRows) {
    const cid = String(r.campaign_id || '');
    if (cid) {
      perCampaignQueued[cid] = (perCampaignQueued[cid] || 0) + 1;
    }
    if (!nextScheduledSendAt && r.scheduled_send_at) {
      nextScheduledSendAt = String(r.scheduled_send_at);
    }
  }

  return {
    queuedCount: oppRows.length,
    nextScheduledSendAt,
    perCampaignQueued,
  };
}

export function refreshCampaignStatsFromDb(campaignId: string, userId: string): CampaignStatsSnapshot {
  const db = getEngineDb();
  const existing = getCampaignById(campaignId);
  const baseStats = existing ? existing.stats : defaultCampaignStats();

  const rows = db
    .prepare(
      'SELECT engine_source, status, company_name, verification_status, match_score, opened_at FROM campaign_opportunities WHERE campaign_id = ? AND user_id = ?'
    )
    .all(campaignId, userId) as any[];

  const companiesSet = new Set<string>();
  let apiDiscovered = 0;
  let hiddenDiscovered = 0;
  let verifiedOffers = 0;
  let matchedOffers = 0;
  let preparedCount = 0;
  let pendingCount = 0;
  let sentCount = 0;
  let openedCount = 0;
  let confirmedCount = 0;
  let repliesReceived = 0;
  let interviewsCount = 0;
  let offersCount = 0;
  let actionRequiredCount = 0;
  let failedCount = 0;

  for (const r of rows) {
    const comp = normalizeCanonicalName(String(r.company_name || ''));
    if (comp) companiesSet.add(comp);
    if (r.engine_source === 'hidden_discovery') hiddenDiscovered++;
    else apiDiscovered++;
    if (String(r.verification_status || '') !== 'Unverified') verifiedOffers++;
    if (Number(r.match_score || 0) >= (existing?.minMatchScore || 70)) matchedOffers++;
    const st = String(r.status || '');
    if (st === 'prepared' || st === 'pending_apply') preparedCount++;
    if (['prepared', 'pending_apply', 'action_required'].includes(st)) pendingCount++;
    if (['sent', 'confirmed', 'reply_received', 'interview', 'offer', 'rejected'].includes(st)) sentCount++;
    if (r.opened_at || ['confirmed', 'reply_received', 'interview', 'offer'].includes(st)) openedCount++;
    if (st === 'confirmed') confirmedCount++;
    if (['reply_received', 'interview', 'offer', 'rejected'].includes(st)) repliesReceived++;
    if (st === 'interview') interviewsCount++;
    if (st === 'offer') offersCount++;
    if (st === 'action_required') actionRequiredCount++;
    if (st === 'failed') failedCount++;
  }

  const responseRate = sentCount > 0 ? Math.round((repliesReceived / sentCount) * 100) : 0;

  const nextStats: CampaignStatsSnapshot = {
    ...baseStats,
    offersDiscovered: rows.length,
    apiDiscovered,
    hiddenDiscovered,
    verifiedOffers,
    matchedOffers,
    companiesIdentified: companiesSet.size,
    preparedCount,
    pendingCount,
    sentCount,
    openedCount,
    confirmedCount,
    repliesReceived,
    interviewsCount,
    offersCount,
    responseRate,
    actionRequiredCount,
    failedCount,
  };

  if (existing && existing.userId === userId) {
    db.prepare('UPDATE campaigns SET stats_json = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
      JSON.stringify(nextStats),
      new Date().toISOString(),
      campaignId,
      userId
    );
  }
  return nextStats;
}

export function countVerifiedCompaniesMatchingFilters(params: {
  userId?: string;
  sectors?: string[];
  countries?: string[];
  excludedCompanies?: string[];
}): {
  verifiedCompanyCount: number;
  activeCareerJobsCount: number;
  sampleCompanies: Array<{ id: string; name: string; sector: string; country: string; activeJobsCount: number }>;
  totalDatabaseCompanies: number;
} {
  const companies = listCompanies({ limit: 500 });
  const isExcluded = params.userId
    ? buildExcludedCompanyMatcher(params.userId, params.excludedCompanies || [])
    : (name: string) => {
        const extra = (params.excludedCompanies || []).map(normalizeExclusionKey).filter(Boolean);
        const key = normalizeExclusionKey(name);
        return extra.some((k) => key === k || key.includes(k));
      };

  const cleanSectors = (params.sectors || []).map((s) => s.toLowerCase().trim()).filter(Boolean);
  const cleanCountries = (params.countries || []).map((c) => c.toLowerCase().trim()).filter(Boolean);

  const matched = companies.filter((c) => {
    if (isExcluded(c.officialName, c.officialWebsite)) return false;
    if (cleanSectors.length > 0) {
      const compSec = `${c.sector} ${c.officialName}`.toLowerCase();
      const sectorHit = cleanSectors.some((s) => {
        const words = s.split(/[\s/&,-]+/).filter((w) => w.length >= 3);
        return compSec.includes(s) || words.some((w) => compSec.includes(w));
      });
      if (!sectorHit) return false;
    }
    if (
      cleanCountries.length > 0 &&
      !cleanCountries.some((x) => x === 'all' || x === 'worldwide' || x === 'remote')
    ) {
      const compLoc = `${c.country} ${c.location}`.toLowerCase();
      const countryHit =
        compLoc.includes('global') ||
        compLoc.includes('remote') ||
        cleanCountries.some((cc) => compLoc.includes(cc) || cc.includes(compLoc));
      if (!countryHit) return false;
    }
    return true;
  });

  const activeCareerJobsCount = matched.reduce((acc, c) => acc + Number(c.activeJobsCount || 0), 0);
  return {
    verifiedCompanyCount: matched.length,
    activeCareerJobsCount,
    sampleCompanies: matched.slice(0, 12).map((c) => ({
      id: c.id,
      name: c.officialName,
      sector: c.sector || 'Multi-sector',
      country: c.country || 'International',
      activeJobsCount: Number(c.activeJobsCount || 0),
    })),
    totalDatabaseCompanies: companies.length,
  };
}

export function countUserMonthlyUsageMetrics(userId: string): {
  searchesThisMonth: number;
  aiActionsThisMonth: number;
  activeCampaigns: number;
  coverLettersThisMonth: number;
  cvGenerationsThisMonth: number;
} {
  const cleanUid = clampStr(userId, 128);
  if (!cleanUid) {
    return {
      searchesThisMonth: 0,
      aiActionsThisMonth: 0,
      activeCampaigns: 0,
      coverLettersThisMonth: 0,
      cvGenerationsThisMonth: 0,
    };
  }
  const db = getEngineDb();
  const monthStart = getCurrentMonthStartIso();

  const runsRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM campaign_runs WHERE user_id = ? AND started_at >= ?')
    .get(cleanUid, monthStart) as { cnt?: number } | undefined;

  const boardSearchRow = db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM ai_usage_logs WHERE uid = ? AND status = 'ok' AND endpoint IN ('job:feeds_search', '/api/jobs/search', '/api/opportunities/discover') AND created_at >= ?"
    )
    .get(cleanUid, monthStart) as { cnt?: number } | undefined;

  const aiRow = db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM ai_usage_logs WHERE uid = ? AND status = 'ok' AND endpoint != 'job:feeds_search' AND created_at >= ?"
    )
    .get(cleanUid, monthStart) as { cnt?: number } | undefined;

  const coverRow = db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM ai_usage_logs WHERE uid = ? AND status = 'ok' AND endpoint IN ('cv:cover_letter', 'career:outreach') AND created_at >= ?"
    )
    .get(cleanUid, monthStart) as { cnt?: number } | undefined;

  const cvGenRow = db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM ai_usage_logs WHERE uid = ? AND status = 'ok' AND endpoint IN ('cv:generate', '/api/cv/import-file', '/api/cv/guided-draft') AND created_at >= ?"
    )
    .get(cleanUid, monthStart) as { cnt?: number } | undefined;

  return {
    searchesThisMonth: Number(runsRow?.cnt || 0) + Number(boardSearchRow?.cnt || 0),
    aiActionsThisMonth: Number(aiRow?.cnt || 0),
    activeCampaigns: countUserActiveCampaigns(cleanUid),
    coverLettersThisMonth: Number(coverRow?.cnt || 0),
    cvGenerationsThisMonth: Number(cvGenRow?.cnt || 0),
  };
}

export function getAdminCampaignsOverview(limit = 50) {
  const db = getEngineDb();
  const campaigns = (
    db.prepare('SELECT * FROM campaigns ORDER BY updated_at DESC LIMIT ?').all(limit) as any[]
  ).map(mapCampaignRow);

  const recentRuns = (
    db.prepare('SELECT * FROM campaign_runs ORDER BY started_at DESC LIMIT 30').all() as any[]
  ).map(mapCampaignRunRow);

  const totals = db
    .prepare(
      `SELECT
        COUNT(*) AS totalOpps,
        SUM(CASE WHEN engine_source = 'api_discovery' THEN 1 ELSE 0 END) AS apiOpps,
        SUM(CASE WHEN engine_source = 'hidden_discovery' THEN 1 ELSE 0 END) AS hiddenOpps,
        SUM(CASE WHEN engine_source = 'employer_direct' THEN 1 ELSE 0 END) AS employerOpps,
        SUM(CASE WHEN verification_status != 'Unverified' THEN 1 ELSE 0 END) AS verifiedOpps,
        SUM(CASE WHEN status IN ('sent', 'reply_received', 'interview', 'offer', 'rejected') THEN 1 ELSE 0 END) AS sentOpps,
        SUM(CASE WHEN status = 'action_required' THEN 1 ELSE 0 END) AS actionRequiredOpps,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failedOpps
       FROM campaign_opportunities`
    )
    .get() as any;

  const activeCampaignsCount = Number(
    (db.prepare("SELECT COUNT(*) AS cnt FROM campaigns WHERE status = 'active'").get() as any)?.cnt || 0
  );
  const automatedCampaignsCount = Number(
    (
      db
        .prepare("SELECT COUNT(*) AS cnt FROM campaigns WHERE status = 'active' AND auto_apply_enabled = 1")
        .get() as any
    )?.cnt || 0
  );
  const exclusionsCount = Number(
    (db.prepare('SELECT COUNT(*) AS cnt FROM user_excluded_companies').get() as any)?.cnt || 0
  );

  return {
    summary: {
      totalCampaigns: campaigns.length,
      activeCampaigns: activeCampaignsCount,
      automatedCampaigns: automatedCampaignsCount,
      totalExclusions: exclusionsCount,
      totalOpportunities: Number(totals?.totalOpps || 0),
      apiDiscoveredOpportunities: Number(totals?.apiOpps || 0),
      hiddenDiscoveredOpportunities: Number(totals?.hiddenOpps || 0),
      employerDirectOpportunities: Number(totals?.employerOpps || 0),
      verifiedOpportunities: Number(totals?.verifiedOpps || 0),
      sentApplications: Number(totals?.sentOpps || 0),
      actionRequiredCount: Number(totals?.actionRequiredOpps || 0),
      failedCount: Number(totals?.failedOpps || 0),
    },
    campaigns,
    recentRuns,
  };
}








