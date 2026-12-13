import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Briefcase,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Crown,
  FileCheck2,
  FileText,
  Globe2,
  Info,
  Loader2,
  Lock,
  Mail,
  MessageSquareText,
  Paperclip,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Target,
  Trash2,
  TrendingUp,
  Trophy,
  Unlink,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ApplicationStage,
  ApplicationSubmissionRecord,
  CandidateProfile,
  CrmEmailSyncEvent,
  CvDocument,
  InterviewPrepReport,
  InterviewSimMessage,
  Lang,
  SalaryVisaReport,
  TrackedApplication,
} from '../types';
import { L, t } from '../i18n';
import {
  BillingEntitlements,
  InterviewBehavioralPayload,
  InterviewSessionRecord,
  confirmPortalApplicationSubmission,
  deleteInterviewSession,
  fetchApplicationSubmissions,
  fetchCrmEmailSyncHistory,
  fetchInterviewHistory,
  fetchSalaryVisaIntel,
  generateInterviewFinalReport,
  generateInterviewPrep,
  simulateInterviewTurn,
  syncGmailCrmReplies,
} from '../utils/api';
import {
  connectGmailReadonly,
  disconnectGmail,
  getConnectedGmailEmail,
  getGmailAccessToken,
} from '../firebase';
import { safeExternalUrl } from '../utils/safeUrl';
import { LiveVoiceCoach } from './LiveVoiceCoach';
import type { ApplicationModalTarget } from './ApplicationSubmissionModal';

interface SavedMobilityEntry {
  id: string;
  role: string;
  experienceLevel: string;
  destinationCountry: string;
  destinationCity: string;
  originCountry: string;
  createdAt: string;
  report: SalaryVisaReport;
}

const MOBILITY_HISTORY_STORAGE_KEY = 'jf_mobility_history_v1';

const POPULAR_DESTINATIONS: Array<{ country: string; city: string; labelFr: string; labelEn: string }> = [
  { country: 'Canada', city: 'Montréal', labelFr: 'Canada (Montréal)', labelEn: 'Canada (Montreal)' },
  { country: 'France', city: 'Paris', labelFr: 'France (Paris)', labelEn: 'France (Paris)' },
  { country: 'Suisse', city: 'Zurich', labelFr: 'Suisse (Zurich)', labelEn: 'Switzerland (Zurich)' },
  { country: 'États-Unis', city: 'New York', labelFr: 'États-Unis (New York)', labelEn: 'USA (New York)' },
  { country: 'Allemagne', city: 'Berlin', labelFr: 'Allemagne (Berlin)', labelEn: 'Germany (Berlin)' },
  { country: 'Royaume-Uni', city: 'Londres', labelFr: 'Royaume-Uni (Londres)', labelEn: 'UK (London)' },
  { country: 'Belgique', city: 'Bruxelles', labelFr: 'Belgique (Bruxelles)', labelEn: 'Belgium (Brussels)' },
  { country: 'Luxembourg', city: 'Luxembourg', labelFr: 'Luxembourg', labelEn: 'Luxembourg' },
];

function parseSalaryNumeric(raw: string): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[\u00a0'’]/g, '').trim();
  const matches = cleaned.match(/\d[\d\s.,]*\s*[kK]?/g);
  if (!matches || matches.length === 0) return 0;
  const values = matches
    .map((m) => {
      const hasK = /[kK]$/.test(m.trim());
      const digits = m.replace(/[kK\s]/g, '').replace(/,(?=\d{3}\b)/g, '').replace(/\.(?=\d{3}\b)/g, '');
      const num = parseFloat(digits.replace(',', '.'));
      if (!Number.isFinite(num)) return 0;
      return hasK && num < 2000 ? num * 1000 : num;
    })
    .filter((v) => v > 0);
  if (values.length === 0) return 0;
  if (values.length >= 2) {
    return Math.round((values[0] + values[1]) / 2);
  }
  return Math.round(values[0]);
}

interface CareerHubProps {
  lang: Lang;
  signedIn?: boolean;
  userUid?: string;
  googleSignedIn?: boolean;
  onRequireSignIn?: () => void;
  onConnectGoogle?: () => void;
  onNotificationsChanged?: () => void;
  profile: CandidateProfile;
  cvVersions?: CvDocument[];
  applications: TrackedApplication[];
  onSaveApplication: (app: TrackedApplication) => void;
  onDeleteApplication: (id: string) => void;
  onOpenApplyModal?: (target: ApplicationModalTarget) => void;
  openAddFormSignal: number;
  initialSubTab?: 'tracker' | 'interview' | 'mobility';
  subTabTrigger?: number;
  focusedModule?: 'interview' | 'tracker';
  entitlements?: BillingEntitlements | null;
  onUpgradePlan?: () => void;
  onOpenCvStudio?: () => void;
}

const CRM_STAGES: ApplicationStage[] = [
  'Opportunity Identified',
  'Compatibility Verified',
  'Application Prepared',
  'Awaiting Authorization',
  'Application Sent',
  'Receipt Confirmed',
  'Awaiting Response',
  'Message Received',
  'Interview Scheduled',
  'Rejected',
  'Completed',
];

function normalizeCrmStage(stage: ApplicationStage): ApplicationStage {
  switch (stage) {
    case 'To Prepare':
      return 'Application Prepared';
    case 'Applied':
    case 'Spontaneous Sent':
      return 'Application Sent';
    case 'Under Review':
      return 'Awaiting Response';
    case 'Interviewing':
      return 'Interview Scheduled';
    case 'Offer':
    case 'Offer Received':
      return 'Message Received';
    case 'Archived':
      return 'Completed';
    default:
      return stage;
  }
}

function daysBetween(isoDate?: string): number | null {
  if (!isoDate) return null;
  const parsed = Date.parse(isoDate);
  if (Number.isNaN(parsed)) return null;
  return Math.floor((Date.now() - parsed) / 86_400_000);
}

export function CareerHub({
  lang,
  signedIn = false,
  userUid,
  googleSignedIn = false,
  onRequireSignIn,
  onConnectGoogle,
  onNotificationsChanged,
  profile,
  cvVersions = [],
  applications,
  onSaveApplication,
  onDeleteApplication,
  onOpenApplyModal,
  initialSubTab = 'tracker',
  subTabTrigger = 0,
  focusedModule,
  entitlements,
  onUpgradePlan,
  onOpenCvStudio,
}: CareerHubProps) {
  const tr = t(lang);
  const canUseAdvancedTracking = entitlements ? entitlements.canUseAdvancedTracking : false;
  const interviewQuotas = entitlements?.quotas ?? null;
  const [subTab, setSubTab] = useState<'tracker' | 'interview' | 'mobility'>(
    focusedModule === 'interview' ? 'interview' : initialSubTab
  );
  const [copiedInboundAddr, setCopiedInboundAddr] = useState(false);
  const [inboundEmailEnabled, setInboundEmailEnabled] = useState(false);

  useEffect(() => {
    if (focusedModule === 'interview') {
      setSubTab('interview');
    } else if (subTabTrigger > 0) {
      setSubTab(initialSubTab);
    }
  }, [focusedModule, initialSubTab, subTabTrigger]);

  // Recruitment CRM state
  const [stageFilter, setStageFilter] = useState<'ALL' | ApplicationStage>('ALL');
  const [expandedAppId, setExpandedAppId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [newRole, setNewRole] = useState('');
  const [newCompany, setNewCompany] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newType, setNewType] = useState<'Confirmed Job' | 'Spontaneous'>('Confirmed Job');
  const [newContactName, setNewContactName] = useState('');
  const [newContactChannel, setNewContactChannel] = useState('');
  const [newCvId, setNewCvId] = useState(cvVersions[0]?.id || '');
  const [newFollowUp, setNewFollowUp] = useState('');
  const [newNextAction, setNewNextAction] = useState('');
  const [newNotes, setNewNotes] = useState('');

  // Real Authorized Gmail Read-Only Sync state (Module 7)
  const [gmailConnectedEmail, setGmailConnectedEmail] = useState<string | null>(
    () => getConnectedGmailEmail()
  );
  const [gmailConnecting, setGmailConnecting] = useState(false);
  const [gmailSyncing, setGmailSyncing] = useState(false);
  const [gmailError, setGmailError] = useState<string | null>(null);
  const [gmailSyncNotice, setGmailSyncNotice] = useState<string | null>(null);
  const [gmailEvents, setGmailEvents] = useState<CrmEmailSyncEvent[]>([]);
  const [showGmailHistory, setShowGmailHistory] = useState(false);

  // Persisted Server Application Receipts (Real Delivery Proofs & 2-Step Portal Confirmations)
  const [submissions, setSubmissions] = useState<ApplicationSubmissionRecord[]>([]);
  const [confirmingSubId, setConfirmingSubId] = useState<string | null>(null);
  const [showReceipts, setShowReceipts] = useState(false);

  useEffect(() => {
    fetchCrmEmailSyncHistory(30)
      .then((res) => {
        setGmailEvents(res.events || []);
        setInboundEmailEnabled(Boolean(res.inboundEmailEnabled));
      })
      .catch(() => {
        // user may not be signed in yet
      });
    if (signedIn) {
      fetchApplicationSubmissions(50)
        .then((res) => {
          const loaded = res.submissions || [];
          setSubmissions(loaded);
          // Sync server submissions (including auto-applied dossiers and employer replies) into CRM
          const stageMap: Record<string, ApplicationStage> = {
            received: 'Receipt Confirmed',
            under_review: 'Awaiting Response',
            interview_scheduled: 'Interview Scheduled',
            offer_received: 'Message Received',
            rejected: 'Rejected',
            message_received: 'Message Received',
          };
          for (const sub of loaded) {
            const matchApp = applications.find(
              (a) =>
                a.submissionId === sub.id ||
                (a.company.toLowerCase() === sub.companyName.toLowerCase() &&
                  a.role.toLowerCase() === sub.roleTitle.toLowerCase())
            );
            const targetStage: ApplicationStage =
              sub.employerReply && sub.employerRepliedAt
                ? stageMap[sub.employerStatus || ''] || 'Message Received'
                : sub.transmitted
                  ? sub.deliveryStatus === 'transmitted_jobfounds_portal'
                    ? 'Receipt Confirmed'
                    : 'Application Sent'
                  : 'Awaiting Authorization';
            const proofText = sub.transmitted
              ? `Reçu ${sub.id}${sub.providerMessageId ? ` · Preuve ${sub.providerMessageId}` : ''}`
              : 'Portail externe en attente de confirmation — aucun envoi fictif';

            if (!matchApp) {
              onSaveApplication({
                id: `app_sub_${sub.id}`,
                role: sub.roleTitle,
                company: sub.companyName,
                companyId: sub.companyId || undefined,
                location: 'International',
                type: sub.opportunityType === 'hidden_opportunity' ? 'Spontaneous' : 'Confirmed Job',
                stage: targetStage,
                dateAdded: sub.createdAt.slice(0, 10),
                sentDate: sub.transmitted ? sub.createdAt.slice(0, 10) : undefined,
                sourceUrl: sub.officialUrl || undefined,
                contactName: sub.recipientName || undefined,
                contactChannel: sub.recipientEmail || sub.channel,
                cvVersionName: sub.cvVersionName || undefined,
                approvalStatus: sub.transmitted ? 'approved_by_user' : 'pending_user_approval',
                submissionId: sub.id,
                deliveryStatus: sub.deliveryStatus,
                deliveryChannel: sub.channel,
                providerMessageId: sub.providerMessageId || undefined,
                proofSummary: proofText,
                responseReceived: Boolean(sub.employerReply),
                responseSummary: sub.employerReply || undefined,
                responseSource: sub.employerReply ? 'in_app_message' : 'none',
                notes: sub.subject || '',
              });
            } else if (
              (sub.employerReply &&
                (matchApp.responseSummary !== sub.employerReply || matchApp.stage !== targetStage)) ||
              !matchApp.submissionId ||
              !matchApp.proofSummary
            ) {
              onSaveApplication({
                ...matchApp,
                submissionId: sub.id,
                deliveryStatus: sub.deliveryStatus,
                deliveryChannel: sub.channel,
                providerMessageId: sub.providerMessageId || matchApp.providerMessageId,
                proofSummary: proofText,
                stage: sub.employerReply ? targetStage : matchApp.stage,
                responseReceived: Boolean(sub.employerReply) || matchApp.responseReceived,
                responseSummary: sub.employerReply || matchApp.responseSummary,
                responseSource: sub.employerReply ? 'in_app_message' : matchApp.responseSource,
              });
            }
          }
        })
        .catch(() => {
          // ignore if unauthenticated
        });
    }
  }, [signedIn, applications.length]);

  // Interview Tab Mode: Hub-first ("Mes entretiens") -> Practice (Live Voice, Text Simulator, Prep Brief)
  const [interviewView, setInterviewView] = useState<'hub' | 'practice'>('hub');
  const [selectedInterviewCvId, setSelectedInterviewCvId] = useState<string>(
    () => cvVersions.find((c) => c.fullName || c.headline || c.skills?.length)?.id ?? ''
  );
  const [cvPickerOpen, setCvPickerOpen] = useState(false);
  const [interviewMode, setInterviewMode] = useState<'voice' | 'simulator' | 'brief'>('voice');
  const [intRole, setIntRole] = useState(profile.currentTitle || applications[0]?.role || '');
  const [intCompany, setIntCompany] = useState('');
  const [intDetails, setIntDetails] = useState('');
  const [intLoading, setIntLoading] = useState(false);
  const [finalSessionReport, setFinalSessionReport] = useState<InterviewSessionRecord | null>(null);
  const [reportGenerating, setReportGenerating] = useState(false);
  const [interviewHistory, setInterviewHistory] = useState<InterviewSessionRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const selectedInterviewCv = useMemo(
    () => cvVersions.find((c) => c.id === selectedInterviewCvId) ?? null,
    [cvVersions, selectedInterviewCvId]
  );

  const effectiveInterviewDetails = useMemo(() => {
    const parts: string[] = [];
    if (intDetails.trim()) parts.push(intDetails.trim());
    if (selectedInterviewCv) {
      const cvBits = [
        selectedInterviewCv.headline ? `CV Headline: ${selectedInterviewCv.headline}` : '',
        selectedInterviewCv.summary ? `CV Summary: ${selectedInterviewCv.summary}` : '',
        selectedInterviewCv.skills?.length
          ? `CV Skills: ${selectedInterviewCv.skills.slice(0, 14).join(', ')}`
          : '',
      ].filter(Boolean);
      if (cvBits.length > 0) parts.push(cvBits.join(' | '));
    }
    return parts.join('\n');
  }, [intDetails, selectedInterviewCv]);

  const interviewStats = useMemo(() => {
    const total = interviewHistory.length;
    if (total === 0) {
      return { total: 0, avgScore: null as number | null, bestScore: null as number | null };
    }
    const scores = interviewHistory.map((s) => Number(s.overallScore || 0));
    const sum = scores.reduce((a, b) => a + b, 0);
    return {
      total,
      avgScore: Math.round(sum / total),
      bestScore: Math.max(...scores),
    };
  }, [interviewHistory]);

  useEffect(() => {
    if (!cvPickerOpen) return;
    const close = () => setCvPickerOpen(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [cvPickerOpen]);

  useEffect(() => {
    if (subTab === 'interview' && signedIn) {
      setHistoryLoading(true);
      fetchInterviewHistory()
        .then((res) => {
          setInterviewHistory(res.sessions || []);
        })
        .catch(() => {
          // ignore if unavailable
        })
        .finally(() => setHistoryLoading(false));
    }
  }, [subTab, signedIn]);
  const [intError, setIntError] = useState<string | null>(null);
  const [intReport, setIntReport] = useState<InterviewPrepReport | null>(null);

  // Interactive Simulator state
  const [simMessages, setSimMessages] = useState<InterviewSimMessage[]>([]);
  const [simInput, setSimInput] = useState('');
  const [simComplete, setSimComplete] = useState(false);
  const [simSummary, setSimSummary] = useState('');

  // Salary & Visa Intelligence state
  const [mobRole, setMobRole] = useState(profile.currentTitle);
  const [mobExp, setMobExp] = useState(
    profile.yearsExperience > 0 ? `${profile.yearsExperience} ans` : ''
  );
  const [mobCountry, setMobCountry] = useState(profile.preferredCountries[0] ?? '');
  const [mobCity, setMobCity] = useState('');
  const [mobOrigin, setMobOrigin] = useState(profile.originCountry);
  const [mobLoading, setMobLoading] = useState(false);
  const [mobError, setMobError] = useState<string | null>(null);
  const [mobNeedsUpgrade, setMobNeedsUpgrade] = useState(false);
  const [mobCopied, setMobCopied] = useState(false);
  const [mobReport, setMobReport] = useState<SalaryVisaReport | null>(null);
  const [mobHistory, setMobHistory] = useState<SavedMobilityEntry[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem(MOBILITY_HISTORY_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
    } catch {
      return [];
    }
  });

  const visibleApps = applications.filter(
    (app) => stageFilter === 'ALL' || normalizeCrmStage(app.stage) === stageFilter
  );

  const pendingApprovals = applications.filter(
    (app) =>
      normalizeCrmStage(app.stage) === 'Awaiting Authorization' ||
      app.approvalStatus === 'pending_user_approval'
  );

  const pipelineChartData = useMemo(
    () =>
      CRM_STAGES.map((stage) => ({
        stage: tr.stageLabels[stage],
        count: applications.filter((a) => normalizeCrmStage(a.stage) === stage).length,
      })),
    [applications, tr.stageLabels]
  );

  const salaryChartData = useMemo(() => {
    if (!mobReport) return [];
    const items = [
      { band: 'P25', amount: parseSalaryNumeric(mobReport.salaryBands.p25), raw: mobReport.salaryBands.p25, color: '#A9D8F5' },
      { band: L(lang, 'Médiane', 'Median'), amount: parseSalaryNumeric(mobReport.salaryBands.median), raw: mobReport.salaryBands.median, color: '#287BC7' },
      { band: 'P75', amount: parseSalaryNumeric(mobReport.salaryBands.p75), raw: mobReport.salaryBands.p75, color: '#102B52' },
      { band: 'Lead / Exec', amount: parseSalaryNumeric(mobReport.salaryBands.executive), raw: mobReport.salaryBands.executive, color: '#06132F' },
    ];
    return items.some((i) => i.amount > 0) ? items : [];
  }, [mobReport, lang]);

  const handleAddApplication = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRole.trim() || !newCompany.trim()) return;
    const chosenCv = cvVersions.find((c) => c.id === newCvId);
    const isSpontaneous = newType === 'Spontaneous';
    const item: TrackedApplication = {
      id: `app_${Date.now()}`,
      role: newRole.trim(),
      company: newCompany.trim(),
      location: newLocation.trim() || 'International',
      type: newType,
      stage: isSpontaneous ? 'Awaiting Authorization' : 'Application Prepared',
      dateAdded: new Date().toISOString().slice(0, 10),
      followUpDate: newFollowUp,
      contactName: newContactName.trim(),
      contactChannel: newContactChannel.trim(),
      cvVersionId: chosenCv?.id || '',
      cvVersionName: chosenCv?.versionName || '',
      approvalStatus: isSpontaneous ? 'pending_user_approval' : 'not_required',
      responseReceived: false,
      responseSource: 'none',
      followUpCount: 0,
      nextAction: newNextAction.trim(),
      notes: newNotes.trim(),
    };
    onSaveApplication(item);
    setNewRole('');
    setNewCompany('');
    setNewLocation('');
    setNewContactName('');
    setNewContactChannel('');
    setNewFollowUp('');
    setNewNextAction('');
    setNewNotes('');
    setShowAdd(false);
  };

  const handleConfirmExternalPortalReceipt = async (sub: ApplicationSubmissionRecord) => {
    setConfirmingSubId(sub.id);
    try {
      const res = await confirmPortalApplicationSubmission(sub.id);
      setSubmissions((prev) => prev.map((s) => (s.id === sub.id ? res.submission : s)));
      const matchingApp = applications.find(
        (a) =>
          a.submissionId === sub.id ||
          (a.company.toLowerCase() === sub.companyName.toLowerCase() &&
            a.role.toLowerCase() === sub.roleTitle.toLowerCase())
      );
      if (matchingApp) {
        const today = new Date().toISOString().slice(0, 10);
        onSaveApplication({
          ...matchingApp,
          submissionId: sub.id,
          deliveryStatus: 'portal_confirmed_by_user',
          deliveryChannel: 'official_portal',
          approvalStatus: 'approved_by_user',
          stage: 'Application Sent',
          sentDate: matchingApp.sentDate || today,
        });
      }
    } catch {
      // handled silently
    } finally {
      setConfirmingSubId(null);
    }
  };

  const handleOpenRealSubmitFromCrm = (app: TrackedApplication) => {
    if (onOpenApplyModal) {
      onOpenApplyModal({
        companyId: app.companyId,
        companyName: app.company,
        roleTitle: app.role,
        location: app.location || 'International',
        opportunityType: app.type === 'Spontaneous' ? 'hidden_opportunity' : 'published_job',
        classification: app.type === 'Spontaneous' ? 'probable_hiring_signal' : 'confirmed_job',
        officialUrl: app.sourceUrl,
        recommendedContactName: app.contactName,
        recommendedContactRole: app.contactRole,
        recommendedContactEmail:
          app.contactChannel && app.contactChannel.includes('@') ? app.contactChannel : '',
        signalReason: app.type === 'Spontaneous' ? app.notes : undefined,
      });
      return;
    }
    // HONESTY RULE: Never mark an application as 'Application Sent' without real transmission proof.
    setGmailError(
      lang === 'fr'
        ? 'Utilisez la fenêtre d’envoi officiel pour transmettre réellement cette candidature avant de la marquer comme envoyée.'
        : 'Use the official submission modal to genuinely transmit this application before marking it sent.'
    );
  };

  const handleLogFollowUp = (app: TrackedApplication) => {
    const today = new Date().toISOString().slice(0, 10);
    const nextFollowUp = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    onSaveApplication({
      ...app,
      followUpCount: (app.followUpCount || 0) + 1,
      lastFollowUpAt: today,
      followUpDate: nextFollowUp,
    });
  };

  const handleConnectGmail = async () => {
    setGmailConnecting(true);
    setGmailError(null);
    setGmailSyncNotice(null);
    try {
      const { email } = await connectGmailReadonly();
      setGmailConnectedEmail(email || 'Gmail');
      setGmailSyncNotice(
        lang === 'fr'
          ? `Gmail connecté en lecture seule (${email || 'compte Google'}). Cliquez sur « Synchroniser les réponses » pour analyser les réponses réelles des recruteurs.`
          : `Gmail connected in read-only mode (${email || 'Google account'}). Click "Sync Recruiter Replies" to scan real inbox replies.`
      );
    } catch (err) {
      setGmailError(
        err instanceof Error
          ? err.message
          : lang === 'fr'
          ? 'Connexion Gmail annulée ou refusée.'
          : 'Gmail connection cancelled or denied.'
      );
    } finally {
      setGmailConnecting(false);
    }
  };

  const handleDisconnectGmail = () => {
    disconnectGmail();
    setGmailConnectedEmail(null);
    setGmailSyncNotice(null);
    setGmailError(null);
  };

  const handleSyncGmailReplies = async () => {
    if (!canUseAdvancedTracking) {
      setGmailError(
        lang === 'fr'
          ? 'La synchronisation automatique des réponses recruteurs via Gmail est réservée au Plan Premium (29,99 $/mois).'
          : 'Automatic Gmail recruiter reply sync requires the Premium Plan ($29.99/month).'
      );
      return;
    }
    const token = getGmailAccessToken();
    if (!token) {
      setGmailConnectedEmail(null);
      setGmailError(
        lang === 'fr'
          ? 'Session Gmail expirée. Reconnectez Gmail en lecture seule.'
          : 'Gmail session expired. Please reconnect Gmail read-only.'
      );
      return;
    }
    if (applications.length === 0) {
      setGmailSyncNotice(
        lang === 'fr'
          ? 'Ajoutez au moins une candidature dans votre CRM pour rechercher les réponses correspondantes.'
          : 'Add at least one tracked application in your CRM before syncing replies.'
      );
      return;
    }

    setGmailSyncing(true);
    setGmailError(null);
    setGmailSyncNotice(null);
    try {
      const res = await syncGmailCrmReplies(
        token,
        applications.map((a) => ({
          id: a.id,
          company: a.company,
          role: a.role,
          stage: a.stage,
          contactName: a.contactName,
          contactChannel: a.contactChannel,
        }))
      );

      let updatedCount = 0;
      for (const reply of res.matchedReplies) {
        const target = applications.find((a) => a.id === reply.applicationId);
        if (!target) continue;
        const summaryLine = `[Gmail · ${reply.receivedAt.slice(0, 10)}] ${reply.subject || reply.sender}: ${reply.snippet}`.slice(0, 950);
        onSaveApplication({
          ...target,
          stage: reply.detectedStage,
          responseReceived: true,
          responseSource: 'gmail_sync',
          responseSummary: summaryLine,
          nextAction:
            reply.detectedStage === 'Interview Scheduled'
              ? lang === 'fr'
                ? 'Préparer l’entretien dans le simulateur JOBFOUNDS'
                : 'Prepare for interview in JOBFOUNDS Simulator'
              : reply.detectedStage === 'Offer Received'
              ? lang === 'fr'
                ? 'Comparer l’offre dans Salaires & Visas avant acceptation'
                : 'Benchmark offer in Salaries & Visas before accepting'
              : target.nextAction,
        });
        updatedCount++;
      }

      const history = await fetchCrmEmailSyncHistory(30);
      setGmailEvents(history.events || []);
      onNotificationsChanged?.();

      setGmailSyncNotice(
        lang === 'fr'
          ? `Synchronisation Gmail terminée : ${res.scannedMessages} e-mail(s) récents analysé(s), ${res.matchedReplies.length} réponse(s) recruteur détectée(s), ${updatedCount} candidature(s) mise(s) à jour.`
          : `Gmail sync complete: ${res.scannedMessages} recent email(s) scanned, ${res.matchedReplies.length} recruiter repl(ies) matched, ${updatedCount} application(s) updated.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gmail sync failed.';
      if (msg.toLowerCase().includes('expired')) {
        disconnectGmail();
        setGmailConnectedEmail(null);
      }
      setGmailError(msg);
    } finally {
      setGmailSyncing(false);
    }
  };

  const handleRunInterviewPrep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!intRole.trim()) {
      setIntError(
        lang === 'fr'
          ? 'Veuillez indiquer le poste visé avant de générer votre dossier de préparation.'
          : 'Please enter a target role before generating your prep brief.'
      );
      return;
    }
    setIntLoading(true);
    setIntError(null);
    try {
      const res = await generateInterviewPrep({
        role: intRole.trim(),
        company: intCompany.trim(),
        details: effectiveInterviewDetails,
        profile,
        lang,
      });
      setIntReport(res);
    } catch (err) {
      setIntError(err instanceof Error ? err.message : 'Interview preparation failed.');
    } finally {
      setIntLoading(false);
    }
  };

  const handleStartSimulation = async () => {
    if (!intRole.trim()) {
      setIntError(
        lang === 'fr'
          ? 'Veuillez indiquer le poste visé avant de démarrer la simulation.'
          : 'Please enter a target role before starting the simulation.'
      );
      return;
    }
    setIntLoading(true);
    setIntError(null);
    setSimMessages([]);
    setSimComplete(false);
    setSimSummary('');
    setFinalSessionReport(null);
    try {
      const res = await simulateInterviewTurn({
        role: intRole.trim(),
        company: intCompany.trim(),
        details: effectiveInterviewDetails,
        profile,
        history: [],
        userAnswer: '',
        lang,
      });
      setSimMessages([
        {
          speaker: 'interviewer',
          text: res.nextQuestion,
          category: res.questionCategory,
        },
      ]);
    } catch (err) {
      setIntError(err instanceof Error ? err.message : 'Unable to start interview simulation.');
    } finally {
      setIntLoading(false);
    }
  };

  const handleGenerateFinalReport = async (
    customTranscript?: InterviewSimMessage[],
    behavioralMetrics?: InterviewBehavioralPayload | null
  ) => {
    const sourceTranscript = customTranscript ?? simMessages;
    const answeredCount = sourceTranscript.filter((m) => m.speaker === 'candidate').length;
    if (answeredCount === 0) {
      setIntError(
        lang === 'fr'
          ? 'Répondez à au moins une question avant de générer votre bilan complet.'
          : 'Answer at least one question before generating your final evaluation report.'
      );
      return;
    }
    setReportGenerating(true);
    setIntError(null);
    try {
      const res = await generateInterviewFinalReport({
        role: intRole.trim() || profile.currentTitle || 'Poste visé',
        company: intCompany.trim(),
        details: effectiveInterviewDetails,
        profile,
        transcript: sourceTranscript,
        behavioralMetrics: behavioralMetrics ?? null,
        lang,
      });
      setFinalSessionReport(res.session);
      if (!customTranscript) {
        setSimComplete(true);
      }
      if (signedIn && res.savedToHistory !== false) {
        setInterviewHistory((prev) => [
          res.session,
          ...prev.filter((item) => item.id !== res.session.id),
        ]);
      }
    } catch (err) {
      setIntError(
        err instanceof Error
          ? err.message
          : lang === 'fr'
            ? 'Impossible de générer le bilan d’entretien.'
            : 'Unable to generate the interview evaluation report.'
      );
    } finally {
      setReportGenerating(false);
    }
  };

  const handleDeleteInterviewSession = async (sessionId: string) => {
    try {
      await deleteInterviewSession(sessionId);
      setInterviewHistory((prev) => prev.filter((item) => item.id !== sessionId));
      if (finalSessionReport?.id === sessionId) {
        setFinalSessionReport(null);
      }
    } catch (err) {
      setIntError(
        err instanceof Error
          ? err.message
          : lang === 'fr'
            ? 'Impossible de supprimer cette session d’entretien.'
            : 'Unable to delete this interview session.'
      );
    }
  };

  const handleSubmitSimAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simInput.trim() || intLoading) return;
    const answerText = simInput.trim();
    const updatedHistory: InterviewSimMessage[] = [
      ...simMessages,
      { speaker: 'candidate', text: answerText },
    ];
    setSimMessages(updatedHistory);
    setSimInput('');
    setIntLoading(true);
    setIntError(null);
    try {
      const res = await simulateInterviewTurn({
        role: intRole,
        company: intCompany,
        details: effectiveInterviewDetails,
        profile,
        history: updatedHistory,
        userAnswer: answerText,
        lang,
      });

      const withFeedback: InterviewSimMessage[] = updatedHistory.map((m, idx) =>
        idx === updatedHistory.length - 1 ? { ...m, feedback: res.feedback } : m
      );

      if (res.isComplete) {
        setSimMessages(withFeedback);
        setSimComplete(true);
        setSimSummary(res.finalSummary || '');
      } else {
        setSimMessages([
          ...withFeedback,
          {
            speaker: 'interviewer',
            text: res.nextQuestion,
            category: res.questionCategory,
          },
        ]);
      }
    } catch (err) {
      setIntError(err instanceof Error ? err.message : 'Simulation turn failed.');
    } finally {
      setIntLoading(false);
    }
  };

  const runMobilityLookup = async (override?: {
    role?: string;
    exp?: string;
    country?: string;
    city?: string;
    origin?: string;
  }) => {
    const targetRole = (override?.role ?? mobRole).trim();
    const targetExp = (override?.exp ?? mobExp).trim();
    const targetCountry = (override?.country ?? mobCountry).trim();
    const targetCity = (override?.city ?? mobCity).trim();
    const targetOrigin = (override?.origin ?? mobOrigin).trim();

    if (!signedIn) {
      onRequireSignIn?.();
      setMobError(
        L(
          lang,
          'Connectez-vous pour lancer une analyse salaires & visas de travail.',
          'Sign in to run a salary and work permit analysis.'
        )
      );
      return;
    }

    if (!targetRole || !targetCountry) {
      setMobError(
        L(
          lang,
          'Veuillez indiquer au minimum le métier / poste et le pays de destination.',
          'Please enter at least the target role and destination country.'
        )
      );
      return;
    }

    if (override) {
      if (override.role !== undefined) setMobRole(override.role);
      if (override.exp !== undefined) setMobExp(override.exp);
      if (override.country !== undefined) setMobCountry(override.country);
      if (override.city !== undefined) setMobCity(override.city);
      if (override.origin !== undefined) setMobOrigin(override.origin);
    }

    setMobLoading(true);
    setMobError(null);
    setMobNeedsUpgrade(false);
    try {
      const res = await fetchSalaryVisaIntel({
        role: targetRole,
        experienceLevel: targetExp,
        destinationCountry: targetCountry,
        destinationCity: targetCity,
        originCountry: targetOrigin,
        lang,
      });
      setMobReport(res);
      const entry: SavedMobilityEntry = {
        id: `mob_${Date.now()}`,
        role: targetRole,
        experienceLevel: targetExp,
        destinationCountry: targetCountry,
        destinationCity: targetCity,
        originCountry: targetOrigin,
        createdAt: new Date().toISOString(),
        report: res,
      };
      setMobHistory((prev) => {
        const deduped = prev.filter(
          (item) =>
            !(
              item.role.toLowerCase() === targetRole.toLowerCase() &&
              item.destinationCountry.toLowerCase() === targetCountry.toLowerCase() &&
              item.destinationCity.toLowerCase() === targetCity.toLowerCase()
            )
        );
        const next = [entry, ...deduped].slice(0, 8);
        try {
          localStorage.setItem(MOBILITY_HISTORY_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
        return next;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Salary & visa lookup failed.';
      setMobError(msg);
      if (/forfait|plan|activées|premium|professional|upgrade/i.test(msg)) {
        setMobNeedsUpgrade(true);
      }
    } finally {
      setMobLoading(false);
    }
  };

  const handleRunMobilityIntel = async (e: React.FormEvent) => {
    e.preventDefault();
    await runMobilityLookup();
  };

  const handleCopyMobilityReport = async () => {
    if (!mobReport) return;
    const lines = [
      `JOBFOUNDS — ${L(lang, 'Repères salaires & visas', 'Salary & Visa Report')}`,
      `${mobRole} · ${[mobCity, mobCountry].filter(Boolean).join(', ')} (${mobReport.currency})`,
      `P25: ${mobReport.salaryBands.p25} | ${L(lang, 'Médiane', 'Median')}: ${mobReport.salaryBands.median} | P75: ${mobReport.salaryBands.p75} | Lead/Exec: ${mobReport.salaryBands.executive}`,
      mobReport.estimatedNetMonthly ? `${L(lang, 'Net mensuel estimé', 'Estimated monthly net')}: ${mobReport.estimatedNetMonthly}` : '',
      mobReport.costOfLivingMonthly ? `${L(lang, 'Coût de la vie estimé', 'Estimated monthly cost of living')}: ${mobReport.costOfLivingMonthly}` : '',
      '',
      mobReport.marketContext,
      '',
      ...(mobReport.visaPathways || []).map(
        (v) => `- ${v.name} (${v.typicalTimeline}): ${v.eligibility}`
      ),
    ].filter((line) => line !== '');
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setMobCopied(true);
      setTimeout(() => setMobCopied(false), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-6">
      {/* Focused Module Header (hidden on Interview tab which has its own dedicated Entraînement header) */}
      {subTab !== 'interview' && (
      <section className="bg-white border border-jf-border rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-display text-2xl font-semibold text-jf-navy">
              {focusedModule === 'interview'
                ? L(lang, 'Entretien — Simulateur & Coaching', 'Interview Coach & Simulator')
                : focusedModule === 'tracker'
                  ? subTab === 'mobility'
                    ? L(lang, 'Repères salaires & mobilité internationale', 'Salary & Work Visa Benchmarks')
                    : L(lang, 'Mes candidatures & suivi recruteurs', 'My Applications & Recruiter Tracking')
                  : L(
                      lang,
                      'Suivi des candidatures & préparation d’entretien',
                      'Application Tracker & Interview Simulator'
                    )}
            </h1>
            <p className="text-sm text-slate-600">
              {focusedModule === 'interview'
                ? L(
                    lang,
                    'Entraînez-vous en conditions réelles (écrit ou vocal), obtenez votre rapport d’évaluation complet et suivez vos progrès.',
                    'Practice realistic role interviews (text or voice), generate your full evaluation scorecard, and track your progress.'
                  )
                : focusedModule === 'tracker'
                  ? subTab === 'mobility'
                    ? L(
                        lang,
                        'Comparez les fourchettes de salaires bruts et nets, le coût de la vie et les permis de travail par pays de destination.',
                        'Compare gross and net salary ranges, cost of living, and work permit pathways by destination country.'
                      )
                    : L(
                        lang,
                        'Suivez chaque candidature envoyée, vos preuves d’envoi vérifiées et les réponses réelles des recruteurs.',
                        'Track every submitted application, verified delivery receipt, and real recruiter reply in one timeline.'
                      )
                  : subTab === 'mobility'
                    ? L(
                        lang,
                        'Comparez les fourchettes de salaires bruts et nets, le coût de la vie et les permis de travail par pays de destination.',
                        'Compare gross and net salary ranges, cost of living, and work permit pathways by destination country.'
                      )
                    : L(
                        lang,
                        'Planifiez vos relances et entraînez-vous en conditions réelles.',
                        'Manage follow-ups and practice realistic interviews.'
                      )}
            </p>
          </div>

          {focusedModule === 'interview' ? (
            interviewQuotas && (
              <div className="flex items-center gap-3 px-3.5 py-2 rounded-lg bg-jf-ice border border-jf-border text-xs self-start lg:self-center">
                <span className="text-slate-600">
                  {L(lang, 'Simulations ce mois :', 'Monthly simulations:')}
                </span>
                <span className="font-mono font-semibold text-jf-navy tabular-nums">
                  {interviewQuotas.monthlyInterviewLimit < 0
                    ? L(lang, 'Illimité', 'Unlimited')
                    : `${interviewQuotas.usedInterviewsThisMonth} / ${interviewQuotas.monthlyInterviewLimit}`}
                </span>
              </div>
            )
          ) : focusedModule === 'tracker' ? (
            <div className="flex items-center gap-1 p-1 bg-jf-ice rounded-lg self-start border border-jf-border">
              <button
                type="button"
                onClick={() => setSubTab('tracker')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  subTab === 'tracker'
                    ? 'bg-jf-navy text-white'
                    : 'text-jf-dark hover:text-jf-navy'
                }`}
              >
                <Briefcase className="w-3.5 h-3.5" />
                <span>
                  {L(lang, 'Candidatures', 'Applications')} ({applications.length})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('mobility')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  subTab === 'mobility'
                    ? 'bg-jf-navy text-white'
                    : 'text-jf-dark hover:text-jf-navy'
                }`}
              >
                <Globe2 className="w-3.5 h-3.5" />
                <span>{L(lang, 'Salaires & Visas', 'Salary & Visas')}</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1 p-1 bg-jf-ice rounded-lg self-start border border-jf-border">
              <button
                type="button"
                onClick={() => setSubTab('tracker')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                  subTab === 'tracker'
                    ? 'bg-jf-navy text-white'
                    : 'text-jf-dark hover:text-jf-navy'
                }`}
              >
                <Briefcase className="w-3.5 h-3.5" />
                <span>
                  {L(lang, 'Suivi', 'Tracker')} ({applications.length})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('interview')}
                className="px-3 py-1.5 text-xs font-medium rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap text-jf-dark hover:text-jf-navy cursor-pointer"
              >
                <MessageSquareText className="w-3.5 h-3.5" />
                <span>{L(lang, 'Entretiens', 'Interview Coach')}</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('mobility')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                  subTab === 'mobility'
                    ? 'bg-jf-navy text-white'
                    : 'text-jf-dark hover:text-jf-navy'
                }`}
              >
                <Globe2 className="w-3.5 h-3.5" />
                <span>{L(lang, 'Salaires & Visas', 'Salaries & Visas')}</span>
              </button>
            </div>
          )}
        </div>
      </section>
      )}

      {/* SUB-TAB 1: 10-STATUS RECRUITMENT CRM & RESPONSE TRACKING */}
      {subTab === 'tracker' && (
        <section className="bg-white border border-jf-border rounded-xl p-6 space-y-5">
          {/* Real Authorized Gmail Read-Only Recruiter Reply Sync & Authorization Gate (Module 7) */}
          <div className="p-4 bg-jf-ice border border-jf-border rounded-xl space-y-3 text-xs text-jf-dark">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Mail className="w-4 h-4 text-jf-blue shrink-0 mt-0.5" />
                <div>
                  <strong className="text-jf-navy">
                    {lang === 'fr'
                      ? 'Synchronisation Gmail (Lecture seule · Autorisée) & Garde-fou d’envoi : '
                      : 'Gmail Sync (Read-Only · User-Authorized) & Send Guardrail: '}
                  </strong>
                  {lang === 'fr'
                    ? 'Aucune candidature ni relance n’est envoyée sans votre autorisation explicite. Connectez Gmail en lecture seule pour détecter automatiquement les réponses réelles des recruteurs (entretiens, refus, offres) et mettre à jour vos statuts CRM.'
                    : 'No application or follow-up is ever sent without your explicit authorization. Connect Gmail in read-only mode to detect real recruiter replies (interviews, rejections, offers) and automatically update your CRM statuses.'}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {pendingApprovals.length > 0 && (
                  <span className="px-2.5 py-1 rounded-lg bg-jf-navy text-jf-sky font-mono font-semibold whitespace-nowrap">
                    {pendingApprovals.length}{' '}
                    {lang === 'fr' ? 'en attente d’autorisation' : 'awaiting authorization'}
                  </span>
                )}

                {!signedIn ? (
                  <button
                    type="button"
                    onClick={() => onRequireSignIn?.()}
                    className="px-3.5 py-2 rounded-lg bg-jf-navy hover:bg-jf-dark text-white font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-jf-sky" />
                    <span>
                      {lang === 'fr'
                        ? 'Connexion requise (CRM & Gmail)'
                        : 'Sign-In Required (CRM & Gmail)'}
                    </span>
                  </button>
                ) : !canUseAdvancedTracking ? (
                  <button
                    type="button"
                    onClick={onUpgradePlan}
                    className="px-3.5 py-2 rounded-lg bg-jf-navy hover:bg-jf-dark text-white font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                  >
                    <Crown className="w-3.5 h-3.5 text-jf-sky" />
                    <span>
                      {lang === 'fr'
                        ? 'Synchronisation Gmail (Plan Premium — 29,99 $/mois)'
                        : 'Gmail Reply Sync (Premium — $29.99/mo)'}
                    </span>
                  </button>
                ) : !gmailConnectedEmail ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {!googleSignedIn && onConnectGoogle && (
                      <button
                        type="button"
                        onClick={onConnectGoogle}
                        className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-300 hover:bg-amber-100 text-amber-950 font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-amber-700" />
                        <span>
                          {lang === 'fr'
                            ? 'Lier un compte Google (requis pour Gmail)'
                            : 'Link Google Account (required for Gmail)'}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleConnectGmail}
                      disabled={gmailConnecting}
                      className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-jf-navy font-medium inline-flex items-center gap-2 shadow-xs transition-colors disabled:opacity-60 whitespace-nowrap"
                    >
                      {gmailConnecting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-jf-blue" />
                      ) : (
                        <svg className="w-4 h-4" viewBox="0 0 48 48" aria-hidden="true">
                          <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                          <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                          <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                          <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                        </svg>
                      )}
                      <span>
                        {lang === 'fr'
                          ? 'Autoriser Gmail (Google · lecture seule)'
                          : 'Authorize Gmail (Google · Read-Only)'}
                      </span>
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="px-2.5 py-1.5 rounded-lg bg-white border border-jf-border text-jf-navy font-medium inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>{gmailConnectedEmail}</span>
                    </span>
                    <button
                      type="button"
                      onClick={handleSyncGmailReplies}
                      disabled={gmailSyncing}
                      className="px-3.5 py-2 rounded-lg bg-jf-blue hover:bg-jf-blue-hover text-white font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
                    >
                      {gmailSyncing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {gmailSyncing
                          ? lang === 'fr'
                            ? 'Analyse Gmail...'
                            : 'Scanning Gmail...'
                          : lang === 'fr'
                          ? 'Synchroniser les réponses'
                          : 'Sync Recruiter Replies'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDisconnectGmail}
                      title={lang === 'fr' ? 'Déconnecter Gmail' : 'Disconnect Gmail'}
                      className="p-2 rounded-lg bg-white border border-jf-border text-slate-600 hover:text-jf-navy"
                    >
                      <Unlink className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}

                {gmailEvents.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowGmailHistory((v) => !v)}
                    className="px-3 py-2 rounded-lg bg-white border border-jf-border text-jf-navy hover:bg-jf-soft font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Info className="w-3.5 h-3.5 text-jf-blue" />
                    <span>
                      {lang === 'fr' ? 'Réponses détectées' : 'Detected Replies'} ({gmailEvents.length})
                    </span>
                  </button>
                )}

                {submissions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowReceipts((v) => !v)}
                    className="px-3 py-2 rounded-lg bg-white border border-jf-border text-jf-navy hover:bg-jf-soft font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <FileCheck2 className="w-3.5 h-3.5 text-jf-blue" />
                    <span>
                      {lang === 'fr' ? 'Reçus d’envoi vérifiés' : 'Verified Receipts'} ({submissions.length})
                    </span>
                  </button>
                )}
              </div>
            </div>

            {signedIn && userUid && inboundEmailEnabled && (
              <div className="pt-2.5 border-t border-jf-border/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-slate-600">
                <div className="min-w-0">
                  <span className="font-semibold text-jf-navy">
                    {lang === 'fr'
                      ? 'Alternative sans Gmail (transfert d’e-mail) : '
                      : 'Gmail-free alternative (email forwarding): '}
                  </span>
                  <span>
                    {lang === 'fr'
                      ? 'Transférez toute réponse de recruteur vers votre adresse personnelle pour mettre à jour votre CRM automatiquement :'
                      : 'Forward any recruiter reply to your personal tracking address to update your CRM automatically:'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <code className="px-2 py-1 rounded bg-white border border-jf-border font-mono text-[11px] text-jf-navy select-all">
                    {`suivi+${userUid}@jobfounds.com`}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      const addr = `suivi+${userUid}@jobfounds.com`;
                      void navigator.clipboard?.writeText(addr).then(() => {
                        setCopiedInboundAddr(true);
                        window.setTimeout(() => setCopiedInboundAddr(false), 2000);
                      });
                    }}
                    className="px-2.5 py-1 rounded-md bg-white border border-jf-border hover:bg-jf-soft text-jf-navy font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    {copiedInboundAddr ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" />
                        <span>{lang === 'fr' ? 'Copié' : 'Copied'}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3 text-jf-blue" />
                        <span>{lang === 'fr' ? 'Copier' : 'Copy'}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {gmailSyncNotice && (
              <div className="p-2.5 bg-white border border-jf-sky rounded-lg text-jf-navy">
                {gmailSyncNotice}
              </div>
            )}
            {gmailError && (
              <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-red-700">
                {gmailError}
              </div>
            )}

            {showReceipts && submissions.length > 0 && (
              <div className="pt-2 border-t border-jf-border space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-jf-dark">
                  {lang === 'fr'
                    ? 'Preuves d’envoi serveur & confirmations portail officiel'
                    : 'Server Delivery Receipts & Official Portal Confirmations'}
                </div>
                <div className="space-y-1.5 max-h-64 overflow-y-auto">
                  {submissions.map((sub) => {
                    const isTransmitted =
                      sub.deliveryStatus === 'transmitted_email' ||
                      sub.deliveryStatus === 'transmitted_jobfounds_portal' ||
                      sub.deliveryStatus === 'portal_confirmed_by_user';
                    const isAwaitingPortal = sub.deliveryStatus === 'awaiting_portal_confirmation';
                    const portalHref = safeExternalUrl(sub.officialUrl);
                    return (
                      <div
                        key={sub.id}
                        className="p-3 bg-white border border-jf-border rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-semibold text-jf-navy flex flex-wrap items-center gap-2">
                            <span className="truncate">
                              {sub.companyName} — {sub.roleTitle}
                            </span>
                            <span
                              className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                                isTransmitted
                                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                  : isAwaitingPortal
                                    ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                    : 'bg-red-50 text-red-700 border border-red-200'
                              }`}
                            >
                              {sub.deliveryStatus === 'transmitted_email'
                                ? lang === 'fr'
                                  ? 'E-mail transmis (Resend)'
                                  : 'Email transmitted'
                                : sub.deliveryStatus === 'transmitted_jobfounds_portal'
                                  ? lang === 'fr'
                                    ? 'Direct JOBFOUNDS transmis'
                                    : 'JOBFOUNDS Direct sent'
                                  : sub.deliveryStatus === 'portal_confirmed_by_user'
                                    ? lang === 'fr'
                                      ? 'Confirmé portail officiel'
                                      : 'Confirmed official portal'
                                    : isAwaitingPortal
                                      ? lang === 'fr'
                                        ? 'En attente de soumission portail'
                                        : 'Awaiting portal submission'
                                      : lang === 'fr'
                                        ? 'Échec transmission'
                                        : 'Delivery failed'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2">
                            <span>{sub.createdAt.slice(0, 16).replace('T', ' ')}</span>
                            {sub.recipientEmail && <span>· {sub.recipientEmail}</span>}
                            {sub.providerMessageId && (
                              <span className="font-mono text-jf-blue">· ID: {sub.providerMessageId}</span>
                            )}
                            {sub.attachments.length > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <Paperclip className="w-3 h-3" />
                                {sub.attachments.map((a) => a.filename).join(', ')}
                              </span>
                            )}
                          </div>
                          {(sub.errorMessage || sub.portalReference) && (
                            <div className="text-[11px] text-slate-500">
                              {sub.errorMessage || sub.portalReference}
                            </div>
                          )}
                          {sub.employerReply && (
                            <div className="mt-1.5 p-2 rounded-md bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900">
                              <span className="font-semibold">
                                {lang === 'fr' ? 'Réponse employeur' : 'Employer reply'} ({sub.employerStatus || 'message_received'}) :
                              </span>{' '}
                              {sub.employerReply}
                            </div>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {isAwaitingPortal && portalHref && (
                            <a
                              href={portalHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2.5 py-1.5 text-[11px] font-medium text-jf-blue border border-jf-border rounded-lg hover:bg-jf-ice inline-flex items-center gap-1"
                            >
                              <span>{lang === 'fr' ? 'Ouvrir portail' : 'Open Portal'}</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </a>
                          )}
                          {isAwaitingPortal && (
                            <button
                              type="button"
                              disabled={confirmingSubId === sub.id}
                              onClick={() => void handleConfirmExternalPortalReceipt(sub)}
                              className="px-2.5 py-1.5 text-[11px] font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-lg inline-flex items-center gap-1 disabled:opacity-60"
                            >
                              {confirmingSubId === sub.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <CheckCircle2 className="w-3 h-3" />
                              )}
                              <span>
                                {lang === 'fr'
                                  ? 'Confirmer soumission effectuée'
                                  : 'Confirm Submitted'}
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {showGmailHistory && gmailEvents.length > 0 && (
              <div className="pt-2 border-t border-jf-border space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-jf-dark">
                  {lang === 'fr'
                    ? 'Historique persisté des réponses recruteurs détectées via Gmail'
                    : 'Persisted Recruiter Replies Detected via Gmail'}
                </div>
                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {gmailEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className="p-2.5 bg-white border border-jf-border rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-semibold text-jf-navy truncate">
                          {ev.company} — {ev.subject || ev.sender}
                        </div>
                        <div className="text-[11px] text-slate-600 line-clamp-1">{ev.snippet}</div>
                        <div className="text-[11px] text-slate-500">
                          {ev.sender} · {ev.receivedAt.slice(0, 10)} · {ev.reason}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-jf-navy text-jf-sky font-mono text-[11px] whitespace-nowrap self-start sm:self-center">
                        {ev.detectedStage}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-jf-ice rounded-lg border border-jf-border">
              <button
                type="button"
                onClick={() => setStageFilter('ALL')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                  stageFilter === 'ALL' ? 'bg-jf-navy text-white' : 'text-jf-dark hover:text-jf-navy'
                }`}
              >
                {tr.common.all} ({applications.length})
              </button>
              {CRM_STAGES.map((stage) => {
                const count = applications.filter((a) => normalizeCrmStage(a.stage) === stage).length;
                return (
                  <button
                    key={stage}
                    type="button"
                    onClick={() => setStageFilter(stage)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                      stageFilter === stage ? 'bg-jf-navy text-white' : 'text-jf-dark hover:text-jf-navy'
                    }`}
                  >
                    {tr.stageLabels[stage]} ({count})
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="px-3.5 py-2 text-xs font-medium text-white bg-jf-blue hover:bg-jf-blue-hover rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{L(lang, 'Nouvelle candidature', 'Log Application')}</span>
            </button>
          </div>

          {applications.length > 0 && (
            <div className="p-4 bg-jf-ice/70 border border-jf-border rounded-xl space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-jf-navy">
                  <BarChart3 className="w-4 h-4 text-jf-blue" />
                  <span>
                    {L(
                      lang,
                      'Pipeline CRM des candidatures (11 statuts)',
                      'Recruitment CRM Pipeline (11 Statuses)'
                    )}
                  </span>
                </div>
                <span className="font-mono text-xs tabular-nums text-jf-dark">
                  {applications.length} {L(lang, 'dossiers', 'total')}
                </span>
              </div>
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={pipelineChartData}
                    margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#D5EBFA" vertical={false} />
                    <XAxis
                      dataKey="stage"
                      tick={{ fontSize: 10, fill: '#102B52' }}
                      axisLine={{ stroke: '#D5EBFA' }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: '#475569' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#06132F',
                        border: '1px solid #102B52',
                        borderRadius: '8px',
                        color: '#FFFFFF',
                        fontSize: '12px',
                      }}
                      cursor={{ fill: '#D5EBFA', opacity: 0.35 }}
                    />
                    <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={36}>
                      {pipelineChartData.map((_, idx) => (
                        <Cell
                          key={idx}
                          fill={idx === 6 || idx === 7 ? '#06132F' : '#287BC7'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {showAdd && (
            <form
              onSubmit={handleAddApplication}
              className="p-4 bg-jf-ice border border-jf-border rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
            >
              <input
                type="text"
                required
                value={newRole}
                onChange={(e) => setNewRole(e.target.value)}
                placeholder={lang === 'fr' ? 'Poste visé *' : 'Target Role *'}
                className="px-3 py-2 bg-white border border-jf-border rounded-lg"
              />
              <input
                type="text"
                required
                value={newCompany}
                onChange={(e) => setNewCompany(e.target.value)}
                placeholder={L(lang, 'Entreprise *', 'Company *')}
                className="px-3 py-2 bg-white border border-jf-border rounded-lg"
              />
              <input
                type="text"
                value={newLocation}
                onChange={(e) => setNewLocation(e.target.value)}
                placeholder={lang === 'fr' ? 'Ville, Pays' : 'City, Country'}
                className="px-3 py-2 bg-white border border-jf-border rounded-lg"
              />
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value as 'Confirmed Job' | 'Spontaneous')}
                className="px-3 py-2 bg-white border border-jf-border rounded-lg"
              >
                <option value="Confirmed Job">
                  {lang === 'fr' ? 'Offre confirmée' : 'Confirmed Job'}
                </option>
                <option value="Spontaneous">
                  {lang === 'fr' ? 'Candidature spontanée' : 'Spontaneous'}
                </option>
              </select>
              <input
                type="text"
                value={newContactName}
                onChange={(e) => setNewContactName(e.target.value)}
                placeholder={lang === 'fr' ? 'Contact destinataire (RH / Manager)' : 'Recipient Contact'}
                className="px-3 py-2 bg-white border border-jf-border rounded-lg"
              />
              <input
                type="text"
                value={newContactChannel}
                onChange={(e) => setNewContactChannel(e.target.value)}
                placeholder={lang === 'fr' ? 'Canal / e-mail pro / portail' : 'Channel / email / portal'}
                className="px-3 py-2 bg-white border border-jf-border rounded-lg"
              />
              <select
                value={newCvId}
                onChange={(e) => setNewCvId(e.target.value)}
                className="px-3 py-2 bg-white border border-jf-border rounded-lg"
              >
                <option value="">{lang === 'fr' ? 'CV utilisé (optionnel)' : 'CV used (optional)'}</option>
                {cvVersions.map((cv) => (
                  <option key={cv.id} value={cv.id}>
                    {cv.versionName}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={newFollowUp}
                onChange={(e) => setNewFollowUp(e.target.value)}
                aria-label="Follow-up date"
                className="px-3 py-2 font-mono bg-white border border-jf-border rounded-lg"
              />
              <input
                type="text"
                value={newNextAction}
                onChange={(e) => setNewNextAction(e.target.value)}
                placeholder={lang === 'fr' ? 'Prochaine action prévue' : 'Next planned action'}
                className="sm:col-span-2 px-3 py-2 bg-white border border-jf-border rounded-lg"
              />
              <input
                type="text"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder={lang === 'fr' ? 'Notes / lettre de motivation' : 'Notes / cover letter summary'}
                className="px-3 py-2 bg-white border border-jf-border rounded-lg"
              />
              <button
                type="submit"
                className="px-4 py-2 font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-lg"
              >
                {L(lang, 'Enregistrer dans le CRM', 'Save to CRM')}
              </button>
            </form>
          )}

          {visibleApps.length === 0 ? (
            <div className="py-12 text-center space-y-2 border border-dashed border-jf-border rounded-xl">
              <p className="text-sm font-medium text-jf-navy">
                {lang === 'fr' ? 'Aucune candidature dans cette étape.' : 'No applications in this stage.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {visibleApps.map((app) => {
                const currentStage = normalizeCrmStage(app.stage);
                const needsApproval =
                  currentStage === 'Awaiting Authorization' ||
                  app.approvalStatus === 'pending_user_approval';
                const isExpanded = expandedAppId === app.id;
                const daysSinceLastContact = daysBetween(app.lastFollowUpAt || app.sentDate);
                const canFollowUpResponsibly =
                  daysSinceLastContact === null || daysSinceLastContact >= 5;
                const sourceHref = safeExternalUrl(app.sourceUrl);

                return (
                  <div
                    key={app.id}
                    className={`border rounded-xl overflow-hidden transition-colors ${
                      needsApproval
                        ? 'border-jf-blue bg-jf-soft/30'
                        : 'border-jf-border bg-white'
                    }`}
                  >
                    <div className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-jf-navy">{app.role}</span>
                          <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-jf-ice border border-jf-border text-jf-dark">
                            {app.type === 'Spontaneous'
                              ? lang === 'fr'
                                ? 'Spontanée'
                                : 'Spontaneous'
                              : lang === 'fr'
                                ? 'Offre publiée'
                                : 'Published Job'}
                          </span>
                          {app.deliveryStatus === 'transmitted_email' && (
                            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>{lang === 'fr' ? 'E-mail transmis' : 'Email Sent'}</span>
                            </span>
                          )}
                          {app.deliveryStatus === 'transmitted_jobfounds_portal' && (
                            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>{lang === 'fr' ? 'Direct transmis' : 'Direct Sent'}</span>
                            </span>
                          )}
                          {app.deliveryStatus === 'portal_confirmed_by_user' && (
                            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-jf-soft text-jf-navy border border-jf-sky inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>{lang === 'fr' ? 'Portail confirmé' : 'Portal Confirmed'}</span>
                            </span>
                          )}
                          {app.deliveryStatus === 'awaiting_portal_confirmation' && (
                            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              <span>{lang === 'fr' ? 'Portail non confirmé' : 'Portal Pending'}</span>
                            </span>
                          )}
                          {app.responseReceived && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-jf-navy text-jf-sky inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>{lang === 'fr' ? 'Réponse reçue' : 'Reply Received'}</span>
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-medium text-jf-dark">{app.company}</span>
                          <span>· {app.location}</span>
                          {app.publishedDate && (
                            <span className="font-mono">
                              · {lang === 'fr' ? 'Publiée' : 'Published'} {app.publishedDate}
                            </span>
                          )}
                          <span className="font-mono">
                            · {lang === 'fr' ? 'Candidature' : 'Applied'} {app.sentDate || app.dateAdded}
                          </span>
                          {(app.deliveryChannel || app.contactChannel) && (
                            <span>
                              · {lang === 'fr' ? 'Canal' : 'Channel'}:{' '}
                              {app.deliveryChannel === 'jobfounds_direct'
                                ? 'Direct JOBFOUNDS'
                                : app.deliveryChannel === 'resend_email'
                                  ? 'E-mail pro vérifié'
                                  : app.deliveryChannel === 'official_portal'
                                    ? 'Portail officiel'
                                    : app.contactChannel}
                            </span>
                          )}
                          {sourceHref && (
                            <a
                              href={sourceHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-jf-blue hover:underline inline-flex items-center gap-0.5 font-medium"
                            >
                              <span>· {lang === 'fr' ? 'Offre officielle' : 'Official URL'}</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </a>
                          )}
                          {app.cvVersionName && <span>· CV: {app.cvVersionName}</span>}
                          {app.attachmentNames && app.attachmentNames.length > 0 && (
                            <span className="inline-flex items-center gap-1">
                              · <Paperclip className="w-3 h-3" /> {app.attachmentNames.length}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          {app.deliveryStatus === 'transmitted_email' ||
                          app.deliveryStatus === 'transmitted_jobfounds_portal' ||
                          app.deliveryStatus === 'portal_confirmed_by_user' ? (
                            <span className="font-mono text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                              {lang === 'fr' ? 'Preuve d’envoi :' : 'Proof:'}{' '}
                              {app.proofSummary ||
                                `${app.submissionId || ''}${app.providerMessageId ? ` · ${app.providerMessageId}` : ''}`}
                            </span>
                          ) : (
                            <span className="text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                              {lang === 'fr'
                                ? 'Aucune preuve d’envoi encore enregistrée — non marquée transmise'
                                : 'No sending proof yet — not marked transmitted'}
                            </span>
                          )}
                        </div>
                        {app.responseSummary && (
                          <div className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1.5">
                            <span className="font-semibold">
                              {lang === 'fr' ? 'Réponse recruteur : ' : 'Recruiter reply: '}
                            </span>
                            {app.responseSummary}
                          </div>
                        )}
                        {app.nextAction && (
                          <div className="text-xs text-jf-blue font-medium">
                            {lang === 'fr' ? 'Prochaine action : ' : 'Next action: '}
                            {app.nextAction}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {(needsApproval ||
                          currentStage === 'Opportunity Identified' ||
                          currentStage === 'Application Prepared') && (
                          <button
                            type="button"
                            onClick={() => handleOpenRealSubmitFromCrm(app)}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-lg inline-flex items-center gap-1.5"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>
                              {lang === 'fr'
                                ? 'Préparer / Envoyer'
                                : 'Prepare & Submit'}
                            </span>
                          </button>
                        )}

                        <select
                          value={currentStage}
                          onChange={(e) => {
                            const nextStage = e.target.value as ApplicationStage;
                            onSaveApplication({
                              ...app,
                              stage: nextStage,
                              sentDate:
                                nextStage === 'Application Sent' && !app.sentDate
                                  ? new Date().toISOString().slice(0, 10)
                                  : app.sentDate,
                              responseReceived:
                                nextStage === 'Message Received' ||
                                nextStage === 'Interview Scheduled' ||
                                nextStage === 'Offer Received'
                                  ? true
                                  : app.responseReceived,
                            });
                          }}
                          className="text-xs font-medium px-2.5 py-1.5 border border-jf-border rounded-lg bg-white text-jf-navy"
                        >
                          {CRM_STAGES.map((st) => (
                            <option key={st} value={st}>
                              {tr.stageLabels[st]}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() => setExpandedAppId(isExpanded ? null : app.id)}
                          className="px-2.5 py-1.5 text-xs font-medium text-jf-dark bg-jf-ice hover:bg-jf-soft border border-jf-border rounded-lg inline-flex items-center gap-1"
                        >
                          <span>{lang === 'fr' ? 'Détails CRM' : 'CRM Details'}</span>
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setIntRole(app.role);
                            setIntCompany(app.company);
                            setIntDetails(app.notes);
                            setSubTab('interview');
                          }}
                          className="text-xs font-medium text-jf-blue hover:underline px-1"
                        >
                          {tr.common.prepInterview}
                        </button>

                        <button
                          type="button"
                          onClick={() => onDeleteApplication(app.id)}
                          aria-label="Delete application"
                          className="p-1.5 text-slate-400 hover:text-jf-navy"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Expanded Full CRM Record Panel */}
                    {isExpanded && (
                      <div className="p-4 border-t border-jf-border bg-jf-ice/40 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                        <label className="space-y-1">
                          <span className="font-medium text-slate-600">
                            {lang === 'fr' ? 'Contact destinataire' : 'Recipient Contact'}
                          </span>
                          <input
                            type="text"
                            value={app.contactName || ''}
                            onChange={(e) =>
                              onSaveApplication({ ...app, contactName: e.target.value })
                            }
                            placeholder="Nom / Poste RH"
                            className="w-full px-2.5 py-1.5 bg-white border border-jf-border rounded-lg"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="font-medium text-slate-600">
                            {lang === 'fr' ? 'Canal de contact' : 'Contact Channel'}
                          </span>
                          <input
                            type="text"
                            value={app.contactChannel || ''}
                            onChange={(e) =>
                              onSaveApplication({ ...app, contactChannel: e.target.value })
                            }
                            placeholder="Portail / LinkedIn / Email pro"
                            className="w-full px-2.5 py-1.5 bg-white border border-jf-border rounded-lg"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="font-medium text-slate-600">
                            {lang === 'fr' ? 'CV utilisé' : 'CV Version Used'}
                          </span>
                          <select
                            value={app.cvVersionId || ''}
                            onChange={(e) => {
                              const found = cvVersions.find((c) => c.id === e.target.value);
                              onSaveApplication({
                                ...app,
                                cvVersionId: found?.id || '',
                                cvVersionName: found?.versionName || '',
                              });
                            }}
                            className="w-full px-2.5 py-1.5 bg-white border border-jf-border rounded-lg"
                          >
                            <option value="">—</option>
                            {cvVersions.map((cv) => (
                              <option key={cv.id} value={cv.id}>
                                {cv.versionName}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="font-medium text-slate-600">
                            {lang === 'fr' ? 'Date d’envoi' : 'Sent Date'}
                          </span>
                          <input
                            type="date"
                            value={app.sentDate || ''}
                            onChange={(e) =>
                              onSaveApplication({ ...app, sentDate: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 font-mono bg-white border border-jf-border rounded-lg"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="font-medium text-slate-600">
                            {lang === 'fr' ? 'Date de relance' : 'Follow-Up Date'}
                          </span>
                          <input
                            type="date"
                            value={app.followUpDate || ''}
                            onChange={(e) =>
                              onSaveApplication({ ...app, followUpDate: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 font-mono bg-white border border-jf-border rounded-lg"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="font-medium text-slate-600">
                            {lang === 'fr' ? 'Date d’entretien' : 'Interview Date'}
                          </span>
                          <input
                            type="date"
                            value={app.interviewDate || ''}
                            onChange={(e) =>
                              onSaveApplication({ ...app, interviewDate: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 font-mono bg-white border border-jf-border rounded-lg"
                          />
                        </label>
                        <label className="space-y-1 sm:col-span-2">
                          <span className="font-medium text-slate-600">
                            {lang === 'fr' ? 'Prochaine action' : 'Next Action'}
                          </span>
                          <input
                            type="text"
                            value={app.nextAction || ''}
                            onChange={(e) =>
                              onSaveApplication({ ...app, nextAction: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 bg-white border border-jf-border rounded-lg"
                          />
                        </label>
                        <div className="space-y-1 flex flex-col justify-end">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-600">
                              {lang === 'fr' ? 'Relances :' : 'Follow-ups:'}{' '}
                              <strong className="font-mono text-jf-navy">{app.followUpCount || 0}</strong>
                            </span>
                            <button
                              type="button"
                              disabled={!canFollowUpResponsibly}
                              onClick={() => handleLogFollowUp(app)}
                              className="px-2.5 py-1.5 text-xs font-medium text-jf-navy bg-white border border-jf-border hover:bg-jf-soft disabled:opacity-50 rounded-lg"
                            >
                              {canFollowUpResponsibly
                                ? lang === 'fr'
                                  ? 'Journaliser 1 relance'
                                  : 'Log Follow-Up'
                                : lang === 'fr'
                                  ? 'Délai anti-spam (< 5j)'
                                  : 'Anti-spam wait (< 5d)'}
                            </button>
                          </div>
                        </div>
                        <label className="space-y-1 sm:col-span-2 lg:col-span-3">
                          <span className="font-medium text-slate-600">
                            {lang === 'fr'
                              ? 'Lettre / message envoyé (résumé)'
                              : 'Cover Letter / Message Used'}
                          </span>
                          <textarea
                            rows={2}
                            value={app.coverLetterUsed || ''}
                            onChange={(e) =>
                              onSaveApplication({ ...app, coverLetterUsed: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 bg-white border border-jf-border rounded-lg"
                          />
                        </label>
                        <div className="sm:col-span-2 lg:col-span-3 p-3 bg-white border border-jf-border rounded-lg space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-2 font-semibold text-jf-navy cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(app.responseReceived)}
                                onChange={(e) =>
                                  onSaveApplication({
                                    ...app,
                                    responseReceived: e.target.checked,
                                    responseSource: e.target.checked ? 'manual_log' : 'none',
                                    stage:
                                      e.target.checked && currentStage === 'Application Sent'
                                        ? 'Message Received'
                                        : app.stage,
                                  })
                                }
                              />
                              <span>
                                {lang === 'fr'
                                  ? 'Réponse entreprise reçue (enregistrée manuellement)'
                                  : 'Employer response received (manually logged)'}
                              </span>
                            </label>
                            {sourceHref && (
                              <a
                                href={sourceHref}
                                target="_blank"
                                rel="noreferrer"
                                className="text-jf-blue hover:underline inline-flex items-center gap-1"
                              >
                                <span>{lang === 'fr' ? 'Lien source' : 'Source Link'}</span>
                                <ArrowUpRight className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                          <input
                            type="text"
                            value={app.responseSummary || ''}
                            onChange={(e) =>
                              onSaveApplication({ ...app, responseSummary: e.target.value })
                            }
                            placeholder={
                              lang === 'fr'
                                ? 'Résumé de la réponse reçue (ex. proposition de créneau entretien)…'
                                : 'Summary of employer reply…'
                            }
                            className="w-full px-2.5 py-1.5 bg-jf-ice/50 border border-jf-border rounded-lg"
                          />
                        </div>
                        <label className="space-y-1 sm:col-span-2 lg:col-span-3">
                          <span className="font-medium text-slate-600">
                            {lang === 'fr' ? 'Notes de suivi' : 'Notes'}
                          </span>
                          <input
                            type="text"
                            value={app.notes}
                            onChange={(e) =>
                              onSaveApplication({ ...app, notes: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 bg-white border border-jf-border rounded-lg"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SUB-TAB 2: ENTRAÎNEMENT — MES ENTRETIENS HUB + INTERACTIVE PRACTICE */}
      {subTab === 'interview' && interviewView === 'hub' && (
        <div className="space-y-7">
          {/* Header Row */}
          <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-5">
            <div className="space-y-3">
              <div className="space-y-1">
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-jf-blue">
                  {lang === 'fr' ? 'ENTRAÎNEMENT' : 'TRAINING'}
                </p>
                <h1 className="font-display text-2xl sm:text-[32px] font-bold tracking-tight text-jf-navy">
                  {lang === 'fr' ? 'Mes entretiens' : 'My Interviews'}
                </h1>
              </div>

              {/* Ajoute ton CV connector pill */}
              <div className="relative inline-block">
                <div className="inline-flex items-center gap-2.5 rounded-full bg-white border border-jf-border shadow-[0_2px_10px_rgba(11,18,32,0.05)] p-1.5 pr-2">
                  <span className="w-9 h-9 rounded-full bg-jf-soft text-jf-blue inline-flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (cvVersions.length === 0 && onOpenCvStudio) {
                        onOpenCvStudio();
                        return;
                      }
                      setCvPickerOpen((prev) => !prev);
                    }}
                    className="px-4 py-2 rounded-full bg-jf-navy hover:bg-jf-dark text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap max-w-[240px] truncate"
                  >
                    {selectedInterviewCv
                      ? `${selectedInterviewCv.versionName || selectedInterviewCv.headline || 'CV'}`
                      : lang === 'fr'
                        ? 'Ajoute ton CV'
                        : 'Add your CV'}
                  </button>
                </div>

                {cvPickerOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute left-0 top-full mt-2 z-30 w-72 rounded-2xl bg-white border border-jf-border shadow-xl p-2 space-y-1"
                  >
                    <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      {lang === 'fr' ? 'CV lié à tes simulations' : 'CV linked to your practice'}
                    </div>
                    {cvVersions.map((cv) => {
                      const active = selectedInterviewCvId === cv.id;
                      return (
                        <button
                          key={cv.id}
                          type="button"
                          onClick={() => {
                            setSelectedInterviewCvId(cv.id);
                            if (cv.headline && !intRole.trim()) {
                              setIntRole(cv.headline);
                            }
                            setCvPickerOpen(false);
                          }}
                          className={`w-full px-3 py-2 rounded-xl text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            active
                              ? 'bg-jf-soft text-jf-blue font-semibold'
                              : 'text-jf-dark hover:bg-jf-ice'
                          }`}
                        >
                          <span className="truncate">
                            {cv.versionName || cv.headline || (lang === 'fr' ? 'CV sans titre' : 'Untitled CV')}
                          </span>
                          {active && <Check className="w-3.5 h-3.5 text-jf-blue shrink-0" />}
                        </button>
                      );
                    })}
                    {onOpenCvStudio && (
                      <div className="pt-1 mt-1 border-t border-jf-border">
                        <button
                          type="button"
                          onClick={() => {
                            setCvPickerOpen(false);
                            onOpenCvStudio();
                          }}
                          className="w-full px-3 py-2 rounded-xl text-left text-xs font-semibold text-jf-blue hover:bg-jf-soft inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>
                            {lang === 'fr' ? 'Importer ou créer un CV' : 'Import or create a CV'}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setFinalSessionReport(null);
                setInterviewView('practice');
              }}
              className="inline-flex items-center justify-center gap-2 self-start sm:self-auto px-6 py-3.5 rounded-full gop-grad-btn text-white text-sm font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>{lang === 'fr' ? 'Nouvel entraînement' : 'New practice'}</span>
            </button>
          </header>

          {/* 3 Stat Cards in JOBFOUNDS Soft Blue */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* ENTRETIENS */}
            <div className="rounded-2xl bg-white border border-jf-border p-5 sm:p-6 min-h-[156px] flex flex-col justify-between shadow-[0_2px_8px_rgba(11,18,32,0.03)]">
              <div className="w-11 h-11 rounded-2xl bg-jf-ice border border-jf-border flex items-center justify-center">
                <span aria-hidden="true" className="text-[22px] leading-none select-none">
                  🎯
                </span>
              </div>
              <div className="mt-5 space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
                  {lang === 'fr' ? 'ENTRETIENS' : 'INTERVIEWS'}
                </div>
                <div className="text-[32px] font-bold leading-none text-jf-navy tabular-nums">
                  {interviewStats.total}
                </div>
                <div className="text-xs text-slate-500 pt-0.5">
                  {lang === 'fr' ? 'tous terminés' : 'all completed'}
                </div>
              </div>
            </div>

            {/* SCORE MOYEN */}
            <div className="rounded-2xl bg-jf-soft border border-jf-sky p-5 sm:p-6 min-h-[156px] flex flex-col justify-between">
              <div className="w-11 h-11 rounded-2xl bg-white shadow-[0_1px_3px_rgba(11,18,32,0.06)] flex items-center justify-center">
                <span aria-hidden="true" className="text-[22px] leading-none select-none">
                  📈
                </span>
              </div>
              <div className="mt-5 space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-jf-blue">
                  {lang === 'fr' ? 'SCORE MOYEN' : 'AVERAGE SCORE'}
                </div>
                <div className="text-[32px] font-bold leading-none text-jf-navy tabular-nums">
                  {interviewStats.avgScore !== null ? `${interviewStats.avgScore}/100` : '—'}
                </div>
                <div className="text-xs text-transparent select-none pt-0.5">.</div>
              </div>
            </div>

            {/* RECORD */}
            <div className="rounded-2xl bg-jf-soft border border-jf-sky p-5 sm:p-6 min-h-[156px] flex flex-col justify-between">
              <div className="w-11 h-11 rounded-2xl bg-white shadow-[0_1px_3px_rgba(11,18,32,0.06)] flex items-center justify-center">
                <span aria-hidden="true" className="text-[22px] leading-none select-none">
                  🏆
                </span>
              </div>
              <div className="mt-5 space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-jf-blue">
                  {lang === 'fr' ? 'RECORD' : 'BEST SCORE'}
                </div>
                <div className="text-[32px] font-bold leading-none text-jf-navy tabular-nums">
                  {interviewStats.bestScore !== null ? `${interviewStats.bestScore}/100` : '—'}
                </div>
                <div className="text-xs text-slate-500 pt-0.5">
                  {lang === 'fr' ? 'ta meilleure réponse' : 'your best session'}
                </div>
              </div>
            </div>
          </div>

          {/* MES ENTRETIENS List / Empty State */}
          <section className="space-y-3.5 pt-1">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-jf-blue" />
                <h2 className="text-[11px] font-bold uppercase tracking-[0.12em] text-jf-navy">
                  {lang === 'fr' ? 'MES ENTRETIENS' : 'MY INTERVIEWS'}
                </h2>
              </div>
              {interviewQuotas && (
                <span className="text-xs text-slate-500 tabular-nums">
                  {interviewQuotas.monthlyInterviewLimit < 0
                    ? lang === 'fr'
                      ? 'Simulations illimitées'
                      : 'Unlimited simulations'
                    : `${interviewQuotas.usedInterviewsThisMonth}/${interviewQuotas.monthlyInterviewLimit} ${
                        lang === 'fr' ? 'ce mois' : 'this month'
                      }`}
                </span>
              )}
            </div>

            {historyLoading ? (
              <div className="rounded-2xl border border-dashed border-jf-sky bg-white/70 px-6 py-11 flex items-center justify-center gap-2 text-sm text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-jf-blue" />
                <span>{lang === 'fr' ? 'Chargement de tes entretiens…' : 'Loading your interviews…'}</span>
              </div>
            ) : interviewHistory.length === 0 ? (
              <div
                role="button"
                tabIndex={0}
                onClick={() => setInterviewView('practice')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setInterviewView('practice');
                  }
                }}
                className="max-w-xl rounded-2xl border border-dashed border-jf-sky bg-white/70 hover:bg-white transition-colors px-6 py-11 text-center cursor-pointer"
              >
                <p className="text-sm font-medium text-slate-500">
                  {lang === 'fr'
                    ? 'Ton premier entretien t’attend.'
                    : 'Your first interview awaits.'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                {interviewHistory.map((sess) => (
                  <button
                    key={sess.id}
                    type="button"
                    onClick={() => {
                      setFinalSessionReport(sess);
                      setInterviewView('practice');
                    }}
                    className="w-full text-left rounded-2xl bg-white border border-jf-border hover:border-jf-blue/50 hover:shadow-sm px-5 py-4 flex items-center justify-between gap-4 transition-all cursor-pointer"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-sm font-bold text-jf-navy truncate">
                        {sess.roleTitle}
                        {sess.companyName ? ` · ${sess.companyName}` : ''}
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {sess.createdAt.slice(0, 10)} · {sess.questionsAnswered}{' '}
                        {lang === 'fr' ? 'réponse(s)' : 'answer(s)'} · STAR {sess.starScore}%
                      </div>
                    </div>
                    <div className="shrink-0 flex items-center gap-3">
                      <span className="px-3 py-1.5 rounded-xl bg-jf-soft text-jf-blue font-mono text-sm font-bold tabular-nums">
                        {sess.overallScore}/100
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {subTab === 'interview' && interviewView === 'practice' && (
        <div className="space-y-6">
          {/* Clean Practice Top Bar with Back to Hub */}
          <div className="bg-white border border-jf-border rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setInterviewView('hub')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-jf-ice border border-jf-border text-xs font-semibold text-jf-navy hover:bg-jf-soft hover:text-jf-blue transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{lang === 'fr' ? 'Mes entretiens' : 'My Interviews'}</span>
              </button>
              <span className="text-sm font-bold text-jf-navy">
                {lang === 'fr' ? 'Nouvel entraînement' : 'New Practice Session'}
              </span>
            </div>
            {selectedInterviewCv && (
              <span className="text-xs font-medium text-slate-500">
                {lang === 'fr' ? 'CV lié : ' : 'Linked CV: '}
                <strong className="text-jf-navy">
                  {selectedInterviewCv.versionName || selectedInterviewCv.headline || 'CV'}
                </strong>
              </span>
            )}
          </div>

          <div className="bg-white border border-jf-border rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-jf-border">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-jf-ice border border-jf-border rounded-xl">
                <button
                  type="button"
                  onClick={() => setInterviewMode('voice')}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                    interviewMode === 'voice'
                      ? 'bg-jf-blue text-white shadow-xs'
                      : 'text-slate-600 hover:text-jf-navy'
                  }`}
                >
                  {lang === 'fr' ? 'Entraînement vocal en direct' : 'Live Voice Practice'}
                </button>
                <button
                  type="button"
                  onClick={() => setInterviewMode('simulator')}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                    interviewMode === 'simulator'
                      ? 'bg-jf-blue text-white shadow-xs'
                      : 'text-slate-600 hover:text-jf-navy'
                  }`}
                >
                  {lang === 'fr' ? 'Simulateur écrit interactif' : 'Interactive Text Simulator'}
                </button>
                <button
                  type="button"
                  onClick={() => setInterviewMode('brief')}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                    interviewMode === 'brief'
                      ? 'bg-jf-blue text-white shadow-xs'
                      : 'text-slate-600 hover:text-jf-navy'
                  }`}
                >
                  {lang === 'fr' ? 'Dossier de préparation complet' : 'Structured Prep Brief'}
                </button>
              </div>
            </div>

            {applications.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-500">
                  {lang === 'fr' ? 'Pré-remplir depuis une candidature :' : 'Pre-fill from tracked application:'}
                </span>
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const selected = applications.find((a) => a.id === e.target.value);
                    if (!selected) return;
                    setIntRole(selected.role);
                    setIntCompany(selected.company);
                    if (selected.notes) setIntDetails(selected.notes);
                  }}
                  className="px-3 py-1.5 text-xs bg-jf-ice border border-jf-border rounded-lg text-jf-navy"
                >
                  <option value="">
                    {lang === 'fr' ? '— Choisir une candidature (optionnel) —' : '— Choose an application (optional) —'}
                  </option>
                  {applications.slice(0, 20).map((app) => (
                    <option key={app.id} value={app.id}>
                      {app.role} · {app.company}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-600">
                  {lang === 'fr' ? 'Poste visé *' : 'Target Role *'}
                </span>
                <input
                  type="text"
                  value={intRole}
                  onChange={(e) => setIntRole(e.target.value)}
                  placeholder={lang === 'fr' ? 'ex. Chef de projet, Développeur Full-Stack…' : 'e.g. Product Manager, Full-Stack Developer…'}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-600">
                  {lang === 'fr' ? 'Entreprise visée (optionnel)' : 'Target Company (optional)'}
                </span>
                <input
                  type="text"
                  value={intCompany}
                  onChange={(e) => setIntCompany(e.target.value)}
                  placeholder={lang === 'fr' ? 'Optionnel — laisser vide pour un entretien général' : 'Optional — leave blank for general practice'}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">
                {lang === 'fr' ? 'Contexte ou description du poste (optionnel)' : 'Role Context or Job Description (optional)'}
              </span>
              <textarea
                rows={2}
                value={intDetails}
                onChange={(e) => setIntDetails(e.target.value)}
                placeholder={lang === 'fr' ? 'Collez les missions clés ou compétences attendues pour des questions encore plus ciblées…' : 'Paste key responsibilities or requirements for more tailored questions…'}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </label>

            {interviewMode !== 'voice' && (
              <div className="flex justify-end gap-2">
                {interviewMode === 'simulator' ? (
                  <button
                    type="button"
                    onClick={handleStartSimulation}
                    disabled={intLoading}
                    className="px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg inline-flex items-center gap-2"
                  >
                    {intLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : simMessages.length > 0 ? (
                      <RotateCcw className="w-4 h-4" />
                    ) : (
                      <Play className="w-4 h-4" />
                    )}
                    <span>
                      {simMessages.length > 0
                        ? lang === 'fr'
                          ? 'Redémarrer la simulation'
                          : 'Restart Simulation'
                        : lang === 'fr'
                          ? 'Démarrer la simulation d’entretien'
                          : 'Start Interactive Simulation'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleRunInterviewPrep}
                    disabled={intLoading}
                    className="px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg inline-flex items-center gap-2"
                  >
                    {intLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>
                      {lang === 'fr' ? 'Générer le dossier de préparation' : 'Generate Prep Brief'}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>

          {interviewMode === 'voice' && (
            <LiveVoiceCoach
              lang={lang}
              profile={profile}
              role={intRole}
              company={intCompany}
              details={effectiveInterviewDetails}
              onGenerateReport={(voiceTranscript, behavioralMetrics) =>
                handleGenerateFinalReport(voiceTranscript, behavioralMetrics)
              }
              reportGenerating={reportGenerating}
            />
          )}

          {intError && (
            <div role="alert" className="p-4 bg-jf-soft/75 border border-jf-dark/30 rounded-lg text-sm font-medium text-jf-navy">
              {intError}
            </div>
          )}

          {/* INTERACTIVE SIMULATOR CONVERSATION */}
          {interviewMode === 'simulator' && simMessages.length > 0 && (
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div className="space-y-4">
                {simMessages.map((msg, idx) => (
                  <div key={idx} className="space-y-2">
                    <div
                      className={`p-4 rounded-lg border ${
                        msg.speaker === 'interviewer'
                          ? 'bg-slate-50 border-slate-200'
                          : 'bg-blue-50/50 border-blue-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs mb-1">
                        <span className="font-semibold text-slate-800">
                          {msg.speaker === 'interviewer'
                            ? `JOBFOUNDS — ${lang === 'fr' ? 'Coach d’entretien' : 'Interview Coach'}`
                            : profile.fullName}
                        </span>
                        {msg.category && (
                          <span className="text-slate-500">{msg.category}</span>
                        )}
                      </div>
                      <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-line">
                        {msg.text}
                      </p>
                    </div>

                    {msg.feedback && (
                      <div className="ml-0 sm:ml-6 p-4 bg-jf-ice border border-jf-sky/70 rounded-lg space-y-2.5 text-xs">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums">
                          <span className="font-semibold text-jf-blue">
                            {lang === 'fr' ? 'Score' : 'Score'}: {msg.feedback.overallScore}/100
                          </span>
                          <span className="text-jf-dark">
                            {lang === 'fr' ? 'Clarté' : 'Clarity'}: {msg.feedback.clarity}%
                          </span>
                          <span className="text-jf-dark">
                            STAR: {msg.feedback.starStructure}%
                          </span>
                          <span className="text-jf-dark">
                            {lang === 'fr' ? 'Pertinence' : 'Relevance'}: {msg.feedback.relevance}%
                          </span>
                        </div>
                        <p className="text-jf-blue">
                          <strong>{lang === 'fr' ? 'Point fort : ' : 'Strength: '}</strong>
                          <span className="text-jf-navy">{msg.feedback.strength}</span>
                        </p>
                        <p className="text-jf-dark">
                          <strong>{lang === 'fr' ? 'Axe d’amélioration : ' : 'Improvement: '}</strong>
                          <span className="text-slate-700">{msg.feedback.improvement}</span>
                        </p>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {simComplete && simSummary ? (
                <div className="p-5 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-900">
                      {lang === 'fr' ? 'Débriefing final de la simulation' : 'Final Simulation Debrief'}
                    </div>
                    {!finalSessionReport && (
                      <button
                        type="button"
                        onClick={() => void handleGenerateFinalReport()}
                        disabled={reportGenerating}
                        className="px-3.5 py-1.5 text-xs font-semibold text-white bg-jf-navy hover:bg-jf-dark disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {reportGenerating ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <FileCheck2 className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {lang === 'fr'
                            ? 'Générer le bilan détaillé & plan d’action'
                            : 'Generate Full Scorecard & Prep Plan'}
                        </span>
                      </button>
                    )}
                  </div>
                  <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                    {simSummary}
                  </p>
                </div>
              ) : (
                <form onSubmit={handleSubmitSimAnswer} className="space-y-3 pt-2 border-t border-slate-100">
                  <textarea
                    rows={3}
                    value={simInput}
                    onChange={(e) => setSimInput(e.target.value)}
                    placeholder={
                      lang === 'fr'
                        ? 'Rédigez votre réponse en structurant Situation, Tâche, Action, Résultat (STAR)…'
                        : 'Write your interview response using Situation, Task, Action, Result (STAR)…'
                    }
                    className="w-full p-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => void handleGenerateFinalReport()}
                      disabled={
                        reportGenerating ||
                        intLoading ||
                        simMessages.filter((m) => m.speaker === 'candidate').length === 0
                      }
                      className="px-4 py-2 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border hover:bg-jf-soft disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {reportGenerating ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileCheck2 className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {lang === 'fr'
                          ? 'Terminer & générer le bilan complet'
                          : 'Finish & Generate Full Report'}
                      </span>
                    </button>
                    <button
                      type="submit"
                      disabled={intLoading || !simInput.trim()}
                      className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {intLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      <span>{lang === 'fr' ? 'Soumettre et évaluer' : 'Submit & Evaluate'}</span>
                    </button>
                  </div>
                </form>
              )}
            </section>
          )}

          {/* FINAL STRUCTURED EVALUATION REPORT SCORECARD */}
          {finalSessionReport && (
            <section className="bg-white border border-jf-border rounded-xl p-6 sm:p-8 space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-jf-border">
                <div className="space-y-1">
                  <div className="text-xs font-bold uppercase tracking-wider text-jf-blue">
                    {lang === 'fr' ? 'Bilan complet de simulation' : 'Complete Interview Evaluation Report'}
                  </div>
                  <h2 className="font-display text-xl font-bold text-jf-navy">
                    {finalSessionReport.roleTitle}
                    {finalSessionReport.companyName ? ` — ${finalSessionReport.companyName}` : ''}
                  </h2>
                  <p className="text-sm text-slate-600 leading-relaxed max-w-3xl">
                    {finalSessionReport.report.executiveSummary}
                  </p>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-center w-full lg:w-auto">
                  <div className="px-3 py-2.5 rounded-lg bg-jf-ice border border-jf-border">
                    <div className="text-[11px] text-slate-500">{lang === 'fr' ? 'Score global' : 'Overall'}</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-jf-blue">
                      {finalSessionReport.overallScore}/100
                    </div>
                  </div>
                  <div className="px-3 py-2.5 rounded-lg bg-jf-ice border border-jf-border">
                    <div className="text-[11px] text-slate-500">{lang === 'fr' ? 'Qualité' : 'Quality'}</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-jf-navy">
                      {finalSessionReport.report.answerQualityScore ?? finalSessionReport.overallScore}%
                    </div>
                  </div>
                  <div className="px-3 py-2.5 rounded-lg bg-jf-ice border border-jf-border">
                    <div className="text-[11px] text-slate-500">{lang === 'fr' ? 'Pertinence' : 'Relevance'}</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-jf-navy">
                      {finalSessionReport.relevanceScore}%
                    </div>
                  </div>
                  <div className="px-3 py-2.5 rounded-lg bg-jf-ice border border-jf-border">
                    <div className="text-[11px] text-slate-500">{lang === 'fr' ? 'Oral' : 'Oral'}</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-jf-navy">
                      {finalSessionReport.report.oralCommunicationScore ?? finalSessionReport.clarityScore}%
                    </div>
                  </div>
                  <div className="px-3 py-2.5 rounded-lg bg-jf-ice border border-jf-border">
                    <div className="text-[11px] text-slate-500">{lang === 'fr' ? 'Clarté / STAR' : 'Clarity / STAR'}</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-jf-navy">
                      {finalSessionReport.starScore}%
                    </div>
                  </div>
                  <div className="px-3 py-2.5 rounded-lg bg-jf-ice border border-jf-border">
                    <div className="text-[11px] text-slate-500">{lang === 'fr' ? 'Fluidité' : 'Fluency'}</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-jf-navy">
                      {finalSessionReport.report.hesitationManagementScore ?? finalSessionReport.clarityScore}%
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm">
                <div className="p-4 rounded-xl bg-emerald-50/50 border border-emerald-200/80 space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                    {lang === 'fr' ? 'Points forts' : 'Key Strengths'}
                  </h3>
                  <ul className="space-y-1.5 text-slate-800 text-xs leading-relaxed">
                    {finalSessionReport.report.strengths.map((s, i) => (
                      <li key={i}>• {s}</li>
                    ))}
                  </ul>
                </div>
                <div className="p-4 rounded-xl bg-amber-50/60 border border-amber-200/80 space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-amber-900">
                    {lang === 'fr' ? 'Points à améliorer' : 'Areas to Improve'}
                  </h3>
                  <ul className="space-y-1.5 text-slate-800 text-xs leading-relaxed">
                    {finalSessionReport.report.weaknesses.map((w, i) => (
                      <li key={i}>• {w}</li>
                    ))}
                  </ul>
                </div>
              </div>

              {finalSessionReport.report.answersToImprove.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-jf-navy">
                    {lang === 'fr'
                      ? 'Exemples de réponses améliorées'
                      : 'Improved Sample Answers'}
                  </h3>
                  <div className="space-y-3">
                    {finalSessionReport.report.answersToImprove.map((item, idx) => (
                      <div
                        key={idx}
                        className="p-4 rounded-xl bg-jf-ice/60 border border-jf-border space-y-2 text-xs"
                      >
                        <div className="font-semibold text-jf-navy">{item.question}</div>
                        <p className="text-slate-600">
                          <strong className="text-slate-800">
                            {lang === 'fr' ? 'Axe identifié : ' : 'Issue: '}
                          </strong>
                          {item.issue}
                        </p>
                        <p className="text-jf-navy bg-white border border-jf-border rounded-lg p-3 leading-relaxed">
                          <strong className="text-jf-blue block mb-1">
                            {lang === 'fr' ? 'Exemple de réponse améliorée :' : 'Improved Answer Example:'}
                          </strong>
                          {item.betterPhrasing}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Recommended Practice Exercises */}
              {finalSessionReport.report.practiceExercises &&
                finalSessionReport.report.practiceExercises.length > 0 && (
                  <div className="space-y-3 pt-4 border-t border-jf-border">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-jf-navy">
                      {lang === 'fr'
                        ? 'Exercices recommandés pour progresser'
                        : 'Recommended Practice Exercises'}
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                      {finalSessionReport.report.practiceExercises.map((ex, idx) => (
                        <div
                          key={idx}
                          className="p-3.5 rounded-xl bg-jf-ice/70 border border-jf-border space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-jf-navy">{ex.title}</span>
                            <span className="font-mono tabular-nums text-[11px] text-jf-blue shrink-0">
                              {ex.duration}
                            </span>
                          </div>
                          <p className="text-slate-700 leading-relaxed">{ex.instructions}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Optional Consented Behavioral Indicators Section (Strict Non-Diagnostic Framing) */}
              {finalSessionReport.report.behavioralInsights?.consentGranted && (
                <div className="p-4 sm:p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-bold uppercase tracking-wider text-jf-navy flex items-center gap-1.5">
                      <Info className="w-4 h-4 text-jf-blue" />
                      <span>
                        {lang === 'fr'
                          ? 'Indices comportementaux observés (section facultative)'
                          : 'Observed Behavioral Indicators (Optional Section)'}
                      </span>
                    </h3>
                  </div>

                  <p className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 leading-relaxed">
                    {finalSessionReport.report.behavioralInsights.disclaimer}
                  </p>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
                    <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                      <div className="text-[11px] font-sans text-slate-500">
                        {lang === 'fr' ? 'Débit estimé' : 'Est. Pace'}
                      </div>
                      <div className="text-sm font-bold text-jf-navy">
                        {finalSessionReport.report.behavioralInsights.wordsPerMinute}{' '}
                        {lang === 'fr' ? 'mots/min' : 'wpm'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                      <div className="text-[11px] font-sans text-slate-500">
                        {lang === 'fr' ? 'Hésitations' : 'Fillers'}
                      </div>
                      <div className="text-sm font-bold text-jf-navy">
                        {finalSessionReport.report.behavioralInsights.hesitationCount}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                      <div className="text-[11px] font-sans text-slate-500">
                        {lang === 'fr' ? 'Pauses longues' : 'Long Pauses'}
                      </div>
                      <div className="text-sm font-bold text-jf-navy">
                        {finalSessionReport.report.behavioralInsights.longPauseCount}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                      <div className="text-[11px] font-sans text-slate-500">
                        {lang === 'fr' ? 'Stabilité vocale' : 'Vocal Stability'}
                      </div>
                      <div className="text-sm font-bold font-sans text-jf-navy">
                        {finalSessionReport.report.behavioralInsights.vocalEnergyStability === 'stable'
                          ? lang === 'fr'
                            ? 'Plutôt stable'
                            : 'Mostly steady'
                          : finalSessionReport.report.behavioralInsights.vocalEnergyStability === 'variable'
                            ? lang === 'fr'
                              ? 'Variations notables'
                              : 'Notable variations'
                            : lang === 'fr'
                              ? 'Données limitées'
                              : 'Limited data'}
                      </div>
                    </div>
                  </div>

                  {finalSessionReport.report.behavioralInsights.gazeNote && (
                    <p className="text-slate-700">
                      <strong className="text-jf-navy">
                        {lang === 'fr' ? 'Repère cadrage / regard : ' : 'Framing / gaze cue: '}
                      </strong>
                      {finalSessionReport.report.behavioralInsights.gazeNote}
                    </p>
                  )}
                  {finalSessionReport.report.behavioralInsights.postureNote && (
                    <p className="text-slate-700">
                      <strong className="text-jf-navy">
                        {lang === 'fr' ? 'Repère posture : ' : 'Posture cue: '}
                      </strong>
                      {finalSessionReport.report.behavioralInsights.postureNote}
                    </p>
                  )}

                  {finalSessionReport.report.behavioralInsights.observations.length > 0 && (
                    <ul className="space-y-1 text-slate-700 leading-relaxed">
                      {finalSessionReport.report.behavioralInsights.observations.map((obs, idx) => (
                        <li key={idx}>• {obs}</li>
                      ))}
                    </ul>
                  )}

                  {finalSessionReport.report.behavioralInsights.exercises.length > 0 && (
                    <div className="pt-2 border-t border-slate-200 space-y-1">
                      <div className="font-semibold text-jf-navy">
                        {lang === 'fr' ? 'Conseils d’aisance orale :' : 'Delivery comfort drills:'}
                      </div>
                      <ul className="space-y-1 text-slate-700 leading-relaxed">
                        {finalSessionReport.report.behavioralInsights.exercises.map((ex, idx) => (
                          <li key={idx}>• {ex}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Optional Consented Vigilance Indicators Section (Strictly Non-Accusatory) */}
              {finalSessionReport.report.vigilanceIndicators?.consentGranted && (
                <div className="p-4 sm:p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
                  <h3 className="font-bold uppercase tracking-wider text-jf-navy flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-jf-blue" />
                    <span>
                      {lang === 'fr'
                        ? 'Indicateurs de vigilance de session (non accusatoires)'
                        : 'Session Vigilance Indicators (Non-Accusatory)'}
                    </span>
                  </h3>
                  <p className="p-3 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 leading-relaxed">
                    {finalSessionReport.report.vigilanceIndicators.disclaimer}
                  </p>
                  <div className="grid grid-cols-3 gap-2.5 font-mono tabular-nums">
                    <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                      <div className="text-[11px] font-sans text-slate-500">
                        {lang === 'fr' ? 'Changements d’onglet' : 'Tab Switches'}
                      </div>
                      <div className="text-sm font-bold text-jf-navy">
                        {finalSessionReport.report.vigilanceIndicators.tabSwitchCount}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                      <div className="text-[11px] font-sans text-slate-500">
                        {lang === 'fr' ? 'Pertes de focus' : 'Focus Losses'}
                      </div>
                      <div className="text-sm font-bold text-jf-navy">
                        {finalSessionReport.report.vigilanceIndicators.windowBlurCount}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                      <div className="text-[11px] font-sans text-slate-500">
                        {lang === 'fr' ? 'Copier-coller' : 'Paste Events'}
                      </div>
                      <div className="text-sm font-bold text-jf-navy">
                        {finalSessionReport.report.vigilanceIndicators.pasteEventCount}
                      </div>
                    </div>
                  </div>
                  {finalSessionReport.report.vigilanceIndicators.notes.length > 0 && (
                    <ul className="space-y-1 text-slate-700 leading-relaxed">
                      {finalSessionReport.report.vigilanceIndicators.notes.map((n, idx) => (
                        <li key={idx}>• {n}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-jf-border text-xs">
                <div className="space-y-2">
                  <h3 className="font-bold uppercase tracking-wider text-jf-navy">
                    {lang === 'fr' ? 'Recommandations personnalisées' : 'Personalized Recommendations'}
                  </h3>
                  <ul className="space-y-1.5 text-slate-700 leading-relaxed">
                    {finalSessionReport.report.recommendations.map((rec, i) => (
                      <li key={i}>• {rec}</li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-2">
                  <h3 className="font-bold uppercase tracking-wider text-jf-navy">
                    {lang === 'fr' ? 'Plan de préparation avant l’entretien' : 'Preparation Plan'}
                  </h3>
                  <div className="space-y-2">
                    {finalSessionReport.report.preparationPlan.map((step, i) => (
                      <div key={i} className="p-2.5 rounded-lg bg-jf-ice border border-jf-border">
                        <div className="font-semibold text-jf-navy">
                          {step.step} · {step.focus}
                        </div>
                        <div className="text-slate-700 mt-0.5">{step.action}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* REAL PERSISTED INTERVIEW PROGRESS HISTORY ("Mes entretiens") */}
          {signedIn && (
            <section className="bg-white border border-jf-border rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-bold text-jf-navy">
                    {lang === 'fr'
                      ? 'Mes entretiens — Historique & progression'
                      : 'My Interviews — Training Progress History'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {lang === 'fr'
                      ? 'Vos rapports réels sauvegardés pour suivre votre progression. Vous pouvez consulter ou supprimer chaque session à tout moment.'
                      : 'Your saved evaluation reports to track improvement over time. View or delete any session at any time.'}
                  </p>
                </div>
                {interviewHistory.length >= 2 && (
                  <span className="text-xs font-semibold font-mono tabular-nums text-jf-blue">
                    {(() => {
                      const delta =
                        interviewHistory[0].overallScore -
                        interviewHistory[interviewHistory.length - 1].overallScore;
                      return `${delta >= 0 ? '+' : ''}${delta} pts ${lang === 'fr' ? 'depuis le 1er essai' : 'since first session'}`;
                    })()}
                  </span>
                )}
              </div>

              {historyLoading ? (
                <div className="text-xs text-slate-500 flex items-center gap-2 py-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{lang === 'fr' ? 'Chargement de votre historique…' : 'Loading history…'}</span>
                </div>
              ) : interviewHistory.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {lang === 'fr'
                    ? 'Aucune simulation terminée enregistrée pour le moment. Terminez une simulation interactive pour générer votre premier bilan.'
                    : 'No completed simulations saved yet. Finish an interactive simulation to save your first evaluation scorecard.'}
                </p>
              ) : (
                <div className="divide-y divide-jf-border">
                  {interviewHistory.slice(0, 15).map((sess) => (
                    <div
                      key={sess.id}
                      className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-jf-navy truncate">
                          {sess.roleTitle}
                          {sess.companyName ? ` · ${sess.companyName}` : ''}
                        </div>
                        <div className="text-slate-500 font-mono tabular-nums mt-0.5">
                          {sess.createdAt.slice(0, 10)} · {sess.questionsAnswered}{' '}
                          {lang === 'fr' ? 'réponse(s)' : 'answer(s)'} · STAR {sess.starScore}%
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="font-mono font-bold tabular-nums text-sm text-jf-blue">
                          {sess.overallScore}/100
                        </span>
                        <button
                          type="button"
                          onClick={() => setFinalSessionReport(sess)}
                          className="px-3 py-1.5 rounded-lg bg-jf-ice border border-jf-border text-jf-navy font-medium hover:bg-jf-soft cursor-pointer"
                        >
                          {lang === 'fr' ? 'Voir le rapport' : 'View Report'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteInterviewSession(sess.id)}
                          title={lang === 'fr' ? 'Supprimer cette session' : 'Delete this session'}
                          className="p-1.5 rounded-lg border border-jf-border text-slate-500 hover:text-rose-600 hover:border-rose-200 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* STRUCTURED PREP BRIEF */}
          {interviewMode === 'brief' && intReport && !intLoading && (
            <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
              <div className="pb-4 border-b border-slate-200 space-y-1.5">
                <h2 className="font-display text-xl font-semibold text-slate-900">
                  {intCompany} — {intRole}
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">{intReport.roleBrief}</p>
              </div>

              <div className="divide-y divide-slate-200">
                {intReport.questions.map((q, idx) => (
                  <div key={idx} className="py-4 space-y-1.5">
                    <div className="text-xs font-semibold text-blue-700">{q.category}</div>
                    <h3 className="text-sm font-semibold text-slate-900">{q.question}</h3>
                    <p className="text-xs text-slate-500">{q.whyAsked}</p>
                    <p className="text-xs text-slate-700 leading-relaxed pt-1">
                      <span className="font-semibold text-slate-900">
                        {lang === 'fr' ? 'Structure STAR : ' : 'STAR Guidance: '}
                      </span>
                      {q.starGuidance}
                    </p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-slate-200 text-xs">
                <div className="space-y-2">
                  <h3 className="font-semibold text-slate-900">
                    {lang === 'fr' ? 'Questions pertinentes à poser au recruteur' : 'Questions to Ask the Recruiter'}
                  </h3>
                  <ul className="space-y-1.5 text-slate-700">
                    {intReport.questionsForRecruiter.map((q, i) => (
                      <li key={i}>• {q}</li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-2">
                  <h3 className="font-semibold text-slate-900">
                    {lang === 'fr' ? 'Checklist avant l’entretien' : 'Pre-Interview Checklist'}
                  </h3>
                  <ul className="space-y-1.5 text-slate-700">
                    {intReport.preparationChecklist.map((c, i) => (
                      <li key={i}>• {c}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </section>
          )}
        </div>
      )}

      {/* SUB-TAB 3: GLOBAL SALARY, VISA & WORK PERMIT INTELLIGENCE */}
      {subTab === 'mobility' && (
        <div className="space-y-6">
          <form
            onSubmit={handleRunMobilityIntel}
            className="bg-white border border-jf-border rounded-xl p-6 space-y-5"
          >
            {/* Quick-fill from existing applications or popular destinations */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-jf-border/80">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-slate-500 mr-1">
                  {L(lang, 'Destinations populaires :', 'Popular destinations:')}
                </span>
                {POPULAR_DESTINATIONS.map((dest) => {
                  const isActive =
                    mobCountry.trim().toLowerCase() === dest.country.toLowerCase();
                  return (
                    <button
                      key={dest.country}
                      type="button"
                      onClick={() => {
                        setMobCountry(dest.country);
                        setMobCity(dest.city);
                        setMobError(null);
                      }}
                      className={`px-2.5 py-1 text-xs rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                        isActive
                          ? 'bg-jf-navy text-white border-jf-navy font-medium'
                          : 'bg-jf-ice text-jf-dark border-jf-border hover:bg-jf-soft'
                      }`}
                    >
                      {lang === 'fr' ? dest.labelFr : dest.labelEn}
                    </button>
                  );
                })}
              </div>

              {applications.length > 0 && (
                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-500 whitespace-nowrap">
                    {L(lang, 'Depuis mes candidatures :', 'From my applications:')}
                  </label>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const picked = applications.find((a) => a.id === e.target.value);
                      if (!picked) return;
                      setMobRole(picked.role);
                      const locParts = (picked.location || '').split(',').map((s) => s.trim()).filter(Boolean);
                      if (locParts.length >= 2) {
                        setMobCity(locParts[0]);
                        setMobCountry(locParts[locParts.length - 1]);
                      } else if (locParts.length === 1) {
                        setMobCountry(locParts[0]);
                      }
                      setMobError(null);
                    }}
                    className="px-2.5 py-1.5 text-xs bg-white border border-jf-border rounded-lg text-jf-navy max-w-[220px]"
                  >
                    <option value="">
                      {L(lang, 'Choisir une candidature…', 'Pick an application…')}
                    </option>
                    {applications.slice(0, 15).map((app) => (
                      <option key={app.id} value={app.id}>
                        {app.role} — {app.company}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">
                  {lang === 'fr' ? 'Métier / Poste *' : 'Target Role *'}
                </span>
                <input
                  type="text"
                  required
                  value={mobRole}
                  onChange={(e) => {
                    setMobRole(e.target.value);
                    if (mobError) setMobError(null);
                  }}
                  placeholder={L(
                    lang,
                    'ex. Développeur, Comptable, Infirmier…',
                    'e.g. Software Engineer, Nurse, Analyst…'
                  )}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-jf-blue"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">
                  {lang === 'fr' ? 'Niveau / Expérience' : 'Experience'}
                </span>
                <input
                  type="text"
                  value={mobExp}
                  onChange={(e) => setMobExp(e.target.value)}
                  placeholder={L(lang, 'ex. Junior, 3 ans, Senior', 'e.g. Junior, 3 yrs, Senior')}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-jf-blue"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">
                  {lang === 'fr' ? 'Pays de destination *' : 'Destination Country *'}
                </span>
                <input
                  type="text"
                  required
                  value={mobCountry}
                  onChange={(e) => {
                    setMobCountry(e.target.value);
                    if (mobError) setMobError(null);
                  }}
                  placeholder={L(lang, 'ex. Canada, France, Suisse…', 'e.g. Canada, France, Switzerland…')}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-jf-blue"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">
                  {lang === 'fr' ? 'Ville (optionnel)' : 'City (optional)'}
                </span>
                <input
                  type="text"
                  value={mobCity}
                  onChange={(e) => setMobCity(e.target.value)}
                  placeholder={L(lang, 'ex. Montréal, Paris, Zurich', 'e.g. Montreal, Paris, Zurich')}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-jf-blue"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">
                  {lang === 'fr' ? 'Pays d’origine / citoyenneté' : 'Origin / Citizenship'}
                </span>
                <input
                  type="text"
                  value={mobOrigin}
                  onChange={(e) => setMobOrigin(e.target.value)}
                  placeholder={L(lang, 'ex. Haïti, France, Sénégal…', 'e.g. Haiti, France, Senegal…')}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-jf-blue"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-xs text-slate-500">
                {L(
                  lang,
                  'Estime les salaires bruts/nets, la fiscalité, le coût de la vie et les visas de travail officiels.',
                  'Estimates gross/net salaries, taxation, cost of living, and official work visa pathways.'
                )}
              </p>
              <button
                type="submit"
                disabled={mobLoading}
                className="px-5 py-2.5 text-sm font-medium text-white bg-jf-blue hover:bg-jf-blue-hover disabled:opacity-50 rounded-lg inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                {mobLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe2 className="w-4 h-4" />}
                <span>
                  {mobLoading
                    ? L(lang, 'Analyse en cours…', 'Analyzing…')
                    : L(
                        lang,
                        'Analyser salaires & permis de travail',
                        'Lookup Salaries & Work Permits'
                      )}
                </span>
              </button>
            </div>
          </form>

          {mobError && (
            <div
              role="alert"
              className="p-4 bg-jf-soft/75 border border-jf-dark/30 rounded-xl text-sm font-medium text-jf-navy flex flex-wrap items-center justify-between gap-3"
            >
              <span>{mobError}</span>
              {mobNeedsUpgrade && onUpgradePlan && (
                <button
                  type="button"
                  onClick={onUpgradePlan}
                  className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-jf-navy text-white hover:bg-jf-dark inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Crown className="w-3.5 h-3.5 text-jf-sky" />
                  <span>{L(lang, 'Voir les forfaits', 'View Plans')}</span>
                </button>
              )}
            </div>
          )}

          {mobLoading && (
            <section className="bg-white border border-jf-border rounded-xl p-6 sm:p-8 space-y-6 animate-pulse">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 pb-6 border-b border-jf-border">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="space-y-2">
                    <div className="h-3 w-20 bg-slate-200 rounded" />
                    <div className="h-6 w-28 bg-slate-200 rounded" />
                  </div>
                ))}
              </div>
              <div className="h-44 w-full bg-slate-100 rounded-xl" />
              <div className="space-y-2.5">
                <div className="h-4 w-56 bg-slate-200 rounded" />
                <div className="h-3 w-full bg-slate-100 rounded" />
                <div className="h-3 w-5/6 bg-slate-100 rounded" />
              </div>
            </section>
          )}

          {mobReport && !mobLoading && (
            <section className="bg-white border border-jf-border rounded-xl p-6 sm:p-8 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-jf-border">
                <div>
                  <h2 className="font-display text-lg font-semibold text-jf-navy">
                    {mobRole} — {[mobCity, mobCountry].filter(Boolean).join(', ')}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {L(lang, 'Devise de référence', 'Reference currency')} :{' '}
                    <span className="font-mono font-semibold text-jf-navy">{mobReport.currency}</span>
                    {mobExp ? ` · ${mobExp}` : ''}
                    {mobOrigin ? ` · ${L(lang, 'Origine', 'Origin')}: ${mobOrigin}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyMobilityReport()}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-jf-border bg-jf-ice hover:bg-jf-soft text-jf-navy inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {mobCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>
                    {mobCopied
                      ? L(lang, 'Rapport copié', 'Report Copied')
                      : L(lang, 'Copier le rapport', 'Copy Report')}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 pb-6 border-b border-jf-border">
                <div>
                  <div className="text-xs text-slate-500">25e percentile</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-jf-navy">
                    {mobReport.salaryBands?.p25 || '—'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">{L(lang, 'Médiane marché', 'Market Median')}</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-jf-blue">
                    {mobReport.salaryBands?.median || '—'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">75e percentile</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-jf-navy">
                    {mobReport.salaryBands?.p75 || '—'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Lead / Executive</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-jf-navy">
                    {mobReport.salaryBands?.executive || '—'}
                  </div>
                </div>
              </div>

              {(mobReport.estimatedNetMonthly ||
                mobReport.effectiveTaxRate ||
                mobReport.costOfLivingMonthly) && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pb-6 border-b border-jf-border">
                  {mobReport.estimatedNetMonthly && (
                    <div className="p-4 rounded-xl bg-jf-ice/60 border border-jf-border">
                      <div className="text-xs text-slate-500">
                        {L(lang, 'Net mensuel estimé', 'Estimated Monthly Net')}
                      </div>
                      <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-jf-navy">
                        {mobReport.estimatedNetMonthly}
                      </div>
                    </div>
                  )}
                  {mobReport.effectiveTaxRate && (
                    <div className="p-4 rounded-xl bg-jf-ice/60 border border-jf-border">
                      <div className="text-xs text-slate-500">
                        {L(lang, 'Fiscalité & charges estimées', 'Estimated Tax & Contributions')}
                      </div>
                      <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-jf-navy">
                        {mobReport.effectiveTaxRate}
                      </div>
                    </div>
                  )}
                  {mobReport.costOfLivingMonthly && (
                    <div className="p-4 rounded-xl bg-jf-ice/60 border border-jf-border">
                      <div className="text-xs text-slate-500">
                        {L(lang, 'Coût de la vie mensuel estimé', 'Estimated Monthly Cost of Living')}
                      </div>
                      <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-jf-navy">
                        {mobReport.costOfLivingMonthly}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {salaryChartData.length > 0 && (
                <div className="p-4 bg-jf-ice/70 border border-jf-border rounded-xl space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-2 text-xs font-semibold text-jf-navy">
                      <BarChart3 className="w-4 h-4 text-jf-blue" />
                      <span>
                        {L(
                          lang,
                          'Courbe de rémunération estimée',
                          'Compensation Band Visualization'
                        )}{' '}
                        ({mobReport.currency})
                      </span>
                    </div>
                    <span className="font-mono text-xs text-slate-500">
                      {mobCity || mobCountry}
                    </span>
                  </div>
                  <div className="h-52 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={salaryChartData}
                        margin={{ top: 10, right: 16, left: 4, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#D5EBFA" vertical={false} />
                        <XAxis
                          dataKey="band"
                          tick={{ fontSize: 12, fill: '#06132F' }}
                          axisLine={{ stroke: '#D5EBFA' }}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fontSize: 11, fill: '#475569' }}
                          axisLine={false}
                          tickLine={false}
                          tickFormatter={(v) =>
                            v >= 1000 ? `${Math.round(Number(v) / 1000)}k` : String(v)
                          }
                        />
                        <Tooltip
                          formatter={(_val, _name, item) => [
                            item?.payload?.raw || _val,
                            mobReport.currency,
                          ]}
                          contentStyle={{
                            backgroundColor: '#06132F',
                            border: '1px solid #102B52',
                            borderRadius: '8px',
                            color: '#FFFFFF',
                            fontSize: '12px',
                          }}
                          cursor={{ fill: '#D5EBFA', opacity: 0.35 }}
                        />
                        <Bar dataKey="amount" radius={[6, 6, 0, 0]} maxBarSize={56}>
                          {salaryChartData.map((entry, idx) => (
                            <Cell key={idx} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-jf-navy">
                  {L(lang, 'Contexte marché & fiscalité locale', 'Market & Cost Context')}
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">{mobReport.marketContext}</p>
              </div>

              {(mobReport.visaPathways || []).length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-jf-navy">
                    {L(lang, 'Visas & permis de travail applicables', 'Work Visa & Permit Pathways')}
                  </h3>
                  <div className="divide-y divide-jf-border border border-jf-border rounded-lg">
                    {mobReport.visaPathways.map((vp, idx) => (
                      <div key={idx} className="p-4 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-jf-navy">{vp.name}</span>
                          <span className="text-xs font-mono text-slate-600">
                            {vp.typicalTimeline} ·{' '}
                            {vp.employerSponsorshipRequired
                              ? lang === 'fr'
                                ? 'Sponsoring employeur requis'
                                : 'Employer sponsorship required'
                              : lang === 'fr'
                                ? 'Voie directe / autonome'
                                : 'Direct / self-eligible pathway'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">{vp.eligibility}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {(mobReport.requiredDocuments || []).length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold text-jf-navy">
                      {L(lang, 'Documents clés à préparer', 'Key Documents Checklist')}
                    </h3>
                    <ul className="space-y-1.5 text-xs text-slate-700">
                      {mobReport.requiredDocuments!.map((doc, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-jf-blue shrink-0 mt-0.5" />
                          <span>{doc}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {(mobReport.practicalAdvice || []).length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold text-jf-navy">
                      {L(
                        lang,
                        'Conseils pratiques de négociation & mobilité',
                        'Practical Negotiation & Relocation Tips'
                      )}
                    </h3>
                    <ul className="space-y-1.5 text-xs text-slate-700">
                      {mobReport.practicalAdvice.map((tip, i) => (
                        <li key={i}>• {tip}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {(mobReport.officialImmigrationLinks || []).length > 0 && (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <div className="text-xs font-semibold text-jf-navy">
                    {L(lang, 'Portails officiels d’immigration', 'Official Immigration Portals')}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {mobReport.officialImmigrationLinks!.map((lnk, idx) => {
                      const safeHref = safeExternalUrl(lnk.url);
                      if (!safeHref) return null;
                      return (
                        <a
                          key={idx}
                          href={safeHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 text-xs font-medium text-jf-blue bg-jf-ice hover:bg-jf-soft border border-jf-border rounded-lg inline-flex items-center gap-1.5 transition-colors"
                        >
                          <span>{lnk.title}</span>
                          <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                        </a>
                      );
                    })}
                  </div>
                </div>
              )}

              <p className="text-xs text-slate-500 pt-3 border-t border-slate-100">
                {mobReport.disclaimer}
              </p>

              {mobReport.groundingSources && mobReport.groundingSources.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                  <span className="font-medium text-jf-navy">{tr.common.groundingSources}:</span>
                  {mobReport.groundingSources.slice(0, 5).map((src) => {
                    const safeHref = safeExternalUrl(src.uri);
                    if (!safeHref) return null;
                    return (
                      <a
                        key={src.uri}
                        href={safeHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-jf-blue hover:underline inline-flex items-center gap-1"
                      >
                        <span className="truncate max-w-xs">{src.title}</span>
                        <ArrowUpRight className="w-3 h-3 shrink-0" />
                      </a>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Empty state before first analysis */}
          {!mobReport && !mobLoading && (
            <section className="bg-white border border-jf-border rounded-xl p-6 sm:p-8 space-y-4">
              <div className="max-w-2xl space-y-1.5">
                <h2 className="text-base font-semibold text-jf-navy">
                  {L(
                    lang,
                    'Préparez votre négociation salariale et votre dossier visa',
                    'Prepare Your Salary Negotiation & Work Visa Strategy'
                  )}
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {L(
                    lang,
                    'Saisissez votre métier et le pays visé ci-dessus (ou cliquez sur un exemple rapide ci-dessous) pour obtenir les fourchettes brutes/nettes, le coût de la vie, les permis de travail éligibles et les liens officiels.',
                    'Enter your target role and country above (or pick a quick scenario below) to retrieve gross/net salary bands, cost of living, eligible work permits, and official government links.'
                  )}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  {
                    role: profile.currentTitle || (lang === 'fr' ? 'Développeur Full-Stack' : 'Full-Stack Engineer'),
                    country: 'Canada',
                    city: 'Montréal',
                    exp: mobExp || (lang === 'fr' ? '3 ans' : '3 years'),
                  },
                  {
                    role: profile.currentTitle || (lang === 'fr' ? 'Chef de Projet / Product Manager' : 'Product Manager'),
                    country: 'France',
                    city: 'Paris',
                    exp: mobExp || (lang === 'fr' ? '5 ans' : '5 years'),
                  },
                  {
                    role: profile.currentTitle || (lang === 'fr' ? 'Analyste Financier / Data' : 'Data / Financial Analyst'),
                    country: 'Suisse',
                    city: 'Zurich',
                    exp: mobExp || (lang === 'fr' ? '4 ans' : '4 years'),
                  },
                ].map((preset) => (
                  <button
                    key={`${preset.country}-${preset.city}`}
                    type="button"
                    onClick={() =>
                      void runMobilityLookup({
                        role: preset.role,
                        country: preset.country,
                        city: preset.city,
                        exp: preset.exp,
                      })
                    }
                    className="p-4 rounded-xl border border-jf-border bg-jf-ice/50 hover:bg-jf-soft/60 text-left transition-colors space-y-1 cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-jf-navy">{preset.role}</div>
                    <div className="text-xs text-slate-600">
                      {preset.city}, {preset.country} · {preset.exp}
                    </div>
                    <div className="text-[11px] font-medium text-jf-blue pt-1">
                      {L(lang, 'Lancer cette analyse →', 'Run this benchmark →')}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Saved History of Recent Benchmarks */}
          {mobHistory.length > 0 && (
            <section className="bg-white border border-jf-border rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-jf-navy">
                  {L(lang, 'Analyses récentes enregistrées', 'Recent Saved Benchmarks')} ({mobHistory.length})
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setMobHistory([]);
                    try {
                      localStorage.removeItem(MOBILITY_HISTORY_STORAGE_KEY);
                    } catch {
                      // ignore
                    }
                  }}
                  className="text-xs text-slate-500 hover:text-red-600 transition-colors cursor-pointer"
                >
                  {L(lang, 'Effacer l’historique', 'Clear history')}
                </button>
              </div>
              <div className="divide-y divide-jf-border/70">
                {mobHistory.map((item) => (
                  <div
                    key={item.id}
                    className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-jf-navy truncate">
                        {item.role} — {[item.destinationCity, item.destinationCountry].filter(Boolean).join(', ')}
                      </div>
                      <div className="text-slate-500 font-mono tabular-nums mt-0.5">
                        {L(lang, 'Médiane', 'Median')}: {item.report.salaryBands?.median || '—'} ·{' '}
                        {item.createdAt.slice(0, 10)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMobRole(item.role);
                        setMobExp(item.experienceLevel);
                        setMobCountry(item.destinationCountry);
                        setMobCity(item.destinationCity);
                        setMobOrigin(item.originCountry);
                        setMobReport(item.report);
                        setMobError(null);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-jf-ice hover:bg-jf-soft border border-jf-border text-jf-navy font-medium cursor-pointer shrink-0"
                    >
                      {L(lang, 'Afficher', 'Open')}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
