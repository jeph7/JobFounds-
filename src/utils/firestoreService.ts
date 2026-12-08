import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  AccountRole,
  CandidateProfile,
  CompanyJobDoc,
  ConversationDoc,
  CvDocument,
  Lang,
  MessageDoc,
  PublicCandidateDoc,
  TrackedApplication,
  WatchlistItem,
} from '../types';

function cleanId(raw: string): string {
  const sanitized = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  return sanitized || `id_${Date.now()}`;
}

function cap(str: string | undefined, max: number): string {
  return (str ?? '').trim().slice(0, max);
}

function capList(arr: string[] | undefined, maxItems: number, maxStr = 80): string[] {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((s) => String(s).trim().slice(0, maxStr))
    .filter(Boolean)
    .slice(0, maxItems);
}

export interface UserAccountDoc {
  uid: string;
  email: string;
  fullName: string;
  accountRole: AccountRole;
  lang: Lang;
  discoverable: boolean;
  gdprConsent: boolean;
  companyName?: string;
  companyWebsite?: string;
  moderationStatus?: 'approved' | 'pending' | 'rejected' | 'suspended';
  moderationNote?: string;
  profile?: CandidateProfile;
}

export interface FirestoreAdminGrant {
  uid: string;
  email: string;
  grantedBy: string;
  note?: string;
}

export async function ensureUserAccount(params: {
  uid: string;
  email: string;
  displayName: string;
  lang: Lang;
  defaultProfile: CandidateProfile;
}): Promise<UserAccountDoc> {
  const path = `users/${params.uid}`;
  const ref = doc(db, 'users', params.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as any;
      return {
        uid: data.uid,
        email: data.email,
        fullName: data.fullName,
        accountRole: data.accountRole || 'candidate',
        lang: data.lang || params.lang,
        discoverable: Boolean(data.discoverable),
        gdprConsent: Boolean(data.gdprConsent),
        companyName: data.companyName || '',
        companyWebsite: data.companyWebsite || '',
        moderationStatus: data.moderationStatus || 'approved',
        moderationNote: data.moderationNote || '',
        profile: data.profile || params.defaultProfile,
      };
    }

    const newAccount: UserAccountDoc = {
      uid: params.uid,
      email: cap(params.email, 200) || 'user@jobfounds.local',
      fullName: cap(params.displayName || params.defaultProfile.fullName, 120) || 'JOBFOUNDS Member',
      accountRole: 'candidate',
      lang: params.lang,
      discoverable: false,
      gdprConsent: true,
      companyName: '',
      companyWebsite: '',
      profile: params.defaultProfile,
    };

    await setDoc(ref, {
      ...newAccount,
      profile: sanitizeCandidateProfileForFirestore(params.defaultProfile),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return newAccount;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

function sanitizeCandidateProfileForFirestore(profile: CandidateProfile): Record<string, any> {
  const safe: Record<string, any> = {};
  const assignStr = (key: string, val: string | undefined, max = 300) => {
    if (typeof val === 'string') {
      safe[key] = cap(val, max);
    }
  };
  const assignList = (key: string, val: string[] | undefined, maxItems = 40, maxStr = 100) => {
    if (Array.isArray(val)) {
      safe[key] = capList(val, maxItems, maxStr);
    }
  };

  assignStr('fullName', profile.fullName, 120);
  if (profile.avatarUrl) assignStr('avatarUrl', profile.avatarUrl, 500);
  if (profile.phone) assignStr('phone', profile.phone, 60);
  if (profile.city) assignStr('city', profile.city, 120);
  if (profile.linkedin) assignStr('linkedin', profile.linkedin, 240);
  if (profile.bio) assignStr('bio', profile.bio, 1200);

  assignStr('currentTitle', profile.currentTitle, 180);
  if (profile.currentSituation !== undefined) assignStr('currentSituation', profile.currentSituation, 160);
  if (profile.targetRole !== undefined) assignStr('targetRole', profile.targetRole, 180);
  if (profile.targetRoles !== undefined) assignList('targetRoles', profile.targetRoles, 20, 120);
  if (profile.experienceLevel !== undefined) assignStr('experienceLevel', profile.experienceLevel, 100);
  safe.yearsExperience = Math.min(60, Math.max(0, Math.round(Number(profile.yearsExperience) || 0)));

  if (profile.previousExperiencesSummary) {
    assignStr('previousExperiencesSummary', profile.previousExperiencesSummary, 2000);
  }
  if (profile.responsibilities) assignStr('responsibilities', profile.responsibilities, 1500);
  if (profile.educationLevel !== undefined) assignStr('educationLevel', profile.educationLevel, 160);
  assignStr('highestDegree', profile.highestDegree, 160);
  if (profile.institutions) assignList('institutions', profile.institutions, 15, 140);
  if (profile.certifications !== undefined) assignList('certifications', profile.certifications, 25, 120);
  if (profile.complementaryTraining) assignStr('complementaryTraining', profile.complementaryTraining, 800);

  assignList('skills', profile.skills, 50, 80);
  assignList('languages', profile.languages, 20, 60);
  if (Array.isArray(profile.languageProficiencies) && profile.languageProficiencies.length > 0) {
    safe.languageProficiencies = profile.languageProficiencies
      .filter((lp) => lp && typeof lp.language === 'string' && lp.language.trim())
      .slice(0, 20)
      .map((lp) => ({
        language: cap(lp.language, 60),
        level: cap(lp.level, 60),
      }));
  }

  assignList('preferredCountries', profile.preferredCountries, 25, 80);
  assignList('preferredCities', profile.preferredCities, 30, 80);
  if (profile.mobility !== undefined) assignStr('mobility', profile.mobility, 120);
  safe.minSalaryAnnualUsd = Math.max(0, Math.round(Number(profile.minSalaryAnnualUsd) || 0));
  assignStr('salaryCurrency', profile.salaryCurrency || 'EUR', 12);
  assignStr('availability', profile.availability, 120);

  const validWorkModes = ['Remote', 'Hybrid', 'On-site'];
  safe.preferredWorkModes = (Array.isArray(profile.preferredWorkModes) ? profile.preferredWorkModes : [])
    .filter((m) => validWorkModes.includes(m))
    .slice(0, 3);

  const validContracts = ['Full-time', 'Part-time', 'Contract', 'Internship', 'Freelance'];
  safe.preferredContracts = (Array.isArray(profile.preferredContracts) ? profile.preferredContracts : [])
    .filter((c) => validContracts.includes(c))
    .slice(0, 5);

  if (profile.contractTypes !== undefined) assignList('contractTypes', profile.contractTypes, 10, 60);
  assignStr('originCountry', profile.originCountry, 80);
  if (profile.workAuthorization !== undefined) assignStr('workAuthorization', profile.workAuthorization, 160);
  if (profile.visaSponsorshipRequired !== undefined) {
    safe.visaSponsorshipRequired = Boolean(profile.visaSponsorshipRequired);
  }
  if (profile.relocationReady !== undefined) safe.relocationReady = Boolean(profile.relocationReady);
  if (profile.targetSectors !== undefined) assignList('targetSectors', profile.targetSectors, 20, 100);
  if (profile.motivations) assignStr('motivations', profile.motivations, 1000);
  if (profile.careerGoals) assignStr('careerGoals', profile.careerGoals, 1000);
  if (profile.interests) assignList('interests', profile.interests, 20, 80);
  if (profile.preferredCompanyTypes) assignList('preferredCompanyTypes', profile.preferredCompanyTypes, 15, 80);
  if (profile.desiredWorkEnvironment) assignStr('desiredWorkEnvironment', profile.desiredWorkEnvironment, 300);
  if (profile.onboardingCompletedAt) assignStr('onboardingCompletedAt', profile.onboardingCompletedAt, 64);

  // Enforce Firestore rule bound: data.profile.size() <= 50
  const keys = Object.keys(safe);
  if (keys.length > 48) {
    const trimmed: Record<string, any> = {};
    for (const k of keys.slice(0, 48)) {
      trimmed[k] = safe[k];
    }
    return trimmed;
  }
  return safe;
}

export async function updateUserAccount(
  uid: string,
  updates: Partial<Omit<UserAccountDoc, 'uid' | 'email'>>
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    const payload: Record<string, any> = { updatedAt: serverTimestamp() };
    if (updates.fullName !== undefined) payload.fullName = cap(updates.fullName, 120) || 'Member';
    if (updates.accountRole !== undefined) payload.accountRole = updates.accountRole;
    if (updates.lang !== undefined) payload.lang = updates.lang;
    if (updates.discoverable !== undefined) payload.discoverable = Boolean(updates.discoverable);
    if (updates.gdprConsent !== undefined) payload.gdprConsent = Boolean(updates.gdprConsent);
    if (updates.companyName !== undefined) payload.companyName = cap(updates.companyName, 140);
    if (updates.companyWebsite !== undefined) payload.companyWebsite = cap(updates.companyWebsite, 300);
    if (updates.profile !== undefined) {
      payload.profile = sanitizeCandidateProfileForFirestore(updates.profile);
    }
    await updateDoc(ref, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveCandidateProfileToFirestore(
  uid: string,
  profile: CandidateProfile
): Promise<void> {
  const cleanUid = cap(uid, 128);
  if (!cleanUid) return;
  const path = `users/${cleanUid}`;
  const ref = doc(db, 'users', cleanUid);
  const sanitizedProfile = sanitizeCandidateProfileForFirestore(profile);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const updatePayload: Record<string, any> = {
        profile: sanitizedProfile,
        updatedAt: serverTimestamp(),
      };
      if (profile.fullName && profile.fullName.trim()) {
        updatePayload.fullName = cap(profile.fullName, 120);
      }
      await updateDoc(ref, updatePayload);
    } else {
      await setDoc(ref, {
        uid: cleanUid,
        email: cap(auth.currentUser?.email || '', 200) || 'member@jobfounds.local',
        fullName: cap(profile.fullName, 120) || 'JOBFOUNDS Member',
        accountRole: 'candidate',
        lang: 'fr',
        discoverable: false,
        gdprConsent: true,
        companyName: '',
        companyWebsite: '',
        profile: sanitizedProfile,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function subscribeOwnUserModeration(
  uid: string,
  onUpdate: (info: {
    moderationStatus: 'approved' | 'pending' | 'rejected' | 'suspended';
    moderationNote: string;
  }) => void
): () => void {
  const ref = doc(db, 'users', uid);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data() as any;
      const status =
        data.moderationStatus === 'rejected' ||
        data.moderationStatus === 'suspended' ||
        data.moderationStatus === 'pending'
          ? data.moderationStatus
          : 'approved';
      onUpdate({
        moderationStatus: status,
        moderationNote: typeof data.moderationNote === 'string' ? data.moderationNote : '',
      });
    },
    () => {
      // Ignore transient listener permission errors while auth transitions
    }
  );
}

export async function syncPublicCandidateDirectory(
  uid: string,
  profile: CandidateProfile,
  discoverable: boolean
): Promise<void> {
  const path = `publicCandidates/${uid}`;
  const ref = doc(db, 'publicCandidates', uid);
  try {
    if (!discoverable) {
      const existingSnap = await getDoc(ref);
      if (existingSnap.exists()) {
        await deleteDoc(ref);
      }
      return;
    }

    const existingSnap = await getDoc(ref);
    const baseData = {
      userId: uid,
      displayName: cap(profile.fullName, 120) || 'Candidate',
      headline: cap(profile.currentTitle, 200) || 'International Professional',
      yearsExperience: Math.min(60, Math.max(0, Math.round(profile.yearsExperience || 0))),
      highestDegree: cap(profile.highestDegree, 160),
      skills: capList(profile.skills, 25, 60),
      languages: capList(profile.languages, 12, 60),
      preferredCountries: capList(profile.preferredCountries, 20, 60),
      preferredWorkModes: capList(profile.preferredWorkModes, 3, 20),
      availability: cap(profile.availability, 120),
      isOpenToRecruiters: true,
      updatedAt: serverTimestamp(),
    };

    if (existingSnap.exists()) {
      await updateDoc(ref, {
        displayName: baseData.displayName,
        headline: baseData.headline,
        yearsExperience: baseData.yearsExperience,
        highestDegree: baseData.highestDegree,
        skills: baseData.skills,
        languages: baseData.languages,
        preferredCountries: baseData.preferredCountries,
        preferredWorkModes: baseData.preferredWorkModes,
        availability: baseData.availability,
        isOpenToRecruiters: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...baseData,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// CV Versions CRUD
export function subscribeUserCvs(uid: string, onData: (items: CvDocument[]) => void) {
  const path = `users/${uid}/cvs`;
  const q = query(collection(db, 'users', uid, 'cvs'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list: CvDocument[] = snap.docs.map((d) => {
        const data = d.data() as any;
        return {
          id: data.id || d.id,
          versionName: data.versionName || 'CV',
          updatedAt: data.updatedDate || new Date().toISOString().slice(0, 10),
          template: data.template || 'classic',
          accentColor: typeof data.accentColor === 'string' ? data.accentColor : undefined,
          fontFamily:
            data.fontFamily === 'serif' || data.fontFamily === 'mono' || data.fontFamily === 'sans'
              ? data.fontFamily
              : undefined,
          layout:
            data.layout === 'sidebar' || data.layout === 'split' || data.layout === 'single'
              ? data.layout
              : undefined,
          fullName: data.fullName || '',
          headline: data.headline || '',
          email: data.email || '',
          phone: data.phone || '',
          location: data.location || '',
          linkedin: data.linkedin || '',
          summary: data.summary || '',
          experiences: Array.isArray(data.experiences) ? data.experiences : [],
          education: Array.isArray(data.education) ? data.education : [],
          skills: Array.isArray(data.skills) ? data.skills : [],
          softSkills: Array.isArray(data.softSkills) ? data.softSkills : [],
          languages: Array.isArray(data.languages) ? data.languages : [],
          certifications: Array.isArray(data.certifications) ? data.certifications : [],
          projects: Array.isArray(data.projects) ? data.projects : [],
          otherInfo: typeof data.otherInfo === 'string' ? data.otherInfo : '',
        };
      });
      onData(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function saveUserCv(uid: string, cv: CvDocument): Promise<void> {
  const id = cleanId(cv.id);
  const path = `users/${uid}/cvs/${id}`;
  const ref = doc(db, 'users', uid, 'cvs', id);
  try {
    // Ensure parent users/{uid} document exists so Firestore create rule `exists(.../users/$(userId))` never fails
    const userRef = doc(db, 'users', uid);
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      await setDoc(userRef, {
        uid,
        email: cap(auth.currentUser?.email || '', 200) || 'member@jobfounds.local',
        fullName: cap(auth.currentUser?.displayName || cv.fullName || '', 120) || 'JOBFOUNDS Member',
        accountRole: 'candidate',
        lang: 'fr',
        discoverable: false,
        gdprConsent: true,
        companyName: '',
        companyWebsite: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const cleanExperiences = (Array.isArray(cv.experiences) ? cv.experiences : [])
      .slice(0, 25)
      .filter((e) => e && typeof e === 'object')
      .map((e, idx) => ({
        id: cap(String((e as any).id || `exp_${idx + 1}`), 60),
        role: cap(String((e as any).role || ''), 160),
        company: cap(String((e as any).company || ''), 160),
        location: cap(String((e as any).location || ''), 140),
        period: cap(String((e as any).period || ''), 80),
        highlights: capList(
          Array.isArray((e as any).highlights) ? (e as any).highlights : [],
          12,
          360
        ),
      }));

    const cleanEducation = (Array.isArray(cv.education) ? cv.education : [])
      .slice(0, 15)
      .filter((ed) => ed && typeof ed === 'object')
      .map((ed, idx) => ({
        id: cap(String((ed as any).id || `edu_${idx + 1}`), 60),
        degree: cap(String((ed as any).degree || ''), 180),
        institution: cap(String((ed as any).institution || ''), 180),
        year: cap(String((ed as any).year || ''), 40),
        location: cap(String((ed as any).location || ''), 140),
      }));

    const cleanCertifications = (Array.isArray(cv.certifications) ? cv.certifications : [])
      .slice(0, 20)
      .map((c: any, idx: number) =>
        typeof c === 'string'
          ? { id: `cert_${idx + 1}`, name: cap(c, 160), issuer: '', year: '' }
          : {
              id: cap(String(c?.id || `cert_${idx + 1}`), 60),
              name: cap(String(c?.name || ''), 160),
              issuer: cap(String(c?.issuer || ''), 140),
              year: cap(String(c?.year || ''), 32),
            }
      )
      .filter((c) => c.name);

    const cleanProjects = (Array.isArray(cv.projects) ? cv.projects : [])
      .slice(0, 15)
      .filter((p) => p && typeof p === 'object')
      .map((p: any, idx: number) => ({
        id: cap(String(p?.id || `proj_${idx + 1}`), 60),
        name: cap(String(p?.name || ''), 140),
        role: cap(String(p?.role || ''), 100),
        period: cap(String(p?.period || ''), 60),
        description: cap(String(p?.description || ''), 500),
        link: cap(String(p?.link || ''), 240),
      }));

    const allowedTemplates = new Set([
      'classic', 'modern', 'minimalist', 'executive', 'tech', 'engineer',
      'finance', 'marketing', 'sales', 'academic', 'student', 'international',
      'creative', 'standard', 'structured',
    ]);

    const snap = await getDoc(ref);
    const fields: Record<string, any> = {
      versionName: cap(cv.versionName, 140) || 'CV',
      template: allowedTemplates.has(String(cv.template || '')) ? cv.template : 'modern',
      accentColor: cap(cv.accentColor, 24) || '#102B52',
      fontFamily:
        cv.fontFamily === 'serif' || cv.fontFamily === 'mono' ? cv.fontFamily : 'sans',
      layout:
        cv.layout === 'sidebar' || cv.layout === 'split' ? cv.layout : 'single',
      fullName: cap(cv.fullName, 120),
      headline: cap(cv.headline, 220),
      email: cap(cv.email, 200),
      phone: cap(cv.phone, 60),
      location: cap(cv.location, 160),
      linkedin: cap(cv.linkedin, 240),
      summary: cap(cv.summary, 3000),
      experiences: cleanExperiences,
      education: cleanEducation,
      skills: capList(cv.skills, 40, 80),
      softSkills: capList(cv.softSkills, 25, 80),
      languages: capList(cv.languages, 15, 80),
      certifications: cleanCertifications,
      projects: cleanProjects,
      otherInfo: cap(cv.otherInfo, 2000),
      updatedDate: cap(cv.updatedAt, 32) || new Date().toISOString().slice(0, 10),
      updatedAt: serverTimestamp(),
    };

    if (snap.exists()) {
      await updateDoc(ref, fields);
    } else {
      await setDoc(ref, {
        id,
        ownerId: uid,
        ...fields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteUserCv(uid: string, cvId: string): Promise<void> {
  const id = cleanId(cvId);
  const path = `users/${uid}/cvs/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'cvs', id));
    await deleteDoc(doc(db, 'users', uid, 'cvPhotos', id)).catch(() => {});
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

const VALID_CV_PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export async function loadUserCvPhotos(uid: string): Promise<Record<string, string>> {
  const path = `users/${uid}/cvPhotos`;
  try {
    const q = query(
      collection(db, 'users', uid, 'cvPhotos'),
      where('ownerId', '==', uid),
      limit(30)
    );
    const snap = await getDocs(q);
    const result: Record<string, string> = {};
    for (const d of snap.docs) {
      const data = d.data() as any;
      if (typeof data.photoDataUrl === 'string' && VALID_CV_PHOTO_RE.test(data.photoDataUrl)) {
        result[data.id || d.id] = data.photoDataUrl;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export async function saveUserCvPhoto(
  uid: string,
  cvId: string,
  photoDataUrl: string
): Promise<void> {
  const id = cleanId(cvId);
  const trimmed = photoDataUrl.trim();
  if (trimmed.length < 30 || trimmed.length > 36000 || !VALID_CV_PHOTO_RE.test(trimmed)) {
    return;
  }
  const path = `users/${uid}/cvPhotos/${id}`;
  const ref = doc(db, 'users', uid, 'cvPhotos', id);
  try {
    const userRef = doc(db, 'users', uid);
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      await setDoc(userRef, {
        uid,
        email: cap(auth.currentUser?.email || '', 200) || 'member@jobfounds.local',
        fullName: cap(auth.currentUser?.displayName || '', 120) || 'JOBFOUNDS Member',
        accountRole: 'candidate',
        lang: 'fr',
        discoverable: false,
        gdprConsent: true,
        companyName: '',
        companyWebsite: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        photoDataUrl: trimmed,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id,
        ownerId: uid,
        photoDataUrl: trimmed,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteUserCvPhoto(uid: string, cvId: string): Promise<void> {
  const id = cleanId(cvId);
  const path = `users/${uid}/cvPhotos/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'cvPhotos', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// Tracked Applications CRUD
export function subscribeUserApplications(
  uid: string,
  onData: (items: TrackedApplication[]) => void
) {
  const path = `users/${uid}/applications`;
  const q = query(collection(db, 'users', uid, 'applications'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list: TrackedApplication[] = snap.docs.map((d) => {
        const data = d.data() as any;
        return {
          id: data.id || d.id,
          role: data.role || '',
          company: data.company || '',
          companyId: data.companyId || '',
          location: data.location || '',
          type: data.type || 'Confirmed Job',
          stage: data.stage || 'Opportunity Identified',
          dateAdded: data.dateAdded || '',
          sentDate: data.sentDate || '',
          followUpDate: data.followUpDate || '',
          interviewDate: data.interviewDate || '',
          sourceUrl: data.sourceUrl || '',
          salaryRange: data.salaryRange || '',
          contactName: data.contactName || '',
          contactRole: data.contactRole || '',
          contactChannel: data.contactChannel || '',
          cvVersionId: data.cvVersionId || '',
          cvVersionName: data.cvVersionName || '',
          coverLetterUsed: data.coverLetterUsed || '',
          responseReceived: Boolean(data.responseReceived),
          responseSummary: data.responseSummary || '',
          responseSource: data.responseSource || 'none',
          nextAction: data.nextAction || '',
          approvalStatus: data.approvalStatus || 'not_required',
          followUpCount: Number(data.followUpCount || 0),
          lastFollowUpAt: data.lastFollowUpAt || '',
          notes: data.notes || '',
        };
      });
      onData(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function saveUserApplication(
  uid: string,
  app: TrackedApplication
): Promise<void> {
  const id = cleanId(app.id);
  const path = `users/${uid}/applications/${id}`;
  const ref = doc(db, 'users', uid, 'applications', id);
  try {
    const snap = await getDoc(ref);
    const fields = {
      role: cap(app.role, 180) || 'Role',
      company: cap(app.company, 140) || 'Company',
      companyId: cap(app.companyId, 128),
      location: cap(app.location, 140),
      type: app.type,
      stage: app.stage,
      sentDate: cap(app.sentDate, 32),
      followUpDate: cap(app.followUpDate, 32),
      interviewDate: cap(app.interviewDate, 40),
      sourceUrl: cap(app.sourceUrl, 500),
      salaryRange: cap(app.salaryRange, 120),
      contactName: cap(app.contactName, 140),
      contactRole: cap(app.contactRole, 140),
      contactChannel: cap(app.contactChannel, 200),
      cvVersionId: cap(app.cvVersionId, 128),
      cvVersionName: cap(app.cvVersionName, 140),
      coverLetterUsed: cap(app.coverLetterUsed, 2000),
      responseReceived: Boolean(app.responseReceived),
      responseSummary: cap(app.responseSummary, 1000),
      responseSource: app.responseSource || 'none',
      nextAction: cap(app.nextAction, 300),
      approvalStatus: app.approvalStatus || 'not_required',
      followUpCount: Math.min(20, Math.max(0, Math.round(app.followUpCount || 0))),
      lastFollowUpAt: cap(app.lastFollowUpAt, 32),
      notes: cap(app.notes, 2000),
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
      await updateDoc(ref, fields);
    } else {
      await setDoc(ref, {
        id,
        ownerId: uid,
        dateAdded: cap(app.dateAdded, 32) || new Date().toISOString().slice(0, 10),
        ...fields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteUserApplication(uid: string, appId: string): Promise<void> {
  const id = cleanId(appId);
  const path = `users/${uid}/applications/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'applications', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// Watchlist CRUD
export function subscribeUserWatchlist(uid: string, onData: (items: WatchlistItem[]) => void) {
  const path = `users/${uid}/watchlist`;
  const q = query(collection(db, 'users', uid, 'watchlist'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list: WatchlistItem[] = snap.docs.map((d) => {
        const data = d.data() as any;
        return {
          id: data.id || d.id,
          kind: data.kind || 'company',
          label: data.label || '',
          country: data.country || '',
          sector: data.sector || '',
          lastChecked: data.lastChecked || '',
          lastSignalSummary: data.lastSignalSummary || '',
          unreadAlerts: Number(data.unreadAlerts || 0),
        };
      });
      onData(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function saveWatchlistItem(uid: string, item: WatchlistItem): Promise<void> {
  const id = cleanId(item.id);
  const path = `users/${uid}/watchlist/${id}`;
  const ref = doc(db, 'users', uid, 'watchlist', id);
  try {
    const snap = await getDoc(ref);
    const fields = {
      label: cap(item.label, 140) || 'Watchlist',
      country: cap(item.country, 80),
      sector: cap(item.sector, 120),
      lastChecked: cap(item.lastChecked, 40),
      lastSignalSummary: cap(item.lastSignalSummary, 1000),
      unreadAlerts: Math.min(500, Math.max(0, Math.round(item.unreadAlerts || 0))),
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
      await updateDoc(ref, fields);
    } else {
      await setDoc(ref, {
        id,
        ownerId: uid,
        kind: item.kind,
        ...fields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteWatchlistItem(uid: string, watchId: string): Promise<void> {
  const id = cleanId(watchId);
  const path = `users/${uid}/watchlist/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'watchlist', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// Employer / Recruiter Job Postings
export function subscribeOpenCompanyJobs(onData: (items: CompanyJobDoc[]) => void) {
  const path = 'companyJobs';
  const q = query(collection(db, 'companyJobs'), where('status', '==', 'open'));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => ({ ...(d.data() as CompanyJobDoc), id: d.id })));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function publishCompanyJob(
  recruiterId: string,
  job: Omit<CompanyJobDoc, 'id' | 'recruiterId' | 'status' | 'verificationStatus'>
): Promise<string> {
  const id = cleanId(`cjob_${Date.now()}`);
  const path = `companyJobs/${id}`;
  try {
    const hasOfficialUrl = /^https?:\/\/.+\..+/i.test(job.companyWebsite || '');
    await setDoc(doc(db, 'companyJobs', id), {
      id,
      recruiterId,
      companyName: cap(job.companyName, 140) || 'Company',
      companyWebsite: cap(job.companyWebsite, 300),
      title: cap(job.title, 180) || 'Position',
      country: cap(job.country, 80) || 'International',
      city: cap(job.city, 80) || 'Remote',
      workMode: job.workMode,
      contractType: job.contractType,
      experienceLevel: cap(job.experienceLevel, 60),
      degreeRequired: cap(job.degreeRequired, 140),
      salaryRange: cap(job.salaryRange, 120),
      skills: capList(job.skills, 25, 60),
      languages: capList(job.languages, 10, 60),
      description: cap(job.description, 4000) || 'Role description',
      visaSponsorship: cap(job.visaSponsorship, 60),
      verificationStatus: hasOfficialUrl ? 'Partially Verified' : 'Unverified',
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function closeCompanyJob(jobId: string): Promise<void> {
  const id = cleanId(jobId);
  const path = `companyJobs/${id}`;
  try {
    await updateDoc(doc(db, 'companyJobs', id), {
      status: 'closed',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// Opt-in Public Candidate Directory
export function subscribePublicCandidates(onData: (items: PublicCandidateDoc[]) => void) {
  const path = 'publicCandidates';
  const q = query(
    collection(db, 'publicCandidates'),
    where('isOpenToRecruiters', '==', true)
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as PublicCandidateDoc));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

// Direct Messaging (Candidate <-> Recruiter)
export function subscribeUserConversations(
  uid: string,
  onData: (items: ConversationDoc[]) => void
) {
  const map = new Map<string, ConversationDoc>();
  const emit = () => onData(Array.from(map.values()));

  const qCand = query(collection(db, 'conversations'), where('candidateId', '==', uid));
  const qRec = query(collection(db, 'conversations'), where('recruiterId', '==', uid));

  const unsub1 = onSnapshot(
    qCand,
    (snap) => {
      snap.docs.forEach((d) => map.set(d.id, d.data() as ConversationDoc));
      emit();
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'conversations')
  );

  const unsub2 = onSnapshot(
    qRec,
    (snap) => {
      snap.docs.forEach((d) => map.set(d.id, d.data() as ConversationDoc));
      emit();
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'conversations')
  );

  return () => {
    unsub1();
    unsub2();
  };
}

export async function createOrOpenConversation(params: {
  candidateId: string;
  recruiterId: string;
  candidateName: string;
  recruiterName: string;
  companyName: string;
  jobTitle: string;
}): Promise<string> {
  const id = cleanId(`conv_${params.candidateId.slice(0, 12)}_${params.recruiterId.slice(0, 12)}_${Date.now()}`);
  const path = `conversations/${id}`;
  try {
    await setDoc(doc(db, 'conversations', id), {
      id,
      candidateId: params.candidateId,
      recruiterId: params.recruiterId,
      candidateName: cap(params.candidateName, 120) || 'Candidate',
      recruiterName: cap(params.recruiterName, 120) || 'Recruiter',
      companyName: cap(params.companyName, 140) || 'Company',
      jobTitle: cap(params.jobTitle, 180) || 'Opportunity',
      lastMessage: '',
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function subscribeConversationMessages(
  conversationId: string,
  uid: string,
  onData: (items: MessageDoc[]) => void
) {
  const map = new Map<string, MessageDoc>();
  const emit = () => {
    const arr = Array.from(map.values()).sort((a, b) => {
      const ta = a.createdAt?.toMillis?.() ?? 0;
      const tb = b.createdAt?.toMillis?.() ?? 0;
      return ta - tb;
    });
    onData(arr);
  };

  const basePath = `conversations/${conversationId}/messages`;
  const qSent = query(collection(db, basePath), where('senderId', '==', uid));
  const qRecv = query(collection(db, basePath), where('recipientId', '==', uid));

  const unsub1 = onSnapshot(
    qSent,
    (snap) => {
      snap.docs.forEach((d) => map.set(d.id, d.data() as MessageDoc));
      emit();
    },
    (err) => handleFirestoreError(err, OperationType.LIST, basePath)
  );
  const unsub2 = onSnapshot(
    qRecv,
    (snap) => {
      snap.docs.forEach((d) => map.set(d.id, d.data() as MessageDoc));
      emit();
    },
    (err) => handleFirestoreError(err, OperationType.LIST, basePath)
  );

  return () => {
    unsub1();
    unsub2();
  };
}

export async function sendConversationMessage(params: {
  conversationId: string;
  senderId: string;
  recipientId: string;
  senderName: string;
  body: string;
}): Promise<void> {
  const messageId = cleanId(`msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  const msgPath = `conversations/${params.conversationId}/messages/${messageId}`;
  const cleanBody = cap(params.body, 2500);
  if (!cleanBody) return;

  try {
    await setDoc(doc(db, 'conversations', params.conversationId, 'messages', messageId), {
      id: messageId,
      conversationId: params.conversationId,
      senderId: params.senderId,
      recipientId: params.recipientId,
      senderName: cap(params.senderName, 120) || 'User',
      body: cleanBody,
      createdAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'conversations', params.conversationId), {
      lastMessage: cleanBody.slice(0, 480),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, msgPath);
  }
}

// GDPR Data Export & Complete Account Deletion (including owned companyJobs & archiving conversations)
export async function deleteAllUserCloudData(uid: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    const batch = writeBatch(db);
    const subcols = ['cvs', 'applications', 'watchlist'] as const;
    for (const sub of subcols) {
      const q = query(collection(db, 'users', uid, sub), where('ownerId', '==', uid));
      const snap = await getDocs(q);
      snap.docs.forEach((d) => batch.delete(d.ref));
    }

    // Delete any employer postings created by this user
    const ownedJobsSnap = await getDocs(
      query(collection(db, 'companyJobs'), where('recruiterId', '==', uid))
    );
    ownedJobsSnap.docs.forEach((d) => batch.delete(d.ref));

    // Archive any active conversations involving this user
    const [candConvs, recConvs] = await Promise.all([
      getDocs(query(collection(db, 'conversations'), where('candidateId', '==', uid))),
      getDocs(query(collection(db, 'conversations'), where('recruiterId', '==', uid))),
    ]);
    const archivedIds = new Set<string>();
    for (const d of [...candConvs.docs, ...recConvs.docs]) {
      if (!archivedIds.has(d.id) && (d.data() as any)?.status === 'active') {
        archivedIds.add(d.id);
        batch.update(d.ref, { status: 'archived', updatedAt: serverTimestamp() });
      }
    }

    const pubRef = doc(db, 'publicCandidates', uid);
    const pubSnap = await getDoc(pubRef);
    if (pubSnap.exists()) {
      batch.delete(pubRef);
    }
    batch.delete(doc(db, 'users', uid));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// ADMIN MODERATION & PLATFORM GOVERNANCE (Authorized Admin accounts only)
// -----------------------------------------------------------------------------
export const PRIMARY_SUPER_ADMIN_EMAIL = 'guerrierjeph0@gmail.com';
export const BOOTSTRAP_ADMIN_EMAIL = PRIMARY_SUPER_ADMIN_EMAIL;

export async function checkIsAdminUser(uid: string, email?: string | null): Promise<boolean> {
  if (email && email.toLowerCase() === PRIMARY_SUPER_ADMIN_EMAIL) return true;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export function subscribeAllCompanyJobsAdmin(onData: (items: CompanyJobDoc[]) => void) {
  const path = 'companyJobs';
  return onSnapshot(
    collection(db, 'companyJobs'),
    (snap) => {
      onData(snap.docs.map((d) => ({ ...(d.data() as CompanyJobDoc), id: d.id })));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeAllUsersAdmin(onData: (items: UserAccountDoc[]) => void) {
  const path = 'users';
  return onSnapshot(
    collection(db, 'users'),
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const data = d.data() as any;
          return {
            uid: data.uid || d.id,
            email: data.email || '',
            fullName: data.fullName || 'Member',
            accountRole: data.accountRole || 'candidate',
            lang: data.lang || 'en',
            discoverable: Boolean(data.discoverable),
            gdprConsent: Boolean(data.gdprConsent),
            companyName: data.companyName || '',
            companyWebsite: data.companyWebsite || '',
            moderationStatus: data.moderationStatus || 'approved',
            moderationNote: data.moderationNote || '',
            profile: data.profile || undefined,
          };
        })
      );
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeAllAdminsFirestore(onData: (items: FirestoreAdminGrant[]) => void) {
  const path = 'admins';
  return onSnapshot(
    collection(db, 'admins'),
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const data = d.data() as any;
          return {
            uid: data.uid || d.id,
            email: data.email || '',
            grantedBy: data.grantedBy || '',
            note: data.note || '',
          };
        })
      );
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function adminGrantFirestoreAdmin(params: {
  uid: string;
  email: string;
  grantedBy: string;
  note?: string;
}): Promise<void> {
  const id = cleanId(params.uid);
  const path = `admins/${id}`;
  const ref = doc(db, 'admins', id);
  try {
    const snap = await getDoc(ref);
    const payload = {
      uid: id,
      email: cap(params.email, 200).toLowerCase(),
      grantedBy: cap(params.grantedBy, 200).toLowerCase() || BOOTSTRAP_ADMIN_EMAIL,
      note: cap(params.note, 300) || 'Nommé administrateur',
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function adminRevokeFirestoreAdmin(uid: string): Promise<void> {
  const id = cleanId(uid);
  const path = `admins/${id}`;
  try {
    await deleteDoc(doc(db, 'admins', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function adminModerateFirestoreUser(
  uid: string,
  updates: {
    accountRole?: AccountRole;
    moderationStatus?: 'approved' | 'pending' | 'rejected' | 'suspended';
    moderationNote?: string;
  }
): Promise<void> {
  const id = cleanId(uid);
  const path = `users/${id}`;
  try {
    const payload: Record<string, any> = { updatedAt: serverTimestamp() };
    if (updates.accountRole) payload.accountRole = updates.accountRole;
    if (updates.moderationStatus) payload.moderationStatus = updates.moderationStatus;
    if (typeof updates.moderationNote === 'string') {
      payload.moderationNote = cap(updates.moderationNote, 400);
    }
    await updateDoc(doc(db, 'users', id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function adminFetchFirestoreUserDetails(uid: string): Promise<{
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
}> {
  const [cvsSnap, appsSnap] = await Promise.all([
    getDocs(collection(db, 'users', uid, 'cvs')),
    getDocs(collection(db, 'users', uid, 'applications')),
  ]);
  return {
    cvs: cvsSnap.docs.map((d) => {
      const data = d.data() as any;
      return {
        id: data.id || d.id,
        versionName: data.versionName || 'CV',
        fullName: data.fullName || '',
        headline: data.headline || '',
        location: data.location || '',
        skillsCount: Array.isArray(data.skills) ? data.skills.length : 0,
        updatedAt: data.updatedDate || '',
      };
    }),
    trackedApplications: appsSnap.docs.map((d) => {
      const data = d.data() as any;
      return {
        id: data.id || d.id,
        company: data.company || '',
        role: data.role || '',
        stage: data.stage || '',
        type: data.type || '',
        dateAdded: data.dateAdded || '',
      };
    }),
  };
}

export function subscribeAllConversationsAdmin(onData: (items: ConversationDoc[]) => void) {
  const path = 'conversations';
  return onSnapshot(
    collection(db, 'conversations'),
    (snap) => {
      onData(snap.docs.map((d) => ({ ...(d.data() as ConversationDoc), id: d.id })));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function adminUpdateCompanyJob(
  jobId: string,
  updates: Partial<Pick<CompanyJobDoc, 'verificationStatus' | 'status'>>
): Promise<void> {
  const id = cleanId(jobId);
  const path = `companyJobs/${id}`;
  try {
    await updateDoc(doc(db, 'companyJobs', id), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function adminDeleteCompanyJob(jobId: string): Promise<void> {
  const id = cleanId(jobId);
  const path = `companyJobs/${id}`;
  try {
    await deleteDoc(doc(db, 'companyJobs', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

