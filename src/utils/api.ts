import { auth } from '../firebase';
import {
  AdminEngineOverview,
  AdminReviewStatus,
  ApplicationAttachmentInput,
  ApplicationDeliveryStatus,
  ApplicationSubmissionChannel,
  ApplicationSubmissionRecord,
  AtsReport,
  BackgroundJobRecord,
  CandidateProfile,
  CandidateSubscriptionRecord,
  CareerChangeRecord,
  CareerJobRecord,
  CompanyIntelligenceReport,
  CompanyRecord,
  CompanySignalRecord,
  ConnectionTestResult,
  ContactConfidenceLevel,
  CrmEmailSyncEvent,
  CvDocument,
  DeployAuthMethod,
  DeployConfigView,
  DeployDashboardState,
  DeployEnvVarItem,
  DeployProtocol,
  DeployRunRecord,
  DomainHealthCheckResult,
  EmployerApplicationStatus,
  GroundingSource,
  HiddenOpportunity,
  HrContactRecord,
  IntelligenceMatchItem,
  InterviewPrepReport,
  InterviewSimFeedback,
  InterviewSimMessage,
  GeocodedPlace,
  GeoReverseResponse,
  GeoSearchResponse,
  JobAvailabilityCheck,
  JobListing,
  Lang,
  NeedClassification,
  NotificationRecord,
  OutreachDraft,
  RecruiterFinderResult,
  ResendDomainDiagnostics,
  SalaryVisaReport,
  SmartMatchReport,
  SourceConfigRecord,
  VerificationReport,
} from '../types';

// Session token for Email/Password verified accounts — held strictly in JS memory (never localStorage)
let inMemoryAppSessionToken: string | null = null;

export function setAppSessionToken(token: string | null): void {
  inMemoryAppSessionToken = token && token.trim() ? token.trim() : null;
}

export function getAppSessionToken(): string | null {
  return inMemoryAppSessionToken;
}

async function resolveBearerToken(): Promise<string | null> {
  try {
    const user = auth.currentUser;
    if (user) {
      const idToken = await user.getIdToken();
      if (idToken) return idToken;
    }
  } catch {
    // fallback to in-memory app session token
  }
  return inMemoryAppSessionToken;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = await resolveBearerToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export interface AppAuthUser {
  uid: string;
  email: string;
  fullName: string;
  emailVerified: boolean;
  accountRole: 'candidate' | 'recruiter';
  isAdmin: boolean;
  provider: 'password' | 'firebase';
}

export interface TurnstilePublicConfig {
  enabled: boolean;
  configured: boolean;
  misconfigured: boolean;
  siteKey: string | null;
}

export async function fetchTurnstileConfig(): Promise<TurnstilePublicConfig> {
  try {
    const res = await fetch('/api/auth/turnstile-config', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) {
      return { enabled: false, configured: false, misconfigured: false, siteKey: null };
    }
    const data = (await res.json()) as Partial<TurnstilePublicConfig>;
    return {
      enabled: Boolean(data.enabled),
      configured: Boolean(data.configured),
      misconfigured: Boolean(data.misconfigured),
      siteKey: typeof data.siteKey === 'string' && data.siteKey ? data.siteKey : null,
    };
  } catch {
    return { enabled: false, configured: false, misconfigured: false, siteKey: null };
  }
}

export function verifyTurnstileTokenServer(payload: {
  turnstileToken: string;
  action: 'register' | 'login' | 'verify_code' | 'resend_code' | 'forgot_password' | 'reset_password';
}) {
  return postJson<{
    ok: boolean;
    verified: boolean;
    code: string;
    action: string;
    hostname?: string;
    verificationReceipt?: string;
    expiresInSeconds?: number;
  }>('/api/auth/turnstile-verify', payload);
}

export function authRegisterWithPassword(payload: {
  firstName?: string;
  lastName?: string;
  fullName: string;
  email: string;
  password: string;
  accountRole?: 'candidate' | 'recruiter';
  turnstileToken?: string;
  turnstileReceipt?: string;
  websiteHp?: string;
}) {
  return postJson<{
    user: AppAuthUser;
    token: string;
    verificationRequired: boolean;
    emailSent: boolean;
    emailReason: string;
    expiresAt: string;
    cooldownSeconds: number;
  }>('/api/auth/register', payload);
}

export function authLoginWithPassword(payload: {
  email: string;
  password: string;
  turnstileToken?: string;
}) {
  return postJson<{
    user: AppAuthUser;
    token: string;
    verificationRequired: boolean;
    emailSent?: boolean;
    emailReason?: string;
    expiresAt?: string;
  }>('/api/auth/login', payload);
}

export function authVerifyEmailCode(payload: {
  email: string;
  code: string;
  turnstileToken?: string;
}) {
  return postJson<{
    verified: boolean;
    user: AppAuthUser;
    token: string;
    message: string;
  }>('/api/auth/verify-code', payload);
}

export function authResendVerificationCode(payload: {
  email: string;
  turnstileToken?: string;
}) {
  return postJson<{
    alreadyVerified?: boolean;
    user?: AppAuthUser;
    token?: string;
    emailSent: boolean;
    emailReason: string;
    expiresAt?: string;
    cooldownSeconds?: number;
  }>('/api/auth/resend-code', payload);
}

export function authForgotPassword(payload: {
  email: string;
  turnstileToken?: string;
}) {
  return postJson<{
    emailSent: boolean;
    emailReason: string;
    expiresAt?: string;
    cooldownSeconds?: number;
  }>('/api/auth/forgot-password', payload);
}

export function authResetPassword(payload: {
  email: string;
  code: string;
  newPassword: string;
  turnstileToken?: string;
}) {
  return postJson<{
    reset: boolean;
    user: AppAuthUser;
    token: string;
    message: string;
  }>('/api/auth/reset-password', payload);
}

export function authLogout() {
  return postJson<{ ok: boolean }>('/api/auth/logout', {});
}

export async function authFetchCurrentSession(): Promise<{
  authenticated: boolean;
  blocked?: boolean;
  moderationStatus?: 'rejected' | 'suspended';
  moderationNote?: string;
  error?: string;
  user?: AppAuthUser;
  token?: string;
}> {
  try {
    const res = await fetch('/api/auth/me', {
      method: 'GET',
      credentials: 'same-origin',
      headers: await getAuthHeaders(),
    });
    const data = await res.json().catch(() => ({ authenticated: false }));
    if (res.status === 403 && data?.code === 'ACCOUNT_MODERATED') {
      return {
        authenticated: false,
        blocked: true,
        moderationStatus:
          data.moderationStatus === 'rejected' ? 'rejected' : 'suspended',
        moderationNote: String(data.moderationNote || ''),
        error: String(data.error || ''),
      };
    }
    if (!res.ok) {
      return { authenticated: false };
    }
    return data as { authenticated: boolean; user?: AppAuthUser; token?: string };
  } catch {
    return { authenticated: false };
  }
}

export function syncFirebaseDirectoryProfile(payload: {
  fullName?: string;
  accountRole?: 'candidate' | 'recruiter';
  lang?: string;
  discoverable?: boolean;
  gdprConsent?: boolean;
  companyName?: string;
  companyWebsite?: string;
  profile?: CandidateProfile | null;
  cvs?: CvDocument[];
  applications?: any[];
  watchlist?: any[];
}) {
  return requestJson<{ synced: boolean }>('POST', '/api/account/sync-directory', payload);
}

export interface ServerWorkspaceData {
  uid: string;
  profile: CandidateProfile | null;
  cvs: CvDocument[];
  applications: any[];
  watchlist: any[];
  accountRole: 'candidate' | 'recruiter';
  lang: string;
  discoverable: boolean;
  gdprConsent: boolean;
  companyName: string;
  companyWebsite: string;
  updatedAt: string;
}

export function fetchServerWorkspace() {
  return requestJson<{ workspace: ServerWorkspaceData | null }>('GET', '/api/account/workspace');
}

export function saveServerWorkspace(patch: {
  profile?: CandidateProfile | null;
  cvs?: CvDocument[];
  applications?: any[];
  watchlist?: any[];
  accountRole?: 'candidate' | 'recruiter';
  lang?: string;
  discoverable?: boolean;
  gdprConsent?: boolean;
  companyName?: string;
  companyWebsite?: string;
}) {
  return requestJson<{ workspace: ServerWorkspaceData }>('PUT', '/api/account/workspace', patch);
}

export function deleteServerWorkspace(deleteAccount = false) {
  const qs = deleteAccount ? '?deleteAccount=true' : '';
  return requestJson<{ deleted: boolean }>('DELETE', `/api/account/workspace${qs}`);
}

async function requestJson<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  body?: unknown,
  extraHeaders?: Record<string, string>
): Promise<T> {
  const headers = { ...(await getAuthHeaders()), ...(extraHeaders || {}) };
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      cache: method === 'GET' ? 'no-store' : undefined,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : '';
    if (/failed to fetch|networkerror|load failed|network request failed/i.test(rawMsg)) {
      throw new Error(
        'Connexion au serveur interrompue ou délai dépassé. Vérifiez votre connexion et réessayez.'
      );
    }
    throw err instanceof Error ? err : new Error('Erreur réseau lors de la communication avec le serveur.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 || data?.code === 'AUTH_REQUIRED') {
      throw new Error(
        data?.error ||
          'Connexion requise : veuillez vous connecter avec votre compte JOBFOUNDS pour utiliser cette fonctionnalité.'
      );
    }
    if (res.status === 413) {
      throw new Error(
        data?.error ||
          'Le fichier envoyé est trop volumineux (limite : 10 Mo). Compressez-le puis réessayez.'
      );
    }
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

function postJson<T>(url: string, body: unknown): Promise<T> {
  return requestJson<T>('POST', url, body);
}

export function fetchLiveJobFeeds(params: {
  query?: string;
  country?: string;
  city?: string;
  workMode?: string;
  contractType?: string;
}) {
  return postJson<{
    jobs: JobListing[];
    activeProviders: string[];
    fetchedAt: string;
  }>('/api/jobs/feeds', params);
}

export function fetchCompanyIntelligence(params: {
  companyName: string;
  country?: string;
  lang: Lang;
}) {
  return postJson<CompanyIntelligenceReport>('/api/company/intel', params);
}

export function searchGlobalJobs(params: {
  query: string;
  country: string;
  city: string;
  workMode: string;
  contractType: string;
  experienceLevel: string;
  degree: string;
  skills: string;
  languages: string;
  minSalary: string;
  company: string;
  datePosted: string;
  lang: Lang;
}) {
  return postJson<{
    searchSummary: string;
    jobs: JobListing[];
    groundingSources: GroundingSource[];
  }>('/api/jobs/search', params);
}

export function discoverHiddenOpportunities(params: {
  sector: string;
  country: string;
  city: string;
  roleFocus: string;
  companyQuery: string;
  lang: Lang;
}) {
  return postJson<{
    radarSummary: string;
    opportunities: HiddenOpportunity[];
    groundingSources: GroundingSource[];
  }>('/api/opportunities/discover', params);
}

export function verifyJobOffer(params: {
  companyName: string;
  jobTitle: string;
  jobUrl: string;
  contactEmail: string;
  salaryOffered: string;
  jobText: string;
  lang: Lang;
}) {
  return postJson<VerificationReport>('/api/jobs/verify', params);
}

export interface CvExtractionReportClient {
  fileName: string;
  detectedFormat: 'pdf' | 'docx' | 'doc' | 'txt' | 'image';
  sizeBytes: number;
  extractedChars: number;
  extractionMethod:
    | 'gemini_pdf_multimodal'
    | 'gemini_image_ocr'
    | 'gemini_structured'
    | 'deterministic_parser';
  sectionsDetected: {
    identity: boolean;
    contact: boolean;
    summary: boolean;
    experiencesCount: number;
    educationCount: number;
    skillsCount: number;
    softSkillsCount: number;
    languagesCount: number;
    certificationsCount: number;
    projectsCount: number;
    otherInfo: boolean;
  };
  warnings: string[];
}

export interface CvOfferMatchResult {
  atsScore: number;
  matchingSkills: string[];
  missingSkills: string[];
  importantAtsKeywords: string[];
  relevantExperiences: Array<{ role: string; company: string; reason: string }>;
  improvements: string[];
  integrityNote: string;
}

export function importCvFile(params: {
  fileName: string;
  mimeType: string;
  base64Data: string;
  lang: Lang;
}) {
  return postJson<Partial<CvDocument> & { extractionReport?: CvExtractionReportClient }>(
    '/api/cv/import-file',
    params
  );
}

export function createGuidedCvDraft(params: {
  draft: Record<string, any>;
  lang: Lang;
}) {
  return postJson<{ cv: Partial<CvDocument>; aiPolished: boolean }>(
    '/api/cv/guided-draft',
    params
  );
}

export function analyzeCvOfferMatch(params: {
  cvData: CvDocument;
  offerText: string;
  lang: Lang;
}) {
  return postJson<CvOfferMatchResult>('/api/cv/offer-match', params);
}

export function optimizeCv(params: {
  action: 'correct' | 'optimize' | 'tailor' | 'cover_letter' | 'import_parse';
  cvData?: CvDocument;
  rawText?: string;
  targetJob?: string;
  lang: Lang;
}) {
  return postJson<any>('/api/cv/optimize', params);
}

export function analyzeAtsResume(params: {
  cvText: string;
  jobDescription: string;
  lang: Lang;
}) {
  return postJson<AtsReport>('/api/ats/analyze', params);
}

export function evaluateSmartMatch(params: {
  profile: CandidateProfile;
  job: JobListing;
  lang: Lang;
}) {
  return postJson<SmartMatchReport>('/api/match/evaluate', params);
}

export function findRecruiters(params: {
  company: string;
  country: string;
  department: string;
  lang: Lang;
}) {
  return postJson<RecruiterFinderResult>('/api/recruiters/find', params);
}

export function simulateInterviewTurn(params: {
  role: string;
  company: string;
  details: string;
  profile: CandidateProfile;
  history: InterviewSimMessage[];
  userAnswer: string;
  lang: Lang;
}) {
  return postJson<{
    feedback: InterviewSimFeedback | null;
    nextQuestion: string;
    questionCategory: string;
    isComplete: boolean;
    finalSummary: string;
  }>('/api/interview/simulate', params);
}

export function checkWatchlistTarget(params: {
  kind: 'company' | 'search';
  label: string;
  country: string;
  sector: string;
  lang: Lang;
}) {
  return postJson<{
    newSignalsCount: number;
    classification: string;
    summary: string;
    highlights: string[];
    checkedAt: string;
    groundingSources: GroundingSource[];
  }>('/api/watchlist/check', params);
}

export function generateOutreach(params: {
  profile: CandidateProfile;
  opportunity: HiddenOpportunity | JobListing;
  lang: Lang;
}) {
  return postJson<OutreachDraft>('/api/career/assist', {
    mode: 'outreach',
    payload: { profile: params.profile, opportunity: params.opportunity },
    lang: params.lang,
  });
}

export function generateInterviewPrep(params: {
  role: string;
  company: string;
  details: string;
  profile: CandidateProfile;
  lang: Lang;
}) {
  return postJson<InterviewPrepReport>('/api/career/assist', {
    mode: 'interview',
    payload: {
      role: params.role,
      company: params.company,
      details: params.details,
      profile: params.profile,
    },
    lang: params.lang,
  });
}

export function fetchSalaryVisaIntel(params: {
  role: string;
  experienceLevel: string;
  destinationCountry: string;
  destinationCity: string;
  originCountry: string;
  lang: Lang;
}) {
  return postJson<SalaryVisaReport>('/api/career/assist', {
    mode: 'salary_visa',
    payload: params,
    lang: params.lang,
  });
}

// =============================================================================
// GLOBAL RECRUITMENT INTELLIGENCE, CAREER MONITOR, HR CONTACTS & MATCHING APIs
// =============================================================================

export function fetchIntelligenceCompanies(params?: {
  search?: string;
  country?: string;
  sector?: string;
  monitored?: boolean;
  limit?: number;
}) {
  const qs = new URLSearchParams();
  if (params?.search) qs.set('search', params.search);
  if (params?.country) qs.set('country', params.country);
  if (params?.sector) qs.set('sector', params.sector);
  if (params?.monitored) qs.set('monitored', 'true');
  if (params?.limit) qs.set('limit', String(params.limit));
  const query = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson<{ companies: CompanyRecord[] }>('GET', `/api/intelligence/companies${query}`);
}

export function registerIntelligenceCompany(payload: {
  officialName: string;
  officialWebsite?: string;
  country?: string;
  location?: string;
  sector?: string;
  estimatedSize?: string;
  careersUrl?: string;
  monitored?: boolean;
  monitorIntervalMinutes?: number;
  autoCheckNow?: boolean;
}) {
  return requestJson<{
    company: CompanyRecord;
    created: boolean;
    merged: boolean;
    monitorResult?: any;
  }>('POST', '/api/intelligence/companies', payload);
}

export function fetchIntelligenceCompanyDetail(companyId: string) {
  return requestJson<{
    company: CompanyRecord;
    careerJobs: CareerJobRecord[];
    careerChanges: CareerChangeRecord[];
    signals: CompanySignalRecord[];
    contacts: HrContactRecord[];
  }>('GET', `/api/intelligence/companies/${encodeURIComponent(companyId)}`);
}

export function updateIntelligenceCompany(
  companyId: string,
  payload: Partial<{
    officialName: string;
    officialWebsite: string;
    careersUrl: string;
    country: string;
    location: string;
    sector: string;
    estimatedSize: string;
    monitored: boolean;
    monitorIntervalMinutes: number;
    verificationStatus: 'Verified' | 'Partially Verified' | 'Unverified';
  }>
) {
  return requestJson<{ company: CompanyRecord }>(
    'PATCH',
    `/api/intelligence/companies/${encodeURIComponent(companyId)}`,
    payload
  );
}

export function triggerCareerPageMonitor(companyId: string, mode: 'sync' | 'queue' = 'sync') {
  return requestJson<{ result?: any; queued?: boolean; job?: BackgroundJobRecord }>(
    'POST',
    `/api/intelligence/companies/${encodeURIComponent(companyId)}/monitor-career`,
    { mode }
  );
}

export function triggerCompanySignalScan(companyId: string, mode: 'sync' | 'queue' = 'sync') {
  return requestJson<{ result?: any; queued?: boolean; job?: BackgroundJobRecord }>(
    'POST',
    `/api/intelligence/companies/${encodeURIComponent(companyId)}/scan-signals`,
    { mode }
  );
}

export function triggerHrContactDiscovery(
  companyId: string,
  department = '',
  mode: 'sync' | 'queue' = 'sync'
) {
  return requestJson<{ result?: any; queued?: boolean; job?: BackgroundJobRecord }>(
    'POST',
    `/api/intelligence/companies/${encodeURIComponent(companyId)}/discover-contacts`,
    { department, mode }
  );
}

export function fetchIntelligenceSignals(companyId?: string) {
  const qs = companyId ? `?companyId=${encodeURIComponent(companyId)}` : '';
  return requestJson<{ signals: CompanySignalRecord[] }>('GET', `/api/intelligence/signals${qs}`);
}

export function fetchIntelligenceContacts(companyId?: string) {
  const qs = companyId ? `?companyId=${encodeURIComponent(companyId)}` : '';
  return requestJson<{ contacts: HrContactRecord[] }>('GET', `/api/intelligence/contacts${qs}`);
}

export function fetchIntelligenceCareerJobs(limit = 120) {
  return requestJson<{ jobs: CareerJobRecord[] }>(
    'GET',
    `/api/intelligence/career-jobs?limit=${limit}`
  );
}

export function computeIntelligenceMatches(profile: Partial<CandidateProfile>) {
  return requestJson<{
    matches: IntelligenceMatchItem[];
    counts: {
      total: number;
      confirmedJobs: number;
      confirmedNeeds: number;
      probableSignals: number;
      potentialOpportunities: number;
    };
    evaluatedAt: string;
  }>('POST', '/api/intelligence/match', { profile });
}

// =============================================================================
// PERSONALIZED CANDIDATE NOTIFICATIONS & OFFLINE PREFERENCES
// =============================================================================

export function fetchUserNotifications() {
  return requestJson<{
    notifications: NotificationRecord[];
    unreadCount: number;
    subscription: CandidateSubscriptionRecord | null;
    emailDeliveryAvailable: boolean;
  }>('GET', '/api/notifications');
}

export function saveNotificationPreferences(payload: {
  profile: Record<string, any>;
  preferredCountries: string[];
  preferredSectors: string[];
  frequency: 'instant' | 'daily' | 'weekly';
  channels: { inApp: boolean; email: boolean; push: boolean };
  enabled: boolean;
}) {
  return requestJson<{ subscription: CandidateSubscriptionRecord }>(
    'PUT',
    '/api/notifications/preferences',
    payload
  );
}

export function markUserNotificationRead(id?: string) {
  return requestJson<{ updated: number }>('POST', '/api/notifications/read', { id });
}

export function runCandidateNotificationMatchNow(payload?: {
  profile?: Record<string, any>;
  preferredCountries?: string[];
  preferredSectors?: string[];
}) {
  return requestJson<{
    created: number;
    emailSent: boolean;
    notifications: NotificationRecord[];
  }>('POST', '/api/notifications/run-match', payload ?? {});
}

// =============================================================================
// ADMIN ENGINE CONTROL, SOURCE GOVERNANCE & AUDIT LOGS
// =============================================================================

export function fetchAdminEngineOverview() {
  return requestJson<AdminEngineOverview>('GET', '/api/admin/overview');
}

export function adminToggleSource(sourceId: string, enabled: boolean) {
  return requestJson<{ source: SourceConfigRecord }>(
    'POST',
    `/api/admin/sources/${encodeURIComponent(sourceId)}/toggle`,
    { enabled }
  );
}

export function adminReviewSignal(
  signalId: string,
  payload: {
    adminStatus: AdminReviewStatus;
    adminNote?: string;
    classification?: NeedClassification;
  }
) {
  return requestJson<{ signal: CompanySignalRecord }>(
    'POST',
    `/api/admin/signals/${encodeURIComponent(signalId)}/review`,
    payload
  );
}

export function adminReviewContact(
  contactId: string,
  payload: {
    adminStatus: AdminReviewStatus;
    confidenceLevel?: ContactConfidenceLevel;
  }
) {
  return requestJson<{ contact: HrContactRecord }>(
    'POST',
    `/api/admin/contacts/${encodeURIComponent(contactId)}/review`,
    payload
  );
}

export function adminMergeCompanies(sourceId: string, targetId: string) {
  return requestJson<{ company: CompanyRecord }>('POST', '/api/admin/companies/merge', {
    sourceId,
    targetId,
  });
}

export function adminEnqueueBackgroundJob(payload: {
  jobType: BackgroundJobRecord['jobType'];
  companyId?: string;
  department?: string;
}) {
  return requestJson<{ job: BackgroundJobRecord; deduplicated: boolean }>(
    'POST',
    '/api/admin/jobs/enqueue',
    payload
  );
}

export function adminRetryBackgroundJob(jobId: string) {
  return requestJson<{ job: BackgroundJobRecord }>(
    'POST',
    `/api/admin/jobs/${encodeURIComponent(jobId)}/retry`
  );
}

export function adminRunWorkerTickNow() {
  return requestJson<{
    summary: { scheduledRecurring: number; processed: number; succeeded: number; failed: number };
  }>('POST', '/api/admin/worker/tick');
}

export function adminSendTestEmail(to?: string) {
  return requestJson<{
    recipient: string;
    emailSent: boolean;
    emailReason: string;
    messageId?: string;
    config: {
      resendKeyConfigured: boolean;
      fromEmailConfigured: boolean;
      fromEmail: string;
      ready: boolean;
    };
  }>('POST', '/api/admin/email/test', to ? { to } : {});
}

export function adminScanAllCareers() {
  return requestJson<{
    scannedCount: number;
    results: Array<{
      companyId: string;
      companyName: string;
      atsProvider: string;
      activeCount: number;
      addedCount: number;
      removedCount: number;
      error?: string;
    }>;
  }>('POST', '/api/admin/companies/scan-all-careers', {});
}

// =============================================================================
// ADMIN ONLY: PLATFORM USERS, FULL DOSSIERS, ADMIN ROLE MANAGEMENT & SUBMISSIONS
// =============================================================================

export type UserModerationStatus = 'approved' | 'pending' | 'rejected' | 'suspended';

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

export interface AdminRoleRecord {
  email: string;
  grantedBy: string;
  note: string;
  createdAt: string;
  source: 'bootstrap' | 'env' | 'database';
  removable: boolean;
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

export interface AdminUserDossier {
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
}

export function fetchAdminPlatformUsers(search = '') {
  const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
  return requestJson<{
    users: AdminPlatformUserSummary[];
    admins: AdminRoleRecord[];
  }>('GET', `/api/admin/users${qs}`);
}

export function fetchAdminUserDossier(uid: string) {
  return requestJson<{ dossier: AdminUserDossier }>(
    'GET',
    `/api/admin/users/${encodeURIComponent(uid)}`
  );
}

export function adminModerateUser(
  uid: string,
  payload: {
    email?: string;
    moderationStatus?: UserModerationStatus;
    moderationNote?: string;
    emailVerified?: boolean;
    accountRole?: 'candidate' | 'recruiter';
    isAdmin?: boolean;
  }
) {
  return requestJson<{ user: AppAuthUser }>(
    'POST',
    `/api/admin/users/${encodeURIComponent(uid)}/moderate`,
    payload
  );
}

export function adminGrantAdminRole(email: string, note = '') {
  return requestJson<{
    grant: AdminRoleRecord;
    admins: AdminRoleRecord[];
    message: string;
  }>('POST', '/api/admin/admins/grant', { email, note });
}

export function adminRevokeAdminRole(email: string) {
  return requestJson<{
    revoked: boolean;
    admins: AdminRoleRecord[];
  }>('POST', '/api/admin/admins/revoke', { email });
}

export function fetchAdminSubmissions(limit = 120) {
  return requestJson<{ submissions: AdminSubmissionView[] }>(
    'GET',
    `/api/admin/applications?limit=${limit}`
  );
}

export function adminModerateSubmission(
  submissionId: string,
  payload: { status: 'pending' | 'approved' | 'rejected'; note?: string }
) {
  return requestJson<{ submission: AdminSubmissionView }>(
    'POST',
    `/api/admin/applications/${encodeURIComponent(submissionId)}/moderate`,
    payload
  );
}

// =============================================================================
// MULTI-COUNTRY COMPANY DISCOVERY (MODULE 1) & GMAIL CRM SYNC (MODULE 7)
// =============================================================================

export function discoverMultiCountryCompanies(payload: {
  countries: string[];
  sector?: string;
  keywords?: string;
  lang?: Lang;
}) {
  return requestJson<{
    countries: string[];
    sector: string;
    companiesDiscovered: number;
    companiesCreated: number;
    signalsRecorded: number;
    backgroundJobsQueued: number;
    companies: Array<{
      company: CompanyRecord;
      created: boolean;
      signalSummary: string;
      sourceUrl: string;
    }>;
    discoveredAt: string;
  }>('POST', '/api/intelligence/discover-companies', payload);
}

export function syncGmailCrmReplies(
  gmailAccessToken: string,
  applications: Array<{
    id: string;
    company: string;
    role: string;
    stage?: string;
    contactName?: string;
    contactChannel?: string;
  }>
) {
  return requestJson<{
    syncedAt: string;
    scannedMessages: number;
    matchedReplies: Array<
      Omit<CrmEmailSyncEvent, 'id' | 'syncedAt'> & { isNew: boolean }
    >;
  }>(
    'POST',
    '/api/crm/gmail-sync',
    { applications },
    { 'X-Gmail-Access-Token': gmailAccessToken }
  );
}

export function fetchCrmEmailSyncHistory(limit = 40) {
  return requestJson<{ events: CrmEmailSyncEvent[]; inboundEmailEnabled?: boolean }>(
    'GET',
    `/api/crm/email-sync-history?limit=${limit}`
  );
}

// =============================================================================
// REAL LIVE JOB AVAILABILITY & APPLICATION SUBMISSION ENGINE
// =============================================================================

export function checkJobAvailability(url: string) {
  return requestJson<{ result: JobAvailabilityCheck }>('POST', '/api/jobs/check-availability', {
    url,
  });
}

export interface EmployerFormQuestion {
  id: string;
  fieldName: string;
  label: string;
  description?: string;
  inputType: 'text' | 'textarea' | 'select' | 'multi_select' | 'boolean' | 'number' | 'url' | 'file';
  required: boolean;
  options: Array<{ label: string; value: string }>;
  isStandardField: boolean;
}

export interface AnsweredFormQuestion {
  id: string;
  fieldName: string;
  label: string;
  inputType: 'text' | 'textarea' | 'select' | 'multi_select' | 'boolean' | 'number' | 'url' | 'file';
  required: boolean;
  answer: string;
  selectedOptionValue?: string;
  options?: Array<{ label: string; value: string }>;
  source: 'profile_cv' | 'ai_grounded' | 'user_edited';
}

export interface InspectedEmployerForm {
  officialUrl: string;
  applyUrl: string;
  provider:
    | 'greenhouse'
    | 'lever'
    | 'ashby'
    | 'recruitee'
    | 'workable'
    | 'smartrecruiters'
    | 'workday'
    | 'generic_html'
    | 'unknown';
  providerLabel: string;
  boardToken: string;
  jobId: string;
  formDetected: boolean;
  directSubmitSupported: boolean;
  captchaDetected: boolean;
  loginRequired: boolean;
  questions: EmployerFormQuestion[];
  screeningQuestionCount: number;
  summaryNote: string;
  inspectedAt: string;
}

export function inspectEmployerFormApi(payload: {
  officialUrl: string;
  roleTitle?: string;
  companyName?: string;
  jobDescription?: string;
  campaignId?: string;
  campaignOpportunityId?: string;
  coverLetter?: string;
}) {
  return requestJson<{
    form: InspectedEmployerForm;
    answers: AnsweredFormQuestion[];
  }>('POST', '/api/applications/inspect-form', payload);
}

export function submitRealApplication(payload: {
  applicationId?: string;
  companyId?: string;
  recruiterId?: string;
  campaignId?: string;
  campaignOpportunityId?: string;
  companyName: string;
  roleTitle: string;
  opportunityType: 'published_job' | 'hidden_opportunity';
  classification?: NeedClassification | '';
  channel: ApplicationSubmissionChannel;
  recipientEmail?: string;
  recipientName?: string;
  officialUrl?: string;
  subject: string;
  coverLetter: string;
  cvVersionName?: string;
  candidateName?: string;
  candidatePhone?: string;
  candidateLinkedin?: string;
  attachments?: ApplicationAttachmentInput[];
  formAnswers?: AnsweredFormQuestion[];
  explicitAuthorization: true;
}) {
  return requestJson<{
    submission: ApplicationSubmissionRecord;
    transmitted: boolean;
    deliveryStatus: ApplicationDeliveryStatus;
    message: string;
    nextStepUrl?: string;
    mxVerified?: boolean;
    requiresHumanPortal?: boolean;
    answeredQuestions?: AnsweredFormQuestion[];
    availabilityCheck?: JobAvailabilityCheck | null;
  }>('POST', '/api/applications/submit', payload);
}

export function fetchApplicationSubmissions(limit = 60) {
  return requestJson<{
    submissions: ApplicationSubmissionRecord[];
    emailRelayReady: boolean;
  }>('GET', `/api/applications/submissions?limit=${limit}`);
}

export function confirmPortalApplicationSubmission(submissionId: string, portalReference = '') {
  return requestJson<{ submission: ApplicationSubmissionRecord }>(
    'POST',
    `/api/applications/submissions/${encodeURIComponent(submissionId)}/confirm-portal`,
    { portalReference }
  );
}

export function fetchEmployerApplications(limit = 60) {
  return requestJson<{ applications: ApplicationSubmissionRecord[] }>(
    'GET',
    `/api/employer/applications?limit=${limit}`
  );
}

export function respondToEmployerApplicationApi(
  submissionId: string,
  payload: { status: EmployerApplicationStatus; replyMessage: string }
) {
  return requestJson<{ submission: ApplicationSubmissionRecord }>(
    'POST',
    `/api/employer/applications/${encodeURIComponent(submissionId)}/respond`,
    payload
  );
}

export async function downloadSubmissionAttachment(
  submissionId: string,
  index: number,
  fallbackFilename = 'document'
): Promise<void> {
  const token = (await resolveBearerToken()) || '';
  const res = await fetch(
    `/api/employer/applications/${encodeURIComponent(submissionId)}/attachments/${index}`,
    {
      method: 'GET',
      credentials: 'same-origin',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as any)?.error || `Téléchargement refusé (${res.status})`);
  }
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') || '';
  const match = cd.match(/filename="([^"]+)"/);
  const filename = match?.[1] || fallbackFilename;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function fetchEmailDeliveryStatus() {
  return requestJson<{ diagnostics: ResendDomainDiagnostics }>('GET', '/api/email/status');
}

// =============================================================================
// OPENSTREETMAP & NOMINATIM FREE GEOCODING CLIENT HELPERS
// =============================================================================

export function searchGeoPlaces(params: {
  q?: string;
  city?: string;
  country?: string;
  lang?: Lang;
  limit?: number;
}) {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.city) qs.set('city', params.city);
  if (params.country) qs.set('country', params.country);
  if (params.lang) qs.set('lang', params.lang);
  if (params.limit) qs.set('limit', String(params.limit));
  return requestJson<GeoSearchResponse>('GET', `/api/geo/search?${qs.toString()}`);
}

export function reverseGeoPlace(lat: number, lon: number, lang: Lang = 'en') {
  const qs = new URLSearchParams({
    lat: String(lat),
    lon: String(lon),
    lang,
  });
  return requestJson<GeoReverseResponse>('GET', `/api/geo/reverse?${qs.toString()}`);
}

export function resolveGeoBatch(labels: string[], lang: Lang = 'en') {
  return postJson<{ resolved: Record<string, GeocodedPlace> }>('/api/geo/resolve-batch', {
    labels,
    lang,
  });
}

// =============================================================================
// ADMIN ONLY: HOSTINGER PRODUCTION DEPLOYMENT CENTER API HELPERS
// =============================================================================

export function fetchAdminDeployState() {
  return requestJson<DeployDashboardState>('GET', '/api/admin/deploy/state');
}

export function saveAdminDeployConfig(payload: {
  protocol: DeployProtocol;
  host: string;
  port: number;
  username: string;
  remotePath: string;
  domain: string;
  environment: 'production' | 'staging';
  nodeVersion: string;
  authMethod: DeployAuthMethod;
  sshPrivateKey?: string;
  sshPassphrase?: string;
  clearSshKey?: boolean;
}) {
  return requestJson<{ config: DeployConfigView; state: DeployDashboardState }>(
    'PUT',
    '/api/admin/deploy/config',
    payload
  );
}

export function saveAdminDeployEnv(
  entries: Array<{ key: string; value?: string; clear?: boolean }>
) {
  return requestJson<{ envVars: DeployEnvVarItem[]; state: DeployDashboardState }>(
    'PUT',
    '/api/admin/deploy/env',
    { entries }
  );
}

export function testAdminHostingerConnection(oneTimePassword?: string) {
  return requestJson<{ result: ConnectionTestResult; state: DeployDashboardState }>(
    'POST',
    '/api/admin/deploy/test-connection',
    oneTimePassword ? { oneTimePassword } : {}
  );
}

export function checkAdminLiveDomain(domain?: string) {
  return requestJson<{ result: DomainHealthCheckResult }>(
    'POST',
    '/api/admin/deploy/check-domain',
    domain ? { domain } : {}
  );
}

export function triggerAdminHostingerDeploy(oneTimePassword?: string) {
  return requestJson<{ run: DeployRunRecord }>(
    'POST',
    '/api/admin/deploy/run',
    oneTimePassword ? { oneTimePassword } : {}
  );
}

export function fetchAdminDeployRun(runId: string) {
  return requestJson<{ run: DeployRunRecord }>(
    'GET',
    `/api/admin/deploy/runs/${encodeURIComponent(runId)}`
  );
}

export async function downloadAdminDeployBundle(): Promise<void> {
  const token = (await resolveBearerToken()) || '';
  const res = await fetch('/api/admin/deploy/package', {
    method: 'GET',
    credentials: 'same-origin',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as any)?.error || `Téléchargement échoué (${res.status})`);
  }
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') || '';
  const match = cd.match(/filename="([^"]+)"/);
  const filename = match?.[1] || 'jobfounds-release.tar.gz';
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export interface SqliteBackupFileItem {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

export function fetchAdminSqliteBackups() {
  return requestJson<{ backups: SqliteBackupFileItem[] }>('GET', '/api/admin/backups');
}

export function createAdminSqliteBackup() {
  return requestJson<{ backup: SqliteBackupFileItem; backups: SqliteBackupFileItem[] }>(
    'POST',
    '/api/admin/backups/create'
  );
}

export async function downloadAdminSqliteBackup(filename: string): Promise<void> {
  const token = (await resolveBearerToken()) || '';
  const res = await fetch(`/api/admin/backups/${encodeURIComponent(filename)}/download`, {
    method: 'GET',
    credentials: 'same-origin',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as any)?.error || `Téléchargement de la sauvegarde échoué (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

// =============================================================================
// DIRECT EMPLOYER JOB POSTINGS (EMAIL/PASSWORD + GOOGLE ACCOUNTS)
// =============================================================================
export interface PublicVerifiedCompany {
  id: string;
  name: string;
  officialWebsite: string;
  domain: string;
  logoDomain: string;
}

export function fetchPublicVerifiedCompanies() {
  return requestJson<{ companies: PublicVerifiedCompany[] }>('GET', '/api/public/companies');
}

export function fetchServerEmployerJobs(limit = 100) {
  return requestJson<{ jobs: import('../types').CompanyJobDoc[] }>(
    'GET',
    `/api/employer/jobs?limit=${limit}`
  );
}

export function createServerEmployerJob(payload: {
  companyName: string;
  companyWebsite?: string;
  title: string;
  country?: string;
  city?: string;
  workMode?: import('../types').WorkMode;
  contractType?: import('../types').ContractType;
  experienceLevel?: string;
  degreeRequired?: string;
  salaryRange?: string;
  skills?: string[];
  languages?: string[];
  description: string;
  visaSponsorship?: string;
}) {
  return requestJson<{ job: import('../types').CompanyJobDoc }>(
    'POST',
    '/api/employer/jobs',
    payload
  );
}

export function closeServerEmployerJob(jobId: string) {
  return requestJson<{ ok: boolean; id: string }>(
    'POST',
    `/api/employer/jobs/${encodeURIComponent(jobId)}/close`,
    {}
  );
}

// =============================================================================
// BILLING & SUBSCRIPTIONS (STRIPE PRODUCTION + SERVER-SIDE ENTITLEMENTS)
// =============================================================================
export type BillingPlanId = 'free' | 'candidate_starter' | 'candidate_premium';

export interface PlanQuotaConfig {
  planId: BillingPlanId;
  monthlyManualApplications: number;
  monthlyAutoApplications: number;
  monthlyInterviewSimulations: number;
  monthlySearches: number;
  maxActiveCampaigns: number;
  maxTargetCompanies: number;
  monthlyCvGenerations: number;
  monthlyCoverLetters: number;
  monthlyAiActions: number;
  allowProCvTemplates: boolean;
  allowCvBoostAdvanced: boolean;
  allowCandiboostAdvanced: boolean;
  allowAutoApply: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface UserQuotaSnapshot {
  planId: BillingPlanId;
  monthlyManualLimit: number;
  monthlyAutoLimit: number;
  monthlyInterviewLimit: number;
  monthlySearchesLimit: number;
  maxActiveCampaigns: number;
  maxTargetCompanies: number;
  monthlyCvGenerationsLimit: number;
  monthlyCoverLettersLimit: number;
  monthlyAiActionsLimit: number;
  usedManualThisMonth: number;
  usedAutoThisMonth: number;
  usedTotalThisMonth: number;
  remainingManual: number | null;
  remainingAuto: number | null;
  usedInterviewsThisMonth: number;
  remainingInterviews: number | null;
  usedSearchesThisMonth: number;
  activeCampaignsCount: number;
  usedAiActionsThisMonth: number;
  usedCoverLettersThisMonth?: number;
  remainingCoverLetters?: number | null;
  usedCvGenerationsThisMonth?: number;
  remainingCvGenerations?: number | null;
  config: PlanQuotaConfig;
}

export interface BillingEntitlements {
  effectivePlanId: BillingPlanId;
  subscriptionStatus: 'free' | 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete';
  billingSource?: BillingSourceType;
  isComplimentary?: boolean;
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

export interface BillingPlanItem {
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

export interface BillingStatusResponse {
  stripeConfigured: boolean;
  plans: BillingPlanItem[];
  entitlements: BillingEntitlements;
  subscription: {
    uid: string;
    email: string;
    planId: BillingPlanId;
    status: 'free' | 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete' | 'suspended' | 'expired';
    billingSource?: BillingSourceType;
    stripeCustomerId: string;
    stripeSubscriptionId: string;
    startedAt?: string | null;
    expiresAt?: string | null;
    currentPeriodEnd: string | null;
    grantReason?: string;
    updatedAt: string;
  };
}

export function fetchBillingStatus() {
  return requestJson<BillingStatusResponse>('GET', '/api/billing/status');
}

export function redeemPromoCodeApi(code: string) {
  return requestJson<{
    ok: boolean;
    code: string;
    planId: 'candidate_starter' | 'candidate_premium';
    planName: string;
    billingSource: 'promotional';
    subscription: BillingStatusResponse['subscription'];
    entitlements: BillingEntitlements;
  }>('POST', '/api/billing/promo/redeem', { code });
}

export function createBillingCheckout(planId: 'candidate_starter' | 'candidate_premium') {
  return requestJson<{ url: string; sessionId: string }>('POST', '/api/billing/checkout', {
    planId,
  });
}

export function changeBillingPlan(planId: 'candidate_starter' | 'candidate_premium') {
  return requestJson<{
    changed: boolean;
    subscription: BillingStatusResponse['subscription'];
    entitlements: BillingEntitlements;
  }>('POST', '/api/billing/change-plan', { planId });
}

export function syncBillingStatus(sessionId?: string) {
  return requestJson<{
    synced: boolean;
    subscription: BillingStatusResponse['subscription'] | null;
    entitlements: BillingEntitlements;
  }>('POST', '/api/billing/sync', sessionId ? { sessionId } : {});
}

export function openBillingPortal() {
  return requestJson<{ url: string }>('POST', '/api/billing/portal', {});
}

export function fetchUserQuotas() {
  return requestJson<{
    effectivePlanId: BillingPlanId;
    isAdmin: boolean;
    quotas: UserQuotaSnapshot;
  }>('GET', '/api/billing/quotas');
}

export function fetchAdminQuotas() {
  return requestJson<{ plans: PlanQuotaConfig[] }>('GET', '/api/billing/admin/quotas');
}

export function updateAdminQuota(
  planId: BillingPlanId,
  patch: Partial<Omit<PlanQuotaConfig, 'planId' | 'updatedBy' | 'updatedAt'>>
) {
  return requestJson<{ plan: PlanQuotaConfig; plans: PlanQuotaConfig[] }>(
    'PUT',
    `/api/billing/admin/quotas/${encodeURIComponent(planId)}`,
    patch
  );
}

// =============================================================================
// INTERVIEW FINAL REPORT & PROGRESS HISTORY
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

export interface InterviewBehavioralPayload {
  consentBehavioral: boolean;
  consentIntegrity: boolean;
  cameraEnabled: boolean;
  durationSeconds: number;
  candidateWordCount: number;
  wordsPerMinute: number;
  hesitationCount: number;
  longPauseCount: number;
  avgPauseSeconds: number;
  vocalEnergyStability: 'stable' | 'variable' | 'insufficient_data';
  gazeOffCenterRatio: number | null;
  faceDetectedRatio?: number | null;
  lookAwayBurstCount?: number;
  postureStabilityNote: string | null;
  tabSwitchCount: number;
  windowBlurCount: number;
  pasteEventCount: number;
  copyEventCount?: number;
  windowResizeCount?: number;
  visionEngine?: 'face_detector' | 'local_cv_skin_box' | 'none';
}

export function fetchInterviewHistory() {
  return requestJson<{
    sessions: InterviewSessionRecord[];
    quotas?: UserQuotaSnapshot;
  }>('GET', '/api/interview/history');
}

export function deleteInterviewSession(sessionId: string) {
  return requestJson<{ deleted: boolean; id: string }>(
    'DELETE',
    `/api/interview/history/${encodeURIComponent(sessionId)}`
  );
}

export function speakInterviewText(payload: {
  text: string;
  voiceName?: 'Zephyr' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir';
}) {
  return requestJson<{
    audioBase64: string;
    mimeType: string;
    voiceName: string;
  }>('POST', '/api/interview/speak', payload);
}

export function generateInterviewFinalReport(payload: {
  role: string;
  company?: string;
  details?: string;
  profile?: Partial<CandidateProfile>;
  transcript: Array<{
    speaker: 'interviewer' | 'candidate';
    text: string;
    category?: string;
    feedback?: any;
  }>;
  behavioralMetrics?: InterviewBehavioralPayload | null;
  lang: Lang;
}) {
  return requestJson<{
    session: InterviewSessionRecord;
    quotas?: UserQuotaSnapshot;
    savedToHistory?: boolean;
  }>('POST', '/api/interview/report', payload);
}

// =============================================================================
// AUTOMATIC PROFILE ANALYSIS & AUTO-APPLY ENGINE
// =============================================================================
export interface AutoApplySettingsView {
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

export interface AutoApplyRunView {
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

export function analyzeCandidateProfileApi(payload: {
  profile: CandidateProfile;
  cv?: CvDocument | null;
  lang?: Lang;
  deepAi?: boolean;
}) {
  return requestJson<{
    analysis: import('../types').ProfileAnalysisSummary & {
      completeness: {
        completionPercent: number;
        mandatoryTotal: number;
        mandatoryFilled: number;
        optionalTotal: number;
        optionalFilled: number;
        isMandatoryComplete: boolean;
        completionMessageFr: string;
        completionMessageEn: string;
        missingMandatoryKeys: string[];
        missingOptionalKeys: string[];
      };
    };
    entitlements: BillingEntitlements;
  }>('POST', '/api/profile/analyze', payload);
}

export function fetchAutoApplyStatusApi() {
  return requestJson<{
    entitlements: BillingEntitlements;
    settings: AutoApplySettingsView;
    runs: AutoApplyRunView[];
    resendReady: boolean;
  }>('GET', '/api/auto-apply/status');
}

export function saveAutoApplySettingsApi(payload: {
  enabled?: boolean;
  consentGranted?: boolean;
  minMatchScore?: number;
  allowDirectPortal?: boolean;
  allowVerifiedEmail?: boolean;
  queueManualPortals?: boolean;
}) {
  return requestJson<{ settings: AutoApplySettingsView }>(
    'POST',
    '/api/auto-apply/settings',
    payload
  );
}

export function runAutoApplyNowApi(payload?: {
  profile?: CandidateProfile;
  cv?: CvDocument | null;
  includeLiveFeeds?: boolean;
}) {
  return requestJson<{
    run: AutoApplyRunView;
    settings: AutoApplySettingsView;
  }>('POST', '/api/auto-apply/run', payload ?? {});
}

export function subscribeNewsletter(
  email: string,
  lang: string,
  source = 'homepage',
  antiSpam?: { websiteHp?: string; elapsedMs?: number }
) {
  return requestJson<{
    subscribed: boolean;
    alreadySubscribed: boolean;
    email: string;
  }>('POST', '/api/newsletter/subscribe', { email, lang, source, ...(antiSpam || {}) });
}

export interface AdminNewsletterSubscriber {
  email: string;
  lang: string;
  source: string;
  country?: string;
  countryCode?: string;
  city?: string;
  deviceType?: string;
  deviceLabel?: string;
  osName?: string;
  browserName?: string;
  createdAt: string;
}

export function fetchAdminNewsletterSubscribers() {
  return requestJson<{
    total: number;
    subscribers: AdminNewsletterSubscriber[];
  }>('GET', '/api/admin/newsletter/subscribers');
}

export async function trackSiteVisit(payload: {
  visitorId: string;
  path: string;
  referrer?: string;
  lang?: string;
}): Promise<void> {
  try {
    const token = await resolveBearerToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    await fetch('/api/telemetry/visit', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify(payload),
      keepalive: true,
    });
  } catch {
    // Silent telemetry failure so visitor UX is never impacted
  }
}

// =============================================================================
// DUAL-ENGINE INTELLIGENT CAMPAIGNS & EXCLUDED COMPANIES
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
  pendingCount?: number;
  sentCount: number;
  openedCount?: number;
  confirmedCount?: number;
  repliesReceived: number;
  interviewsCount?: number;
  offersCount?: number;
  responseRate?: number;
  actionRequiredCount: number;
  failedCount: number;
  excludedFiltered: number;
}

export interface CampaignSearchProfileClient {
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
  currentSituation?: string;
  professions: string[];
  jobTitles: string[];
  sectors: string[];
  skills: string[];
  educationLevel?: string;
  certifications?: string[];
  countries: string[];
  cities: string[];
  mobility?: string;
  radiusKm: number;
  workModes: string[];
  contractTypes: string[];
  salaryMin: number;
  salaryMax: number;
  salaryCurrency?: string;
  experienceLevel: string;
  languages: string[];
  availability?: string;
  workAuthorization?: string;
  essentialCriteria?: string[];
  visaSponsorshipRequired?: boolean;
  cvVersionId?: string;
  cvVersionName?: string;
  conversationSummary?: string;
  searchProfile?: CampaignSearchProfileClient | null;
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
  matchTier?: CampaignMatchTier;
  matchReasons?: string[];
  verificationStatus: string;
  dedupHash: string;
  status: CampaignOpportunityStatus;
  submissionId: string;
  tailoredCvNote: string;
  coverLetterPreview: string;
  deliveryMethod: string;
  errorMessage: string;
  openedAt?: string | null;
  formAnswers?: Array<{
    questionId: string;
    label: string;
    answer: string;
    required?: boolean;
    source?: string;
  }>;
  scheduledSendAt?: string | null;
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

export interface CompanyEstimateResponse {
  verifiedCompanyCount: number;
  activeCareerJobsCount: number;
  sampleCompanies: Array<{
    id: string;
    name: string;
    sector: string;
    country: string;
    activeJobsCount: number;
  }>;
  totalDatabaseCompanies: number;
}

export interface CampaignPayloadInput {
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
  targetCompanies?: string[];
  excludedCompanies?: string[];
  emailSignature?: string;
  autoApplyEnabled?: boolean;
  consentGranted?: boolean;
  minMatchScore?: number;
}

export interface CampaignActivityLogEntry {
  id: string;
  userId: string;
  campaignId: string;
  campaignName: string;
  eventType:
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
  title: string;
  description: string;
  metadata: Record<string, any>;
  createdAt: string;
}

export interface JobBoostBadge {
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

export interface JobBoostDashboardResponse {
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
  badges: JobBoostBadge[];
  activityLog: CampaignActivityLogEntry[];
  campaigns: CampaignRecord[];
  exclusions: UserExcludedCompanyRecord[];
  entitlements: BillingEntitlements;
}

export interface CampaignAssistantQuestionClient {
  step: string;
  stepNumber: number;
  totalSteps: number;
  assistantMessage: string;
  helperText?: string;
  inputMode: 'single_choice' | 'multi_choice' | 'text_and_chips' | 'salary_range' | 'summary_ready';
  options: Array<{ value: string; label: string; recommended?: boolean }>;
  allowCustomText: boolean;
  allowSkip: boolean;
  placeholder?: string;
}

export interface CampaignSearchSheetClient {
  name: string;
  professions: string[];
  jobTitles: string[];
  sectors: string[];
  skills: string[];
  countries: string[];
  cities: string[];
  workModes: string[];
  contractTypes: string[];
  salaryMin: number;
  salaryMax: number;
  experienceLevel: string;
  languages: string[];
  essentialCriteria: string[];
  visaSponsorshipRequired: boolean;
  excludedCompanies: string[];
  minMatchScore: number;
  cvVersionId: string;
  cvVersionName: string;
  conversationSummary: string;
}

export interface AdminCampaignsOverviewResponse {
  summary: {
    totalCampaigns: number;
    activeCampaigns: number;
    automatedCampaigns: number;
    totalExclusions: number;
    totalOpportunities: number;
    apiDiscoveredOpportunities: number;
    hiddenDiscoveredOpportunities: number;
    employerDirectOpportunities: number;
    verifiedOpportunities: number;
    sentApplications: number;
    actionRequiredCount: number;
    failedCount: number;
  };
  campaigns: CampaignRecord[];
  recentRuns: CampaignRunRecord[];
}

export function postCampaignAssistantTurn(payload: {
  state?: Record<string, any> | null;
  answer?: {
    text?: string;
    selected?: string[];
    salaryMin?: number;
    salaryMax?: number;
    skipped?: boolean;
  } | null;
  lang: 'fr' | 'en';
}) {
  return requestJson<{
    state: Record<string, any>;
    question: CampaignAssistantQuestionClient;
    searchSheet: CampaignSearchSheetClient | null;
  }>('POST', '/api/campaigns/assistant/turn', payload);
}

export function postCampaignAssistantSynthesize(payload: {
  state: Record<string, any>;
  lang: 'fr' | 'en';
}) {
  return requestJson<{ searchSheet: CampaignSearchSheetClient }>(
    'POST',
    '/api/campaigns/assistant/synthesize',
    payload
  );
}

export function fetchJobBoostDashboard() {
  return requestJson<JobBoostDashboardResponse>('GET', '/api/campaigns/dashboard');
}

export function fetchCampaigns() {
  return requestJson<{
    campaigns: CampaignRecord[];
    exclusions: UserExcludedCompanyRecord[];
    entitlements: BillingEntitlements;
  }>('GET', '/api/campaigns');
}

export function markCampaignOpportunityOpenedApi(
  campaignId: string,
  opportunityId: string,
  note?: string
) {
  return requestJson<{
    opportunity: CampaignOpportunityRecord;
    campaign: CampaignRecord | null;
  }>(
    'POST',
    `/api/campaigns/${encodeURIComponent(campaignId)}/opportunities/${encodeURIComponent(opportunityId)}/open`,
    { note }
  );
}

export function estimateCampaignCompanies(payload: {
  sectors: string[];
  countries: string[];
  excludedCompanies: string[];
}) {
  return requestJson<CompanyEstimateResponse>('POST', '/api/campaigns/estimate-companies', payload);
}

export function createCampaignApi(payload: CampaignPayloadInput) {
  return requestJson<{
    campaign: CampaignRecord;
    exclusions: UserExcludedCompanyRecord[];
  }>('POST', '/api/campaigns', payload);
}

export function updateCampaignApi(campaignId: string, payload: Partial<CampaignPayloadInput>) {
  return requestJson<{
    campaign: CampaignRecord;
    exclusions: UserExcludedCompanyRecord[];
  }>('PUT', `/api/campaigns/${encodeURIComponent(campaignId)}`, payload);
}

export function deleteCampaignApi(campaignId: string) {
  return requestJson<{ deleted: boolean; id: string }>(
    'DELETE',
    `/api/campaigns/${encodeURIComponent(campaignId)}`
  );
}

export function runCampaignNowApi(campaignId: string, allowWebSearch = true) {
  return requestJson<{
    campaign: CampaignRecord;
    run: CampaignRunRecord;
    opportunities: CampaignOpportunityRecord[];
    totalFound?: number;
    matchedCount?: number;
    sentCount?: number;
    isPremium?: boolean;
    premiumRequired?: boolean;
  }>('POST', `/api/campaigns/${encodeURIComponent(campaignId)}/run`, { allowWebSearch });
}

export function fetchCampaignOpportunities(
  campaignId: string,
  filters?: { engineSource?: string; status?: string; limit?: number }
) {
  const qs = new URLSearchParams();
  if (filters?.engineSource && filters.engineSource !== 'all') {
    qs.set('engineSource', filters.engineSource);
  }
  if (filters?.status && filters.status !== 'all') {
    qs.set('status', filters.status);
  }
  if (filters?.limit && filters.limit > 0) {
    qs.set('limit', String(filters.limit));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson<{
    campaign: CampaignRecord;
    opportunities: CampaignOpportunityRecord[];
    runs: CampaignRunRecord[];
    totalFound?: number;
    isPremium?: boolean;
    premiumRequired?: boolean;
  }>('GET', `/api/campaigns/${encodeURIComponent(campaignId)}/opportunities${suffix}`);
}

export function updateCampaignOpportunityStatusApi(
  campaignId: string,
  oppId: string,
  payload: { status: CampaignOpportunityStatus; note?: string; submissionId?: string }
) {
  return requestJson<{
    opportunity: CampaignOpportunityRecord;
    campaign: CampaignRecord | null;
  }>(
    'PATCH',
    `/api/campaigns/${encodeURIComponent(campaignId)}/opportunities/${encodeURIComponent(oppId)}`,
    payload
  );
}

export function fetchExcludedCompanies() {
  return requestJson<{ exclusions: UserExcludedCompanyRecord[] }>('GET', '/api/exclusions');
}

export function addExcludedCompanyApi(companyName: string, reason = '') {
  return requestJson<{
    exclusion: UserExcludedCompanyRecord;
    exclusions: UserExcludedCompanyRecord[];
  }>('POST', '/api/exclusions', { companyName, reason });
}

export function removeExcludedCompanyApi(idOrName: string) {
  return requestJson<{
    removed: boolean;
    exclusions: UserExcludedCompanyRecord[];
  }>('DELETE', `/api/exclusions/${encodeURIComponent(idOrName)}`);
}

export function fetchAdminCampaignsOverview() {
  return requestJson<AdminCampaignsOverviewResponse>('GET', '/api/admin/campaigns-overview');
}

export async function downloadCampaignTailoredCvPdf(
  campaignId: string,
  oppId: string,
  fallbackFilename = 'CV-JOBFOUNDS.pdf'
): Promise<void> {
  const token = (await resolveBearerToken()) || '';
  const res = await fetch(
    `/api/campaigns/${encodeURIComponent(campaignId)}/opportunities/${encodeURIComponent(oppId)}/tailored-cv.pdf`,
    {
      method: 'GET',
      credentials: 'same-origin',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as any)?.error || `Téléchargement du CV PDF refusé (${res.status})`);
  }
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') || '';
  const match = cd.match(/filename="([^"]+)"/);
  const filename = match?.[1] || fallbackFilename;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export interface AdminDeployReadinessArtifact {
  path: string;
  exists: boolean;
  sizeBytes: number;
  updatedAt: string | null;
}

export interface AdminDeployReadinessResponse {
  readyToDeploy: boolean;
  artifacts: {
    frontendBuild: AdminDeployReadinessArtifact;
    serverBundle: AdminDeployReadinessArtifact;
    cronWorkerBundle: AdminDeployReadinessArtifact;
  };
  database: {
    verifiedCompaniesCount: number;
    activeCareerJobsCount: number;
  };
  cronCommand: string;
  domain: string;
  envChecks: Array<{
    key: string;
    label: string;
    required: boolean;
    configuredInRuntime: boolean;
    configuredInDeployVault: boolean;
  }>;
}

export function fetchAdminDeployReadiness() {
  return requestJson<AdminDeployReadinessResponse>('GET', '/api/admin/deploy/readiness');
}

export function adminSeedVerifiedAtsCatalog() {
  return requestJson<{
    totalCatalog: number;
    insertedCount: number;
    queuedScans: number;
  }>('POST', '/api/admin/companies/seed-verified-catalog', {});
}

// =============================================================================
// SUPER ADMINISTRATION API (/api/super-admin/*) & EXPLICIT GPS CONSENT
// =============================================================================

export type SuperAdminRoleType = 'SUPER_ADMIN' | 'ADMIN' | 'USER';

export interface SuperAdminMeResponse {
  uid: string;
  email: string;
  role: SuperAdminRoleType;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isPrimarySuperAdmin: boolean;
  permissions: string[];
  primarySuperAdminEmail: string;
  stepUp2fa?: {
    verified: boolean;
    expiresAt: string | null;
    requiredForSensitiveActions: boolean;
    emailDeliveryConfigured: boolean;
  };
}

export interface SuperAdminOverviewResponse {
  generatedAt: string;
  users: {
    total: number;
    new7d: number;
    new30d: number;
    active: number;
    suspended: number;
    candidates: number;
    recruiters: number;
    recruiterCompanies: number;
    indexedCompanies: number;
  };
  subscriptions: {
    free: number;
    professionalActive: number;
    premiumActive: number;
    paidActive: number;
    adminGrantedActive: number;
    promotionalActive: number;
    expired: number;
    suspended: number;
  };
  payments: {
    realGrossRevenueCents: number;
    realRefundedCents: number;
    realNetRevenueCents: number;
    succeededCount: number;
    failedCount: number;
    refundedCount: number;
    totalTransactionsCount: number;
    currency: string;
  };
  activity: {
    campaignsCreated: number;
    offersViewedOrDiscovered: number;
    applicationsTotal: number;
    applicationsSent: number;
    autoApplicationsSent: number;
    cvsCreated: number;
    aiUsageCount: number;
    interviewSessionsCount: number;
  };
}

export type BillingSourceType =
  | 'free'
  | 'paid_stripe'
  | 'admin_granted'
  | 'complimentary'
  | 'manual_override'
  | 'promotional';

export interface SuperAdminCustomQuotas {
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

export interface SuperAdminUserItem {
  uid: string;
  email: string;
  fullName: string;
  provider: 'password' | 'firebase';
  emailVerified: boolean;
  accountRole: 'candidate' | 'recruiter';
  platformAdminRole: SuperAdminRoleType;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  moderationStatus: 'approved' | 'pending' | 'rejected' | 'suspended';
  moderationNote: string;
  companyName: string;
  companyWebsite: string;
  lang: string;
  country: string;
  countryCode: string;
  city: string;
  region: string;
  timezone: string;
  signupIp?: string;
  lastLoginIp?: string;
  lastLoginAt: string;
  deviceType?: string;
  deviceLabel?: string;
  osName?: string;
  browserName?: string;
  signupDeviceType?: string;
  signupDeviceLabel?: string;
  gpsConsentGranted: boolean;
  planId: 'free' | 'candidate_starter' | 'candidate_premium';
  subscriptionStatus: string;
  billingSource: BillingSourceType;
  subscriptionStartedAt: string | null;
  subscriptionExpiresAt: string | null;
  subscriptionGrantedBy: string;
  subscriptionGrantReason: string;
  customQuotas: SuperAdminCustomQuotas;
  cvsCount: number;
  campaignsCount: number;
  submittedAppsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SuperAdminSubscriptionItem {
  uid: string;
  email: string;
  fullName: string;
  accountRole: string;
  planId: 'free' | 'candidate_starter' | 'candidate_premium';
  status: string;
  effectiveStatus: string;
  billingSource: BillingSourceType;
  isComplimentary: boolean;
  isActiveNow: boolean;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  startedAt: string | null;
  expiresAt: string | null;
  currentPeriodEnd: string | null;
  suspendedAt: string | null;
  grantedBy: string;
  grantReason: string;
  customQuotas: SuperAdminCustomQuotas;
  updatedAt: string;
}

export interface SuperAdminPaymentTransaction {
  id: string;
  uid: string;
  email: string;
  stripeEventId: string;
  stripeInvoiceId: string;
  stripePaymentIntentId: string;
  stripeChargeId: string;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  planId: string;
  eventType: string;
  status: 'succeeded' | 'failed' | 'refunded' | 'disputed';
  amountCents: number;
  refundedAmountCents: number;
  currency: string;
  description: string;
  createdAt: string;
}

export interface SuperAdminPlanQuotaConfig {
  planId: 'free' | 'candidate_starter' | 'candidate_premium';
  monthlySearches: number;
  monthlyManualApplications: number;
  monthlyAutoApplications: number;
  maxActiveCampaigns: number;
  maxTargetCompanies: number;
  monthlyCvGenerations: number;
  monthlyCoverLetters: number;
  monthlyAiActions: number;
  monthlyInterviewSimulations: number;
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

export interface SuperAdminGeoAnalyticsResponse {
  totalTrackedUsers: number;
  withIpGeoCount: number;
  withConsentedGpsCount: number;
  canViewIpAddresses: boolean;
  disclaimer: string;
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
  users: Array<{
    uid: string;
    email: string;
    fullName: string;
    accountRole: string;
    signupIp?: string;
    lastLoginIp?: string;
    signupCountry: string;
    signupCountryCode: string;
    signupRegion: string;
    signupCity: string;
    signupTimezone: string;
    signupGeoSource: 'ip_header' | 'ip_lookup' | 'none';
    signupAt: string;
    lastLoginAt: string;
    lastLoginCountry: string;
    lastLoginCity: string;
    gpsLat: number | null;
    gpsLng: number | null;
    gpsAccuracyM: number | null;
    gpsConsentGranted: boolean;
    gpsConsentAt: string | null;
  }>;
}

export interface SuperAdminRoleEntry {
  email: string;
  role: 'SUPER_ADMIN' | 'ADMIN';
  permissions: string[];
  source: 'bootstrap' | 'env' | 'database';
  grantedBy: string;
  note: string;
  createdAt: string;
  updatedAt?: string;
  removable: boolean;
  isPrimarySuperAdmin: boolean;
}

export interface SuperAdminPlatformSettings {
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

export interface SuperAdminAuditLogEntry {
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

export function fetchSuperAdminMe() {
  return requestJson<SuperAdminMeResponse>('GET', '/api/super-admin/me');
}

export function fetchSuperAdminOverview() {
  return requestJson<SuperAdminOverviewResponse>('GET', '/api/super-admin/overview');
}

export function fetchSuperAdminUsers(params?: {
  q?: string;
  email?: string;
  name?: string;
  country?: string;
  city?: string;
  accountRole?: string;
  moderationStatus?: string;
  planId?: string;
}) {
  const qs = new URLSearchParams();
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      if (v && v !== 'all') qs.set(k, v);
    });
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson<{ count: number; users: SuperAdminUserItem[] }>(
    'GET',
    `/api/super-admin/users${suffix}`
  );
}

export function fetchSuperAdminUserDossier(uid: string) {
  return requestJson<any>('GET', `/api/super-admin/users/${encodeURIComponent(uid)}`);
}

export function patchSuperAdminUser(
  uid: string,
  payload: {
    fullName?: string;
    accountRole?: 'candidate' | 'recruiter';
    companyName?: string;
    companyWebsite?: string;
    lang?: string;
    moderationStatus?: 'approved' | 'pending' | 'rejected' | 'suspended';
    moderationNote?: string;
  }
) {
  return requestJson<{ ok: boolean; dossier: any }>(
    'PATCH',
    `/api/super-admin/users/${encodeURIComponent(uid)}`,
    payload
  );
}

export function fetchSuperAdminSubscriptions(params?: {
  q?: string;
  planId?: string;
  status?: string;
  source?: string;
}) {
  const qs = new URLSearchParams();
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      if (v && v !== 'all') qs.set(k, v);
    });
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson<{ count: number; subscriptions: SuperAdminSubscriptionItem[] }>(
    'GET',
    `/api/super-admin/subscriptions${suffix}`
  );
}

export function superAdminGrantSubscription(payload: {
  uid?: string;
  email?: string;
  planId: 'free' | 'candidate_starter' | 'candidate_premium';
  billingSource: 'admin_granted' | 'complimentary' | 'manual_override' | 'promotional';
  startedAt?: string;
  expiresAt?: string;
  durationDays?: number;
  reason: string;
  customQuotas?: SuperAdminCustomQuotas;
}) {
  return requestJson<{ ok: boolean; subscription: SuperAdminSubscriptionItem }>(
    'POST',
    '/api/super-admin/subscriptions/grant',
    payload
  );
}

export function superAdminModifySubscription(
  uid: string,
  payload: {
    operation:
      | 'change_plan'
      | 'extend'
      | 'reduce'
      | 'suspend'
      | 'reactivate'
      | 'revoke'
      | 'update_quotas';
    planId?: 'free' | 'candidate_starter' | 'candidate_premium';
    billingSource?: BillingSourceType;
    deltaDays?: number;
    startedAt?: string;
    expiresAt?: string | null;
    customQuotas?: SuperAdminCustomQuotas;
    reason: string;
  }
) {
  return requestJson<{ ok: boolean; subscription: SuperAdminSubscriptionItem }>(
    'PATCH',
    `/api/super-admin/subscriptions/${encodeURIComponent(uid)}`,
    payload
  );
}

export function fetchSuperAdminPayments(params?: { status?: string; q?: string; limit?: number }) {
  const qs = new URLSearchParams();
  if (params?.status && params.status !== 'all') qs.set('status', params.status);
  if (params?.q) qs.set('q', params.q);
  if (params?.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson<{
    stats: SuperAdminOverviewResponse['payments'];
    transactions: SuperAdminPaymentTransaction[];
    note: string;
  }>('GET', `/api/super-admin/payments${suffix}`);
}

export function syncSuperAdminStripePayments(limit = 50) {
  return requestJson<{
    ok: boolean;
    configured: boolean;
    syncedCount: number;
    totalFetched: number;
    stats: SuperAdminOverviewResponse['payments'];
    transactions: SuperAdminPaymentTransaction[];
  }>('POST', '/api/super-admin/payments/sync-stripe', { limit });
}

export function fetchSuperAdminSecurityStatus() {
  return requestJson<{
    stepUpVerified: boolean;
    expiresAt: string | null;
    emailDeliveryConfigured: boolean;
    requireStepUpForSensitiveActions: boolean;
    adminEmail: string;
  }>('GET', '/api/super-admin/security/status');
}

export function sendSuperAdmin2faCode() {
  return requestJson<{
    ok: boolean;
    sent: boolean;
    expiresAt: string;
    maskedEmail: string;
  }>('POST', '/api/super-admin/security/send-code', {});
}

export function verifySuperAdmin2faCode(code: string) {
  return requestJson<{
    ok: boolean;
    stepUpVerified: boolean;
    expiresAt: string;
    stepUpToken: string;
  }>('POST', '/api/super-admin/security/verify-code', { code });
}

export function revokeSuperAdmin2faSession() {
  return requestJson<{ ok: boolean; stepUpVerified: boolean }>(
    'POST',
    '/api/super-admin/security/revoke',
    {}
  );
}

export function fetchSuperAdminQuotas() {
  return requestJson<{ plans: SuperAdminPlanQuotaConfig[] }>('GET', '/api/super-admin/quotas');
}

export function saveSuperAdminQuotaPlan(
  planId: 'free' | 'candidate_starter' | 'candidate_premium',
  payload: Partial<SuperAdminPlanQuotaConfig>
) {
  return requestJson<{ ok: boolean; plan: SuperAdminPlanQuotaConfig; plans: SuperAdminPlanQuotaConfig[] }>(
    'PUT',
    `/api/super-admin/quotas/${encodeURIComponent(planId)}`,
    payload
  );
}

export function fetchSuperAdminGeo(periodDays = 30) {
  return requestJson<SuperAdminGeoAnalyticsResponse>(
    'GET',
    `/api/super-admin/geo?periodDays=${periodDays}`
  );
}

export function fetchSuperAdminRoles() {
  return requestJson<{
    admins: SuperAdminRoleEntry[];
    availablePermissions: string[];
    primarySuperAdminEmail: string;
  }>('GET', '/api/super-admin/admins');
}

export function superAdminAddAdminRole(payload: {
  email: string;
  role: 'SUPER_ADMIN' | 'ADMIN';
  permissions: string[];
  note?: string;
}) {
  return requestJson<{ ok: boolean; admin: SuperAdminRoleEntry; admins: SuperAdminRoleEntry[] }>(
    'POST',
    '/api/super-admin/admins',
    payload
  );
}

export function superAdminUpdateAdminRole(
  email: string,
  payload: { role: 'SUPER_ADMIN' | 'ADMIN'; permissions: string[]; note?: string }
) {
  return requestJson<{ ok: boolean; admin: SuperAdminRoleEntry; admins: SuperAdminRoleEntry[] }>(
    'PATCH',
    `/api/super-admin/admins/${encodeURIComponent(email)}`,
    payload
  );
}

export function superAdminDeleteAdminRole(email: string) {
  return requestJson<{ ok: boolean; admins: SuperAdminRoleEntry[] }>(
    'DELETE',
    `/api/super-admin/admins/${encodeURIComponent(email)}`
  );
}

export function fetchSuperAdminSettings() {
  return requestJson<{ settings: SuperAdminPlatformSettings }>('GET', '/api/super-admin/settings');
}

export function saveSuperAdminSettings(payload: Partial<SuperAdminPlatformSettings>) {
  return requestJson<{ ok: boolean; settings: SuperAdminPlatformSettings }>(
    'PUT',
    '/api/super-admin/settings',
    payload
  );
}

export function fetchSuperAdminAuditLogs(params?: {
  action?: string;
  actorEmail?: string;
  targetType?: string;
  limit?: number;
}) {
  const qs = new URLSearchParams();
  if (params?.action) qs.set('action', params.action);
  if (params?.actorEmail) qs.set('actorEmail', params.actorEmail);
  if (params?.targetType && params.targetType !== 'all') qs.set('targetType', params.targetType);
  if (params?.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson<{ count: number; logs: SuperAdminAuditLogEntry[] }>(
    'GET',
    `/api/super-admin/audit-logs${suffix}`
  );
}

export function fetchSuperAdminCampaigns(limit = 100) {
  return requestJson<{
    count: number;
    campaigns: Array<{
      id: string;
      userId: string;
      userEmail: string;
      userName: string;
      name: string;
      status: string;
      autoApplyEnabled: boolean;
      lastRunAt: string | null;
      createdAt: string;
      updatedAt: string;
      stats: Record<string, any>;
    }>;
  }>('GET', `/api/super-admin/campaigns?limit=${limit}`);
}

export function fetchSuperAdminApplications(limit = 120) {
  return requestJson<{ count: number; applications: any[] }>(
    'GET',
    `/api/super-admin/applications?limit=${limit}`
  );
}

export function fetchUserGeoConsentApi() {
  return requestJson<{
    gpsConsentGranted: boolean;
    gpsConsentAt: string | null;
    gpsLat: number | null;
    gpsLng: number | null;
    gpsAccuracyM: number | null;
  }>('GET', '/api/auth/geo-consent');
}

export interface SiteVisitItem {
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

export interface SuperAdminVisitorsResponse {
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
  byCountry: Array<{
    country: string;
    countryCode: string;
    visits: number;
    uniqueVisitors: number;
  }>;
  recentVisits: SiteVisitItem[];
}

export function fetchSuperAdminVisitors(params?: {
  days?: number;
  country?: string;
  deviceType?: string;
  authFilter?: 'all' | 'anonymous' | 'authenticated';
  limit?: number;
}) {
  const qs = new URLSearchParams();
  if (params?.days) qs.set('days', String(params.days));
  if (params?.country) qs.set('country', params.country);
  if (params?.deviceType && params.deviceType !== 'all') qs.set('deviceType', params.deviceType);
  if (params?.authFilter && params.authFilter !== 'all') qs.set('authFilter', params.authFilter);
  if (params?.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson<SuperAdminVisitorsResponse>('GET', `/api/super-admin/visitors${suffix}`);
}

export function saveUserGeoConsentApi(payload: {
  consentGranted: boolean;
  lat?: number | null;
  lng?: number | null;
  accuracyM?: number | null;
}) {
  return requestJson<{
    ok: boolean;
    gpsConsentGranted: boolean;
    gpsConsentAt: string | null;
    gpsLat: number | null;
    gpsLng: number | null;
    gpsAccuracyM: number | null;
  }>('POST', '/api/auth/geo-consent', payload);
}

export interface SuperAdminPromoCodeItem {
  code: string;
  planId: 'candidate_starter' | 'candidate_premium';
  isActive: boolean;
  status: 'available' | 'used' | 'disabled';
  maxUses: number;
  usedCount: number;
  usedByUid: string;
  usedByEmail: string;
  usedByName: string;
  usedAt: string | null;
  durationDays: number | null;
  note: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SuperAdminPromoCodesResponse {
  count: number;
  summary: {
    total: number;
    available: number;
    used: number;
    disabled: number;
    proTotal: number;
    proAvailable: number;
    premTotal: number;
    premAvailable: number;
  };
  promoCodes: SuperAdminPromoCodeItem[];
}

export function fetchSuperAdminPromoCodes(params?: {
  status?: string;
  planId?: string;
  q?: string;
}) {
  const qs = new URLSearchParams();
  if (params?.status && params.status !== 'all') qs.set('status', params.status);
  if (params?.planId && params.planId !== 'all') qs.set('planId', params.planId);
  if (params?.q && params.q.trim()) qs.set('q', params.q.trim());
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson<SuperAdminPromoCodesResponse>(
    'GET',
    `/api/super-admin/promo-codes${suffix}`
  );
}

export function createSuperAdminPromoCode(payload: {
  planId: 'candidate_starter' | 'candidate_premium';
  code?: string;
  durationDays?: number | null;
  note?: string;
}) {
  return requestJson<{ ok: boolean; promoCode: SuperAdminPromoCodeItem }>(
    'POST',
    '/api/super-admin/promo-codes',
    payload
  );
}

export function toggleSuperAdminPromoCode(
  code: string,
  payload: { isActive: boolean; reason?: string }
) {
  return requestJson<{ ok: boolean; promoCode: SuperAdminPromoCodeItem }>(
    'PATCH',
    `/api/super-admin/promo-codes/${encodeURIComponent(code)}/toggle`,
    payload
  );
}

