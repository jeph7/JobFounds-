import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookmarkPlus,
  Check,
  Compass,
  ExternalLink,
  Laptop,
  Mail,
  MapPin,
  Menu,
  Plus,
  RefreshCw,
  Search,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { AccountRole, CompanyJobDoc, JobListing, Lang, WorkspaceTab } from '../types';
import { SUPPORTED_LANGUAGES } from '../i18n';
import {
  BillingPlanItem,
  fetchBillingStatus,
  fetchLiveJobFeeds,
  fetchPublicVerifiedCompanies,
  fetchServerEmployerJobs,
  PublicVerifiedCompany,
  subscribeNewsletter,
} from '../utils/api';
import { safeExternalUrl } from '../utils/safeUrl';
import { BrandLogo } from './ui';
import { CareerBlogSection } from './CareerBlogSection';
import type { LegalRouteKey } from './LegalPages';

export type CareerSubTab = 'tracker' | 'interview' | 'mobility';

interface LandingPageProps {
  lang: Lang;
  onChangeLang: (lang: Lang) => void;
  jobsCount: number;
  hiddenCount: number;
  trackedCount: number;
  signedInEmail: string | null;
  onNavigate: (tab: WorkspaceTab, careerSubTab?: CareerSubTab) => void;
  onSelectPersona: (role: AccountRole, targetTab: WorkspaceTab) => void;
  onSignIn: () => void;
  onStartRegister: () => void;
  onOpenLegalPage?: (route: LegalRouteKey) => void;
  onOpenCookiePrefs?: () => void;
}

type InfoModalKey = 'about' | 'legal' | 'terms' | 'cgv' | 'privacy' | 'limits' | 'contact' | null;
type OfferPreset = 'all' | 'europe' | 'north_america' | 'remote' | 'direct';
type ContractSelectValue = 'all' | 'Full-time' | 'Remote' | 'Contract' | 'Internship' | 'Part-time';

interface PublicVerifiedOffer {
  id: string;
  title: string;
  company: string;
  location: string;
  workMode: string;
  contractType: string;
  salaryRange: string;
  source: string;
  sourceUrl: string;
  publishedDate: string;
  isDirectEmployer: boolean;
}

const FALLBACK_CONFIGURED_PLANS: BillingPlanItem[] = [
  {
    id: 'candidate_starter',
    audience: 'candidate',
    nameFr: 'Plan Professionnel',
    nameEn: 'Candidate Professional',
    priceMonthlyUsd: 15,
    priceLabelFr: '15,00 $ / mois',
    priceLabelEn: '$15.00 / month',
    descriptionFr: 'Pour accélérer vos candidatures manuelles avec un quota étendu et un suivi complet.',
    descriptionEn: 'Accelerate manual applications with an expanded monthly quota and structured tracking.',
    featuresFr: [
      'Quota mensuel étendu de candidatures manuelles vérifiées',
      'Recherche internationale d’offres vérifiées en direct',
      'Importation et édition illimitée de votre CV (PDF, DOCX)',
      'Simulations d’entretien avec rapport d’évaluation',
      'Veille des entreprises qui recrutent réellement',
    ],
    featuresEn: [
      'Expanded monthly manual application quota',
      'Live verified international job search',
      'Unlimited CV import & editing (PDF, DOCX)',
      'Interview simulations with structured evaluation reports',
      'Active hiring company watchlist & alerts',
    ],
    limitationsFr: [
      'Sans modèles de CV Pro, optimisation ATS avancée ni envoi encadré',
    ],
    limitationsEn: [
      'Excludes Pro CV templates, advanced ATS optimization, and controlled dispatch',
    ],
    recommended: false,
    configured: true,
  },
  {
    id: 'candidate_premium',
    audience: 'candidate',
    nameFr: 'Plan Premium',
    nameEn: 'Candidate Premium',
    priceMonthlyUsd: 29.99,
    priceLabelFr: '29,99 $ / mois',
    priceLabelEn: '$29.99 / month',
    descriptionFr: 'Toute la puissance JOBFOUNDS : Job-Boost, CV Boost Pro, Entretien et envoi encadré avec préparation de formulaires.',
    descriptionEn: 'Full JOBFOUNDS suite: Job-Boost, Pro CV Boost + ATS, Interview Coach, and controlled application dispatch.',
    featuresFr: [
      'Tout ce qui est inclus dans le Plan Professionnel',
      'Modèles de CV professionnels & optimisation ATS avancée',
      'Lettres de motivation ciblées et adaptation par offre',
      'Job-Boost complet : campagnes guidées & recherche étendue',
      'Envoi encadré + préparation automatique des réponses aux formulaires employeurs',
    ],
    featuresEn: [
      'Everything included in the Professional Plan',
      'Pro CV templates & advanced ATS optimization',
      'Tailored cover letters and role-specific CV alignment',
      'Full Job-Boost: guided campaigns & extended search',
      'Controlled dispatch & automated employer form response preparation',
    ],
    recommended: true,
    configured: true,
  },
];

function extractCleanDomain(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    const blockedHosts = [
      'remotive.com',
      'arbeitnow.com',
      'jobicy.com',
      'himalayas.app',
      'adzuna.com',
      'adzuna.fr',
      'adzuna.co.uk',
      'jooble.org',
      'workingnomads.com',
      'reliefweb.int',
      'linkedin.com',
      'indeed.com',
      'jobfounds.com',
    ];
    if (!host || blockedHosts.some((b) => host === b || host.endsWith(`.${b}`))) {
      return null;
    }
    return host;
  } catch {
    return null;
  }
}

function mapEmployerJobToPublicOffer(job: CompanyJobDoc & { createdAt?: string }): PublicVerifiedOffer {
  const safeUrl = safeExternalUrl(job.companyWebsite || '');
  return {
    id: `emp_${job.id}`,
    title: job.title,
    company: job.companyName,
    location: [job.city, job.country].filter(Boolean).join(', ') || 'International',
    workMode: job.workMode || 'Hybrid',
    contractType: job.contractType || 'Full-time',
    salaryRange: job.salaryRange || '',
    source: 'JOBFOUNDS Direct',
    sourceUrl: safeUrl || '',
    publishedDate: (job.createdAt || '').slice(0, 10),
    isDirectEmployer: true,
  };
}

function mapFeedJobToPublicOffer(job: JobListing): PublicVerifiedOffer {
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    location: [job.city, job.country].filter(Boolean).join(', ') || 'International',
    workMode: job.workMode || 'Remote',
    contractType: job.contractType || 'Full-time',
    salaryRange: job.salaryRange || '',
    source: job.sourceName || 'Verified Feed',
    sourceUrl: safeExternalUrl(job.sourceUrl || '') || '',
    publishedDate: (job.publishedDate || '').slice(0, 10),
    isDirectEmployer: false,
  };
}

function CompanyMark({ name, domain }: { name: string; domain: string | null }) {
  const [logoFailed, setLogoFailed] = useState(false);
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  if (domain && !logoFailed) {
    return (
      <span className="w-9 h-9 rounded-[10px] bg-white border border-[#E4E9F2] flex items-center justify-center shrink-0 overflow-hidden p-1.5">
        <img
          src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setLogoFailed(true)}
          className="w-full h-full object-contain"
        />
      </span>
    );
  }

  return (
    <span className="w-9 h-9 rounded-[10px] bg-[#EEF4FF] border border-[#DCE7FF] text-[#1D4ED8] font-display font-extrabold text-xs flex items-center justify-center shrink-0">
      {initials || 'JF'}
    </span>
  );
}

/**
 * Unboxed logo + wordmark link for the GetOnwardPass-style horizontal company banner.
 * Never fabricates a logo: if no verifiable official logo exists (or only a 16px generic icon),
 * displays solely the verified company name linked directly to its official HTTPS website.
 */
function VerifiedCompanyBannerItem({
  company,
  isClone = false,
}: {
  company: PublicVerifiedCompany;
  isClone?: boolean;
}) {
  const [logoVerified, setLogoVerified] = useState(true);
  const safeHref = safeExternalUrl(company.officialWebsite);
  if (!safeHref) return null;

  return (
    <a
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      tabIndex={isClone ? -1 : undefined}
      title={`${company.name} — ${company.domain}`}
      className="group inline-flex items-center gap-2.5 shrink-0 py-1.5 text-[#475569] hover:text-[#0B1220] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-md"
    >
      {logoVerified && company.logoDomain && (
        <img
          src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(company.logoDomain)}&sz=128`}
          alt={isClone ? '' : company.name}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={(e) => {
            if (e.currentTarget.naturalWidth <= 16) {
              setLogoVerified(false);
            }
          }}
          onError={() => setLogoVerified(false)}
          className="w-6 h-6 sm:w-[26px] sm:h-[26px] object-contain opacity-80 grayscale-[28%] group-hover:opacity-100 group-hover:grayscale-0 transition-all duration-200 shrink-0"
        />
      )}
      <span className="font-display font-bold text-[15.5px] sm:text-[17px] tracking-[-0.02em] whitespace-nowrap">
        {company.name}
      </span>
    </a>
  );
}

export function LandingPage({
  lang,
  onChangeLang,
  signedInEmail,
  onNavigate,
  onSelectPersona,
  onSignIn,
  onStartRegister,
  onOpenLegalPage,
  onOpenCookiePrefs,
}: LandingPageProps) {
  const isFr = lang === 'fr';
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [infoModal, setInfoModal] = useState<InfoModalKey>(null);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);

  // 1. REAL HERO SEARCH STATE
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCountry, setSearchCountry] = useState('');
  const [contractFilter, setContractFilter] = useState<ContractSelectValue>('all');
  const [heroMode, setHeroMode] = useState<'all' | 'remote' | 'direct'>('all');

  // 2. REAL LIVE OFFERS & VERIFIED DB COMPANIES
  const [allLiveOffers, setAllLiveOffers] = useState<PublicVerifiedOffer[]>([]);
  const [verifiedCompanies, setVerifiedCompanies] = useState<PublicVerifiedCompany[]>([]);
  const [loadingCompanies, setLoadingCompanies] = useState(true);
  const [loadingOffers, setLoadingOffers] = useState(true);
  const [offersError, setOffersError] = useState<string | null>(null);
  const [activePreset, setActivePreset] = useState<OfferPreset>('all');
  const [selectedCompanyFilter, setSelectedCompanyFilter] = useState<string | null>(null);
  const [savedOfferIds, setSavedOfferIds] = useState<string[]>([]);

  // 3. REAL CONFIGURED STRIPE PLANS FROM BACKEND
  const [serverPlans, setServerPlans] = useState<BillingPlanItem[]>(FALLBACK_CONFIGURED_PLANS);

  // 4. REAL NEWSLETTER SUBSCRIPTION STATE (POST /api/newsletter/subscribe)
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterHp, setNewsletterHp] = useState('');
  const newsletterFormOpenedAtRef = useRef(Date.now());
  const [newsletterSubmitting, setNewsletterSubmitting] = useState(false);
  const [newsletterFeedback, setNewsletterFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const scrollToSection = (sectionId: string) => {
    setMobileNavOpen(false);
    if (sectionId === 'top') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Fetch real configured Stripe billing catalog from backend
  useEffect(() => {
    let active = true;
    fetchBillingStatus()
      .then((res) => {
        if (!active) return;
        const candidatePlans = (res.plans || []).filter(
          (p) => p.id === 'candidate_starter' || p.id === 'candidate_premium'
        );
        if (candidatePlans.length > 0) {
          setServerPlans(candidatePlans);
        }
      })
      .catch(() => {
        // Keep exact fallback aligned with configured backend catalog
      });
    return () => {
      active = false;
    };
  }, []);

  // Fetch strictly verified real companies from the JOBFOUNDS database
  useEffect(() => {
    let active = true;
    setLoadingCompanies(true);
    fetchPublicVerifiedCompanies()
      .then((res) => {
        if (!active) return;
        const unique: PublicVerifiedCompany[] = [];
        const seen = new Set<string>();
        for (const item of res.companies || []) {
          const safeSite = safeExternalUrl(item.officialWebsite || '');
          const key = (item.logoDomain || item.domain || item.name).toLowerCase().trim();
          if (!safeSite || !item.name?.trim() || !key || seen.has(key)) continue;
          seen.add(key);
          unique.push({ ...item, officialWebsite: safeSite });
        }
        setVerifiedCompanies(unique);
      })
      .catch(() => {
        if (active) setVerifiedCompanies([]);
      })
      .finally(() => {
        if (active) setLoadingCompanies(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Load real live offers + registered employer jobs
  const loadLivePublicOffers = useCallback(
    async (queryStr = '', countryStr = '', contractVal: ContractSelectValue = 'all') => {
      setLoadingOffers(true);
      setOffersError(null);
      try {
        const effectiveWorkMode = contractVal === 'Remote' ? 'Remote' : undefined;
        const effectiveContract =
          contractVal !== 'all' && contractVal !== 'Remote' ? contractVal : undefined;

        const [feedsRes, employerRes] = await Promise.all([
          fetchLiveJobFeeds({
            query: queryStr.trim() || undefined,
            country: countryStr.trim() || undefined,
            workMode: effectiveWorkMode,
            contractType: effectiveContract,
          }).catch(() => ({ jobs: [] as JobListing[], activeProviders: [] as string[], fetchedAt: '' })),
          fetchServerEmployerJobs(40).catch(() => ({ jobs: [] as CompanyJobDoc[] })),
        ]);

        const directOffers = (employerRes.jobs || [])
          .filter((j) => j.status === 'open')
          .map((j) => mapEmployerJobToPublicOffer(j as CompanyJobDoc & { createdAt?: string }));
        const feedOffers = (feedsRes.jobs || []).map(mapFeedJobToPublicOffer);

        const seen = new Set<string>();
        const merged: PublicVerifiedOffer[] = [];
        for (const item of [...directOffers, ...feedOffers]) {
          const key = `${item.company.toLowerCase().trim()}::${item.title.toLowerCase().trim()}`;
          if (!item.title || !item.company || seen.has(key)) continue;
          seen.add(key);
          merged.push(item);
        }

        setAllLiveOffers(merged);
      } catch {
        setOffersError(
          isFr
            ? 'Impossible de charger les offres en direct pour le moment.'
            : 'Unable to load live verified openings right now.'
        );
      } finally {
        setLoadingOffers(false);
      }
    },
    [isFr]
  );

  useEffect(() => {
    void loadLivePublicOffers();
  }, [loadLivePublicOffers]);

  const handleHeroSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSelectedCompanyFilter(null);
    if (heroMode === 'remote' || contractFilter === 'Remote') {
      setActivePreset('remote');
    } else if (heroMode === 'direct') {
      setActivePreset('direct');
    } else {
      setActivePreset('all');
    }
    const effectiveContract: ContractSelectValue =
      heroMode === 'remote' ? 'Remote' : contractFilter;
    void loadLivePublicOffers(searchQuery, searchCountry, effectiveContract);
    scrollToSection('offres');
  };

  // Client-side filtered view over live dataset
  const filteredOffers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const loc = searchCountry.trim().toLowerCase();

    return allLiveOffers.filter((offer) => {
      if (selectedCompanyFilter && offer.company.toLowerCase() !== selectedCompanyFilter.toLowerCase()) {
        return false;
      }
      if (q) {
        const hay = `${offer.title} ${offer.company} ${offer.location} ${offer.contractType}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (loc) {
        const hayLoc = `${offer.location} ${offer.workMode}`.toLowerCase();
        if (!hayLoc.includes(loc)) return false;
      }
      if (contractFilter === 'Remote') {
        if (!/remote|télétravail|worldwide|anywhere/i.test(`${offer.workMode} ${offer.location}`)) {
          return false;
        }
      } else if (contractFilter !== 'all') {
        const ct = offer.contractType.toLowerCase();
        if (contractFilter === 'Full-time' && !/full|cdi|permanent/i.test(ct)) return false;
        if (contractFilter === 'Contract' && !/contract|freelance|cdd/i.test(ct)) return false;
        if (contractFilter === 'Internship' && !/intern|stage/i.test(ct)) return false;
        if (contractFilter === 'Part-time' && !/part|temps partiel/i.test(ct)) return false;
      }

      if (activePreset === 'remote') {
        return /remote|télétravail|worldwide|anywhere/i.test(`${offer.workMode} ${offer.location}`);
      }
      if (activePreset === 'direct') {
        return offer.isDirectEmployer;
      }
      if (activePreset === 'europe') {
        return /france|paris|germany|berlin|munich|uk|london|spain|madrid|barcelona|netherlands|amsterdam|belgium|switzerland|zurich|italy|portugal|ireland|dublin|europe|emea|poland|sweden|austria/i.test(
          offer.location
        );
      }
      if (activePreset === 'north_america') {
        return /usa|united states|new york|san francisco|austin|canada|toronto|montreal|vancouver|north america|us\b/i.test(
          offer.location
        );
      }
      return true;
    });
  }, [allLiveOffers, searchQuery, searchCountry, contractFilter, activePreset, selectedCompanyFilter]);

  const toggleSaveOffer = (id: string) => {
    setSavedOfferIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleNewsletterSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = newsletterEmail.trim().toLowerCase();
    if (!cleaned || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned)) {
      setNewsletterFeedback({
        type: 'error',
        message: isFr
          ? 'Veuillez saisir une adresse e-mail valide.'
          : 'Please enter a valid email address.',
      });
      return;
    }

    setNewsletterSubmitting(true);
    setNewsletterFeedback(null);
    try {
      const res = await subscribeNewsletter(cleaned, lang, 'landing_newsletter', {
        websiteHp: newsletterHp || undefined,
        elapsedMs: Math.max(0, Date.now() - newsletterFormOpenedAtRef.current),
      });
      setNewsletterFeedback({
        type: 'success',
        message: res.alreadySubscribed
          ? isFr
            ? 'Cette adresse est déjà inscrite à la veille JOBFOUNDS.'
            : 'This email is already subscribed to the JOBFOUNDS digest.'
          : isFr
            ? 'Inscription confirmée. Vous recevrez nos prochains guides carrière.'
            : 'Subscribed. You will receive our upcoming career guides.',
      });
      setNewsletterEmail('');
    } catch (err) {
      setNewsletterFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : isFr
              ? 'Impossible d’enregistrer votre inscription pour le moment.'
              : 'Unable to save your subscription right now.',
      });
    } finally {
      setNewsletterSubmitting(false);
    }
  };

  // Exact GetOnwardPass 4-card pastel gradient progression (.pf-card:nth-child(1..4))
  const audienceCards = [
    {
      id: 'jobseekers',
      icon: Compass,
      bgStyle: 'bg-[linear-gradient(94deg,#EEF4FF,rgba(255,255,255,0.65))] border-[#DCE7FF] hover:border-[#BBD0FF]',
      iconWrap: 'bg-white border-[#DCE7FF] text-[#2563EB]',
      title: isFr ? 'Candidats en recherche d’emploi' : 'Active job seekers',
      desc: isFr
        ? 'Trouvez des annonces fiables, créez un CV compatible ATS et pilotez chaque candidature sans tableau éparpillé.'
        : 'Browse verified listings, build an ATS-ready resume, and manage every application in one place.',
      onClick: () => onSelectPersona('candidate', 'jobs'),
    },
    {
      id: 'career-growth',
      icon: TrendingUp,
      bgStyle: 'bg-[linear-gradient(94deg,#F3F1FE,rgba(255,255,255,0.65))] border-[#E0DAFB] hover:border-[#C9BEF8]',
      iconWrap: 'bg-white border-[#E0DAFB] text-[#4F46E5]',
      title: isFr ? 'Professionnels souhaitant évoluer' : 'Professionals ready to grow',
      desc: isFr
        ? 'Évaluez votre positionnement salarial, préparez vos entretiens et ciblez des postes internationaux qualifiés.'
        : 'Benchmark international compensation, practice executive interviews, and target higher-impact roles.',
      onClick: () => onNavigate('matching'),
    },
    {
      id: 'remote-talent',
      icon: Laptop,
      bgStyle: 'bg-[linear-gradient(94deg,#EFFAF5,rgba(255,255,255,0.65))] border-[#CDEBDD] hover:border-[#AEDCC8]',
      iconWrap: 'bg-white border-[#CDEBDD] text-[#0E9F6E]',
      title: isFr ? 'Candidats en télétravail' : 'Remote & cross-border talent',
      desc: isFr
        ? 'Repérez les offres réellement ouvertes à distance, vérifiez les fuseaux horaires et clarifiez les règles de visa.'
        : 'Filter genuinely accessible remote roles, check time-zone fit, and review visa or work permit rules.',
      onClick: () => onNavigate('jobs'),
    },
    {
      id: 'interview-ready',
      icon: Users,
      bgStyle: 'bg-[linear-gradient(94deg,#FFF7ED,rgba(255,255,255,0.65))] border-[#FCD9A8] hover:border-[#F7C077]',
      iconWrap: 'bg-white border-[#FCD9A8] text-[#B45309]',
      title: isFr ? 'Préparation aux entretiens' : 'Interview preparation',
      desc: isFr
        ? 'Entraînez-vous avec des simulations réalistes adaptées à votre poste cible et recevez un bilan structuré.'
        : 'Practice realistic simulations tailored to your target role and receive a structured evaluation.',
      onClick: () => onNavigate('career', 'interview'),
    },
  ];

  const faqItems = isFr
    ? [
        {
          q: 'Les offres affichées sur JOBFOUNDS sont-elles réelles et vérifiées ?',
          a: 'Oui. Chaque annonce visible provient directement de flux internationaux actifs interrogés en temps réel ou d’entreprises inscrites sur JOBFOUNDS. Nous affichons systématiquement l’entreprise, la source et le lien officiel, sans jamais générer d’offres fictives.',
        },
        {
          q: 'Les outils d’optimisation modifient-ils ou inventent-ils mon expérience ?',
          a: 'Jamais. Les outils JOBFOUNDS (CV Builder, ATS Optimization, Interview Coach) s’appuient exclusivement sur les informations réelles de votre profil et de votre CV pour améliorer la clarté, la structure et l’adéquation avec l’offre visée.',
        },
        {
          q: 'Comment fonctionne la tarification et puis-je résilier à tout moment ?',
          a: 'Vous pouvez commencer gratuitement (consultation des offres, CV standard et quota mensuel de candidatures manuelles). Pour aller plus loin, deux formules mensuelles sans engagement sont disponibles : Professionnel à 15,00 $/mois et Premium à 29,99 $/mois, sécurisées par Stripe et résiliables en 1 clic.',
        },
        {
          q: 'Comment fonctionne l’envoi encadré sur les portails employeurs ?',
          a: 'JOBFOUNDS transmet automatiquement vos candidatures sur les canaux directs vérifiés (e-mails de recrutement et ATS compatibles) avec contrôle anti-doublon. Sur les portails externes protégés par compte obligatoire ou CAPTCHA (Workday, Greenhouse, Lever, LinkedIn, Indeed, etc.), JOBFOUNDS prépare automatiquement votre dossier, votre lettre et vos réponses au formulaire afin que vous puissiez valider et soumettre en un clic.',
        },
        {
          q: 'Puis-je suivre mes candidatures et les réponses des recruteurs au même endroit ?',
          a: 'Oui. Votre tableau de suivi centralise chaque candidature envoyée, les dates de relance, les échanges par e-mail liés à vos dossiers ainsi que vos notes d’entretien.',
        },
      ]
    : [
        {
          q: 'Are job openings on JOBFOUNDS real and verifiable?',
          a: 'Yes. Every opening shown comes directly from live international job feeds queried in real time or verified company career pages. We always display the company, source, and official listing link — zero fabricated roles.',
        },
        {
          q: 'Do the optimization tools fabricate skills or experience on my resume?',
          a: 'Never. JOBFOUNDS tools (CV Boost, ATS Optimization, Interview Coach) work strictly from your real profile and resume history to improve clarity, structure, and alignment with target roles.',
        },
        {
          q: 'How does pricing work and can I cancel anytime?',
          a: 'You can start for free (live job browsing, standard CV editing, and a monthly manual application quota). Two no-lock-in monthly plans are available: Candidate Professional at $15.00/month and Candidate Premium at $29.99/month, processed by Stripe and cancelable in 1 click.',
        },
        {
          q: 'How does controlled sending work on external employer portals?',
          a: 'JOBFOUNDS automatically sends applications over verified direct channels (recruiting emails and compatible ATS endpoints) with deduplication. On external portals protected by mandatory logins or CAPTCHAs (Workday, Greenhouse, Lever, LinkedIn, Indeed, etc.), JOBFOUNDS prepares your tailored materials and form answers so you can review and submit in one click.',
        },
        {
          q: 'Can I track applications and recruiter responses in one workspace?',
          a: 'Yes. Your tracker centralizes every application, follow-up reminder, related email updates, and interview note in one organized timeline.',
        },
      ];

  // Legal / Policy modals preserved intact
  const infoModalContent: Record<
    Exclude<InfoModalKey, null>,
    { title: string; paragraphs: string[]; actionLabel?: string; onAction?: () => void }
  > = {
    about: {
      title: isFr ? 'À propos de JOBFOUNDS' : 'About JOBFOUNDS',
      paragraphs: isFr
        ? [
            'JOBFOUNDS est une plateforme internationale d’accompagnement professionnel, de recherche d’emploi vérifiée, de mise en relation employeurs et de suivi des candidatures.',
            'Notre engagement repose sur la clarté : des sources identifiées, des liens officiels, une distinction honnête entre postes confirmés et pistes probables, et la maîtrise totale de vos dossiers.',
          ]
        : [
            'JOBFOUNDS is an international platform for career guidance, verified job search, employer connections, and application tracking.',
            'Our commitment is built on clarity: named sources, official links, honest separation between confirmed vacancies and probable leads, and full user control.',
          ],
      actionLabel: isFr ? 'Explorer les offres' : 'Explore Jobs',
      onAction: () => {
        setInfoModal(null);
        onNavigate('jobs');
      },
    },
    legal: {
      title: isFr ? 'Mentions légales' : 'Legal Notice',
      paragraphs: isFr
        ? [
            'Éditeur de la plateforme : JOBFOUNDS (jobfounds.com) — Service indépendant d’accompagnement professionnel, de recherche d’emploi internationale, de mise en relation employeurs et de suivi de candidatures.',
            'Contact officiel & délégué à la protection des données : vadivan@scholarmindpro.com.',
            'Hébergement & infrastructure : serveur applicatif hébergé sur infrastructure sécurisée HTTPS (Hostinger / Google Cloud & Firebase). Les paiements par carte bancaire, lorsqu’ils sont activés, sont traités exclusivement par Stripe (aucune donnée bancaire n’est stockée sur JOBFOUNDS).',
            'Propriété intellectuelle : l’interface, la marque JOBFOUNDS et les contenus éditoriaux sont protégés. Les marques, logos et annonces d’entreprises tierces demeurent la propriété exclusive de leurs détenteurs respectifs.',
          ]
        : [
            'Platform Publisher: JOBFOUNDS (jobfounds.com) — Independent international career guidance, job search, employer connection, and application-tracking service.',
            'Official Contact & Data Protection Contact: vadivan@scholarmindpro.com.',
            'Hosting & Infrastructure: Hosted on HTTPS-encrypted cloud infrastructure (Hostinger / Google Cloud & Firebase). Optional card payments are processed exclusively through Stripe; JOBFOUNDS never stores payment card numbers.',
            'Intellectual Property: The JOBFOUNDS interface, brand, and original editorial content are protected. Third-party company names, logos, and external job listings remain the exclusive property of their respective owners.',
          ],
      actionLabel: isFr ? 'Contacter l’équipe' : 'Contact Team',
      onAction: () => setInfoModal('contact'),
    },
    terms: {
      title: isFr ? 'Conditions générales d’utilisation (CGU)' : 'Terms of Use',
      paragraphs: isFr
        ? [
            '1. Objet : JOBFOUNDS met à disposition un espace permettant de consulter des offres d’emploi vérifiées, préparer des dossiers de candidature (CV, lettres, entretiens) et suivre ses démarches.',
            '2. Responsabilité de l’utilisateur : chaque candidat garantit l’exactitude, la sincérité et la légalité des informations publiées ou transmises (CV, lettres, coordonnées).',
            '3. Offres tierces & abonnements : les annonces externes renvoient vers les sites officiels des employeurs, qui restent seuls responsables de leur contenu et de leur recrutement. Les formules payantes éventuelles sont sans engagement et résiliables à tout moment depuis le portail de facturation.',
            '4. Absence de garantie d’embauche : JOBFOUNDS est un outil d’accompagnement carrière ; il ne garantit ni réponse, ni entretien, ni signature de contrat de travail.',
          ]
        : [
            '1. Scope: JOBFOUNDS provides a workspace to browse verified job openings, prepare application materials (CV, cover letters, interviews), and track submissions.',
            '2. User Responsibility: Candidates are solely responsible for the accuracy, honesty, and legality of all information they prepare or submit (CVs, cover letters, and contact details).',
            '3. Third-Party Listings & Subscriptions: External job postings link to official employer sites, which remain solely responsible for hiring terms. Optional paid plans carry no lock-in and can be canceled anytime via the billing portal.',
            '4. No Employment Guarantee: JOBFOUNDS is a career workspace; it never guarantees replies, interviews, or job offers.',
          ],
      actionLabel: isFr ? 'Gérer mon compte' : 'Manage Account',
      onAction: () => {
        setInfoModal(null);
        onNavigate('account');
      },
    },
    cgv: {
      title: isFr
        ? 'Conditions générales de vente (CGV) & Résiliation'
        : 'Terms of Sale & Cancellation Policy',
      paragraphs: isFr
        ? [
            '1. Formules candidats & tarifs : JOBFOUNDS propose un accès Gratuit (Candidate Standard) avec quota mensuel limité ainsi que deux abonnements mensuels sans engagement : Plan Professionnel à 15,00 $ USD / mois et Plan Premium à 29,99 $ USD / mois.',
            '2. Paiement sécurisé & renouvellement : les paiements sont traités exclusivement par Stripe Checkout (carte bancaire). L’abonnement est activé uniquement après confirmation réelle du paiement par Stripe et se renouvelle automatiquement chaque mois à date anniversaire.',
            '3. Changement de formule & résiliation : vous pouvez passer du Plan Professionnel au Plan Premium (ou inversement) avec prorata automatique Stripe, ou résilier à tout moment en un clic depuis « Mon compte → Abonnement → Gérer sur Stripe ». La résiliation prend effet à la fin de la période mensuelle déjà réglée.',
            '4. Remboursements & assistance : en cas d’erreur de facturation ou de prélèvement en double, contactez vadivan@scholarmindpro.com sous 14 jours avec votre reçu Stripe. Les accès numériques déjà consommés sur la période en cours ne sont pas remboursés au prorata sauf obligation légale applicable.',
          ]
        : [
            '1. Candidate Plans & Pricing: JOBFOUNDS offers a Free tier (Candidate Standard) with a monthly quota plus two monthly no-lock-in candidate subscriptions: Candidate Professional at $15.00 USD / month and Candidate Premium at $29.99 USD / month.',
            '2. Secure Payment & Renewal: Payments are processed exclusively by Stripe Checkout. Subscriptions activate only upon confirmed Stripe payment and renew monthly automatically.',
            '3. Plan Switching & Cancellation: You may upgrade or downgrade between Professional and Premium with automatic Stripe proration, or cancel anytime from Account → Subscription → Manage on Stripe. Access remains active until the end of the paid billing cycle.',
            '4. Refunds & Support: For billing errors or duplicate charges, contact vadivan@scholarmindpro.com within 14 days with your Stripe receipt. Consumed digital subscription periods are non-refundable unless required by local law.',
          ],
      actionLabel: isFr ? 'Voir mon abonnement' : 'Manage Subscription',
      onAction: () => {
        setInfoModal(null);
        onNavigate('account');
      },
    },
    privacy: {
      title: isFr ? 'Politique de confidentialité & RGPD' : 'Privacy Policy & GDPR',
      paragraphs: isFr
        ? [
            '1. Finalité des données : les informations que vous enregistrez (profil, CV, candidatures suivies, préférences d’alertes) sont utilisées uniquement pour faire fonctionner votre espace JOBFOUNDS et effectuer les actions que vous validez explicitement.',
            '2. Base légale & consentement : le traitement repose sur l’exécution du service demandé et votre consentement explicite. La connexion Google et la synchronisation Gmail sont totalement facultatives et révocables à tout moment.',
            '3. Conservation & sécurité : vos données sont protégées par chiffrement en transit (HTTPS) et contrôle d’accès par compte. Nous ne revendons jamais vos données personnelles à des tiers.',
            '4. Vos droits (RGPD) : vous disposez d’un droit d’accès, de rectification, de portabilité (export JSON) et de suppression intégrale de votre compte directement depuis la rubrique « Compte & RGPD » ou en écrivant à vadivan@scholarmindpro.com.',
          ]
        : [
            '1. Purpose of Processing: Information you enter (profile, resumes, tracked applications, alert preferences) is used strictly to run your JOBFOUNDS workspace and perform actions you explicitly confirm.',
            '2. Legal Basis & Consent: Processing is based on delivering the requested service and your explicit consent. Google sign-in and Gmail reply sync are completely optional and revocable anytime.',
            '3. Security & Non-Sale Commitment: Data is protected with HTTPS encryption and per-account access controls. We never sell personal data to third parties.',
            '4. Your Rights (GDPR): You can access, rectify, export (JSON), or permanently delete your account and stored data directly inside Account & Privacy or by emailing vadivan@scholarmindpro.com.',
          ],
      actionLabel: isFr ? 'Mes droits & RGPD' : 'Privacy & GDPR',
      onAction: () => {
        setInfoModal(null);
        onNavigate('account');
      },
    },
    limits: {
      title: isFr ? 'Limites réelles du service' : 'Service Limitations',
      paragraphs: isFr
        ? [
            'Les annonces externes peuvent être modifiées ou clôturées à tout moment par leur employeur. Nous affichons toujours le lien officiel et la date de vérification.',
            'Les pistes probables d’entreprises sont des indicateurs publics destinés aux candidatures spontanées et ne garantissent pas l’ouverture d’un poste.',
            'JOBFOUNDS n’intervient pas dans les décisions de recrutement et ne promet jamais un emploi ni une réponse garantie.',
          ]
        : [
            'External listings may be modified or closed by employers at any time. We always display the official link and verification date.',
            'Probable company leads help target spontaneous outreach and never guarantee an open position.',
            'JOBFOUNDS does not control hiring decisions and never promises a guaranteed job or reply.',
          ],
    },
    contact: {
      title: isFr ? 'Contacter JOBFOUNDS' : 'Contact JOBFOUNDS',
      paragraphs: isFr
        ? [
            'Pour toute question, signalement d’une offre douteuse ou demande RGPD, écrivez-nous à vadivan@scholarmindpro.com.',
          ]
        : [
            'For support, reporting a suspicious listing, or privacy requests, write to vadivan@scholarmindpro.com.',
          ],
    },
  };

  return (
    <div id="top" className="min-h-screen bg-white text-[#0B1220] flex flex-col overflow-x-clip">
      {/* ===================================================================== */}
      {/* 1. FLOATING PILL NAVIGATION BAR (.bar)                                */}
      {/* ===================================================================== */}
      <div className="sticky top-3 z-50 px-4 mt-3">
        <header className="max-w-[1160px] mx-auto bg-white border border-[#E4E9F2] rounded-full p-2 pl-5 sm:pl-[26px] shadow-[var(--jf-card-sh)] flex items-center gap-4 lg:gap-7">
          <button
            type="button"
            onClick={() => scrollToSection('top')}
            className="flex items-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-full cursor-pointer"
            aria-label="JOBFOUNDS"
          >
            <BrandLogo size="sm" />
          </button>

          {/* Center Nav Links */}
          <nav
            aria-label="Main navigation"
            className="hidden lg:flex items-center gap-6 flex-1 min-w-0 text-[14.5px] font-medium text-[#4A5568]"
          >
            <button
              type="button"
              onClick={() => scrollToSection('offres')}
              className="hover:text-[#0B1220] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isFr ? 'Trouver un emploi' : 'Find a Job'}
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('entreprises')}
              className="hover:text-[#0B1220] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isFr ? 'Entreprises' : 'Companies'}
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('tarifs')}
              className="hover:text-[#0B1220] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isFr ? 'Tarifs' : 'Pricing'}
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('blog')}
              className="hover:text-[#0B1220] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isFr ? 'Blog' : 'Blog'}
            </button>
          </nav>

          {/* Right Controls: Language + Login + Signature Gradient Pill CTA */}
          <div className="flex items-center gap-2 sm:gap-2.5 ml-auto shrink-0">
            <label htmlFor="landing-top-lang" className="sr-only">
              Language
            </label>
            <select
              id="landing-top-lang"
              value={lang}
              onChange={(e) => onChangeLang(e.target.value as Lang)}
              className="hidden sm:block h-10 px-3 rounded-full bg-[#F6F9FE] hover:bg-[#EEF4FF] border border-[#E4E9F2] text-xs font-semibold text-[#0B1220] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>

            {signedInEmail ? (
              <button
                type="button"
                onClick={() => onNavigate('account')}
                className="hidden md:inline-flex items-center h-10 px-3.5 text-sm font-semibold text-[#4A5568] hover:text-[#0B1220] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isFr ? 'Mon espace' : 'My Workspace'}
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                className="hidden md:inline-flex items-center h-10 px-3.5 text-sm font-semibold text-[#4A5568] hover:text-[#0B1220] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isFr ? 'Connexion' : 'Sign in'}
              </button>
            )}

            <button
              type="button"
              onClick={() => (signedInEmail ? onNavigate('jobs') : onStartRegister())}
              className="h-[44px] sm:h-[46px] px-4 sm:px-[22px] rounded-full text-[13px] sm:text-[14px] font-semibold gop-grad-btn whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-2"
            >
              {isFr ? 'Commencer gratuitement' : 'Start Free'}
            </button>

            <button
              type="button"
              onClick={() => setMobileNavOpen((v) => !v)}
              aria-label={
                mobileNavOpen
                  ? isFr
                    ? 'Fermer le menu'
                    : 'Close menu'
                  : isFr
                    ? 'Ouvrir le menu'
                    : 'Open menu'
              }
              className="lg:hidden p-2 rounded-full text-[#0B1220] hover:bg-[#F6F9FE] cursor-pointer"
            >
              {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </header>

        {/* Mobile Floating Menu Drawer */}
        {mobileNavOpen && (
          <div className="lg:hidden mt-2 max-w-[1160px] mx-auto bg-white border border-[#E4E9F2] rounded-[22px] p-5 space-y-4 shadow-[var(--jf-drop-sh)]">
            <nav className="flex flex-col space-y-1">
              {[
                { label: isFr ? 'Trouver un emploi' : 'Find a Job', id: 'offres' },
                { label: isFr ? 'Entreprises' : 'Companies', id: 'entreprises' },
                { label: isFr ? 'Tarifs' : 'Pricing', id: 'tarifs' },
                { label: 'Blog', id: 'blog' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => scrollToSection(item.id)}
                  className="text-left px-3.5 py-2.5 text-sm font-semibold text-[#0B1220] hover:bg-[#F6F9FE] rounded-[12px] cursor-pointer"
                >
                  {item.label}
                </button>
              ))}
            </nav>

            <div className="pt-3 border-t border-[#E4E9F2] flex flex-wrap items-center justify-between gap-3">
              <select
                value={lang}
                onChange={(e) => onChangeLang(e.target.value as Lang)}
                aria-label="Language"
                className="h-10 px-3 rounded-[12px] bg-[#F6F9FE] border border-[#E4E9F2] text-xs font-semibold text-[#0B1220]"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label} — {l.native}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  if (signedInEmail) {
                    onNavigate('account');
                  } else {
                    onSignIn();
                  }
                }}
                className="px-4 py-2 text-sm font-semibold text-[#1D4ED8] hover:bg-[#EEF4FF] rounded-[12px] cursor-pointer"
              >
                {signedInEmail
                  ? isFr
                    ? 'Mon espace'
                    : 'My Workspace'
                  : isFr
                    ? 'Connexion'
                    : 'Sign in'}
              </button>
            </div>
          </div>
        )}
      </div>

      <main className="flex-1">
        {/* =================================================================== */}
        {/* 2. HERO SECTION + FLOATING SEARCH CARD (.hero + .scard)             */}
        {/* =================================================================== */}
        <section className="relative pt-[52px] sm:pt-[72px] pb-[64px] sm:pb-[78px] px-[18px] sm:px-6 text-center overflow-hidden">
          {/* Exact Reference Multi-Radial Blue/Indigo Atmospheric Mesh */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 inset-x-0 bottom-0 gop-hero-mesh"
            style={{
              WebkitMaskImage: 'linear-gradient(to bottom, #000 calc(100% - 140px), transparent 100%)',
              maskImage: 'linear-gradient(to bottom, #000 calc(100% - 140px), transparent 100%)',
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'radial-gradient(ellipse 46% 24% at 50% 24%, rgba(255,255,255,0.96), rgba(255,255,255,0.82) 58%, rgba(255,255,255,0) 100%)',
            }}
          />

          <div className="relative z-10 max-w-[1160px] mx-auto">
            <h1 className="font-display font-extrabold text-[clamp(34px,6.8vw,64px)] leading-[1.06] tracking-[-0.04em] text-[#0B1220] max-w-[780px] mx-auto mt-2 mb-4">
              {isFr ? 'Trouve le meilleur job.' : 'Find the best job.'}{' '}
              <span className="gop-grad-text block sm:inline">
                {isFr ? 'Sans stress.' : 'Stress-free.'}
              </span>
            </h1>

            {/* Exact Reference Floating Search Card (.scard) */}
            <form
              onSubmit={handleHeroSearchSubmit}
              className="gop-scard max-w-[880px] mx-auto mt-9 p-5 sm:p-6 text-left"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#5B677B]">
                  {isFr ? 'Recherche internationale en direct' : 'Live international job search'}
                </span>

                {/* Segmented Pill Toggle (.trip) */}
                <div
                  role="group"
                  aria-label={isFr ? 'Mode de recherche' : 'Search mode'}
                  className="inline-flex items-center bg-[#F6F9FE] border border-[#E4E9F2] rounded-full p-[3px] gap-0.5"
                >
                  {(
                    [
                      { id: 'all', label: isFr ? 'Tous les postes' : 'All openings' },
                      { id: 'remote', label: isFr ? 'Télétravail' : 'Remote' },
                      { id: 'direct', label: isFr ? 'Employeurs directs' : 'Direct employers' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setHeroMode(opt.id);
                        if (opt.id === 'remote') {
                          setContractFilter('Remote');
                        } else if (contractFilter === 'Remote') {
                          setContractFilter('all');
                        }
                      }}
                      className={`px-3.5 py-1.5 rounded-full text-[13px] font-semibold tracking-[-0.01em] whitespace-nowrap transition-all cursor-pointer ${
                        heroMode === opt.id
                          ? 'bg-white text-[#0B1220] shadow-[0_1px_2px_rgba(11,18,32,0.06),0_2px_6px_-2px_rgba(11,18,32,0.12)]'
                          : 'text-[#4A5568] hover:text-[#0B1220]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="hero-q" className="text-xs font-semibold text-[#4A5568]">
                    {isFr ? 'Poste ou mot-clé' : 'Role or skill'}
                  </label>
                  <div className="relative">
                    <Search className="w-4 h-4 text-[#5B677B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="hero-q"
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={isFr ? 'Ex. Développeur, Marketing, Finance…' : 'e.g. Engineer, Product, Finance…'}
                      className="w-full h-[54px] pl-10 pr-4 rounded-[12px] bg-[#F6F9FE] border-[1.5px] border-[#E4E9F2] text-[15px] font-medium text-[#0B1220] placeholder:text-[#A6B0C0] placeholder:font-normal focus:outline-none focus:bg-white focus:border-[#2563EB] focus:ring-4 focus:ring-[#2563EB]/12 transition-all"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="hero-loc" className="text-xs font-semibold text-[#4A5568]">
                    {isFr ? 'Ville, pays ou télétravail' : 'City, country, or remote'}
                  </label>
                  <div className="relative">
                    <MapPin className="w-4 h-4 text-[#5B677B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="hero-loc"
                      type="text"
                      value={searchCountry}
                      onChange={(e) => setSearchCountry(e.target.value)}
                      placeholder={isFr ? 'Ex. France, Canada, Remote…' : 'e.g. Germany, Canada, Remote…'}
                      className="w-full h-[54px] pl-10 pr-4 rounded-[12px] bg-[#F6F9FE] border-[1.5px] border-[#E4E9F2] text-[15px] font-medium text-[#0B1220] placeholder:text-[#A6B0C0] placeholder:font-normal focus:outline-none focus:bg-white focus:border-[#2563EB] focus:ring-4 focus:ring-[#2563EB]/12 transition-all"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="hero-contract" className="text-xs font-semibold text-[#4A5568]">
                    {isFr ? 'Type de contrat' : 'Contract type'}
                  </label>
                  <select
                    id="hero-contract"
                    value={contractFilter}
                    onChange={(e) => setContractFilter(e.target.value as ContractSelectValue)}
                    className="w-full h-[54px] px-4 rounded-[12px] bg-[#F6F9FE] border-[1.5px] border-[#E4E9F2] text-[15px] font-medium text-[#0B1220] focus:outline-none focus:bg-white focus:border-[#2563EB] focus:ring-4 focus:ring-[#2563EB]/12 transition-all"
                  >
                    <option value="all">{isFr ? 'Tous les contrats' : 'All contract types'}</option>
                    <option value="Full-time">{isFr ? 'CDI / Temps plein' : 'Full-time'}</option>
                    <option value="Remote">{isFr ? 'Télétravail' : 'Remote'}</option>
                    <option value="Contract">{isFr ? 'Contrat / Freelance' : 'Contract / Freelance'}</option>
                    <option value="Internship">{isFr ? 'Stage' : 'Internship'}</option>
                    <option value="Part-time">{isFr ? 'Temps partiel' : 'Part-time'}</option>
                  </select>
                </div>
              </div>

              <button
                type="submit"
                className="w-full h-[58px] sm:h-[60px] rounded-[14px] text-[16px] sm:text-[17px] font-bold tracking-[-0.01em] gop-grad-btn inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Search className="w-4 h-4" />
                <span>{isFr ? 'Rechercher un emploi' : 'Search Jobs'}</span>
              </button>
            </form>
          </div>
        </section>

        {/* =================================================================== */}
        {/* 3. REAL ACTIVE COMPANIES BANNER (.air) — CONTINUOUS HORIZONTAL LOGO */}
        {/*    MARQUEE WITH WHITE CENTERED UPPERCASE TITLE & VERIFIED DOMAINS   */}
        {/* =================================================================== */}
        <section
          id="entreprises"
          className="bg-gradient-to-r from-[#0B1C3E] via-[#13326B] to-[#0B1C3E] py-10 sm:py-12 border-y border-[#1E3A8A]/40"
          aria-label={
            isFr
              ? 'Entreprises qui recrutent actuellement sur JOBFOUNDS'
              : 'Companies actively hiring on JOBFOUNDS right now'
          }
        >
          <div className="max-w-[1160px] mx-auto px-5 text-center">
            <h2 className="text-[12.5px] sm:text-[13.5px] font-bold uppercase tracking-[0.12em] text-white mb-6">
              {isFr
                ? 'ENTREPRISES QUI RECRUTENT ACTUELLEMENT SUR JOBFOUNDS'
                : 'COMPANIES ACTIVELY HIRING ON JOBFOUNDS RIGHT NOW'}
            </h2>
          </div>

          {loadingCompanies ? (
            <div className="max-w-[1160px] mx-auto px-4 sm:px-5">
              <div className="bg-white rounded-2xl py-4 px-5 flex items-center justify-center gap-10 overflow-hidden shadow-sm">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-6 w-24 rounded-md bg-[#EEF4FF] animate-pulse shrink-0"
                  />
                ))}
              </div>
            </div>
          ) : verifiedCompanies.length > 0 ? (
            <div className="max-w-[1160px] mx-auto px-4 sm:px-5">
              <div className="bg-white rounded-2xl py-4 px-2 sm:px-4 shadow-[0_8px_28px_-10px_rgba(6,19,47,0.45)]">
                <div className="jf-marquee-viewport">
                  <div className="jf-marquee-track">
                    <div className="flex items-center shrink-0 gap-10 sm:gap-14 pr-10 sm:pr-14">
                      {verifiedCompanies.map((comp) => (
                        <VerifiedCompanyBannerItem key={comp.id} company={comp} />
                      ))}
                    </div>
                    <div
                      aria-hidden="true"
                      className="jf-marquee-clone flex items-center shrink-0 gap-10 sm:gap-14 pr-10 sm:pr-14"
                    >
                      {verifiedCompanies.map((comp) => (
                        <VerifiedCompanyBannerItem key={`loop-${comp.id}`} company={comp} isClone />
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </section>

        {/* VERIFIED LIVE OPENINGS SECTION */}
        <section
          id="offres"
          className="bg-[#F6F9FE] border-t border-[#E4E9F2] py-[68px] sm:py-[80px] px-[18px] sm:px-6"
        >
          <div className="max-w-[1160px] mx-auto space-y-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-5">
              <div className="space-y-2.5 max-w-2xl">
                <h2 className="font-display font-extrabold text-[clamp(26px,4.8vw,40px)] leading-[1.08] tracking-[-0.03em] text-[#0B1220]">
                  {isFr ? 'Postes disponibles maintenant' : 'Open roles available right now'}
                </h2>
                <p className="text-[15px] text-[#4A5568] leading-relaxed">
                  {isFr
                    ? 'Filtrez par région, télétravail ou employeurs directs avant d’ouvrir l’annonce officielle ou de lancer une candidature.'
                    : 'Filter by region, remote access, or direct employers before reviewing the official listing or applying.'}
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedCompanyFilter(null);
                  void loadLivePublicOffers(searchQuery, searchCountry, contractFilter);
                }}
                className="inline-flex items-center gap-2 h-11 px-4 rounded-[12px] bg-white border border-[#E4E9F2] text-sm font-semibold text-[#0B1220] hover:border-[#DCE7FF] shadow-xs transition-all self-start md:self-auto cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className={`w-4 h-4 text-[#2563EB] ${loadingOffers ? 'animate-spin' : ''}`} />
                <span>{isFr ? 'Actualiser' : 'Refresh'}</span>
              </button>
            </div>

            {/* Interactive Filter Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-white border border-[#E4E9F2] rounded-[14px]">
                {(
                  [
                    { id: 'all', label: isFr ? 'Toutes' : 'All' },
                    { id: 'europe', label: isFr ? 'Europe' : 'Europe' },
                    { id: 'north_america', label: isFr ? 'Amérique du Nord' : 'North America' },
                    { id: 'remote', label: isFr ? 'Télétravail' : 'Remote' },
                    { id: 'direct', label: isFr ? 'Employeurs directs' : 'Direct Employers' },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setActivePreset(preset.id)}
                    className={`px-3.5 py-2 rounded-[10px] text-xs sm:text-[13px] font-semibold transition-all whitespace-nowrap cursor-pointer ${
                      activePreset === preset.id
                        ? 'bg-[#EEF4FF] text-[#1D4ED8]'
                        : 'text-[#4A5568] hover:text-[#0B1220]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              {selectedCompanyFilter && (
                <button
                  type="button"
                  onClick={() => setSelectedCompanyFilter(null)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                >
                  <span>
                    {isFr ? `Filtre entreprise : ${selectedCompanyFilter}` : `Company filter: ${selectedCompanyFilter}`}
                  </span>
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Live Offers Grid */}
            {loadingOffers ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-52 rounded-[20px] bg-white border border-[#E4E9F2] p-6 animate-pulse space-y-4"
                  >
                    <div className="h-4 w-1/3 bg-[#EEF4FF] rounded" />
                    <div className="h-6 w-3/4 bg-[#F0F4FA] rounded" />
                    <div className="h-4 w-1/2 bg-[#F6F9FE] rounded" />
                  </div>
                ))}
              </div>
            ) : offersError ? (
              <div className="gop-card rounded-[20px] p-8 text-center space-y-3">
                <p className="text-sm font-medium text-[#4A5568]">{offersError}</p>
                <button
                  type="button"
                  onClick={() => void loadLivePublicOffers()}
                  className="h-10 px-5 rounded-[12px] text-sm font-semibold gop-grad-btn cursor-pointer"
                >
                  {isFr ? 'Réessayer' : 'Retry'}
                </button>
              </div>
            ) : filteredOffers.length === 0 ? (
              <div className="gop-card rounded-[20px] p-8 text-center space-y-4">
                <p className="text-sm text-[#4A5568] max-w-lg mx-auto">
                  {isFr
                    ? 'Aucune offre ne correspond exactement à ces critères pour le moment. Réinitialisez les filtres ou ouvrez la recherche internationale complète.'
                    : 'No live opening matches these exact filters right now. Reset filters or open the full international search.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSearchCountry('');
                      setContractFilter('all');
                      setActivePreset('all');
                      setSelectedCompanyFilter(null);
                      void loadLivePublicOffers();
                    }}
                    className="h-10 px-5 rounded-[12px] bg-[#F6F9FE] border border-[#E4E9F2] text-sm font-semibold text-[#0B1220] hover:border-[#DCE7FF] cursor-pointer"
                  >
                    {isFr ? 'Réinitialiser les filtres' : 'Reset filters'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('jobs')}
                    className="h-10 px-5 rounded-[12px] text-sm font-semibold gop-grad-btn cursor-pointer"
                  >
                    {isFr ? 'Recherche complète' : 'Full job search'}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {filteredOffers.slice(0, 6).map((offer) => {
                    const saved = savedOfferIds.includes(offer.id);
                    const compDomain = extractCleanDomain(offer.sourceUrl);
                    return (
                      <article
                        key={offer.id}
                        className="gop-card gop-card-lift rounded-[20px] p-5 sm:p-6 flex flex-col justify-between gap-5"
                      >
                        <div className="space-y-3.5">
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <CompanyMark name={offer.company} domain={compDomain} />
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-[#0B1220] truncate">
                                  {offer.company}
                                </p>
                                <p className="text-xs text-[#5B677B] truncate">
                                  {offer.isDirectEmployer
                                    ? isFr
                                      ? 'Employeur direct vérifié'
                                      : 'Verified direct employer'
                                    : offer.source}
                                </p>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => toggleSaveOffer(offer.id)}
                              aria-label={saved ? (isFr ? 'Retirer' : 'Unsave') : isFr ? 'Sauvegarder' : 'Save'}
                              className={`p-2 rounded-[10px] border transition-colors shrink-0 cursor-pointer ${
                                saved
                                  ? 'bg-[#EEF4FF] border-[#DCE7FF] text-[#2563EB]'
                                  : 'bg-[#F6F9FE] border-[#E4E9F2] text-[#5B677B] hover:text-[#0B1220]'
                              }`}
                            >
                              <BookmarkPlus className="w-4 h-4" />
                            </button>
                          </div>

                          <h3 className="font-display font-bold text-[18px] leading-[1.3] text-[#0B1220] line-clamp-2">
                            {offer.title}
                          </h3>

                          {/* Clean unboxed metadata with typographic separators */}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-[#4A5568]">
                            <span>{offer.location}</span>
                            <span aria-hidden="true" className="text-[#CBD5E1]">
                              ·
                            </span>
                            <span>{offer.workMode}</span>
                            <span aria-hidden="true" className="text-[#CBD5E1]">
                              ·
                            </span>
                            <span>{offer.contractType}</span>
                          </div>

                          {offer.salaryRange && (
                            <p className="text-xs font-semibold text-[#1D4ED8] tabular-nums">
                              {offer.salaryRange}
                            </p>
                          )}
                        </div>

                        <div className="pt-4 border-t border-[#F0F4FA] flex items-center justify-between gap-2.5">
                          {offer.sourceUrl ? (
                            <a
                              href={offer.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4A5568] hover:text-[#1D4ED8] transition-colors whitespace-nowrap"
                            >
                              <span>{isFr ? 'Annonce officielle' : 'Official listing'}</span>
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          ) : (
                            <span className="text-xs font-medium text-[#5B677B]">
                              {isFr ? 'Portail JOBFOUNDS' : 'JOBFOUNDS Portal'}
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() => onNavigate('jobs')}
                            className="h-9 px-4 rounded-[10px] text-xs font-bold gop-grad-btn whitespace-nowrap cursor-pointer"
                          >
                            {isFr ? 'Candidater' : 'Apply'}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>

                <div className="text-center pt-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('jobs')}
                    className="group inline-flex items-center gap-2.5 h-[50px] px-6 bg-white border border-[#E4E9F2] rounded-[14px] shadow-[var(--jf-card-sh)] text-[15px] font-semibold text-[#0B1220] hover:-translate-y-0.5 hover:shadow-[var(--jf-lift-sh)] hover:border-[#DCE7FF] transition-all cursor-pointer"
                  >
                    <span>
                      {isFr
                        ? `Explorer toutes les offres (${filteredOffers.length})`
                        : `Explore all openings (${filteredOffers.length})`}
                    </span>
                    <ArrowRight className="w-4 h-4 text-[#2563EB] transition-transform group-hover:translate-x-1" />
                  </button>
                </div>
              </>
            )}
          </div>
        </section>

        {/* =================================================================== */}
        {/* 4. FOR WHOM IS JOBFOUNDS? (.pf-grid + .pf-card)                     */}
        {/* =================================================================== */}
        <section className="bg-white py-[68px] sm:py-[84px] px-[18px] text-center border-t border-[#E4E9F2]">
          <div className="max-w-[1000px] mx-auto">
            <h2 className="font-display font-extrabold text-[clamp(28px,5.4vw,44px)] leading-[1.1] tracking-[-0.035em] text-[#0B1220]">
              {isFr ? 'JOBFOUNDS est conçu pour ' : 'JOBFOUNDS is built for '}
              <span className="gop-grad-text">{isFr ? 'chaque parcours' : 'every career path'}</span>
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 mt-11 sm:mt-14 text-left">
              {audienceCards.map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={card.onClick}
                    className={`group flex flex-col lg:flex-row items-center text-center lg:text-left gap-4 lg:gap-[22px] p-6 border rounded-[18px] shadow-[var(--jf-card-sh)] transition-all duration-200 hover:-translate-y-[3px] hover:shadow-[var(--jf-lift-sh)] cursor-pointer ${card.bgStyle}`}
                  >
                    <span
                      className={`w-16 h-16 rounded-[16px] border flex items-center justify-center shrink-0 ${card.iconWrap}`}
                    >
                      <Icon className="w-7 h-7" />
                    </span>
                    <span className="min-w-0">
                      <span className="block font-display font-bold text-[20px] tracking-[-0.02em] leading-[1.25] text-[#0B1220] mb-1.5 group-hover:text-[#1D4ED8] transition-colors">
                        {card.title}
                      </span>
                      <span className="block text-[15px] leading-[1.62] text-[#4A5568]">
                        {card.desc}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* =================================================================== */}
        {/* 5. PRICING SECTION (.pricing + .pcard) — REAL STRIPE CATALOG        */}
        {/* =================================================================== */}
        <section
          id="tarifs"
          className="bg-white border-t border-[#E4E9F2] py-[72px] sm:py-[88px] px-[18px] text-center overflow-x-clip"
        >
          <div className="max-w-[1140px] mx-auto">
            <h2 className="font-display font-extrabold text-[clamp(28px,5.6vw,44px)] leading-[1.08] tracking-[-0.03em] text-[#0B1220]">
              {isFr ? 'Des formules claires. Sans surprise.' : 'Clear plans. No surprises.'}
            </h2>
            <p className="text-[15.5px] text-[#4A5568] max-w-xl mx-auto mt-3.5 mb-12 leading-relaxed">
              {isFr
                ? 'Commencez gratuitement, puis évoluez selon votre rythme. Sans engagement, résiliable en 1 clic.'
                : 'Start for free and upgrade at your own pace. No lock-in, cancel in 1 click.'}
            </p>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch text-left">
              {/* Free Plan Card */}
              <div className="relative flex">
                <div className="relative w-full flex flex-col justify-between p-7 sm:p-8 gop-card rounded-[22px]">
                  <div>
                    <div className="text-center pb-6 border-b border-[#F0F4FA]">
                      <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-[#64748B]">
                        {isFr ? 'Découverte' : 'Get started'}
                      </p>
                      <h3 className="font-display font-extrabold text-2xl text-[#0B1220] mt-2">
                        {isFr ? 'Gratuit' : 'Free'}
                      </h3>

                      <div className="flex items-start justify-center gap-1 mt-4 mb-1.5 pt-1 font-display font-extrabold tracking-[-0.04em] leading-none text-[50px] sm:text-[56px] text-[#0B1220] tabular-nums">
                        <span className="text-[24px] font-bold leading-none mt-1.5">$</span>
                        <span>0</span>
                      </div>

                      <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-[#5B677B]">
                        {isFr ? 'Pour démarrer · sans carte' : 'Forever free · no card needed'}
                      </p>
                      <p className="text-sm text-[#4A5568] mt-3 leading-relaxed">
                        {isFr
                          ? 'Testez JOBFOUNDS avec les vraies offres, votre CV standard et un quota mensuel de candidatures manuelles.'
                          : 'Try JOBFOUNDS with live verified jobs, standard CV import/editing, and a monthly manual application quota.'}
                      </p>
                    </div>

                    <ul className="space-y-3 my-6">
                      {(isFr
                        ? [
                            'Accès aux offres vérifiées et entreprises qui recrutent',
                            'Importation et édition de votre CV (format Standard · 3 / mois)',
                            '5 candidatures manuelles vérifiées / mois',
                            'Suivi de vos candidatures et 3 simulations d’entretien / mois',
                          ]
                        : [
                            'Browse live verified jobs & active hiring companies',
                            'Import & edit your resume (Standard format · 3 / month)',
                            '5 verified manual applications / month',
                            'Application tracking & 3 interview simulations / month',
                          ]
                      ).map((feat) => (
                        <li key={feat} className="flex items-start gap-3 text-[14.5px] text-[#4A5568] leading-[1.45]">
                          <span className="w-[22px] h-[22px] rounded-[7px] bg-[#E7F6F0] text-[#0E9F6E] flex items-center justify-center shrink-0 mt-0.5">
                            <Check className="w-3.5 h-3.5 stroke-[2.75]" />
                          </span>
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <button
                      type="button"
                      onClick={() => (signedInEmail ? onNavigate('jobs') : onStartRegister())}
                      className="w-full h-[52px] rounded-[14px] text-[15px] font-bold transition-all cursor-pointer bg-[#F6F9FE] hover:bg-[#EEF4FF] text-[#0B1220] border border-[#E4E9F2] hover:border-[#DCE7FF]"
                    >
                      {isFr ? 'Commencer gratuitement' : 'Start Free'}
                    </button>
                  </div>
                </div>
              </div>

              {serverPlans.map((plan) => {
                const isPrem = plan.id === 'candidate_premium' || Boolean(plan.recommended);
                const planName = isFr ? plan.nameFr : plan.nameEn;
                const planDesc = isFr ? plan.descriptionFr : plan.descriptionEn;
                const numericPrice = plan.priceMonthlyUsd;
                const features = isFr ? plan.featuresFr : plan.featuresEn;

                return (
                  <div key={plan.id} className="relative flex">
                    {isPrem && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute -inset-5 rounded-[36px] opacity-[0.20] blur-[48px]"
                        style={{ background: 'linear-gradient(135deg, #2563EB 0%, #4F46E5 100%)' }}
                      />
                    )}
                    <div
                      className={`relative w-full flex flex-col justify-between p-7 sm:p-8 ${
                        isPrem
                          ? 'gop-pcard-featured'
                          : 'gop-card rounded-[22px]'
                      }`}
                    >
                      <div>
                        <div className="text-center pb-6 border-b border-[#F0F4FA]">
                          <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-[#1D4ED8]">
                            {isPrem
                              ? isFr
                                ? 'Formule complète recommandée'
                                : 'Recommended full access'
                              : isFr
                                ? 'Candidat actif'
                                : 'Active job seeker'}
                          </p>
                          <h3 className="font-display font-extrabold text-2xl text-[#0B1220] mt-2">
                            {planName}
                          </h3>

                          <div className="flex items-start justify-center gap-1 mt-4 mb-1.5 pt-1 font-display font-extrabold tracking-[-0.04em] leading-none text-[50px] sm:text-[56px] gop-grad-text tabular-nums">
                            {numericPrice !== null ? (
                              <>
                                <span className="text-[24px] font-bold leading-none mt-1.5">$</span>
                                <span>
                                  {isFr
                                    ? numericPrice.toFixed(2).replace('.', ',')
                                    : numericPrice.toFixed(2)}
                                </span>
                              </>
                            ) : (
                              <span className="text-4xl">{isFr ? plan.priceLabelFr : plan.priceLabelEn}</span>
                            )}
                          </div>

                          <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-[#5B677B]">
                            {isFr ? 'USD / mois · sans engagement' : 'USD / month · cancel anytime'}
                          </p>
                          <p className="text-sm text-[#4A5568] mt-3 leading-relaxed">{planDesc}</p>
                        </div>

                        <ul className="space-y-3 my-6">
                          {features.map((feat) => (
                            <li key={feat} className="flex items-start gap-3 text-[14.5px] text-[#4A5568] leading-[1.45]">
                              <span className="w-[22px] h-[22px] rounded-[7px] bg-[#E7F6F0] text-[#0E9F6E] flex items-center justify-center shrink-0 mt-0.5">
                                <Check className="w-3.5 h-3.5 stroke-[2.75]" />
                              </span>
                              <span>{feat}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div>
                        <button
                          type="button"
                          onClick={() => (signedInEmail ? onNavigate('account') : onStartRegister())}
                          className={`w-full h-[52px] rounded-[14px] text-[15px] font-bold transition-all cursor-pointer ${
                            isPrem
                              ? 'gop-grad-btn'
                              : 'bg-[#F6F9FE] hover:bg-[#EEF4FF] text-[#0B1220] border border-[#E4E9F2] hover:border-[#DCE7FF]'
                          }`}
                        >
                          {isFr ? `Choisir ${planName}` : `Choose ${planName}`}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-8 space-y-3 text-[13.5px] text-[#5B677B]">
              <p>
                {isFr
                  ? 'Paiement sécurisé par Stripe · Changement ou résiliation en 1 clic'
                  : 'Payments secured by Stripe · Switch or cancel in 1 click'}
              </p>
              <div className="inline-flex flex-wrap items-center justify-center gap-2 rounded-xl border border-[#E4E9F2] bg-[#F6F9FE] px-4 py-2.5 text-[13px] text-[#4A5568]">
                <span>
                  {isFr
                    ? 'Vous avez un code promotionnel Professionnel ou Premium ?'
                    : 'Have a Professional or Premium promo code?'}
                </span>
                <button
                  type="button"
                  onClick={() => (signedInEmail ? onNavigate('account') : onSignIn())}
                  className="inline-flex items-center gap-1 font-bold text-[#1D4ED8] hover:text-[#1E40AF] underline-offset-4 hover:underline cursor-pointer"
                >
                  <span>
                    {signedInEmail
                      ? isFr
                        ? 'Activer mon code sans carte bancaire'
                        : 'Activate without a card'
                      : isFr
                        ? 'Se connecter pour l’activer sans carte'
                        : 'Sign in to activate without a card'}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* =================================================================== */}
        {/* 6. FAQ ACCORDION SECTION (.faq-section)                             */}
        {/* =================================================================== */}
        <section className="bg-[#F6F9FE] border-t border-[#E4E9F2] py-[72px] sm:py-[84px] px-[18px] text-center">
          <div className="max-w-[780px] mx-auto">
            <h2 className="font-display font-extrabold text-[clamp(28px,5.6vw,44px)] leading-[1.08] tracking-[-0.03em] text-[#0B1220] mb-10">
              {isFr ? 'Tout savoir sur JOBFOUNDS' : 'Everything you need to know'}
            </h2>

            <div className="flex flex-col gap-3.5 text-left">
              {faqItems.map((item, idx) => {
                const isOpen = openFaqIndex === idx;
                return (
                  <div
                    key={item.q}
                    className={`bg-white border rounded-[16px] overflow-hidden transition-all duration-200 ${
                      isOpen
                        ? 'border-[#DCE7FF] shadow-[var(--jf-lift-sh)]'
                        : 'border-[#E4E9F2] shadow-[var(--jf-card-sh)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                      aria-expanded={isOpen}
                      className="w-full px-5 sm:px-[22px] py-5 flex items-center justify-between gap-4 text-left text-[15.5px] sm:text-[16px] font-semibold tracking-[-0.01em] text-[#0B1220] cursor-pointer"
                    >
                      <span>{item.q}</span>
                      <span
                        className={`w-[30px] h-[30px] rounded-[10px] flex items-center justify-center shrink-0 transition-all duration-200 ${
                          isOpen
                            ? 'rotate-45 gop-grad-btn text-white'
                            : 'bg-[#EEF4FF] text-[#2563EB]'
                        }`}
                      >
                        <Plus className="w-4 h-4" />
                      </span>
                    </button>
                    {isOpen && (
                      <div className="px-5 sm:px-[22px] pb-[22px] text-[15px] leading-[1.75] text-[#4A5568]">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* =================================================================== */}
        {/* 9. BLOG SECTION (.blog) — EXACT REFERENCE PRIORITY VISUAL LAYOUT    */}
        {/* =================================================================== */}
        <CareerBlogSection lang={lang} onNavigate={onNavigate} />

        {/* =================================================================== */}
        {/* 10. NEWSLETTER DARK-INK CARD (.nlx + .nlx-card) ON #F6F9FE          */}
        {/* =================================================================== */}
        <section className="bg-[#F6F9FE] px-[18px] pb-[76px]">
          <div className="gop-nlx-card max-w-[1160px] mx-auto p-8 sm:p-11 lg:px-11 lg:py-12">
            <div className="relative z-10 grid grid-cols-1 lg:grid-cols-2 gap-7 lg:gap-14 items-center">
              <div>
                <h2 className="font-display font-extrabold text-[clamp(23px,3.4vw,32px)] leading-[1.14] tracking-[-0.03em] text-white mb-3">
                  {isFr
                    ? 'Pas encore prêt à postuler, mais envie de rester informé ?'
                    : 'Not ready to apply yet, but want to stay in touch?'}
                </h2>
                <p className="text-[15px] leading-[1.7] text-white/75 max-w-[540px]">
                  {isFr
                    ? 'Recevez nos guides pratiques sur les CV ATS, les visas de travail, le télétravail international et les nouveautés JOBFOUNDS.'
                    : 'Get practical guides on ATS resumes, work visas, remote hiring, and JOBFOUNDS updates.'}
                </p>
              </div>

              <form onSubmit={(e) => void handleNewsletterSubmit(e)} className="flex flex-col gap-2.5">
                <div className="sr-only" aria-hidden="true">
                  <label htmlFor="landing-newsletter-hp">Website</label>
                  <input
                    id="landing-newsletter-hp"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={newsletterHp}
                    onChange={(e) => setNewsletterHp(e.target.value)}
                  />
                </div>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="email"
                    required
                    value={newsletterEmail}
                    onChange={(e) => setNewsletterEmail(e.target.value)}
                    placeholder={isFr ? 'Saisissez votre adresse e-mail' : 'Enter your email'}
                    aria-label={isFr ? 'Adresse e-mail newsletter' : 'Newsletter email'}
                    className="flex-1 h-[56px] px-[18px] rounded-[14px] bg-white/[0.08] border-[1.5px] border-white/[0.18] text-[15.5px] font-medium text-white placeholder:text-white/65 placeholder:font-normal focus:outline-none focus:border-white/60 focus:bg-white/[0.14] focus:ring-4 focus:ring-white/10 transition-all"
                  />
                  <button
                    type="submit"
                    disabled={newsletterSubmitting}
                    className="h-[56px] px-[30px] rounded-[14px] bg-white text-[#0B1220] text-[15px] font-bold tracking-[-0.01em] whitespace-nowrap transition-all hover:-translate-y-0.5 hover:shadow-[0_12px_28px_-8px_rgba(0,0,0,0.5)] active:translate-y-0 disabled:opacity-55 cursor-pointer"
                  >
                    {newsletterSubmitting
                      ? isFr
                        ? 'Inscription…'
                        : 'Subscribing…'
                      : isFr
                        ? 'S’inscrire'
                        : 'Subscribe'}
                  </button>
                </div>

                {newsletterFeedback && (
                  <p
                    role="status"
                    className={`text-[13.5px] font-medium ${
                      newsletterFeedback.type === 'success' ? 'text-[#8DE8BE]' : 'text-[#FFB8AC]'
                    }`}
                  >
                    {newsletterFeedback.message}
                  </p>
                )}

                <p className="text-[12px] text-white/75">
                  {isFr ? 'En vous inscrivant, vous acceptez notre ' : 'By subscribing you agree to our '}
                  {onOpenLegalPage ? (
                    <a
                      href="/confidentialite"
                      onClick={(e) => {
                        e.preventDefault();
                        onOpenLegalPage('confidentialite');
                      }}
                      className="text-white underline underline-offset-2 hover:text-[#DCE7FF] cursor-pointer"
                    >
                      {isFr ? 'politique de confidentialité' : 'privacy policy'}
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setInfoModal('privacy')}
                      className="text-white underline underline-offset-2 hover:text-[#DCE7FF] cursor-pointer"
                    >
                      {isFr ? 'politique de confidentialité' : 'privacy policy'}
                    </button>
                  )}
                  .
                </p>
              </form>
            </div>
          </div>
        </section>
      </main>

      {/* ===================================================================== */}
      {/* 11. DARK-INK FOOTER (footer) WITH TOP 1PX GRADIENT HAIRLINE           */}
      {/* ===================================================================== */}
      <footer className="gop-footer-top bg-[#0B1220] text-white pt-[60px] sm:pt-[68px] pb-8 px-[18px] sm:px-[26px]">
        <div className="max-w-[1160px] mx-auto">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-8 sm:gap-10 mb-9">
            {/* Brand Column */}
            <div className="col-span-2 space-y-3">
              <p className="font-display text-[20px] font-extrabold tracking-[-0.03em] text-white">
                JOB
                <span className="bg-gradient-to-r from-[#60A5FA] to-[#A5B4FC] bg-clip-text text-transparent">
                  FOUNDS
                </span>
              </p>
              <p className="text-[13.5px] leading-[1.7] text-white/75 max-w-sm">
                {isFr
                  ? 'Plateforme internationale de recherche d’emploi vérifiée, d’outils carrière et de mise en relation directe employeurs.'
                  : 'International verified job search, career tools, and direct employer recruitment workspace.'}
              </p>
              <div className="flex items-center gap-2.5 pt-1">
                <a
                  href="mailto:vadivan@scholarmindpro.com"
                  aria-label="Email JOBFOUNDS"
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-white/[0.08] border border-white/15 hover:bg-white/15 text-white text-xs font-medium transition-colors"
                >
                  <Mail className="w-3.5 h-3.5" />
                  vadivan@scholarmindpro.com
                </a>
              </div>
            </div>

            {/* Entreprises & Ressources */}
            <div>
              <h4 className="text-[11px] font-bold uppercase tracking-[0.13em] text-white/80 mb-4">
                {isFr ? 'Entreprises & Blog' : 'Companies & Blog'}
              </h4>
              <ul className="space-y-2.5 text-sm">
                <li>
                  <button type="button" onClick={() => onNavigate('companies')} className="text-white/90 hover:text-white hover:underline cursor-pointer">
                    {isFr ? 'Entreprises actives' : 'Active Companies'}
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => scrollToSection('blog')} className="text-white/90 hover:text-white hover:underline cursor-pointer">
                    {isFr ? 'Guides & Blog' : 'Career Guides & Blog'}
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => scrollToSection('tarifs')} className="text-white/90 hover:text-white hover:underline cursor-pointer">
                    {isFr ? 'Tarifs' : 'Pricing'}
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => setInfoModal('about')} className="text-white/90 hover:text-white hover:underline cursor-pointer">
                    {isFr ? 'À propos' : 'About JOBFOUNDS'}
                  </button>
                </li>
              </ul>
            </div>

            {/* Assistance & Légal */}
            <div>
              <h4 className="text-[11px] font-bold uppercase tracking-[0.13em] text-white/80 mb-4">
                {isFr ? 'Assistance & Légal' : 'Support & Legal'}
              </h4>
              <ul className="space-y-2.5 text-sm">
                <li>
                  <button type="button" onClick={() => setInfoModal('contact')} className="text-white/90 hover:text-white hover:underline cursor-pointer">
                    {isFr ? 'Nous contacter' : 'Contact us'}
                  </button>
                </li>
                <li>
                  <a
                    href="/mentions-legales"
                    onClick={(e) => {
                      e.preventDefault();
                      if (onOpenLegalPage) onOpenLegalPage('mentions-legales');
                      else setInfoModal('legal');
                    }}
                    className="text-white/90 hover:text-white hover:underline cursor-pointer"
                  >
                    {isFr ? 'Mentions légales' : 'Legal Notice'}
                  </a>
                </li>
                <li>
                  <a
                    href="/confidentialite"
                    onClick={(e) => {
                      e.preventDefault();
                      if (onOpenLegalPage) onOpenLegalPage('confidentialite');
                      else setInfoModal('privacy');
                    }}
                    className="text-white/90 hover:text-white hover:underline cursor-pointer"
                  >
                    {isFr ? 'Politique de confidentialité' : 'Privacy Policy'}
                  </a>
                </li>
                <li>
                  <a
                    href="/cgu"
                    onClick={(e) => {
                      e.preventDefault();
                      if (onOpenLegalPage) onOpenLegalPage('cgu');
                      else setInfoModal('terms');
                    }}
                    className="text-white/90 hover:text-white hover:underline cursor-pointer"
                  >
                    {isFr ? 'Conditions d’utilisation (CGU)' : 'Terms of Use (CGU)'}
                  </a>
                </li>
                <li>
                  <button type="button" onClick={() => setInfoModal('cgv')} className="text-white/90 hover:text-white hover:underline cursor-pointer">
                    {isFr ? 'CGV & Résiliation' : 'Terms of Sale'}
                  </button>
                </li>
                {onOpenCookiePrefs && (
                  <li>
                    <button
                      type="button"
                      onClick={onOpenCookiePrefs}
                      className="text-white/90 hover:text-white hover:underline cursor-pointer"
                    >
                      {isFr ? 'Gérer mes cookies' : 'Cookie Preferences'}
                    </button>
                  </li>
                )}
              </ul>
            </div>
          </div>

          <p className="pt-6 mb-6 border-t border-white/10 text-[11.5px] leading-[1.75] text-white/80">
            {isFr
              ? 'JOBFOUNDS applique des standards stricts de transparence dans le recrutement international : aucune offre fictive, aucun logo inventé, aucune promesse d’embauche garantie. Les annonces externes renvoient vers les canaux officiels des employeurs, seuls responsables de leurs recrutements.'
              : 'JOBFOUNDS upholds strict transparency standards in international hiring: zero fabricated listings, zero invented logos, and no guaranteed employment claims. External openings link directly to official employer channels.'}
          </p>

          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-[13px] text-white/80">
            <span>
              © {new Date().getFullYear()} JOBFOUNDS® — Powered by VADIVAN.{' '}
              {isFr ? 'Trouve le meilleur job. Sans stress.' : 'Find the best job. Stress-free.'} · vadivan@scholarmindpro.com
            </span>
            <div className="flex items-center gap-3">
              <label htmlFor="landing-footer-lang" className="sr-only">
                Language
              </label>
              <select
                id="landing-footer-lang"
                value={lang}
                onChange={(e) => onChangeLang(e.target.value as Lang)}
                className="text-xs font-semibold text-white bg-white/10 border border-white/20 rounded-full px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-[#60A5FA]"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code} className="bg-[#0B1220] text-white">
                    {l.label} — {l.native}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </footer>

      {/* ===================================================================== */}
      {/* LEGAL / TRUST / CONTACT MODAL (ALL EXISTING POLICIES PRESERVED)       */}
      {/* ===================================================================== */}
      {infoModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="landing-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0B1220]/60 backdrop-blur-xs"
          onClick={() => setInfoModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-[24px] bg-white border border-[#E4E9F2] p-6 sm:p-7 space-y-5 shadow-[var(--jf-drop-sh)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <h2
                id="landing-modal-title"
                className="font-display text-xl font-extrabold text-[#0B1220]"
              >
                {infoModalContent[infoModal].title}
              </h2>
              <button
                type="button"
                onClick={() => setInfoModal(null)}
                aria-label={isFr ? 'Fermer' : 'Close'}
                className="p-1.5 rounded-full text-[#5B677B] hover:bg-[#F6F9FE] hover:text-[#0B1220] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-sm text-[#4A5568] leading-relaxed">
              {infoModalContent[infoModal].paragraphs.map((p, idx) => (
                <p key={idx}>{p}</p>
              ))}
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setInfoModal(null)}
                className="px-4 py-2 text-sm font-semibold text-[#4A5568] bg-[#F6F9FE] hover:bg-[#EEF4FF] border border-[#E4E9F2] rounded-[12px] cursor-pointer"
              >
                {isFr ? 'Fermer' : 'Close'}
              </button>
              {infoModalContent[infoModal].actionLabel && infoModalContent[infoModal].onAction && (
                <button
                  type="button"
                  onClick={infoModalContent[infoModal].onAction}
                  className="px-5 py-2 text-sm font-semibold rounded-[12px] gop-grad-btn cursor-pointer"
                >
                  {infoModalContent[infoModal].actionLabel}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
