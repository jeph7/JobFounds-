import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  ExternalLink,
  FileCheck2,
  FileText,
  Globe,
  Loader2,
  Lock,
  Mail,
  Paperclip,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  ApplicationAttachmentInput,
  ApplicationSubmissionChannel,
  ApplicationSubmissionRecord,
  CandidateProfile,
  CvDocument,
  HrContactRecord,
  JobAvailabilityCheck,
  Lang,
  NeedClassification,
  TrackedApplication,
} from '../types';
import {
  type AnsweredFormQuestion,
  BillingEntitlements,
  type InspectedEmployerForm,
  checkJobAvailability,
  confirmPortalApplicationSubmission,
  fetchIntelligenceContacts,
  findRecruiters,
  generateOutreach,
  inspectEmployerFormApi,
  optimizeCv,
  submitRealApplication,
} from '../utils/api';

export interface ApplicationModalTarget {
  companyId?: string;
  companyName: string;
  roleTitle: string;
  location: string;
  sector?: string;
  opportunityType: 'published_job' | 'hidden_opportunity';
  classification?: NeedClassification | '';
  officialUrl?: string;
  sourceName?: string;
  publishedDate?: string;
  applicationDeadline?: string;
  salaryRange?: string;
  description?: string;
  inferredSkills?: string[];
  signalReason?: string;
  signalEvidence?: string;
  recommendedContactName?: string;
  recommendedContactRole?: string;
  recommendedContactEmail?: string;
  recommendedContactUrl?: string;
  isEmployerDirect?: boolean;
  recruiterId?: string;
  campaignId?: string;
  campaignOpportunityId?: string;
}

interface ApplicationSubmissionModalProps {
  target: ApplicationModalTarget;
  lang: Lang;
  profile: CandidateProfile;
  cvVersions: CvDocument[];
  signedIn: boolean;
  onRequireSignIn?: () => void;
  onSaveTailoredCv?: (tailored: CvDocument) => void;
  onApplicationRecorded: (app: TrackedApplication) => void;
  onSendDirectEmployerMessage?: (params: {
    recruiterId: string;
    companyName: string;
    roleTitle: string;
    messageBody: string;
  }) => Promise<boolean>;
  entitlements?: BillingEntitlements | null;
  onUpgradePlan?: () => void;
  onClose: () => void;
}

function serializeCvToPlainText(cv: CvDocument, isFr = false): string {
  const lines: string[] = [
    cv.fullName || (isFr ? 'Candidat' : 'Candidate'),
    cv.headline || '',
    [cv.email, cv.phone, cv.location, cv.linkedin].filter(Boolean).join(' | '),
    '',
    isFr ? 'RÉSUMÉ PROFESSIONNEL' : 'PROFESSIONAL SUMMARY',
    cv.summary || '',
    '',
    isFr ? 'EXPÉRIENCES' : 'EXPERIENCE',
    ...cv.experiences.flatMap((exp) => [
      `${exp.role} — ${exp.company} (${exp.location}, ${exp.period})`,
      ...exp.highlights.map((h) => `  • ${h}`),
      '',
    ]),
    isFr ? 'FORMATION' : 'EDUCATION',
    ...cv.education.map((edu) => `${edu.degree} — ${edu.institution} (${edu.year})`),
    '',
    `${isFr ? 'COMPÉTENCES' : 'SKILLS'}: ${cv.skills.join(', ')}`,
    `${isFr ? 'LANGUES' : 'LANGUAGES'}: ${cv.languages.join(', ')}`,
  ];
  return lines.join('\n').trim();
}

function toBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fileToBase64(file: File, isFr = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () =>
      reject(new Error(isFr ? 'Impossible de lire le fichier.' : 'Unable to read file.'));
    reader.readAsDataURL(file);
  });
}

function formatBytes(bytes?: number, isFr = false): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} ${isFr ? 'o' : 'B'}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ${isFr ? 'Ko' : 'KB'}`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} ${isFr ? 'Mo' : 'MB'}`;
}

export const ApplicationSubmissionModal: React.FC<ApplicationSubmissionModalProps> = ({
  target,
  lang,
  profile,
  cvVersions,
  signedIn,
  onRequireSignIn,
  onSaveTailoredCv,
  onApplicationRecorded,
  onSendDirectEmployerMessage,
  entitlements,
  onUpgradePlan,
  onClose,
}) => {
  const isFr = lang === 'fr';
  const isHidden = target.opportunityType === 'hidden_opportunity';
  const canSubmitApplication = entitlements ? entitlements.canSearchAndApply : true;
  const canOptimizeCv = entitlements ? entitlements.canOptimizeCv : false;
  const canGenerateCoverLetter = entitlements ? entitlements.canGenerateCoverLetters : false;
  const manualQuotas = entitlements?.quotas ?? null;
  const isManualQuotaExhausted = Boolean(
    signedIn &&
      !entitlements?.isAdmin &&
      manualQuotas &&
      manualQuotas.monthlyManualLimit >= 0 &&
      manualQuotas.usedManualThisMonth >= manualQuotas.monthlyManualLimit
  );
  const [selectedCvId, setSelectedCvId] = useState<string>(cvVersions[0]?.id || '');
  const activeCv = useMemo(
    () => cvVersions.find((c) => c.id === selectedCvId) || cvVersions[0] || null,
    [cvVersions, selectedCvId]
  );

  // Availability check state
  const [availability, setAvailability] = useState<JobAvailabilityCheck | null>(null);
  const [checkingAvailability, setCheckingAvailability] = useState(false);

  // Live Employer ATS Form Inspection & Screening Question Answers
  const [inspectedForm, setInspectedForm] = useState<InspectedEmployerForm | null>(null);
  const [formAnswers, setFormAnswers] = useState<AnsweredFormQuestion[]>([]);
  const [inspectingForm, setInspectingForm] = useState(false);
  const [inspectFormError, setInspectFormError] = useState<string | null>(null);
  const [copiedFormAnswerId, setCopiedFormAnswerId] = useState<string | null>(null);

  // Verified HR contacts state
  const [hrContacts, setHrContacts] = useState<HrContactRecord[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [findingLiveContacts, setFindingLiveContacts] = useState(false);
  const [liveContactNote, setLiveContactNote] = useState('');

  // Channel & Recipient
  const defaultChannel: ApplicationSubmissionChannel =
    target.isEmployerDirect && target.recruiterId
      ? 'jobfounds_direct'
      : target.recommendedContactEmail
        ? 'resend_email'
        : target.officialUrl
          ? 'official_portal'
          : 'resend_email';

  const [channel, setChannel] = useState<ApplicationSubmissionChannel>(defaultChannel);
  const [recipientName, setRecipientName] = useState(target.recommendedContactName || '');
  const [recipientEmail, setRecipientEmail] = useState(target.recommendedContactEmail || '');

  // Tailoring & Cover Letter
  const [tailoringCv, setTailoringCv] = useState(false);
  const [tailoredSummaryNote, setTailoredSummaryNote] = useState('');
  const [generatingLetter, setGeneratingLetter] = useState(false);
  const [subject, setSubject] = useState(
    isHidden
      ? isFr
        ? `Candidature spontanée — ${target.roleTitle} (${profile.fullName || 'Candidat'})`
        : `Spontaneous Application — ${target.roleTitle} (${profile.fullName || 'Candidate'})`
      : isFr
        ? `Candidature — ${target.roleTitle} (${profile.fullName || 'Candidat'})`
        : `Application — ${target.roleTitle} (${profile.fullName || 'Candidate'})`
  );
  const [coverLetter, setCoverLetter] = useState('');
  const [linkedinNote, setLinkedinNote] = useState('');
  const [copiedLinkedin, setCopiedLinkedin] = useState(false);
  const [copiedDossier, setCopiedDossier] = useState(false);

  // Attachments
  const [attachments, setAttachments] = useState<ApplicationAttachmentInput[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  // Explicit authorization & submission
  const [explicitAuth, setExplicitAuth] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submissionResult, setSubmissionResult] = useState<{
    submission: ApplicationSubmissionRecord;
    transmitted: boolean;
    message: string;
    nextStepUrl?: string;
  } | null>(null);

  // Portal confirmation step (after candidate completes external employer ATS form)
  const [portalRefInput, setPortalRefInput] = useState('');
  const [confirmingPortal, setConfirmingPortal] = useState(false);

  // Run live availability check on mount for published jobs when signed in
  useEffect(() => {
    if (!signedIn || !target.officialUrl) return;
    let active = true;
    const runCheck = async () => {
      setCheckingAvailability(true);
      try {
        const res = await checkJobAvailability(target.officialUrl!);
        if (active) setAvailability(res.result);
      } catch {
        // user can retry manually
      } finally {
        if (active) setCheckingAvailability(false);
      }
    };
    runCheck();
    return () => {
      active = false;
    };
  }, [signedIn, target.officialUrl]);

  // Load persisted verified HR contacts for this company when companyId exists
  useEffect(() => {
    if (!signedIn || !target.companyId) return;
    let active = true;
    const loadContacts = async () => {
      setLoadingContacts(true);
      try {
        const res = await fetchIntelligenceContacts(target.companyId);
        if (!active) return;
        setHrContacts(res.contacts || []);
        const withEmail = (res.contacts || []).find((c) => c.corporateEmail);
        if (withEmail && !recipientEmail) {
          setRecipientEmail(withEmail.corporateEmail);
          setRecipientName(`${withEmail.fullName} (${withEmail.roleTitle})`);
          if (!target.isEmployerDirect) setChannel('resend_email');
        }
      } catch {
        // non-blocking
      } finally {
        if (active) setLoadingContacts(false);
      }
    };
    loadContacts();
    return () => {
      active = false;
    };
  }, [signedIn, target.companyId]);

  const handleManualAvailabilityCheck = async () => {
    if (!target.officialUrl) return;
    if (!signedIn) {
      onRequireSignIn?.();
      return;
    }
    setCheckingAvailability(true);
    try {
      const res = await checkJobAvailability(target.officialUrl);
      setAvailability(res.result);
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Vérification impossible.'
            : 'Availability check failed.'
      );
    } finally {
      setCheckingAvailability(false);
    }
  };

  const handleSearchPublicContacts = async () => {
    if (!signedIn) {
      onRequireSignIn?.();
      return;
    }
    setFindingLiveContacts(true);
    setLiveContactNote('');
    try {
      const res = await findRecruiters({
        company: target.companyName,
        department: target.roleTitle,
        country: target.location,
        lang,
      });
      const mapped: HrContactRecord[] = (res.contacts || []).map((c, idx) => {
        const channelEmailMatch = String(c.channel || '').match(
          /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i
        );
        const rawEmail = (c.corporateEmail || channelEmailMatch?.[0] || '').trim().toLowerCase();
        const publicEmail =
          rawEmail && !/@(gmail|yahoo|hotmail|outlook|live|proton)\./i.test(rawEmail)
            ? rawEmail
            : '';
        const mxOk = Boolean(c.domainMxVerified ?? (res.emailDomainStatus === 'Verified'));
        const confidence: HrContactRecord['confidenceLevel'] =
          c.confidenceLevel ||
          (c.publicUrl || (publicEmail && mxOk) ? 'probable' : 'unverified');
        return {
          id: `live_cnt_${idx}_${Date.now()}`,
          companyId: target.companyId || '',
          companyName: target.companyName,
          fullName: c.nameOrTitle,
          roleTitle: c.role,
          department: '',
          location: c.location || target.location,
          contactChannel: c.channel,
          publicUrl: c.publicUrl,
          corporateEmail: publicEmail,
          domainMxVerified: mxOk,
          confidenceLevel: confidence,
          sourceName: 'Public Web Grounding',
          sourceUrl: c.publicUrl,
          verifiedAt: new Date().toISOString(),
          adminStatus: 'pending',
          createdAt: new Date().toISOString(),
        };
      });
      if (mapped.length > 0) {
        setHrContacts((prev) => {
          const existingKeys = new Set(prev.map((x) => x.fullName.toLowerCase()));
          return [...prev, ...mapped.filter((m) => !existingKeys.has(m.fullName.toLowerCase()))];
        });
      } else {
        setLiveContactNote(
          isFr
            ? `Aucun contact RH public vérifiable trouvé pour ${target.companyName}. Ne jamais inventer d’adresse e-mail.`
            : `No verifiable public HR contact found for ${target.companyName}. Never invent an email address.`
        );
      }
    } catch (err) {
      setLiveContactNote(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Recherche de contacts publics indisponible.'
            : 'Public contact search unavailable.'
      );
    } finally {
      setFindingLiveContacts(false);
    }
  };

  const handleTailorCv = async () => {
    if (!activeCv) return;
    if (!signedIn) {
      onRequireSignIn?.();
      return;
    }
    if (!canOptimizeCv) {
      setSubmitError(
        isFr
          ? 'L’optimisation automatique du CV selon le poste est réservée au Plan Premium (29,99 $/mois).'
          : 'Automatic role-based CV tailoring is included in the Premium Plan ($29.99/month).'
      );
      return;
    }
    setTailoringCv(true);
    setTailoredSummaryNote('');
    setSubmitError(null);
    try {
      const contextText = [
        `Target role: ${target.roleTitle} at ${target.companyName} (${target.location})`,
        target.description || '',
        target.signalReason ? `Detected signal: ${target.signalReason}` : '',
        target.inferredSkills?.length
          ? `Relevant skills: ${target.inferredSkills.join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      const res = await optimizeCv({
        action: 'tailor',
        cvData: activeCv,
        targetJob: contextText,
        lang,
      });

      const tailoredCv: CvDocument = {
        ...activeCv,
        id: `cv_tailored_${Date.now()}`,
        versionName: `${activeCv.versionName} · ${isFr ? 'Adapté' : 'Tailored'} ${target.companyName}`,
        updatedAt: new Date().toISOString().slice(0, 10),
        headline: res?.headline || res?.optimizedCv?.headline || activeCv.headline,
        summary: res?.summary || res?.optimizedCv?.summary || activeCv.summary,
        skills:
          res?.skills?.length
            ? res.skills
            : res?.optimizedCv?.skills?.length
              ? res.optimizedCv.skills
              : activeCv.skills,
        experiences:
          res?.experiences?.length
            ? res.experiences
            : res?.optimizedCv?.experiences?.length
              ? res.optimizedCv.experiences
              : activeCv.experiences,
      };

      onSaveTailoredCv?.(tailoredCv);
      setSelectedCvId(tailoredCv.id);
      setTailoredSummaryNote(
        isFr
          ? `CV adapté et sauvegardé (« ${tailoredCv.versionName} »). Vous pouvez le joindre en 1 clic ci-dessous.`
          : `Tailored CV saved ("${tailoredCv.versionName}"). You can attach it in one click below.`
      );
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Adaptation du CV impossible.'
            : 'Unable to tailor CV.'
      );
    } finally {
      setTailoringCv(false);
    }
  };

  const handleGenerateCoverLetter = async () => {
    if (!signedIn) {
      onRequireSignIn?.();
      return;
    }
    if (!canGenerateCoverLetter) {
      setSubmitError(
        isFr
          ? 'La création automatique de lettres de motivation est réservée au Plan Premium (29,99 $/mois). Vous pouvez néanmoins rédiger votre message manuellement ci-dessous.'
          : 'Automatic cover letter drafting is included in the Premium Plan ($29.99/month). You can still write your message manually below.'
      );
      return;
    }
    setGeneratingLetter(true);
    setSubmitError(null);
    try {
      const draft = await generateOutreach({
        profile,
        opportunity: {
          id: target.companyId || `opp_${Date.now()}`,
          company: target.companyName,
          country: target.location || 'International',
          location: target.location || 'International',
          sector: target.sector || 'Technology',
          classification: isHidden ? 'Active Hiring Signal' : 'Confirmed Job',
          detectionReason: target.signalReason || target.roleTitle,
          signalEvidence: target.signalEvidence || target.description || '',
          potentialRoles: [target.roleTitle],
          confidenceScore: 80,
          confidenceJustification: target.sourceName || 'Verified source',
          sourceName: target.sourceName || target.companyName,
          sourceUrl: target.officialUrl || '',
          detectedDate: target.publishedDate || new Date().toISOString().slice(0, 10),
          professionalContact: {
            nameOrDepartment:
              recipientName ||
              (isFr
                ? `Équipe Recrutement ${target.companyName}`
                : `${target.companyName} Recruiting Team`),
            channel: recipientEmail || target.officialUrl || 'Official portal',
            url: target.recommendedContactUrl || target.officialUrl || '',
          },
          spontaneousOutreachAngle: isHidden
            ? `${target.signalReason || ''} ${target.signalEvidence || ''}`.trim()
            : `${target.description || ''} (${target.location})`.trim(),
        },
        lang,
      });
      setSubject(draft.emailSubject || subject);
      setCoverLetter(draft.emailBody || '');
      setLinkedinNote(draft.linkedinNote || '');
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Génération de la lettre impossible.'
            : 'Unable to generate cover letter.'
      );
    } finally {
      setGeneratingLetter(false);
    }
  };

  const handleAttachSelectedCv = () => {
    if (!activeCv) return;
    setAttachmentError(null);
    if (attachments.length >= 3) {
      setAttachmentError(
        isFr ? 'Maximum 3 pièces jointes autorisées.' : 'Maximum 3 attachments allowed.'
      );
      return;
    }
    const text = serializeCvToPlainText(activeCv, isFr);
    const safeBase = (activeCv.fullName || (isFr ? 'Candidat' : 'Candidate')).replace(
      /[^a-zA-Z0-9_-]/g,
      '_'
    );
    const filename = `CV_${safeBase}_${target.companyName.replace(/[^a-zA-Z0-9_-]/g, '_')}.txt`;
    const base64Content = toBase64Utf8(text);
    setAttachments((prev) => [
      ...prev.filter((a) => a.filename !== filename),
      {
        filename,
        contentType: 'text/plain',
        base64Content,
        sizeBytes: new TextEncoder().encode(text).length,
      },
    ]);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    setAttachmentError(null);
    if (files.length === 0) return;

    const allowed = new Set([
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/msword',
      'text/plain',
    ]);

    const next: ApplicationAttachmentInput[] = [...attachments];
    for (const f of files) {
      if (next.length >= 3) {
        setAttachmentError(
          isFr
            ? 'Maximum 3 pièces jointes autorisées par candidature.'
            : 'Maximum 3 attachments allowed per application.'
        );
        break;
      }
      if (!allowed.has(f.type)) {
        setAttachmentError(
          isFr
            ? `Format non accepté (${f.name}). Formats autorisés : PDF, DOCX, DOC, TXT.`
            : `Unsupported format (${f.name}). Allowed formats: PDF, DOCX, DOC, TXT.`
        );
        continue;
      }
      if (f.size > 4 * 1024 * 1024) {
        setAttachmentError(
          isFr ? `Le fichier ${f.name} dépasse 4 Mo.` : `File ${f.name} exceeds 4 MB.`
        );
        continue;
      }
      try {
        const base64Content = await fileToBase64(f, isFr);
        next.push({
          filename: f.name,
          contentType: f.type,
          base64Content,
          sizeBytes: f.size,
        });
      } catch (err) {
        setAttachmentError(
          err instanceof Error
            ? err.message
            : isFr
              ? 'Lecture fichier échouée.'
              : 'Failed to read file.'
        );
      }
    }
    setAttachments(next);
  };

  const handleSubmit = async () => {
    if (!signedIn) {
      onRequireSignIn?.();
      return;
    }
    if (!explicitAuth) {
      setSubmitError(
        isFr
          ? 'Vous devez cocher l’autorisation explicite avant de poursuivre.'
          : 'You must check the explicit authorization box before continuing.'
      );
      return;
    }
    if (coverLetter.trim().length < 20) {
      setSubmitError(
        isFr
          ? 'Rédigez ou générez votre lettre / message de candidature (minimum 20 caractères).'
          : 'Write or generate your application letter / message (minimum 20 characters).'
      );
      return;
    }
    if (channel === 'resend_email' && !recipientEmail.trim()) {
      setSubmitError(
        isFr
          ? 'Saisissez ou sélectionnez une adresse e-mail professionnelle vérifiée.'
          : 'Enter or select a verified corporate email address.'
      );
      return;
    }
    if ((channel === 'official_portal' || channel === 'ats_form') && !target.officialUrl) {
      setSubmitError(
        isFr
          ? 'Aucun lien de portail employeur officiel disponible pour cette opportunité.'
          : 'No official employer portal link is available for this opportunity.'
      );
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      // If direct JOBFOUNDS employer job, also send real Firestore message to employer inbox
      if (channel === 'jobfounds_direct' && target.recruiterId && onSendDirectEmployerMessage) {
        await onSendDirectEmployerMessage({
          recruiterId: target.recruiterId,
          companyName: target.companyName,
          roleTitle: target.roleTitle,
          messageBody: `${subject}\n\n${coverLetter}${
            activeCv
              ? `\n\n[${isFr ? 'CV joint' : 'Attached CV'}: ${activeCv.versionName}]`
              : ''
          }`,
        });
      }

      const res = await submitRealApplication({
        companyId: target.companyId,
        recruiterId: target.recruiterId,
        campaignId: target.campaignId,
        campaignOpportunityId: target.campaignOpportunityId,
        companyName: target.companyName,
        roleTitle: target.roleTitle,
        opportunityType: target.opportunityType,
        classification: target.classification || '',
        channel,
        recipientEmail: channel === 'resend_email' ? recipientEmail.trim() : undefined,
        recipientName: recipientName.trim() || undefined,
        officialUrl: target.officialUrl,
        subject: subject.trim(),
        coverLetter: coverLetter.trim(),
        cvVersionName: activeCv?.versionName,
        candidateName: profile.fullName || activeCv?.fullName || undefined,
        candidatePhone: activeCv?.phone || undefined,
        candidateLinkedin: activeCv?.linkedin || undefined,
        attachments: attachments.map(({ filename, contentType, base64Content }) => ({
          filename,
          contentType,
          base64Content,
        })),
        formAnswers: formAnswers.length > 0 ? formAnswers : undefined,
        explicitAuthorization: true,
      });

      setSubmissionResult({
        submission: res.submission,
        transmitted: res.transmitted,
        message: res.message,
        nextStepUrl: res.nextStepUrl,
      });

      const today = new Date().toISOString().slice(0, 10);
      const followUp = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

      // HONESTY GUARANTEE: Only set stage='Application Sent' when genuinely transmitted!
      onApplicationRecorded({
        id: `app_${Date.now()}`,
        role: target.roleTitle,
        company: target.companyName,
        companyId: target.companyId,
        location: target.location,
        type: isHidden ? 'Spontaneous' : 'Confirmed Job',
        stage: res.transmitted ? 'Application Sent' : 'Application Prepared',
        dateAdded: today,
        publishedDate: target.publishedDate || undefined,
        sentDate: res.transmitted ? today : undefined,
        followUpDate: res.transmitted ? followUp : undefined,
        sourceUrl: target.officialUrl,
        salaryRange: target.salaryRange,
        contactName: recipientName || target.recommendedContactName || undefined,
        contactChannel:
          channel === 'resend_email'
            ? recipientEmail
            : channel === 'jobfounds_direct'
              ? isFr
                ? 'Messagerie Employeur JOBFOUNDS'
                : 'JOBFOUNDS Employer Inbox'
              : target.officialUrl || (isFr ? 'Portail officiel employeur' : 'Official Employer Portal'),
        cvVersionId: activeCv?.id,
        cvVersionName: activeCv?.versionName,
        coverLetterUsed: coverLetter.slice(0, 800),
        approvalStatus: 'approved_by_user',
        submissionId: res.submission.id,
        deliveryStatus: res.deliveryStatus,
        deliveryChannel: channel,
        providerMessageId: res.submission.providerMessageId || undefined,
        proofSummary: res.transmitted
          ? `${isFr ? 'Reçu' : 'Receipt'} ${res.submission.id}${res.submission.providerMessageId ? ` · Provider ${res.submission.providerMessageId}` : ''}`
          : isFr
            ? 'En attente de confirmation portail officiel — aucune transmission fictive'
            : 'Awaiting official portal confirmation — not sent yet',
        attachmentNames: res.submission.attachments.map((a) => a.filename),
        nextAction: res.transmitted
          ? isFr
            ? 'Suivre les réponses recruteur et relancer sous 7 jours'
            : 'Monitor recruiter replies and follow up in 7 days'
          : isFr
            ? 'Soumettre sur le portail officiel puis confirmer l’envoi'
            : 'Submit on the official employer portal and confirm below',
        notes: res.message,
      });
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Erreur lors de la candidature.'
            : 'Error submitting application.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmPortalSubmitted = async () => {
    if (!submissionResult) return;
    setConfirmingPortal(true);
    setSubmitError(null);
    try {
      const res = await confirmPortalApplicationSubmission(
        submissionResult.submission.id,
        portalRefInput.trim()
      );
      setSubmissionResult({
        submission: res.submission,
        transmitted: true,
        message: isFr
          ? `Soumission sur le portail officiel confirmée par vos soins${
              res.submission.portalReference ? ` (Réf. ${res.submission.portalReference})` : ''
            }.`
          : `Official portal submission confirmed${
              res.submission.portalReference ? ` (Ref. ${res.submission.portalReference})` : ''
            }.`,
      });
      const today = new Date().toISOString().slice(0, 10);
      onApplicationRecorded({
        id: `app_conf_${res.submission.id}`,
        role: target.roleTitle,
        company: target.companyName,
        companyId: target.companyId,
        location: target.location,
        type: isHidden ? 'Spontaneous' : 'Confirmed Job',
        stage: 'Application Sent',
        dateAdded: today,
        sentDate: today,
        followUpDate: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
        sourceUrl: target.officialUrl,
        cvVersionId: activeCv?.id,
        cvVersionName: activeCv?.versionName,
        coverLetterUsed: coverLetter.slice(0, 800),
        approvalStatus: 'approved_by_user',
        submissionId: res.submission.id,
        deliveryStatus: 'portal_confirmed_by_user',
        deliveryChannel: 'official_portal',
        attachmentNames: res.submission.attachments.map((a) => a.filename),
        notes: isFr
          ? `Confirmé sur le portail officiel${res.submission.portalReference ? ` — Réf: ${res.submission.portalReference}` : ''}`
          : `Confirmed on official portal${res.submission.portalReference ? ` — Ref: ${res.submission.portalReference}` : ''}`,
      });
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Confirmation impossible.'
            : 'Unable to confirm submission.'
      );
    } finally {
      setConfirmingPortal(false);
    }
  };

  const handleInspectEmployerForm = async () => {
    if (!target.officialUrl || !signedIn) return;
    setInspectingForm(true);
    setInspectFormError(null);
    try {
      const res = await inspectEmployerFormApi({
        officialUrl: target.officialUrl,
        roleTitle: target.roleTitle,
        companyName: target.companyName,
        jobDescription: target.description || '',
        campaignId: target.campaignId,
        campaignOpportunityId: target.campaignOpportunityId,
        coverLetter: coverLetter || '',
      });
      setInspectedForm(res.form);
      setFormAnswers(res.answers || []);
      if (res.form.directSubmitSupported && !target.isEmployerDirect) {
        setChannel('ats_form');
      }
    } catch (err) {
      setInspectFormError(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Impossible d’analyser le formulaire de cette offre.'
            : 'Unable to inspect this employer form.'
      );
    } finally {
      setInspectingForm(false);
    }
  };

  useEffect(() => {
    if (signedIn && target.officialUrl && !target.isEmployerDirect) {
      void handleInspectEmployerForm();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, target.officialUrl]);

  const noReliableDirectChannel =
    !target.isEmployerDirect &&
    !target.officialUrl &&
    !recipientEmail &&
    hrContacts.every((c) => !c.corporateEmail && !c.publicUrl);

  const classificationLabel =
    target.classification === 'confirmed_job'
      ? isFr
        ? 'Offre d’emploi confirmée'
        : 'Confirmed Job Opening'
      : target.classification === 'confirmed_hiring_need'
        ? isFr
          ? 'Besoin de recrutement confirmé (sans offre publiée)'
          : 'Confirmed Hiring Need (Unlisted Role)'
        : target.classification === 'probable_hiring_signal'
          ? isFr
            ? 'Signal de recrutement probable — non confirmé comme poste vacant'
            : 'Probable Hiring Signal — Not Yet Confirmed Open'
          : target.classification === 'potential_opportunity'
            ? isFr
              ? 'Opportunité potentielle exploratoire — aucun poste vacant confirmé'
              : 'Exploratory Opportunity — No Confirmed Opening'
            : isHidden
              ? isFr
                ? 'Opportunité cachée (candidature spontanée)'
                : 'Hidden Opportunity (Spontaneous Application)'
              : isFr
                ? 'Offre d’emploi publiée'
                : 'Published Job Opening';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
      <div className="relative w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-200 bg-[#06132F] px-6 py-4 text-white">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-medium text-sky-300">
              <Building2 className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{target.companyName}</span>
              <span className="text-slate-500">·</span>
              <span>{classificationLabel}</span>
            </div>
            <h2 className="mt-1 text-lg font-semibold text-white truncate">{target.roleTitle}</h2>
            <p className="mt-0.5 text-xs text-slate-300">
              {target.location}
              {target.sector ? ` · ${target.sector}` : ''}
              {target.applicationDeadline
                ? ` · ${isFr ? 'Date limite' : 'Deadline'}: ${target.applicationDeadline}`
                : ''}
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {signedIn && manualQuotas && (
              <div
                className={`hidden sm:flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium tabular-nums ${
                  isManualQuotaExhausted
                    ? 'border-amber-400/50 bg-amber-500/20 text-amber-100'
                    : 'border-white/15 bg-white/10 text-sky-100'
                }`}
              >
                <span>{isFr ? 'Quota mensuel :' : 'Monthly quota:'}</span>
                <strong className="font-mono">
                  {manualQuotas.monthlyManualLimit < 0
                    ? isFr
                      ? 'Illimité'
                      : 'Unlimited'
                    : `${manualQuotas.remainingManual ?? 0} / ${manualQuotas.monthlyManualLimit}`}
                </strong>
              </div>
            )}
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
              aria-label={isFr ? 'Fermer' : 'Close'}
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-5">
          {/* Epistemic Distinction Banner for Hidden Opportunities */}
          {isHidden && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="h-4 w-4 text-amber-700 mt-0.5 shrink-0" />
                <div className="text-xs text-slate-800 space-y-1">
                  <p className="font-semibold text-amber-950">
                    {isFr
                      ? `Pourquoi JOBFOUNDS a détecté cette entreprise (${classificationLabel})`
                      : `Why JOBFOUNDS detected this company (${classificationLabel})`}
                  </p>
                  {target.signalReason && <p>{target.signalReason}</p>}
                  {target.signalEvidence && (
                    <p className="text-slate-600">
                      {isFr ? 'Preuve publique' : 'Public evidence'}: {target.signalEvidence}
                    </p>
                  )}
                  {target.inferredSkills && target.inferredSkills.length > 0 && (
                    <p className="text-slate-700">
                      <span className="font-medium">
                        {isFr
                          ? 'Compétences potentiellement recherchées :'
                          : 'Potentially sought skills:'}
                      </span>{' '}
                      {target.inferredSkills.join(', ')}
                    </p>
                  )}
                  <p className="text-[11px] text-amber-900">
                    {isFr
                      ? 'Distinction importante : une opportunité cachée repose sur des signaux publics de croissance et ne constitue pas automatiquement un poste vacant confirmé.'
                      : 'Important distinction: a hidden opportunity is based on public growth signals and does not automatically represent a confirmed open position.'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Live Availability Check Bar (when official URL exists) */}
          {target.officialUrl && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                {checkingAvailability ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#287BC7] shrink-0" />
                ) : availability?.status === 'available' ? (
                  <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                ) : availability?.status === 'expired' ? (
                  <ShieldAlert className="h-4 w-4 text-red-600 shrink-0" />
                ) : (
                  <Globe className="h-4 w-4 text-slate-500 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="font-medium text-slate-900">
                    {checkingAvailability
                      ? isFr
                        ? 'Vérification en direct de la disponibilité du poste...'
                        : 'Checking live job availability...'
                      : availability?.status === 'available'
                        ? isFr
                          ? `Offre active vérifiée (HTTP ${availability.httpStatus})`
                          : `Verified active listing (HTTP ${availability.httpStatus})`
                        : availability?.status === 'expired'
                          ? isFr
                            ? 'Offre expirée ou clôturée sur le portail officiel'
                            : 'Listing expired or closed on the official portal'
                          : availability?.status === 'unverifiable'
                            ? isFr
                              ? `Portail protégé (HTTP ${availability.httpStatus}) — vérifiez directement sur le lien`
                              : `Protected portal (HTTP ${availability.httpStatus}) — verify directly via the link`
                            : isFr
                              ? 'Source officielle disponible'
                              : 'Official source available'}
                    {availability?.applicationDeadline
                      ? ` · ${isFr ? 'Date limite' : 'Deadline'}: ${availability.applicationDeadline}`
                      : ''}
                  </div>
                  {availability?.warnings && availability.warnings.length > 0 && (
                    <p className="text-amber-700 mt-0.5">{availability.warnings[0]}</p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleManualAvailabilityCheck}
                  disabled={checkingAvailability}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checkingAvailability ? 'animate-spin' : ''}`} />
                  {isFr ? 'Revérifier' : 'Re-check'}
                </button>
                <a
                  href={target.officialUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-[#287BC7] hover:bg-sky-50"
                >
                  {isFr ? 'Source officielle' : 'Official Source'}
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          )}

          {/* Result / Receipt Banner if submitted */}
          {submissionResult && (
            <div
              className={`rounded-lg border p-4 space-y-3 ${
                submissionResult.transmitted
                  ? 'border-emerald-200 bg-emerald-50/80'
                  : submissionResult.submission.deliveryStatus === 'awaiting_portal_confirmation'
                    ? 'border-sky-200 bg-sky-50/80'
                    : 'border-red-200 bg-red-50/80'
              }`}
            >
              <div className="flex items-start gap-3">
                {submissionResult.transmitted ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                ) : submissionResult.submission.deliveryStatus === 'awaiting_portal_confirmation' ? (
                  <Clock className="h-5 w-5 text-[#287BC7] shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1 text-sm">
                  <p className="font-semibold text-slate-900">
                    {submissionResult.transmitted
                      ? isFr
                        ? 'Candidature confirmée et enregistrée'
                        : 'Application Confirmed & Recorded'
                      : submissionResult.submission.deliveryStatus === 'awaiting_portal_confirmation'
                        ? isFr
                          ? 'Action requise sur le portail officiel (non encore envoyée)'
                          : 'Action Required on Official Portal (Not Yet Sent)'
                        : isFr
                          ? 'Candidature non transmise'
                          : 'Application Not Transmitted'}
                  </p>
                  <p className="text-xs text-slate-700">{submissionResult.message}</p>
                  <p className="text-[11px] font-mono text-slate-500">
                    {isFr ? 'Reçu serveur' : 'Server Receipt'}: {submissionResult.submission.id}
                    {submissionResult.submission.providerMessageId
                      ? ` · Provider ID: ${submissionResult.submission.providerMessageId}`
                      : ''}
                  </p>
                </div>
              </div>

              {/* Official Portal 2-Step Honest Completion Flow */}
              {submissionResult.submission.deliveryStatus === 'awaiting_portal_confirmation' &&
                submissionResult.nextStepUrl && (
                  <div className="rounded-md border border-sky-200 bg-white p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-800">
                        {isFr
                          ? `Étape 1 : Soumettez votre dossier sur le formulaire officiel de ${target.companyName}`
                          : `Step 1: Submit your application on ${target.companyName}'s official form`}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const fullDossier = [
                              `${isFr ? 'OBJET' : 'SUBJECT'}: ${subject}`,
                              '',
                              isFr ? 'LETTRE / MESSAGE :' : 'COVER LETTER / MESSAGE:',
                              coverLetter,
                              ...(activeCv
                                ? [
                                    '',
                                    isFr ? '--- CV ADAPTÉ ---' : '--- TAILORED CV ---',
                                    serializeCvToPlainText(activeCv, isFr),
                                  ]
                                : []),
                            ].join('\n');
                            navigator.clipboard?.writeText(fullDossier);
                            setCopiedDossier(true);
                            setTimeout(() => setCopiedDossier(false), 2500);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          {copiedDossier
                            ? isFr
                              ? 'Dossier copié'
                              : 'Dossier Copied'
                            : isFr
                              ? 'Copier dossier'
                              : 'Copy Dossier'}
                        </button>
                        {activeCv && (
                          <button
                            type="button"
                            onClick={() => {
                              const blob = new Blob([serializeCvToPlainText(activeCv, isFr)], {
                                type: 'text/plain;charset=utf-8',
                              });
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement('a');
                              a.href = url;
                              a.download = `CV_${(activeCv.fullName || (isFr ? 'Candidat' : 'Candidate')).replace(/[^a-zA-Z0-9_-]/g, '_')}_${target.companyName.replace(/[^a-zA-Z0-9_-]/g, '_')}.txt`;
                              document.body.appendChild(a);
                              a.click();
                              a.remove();
                              URL.revokeObjectURL(url);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            {isFr ? 'Télécharger CV' : 'Download CV'}
                          </button>
                        )}
                        <a
                          href={submissionResult.nextStepUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-md bg-[#287BC7] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1e64a4]"
                        >
                          {isFr ? 'Ouvrir le formulaire officiel' : 'Open Official Form'}
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    </div>
                    <div className="border-t border-slate-100 pt-3 flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={portalRefInput}
                        onChange={(e) => setPortalRefInput(e.target.value)}
                        placeholder={
                          isFr
                            ? 'N° de référence employeur (optionnel)'
                            : 'Employer reference number (optional)'
                        }
                        className="flex-1 min-w-[200px] rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[#287BC7] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleConfirmPortalSubmitted}
                        disabled={confirmingPortal}
                        className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {confirmingPortal ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        {isFr
                          ? 'Étape 2 : Confirmer l’envoi effectué'
                          : 'Step 2: Confirm Submission Completed'}
                      </button>
                    </div>
                  </div>
                )}
            </div>
          )}

          {/* Live Employer ATS Form & Screening Questions Card */}
          {target.officialUrl && !target.isEmployerDirect && (
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ClipboardList className="h-4 w-4 text-[#287BC7] shrink-0" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    {isFr
                      ? 'Formulaire & Questions de l’employeur'
                      : 'Employer Application Form & Screening Questions'}
                  </h3>
                  {inspectedForm && (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                      {inspectedForm.providerLabel}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handleInspectEmployerForm()}
                  disabled={inspectingForm || !signedIn}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {inspectingForm ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#287BC7]" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5 text-[#287BC7]" />
                  )}
                  {isFr ? 'Analyser le formulaire' : 'Inspect form'}
                </button>
              </div>

              {inspectingForm && !inspectedForm && (
                <p className="text-xs text-slate-500 flex items-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#287BC7]" />
                  {isFr
                    ? 'Inspection du formulaire officiel et pré-remplissage des questions depuis votre CV...'
                    : 'Inspecting the official employer form and pre-filling screening questions from your CV...'}
                </p>
              )}

              {inspectFormError && (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                  {inspectFormError}
                </p>
              )}

              {inspectedForm && (
                <div
                  className={`rounded-md border px-3 py-2 text-xs ${
                    inspectedForm.directSubmitSupported
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-sky-200 bg-sky-50 text-sky-950'
                  }`}
                >
                  {inspectedForm.summaryNote}
                </div>
              )}

              {formAnswers.length > 0 ? (
                <div className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1">
                  {formAnswers.map((qa, idx) => (
                    <div
                      key={qa.id || idx}
                      className="rounded-md border border-slate-200 bg-slate-50/70 p-2.5 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <label className="text-xs font-semibold text-slate-800 leading-snug">
                          {qa.label}
                          {qa.required && <span className="text-rose-600 ml-1">*</span>}
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(qa.answer).catch(() => {});
                            setCopiedFormAnswerId(qa.id);
                            window.setTimeout(
                              () =>
                                setCopiedFormAnswerId((prev) =>
                                  prev === qa.id ? null : prev
                                ),
                              1800
                            );
                          }}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:text-[#287BC7] shrink-0"
                        >
                          {copiedFormAnswerId === qa.id ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-600" />
                              {isFr ? 'Copié' : 'Copied'}
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              {isFr ? 'Copier' : 'Copy'}
                            </>
                          )}
                        </button>
                      </div>
                      <textarea
                        rows={qa.answer.length > 100 ? 3 : 2}
                        value={qa.answer}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setFormAnswers((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, answer: nextVal, source: 'user_edited' } : item
                            )
                          );
                        }}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#287BC7] focus:outline-none"
                      />
                    </div>
                  ))}
                </div>
              ) : inspectedForm && !inspectingForm ? (
                <p className="text-xs text-slate-500">
                  {isFr
                    ? 'Aucune question supplémentaire détectée sur ce formulaire (seuls votre CV, nom, e-mail et lettre sont demandés).'
                    : 'No extra screening questions detected on this form (only CV, contact details, and cover letter).'}
                </p>
              ) : null}
            </div>
          )}

          {/* Step 1: Verified Public HR Contacts & Submission Channel */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Channel Selector */}
            <div className="rounded-lg border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  {isFr ? '1. Canal réel de candidature' : '1. Application Channel'}
                </h3>
              </div>

              <div className="space-y-2">
                {target.isEmployerDirect && target.recruiterId && (
                  <label className="flex items-start gap-2.5 rounded-md border border-slate-200 p-2.5 cursor-pointer hover:bg-slate-50">
                    <input
                      type="radio"
                      name="channel"
                      checked={channel === 'jobfounds_direct'}
                      onChange={() => setChannel('jobfounds_direct')}
                      className="mt-0.5 accent-[#287BC7]"
                    />
                    <div className="text-xs">
                      <div className="font-semibold text-slate-900">
                        {isFr ? 'Candidature directe JOBFOUNDS' : 'Direct JOBFOUNDS Application'}
                      </div>
                      <p className="text-slate-600">
                        {isFr
                          ? `Transmission immédiate dans la messagerie employeur vérifiée de ${target.companyName}.`
                          : `Immediate delivery to ${target.companyName}'s verified employer inbox.`}
                      </p>
                    </div>
                  </label>
                )}

                {target.officialUrl && inspectedForm?.directSubmitSupported && (
                  <label className="flex items-start gap-2.5 rounded-md border border-emerald-300 bg-emerald-50/50 p-2.5 cursor-pointer hover:bg-emerald-50">
                    <input
                      type="radio"
                      name="channel"
                      checked={channel === 'ats_form'}
                      onChange={() => setChannel('ats_form')}
                      className="mt-0.5 accent-emerald-600"
                    />
                    <div className="text-xs">
                      <div className="font-semibold text-emerald-950">
                        {isFr
                          ? `Remplissage & soumission directe ATS (${inspectedForm.providerLabel})`
                          : `Direct ATS Form Fill & Submit (${inspectedForm.providerLabel})`}
                      </div>
                      <p className="text-emerald-800">
                        {isFr
                          ? `Envoie directement votre CV et vos ${formAnswers.length} réponse(s) au formulaire ${inspectedForm.providerLabel} de ${target.companyName}.`
                          : `Submits your CV and ${formAnswers.length} answer(s) directly into ${target.companyName}'s ${inspectedForm.providerLabel} form.`}
                      </p>
                    </div>
                  </label>
                )}

                {target.officialUrl && (
                  <label className="flex items-start gap-2.5 rounded-md border border-slate-200 p-2.5 cursor-pointer hover:bg-slate-50">
                    <input
                      type="radio"
                      name="channel"
                      checked={channel === 'official_portal'}
                      onChange={() => setChannel('official_portal')}
                      className="mt-0.5 accent-[#287BC7]"
                    />
                    <div className="text-xs">
                      <div className="font-semibold text-slate-900">
                        {isFr
                          ? 'Formulaire officiel de l’employeur (ATS / Carrières)'
                          : 'Official Employer Portal (ATS / Careers)'}
                      </div>
                      <p className="text-slate-600">
                        {isFr
                          ? 'Prépare votre dossier + réponses pré-remplies + lien officiel vérifié, puis enregistre la confirmation une fois soumise.'
                          : 'Prepares your dossier, pre-filled answers and verified official link, then records confirmation once submitted.'}
                      </p>
                    </div>
                  </label>
                )}

                <label className="flex items-start gap-2.5 rounded-md border border-slate-200 p-2.5 cursor-pointer hover:bg-slate-50">
                  <input
                    type="radio"
                    name="channel"
                    checked={channel === 'resend_email'}
                    onChange={() => setChannel('resend_email')}
                    className="mt-0.5 accent-[#287BC7]"
                  />
                  <div className="text-xs">
                    <div className="font-semibold text-slate-900">
                      {isFr
                        ? 'Envoi e-mail professionnel vérifié (avec pièces jointes)'
                        : 'Verified Corporate Email (with attachments)'}
                    </div>
                    <p className="text-slate-600">
                      {isFr
                        ? 'Vérifie le domaine DNS MX de l’entreprise puis transmet réellement l’e-mail avec Reply-To sur votre adresse.'
                        : 'Verifies the company DNS MX domain and sends the email with Reply-To set to your address.'}
                    </p>
                  </div>
                </label>
              </div>

              {channel === 'resend_email' && (
                <div className="space-y-2 pt-1">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {isFr
                        ? 'Destinataire (RH / Recruteur officiel)'
                        : 'Recipient (HR / Official Recruiter)'}
                    </label>
                    <input
                      type="text"
                      value={recipientName}
                      onChange={(e) => setRecipientName(e.target.value)}
                      placeholder={
                        isFr
                          ? 'Ex: Responsable Recrutement / Talent Acquisition'
                          : 'e.g., Talent Acquisition Lead / Hiring Manager'
                      }
                      className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[#287BC7] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {isFr
                        ? 'Adresse e-mail officielle vérifiée de l’entreprise'
                        : 'Verified Official Company Email'}
                    </label>
                    <input
                      type="email"
                      value={recipientEmail}
                      onChange={(e) => setRecipientEmail(e.target.value)}
                      placeholder={
                        isFr
                          ? "Ex: careers@entreprise.com (jamais d'adresse inventée)"
                          : 'e.g., careers@company.com (never use unverified addresses)'
                      }
                      className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[#287BC7] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {noReliableDirectChannel && (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                  <span>
                    {isFr
                      ? `Aucun canal d’envoi direct vérifié n’est enregistré pour ${target.companyName}. Lancez la recherche de contacts RH publics ci-contre ou saisissez uniquement une adresse publiée officiellement par l’entreprise.`
                      : `No verified direct submission channel is stored for ${target.companyName}. Search for public HR contacts on the right or enter only an email officially published by the company.`}
                  </span>
                </div>
              )}
            </div>

            {/* Verified Public HR Contacts Panel */}
            <div className="rounded-lg border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <UserCheck className="h-4 w-4 text-[#287BC7]" />
                  {isFr ? 'Contacts RH publics vérifiés' : 'Verified Public HR Contacts'}
                </h3>
                <button
                  type="button"
                  onClick={handleSearchPublicContacts}
                  disabled={findingLiveContacts}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {findingLiveContacts ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <UserCheck className="h-3.5 w-3.5 text-[#287BC7]" />
                  )}
                  {isFr ? 'Rechercher RH' : 'Find HR'}
                </button>
              </div>

              {loadingContacts ? (
                <div className="flex items-center gap-2 text-xs text-slate-500 py-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />{' '}
                  {isFr ? 'Chargement des contacts enregistrés...' : 'Loading saved contacts...'}
                </div>
              ) : hrContacts.length > 0 ? (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {hrContacts.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-md border border-slate-200 bg-slate-50/70 p-2.5 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">{c.fullName}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {c.domainMxVerified && (
                            <span className="rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-mono text-emerald-800">
                              MX OK
                            </span>
                          )}
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                              c.confidenceLevel === 'confirmed'
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : c.confidenceLevel === 'probable'
                                  ? 'bg-sky-50 text-sky-900 border border-sky-200'
                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {c.confidenceLevel === 'confirmed'
                              ? isFr
                                ? 'Vérifié'
                                : 'Verified'
                              : c.confidenceLevel === 'probable'
                                ? isFr
                                  ? 'Source publique · À confirmer'
                                  : 'Public Source · To Confirm'
                                : isFr
                                  ? 'Non vérifié'
                                  : 'Unverified'}
                          </span>
                        </div>
                      </div>
                      <p className="text-slate-600">{c.roleTitle}</p>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {c.corporateEmail && (
                          <button
                            type="button"
                            onClick={() => {
                              setRecipientEmail(c.corporateEmail);
                              setRecipientName(`${c.fullName} (${c.roleTitle})`);
                              setChannel('resend_email');
                            }}
                            className="inline-flex items-center gap-1 rounded bg-sky-100 px-2 py-0.5 text-[11px] font-medium text-sky-900 hover:bg-sky-200"
                          >
                            <Mail className="h-3 w-3" /> {isFr ? 'Utiliser' : 'Use'}{' '}
                            {c.corporateEmail}
                          </button>
                        )}
                        {c.publicUrl && (
                          <a
                            href={c.publicUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#287BC7] hover:underline"
                          >
                            {isFr ? 'Profil public' : 'Public Profile'}{' '}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  {liveContactNote ||
                    (isFr
                      ? 'Aucun contact RH pré-enregistré. Cliquez sur « Rechercher RH » pour identifier les responsables recrutement publics (sans jamais inventer de coordonnées).'
                      : 'No saved HR contacts yet. Click "Find HR" to locate public recruiting contacts without ever inventing email addresses.')}
                </p>
              )}
            </div>
          </div>

          {/* Step 2: CV Selection, Tailoring & Real Attachments */}
          <div className="rounded-lg border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                {isFr
                  ? '2. CV adapté & pièces jointes (PDF, DOCX, TXT)'
                  : '2. Tailored CV & Attachments (PDF, DOCX, TXT)'}
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                {activeCv && (
                  <>
                    <button
                      type="button"
                      onClick={canOptimizeCv ? handleTailorCv : onUpgradePlan}
                      disabled={tailoringCv}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                        canOptimizeCv
                          ? 'border-sky-200 bg-sky-50 text-[#06132F] hover:bg-sky-100'
                          : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {tailoringCv ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : canOptimizeCv ? (
                        <FileCheck2 className="h-3.5 w-3.5 text-[#287BC7]" />
                      ) : (
                        <Lock className="h-3.5 w-3.5 text-amber-600" />
                      )}
                      {canOptimizeCv
                        ? isFr
                          ? 'Adapter mon CV à ce poste'
                          : 'Tailor CV to This Role'
                        : isFr
                          ? 'Adapter CV (Plan Premium)'
                          : 'Tailor CV (Premium Plan)'}
                    </button>
                    <button
                      type="button"
                      onClick={handleAttachSelectedCv}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <FileCheck2 className="h-3.5 w-3.5 text-emerald-600" />
                      {isFr ? 'Joindre ce CV' : 'Attach This CV'}
                    </button>
                  </>
                )}
                <label className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
                  <Paperclip className="h-3.5 w-3.5" />
                  {isFr ? 'Ajouter fichier' : 'Add File'}
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,.txt"
                    multiple
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  {isFr ? 'Version de CV JOBFOUNDS' : 'JOBFOUNDS CV Version'}
                </label>
                <select
                  value={selectedCvId}
                  onChange={(e) => setSelectedCvId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-[#287BC7] focus:outline-none"
                >
                  {cvVersions.length === 0 && (
                    <option value="">
                      {isFr
                        ? 'Aucun CV enregistré (ajoutez un fichier PDF/DOCX)'
                        : 'No saved CV (upload a PDF/DOCX file)'}
                    </option>
                  )}
                  {cvVersions.map((cv) => (
                    <option key={cv.id} value={cv.id}>
                      {cv.versionName} — {cv.headline || cv.fullName}
                    </option>
                  ))}
                </select>
                {tailoredSummaryNote && (
                  <p className="mt-1 text-[11px] text-emerald-700 font-medium">
                    {tailoredSummaryNote}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  {isFr
                    ? `Pièces jointes prêtes (${attachments.length}/3)`
                    : `Ready Attachments (${attachments.length}/3)`}
                </label>
                {attachments.length === 0 ? (
                  <div className="rounded-md border border-dashed border-slate-300 px-3 py-2 text-[11px] text-slate-500">
                    {isFr
                      ? 'Aucun document joint. Cliquez sur « Joindre ce CV » ou importez un PDF/DOCX.'
                      : 'No documents attached yet. Click "Attach This CV" or upload a PDF/DOCX.'}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {attachments.map((att, i) => (
                      <div
                        key={`${att.filename}_${i}`}
                        className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
                      >
                        <span className="inline-flex items-center gap-1.5 truncate text-slate-800">
                          <FileText className="h-3.5 w-3.5 text-[#287BC7] shrink-0" />
                          <span className="truncate">{att.filename}</span>
                          {att.sizeBytes ? (
                            <span className="text-[10px] text-slate-500 tabular-nums">
                              ({formatBytes(att.sizeBytes, isFr)})
                            </span>
                          ) : null}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setAttachments((prev) => prev.filter((_, idx) => idx !== i))
                          }
                          className="text-slate-400 hover:text-red-600"
                          aria-label={isFr ? 'Supprimer pièce jointe' : 'Remove attachment'}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {attachmentError && (
                  <p className="mt-1 text-[11px] text-red-600">{attachmentError}</p>
                )}
              </div>
            </div>
          </div>

          {/* Step 3: Personalized Cover Letter / Spontaneous Message */}
          <div className="rounded-lg border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                3.{' '}
                {isHidden
                  ? isFr
                    ? 'Candidature spontanée personnalisée'
                    : 'Personalized Spontaneous Application'
                  : isFr
                    ? 'Lettre de motivation personnalisée'
                    : 'Personalized Cover Letter'}
              </h3>
              <button
                type="button"
                onClick={canGenerateCoverLetter ? handleGenerateCoverLetter : onUpgradePlan}
                disabled={generatingLetter}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                  canGenerateCoverLetter
                    ? 'bg-[#06132F] text-white hover:bg-slate-800'
                    : 'bg-slate-100 text-slate-600 border border-slate-200 hover:bg-slate-200'
                }`}
              >
                {generatingLetter ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : canGenerateCoverLetter ? (
                  <FileText className="h-3.5 w-3.5 text-sky-300" />
                ) : (
                  <Lock className="h-3.5 w-3.5 text-amber-600" />
                )}
                {canGenerateCoverLetter
                  ? isFr
                    ? 'Générer la lettre'
                    : 'Draft Cover Letter'
                  : isFr
                    ? 'Lettre automatique (Plan Premium)'
                    : 'Auto Cover Letter (Premium Plan)'}
              </button>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                {isFr ? 'Objet' : 'Subject'}
              </label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-[#287BC7] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                {isFr ? 'Corps de la lettre / message' : 'Cover Letter / Message Body'}
              </label>
              <textarea
                rows={7}
                value={coverLetter}
                onChange={(e) => setCoverLetter(e.target.value)}
                placeholder={
                  isFr
                    ? 'Cliquez sur « Générer la lettre » ou rédigez votre lettre de motivation personnalisée...'
                    : 'Click "Draft Cover Letter" or write your personalized application message...'
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs leading-relaxed focus:border-[#287BC7] focus:outline-none"
              />
            </div>

            {linkedinNote && (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-700">
                    {isFr
                      ? 'Note LinkedIn d’approche (optionnelle)'
                      : 'LinkedIn Outreach Note (optional)'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(linkedinNote);
                      setCopiedLinkedin(true);
                      setTimeout(() => setCopiedLinkedin(false), 2000);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#287BC7] hover:underline"
                  >
                    <Copy className="h-3 w-3" />
                    {copiedLinkedin ? (isFr ? 'Copié' : 'Copied') : isFr ? 'Copier' : 'Copy'}
                  </button>
                </div>
                <p className="text-xs text-slate-700 whitespace-pre-line">{linkedinNote}</p>
              </div>
            )}
          </div>

          {/* Step 4: Mandatory Explicit Candidate Authorization */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={explicitAuth}
                onChange={(e) => setExplicitAuth(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#287BC7]"
              />
              <span className="text-xs text-slate-700 leading-relaxed">
                <strong className="text-slate-900">
                  {isFr
                    ? 'Autorisation explicite obligatoire :'
                    : 'Mandatory explicit authorization:'}
                </strong>{' '}
                {isFr ? (
                  <>
                    je confirme avoir vérifié le poste/signal, mon CV, ma lettre et mes pièces jointes, et j’autorise JOBFOUNDS à{' '}
                    {channel === 'resend_email'
                      ? `transmettre réellement cette candidature par e-mail à ${recipientEmail || 'l’adresse indiquée'}`
                      : channel === 'jobfounds_direct'
                        ? `transmettre directement cette candidature à l’employeur ${target.companyName}`
                        : `préparer mon dossier et m’orienter vers le formulaire officiel de ${target.companyName} (l’envoi ne sera confirmé qu’après ma validation sur le portail)`}
                    .
                  </>
                ) : (
                  <>
                    I confirm that I have reviewed the role/signal, my CV, my cover letter, and my attachments, and I authorize JOBFOUNDS to{' '}
                    {channel === 'resend_email'
                      ? `send this application via email to ${recipientEmail || 'the specified address'}`
                      : channel === 'jobfounds_direct'
                        ? `deliver this application directly to ${target.companyName}`
                        : `prepare my dossier and direct me to ${target.companyName}'s official portal (submission will only be confirmed after I complete it on the portal)`}
                    .
                  </>
                )}
              </span>
            </label>

            {submitError && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{submitError}</span>
                </div>
                {onUpgradePlan && /quota|premium|starter|professionnel/i.test(submitError) && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onUpgradePlan();
                    }}
                    className="px-3 py-1 rounded-md bg-jf-navy text-white font-semibold hover:bg-jf-dark whitespace-nowrap"
                  >
                    {isFr ? 'Voir les formules' : 'Upgrade Plan'}
                  </button>
                )}
              </div>
            )}

            {signedIn && isManualQuotaExhausted && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
                <div className="flex items-start gap-2">
                  <Lock className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    {isFr ? (
                      <>
                        Quota mensuel atteint (
                        <strong className="font-mono tabular-nums">
                          {manualQuotas?.usedManualThisMonth}/{manualQuotas?.monthlyManualLimit}
                        </strong>
                        ). Passez au <strong>Plan Professionnel (15,00 $/mois)</strong> ou au{' '}
                        <strong>Plan Premium (29,99 $/mois)</strong> pour continuer à postuler.
                      </>
                    ) : (
                      <>
                        Monthly manual application quota reached (
                        <strong className="font-mono tabular-nums">
                          {manualQuotas?.usedManualThisMonth}/{manualQuotas?.monthlyManualLimit}
                        </strong>
                        ). Upgrade to <strong>Professional ($15.00/mo)</strong> or{' '}
                        <strong>Premium ($29.99/mo)</strong> to continue applying.
                      </>
                    )}
                  </span>
                </div>
                {onUpgradePlan && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onUpgradePlan();
                    }}
                    className="px-3 py-1.5 rounded-md bg-jf-navy text-white font-semibold hover:bg-jf-dark whitespace-nowrap"
                  >
                    {isFr ? 'Augmenter mon quota' : 'Upgrade Plan'}
                  </button>
                )}
              </div>
            )}

            {signedIn && !canSubmitApplication && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
                <div className="flex items-start gap-2">
                  <Lock className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    {isFr ? (
                      <>
                        L’envoi de candidatures nécessite un abonnement actif{' '}
                        <strong>Plan Professionnel (15,00 $/mois)</strong> ou{' '}
                        <strong>Plan Premium (29,99 $/mois)</strong>.
                      </>
                    ) : (
                      <>
                        Submitting applications requires an active{' '}
                        <strong>Professional Plan ($15.00/month)</strong> or{' '}
                        <strong>Premium Plan ($29.99/month)</strong>.
                      </>
                    )}
                  </span>
                </div>
                {onUpgradePlan && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onUpgradePlan();
                    }}
                    className="px-3 py-1.5 rounded-md bg-jf-navy text-white font-semibold hover:bg-jf-dark whitespace-nowrap"
                  >
                    {isFr ? 'Activer un abonnement' : 'Activate Plan'}
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {isFr ? 'Fermer' : 'Close'}
              </button>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={
                  submitting ||
                  !explicitAuth ||
                  availability?.status === 'expired' ||
                  (signedIn && (!canSubmitApplication || isManualQuotaExhausted))
                }
                className="inline-flex items-center gap-2 rounded-md bg-[#287BC7] px-5 py-2 text-xs font-semibold text-white hover:bg-[#1e64a4] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : channel === 'official_portal' ? (
                  <ExternalLink className="h-4 w-4" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                {channel === 'resend_email'
                  ? isFr
                    ? 'Envoyer la candidature par e-mail'
                    : 'Send Application by Email'
                  : channel === 'jobfounds_direct'
                    ? isFr
                      ? 'Envoyer directement à l’employeur'
                      : 'Send Directly to Employer'
                    : isFr
                      ? 'Préparer & ouvrir le formulaire officiel'
                      : 'Prepare & Open Official Portal'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
