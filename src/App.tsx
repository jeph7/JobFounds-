import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  AccountRole,
  CandidateProfile,
  CompanyJobDoc,
  ConversationDoc,
  CvDocument,
  HiddenOpportunity,
  JobListing,
  Lang,
  PublicCandidateDoc,
  TrackedApplication,
  WatchlistItem,
  WorkspaceTab,
} from './types';
import {
  initialApplications,
  initialCandidateProfile,
  initialCvDocuments,
  initialHiddenOpportunities,
  initialJobs,
  initialWatchlist,
  isLegacyDemoCv,
  isLegacyDemoProfile,
} from './data/initialData';
import { isRtlLang, t } from './i18n';
import { auth, signInWithGooglePopup, signOutUser } from './firebase';
import { LogOut, ShieldAlert } from 'lucide-react';
import {
  checkIsAdminUser,
  createOrOpenConversation,
  deleteAllUserCloudData,
  deleteUserApplication,
  deleteUserCv,
  deleteWatchlistItem,
  ensureUserAccount,
  saveCandidateProfileToFirestore,
  saveUserApplication,
  saveUserCv,
  saveWatchlistItem,
  sendConversationMessage,
  subscribeOpenCompanyJobs,
  subscribeOwnUserModeration,
  subscribePublicCandidates,
  subscribeUserApplications,
  subscribeUserConversations,
  subscribeUserCvs,
  subscribeUserWatchlist,
  syncPublicCandidateDirectory,
  updateUserAccount,
} from './utils/firestoreService';
import type { ApplicationModalTarget } from './components/ApplicationSubmissionModal';
import {
  analyzeCandidateProfileApi,
  AppAuthUser,
  authFetchCurrentSession,
  authLogout,
  BillingEntitlements,
  deleteServerWorkspace,
  fetchApplicationSubmissions,
  fetchBillingStatus,
  fetchServerEmployerJobs,
  fetchServerWorkspace,
  fetchUserNotifications,
  saveServerWorkspace,
  setAppSessionToken,
  syncBillingStatus,
  syncFirebaseDirectoryProfile,
  trackSiteVisit,
} from './utils/api';
import {
  evaluateFrontendProfileCompleteness,
  extractProfileFieldsFromCv,
} from './utils/profileCompleteness';
import { MobileBottomNav, Sidebar, TopHeader } from './components/Sidebar';
import { BrandLogo } from './components/ui';
import { OfflineIndicator } from './components/PWAInstallButton';
import { AuthModal, AuthModalMode } from './components/AuthModal';
import { LandingPage } from './components/LandingPage';
import { CookieConsentBanner } from './components/CookieConsentBanner';
import { LegalPages, type LegalRouteKey } from './components/LegalPages';
import { NotFoundPage } from './components/NotFoundPage';
import {
  type CookieConsentState,
  loadCookieConsent,
  saveCookieConsent,
  syncExternalAnalytics,
} from './utils/cookieConsent';

// Code-split workspace modules for fast initial paint and isolated vendor chunks
const GlobalJobSearch = lazy(() =>
  import('./components/GlobalJobSearch').then((m) => ({ default: m.GlobalJobSearch }))
);
const CompanyIntelligenceHub = lazy(() =>
  import('./components/CompanyIntelligenceHub').then((m) => ({ default: m.CompanyIntelligenceHub }))
);
const VerificationEngine = lazy(() =>
  import('./components/VerificationEngine').then((m) => ({ default: m.VerificationEngine }))
);
const CvBuilder = lazy(() =>
  import('./components/CvBuilder').then((m) => ({ default: m.CvBuilder }))
);
const AtsAnalyzer = lazy(() =>
  import('./components/AtsAnalyzer').then((m) => ({ default: m.AtsAnalyzer }))
);
const SmartMatching = lazy(() =>
  import('./components/SmartMatching').then((m) => ({ default: m.SmartMatching }))
);
const CampaignHub = lazy(() =>
  import('./components/CampaignHub').then((m) => ({ default: m.CampaignHub }))
);
const CareerHub = lazy(() =>
  import('./components/CareerHub').then((m) => ({ default: m.CareerHub }))
);
const WatchlistAlerts = lazy(() =>
  import('./components/WatchlistAlerts').then((m) => ({ default: m.WatchlistAlerts }))
);
const AccountPrivacyHub = lazy(() =>
  import('./components/AccountPrivacyHub').then((m) => ({ default: m.AccountPrivacyHub }))
);
const SettingsHub = lazy(() =>
  import('./components/SettingsHub').then((m) => ({ default: m.SettingsHub }))
);
const AdminDashboard = lazy(() =>
  import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);
const CompanyIntelModal = lazy(() =>
  import('./components/CompanyIntelModal').then((m) => ({ default: m.CompanyIntelModal }))
);
const ApplicationSubmissionModal = lazy(() =>
  import('./components/ApplicationSubmissionModal').then((m) => ({
    default: m.ApplicationSubmissionModal,
  }))
);
const ProfileOnboardingWizard = lazy(() =>
  import('./components/ProfileOnboardingWizard').then((m) => ({
    default: m.ProfileOnboardingWizard,
  }))
);

const STORAGE_KEYS = {
  profile: 'jobfonds_profile_v1',
  cvs: 'jobfonds_cvs_v1',
  apps: 'jobfonds_apps_v1',
  watchlist: 'jobfonds_watchlist_v1',
  lang: 'jobfonds_lang_v2',
  role: 'jobfonds_role_v1',
};

function loadStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapCompanyJobToListing(cj: CompanyJobDoc): JobListing {
  return {
    id: `employer-${cj.id}`,
    title: cj.title,
    company: cj.companyName,
    country: cj.country,
    city: cj.city,
    workMode: cj.workMode,
    contractType: cj.contractType,
    experienceLevel: cj.experienceLevel || 'Mid-level',
    degreeRequired: cj.degreeRequired || 'Not specified',
    salaryRange: cj.salaryRange || 'Disclosed on application',
    languages: cj.languages?.length ? cj.languages : ['English'],
    skills: cj.skills?.length ? cj.skills : [],
    publishedDate: new Date().toISOString().slice(0, 10),
    sourceName: 'JOBFOUNDS Employer Portal',
    sourceUrl: cj.companyWebsite || '',
    verificationStatus: cj.verificationStatus,
    verificationSummary:
      cj.verificationStatus === 'Partially Verified'
        ? 'Direct employer posting with official corporate website URL provided.'
        : 'Direct employer posting — independent domain verification recommended.',
    description: cj.description,
    recruiterHint: `Direct Employer Posting · ${cj.companyName}`,
    visaSponsorship: cj.visaSponsorship || 'Not specified',
    isEmployerDirect: true,
    recruiterId: cj.recruiterId,
  };
}

const LEGAL_ROUTE_MAP: Record<string, LegalRouteKey> = {
  '/mentions-legales': 'mentions-legales',
  '/confidentialite': 'confidentialite',
  '/cgu': 'cgu',
};

const KNOWN_SPA_PATHS = new Set<string>([
  '/',
  '/admin',
  '/mentions-legales',
  '/confidentialite',
  '/cgu',
  '/matching',
  '/jobs',
  '/cv',
  '/ats',
  '/companies',
  '/watchlist',
  '/verify',
  '/career',
  '/account',
  '/recruiter',
  '/messages',
]);

function normalizeAppPathname(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  return trimmed || '/';
}

export default function App() {
  const initialPathname =
    typeof window !== 'undefined' ? normalizeAppPathname(window.location.pathname) : '/';
  const isInitialAdminPath = initialPathname === '/admin';
  const [browserPath, setBrowserPath] = useState<string>(initialPathname);
  const [cookieConsent, setCookieConsent] = useState<CookieConsentState | null>(() =>
    loadCookieConsent()
  );
  const [cookieModalOpen, setCookieModalOpen] = useState(false);
  const [lang, setLang] = useState<Lang>(() => loadStored<Lang>(STORAGE_KEYS.lang, 'en'));
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(
    isInitialAdminPath ? 'admin' : 'matching'
  );
  const [jobBoostMode, setJobBoostMode] = useState<'campaigns' | 'matching'>('campaigns');
  const [campaignCreateSignal, setCampaignCreateSignal] = useState(0);
  const [campaignRefreshSignal, setCampaignRefreshSignal] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Firebase Auth (Google), Email/Password + 5-Digit Verified Auth, Admin & Cloud Account State
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [passwordUser, setPasswordUser] = useState<AppAuthUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(isInitialAdminPath);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('login');
  const [pendingNav, setPendingNav] = useState<{
    tab: WorkspaceTab;
    subTab?: 'tracker' | 'interview' | 'mobility';
  } | null>(isInitialAdminPath ? { tab: 'admin' } : null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [platformStatus, setPlatformStatus] = useState<{
    maintenanceMode: boolean;
    announcementBanner: string;
  }>({ maintenanceMode: false, announcementBanner: '' });
  const [blockedAccount, setBlockedAccount] = useState<{
    status: 'rejected' | 'suspended';
    note?: string;
    email?: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/platform/public-status', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setPlatformStatus({
          maintenanceMode: Boolean(data.maintenanceMode),
          announcementBanner: typeof data.announcementBanner === 'string' ? data.announcementBanner : '',
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeTab]);

  const navigateToPath = (nextPath: string) => {
    const normalized = normalizeAppPathname(nextPath);
    if (typeof window !== 'undefined' && normalizeAppPathname(window.location.pathname) !== normalized) {
      window.history.pushState({}, '', normalized);
    }
    setBrowserPath(normalized);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      setBrowserPath(normalizeAppPathname(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    syncExternalAnalytics(Boolean(cookieConsent?.analytics));
  }, [cookieConsent?.analytics]);

  const activeLegalRoute: LegalRouteKey | null = LEGAL_ROUTE_MAP[browserPath] ?? null;
  const isUnknownRoute = !KNOWN_SPA_PATHS.has(browserPath);
  const [accountRole, setAccountRole] = useState<AccountRole>(() =>
    loadStored<AccountRole>(STORAGE_KEYS.role, 'candidate')
  );
  const [discoverable, setDiscoverable] = useState(false);
  const [gdprConsent, setGdprConsent] = useState(true);
  const [companyName, setCompanyName] = useState('');
  const [companyWebsite, setCompanyWebsite] = useState('');

  // Workspace Data State
  const [jobs, setJobs] = useState<JobListing[]>(initialJobs);
  const [opportunities, setOpportunities] = useState<HiddenOpportunity[]>(
    initialHiddenOpportunities
  );
  const [profile, setProfile] = useState<CandidateProfile>(() => {
    const stored = loadStored<CandidateProfile>(STORAGE_KEYS.profile, initialCandidateProfile);
    return isLegacyDemoProfile(stored) ? initialCandidateProfile : stored;
  });
  const [cvVersions, setCvVersions] = useState<CvDocument[]>(() => {
    const stored = loadStored<CvDocument[]>(STORAGE_KEYS.cvs, initialCvDocuments);
    return Array.isArray(stored) ? stored.filter((cv) => !isLegacyDemoCv(cv)) : [];
  });
  const [activeCvId, setActiveCvId] = useState<string>(() => cvVersions[0]?.id ?? '');
  const [applications, setApplications] = useState<TrackedApplication[]>(() =>
    loadStored<TrackedApplication[]>(STORAGE_KEYS.apps, initialApplications)
  );
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>(() =>
    loadStored<WatchlistItem[]>(STORAGE_KEYS.watchlist, initialWatchlist)
  );

  // Live Multi-User Cloud Collections (Firestore) & Server Engine Notifications
  const [companyJobs, setCompanyJobs] = useState<CompanyJobDoc[]>([]);
  const [publicCandidates, setPublicCandidates] = useState<PublicCandidateDoc[]>([]);
  const [conversations, setConversations] = useState<ConversationDoc[]>([]);
  const [serverUnreadNotifs, setServerUnreadNotifs] = useState(0);

  // Cross-module handoff states
  const [careerSubTab, setCareerSubTab] = useState<'tracker' | 'interview' | 'mobility'>('tracker');
  const [careerSubTabSeq, setCareerSubTabSeq] = useState(0);
  const [verifyJobPrefill, setVerifyJobPrefill] = useState<JobListing | null>(null);
  const [tailorJobPrefill, setTailorJobPrefill] = useState<JobListing | null>(null);
  const [atsJobPrefill, setAtsJobPrefill] = useState<JobListing | null>(null);
  const [matchFocusedJob, setMatchFocusedJob] = useState<JobListing | null>(null);
  const [inspectedCompany, setInspectedCompany] = useState<{
    name: string;
    country?: string;
  } | null>(null);
  const [applicationModalTarget, setApplicationModalTarget] =
    useState<ApplicationModalTarget | null>(null);
  const [serverEmployerJobs, setServerEmployerJobs] = useState<CompanyJobDoc[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [entitlements, setEntitlements] = useState<BillingEntitlements | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [detectedFromCvKeys, setDetectedFromCvKeys] = useState<string[]>([]);
  const [quickGuideDismissed, setQuickGuideDismissed] = useState(false);

  const refreshServerEmployerJobs = () => {
    fetchServerEmployerJobs(100)
      .then((res) => setServerEmployerJobs(res.jobs || []))
      .catch(() => {});
  };

  useEffect(() => {
    refreshServerEmployerJobs();
  }, []);

  const seededRef = useRef<Record<string, boolean>>({});
  const pendingLocalCvsRef = useRef<Map<string, CvDocument>>(new Map());
  const hydratedPasswordUidRef = useRef<string | null>(null);
  const firebaseWorkspaceReadyRef = useRef(false);
  const passwordUserRef = useRef<AppAuthUser | null>(passwordUser);
  const cvVersionsRef = useRef(cvVersions);
  const profileRef = useRef(profile);
  const applicationsRef = useRef(applications);
  const watchlistRef = useRef(watchlist);
  const accountRoleRef = useRef(accountRole);
  const langRef = useRef(lang);
  const discoverableRef = useRef(discoverable);
  const gdprConsentRef = useRef(gdprConsent);
  const companyNameRef = useRef(companyName);
  const companyWebsiteRef = useRef(companyWebsite);

  passwordUserRef.current = passwordUser;
  cvVersionsRef.current = cvVersions;
  profileRef.current = profile;
  applicationsRef.current = applications;
  watchlistRef.current = watchlist;
  accountRoleRef.current = accountRole;
  langRef.current = lang;
  discoverableRef.current = discoverable;
  gdprConsentRef.current = gdprConsent;
  companyNameRef.current = companyName;
  companyWebsiteRef.current = companyWebsite;

  const hydratePasswordWorkspace = async (user: AppAuthUser) => {
    try {
      const res = await fetchServerWorkspace();
      const ws = res.workspace;
      if (ws) {
        if (ws.accountRole === 'candidate' || ws.accountRole === 'recruiter') {
          setAccountRole(ws.accountRole);
        }
        // Respect the user's explicit local language choice; default stays English unless explicitly switched.
        const hasExplicitLocalLang = Boolean(localStorage.getItem(STORAGE_KEYS.lang));
        if (!hasExplicitLocalLang && ws.lang && ['en', 'es', 'de', 'pt', 'ar'].includes(ws.lang)) {
          setLang(ws.lang as Lang);
        }
        setDiscoverable(Boolean(ws.discoverable));
        setGdprConsent(ws.gdprConsent !== false);
        setCompanyName(ws.companyName || '');
        setCompanyWebsite(ws.companyWebsite || '');

        if (ws.profile && !isLegacyDemoProfile(ws.profile)) {
          setProfile({
            ...ws.profile,
            fullName: ws.profile.fullName || user.fullName || '',
          });
        } else if (user.fullName && !profileRef.current.fullName) {
          setProfile((prev) => ({ ...prev, fullName: user.fullName }));
        }

        if (Array.isArray(ws.cvs)) {
          const cleanCvs = ws.cvs.filter((cv) => !isLegacyDemoCv(cv));
          setCvVersions(cleanCvs);
          setActiveCvId((curr) =>
            cleanCvs.some((c) => c.id === curr) ? curr : cleanCvs[0]?.id ?? ''
          );
        }
        if (Array.isArray(ws.applications)) {
          setApplications(ws.applications as TrackedApplication[]);
        }
        if (Array.isArray(ws.watchlist)) {
          setWatchlist(ws.watchlist as WatchlistItem[]);
        }
      } else {
        const mergedProfile: CandidateProfile = {
          ...profileRef.current,
          fullName: profileRef.current.fullName || user.fullName || '',
        };
        if (mergedProfile.fullName !== profileRef.current.fullName) {
          setProfile(mergedProfile);
        }
        await saveServerWorkspace({
          profile: mergedProfile,
          cvs: cvVersionsRef.current.filter((cv) => !isLegacyDemoCv(cv)),
          applications: applicationsRef.current,
          watchlist: watchlistRef.current,
          accountRole: user.accountRole || accountRoleRef.current,
          lang: langRef.current,
          discoverable: discoverableRef.current,
          gdprConsent: gdprConsentRef.current,
          companyName: companyNameRef.current,
          companyWebsite: companyWebsiteRef.current,
        }).catch(() => {});
      }
      hydratedPasswordUidRef.current = user.uid;
    } catch {
      // Allow subsequent saves even if initial load failed transiently
      hydratedPasswordUidRef.current = user.uid;
    }
  };

  const showNotice = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 3200);
  };

  // Document language + RTL sync (persist to localStorage only when user explicitly changes language)
  useEffect(() => {
    try {
      document.documentElement.lang = lang;
      document.documentElement.dir = isRtlLang(lang) ? 'rtl' : 'ltr';
    } catch {
      // ignore
    }
  }, [lang]);

  // LocalStorage mirror for offline/guest resilience
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.profile, JSON.stringify(profile));
    } catch {
      // ignore
    }
  }, [profile]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.cvs, JSON.stringify(cvVersions));
    } catch {
      // ignore
    }
  }, [cvVersions]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.apps, JSON.stringify(applications));
    } catch {
      // ignore
    }
  }, [applications]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.watchlist, JSON.stringify(watchlist));
    } catch {
      // ignore
    }
  }, [watchlist]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.role, JSON.stringify(accountRole));
    } catch {
      // ignore
    }
  }, [accountRole]);

  // Firebase Auth listener & Cloud Firestore subscriptions
  useEffect(() => {
    let unsubs: Array<() => void> = [];

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      unsubs.forEach((fn) => fn());
      unsubs = [];
      firebaseWorkspaceReadyRef.current = false;
      setAuthUser(user);

      if (!user) {
        if (!passwordUserRef.current?.emailVerified) {
          setIsAdmin(false);
          setServerUnreadNotifs(0);
          setBlockedAccount(null);
        }
        setCompanyJobs([]);
        setPublicCandidates([]);
        setConversations([]);
        return;
      }

      try {
        const [account, firestoreAdminFlag, serverSession] = await Promise.all([
          ensureUserAccount({
            uid: user.uid,
            email: user.email || '',
            displayName: user.displayName || profileRef.current.fullName,
            lang: langRef.current,
            defaultProfile: profileRef.current,
          }),
          checkIsAdminUser(user.uid, user.email),
          authFetchCurrentSession().catch(() => ({
            authenticated: false,
            blocked: false,
            moderationStatus: undefined,
            moderationNote: undefined,
            error: undefined,
            user: undefined,
          })),
        ]);

        const isOwnerAccount =
          (user.email || '').trim().toLowerCase() === 'guerrierjeph0@gmail.com';
        const isFsBlocked =
          !isOwnerAccount &&
          (account.moderationStatus === 'rejected' || account.moderationStatus === 'suspended');
        const isServerBlocked = !isOwnerAccount && Boolean(serverSession.blocked);

        const unsubModeration = subscribeOwnUserModeration(user.uid, (modInfo) => {
          if (isOwnerAccount) return;
          if (modInfo.moderationStatus === 'rejected' || modInfo.moderationStatus === 'suspended') {
            setBlockedAccount({
              status: modInfo.moderationStatus,
              note: modInfo.moderationNote,
              email: user.email || '',
            });
            setIsAdmin(false);
            setCompanyJobs([]);
            setPublicCandidates([]);
            setConversations([]);
          } else {
            authFetchCurrentSession()
              .then((fresh) => {
                if (fresh.blocked) {
                  setBlockedAccount({
                    status: fresh.moderationStatus || 'suspended',
                    note: fresh.moderationNote || fresh.error || '',
                    email: user.email || '',
                  });
                } else {
                  setBlockedAccount(null);
                }
              })
              .catch(() => {});
          }
        });

        if (isFsBlocked || isServerBlocked) {
          const status = isFsBlocked
            ? (account.moderationStatus as 'rejected' | 'suspended')
            : serverSession.moderationStatus || 'suspended';
          const note =
            (isFsBlocked ? account.moderationNote : serverSession.moderationNote) ||
            serverSession.error ||
            '';
          setBlockedAccount({
            status,
            note,
            email: user.email || '',
          });
          setIsAdmin(false);
          setServerUnreadNotifs(0);
          setCompanyJobs([]);
          setPublicCandidates([]);
          setConversations([]);
          unsubs = [unsubModeration];
          return;
        }

        setBlockedAccount(null);
        setIsAdmin(Boolean(firestoreAdminFlag || serverSession.user?.isAdmin));
        setAccountRole(account.accountRole);
        setDiscoverable(account.discoverable);
        setGdprConsent(account.gdprConsent);
        setCompanyName(account.companyName || '');
        setCompanyWebsite(account.companyWebsite || '');
        let resolvedProfile = profileRef.current;
        if (account.profile) {
          const cleanProfile = isLegacyDemoProfile(account.profile)
            ? { ...initialCandidateProfile, fullName: user.displayName || '' }
            : {
                ...account.profile,
                fullName: account.profile.fullName || user.displayName || '',
              };
          resolvedProfile = cleanProfile;
          setProfile(cleanProfile);
        } else if (user.displayName && !profileRef.current.fullName) {
          resolvedProfile = {
            ...profileRef.current,
            fullName: user.displayName || profileRef.current.fullName,
          };
          setProfile(resolvedProfile);
        }

        const unsubCvs = subscribeUserCvs(user.uid, (cloudCvs) => {
          const cleanCloudCvs = cloudCvs.filter((cv) => !isLegacyDemoCv(cv));
          const cloudIds = new Set(cleanCloudCvs.map((c) => c.id));
          // Remove pending entries once confirmed in Firestore
          for (const id of cloudIds) {
            pendingLocalCvsRef.current.delete(id);
          }

          if (cleanCloudCvs.length === 0 && !seededRef.current[`cvs_${user.uid}`]) {
            seededRef.current[`cvs_${user.uid}`] = true;
            const localRealCvs = cvVersionsRef.current.filter((cv) => !isLegacyDemoCv(cv));
            if (localRealCvs.length > 0) {
              localRealCvs.forEach((cv) => {
                pendingLocalCvsRef.current.set(cv.id, cv);
                saveUserCv(user.uid, cv).catch((err) => {
                  console.warn('Firestore CV seed sync deferred (kept locally + server):', err);
                });
              });
              return;
            }
          }

          // Merge any locally imported/edited CVs still pending cloud confirmation so an empty/stale snapshot NEVER wipes them
          const pendingList = Array.from(pendingLocalCvsRef.current.values()).filter(
            (cv) => !cloudIds.has(cv.id) && !isLegacyDemoCv(cv)
          );
          const mergedCvs = [...pendingList, ...cleanCloudCvs];
          setCvVersions(mergedCvs);
          setActiveCvId((curr) =>
            mergedCvs.some((c) => c.id === curr) ? curr : mergedCvs[0]?.id ?? ''
          );
        });

        const unsubApps = subscribeUserApplications(user.uid, (cloudApps) => {
          setApplications(cloudApps);
        });

        const unsubWatch = subscribeUserWatchlist(user.uid, (cloudWatch) => {
          setWatchlist(cloudWatch);
        });

        fetchUserNotifications()
          .then((res) => setServerUnreadNotifs(res.unreadCount || 0))
          .catch(() => {});

        const unsubCompanyJobs = subscribeOpenCompanyJobs((items) => {
          setCompanyJobs(items);
        });

        const unsubPublicCands = subscribePublicCandidates((items) => {
          setPublicCandidates(items);
        });

        const unsubConvs = subscribeUserConversations(user.uid, (items) => {
          setConversations(items);
        });

        // Mirror Google user directory & profile metadata into SQLite for unified Admin visibility
        firebaseWorkspaceReadyRef.current = true;
        syncFirebaseDirectoryProfile({
          fullName: account.fullName || user.displayName || resolvedProfile.fullName || '',
          accountRole: account.accountRole,
          lang: account.lang,
          discoverable: account.discoverable,
          gdprConsent: account.gdprConsent,
          companyName: account.companyName || '',
          companyWebsite: account.companyWebsite || '',
          profile: resolvedProfile,
          cvs: cvVersionsRef.current.filter((cv) => !isLegacyDemoCv(cv)),
          applications: applicationsRef.current,
          watchlist: watchlistRef.current,
        }).catch(() => {});

        unsubs = [
          unsubModeration,
          unsubCvs,
          unsubApps,
          unsubWatch,
          unsubCompanyJobs,
          unsubPublicCands,
          unsubConvs,
        ];
      } catch (err) {
        console.error('Cloud sync setup error:', err);
      }
    });

    return () => {
      unsubs.forEach((fn) => fn());
      unsubAuth();
    };
  }, []);

  // Keep Google (Firebase) user directory & workspace mirrored to SQLite for Email/Password Admins
  useEffect(() => {
    if (!authUser || blockedAccount) return;
    if (!firebaseWorkspaceReadyRef.current) return;

    const timer = window.setTimeout(() => {
      syncFirebaseDirectoryProfile({
        fullName: profile.fullName || authUser.displayName || '',
        accountRole,
        lang,
        discoverable,
        gdprConsent,
        companyName,
        companyWebsite,
        profile,
        cvs: cvVersions.filter((cv) => !isLegacyDemoCv(cv)),
        applications,
        watchlist,
      }).catch(() => {});
    }, 700);

    return () => window.clearTimeout(timer);
  }, [
    authUser,
    blockedAccount,
    profile,
    cvVersions,
    applications,
    watchlist,
    accountRole,
    lang,
    discoverable,
    gdprConsent,
    companyName,
    companyWebsite,
  ]);

  // Restore persistent HttpOnly cookie session for Email/Password users across page refreshes
  useEffect(() => {
    let cancelled = false;
    authFetchCurrentSession()
      .then(async (session) => {
        if (cancelled) return;
        if (session.blocked) {
          setAppSessionToken(null);
          setPasswordUser(null);
          setIsAdmin(false);
          setBlockedAccount({
            status: session.moderationStatus || 'suspended',
            note: session.moderationNote || session.error || '',
          });
          return;
        }
        if (!session.authenticated || !session.user) return;
        if (session.user.provider !== 'password') return;
        if (session.token) {
          setAppSessionToken(session.token);
        }
        setPasswordUser(session.user);
        if (session.user.emailVerified) {
          setIsAdmin(Boolean(session.user.isAdmin));
          setAccountRole(session.user.accountRole);
          await hydratePasswordWorkspace(session.user);
          fetchUserNotifications()
            .then((res) => {
              if (!cancelled) setServerUnreadNotifs(res.unreadCount || 0);
            })
            .catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Auto-persist workspace mutations to SQLite for verified Email/Password accounts
  useEffect(() => {
    if (authUser || blockedAccount) return;
    if (!passwordUser?.emailVerified) return;
    if (hydratedPasswordUidRef.current !== passwordUser.uid) return;

    const timer = window.setTimeout(() => {
      saveServerWorkspace({
        profile,
        cvs: cvVersions,
        applications,
        watchlist,
        accountRole,
        lang,
        discoverable,
        gdprConsent,
        companyName,
        companyWebsite,
      }).catch(() => {});
    }, 500);

    return () => window.clearTimeout(timer);
  }, [
    authUser,
    blockedAccount,
    passwordUser,
    profile,
    cvVersions,
    applications,
    watchlist,
    accountRole,
    lang,
    discoverable,
    gdprConsent,
    companyName,
    companyWebsite,
  ]);

  // Merge live employer postings from SQLite (Email/Password + Google) & Firestore
  const allCompanyJobs = useMemo(() => {
    const merged: CompanyJobDoc[] = [];
    const seen = new Set<string>();
    for (const item of [...serverEmployerJobs, ...companyJobs]) {
      const sig = `${item.recruiterId}::${item.companyName.toLowerCase()}::${item.title.toLowerCase()}`;
      if (seen.has(item.id) || seen.has(sig)) continue;
      seen.add(item.id);
      seen.add(sig);
      merged.push(item);
    }
    return merged;
  }, [serverEmployerJobs, companyJobs]);

  const mergedJobs = useMemo(() => {
    const employerListings = allCompanyJobs.map(mapCompanyJobToListing);
    const seenIds = new Set(employerListings.map((j) => j.id));
    return [...employerListings, ...jobs.filter((j) => !seenIds.has(j.id))];
  }, [allCompanyJobs, jobs]);

  const trackedKeys = useMemo(
    () =>
      new Set(
        applications.map((a) => `${a.company.toLowerCase()}::${a.role.toLowerCase()}`)
      ),
    [applications]
  );

  const alertCount = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const watchUnread = watchlist.reduce((sum, w) => sum + (w.unreadAlerts || 0), 0);
    const closedStages = new Set(['Archived', 'Offer', 'Offer Received', 'Rejected', 'Completed']);
    const dueCount = applications.filter(
      (a) => a.followUpDate && a.followUpDate <= todayStr && !closedStages.has(a.stage)
    ).length;
    return serverUnreadNotifs + watchUnread + dueCount;
  }, [serverUnreadNotifs, watchlist, applications]);

  // Unified Verified User Identity (MUST be email-verified to access the workspace)
  const verifiedAccount = useMemo(() => {
    if (authUser && authUser.emailVerified !== false) {
      return {
        uid: authUser.uid,
        email: authUser.email || '',
        displayName: authUser.displayName || profile.fullName || '',
        provider: 'firebase' as const,
      };
    }
    if (passwordUser && passwordUser.emailVerified) {
      return {
        uid: passwordUser.uid,
        email: passwordUser.email,
        displayName: passwordUser.fullName || profile.fullName || '',
        provider: 'password' as const,
      };
    }
    return null;
  }, [authUser, passwordUser, profile.fullName]);

  const isVerifiedSignedIn = Boolean(verifiedAccount);

  // Dynamic SEO title, description & robots indexability per route and language
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const isFr = lang === 'fr';
    let nextTitle = isFr
      ? 'JOBFOUNDS — Offres d’emploi internationales vérifiées & plateforme carrière'
      : 'JOBFOUNDS — Verified International Jobs & Career Platform';
    let nextDesc = isFr
      ? 'Plateforme internationale indépendante d’offres d’emploi vérifiées, préparation de CV ATS, suivi de candidatures et mise en relation directe employeurs.'
      : 'International verified job platform with live company openings, ATS resume preparation, application tracking, and direct employer recruitment.';
    let robotsContent = 'index, follow';

    if (activeLegalRoute === 'mentions-legales') {
      nextTitle = isFr ? 'Mentions légales — JOBFOUNDS' : 'Legal Notice — JOBFOUNDS';
      nextDesc = isFr
        ? 'Mentions légales, éditeur et informations d’hébergement de la plateforme JOBFOUNDS.'
        : 'Legal notice, publisher, and hosting disclosures for JOBFOUNDS.';
    } else if (activeLegalRoute === 'confidentialite') {
      nextTitle = isFr
        ? 'Politique de confidentialité & RGPD — JOBFOUNDS'
        : 'Privacy Policy & GDPR — JOBFOUNDS';
      nextDesc = isFr
        ? 'Politique de confidentialité, droits RGPD, sécurité des données et gestion des cookies sur JOBFOUNDS.'
        : 'Privacy policy, GDPR rights, data protection, and cookie controls on JOBFOUNDS.';
    } else if (activeLegalRoute === 'cgu') {
      nextTitle = isFr
        ? 'Conditions Générales d’Utilisation — JOBFOUNDS'
        : 'Terms of Use — JOBFOUNDS';
      nextDesc = isFr
        ? 'Conditions d’accès, abonnements Stripe et règles d’utilisation de la plateforme JOBFOUNDS.'
        : 'Terms of access, Stripe billing, and platform usage rules for JOBFOUNDS.';
    } else if (isUnknownRoute) {
      nextTitle = isFr ? '404 Page introuvable — JOBFOUNDS' : '404 Page Not Found — JOBFOUNDS';
      robotsContent = 'noindex, nofollow';
    } else if (browserPath === '/admin' || (isVerifiedSignedIn && activeTab === 'admin')) {
      nextTitle = 'Administration — JOBFOUNDS';
      robotsContent = 'noindex, nofollow';
    }

    document.title = nextTitle;
    const descMeta = document.querySelector('meta[name="description"]');
    if (descMeta) descMeta.setAttribute('content', nextDesc);
    let robotsMeta = document.querySelector('meta[name="robots"]');
    if (!robotsMeta) {
      robotsMeta = document.createElement('meta');
      robotsMeta.setAttribute('name', 'robots');
      document.head.appendChild(robotsMeta);
    }
    robotsMeta.setAttribute('content', robotsContent);
  }, [lang, activeLegalRoute, isUnknownRoute, browserPath, isVerifiedSignedIn, activeTab]);

  // Consent-gated visit analytics (only fires after explicit RGPD cookie consent)
  const visitorIdRef = useRef<string>('');
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!cookieConsent?.analytics) return;
    if (!visitorIdRef.current) {
      let storedId = '';
      try {
        storedId = localStorage.getItem('jf_visitor_id') || '';
        if (!storedId) {
          storedId =
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
              ? `v_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`
              : `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
          localStorage.setItem('jf_visitor_id', storedId);
        }
      } catch {
        storedId = `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      }
      visitorIdRef.current = storedId;
    }

    const trackedPath = isVerifiedSignedIn
      ? activeTab === 'admin'
        ? '/admin'
        : `/${activeTab}`
      : browserPath;

    void trackSiteVisit({
      visitorId: visitorIdRef.current,
      path: trackedPath,
      referrer: document.referrer || '',
      lang,
    });
  }, [cookieConsent?.analytics, isVerifiedSignedIn, verifiedAccount?.uid, activeTab, lang, browserPath]);

  // Fetch server-verified subscription entitlements whenever the verified account changes
  // and sync immediately when returning from Stripe Checkout or Customer Portal.
  useEffect(() => {
    if (!verifiedAccount?.uid) {
      setEntitlements(null);
      return;
    }
    let cancelled = false;
    const params = new URLSearchParams(window.location.search);
    const billingParam = params.get('billing');
    const sessionId = params.get('session_id') || undefined;
    const returningFromStripe = billingParam === 'success' || billingParam === 'portal';

    const loadBilling = async () => {
      try {
        if (returningFromStripe) {
          const synced = await syncBillingStatus(sessionId).catch(() => null);
          if (!cancelled && synced?.entitlements) {
            setEntitlements(synced.entitlements);
          }
          if (!cancelled && billingParam === 'success') {
            setActiveTab('account');
            if (synced?.synced) {
              showNotice(
                langRef.current === 'fr'
                  ? 'Votre abonnement Stripe a été activé avec succès.'
                  : 'Your Stripe subscription is now active.'
              );
            }
          }
          if (!cancelled && window.history?.replaceState) {
            window.history.replaceState({}, '', window.location.pathname);
          }
        }
        const status = await fetchBillingStatus();
        if (!cancelled && status?.entitlements) {
          setEntitlements(status.entitlements);
        }
      } catch {
        // non-blocking
      }
    };
    void loadBilling();
    return () => {
      cancelled = true;
    };
  }, [verifiedAccount?.uid, isAdmin]);

  const openAuthFlow = (
    mode: AuthModalMode,
    destination?: { tab: WorkspaceTab; subTab?: 'tracker' | 'interview' | 'mobility' }
  ) => {
    if (destination) {
      setPendingNav(destination);
    }
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  };

  const applyPendingNavigation = (fallbackTab: WorkspaceTab = 'matching') => {
    const dest = pendingNav;
    setPendingNav(null);
    const resolvedTab =
      dest?.tab && dest.tab !== 'home' && dest.tab !== 'recruiters' && dest.tab !== 'hidden'
        ? dest.tab
        : fallbackTab;
    if (resolvedTab === 'career' && dest?.subTab) {
      setCareerSubTab(dest.subTab);
      setCareerSubTabSeq((s) => s + 1);
    }
    setActiveTab(resolvedTab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Auth Actions
  const handleOpenLoginModal = () => {
    openAuthFlow('login');
  };

  const handleGoogleSignIn = async () => {
    try {
      await signInWithGooglePopup();
      setAuthModalOpen(false);
      showNotice(
        lang === 'fr'
          ? 'Connecté à votre espace cloud JOBFOUNDS.'
          : 'Signed in to your JOBFOUNDS cloud workspace.'
      );
      if (activeTab === 'home' || activeTab === 'recruiters' || activeTab === 'hidden' || pendingNav) {
        applyPendingNavigation('matching');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete Google sign-in.';
      showNotice(msg);
      throw err;
    }
  };

  const handlePasswordAuthenticated = (user: AppAuthUser, token: string) => {
    hydratedPasswordUidRef.current = null;
    setAppSessionToken(token);
    setPasswordUser(user);
    setIsAdmin(Boolean(user.isAdmin));
    setAccountRole(user.accountRole);
    if (user.fullName && !profile.fullName) {
      setProfile((prev) => ({ ...prev, fullName: user.fullName }));
    }
    setAuthModalOpen(false);
    hydratePasswordWorkspace(user).catch(() => {});
    fetchUserNotifications()
      .then((res) => setServerUnreadNotifs(res.unreadCount || 0))
      .catch(() => {});
    showNotice(
      lang === 'fr'
        ? `Bienvenue ${user.fullName || user.email} ! Votre compte JOBFOUNDS est validé.`
        : `Welcome ${user.fullName || user.email}! Your JOBFOUNDS account is verified.`
    );
    applyPendingNavigation('matching');
  };

  const handlePasswordUnverified = (user: AppAuthUser, token: string) => {
    hydratedPasswordUidRef.current = null;
    setAppSessionToken(token);
    setPasswordUser(user);
  };

  const handleSignOut = async (reason?: 'manual' | 'inactivity') => {
    try {
      hydratedPasswordUidRef.current = null;
      firebaseWorkspaceReadyRef.current = false;
      await authLogout().catch(() => {});
      setPasswordUser(null);
      setAppSessionToken(null);
      setIsAdmin(false);
      setBlockedAccount(null);
      setServerUnreadNotifs(0);
      setPendingNav(null);
      if (authUser) {
        await signOutUser();
      }
      setActiveTab('matching');
      setAuthModalOpen(false);
      showNotice(
        reason === 'inactivity'
          ? langRef.current === 'fr'
            ? 'Vous avez été déconnecté automatiquement après 10 minutes d’inactivité.'
            : 'You were automatically signed out after 10 minutes of inactivity.'
          : langRef.current === 'fr'
            ? 'Vous êtes déconnecté de votre espace JOBFOUNDS.'
            : 'Signed out of your JOBFOUNDS workspace.'
      );
    } catch {
      // ignore
    }
  };

  // Keep signed-in users directly inside the workspace (never Accueil public, Espace Employeurs, or Opportunités cachées)
  useEffect(() => {
    if (!isVerifiedSignedIn) return;
    if (activeTab === 'home' || activeTab === 'recruiters' || activeTab === 'hidden') {
      setActiveTab('matching');
    }
  }, [isVerifiedSignedIn, activeTab]);

  // Automatic logout after 10 minutes of user inactivity
  const lastActivityRef = useRef<number>(Date.now());
  const handleSignOutRef = useRef(handleSignOut);
  handleSignOutRef.current = handleSignOut;

  useEffect(() => {
    const isAnySessionActive = isVerifiedSignedIn || Boolean(authUser) || Boolean(passwordUser);
    if (!isAnySessionActive) return;

    const INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000;
    lastActivityRef.current = Date.now();
    let lastRecorded = Date.now();
    let signedOutTriggered = false;

    const recordActivity = () => {
      const now = Date.now();
      if (now - lastRecorded >= 5000) {
        lastRecorded = now;
        lastActivityRef.current = now;
      }
    };

    const checkInactivity = () => {
      if (signedOutTriggered) return;
      if (Date.now() - lastActivityRef.current >= INACTIVITY_TIMEOUT_MS) {
        signedOutTriggered = true;
        void handleSignOutRef.current('inactivity');
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkInactivity();
      }
    };

    const activityEvents: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'touchstart',
      'scroll',
      'click',
    ];
    activityEvents.forEach((evt) => {
      window.addEventListener(evt, recordActivity, { passive: true });
    });
    document.addEventListener('visibilitychange', handleVisibilityChange);
    const intervalId = window.setInterval(checkInactivity, 15_000);

    return () => {
      activityEvents.forEach((evt) => {
        window.removeEventListener(evt, recordActivity);
      });
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.clearInterval(intervalId);
    };
  }, [isVerifiedSignedIn, authUser, passwordUser]);

  // Persisted Mutations (Local + Firestore when authenticated)
  const handleChangeLang = (nextLang: Lang) => {
    setLang(nextLang);
    try {
      localStorage.setItem(STORAGE_KEYS.lang, JSON.stringify(nextLang));
    } catch {
      // ignore storage quota errors
    }
    if (authUser) {
      updateUserAccount(authUser.uid, { lang: nextLang }).catch(() => {});
    }
  };

  const handleSaveProfileStrict = async (nextProfile: CandidateProfile): Promise<void> => {
    setProfile(nextProfile);
    if (authUser) {
      await saveCandidateProfileToFirestore(authUser.uid, nextProfile);
      if (discoverable) {
        syncPublicCandidateDirectory(authUser.uid, nextProfile, true).catch(() => {});
      }
    }
  };

  const handleSaveProfile = (nextProfile: CandidateProfile) => {
    void handleSaveProfileStrict(nextProfile).catch((err) => {
      console.error('Profile Firestore sync error:', err);
    });
  };

  const handleUpdateCvVersions = (nextVersions: CvDocument[]) => {
    const prevMap = new Map(cvVersions.map((c) => [c.id, c]));
    const nextIds = new Set(nextVersions.map((c) => c.id));
    // Track newly created/modified CVs so an asynchronous empty Firestore snapshot can never wipe them
    nextVersions.forEach((cv) => {
      const prev = prevMap.get(cv.id);
      if (!prev || JSON.stringify(prev) !== JSON.stringify(cv)) {
        pendingLocalCvsRef.current.set(cv.id, cv);
      }
    });
    cvVersions.forEach((oldCv) => {
      if (!nextIds.has(oldCv.id)) {
        pendingLocalCvsRef.current.delete(oldCv.id);
      }
    });

    setCvVersions(nextVersions);

    if (authUser) {
      nextVersions.forEach((cv) => {
        const prev = prevMap.get(cv.id);
        if (!prev || JSON.stringify(prev) !== JSON.stringify(cv)) {
          saveUserCv(authUser.uid, cv)
            .then(() => {
              // Keep pending until snapshot confirms, or clear if unchanged
            })
            .catch((err) => {
              console.warn('Firestore CV sync failed (kept locally & in server workspace):', err);
            });
        }
      });
      cvVersions.forEach((oldCv) => {
        if (!nextIds.has(oldCv.id)) {
          deleteUserCv(authUser.uid, oldCv.id).catch(() => {});
        }
      });
    }
  };

  const handleSaveApplication = (app: TrackedApplication) => {
    setApplications((prev) => {
      const exists = prev.some((a) => a.id === app.id);
      return exists ? prev.map((a) => (a.id === app.id ? app : a)) : [app, ...prev];
    });
    if (authUser) {
      saveUserApplication(authUser.uid, app).catch(() => {});
    }
  };

  const handleDeleteApplication = (id: string) => {
    setApplications((prev) => prev.filter((a) => a.id !== id));
    if (authUser) {
      deleteUserApplication(authUser.uid, id).catch(() => {});
    }
  };

  const handleSaveWatchItem = (item: WatchlistItem) => {
    setWatchlist((prev) => {
      const exists = prev.some((w) => w.id === item.id);
      return exists ? prev.map((w) => (w.id === item.id ? item : w)) : [item, ...prev];
    });
    if (authUser) {
      saveWatchlistItem(authUser.uid, item).catch(() => {});
    }
  };

  const handleDeleteWatchItem = (id: string) => {
    setWatchlist((prev) => prev.filter((w) => w.id !== id));
    if (authUser) {
      deleteWatchlistItem(authUser.uid, id).catch(() => {});
    }
  };

  const handleTrackJob = (job: JobListing) => {
    const key = `${job.company.toLowerCase()}::${job.title.toLowerCase()}`;
    if (trackedKeys.has(key)) {
      setActiveTab('career');
      return;
    }
    const followDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const newEntry: TrackedApplication = {
      id: `app_${Date.now()}`,
      role: job.title,
      company: job.company,
      location: `${job.city}, ${job.country}`,
      type: 'Confirmed Job',
      stage: 'Opportunity Identified',
      dateAdded: new Date().toISOString().slice(0, 10),
      publishedDate: job.publishedDate || undefined,
      followUpDate: followDate,
      sourceUrl: job.sourceUrl,
      salaryRange: job.salaryRange,
      notes: job.recruiterHint || '',
      approvalStatus: 'not_required',
    };
    handleSaveApplication(newEntry);
    showNotice(
      lang === 'fr'
        ? `Ajouté au CRM : ${job.company} — ${job.title}`
        : `Tracked in CRM: ${job.company} — ${job.title}`
    );
  };

  // Post-CV-Import Auto-Sync: save ALL extracted CV information directly into the user's profile & backend workspace
  const handleCvImported = (importedCv: CvDocument) => {
    const { mergedProfile, detectedFromCvKeys } = extractProfileFieldsFromCv(
      importedCv,
      profileRef.current
    );
    handleSaveProfile(mergedProfile);
    setDetectedFromCvKeys(detectedFromCvKeys);

    const nextCvs = [
      importedCv,
      ...cvVersionsRef.current.filter((c) => c.id !== importedCv.id && !isLegacyDemoCv(c)),
    ];

    // Flush immediately to server SQLite workspace so Campaigns recognize the registered CV right away
    if (authUser && !blockedAccount) {
      syncFirebaseDirectoryProfile({
        fullName: mergedProfile.fullName || authUser.displayName || '',
        accountRole,
        lang: langRef.current,
        discoverable,
        gdprConsent,
        companyName,
        companyWebsite,
        profile: mergedProfile,
        cvs: nextCvs,
        applications: applicationsRef.current,
        watchlist: watchlistRef.current,
      }).catch(() => {});
    } else if (passwordUser?.emailVerified && !blockedAccount) {
      saveServerWorkspace({
        profile: mergedProfile,
        cvs: nextCvs,
        applications: applicationsRef.current,
        watchlist: watchlistRef.current,
        accountRole,
        lang: langRef.current,
        discoverable,
        gdprConsent,
        companyName,
        companyWebsite,
      }).catch(() => {});
    }

    showNotice(
      langRef.current === 'fr'
        ? 'CV importé : toutes les informations de votre CV ont été enregistrées dans votre profil.'
        : 'CV imported: all information from your CV has been saved to your profile.'
    );

    analyzeCandidateProfileApi({
      profile: mergedProfile,
      cv: importedCv,
      lang: langRef.current,
      deepAi: Boolean(entitlements?.isPremium),
    })
      .then((res) => {
        handleSaveProfile({ ...mergedProfile, profileAnalysis: res.analysis });
      })
      .catch(() => {});
  };

  const handleRefreshApplicationsFromServer = () => {
    fetchApplicationSubmissions(60)
      .then((res) => {
        const subs = res.submissions || [];
        if (subs.length === 0) return;
        setApplications((prev) => {
          const next = [...prev];
          for (const sub of subs) {
            const exists = next.find(
              (a) =>
                a.submissionId === sub.id ||
                (a.company.toLowerCase() === sub.companyName.toLowerCase() &&
                  a.role.toLowerCase() === sub.roleTitle.toLowerCase())
            );
            const proofText = sub.transmitted
              ? `Reçu ${sub.id}${sub.providerMessageId ? ` · Preuve ${sub.providerMessageId}` : ''}`
              : 'Portail externe en attente de confirmation — aucun envoi fictif';
            if (!exists) {
              next.unshift({
                id: `app_sub_${sub.id}`,
                role: sub.roleTitle,
                company: sub.companyName,
                companyId: sub.companyId || undefined,
                location: 'International',
                type: sub.opportunityType === 'hidden_opportunity' ? 'Spontaneous' : 'Confirmed Job',
                stage: sub.transmitted
                  ? sub.deliveryStatus === 'transmitted_jobfounds_portal'
                    ? 'Receipt Confirmed'
                    : 'Application Sent'
                  : 'Awaiting Authorization',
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
            }
          }
          return next;
        });
      })
      .catch(() => {});
    fetchUserNotifications()
      .then((res) => setServerUnreadNotifs(res.unreadCount || 0))
      .catch(() => {});
  };

  const handleTrackSpontaneous = (opp: HiddenOpportunity) => {
    const roleLabel = opp.potentialRoles[0] || profile.currentTitle;
    const followDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const newEntry: TrackedApplication = {
      id: `app_spont_${Date.now()}`,
      role: roleLabel,
      company: opp.company,
      location: opp.location,
      type: 'Spontaneous',
      stage: 'Awaiting Authorization',
      dateAdded: new Date().toISOString().slice(0, 10),
      followUpDate: followDate,
      sourceUrl: opp.professionalContact.url || opp.sourceUrl,
      contactName: opp.professionalContact.nameOrDepartment,
      contactChannel: opp.professionalContact.channel,
      approvalStatus: 'pending_user_approval',
      notes: `${opp.classification} — ${opp.detectionReason}`,
    };
    handleSaveApplication(newEntry);
    showNotice(
      lang === 'fr'
        ? `Candidature spontanée préparée pour ${opp.company} (en attente de votre autorisation dans le CRM).`
        : `Spontaneous application prepared for ${opp.company} (awaiting your authorization in CRM).`
    );
  };

  // Account & GDPR handlers
  const handleChangeRole = (nextRole: AccountRole) => {
    setAccountRole(nextRole);
    if (authUser) {
      updateUserAccount(authUser.uid, { accountRole: nextRole }).catch(() => {});
    }
    showNotice(
      lang === 'fr' ? 'Rôle du compte mis à jour.' : 'Account role updated.'
    );
  };

  const handleToggleDiscoverable = (val: boolean) => {
    setDiscoverable(val);
    if (authUser) {
      updateUserAccount(authUser.uid, { discoverable: val }).catch(() => {});
      syncPublicCandidateDirectory(authUser.uid, profile, val)
        .then(() => {
          showNotice(
            val
              ? lang === 'fr'
                ? 'Profil anonymisé visible aux recruteurs.'
                : 'PII-safe profile published to recruiter directory.'
              : lang === 'fr'
                ? 'Profil retiré de l’annuaire recruteurs.'
                : 'Profile removed from recruiter directory.'
          );
        })
        .catch(() => {});
    }
  };

  const handleToggleGdpr = (val: boolean) => {
    setGdprConsent(val);
    if (authUser) {
      updateUserAccount(authUser.uid, { gdprConsent: val }).catch(() => {});
    }
  };

  const handleSaveCompanyInfo = (name: string, website: string) => {
    setCompanyName(name);
    setCompanyWebsite(website);
    if (authUser) {
      updateUserAccount(authUser.uid, {
        companyName: name,
        companyWebsite: website,
      }).catch(() => {});
    }
    showNotice(
      lang === 'fr' ? 'Informations entreprise enregistrées.' : 'Company details saved.'
    );
  };

  const handleDeleteAllData = async () => {
    hydratedPasswordUidRef.current = null;
    if (passwordUser) {
      await deleteServerWorkspace(true).catch(() => {});
      await authLogout().catch(() => {});
    }
    setPasswordUser(null);
    setAppSessionToken(null);
    setIsAdmin(false);
    setPendingNav(null);
    if (authUser) {
      await deleteAllUserCloudData(authUser.uid);
      await signOutUser();
    }
    Object.values(STORAGE_KEYS).forEach((key) => {
      try {
        localStorage.removeItem(key);
      } catch {
        // ignore
      }
    });
    setProfile(initialCandidateProfile);
    setCvVersions(initialCvDocuments);
    setActiveCvId('');
    setApplications(initialApplications);
    setWatchlist(initialWatchlist);
    setDiscoverable(false);
    setCompanyName('');
    setCompanyWebsite('');
    setActiveTab('home');
    showNotice(
      lang === 'fr'
        ? 'Toutes vos données personnelles ont été effacées (RGPD).'
        : 'All personal data erased in accordance with GDPR.'
    );
  };

  const tr = t(lang);

  const handleTopPrimaryAction = async () => {
    if (activeTab === 'matching') {
      setJobBoostMode('campaigns');
      setCampaignCreateSignal((s) => s + 1);
      return;
    }
    if (activeTab === 'cv') {
      const currentCv = cvVersions.find((v) => v.id === activeCvId) ?? cvVersions[0];
      if (currentCv) {
        const { exportCvAsPdf } = await import('./utils/exportCv');
        exportCvAsPdf(currentCv, lang);
        showNotice(lang === 'fr' ? 'Export PDF téléchargé.' : 'PDF exported.');
      }
      return;
    }
    if (activeTab === 'companies' || activeTab === 'settings') {
      setActiveTab('matching');
      return;
    }
    if (activeTab === 'jobs') {
      setActiveTab('matching');
      return;
    }
    if (activeTab === 'verify') {
      setActiveTab('ats');
      return;
    }
    if (activeTab === 'ats') {
      setActiveTab('cv');
      return;
    }
    if (activeTab === 'watchlist') {
      setActiveTab('companies');
      return;
    }
    setActiveTab('jobs');
  };

  const handleAddCompanyToWatchlist = (
    compName: string,
    compCountry: string,
    sector: string
  ) => {
    const newItem: WatchlistItem = {
      id: `watch_${Date.now()}`,
      kind: 'company',
      label: compName,
      country: compCountry || 'International',
      sector: sector || 'Technology',
      unreadAlerts: 0,
      lastChecked: new Date().toISOString().slice(0, 10),
      lastSignalSummary:
        lang === 'fr'
          ? 'Ajouté depuis la fiche d’intelligence entreprise.'
          : 'Added from Company Intelligence brief.',
    };
    handleSaveWatchItem(newItem);
    showNotice(
      lang === 'fr'
        ? `${compName} ajouté à votre veille stratégique.`
        : `${compName} added to your strategic watchlist.`
    );
  };

  const handleVerifyCompanyFromModal = (compName: string, website: string) => {
    setVerifyJobPrefill({
      id: `verify-comp-${Date.now()}`,
      title: 'Corporate Domain & Recruiting Verification',
      company: compName,
      country: inspectedCompany?.country || 'International',
      city: '',
      workMode: 'Hybrid',
      contractType: 'Full-time',
      experienceLevel: 'All levels',
      degreeRequired: 'Not specified',
      salaryRange: 'Not specified',
      languages: ['English'],
      skills: [],
      publishedDate: new Date().toISOString().slice(0, 10),
      sourceName: compName,
      sourceUrl: website,
      verificationStatus: 'Unverified',
      verificationSummary: '',
      description: `Independent corporate authenticity check for ${compName} (${website}).`,
    });
    setInspectedCompany(null);
    setActiveTab('verify');
  };

  const handleSaveTailoredCv = (tailored: CvDocument) => {
    const nextVersions = [tailored, ...cvVersions.filter((v) => v.id !== tailored.id)];
    handleUpdateCvVersions(nextVersions);
    setActiveCvId(tailored.id);
    showNotice(
      lang === 'fr'
        ? `Version de CV adaptée enregistrée : ${tailored.versionName}`
        : `Tailored CV version saved: ${tailored.versionName}`
    );
  };

  const handleSendDirectEmployerMessage = async (params: {
    recruiterId: string;
    companyName: string;
    roleTitle: string;
    messageBody: string;
  }): Promise<boolean> => {
    if (!authUser) return false;
    const convId = await createOrOpenConversation({
      candidateId: authUser.uid,
      recruiterId: params.recruiterId,
      candidateName: authUser.displayName || profile.fullName || 'Candidate',
      recruiterName: params.companyName,
      companyName: params.companyName,
      jobTitle: params.roleTitle,
    });
    await sendConversationMessage({
      conversationId: convId,
      senderId: authUser.uid,
      recipientId: params.recruiterId,
      senderName: authUser.displayName || profile.fullName || 'Candidate',
      body: params.messageBody,
    });
    return true;
  };

  const workspaceFallback = (
    <div className="bg-white border border-jf-border rounded-xl p-8 space-y-4 animate-pulse">
      <div className="h-6 bg-jf-soft rounded w-1/3" />
      <div className="h-4 bg-jf-ice rounded w-2/3" />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4">
        <div className="h-28 bg-jf-ice rounded-lg" />
        <div className="h-28 bg-jf-ice rounded-lg" />
        <div className="h-28 bg-jf-ice rounded-lg" />
      </div>
    </div>
  );

  // Hard Lockout Screen for Suspended or Rejected Accounts (enforced across client, server APIs & Firestore rules)
  if (blockedAccount) {
    const isRejected = blockedAccount.status === 'rejected';
    return (
      <div className="min-h-screen bg-jf-ice flex items-center justify-center p-6">
        <div className="w-full max-w-lg bg-white border border-rose-200 rounded-2xl shadow-lg p-8 space-y-6 text-center">
          <div className="flex justify-center">
            <BrandLogo size="md" />
          </div>
          <div className="w-14 h-14 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-7 h-7 text-rose-600" />
          </div>
          <div className="space-y-2">
            <h1 className="font-display text-2xl font-bold text-jf-navy">
              {isRejected
                ? lang === 'fr'
                  ? 'Accès refusé par un administrateur'
                  : 'Account Rejected by Administrator'
                : lang === 'fr'
                  ? 'Compte temporairement suspendu'
                  : 'Account Temporarily Suspended'}
            </h1>
            {blockedAccount.email && (
              <p className="text-xs font-medium text-slate-500">{blockedAccount.email}</p>
            )}
            <p className="text-sm text-slate-600 leading-relaxed">
              {isRejected
                ? lang === 'fr'
                  ? "Votre compte JOBFOUNDS a été refusé par l'équipe d'administration. L'accès à la plateforme et à ses services est bloqué."
                  : 'Your JOBFOUNDS account has been rejected by an administrator. Access to the workspace and APIs is disabled.'
                : lang === 'fr'
                  ? "Votre compte JOBFOUNDS est actuellement suspendu par un administrateur. Vous ne pouvez plus accéder à l'espace de travail tant qu'un administrateur ne l'a pas réactivé."
                  : 'Your JOBFOUNDS account is currently suspended by an administrator. Workspace access remains blocked until re-approved.'}
            </p>
          </div>
          {blockedAccount.note && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-left">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-rose-700 mb-1">
                {lang === 'fr' ? 'Motif indiqué par l’administrateur' : 'Administrator Note'}
              </p>
              <p className="text-sm text-rose-900">{blockedAccount.note}</p>
            </div>
          )}
          <div className="pt-2 flex justify-center">
            <button
              type="button"
              onClick={() => void handleSignOut('manual')}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-jf-navy text-white text-sm font-semibold hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              {lang === 'fr' ? 'Se déconnecter' : 'Sign out'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const cookieBannerEl = (
    <CookieConsentBanner
      lang={lang}
      consent={cookieConsent}
      forceOpen={cookieModalOpen}
      onSaveChoice={(analytics) => {
        const saved = saveCookieConsent(analytics);
        setCookieConsent(saved);
        setCookieModalOpen(false);
      }}
      onCloseModal={() => setCookieModalOpen(false)}
      onOpenPrivacy={() => {
        setCookieModalOpen(false);
        navigateToPath('/confidentialite');
      }}
    />
  );

  if (activeLegalRoute) {
    return (
      <>
        <LegalPages
          route={activeLegalRoute}
          lang={lang}
          onChangeLang={handleChangeLang}
          onNavigateLegal={(nextRoute) => navigateToPath(`/${nextRoute}`)}
          onGoHome={() => navigateToPath('/')}
          onOpenCookiePrefs={() => setCookieModalOpen(true)}
        />
        {cookieBannerEl}
      </>
    );
  }

  if (isUnknownRoute) {
    return (
      <>
        <NotFoundPage
          pathname={browserPath}
          lang={lang}
          onGoHome={() => navigateToPath('/')}
          onOpenLegal={(nextRoute) => navigateToPath(`/${nextRoute}`)}
        />
        {cookieBannerEl}
      </>
    );
  }

  // Public Home Page (original LandingPage) with modal Auth flow
  if (!isVerifiedSignedIn) {
    const needsVerify = Boolean(passwordUser && !passwordUser.emailVerified);
    const modalOpen = authModalOpen || needsVerify;
    const modalMode: AuthModalMode = needsVerify ? 'verify' : authModalMode;

    return (
      <>
        <LandingPage
          lang={lang}
          onChangeLang={handleChangeLang}
          jobsCount={mergedJobs.length}
          hiddenCount={opportunities.length}
          trackedCount={applications.length}
          signedInEmail={verifiedAccount?.email ?? null}
          onNavigate={(tab, subTab) => openAuthFlow('login', { tab, subTab })}
          onSelectPersona={(role, targetTab) => {
            setAccountRole(role);
            openAuthFlow('register', { tab: targetTab });
          }}
          onSignIn={() => openAuthFlow('login')}
          onStartRegister={() => openAuthFlow('register')}
          onOpenLegalPage={(route) => navigateToPath(`/${route}`)}
          onOpenCookiePrefs={() => setCookieModalOpen(true)}
        />

        <AuthModal
          open={modalOpen}
          initialMode={modalMode}
          lang={lang}
          onChangeLang={handleChangeLang}
          pendingEmail={needsVerify && passwordUser ? passwordUser.email : ''}
          onClose={() => {
            if (!needsVerify) {
              setAuthModalOpen(false);
            }
          }}
          onAuthenticated={handlePasswordAuthenticated}
          onUnverifiedSession={handlePasswordUnverified}
          onGoogleSignIn={handleGoogleSignIn}
        />

        <OfflineIndicator lang={lang} />
        {cookieBannerEl}

        {toastMessage && (
          <div
            role="status"
            className="fixed bottom-5 right-5 z-50 px-4 py-2.5 bg-jf-navy border border-jf-sky/40 text-white text-xs font-medium rounded-lg shadow-md"
          >
            {toastMessage}
          </div>
        )}
      </>
    );
  }

  const handleSelectWorkspaceTab = (
    tab: WorkspaceTab,
    subTab?: 'tracker' | 'interview' | 'mobility'
  ) => {
    if (tab === 'home' || tab === 'recruiters' || tab === 'hidden') {
      setActiveTab('matching');
      if (browserPath === '/admin') {
        navigateToPath('/');
      }
      return;
    }
    setActiveTab(tab);
    if (tab === 'admin' && browserPath !== '/admin') {
      navigateToPath('/admin');
    } else if (tab !== 'admin' && browserPath === '/admin') {
      navigateToPath('/');
    }
    if (subTab) {
      setCareerSubTab(subTab);
      setCareerSubTabSeq((s) => s + 1);
    }
  };

  const isJobBoostView =
    activeTab === 'matching' ||
    activeTab === 'companies' ||
    activeTab === 'watchlist';
  const isCvBoostView = activeTab === 'cv' || activeTab === 'ats';
  const isJobBoardView =
    activeTab === 'jobs' ||
    activeTab === 'verify' ||
    (activeTab === 'career' && careerSubTab === 'tracker');
  const isWarmCanvasHub =
    (activeTab === 'matching' && jobBoostMode === 'campaigns') ||
    activeTab === 'cv' ||
    (activeTab === 'career' && careerSubTab === 'interview');

  return (
    <div className="min-h-screen flex bg-jf-ice text-jf-navy">
      <Sidebar
        activeTab={activeTab}
        careerSubTab={careerSubTab}
        onSelectTab={handleSelectWorkspaceTab}
        lang={lang}
        onToggleLang={handleChangeLang}
        profile={profile}
        trackedCount={applications.length}
        alertCount={alertCount}
        messageCount={conversations.length}
        signedInEmail={verifiedAccount?.email ?? null}
        entitlements={entitlements}
        isAdmin={isAdmin}
        onSignIn={handleOpenLoginModal}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col min-h-screen pb-14 lg:pb-0">
        {!isWarmCanvasHub && (
          <TopHeader
            activeTab={activeTab}
            careerSubTab={careerSubTab}
            lang={lang}
            signedInEmail={verifiedAccount?.email ?? null}
            entitlements={entitlements}
            onOpenAccount={() => handleSelectWorkspaceTab('account')}
            onOpenMobile={() => setMobileMenuOpen(true)}
            primaryActionLabel={tr.topActions[activeTab]}
            onPrimaryAction={() => void handleTopPrimaryAction()}
          />
        )}

        <main
          className={`flex-1 w-full mx-auto ${
            isWarmCanvasHub
              ? 'max-w-[1220px] px-5 sm:px-10 lg:px-12 py-7 sm:py-10'
              : 'max-w-[1360px] px-4 sm:px-8 py-6 sm:py-8'
          }`}
        >
          {(platformStatus.maintenanceMode || platformStatus.announcementBanner.trim()) && (
            <div
              role="status"
              className={`mb-5 px-4 py-3 rounded-xl border text-xs sm:text-sm font-medium flex flex-wrap items-center justify-between gap-2 ${
                platformStatus.maintenanceMode
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-sky-50 border-sky-200 text-jf-navy'
              }`}
            >
              <span>
                {platformStatus.maintenanceMode
                  ? platformStatus.announcementBanner.trim() ||
                    (lang === 'fr'
                      ? 'Maintenance en cours — certaines fonctionnalités sont temporairement suspendues.'
                      : 'Scheduled maintenance in progress — some features are temporarily paused.')
                  : platformStatus.announcementBanner.trim()}
              </span>
              {platformStatus.maintenanceMode && isAdmin && (
                <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-amber-200 text-amber-950">
                  Mode maintenance actif (accès Admin conservé)
                </span>
              )}
            </div>
          )}
          {/* Unified 4-Module Segmented Sub-Navigation Bars (hidden on clean warm-canvas hubs so titles open cleanly edge-to-edge) */}
          {isJobBoostView && !isWarmCanvasHub && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3 bg-white border border-jf-border rounded-xl p-2">
              <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Job-Boost views">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'matching' && jobBoostMode === 'campaigns'}
                  onClick={() => {
                    setJobBoostMode('campaigns');
                    setActiveTab('matching');
                  }}
                  className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    activeTab === 'matching' && jobBoostMode === 'campaigns'
                      ? 'bg-jf-navy text-white'
                      : 'text-slate-600 hover:bg-jf-ice hover:text-jf-navy'
                  }`}
                >
                  {lang === 'fr' ? 'Mes campagnes' : 'My Campaigns'}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'matching' && jobBoostMode === 'matching'}
                  onClick={() => {
                    setJobBoostMode('matching');
                    setActiveTab('matching');
                  }}
                  className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    activeTab === 'matching' && jobBoostMode === 'matching'
                      ? 'bg-jf-navy text-white'
                      : 'text-slate-600 hover:bg-jf-ice hover:text-jf-navy'
                  }`}
                >
                  {lang === 'fr' ? 'Recommandations' : 'Recommended'}
                </button>
                {(
                  [
                    { id: 'companies', label: lang === 'fr' ? 'Entreprises qui recrutent' : 'Hiring Companies' },
                    { id: 'watchlist', label: lang === 'fr' ? 'Alertes & Suivi' : 'Alerts & Radar' },
                  ] as Array<{ id: WorkspaceTab; label: string }>
                ).map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === sub.id}
                    onClick={() => setActiveTab(sub.id)}
                    className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                      activeTab === sub.id
                        ? 'bg-jf-navy text-white'
                        : 'text-slate-600 hover:bg-jf-ice hover:text-jf-navy'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>
              {entitlements?.quotas && (
                <button
                  type="button"
                  onClick={() => setActiveTab('account')}
                  className="px-3 py-1.5 rounded-lg bg-jf-ice border border-jf-border text-xs font-medium text-jf-navy hover:border-jf-blue transition-colors cursor-pointer tabular-nums"
                >
                  {lang === 'fr' ? 'Envoi encadré : ' : 'Controlled dispatch: '}
                  {entitlements.quotas.monthlyAutoLimit < 0
                    ? lang === 'fr'
                      ? 'Illimité'
                      : 'Unlimited'
                    : entitlements.quotas.monthlyAutoLimit === 0
                      ? lang === 'fr'
                        ? 'Offre payante'
                        : 'Paid plan'
                      : `${entitlements.quotas.remainingAuto ?? 0}/${entitlements.quotas.monthlyAutoLimit}`}
                </button>
              )}
            </div>
          )}

          {isCvBoostView && !isWarmCanvasHub && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3 bg-white border border-jf-border rounded-xl p-2">
              <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="CV Boost views">
                {(
                  [
                    { id: 'cv', label: lang === 'fr' ? 'Mes CV générés' : 'My Generated CVs' },
                    { id: 'ats', label: lang === 'fr' ? 'Audit ATS & Adaptation au poste' : 'ATS Audit & Role Optimization' },
                  ] as Array<{ id: WorkspaceTab; label: string }>
                ).map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === sub.id}
                    onClick={() => setActiveTab(sub.id)}
                    className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                      activeTab === sub.id
                        ? 'bg-jf-navy text-white'
                        : 'text-slate-600 hover:bg-jf-ice hover:text-jf-navy'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>
              <span className="px-3 py-1.5 text-xs text-slate-600">
                {entitlements?.canUseProCvTemplates
                  ? lang === 'fr'
                    ? 'Modèles Pro & optimisation ATS débloqués'
                    : 'Pro templates & ATS tailoring unlocked'
                  : lang === 'fr'
                    ? 'Modèle standard inclus · Modèles Pro sur abonnement'
                    : 'Standard template included · Pro templates on paid plan'}
              </span>
            </div>
          )}

          {isJobBoardView && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3 bg-white border border-jf-border rounded-xl p-2">
              <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Job Board views">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'jobs'}
                  onClick={() => setActiveTab('jobs')}
                  className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    activeTab === 'jobs'
                      ? 'bg-jf-navy text-white'
                      : 'text-slate-600 hover:bg-jf-ice hover:text-jf-navy'
                  }`}
                >
                  {lang === 'fr' ? 'Offres vérifiées' : 'Verified Jobs'}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'verify'}
                  onClick={() => setActiveTab('verify')}
                  className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    activeTab === 'verify'
                      ? 'bg-jf-navy text-white'
                      : 'text-slate-600 hover:bg-jf-ice hover:text-jf-navy'
                  }`}
                >
                  {lang === 'fr' ? 'Vérifier une offre' : 'Verify Listing'}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'career' && careerSubTab === 'tracker'}
                  onClick={() => handleSelectWorkspaceTab('career', 'tracker')}
                  className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    activeTab === 'career' && careerSubTab === 'tracker'
                      ? 'bg-jf-navy text-white'
                      : 'text-slate-600 hover:bg-jf-ice hover:text-jf-navy'
                  }`}
                >
                  {lang === 'fr' ? `Mes candidatures (${applications.length})` : `My Applications (${applications.length})`}
                </button>
              </div>
              {entitlements?.quotas && (
                <button
                  type="button"
                  onClick={() => setActiveTab('account')}
                  className="px-3 py-1.5 rounded-lg bg-jf-ice border border-jf-border text-xs font-semibold text-jf-navy hover:border-jf-blue transition-colors cursor-pointer tabular-nums"
                >
                  {lang === 'fr' ? 'Quota candidatures : ' : 'Applications remaining: '}
                  {entitlements.quotas.monthlyManualLimit < 0
                    ? lang === 'fr'
                      ? 'Illimité'
                      : 'Unlimited'
                    : `${entitlements.quotas.remainingManual ?? 0} / ${entitlements.quotas.monthlyManualLimit}`}
                </button>
              )}
            </div>
          )}
          {isVerifiedSignedIn &&
            accountRole === 'candidate' &&
            !quickGuideDismissed &&
            !isJobBoostView &&
            !isCvBoostView &&
            !(activeTab === 'career' && careerSubTab === 'interview') &&
            activeTab !== 'account' &&
            activeTab !== 'settings' &&
            activeTab !== 'admin' &&
            (() => {
              const hasCv = cvVersions.length > 0;
              const hasProfileBasics = Boolean(
                (profile.currentTitle || profile.targetRole) &&
                  (profile.skills?.length || 0) > 0 &&
                  (profile.preferredCountries?.length || 0) > 0
              );
              const hasFirstApp = applications.length > 0;
              if (hasCv && hasProfileBasics && hasFirstApp) return null;
              const doneCount = (hasCv ? 1 : 0) + (hasProfileBasics ? 1 : 0) + (hasFirstApp ? 1 : 0);
              return (
                <div className="mb-6 bg-white border border-jf-border rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wide text-jf-blue">
                        {lang === 'fr'
                          ? `Démarrage guidé · ${doneCount}/3`
                          : `Guided Setup · ${doneCount}/3`}
                      </span>
                    </div>
                    <p className="text-sm text-jf-navy font-medium">
                      {lang === 'fr'
                        ? 'Suivez ces 3 étapes dans l’ordre pour activer votre matching et vos candidatures :'
                        : 'Follow these 3 steps in order to activate your matching and applications:'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveTab('cv')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        hasCv
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-jf-navy border-jf-navy text-white hover:bg-jf-dark'
                      }`}
                    >
                      {hasCv ? '✓ ' : '1. '}
                      {lang === 'fr' ? 'Importer / créer mon CV' : 'Import / Create CV'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setOnboardingOpen(true)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        hasProfileBasics
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : hasCv
                            ? 'bg-jf-blue border-jf-blue text-white hover:bg-jf-blue-hover'
                            : 'bg-jf-ice border-jf-border text-jf-navy hover:bg-jf-soft'
                      }`}
                    >
                      {hasProfileBasics ? '✓ ' : '2. '}
                      {lang === 'fr' ? 'Compléter mon profil' : 'Complete Profile'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('jobs')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        hasFirstApp
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : hasCv && hasProfileBasics
                            ? 'bg-jf-blue border-jf-blue text-white hover:bg-jf-blue-hover'
                            : 'bg-jf-ice border-jf-border text-jf-navy hover:bg-jf-soft'
                      }`}
                    >
                      {hasFirstApp ? '✓ ' : '3. '}
                      {lang === 'fr' ? 'Explorer & postuler' : 'Browse & Apply'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuickGuideDismissed(true)}
                      className="px-2 py-1.5 text-xs text-slate-400 hover:text-jf-navy cursor-pointer"
                      aria-label={lang === 'fr' ? 'Masquer le guide' : 'Dismiss guide'}
                    >
                      ×
                    </button>
                  </div>
                </div>
              );
            })()}
          <Suspense fallback={workspaceFallback}>
            {activeTab === 'jobs' && (
              <GlobalJobSearch
                lang={lang}
                jobs={mergedJobs}
                onJobsUpdate={setJobs}
                profile={profile}
                trackedKeys={trackedKeys}
                onTrackJob={handleTrackJob}
                onVerifyJob={(job) => {
                  setVerifyJobPrefill(job);
                  setActiveTab('verify');
                }}
                onTailorCvForJob={(job) => {
                  setTailorJobPrefill(job);
                  setActiveTab('cv');
                }}
                onAnalyzeAtsForJob={(job) => {
                  setAtsJobPrefill(job);
                  setActiveTab('ats');
                }}
                onOpenMatchForJob={(job) => {
                  setMatchFocusedJob(job);
                  setActiveTab('matching');
                }}
                onOpenCompanyIntel={(compName, compCountry) =>
                  setInspectedCompany({ name: compName, country: compCountry })
                }
                onOpenApplyModal={(target) => setApplicationModalTarget(target)}
                externalSearchTrigger={0}
              />
            )}

            {activeTab === 'companies' && (
              <CompanyIntelligenceHub
                lang={lang}
                signedIn={isVerifiedSignedIn}
                onRequireSignIn={handleOpenLoginModal}
                onCreateCrmApplication={handleSaveApplication}
                onOpenApplyModal={(target) => setApplicationModalTarget(target)}
                onNotify={showNotice}
              />
            )}

            {activeTab === 'verify' && (
              <VerificationEngine
                lang={lang}
                prefillJob={verifyJobPrefill}
                jobs={mergedJobs}
              />
            )}

            {activeTab === 'cv' && (
              <CvBuilder
                lang={lang}
                versions={cvVersions}
                activeVersionId={activeCvId}
                onSelectVersion={setActiveCvId}
                onUpdateVersions={handleUpdateCvVersions}
                targetJobPrefill={tailorJobPrefill}
                entitlements={entitlements}
                onUpgradePlan={() => setActiveTab('account')}
                onCvImported={handleCvImported}
              />
            )}

            {activeTab === 'ats' && (
              <AtsAnalyzer
                lang={lang}
                cvVersions={cvVersions}
                jobs={mergedJobs}
                prefillJob={atsJobPrefill}
                entitlements={entitlements}
                onUpgradePlan={() => setActiveTab('account')}
              />
            )}

            {activeTab === 'matching' && jobBoostMode === 'campaigns' && (
              <CampaignHub
                lang={lang}
                profile={profile}
                userUid={authUser?.uid || ''}
                cvVersions={cvVersions}
                activeCvId={activeCvId}
                signedIn={isVerifiedSignedIn}
                entitlements={entitlements}
                openCreateSignal={campaignCreateSignal}
                refreshSignal={campaignRefreshSignal}
                onSaveProfile={handleSaveProfileStrict}
                onRequireSignIn={handleOpenLoginModal}
                onUpgradePlan={() => setActiveTab('account')}
                onOpenCvImport={() => setActiveTab('cv')}
                onOpenApplyModal={(target) => setApplicationModalTarget(target)}
                onNotify={showNotice}
                onRefreshApplications={handleRefreshApplicationsFromServer}
              />
            )}

            {activeTab === 'matching' && jobBoostMode === 'matching' && (
              <SmartMatching
                lang={lang}
                profile={profile}
                onSaveProfile={handleSaveProfile}
                jobs={mergedJobs}
                focusedJob={matchFocusedJob}
                signedIn={isVerifiedSignedIn}
                onRequireSignIn={handleOpenLoginModal}
                onCreateCrmApplication={handleSaveApplication}
                onOpenApplyModal={(target) => setApplicationModalTarget(target)}
                onNotify={showNotice}
                entitlements={entitlements}
                primaryCv={cvVersions.find((v) => v.id === activeCvId) ?? cvVersions[0] ?? null}
                onUpgradePlan={() => setActiveTab('account')}
                onOpenOnboarding={() => setOnboardingOpen(true)}
                onRefreshApplications={handleRefreshApplicationsFromServer}
              />
            )}

            {activeTab === 'career' && (
              <CareerHub
                lang={lang}
                signedIn={isVerifiedSignedIn}
                userUid={authUser?.uid || passwordUser?.uid || undefined}
                googleSignedIn={Boolean(authUser)}
                onRequireSignIn={handleOpenLoginModal}
                onConnectGoogle={() => void handleGoogleSignIn()}
                onNotificationsChanged={() => {
                  fetchUserNotifications()
                    .then((res) => setServerUnreadNotifs(res.unreadCount || 0))
                    .catch(() => {});
                }}
                profile={profile}
                cvVersions={cvVersions}
                applications={applications}
                onSaveApplication={handleSaveApplication}
                onDeleteApplication={handleDeleteApplication}
                onOpenApplyModal={(target) => setApplicationModalTarget(target)}
                openAddFormSignal={0}
                initialSubTab={careerSubTab}
                subTabTrigger={careerSubTabSeq}
                focusedModule={careerSubTab === 'interview' ? 'interview' : 'tracker'}
                entitlements={entitlements}
                onUpgradePlan={() => setActiveTab('account')}
                onOpenCvStudio={() => setActiveTab('cv')}
              />
            )}

            {activeTab === 'watchlist' && (
              <WatchlistAlerts
                lang={lang}
                signedIn={isVerifiedSignedIn}
                googleSignedIn={Boolean(authUser)}
                profile={profile}
                watchlist={watchlist}
                onSaveWatchItem={handleSaveWatchItem}
                onDeleteWatchItem={handleDeleteWatchItem}
                applications={applications}
                onJumpToTracker={() => setActiveTab('career')}
                onRequireSignIn={handleOpenLoginModal}
                onConnectGoogle={() => void handleGoogleSignIn()}
                onUnreadCountChange={setServerUnreadNotifs}
                onNotify={showNotice}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsHub
                lang={lang}
                onChangeLang={handleChangeLang}
                profile={profile}
                userEmail={verifiedAccount?.email || ''}
                onSaveProfile={handleSaveProfile}
                onNotify={showNotice}
              />
            )}

            {activeTab === 'account' && (
              <AccountPrivacyHub
                lang={lang}
                onChangeLang={handleChangeLang}
                user={
                  verifiedAccount
                    ? {
                        uid: verifiedAccount.uid,
                        email: verifiedAccount.email,
                        displayName: verifiedAccount.displayName || profile.fullName,
                      }
                    : null
                }
                accountRole={accountRole}
                onChangeRole={handleChangeRole}
                discoverable={discoverable}
                onToggleDiscoverable={handleToggleDiscoverable}
                gdprConsent={gdprConsent}
                onToggleGdpr={handleToggleGdpr}
                companyName={companyName}
                companyWebsite={companyWebsite}
                onSaveCompanyInfo={handleSaveCompanyInfo}
                onSignIn={handleOpenLoginModal}
                onSignOut={() => void handleSignOut('manual')}
                onDeleteAllData={handleDeleteAllData}
                onBillingUpdated={(status) => {
                  if (status?.entitlements) setEntitlements(status.entitlements);
                }}
                onOpenCookiePrefs={() => setCookieModalOpen(true)}
                exportPayload={{
                  profile,
                  cvVersions,
                  applications,
                  watchlist,
                }}
              />
            )}

            {activeTab === 'admin' && (
              <AdminDashboard
                lang={lang}
                isAdmin={isAdmin}
                adminEmail={verifiedAccount?.email ?? null}
                onNotify={showNotice}
              />
            )}
          </Suspense>

          {isWarmCanvasHub && activeTab === 'cv' && (
            <div className="mt-10 pt-5 border-t border-jf-border flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
              <button
                type="button"
                onClick={() => setActiveTab('ats')}
                className="hover:text-jf-blue transition-colors cursor-pointer"
              >
                {lang === 'fr'
                  ? 'Ouvrir l’Audit ATS & Adaptation au poste →'
                  : 'Open ATS Audit & Role Optimization →'}
              </button>
            </div>
          )}
        </main>
      </div>

      <MobileBottomNav
        activeTab={activeTab}
        careerSubTab={careerSubTab}
        onSelectTab={handleSelectWorkspaceTab}
        onOpenMenu={() => setMobileMenuOpen(true)}
        lang={lang}
      />

      <OfflineIndicator lang={lang} />

      {inspectedCompany && (
        <Suspense fallback={null}>
          <CompanyIntelModal
            companyName={inspectedCompany.name}
            country={inspectedCompany.country}
            lang={lang}
            onClose={() => setInspectedCompany(null)}
            onAddToWatchlist={handleAddCompanyToWatchlist}
            onVerifyCompany={handleVerifyCompanyFromModal}
          />
        </Suspense>
      )}

      {applicationModalTarget && (
        <Suspense fallback={null}>
          <ApplicationSubmissionModal
            target={applicationModalTarget}
            lang={lang}
            profile={profile}
            cvVersions={cvVersions}
            signedIn={isVerifiedSignedIn}
            onRequireSignIn={handleOpenLoginModal}
            onSaveTailoredCv={handleSaveTailoredCv}
            onApplicationRecorded={(recordedApp) => {
              handleSaveApplication(recordedApp);
              setCampaignRefreshSignal((n) => n + 1);
              fetchBillingStatus()
                .then((res) => {
                  if (res?.entitlements) setEntitlements(res.entitlements);
                })
                .catch(() => {});
              showNotice(
                recordedApp.stage === 'Application Sent'
                  ? lang === 'fr'
                    ? `Candidature enregistrée comme envoyée pour ${recordedApp.company}.`
                    : `Application recorded as sent for ${recordedApp.company}.`
                  : lang === 'fr'
                    ? `Candidature enregistrée dans votre suivi CRM (${recordedApp.company}).`
                    : `Application tracked in your CRM (${recordedApp.company}).`
              );
            }}
            onSendDirectEmployerMessage={handleSendDirectEmployerMessage}
            entitlements={entitlements}
            onUpgradePlan={() => {
              setApplicationModalTarget(null);
              setActiveTab('account');
            }}
            onClose={() => {
              setApplicationModalTarget(null);
              setCampaignRefreshSignal((n) => n + 1);
            }}
          />
        </Suspense>
      )}

      {onboardingOpen && (
        <Suspense fallback={null}>
          <ProfileOnboardingWizard
            lang={lang}
            profile={profile}
            primaryCv={cvVersions.find((v) => v.id === activeCvId) ?? cvVersions[0] ?? null}
            detectedFromCvKeys={detectedFromCvKeys}
            onUpdateProfile={handleSaveProfile}
            onClose={() => setOnboardingOpen(false)}
            onCompleted={() => {
              setOnboardingOpen(false);
              showNotice(
                lang === 'fr'
                  ? 'Votre profil professionnel est complet.'
                  : 'Your professional profile is complete.'
              );
              setActiveTab('matching');
            }}
          />
        </Suspense>
      )}

      {cookieBannerEl}

      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-16 lg:bottom-5 right-5 z-50 px-4 py-2.5 bg-jf-navy border border-jf-sky/40 text-white text-xs font-medium rounded-lg shadow-md"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
