import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowRight,
  BookmarkPlus,
  Briefcase,
  Building2,
  Check,
  Compass,
  ExternalLink,
  FileText,
  Globe,
  Mail,
  MapPin,
  Menu,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { AccountRole, CompanyJobDoc, JobListing, Lang, WorkspaceTab } from '../types';
import { pickLang, SUPPORTED_LANGUAGES } from '../i18n';
import { fetchLiveJobFeeds, fetchServerEmployerJobs } from '../utils/api';
import { safeExternalUrl } from '../utils/safeUrl';
import { BrandLogo } from './ui';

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
}

type InfoModalKey = 'about' | 'legal' | 'privacy' | 'terms' | 'cgv' | 'limits' | 'contact' | null;
type OfferFilterPreset = 'all' | 'europe' | 'north_america' | 'remote' | 'direct';
type TrialStage = 'a_preparer' | 'envoyee' | 'entretien' | 'reponse';

interface PublicVerifiedOffer {
  id: string;
  title: string;
  company: string;
  location: string;
  workMode: string;
  contractType: string;
  publishedDate: string;
  sourceUrl: string;
  isEmployerDirect: boolean;
}

interface ActiveHiringCompany {
  name: string;
  location: string;
  openCount: number;
  sampleRole: string;
  officialUrl: string;
  isEmployerDirect: boolean;
}

interface TrialTrackedOffer {
  offer: PublicVerifiedOffer;
  stage: TrialStage;
  note: string;
}

const REVEAL = {
  initial: { opacity: 0, y: 18 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, amount: 0.15 },
  transition: { duration: 0.5, ease: [0.16, 1, 0.3, 1] as const },
};

function companyInitials(name: string): string {
  const parts = (name || 'JF').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (parts[0] || 'JF').slice(0, 2).toUpperCase();
}

function mapEmployerJobToPublicOffer(
  job: CompanyJobDoc & { createdAt?: string }
): PublicVerifiedOffer {
  const loc = [job.city, job.country].filter(Boolean).join(', ') || 'International';
  const published =
    typeof job.createdAt === 'string' && job.createdAt.length >= 10
      ? job.createdAt.slice(0, 10)
      : '';
  return {
    id: `employer-${job.id}`,
    title: job.title,
    company: job.companyName,
    location: loc,
    workMode: job.workMode || '',
    contractType: job.contractType || '',
    publishedDate: published,
    sourceUrl: job.companyWebsite || '',
    isEmployerDirect: true,
  };
}

function mapFeedJobToPublicOffer(job: JobListing): PublicVerifiedOffer {
  const loc = [job.city, job.country].filter(Boolean).join(', ') || 'International';
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    location: loc,
    workMode: job.workMode || '',
    contractType: job.contractType || '',
    publishedDate: job.publishedDate || '',
    sourceUrl: job.sourceUrl || '',
    isEmployerDirect: Boolean(job.isEmployerDirect),
  };
}

function formatDisplayDate(raw: string, lang: Lang): string {
  if (!raw) return '';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  const localeMap: Record<Lang, string> = {
    fr: 'fr-FR',
    en: 'en-GB',
    es: 'es-ES',
    de: 'de-DE',
    pt: 'pt-PT',
    ar: 'ar-SA',
  };
  try {
    return new Intl.DateTimeFormat(localeMap[lang] || 'fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(parsed);
  } catch {
    return raw.slice(0, 10);
  }
}

export function LandingPage({
  lang,
  onChangeLang,
  signedInEmail,
  onNavigate,
  onSelectPersona,
  onSignIn,
  onStartRegister,
}: LandingPageProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [infoModal, setInfoModal] = useState<InfoModalKey>(null);

  // 1. REAL LIVE VERIFIED OFFERS (fetched from live feeds & registered employers)
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCountry, setSearchCountry] = useState('');
  const [activePreset, setActivePreset] = useState<OfferFilterPreset>('all');
  const [allLiveOffers, setAllLiveOffers] = useState<PublicVerifiedOffer[]>([]);
  const [verifiedAt, setVerifiedAt] = useState<string>('');
  const [loadingOffers, setLoadingOffers] = useState(true);
  const [offersError, setOffersError] = useState<string | null>(null);

  // 2. REAL INTERACTIVE APPLICATION TRACKER TRIAL (strictly using real loaded offers selected by visitor)
  const [trialList, setTrialList] = useState<TrialTrackedOffer[]>([]);

  const isFr = lang === 'fr';

  const copy = pickLang(lang, {
    fr: {
      navJobs: 'Trouver un emploi',
      navOpportunities: 'Entreprises actives',
      navCv: 'CV & Dossiers',
      navCompanies: 'Recruteurs',
      navTracking: 'Suivi',
      navLogin: 'Se connecter',
      navWorkspace: 'Mon espace',
      navStart: 'Commencer gratuitement',

      heroTitle1: 'Votre prochain emploi mérite',
      heroTitle2Prefix: 'une ',
      heroTitle2Highlight: 'vraie opportunité.',
      heroSub:
        'Découvrez des offres d’emploi vérifiées, identifiez les entreprises qui recrutent et suivez vos candidatures depuis un seul espace. JOBFOUNDS vous accompagne à chaque étape de votre recherche professionnelle.',
      heroCtaPrimary: 'Trouver un emploi',
      heroCtaSecondary: 'Voir les annonces',

      showcaseTitle: 'Des annonces',
      showcaseSubtitle:
        'Consultez l’entreprise, le poste, la localisation, la date de publication et le lien officiel avant de postuler.',
      searchPlaceholderJob: 'Poste, métier ou compétence…',
      searchPlaceholderCountry: 'Pays ou région…',
      searchBtn: 'Rechercher',
      presetAll: 'Toutes',
      presetEurope: 'Europe',
      presetNorthAmerica: 'Amérique du Nord',
      presetRemote: 'Télétravail',
      presetDirect: 'Employeurs directs',
      offersLoading: 'Chargement des offres…',
      offersErrorMsg: 'Impossible de charger les offres en direct pour le moment.',
      offersEmptyMsg:
        'Aucune offre ne correspond exactement à ce filtre pour le moment. Essayez une autre recherche ou ouvrez la recherche complète.',
      offersRetry: 'Actualiser',
      offersOfficial: 'Annonce officielle',
      offersApply: 'Candidater',
      offersTrack: 'Tester le suivi',
      offersTracked: 'Dans le suivi',
      offersSeeAll: 'Ouvrir la recherche internationale complète',

      oppKicker: 'Opportunités & Entreprises qui recrutent',
      oppTitle: 'Des entreprises réellement actives, et une distinction claire entre confirmé et probable.',
      oppDesc:
        'Ci-contre figurent uniquement des entreprises ayant des postes ouverts vérifiés dans les offres chargées à l’instant. Sur JOBFOUNDS, nous séparons toujours les postes officiellement publiés des pistes probables destinées aux candidatures spontanées.',
      oppCta: 'Explorer les opportunités',

      cvTitle: 'Préparez un dossier professionnel fidèle à votre vrai parcours.',
      cvDesc:
        'Rédigez ou importez votre CV, adaptez vos lettres de motivation et préparez vos candidatures spontanées en gardant toujours le dernier mot avant chaque envoi.',
      cvCta: 'Créer mon CV complet',

      trackTitle: 'Suivez vos candidatures réelles, vos entretiens et les réponses des employeurs.',
      trackDesc:
        'Chaque candidature conserve sa vraie date d’envoi, ses documents joints et le lien officiel de l’annonce. Choisissez une vraie offre chargée sur cette page pour essayer l’organisation du suivi en direct.',
      trackCtaPrimary: 'Consulter les entreprises',
      trackCtaSecondary: 'Ouvrir mon espace de suivi',

      servicesTitle: 'Chaque étape de votre recherche réunie dans un seul espace.',

      finalTitle: 'Votre prochaine opportunité commence ici.',
      finalDesc:
        'Consultez des offres vérifiées, préparez vos candidatures avec méthode et suivez les réponses des employeurs depuis un seul espace.',
      finalCta: 'Trouver un emploi',
      finalSecondary: 'Créer mon compte',
      finalWorkspace: 'Accéder à mon espace',
    },
    en: {
      navJobs: 'Find a Job',
      navOpportunities: 'Active Companies',
      navCv: 'CV & Applications',
      navCompanies: 'Recruiters',
      navTracking: 'Tracking',
      navLogin: 'Sign in',
      navWorkspace: 'My Workspace',
      navStart: 'Start Free',

      heroTitle1: 'Your next job deserves',
      heroTitle2Prefix: 'a ',
      heroTitle2Highlight: 'real opportunity.',
      heroSub:
        'Discover verified job openings, identify companies that are hiring, and track your applications from one workspace. JOBFOUNDS supports you at every step of your career search.',
      heroCtaPrimary: 'Find a Job',
      heroCtaSecondary: 'Browse listings',

      showcaseTitle: 'Job listings',
      showcaseSubtitle:
        'Review the employer, role, location, publication date, and official link before applying.',
      searchPlaceholderJob: 'Role, job title, or skill…',
      searchPlaceholderCountry: 'Country or region…',
      searchBtn: 'Search',
      presetAll: 'All',
      presetEurope: 'Europe',
      presetNorthAmerica: 'North America',
      presetRemote: 'Remote',
      presetDirect: 'Direct employers',
      offersLoading: 'Loading offers…',
      offersErrorMsg: 'Unable to load live job offers right now.',
      offersEmptyMsg:
        'No listings match this exact filter right now. Try another search or open the full international search.',
      offersRetry: 'Refresh',
      offersOfficial: 'Official listing',
      offersApply: 'Apply',
      offersTrack: 'Try tracker',
      offersTracked: 'In tracker',
      offersSeeAll: 'Open full international job search',

      oppKicker: 'Opportunities & Hiring Companies',
      oppTitle: 'Real active employers, with a clear line between confirmed and probable.',
      oppDesc:
        'The companies listed beside this panel have real verified openings loaded right now. On JOBFOUNDS, confirmed job postings are always separated from probable growth leads for spontaneous outreach.',
      oppCta: 'Explore opportunities',

      cvTitle: 'Prepare a professional dossier grounded in your real experience.',
      cvDesc:
        'Build or import your CV, adapt cover letters, and prepare spontaneous applications with full control before anything is sent.',
      cvCta: 'Build my full CV',

      trackTitle: 'Track real applications, interviews, and employer responses in one place.',
      trackDesc:
        'Every tracked application keeps its real submission date, attached files, and official posting link. Select any real live listing from this page to try the tracker live.',
      trackCtaPrimary: 'Browse companies',
      trackCtaSecondary: 'Open my tracker',

      servicesTitle: 'Every stage of your job search brought together in one space.',

      finalTitle: 'Your next opportunity starts here.',
      finalDesc:
        'Browse verified listings, prepare methodical applications, and follow employer responses from one workspace.',
      finalCta: 'Find a Job',
      finalSecondary: 'Create my account',
      finalWorkspace: 'Open my workspace',
    },
    es: {
      navJobs: 'Buscar empleo',
      navOpportunities: 'Empresas activas',
      navCv: 'CV y Candidaturas',
      navCompanies: 'Reclutadores',
      navTracking: 'Seguimiento',
      navLogin: 'Iniciar sesión',
      navWorkspace: 'Mi espacio',
      navStart: 'Empezar gratis',

      heroTitle1: 'Tu próximo empleo merece',
      heroTitle2Prefix: 'una ',
      heroTitle2Highlight: 'oportunidad real.',
      heroSub:
        'Descubre ofertas de empleo verificadas, identifica empresas que contratan y sigue tus candidaturas desde un solo espacio. JOBFOUNDS te acompaña en cada etapa de tu búsqueda profesional.',
      heroCtaPrimary: 'Buscar empleo',
      heroCtaSecondary: 'Ver los anuncios',

      showcaseTitle: 'Anuncios',
      showcaseSubtitle:
        'Consulta empresa, puesto, ubicación, fecha de publicación y enlace oficial antes de postular.',
      searchPlaceholderJob: 'Puesto o especialidad…',
      searchPlaceholderCountry: 'País o región…',
      searchBtn: 'Buscar',
      presetAll: 'Todas',
      presetEurope: 'Europa',
      presetNorthAmerica: 'América del Norte',
      presetRemote: 'Teletrabajo',
      presetDirect: 'Empleadores directos',
      offersLoading: 'Cargando ofertas…',
      offersErrorMsg: 'No se pudieron cargar las ofertas en directo en este momento.',
      offersEmptyMsg: 'No hay ofertas que coincidan con este filtro ahora mismo.',
      offersRetry: 'Actualizar',
      offersOfficial: 'Anuncio oficial',
      offersApply: 'Postular',
      offersTrack: 'Probar seguimiento',
      offersTracked: 'En seguimiento',
      offersSeeAll: 'Abrir búsqueda internacional completa',

      oppKicker: 'Oportunidades y empresas activas',
      oppTitle: 'Empresas reales que contratan ahora, distinguiendo confirmado de probable.',
      oppDesc:
        'Las empresas mostradas aquí tienen vacantes verificadas cargadas en este momento. En JOBFOUNDS siempre separamos puestos confirmados de señales probables.',
      oppCta: 'Explorar oportunidades',

      cvTitle: 'Prepara un dossier profesional fiel a tu trayectoria real.',
      cvDesc:
        'Prepara tu CV, cartas de motivación y candidaturas espontáneas revisadas siempre por ti.',
      cvCta: 'Crear mi CV completo',

      trackTitle: 'Sigue tus candidaturas reales, entrevistas y respuestas de empleadores.',
      trackDesc:
        'Elige cualquier oferta real cargada en esta página para probar la organización de tu seguimiento en directo.',
      trackCtaPrimary: 'Ver empresas',
      trackCtaSecondary: 'Abrir mi seguimiento',

      servicesTitle: 'Cada etapa de tu búsqueda reunida en un solo espacio.',

      finalTitle: 'Tu próxima oportunidad comienza aquí.',
      finalDesc: 'Consulta ofertas verificadas y gestiona tus candidaturas desde un solo espacio.',
      finalCta: 'Buscar empleo',
      finalSecondary: 'Crear mi cuenta',
      finalWorkspace: 'Abrir mi espacio',
    },
    de: {
      navJobs: 'Jobs finden',
      navOpportunities: 'Aktive Unternehmen',
      navCv: 'CV & Bewerbungen',
      navCompanies: 'Recruiter',
      navTracking: 'Übersicht',
      navLogin: 'Anmelden',
      navWorkspace: 'Mein Bereich',
      navStart: 'Kostenlos starten',

      heroTitle1: 'Ihr nächster Job verdient',
      heroTitle2Prefix: 'eine ',
      heroTitle2Highlight: 'echte Chance.',
      heroSub:
        'Entdecken Sie geprüfte Stellenangebote, erkennen Sie aktiv suchende Unternehmen und verfolgen Sie Ihre Bewerbungen an einem Ort. JOBFOUNDS begleitet Sie bei jedem Schritt.',
      heroCtaPrimary: 'Job finden',
      heroCtaSecondary: 'Anzeigen ansehen',

      showcaseTitle: 'Stellenanzeigen',
      showcaseSubtitle:
        'Prüfen Sie Unternehmen, Position, Standort, Veröffentlichungsdatum und offiziellen Link.',
      searchPlaceholderJob: 'Position oder Beruf…',
      searchPlaceholderCountry: 'Land oder Region…',
      searchBtn: 'Suchen',
      presetAll: 'Alle',
      presetEurope: 'Europa',
      presetNorthAmerica: 'Nordamerika',
      presetRemote: 'Remote',
      presetDirect: 'Direkte Arbeitgeber',
      offersLoading: 'Stellen werden geladen…',
      offersErrorMsg: 'Aktuelle Stellenangebote konnten gerade nicht geladen werden.',
      offersEmptyMsg: 'Für diesen Filter wurden aktuell keine Stellen gefunden.',
      offersRetry: 'Aktualisieren',
      offersOfficial: 'Offizielle Anzeige',
      offersApply: 'Bewerben',
      offersTrack: 'Übersicht testen',
      offersTracked: 'In Übersicht',
      offersSeeAll: 'Vollständige internationale Suche öffnen',

      oppKicker: 'Chancen & aktive Unternehmen',
      oppTitle: 'Echte Unternehmen mit offenen Stellen — klar getrennt von wahrscheinlichen Hinweisen.',
      oppDesc:
        'Die nebenstehenden Unternehmen stammen direkt aus den aktuell geladenen Angeboten. Offene Stellen und wahrscheinliche Hinweise bleiben stets sauber getrennt.',
      oppCta: 'Chancen entdecken',

      cvTitle: 'Bereiten Sie Unterlagen vor, die Ihrer echten Erfahrung entsprechen.',
      cvDesc:
        'Erstellen oder importieren Sie Ihren Lebenslauf und bereiten Sie Bewerbungen mit voller Kontrolle vor.',
      cvCta: 'Vollständigen Lebenslauf erstellen',

      trackTitle: 'Verfolgen Sie echte Bewerbungen, Gespräche und Rückmeldungen.',
      trackDesc:
        'Wählen Sie eine echte geladene Stelle auf dieser Seite, um die Bewerbungsübersicht live zu testen.',
      trackCtaPrimary: 'Unternehmen ansehen',
      trackCtaSecondary: 'Bewerbungsübersicht öffnen',

      servicesTitle: 'Alle Schritte Ihrer Jobsuche an einem einzigen Ort.',

      finalTitle: 'Ihre nächste Chance beginnt hier.',
      finalDesc: 'Entdecken Sie geprüfte Stellen und verfolgen Sie alle Bewerbungen an einem Ort.',
      finalCta: 'Job finden',
      finalSecondary: 'Konto erstellen',
      finalWorkspace: 'Meinen Bereich öffnen',
    },
    pt: {
      navJobs: 'Encontrar vagas',
      navOpportunities: 'Empresas ativas',
      navCv: 'CV e Candidaturas',
      navCompanies: 'Recrutadores',
      navTracking: 'Acompanhamento',
      navLogin: 'Entrar',
      navWorkspace: 'Meu espaço',
      navStart: 'Começar grátis',

      heroTitle1: 'Seu próximo emprego merece',
      heroTitle2Prefix: 'uma ',
      heroTitle2Highlight: 'oportunidade real.',
      heroSub:
        'Descubra vagas verificadas, identifique empresas que estão contratando e acompanhe suas candidaturas em um só espaço. A JOBFOUNDS acompanha cada etapa da sua busca.',
      heroCtaPrimary: 'Encontrar um emprego',
      heroCtaSecondary: 'Ver anúncios',

      showcaseTitle: 'Anúncios',
      showcaseSubtitle: 'Consulte empresa, cargo, localização, data de publicação e link oficial.',
      searchPlaceholderJob: 'Cargo ou área…',
      searchPlaceholderCountry: 'País ou região…',
      searchBtn: 'Pesquisar',
      presetAll: 'Todas',
      presetEurope: 'Europa',
      presetNorthAmerica: 'América do Norte',
      presetRemote: 'Remoto',
      presetDirect: 'Empregadores diretos',
      offersLoading: 'Carregando vagas…',
      offersErrorMsg: 'Não foi possível carregar as vagas ao vivo neste momento.',
      offersEmptyMsg: 'Nenhuma vaga encontrada para este filtro no momento.',
      offersRetry: 'Atualizar',
      offersOfficial: 'Anúncio oficial',
      offersApply: 'Candidatar',
      offersTrack: 'Testar acompanhamento',
      offersTracked: 'No acompanhamento',
      offersSeeAll: 'Abrir busca internacional completa',

      oppKicker: 'Oportunidades e empresas ativas',
      oppTitle: 'Empresas reais contratando agora, separando confirmado de provável.',
      oppDesc:
        'As empresas listadas ao lado têm vagas verificadas carregadas neste instante. Na JOBFOUNDS separamos sempre vagas confirmadas de sinais prováveis.',
      oppCta: 'Explorar oportunidades',

      cvTitle: 'Prepare um currículo fiel à sua trajetória real.',
      cvDesc:
        'Crie ou importe seu CV, adapte cartas de apresentação e revise tudo antes de enviar.',
      cvCta: 'Criar meu CV completo',

      trackTitle: 'Acompanhe candidaturas reais, entrevistas e respostas.',
      trackDesc:
        'Escolha qualquer vaga real carregada nesta página para testar a organização do acompanhamento ao vivo.',
      trackCtaPrimary: 'Ver empresas',
      trackCtaSecondary: 'Abrir acompanhamento',

      servicesTitle: 'Cada etapa da sua busca reunida em um só espaço.',

      finalTitle: 'Sua próxima oportunidade começa aqui.',
      finalDesc: 'Consulte vagas verificadas e gerencie suas candidaturas em um só lugar.',
      finalCta: 'Encontrar um emprego',
      finalSecondary: 'Criar minha conta',
      finalWorkspace: 'Abrir meu espaço',
    },
    ar: {
      navJobs: 'البحث عن وظيفة',
      navOpportunities: 'شركات نشطة',
      navCv: 'السيرة والتقديمات',
      navCompanies: 'جهات التوظيف',
      navTracking: 'المتابعة',
      navLogin: 'تسجيل الدخول',
      navWorkspace: 'مساحتي',
      navStart: 'ابدأ مجاناً',

      heroTitle1: 'وظيفتك القادمة تستحق',
      heroTitle2Prefix: '',
      heroTitle2Highlight: 'فرصة حقيقية.',
      heroSub:
        'اكتشف فرص عمل موثّقة، وتعرّف على الشركات التي توظّف فعلياً، وتابع طلبات التقديم من مساحة واحدة. ترافقك JOBFOUNDS في كل خطوة من بحثك المهني.',
      heroCtaPrimary: 'البحث عن وظيفة',
      heroCtaSecondary: 'استعراض الإعلانات',

      showcaseTitle: 'إعلانات الوظائف',
      showcaseSubtitle: 'راجع الشركة والمسمى الوظيفي والموقع وتاريخ النشر والرابط الرسمي قبل التقديم.',
      searchPlaceholderJob: 'المسمى الوظيفي أو التخصص…',
      searchPlaceholderCountry: 'الدولة أو المنطقة…',
      searchBtn: 'بحث',
      presetAll: 'الكل',
      presetEurope: 'أوروبا',
      presetNorthAmerica: 'أمريكا الشمالية',
      presetRemote: 'عن بُعد',
      presetDirect: 'أصحاب عمل مباشرون',
      offersLoading: 'جارٍ تحميل الوظائف…',
      offersErrorMsg: 'تعذر تحميل العروض المباشرة حالياً.',
      offersEmptyMsg: 'لا توجد عروض مطابقة لهذا التصنيف حالياً.',
      offersRetry: 'تحديث',
      offersOfficial: 'الإعلان الرسمي',
      offersApply: 'تقديم',
      offersTrack: 'تجربة المتابعة',
      offersTracked: 'قيد المتابعة',
      offersSeeAll: 'فتح البحث الدولي الكامل',

      oppKicker: 'الفرص والشركات النشطة',
      oppTitle: 'شركات حقيقية توظّف الآن، مع فصل واضح بين المؤكد والمحتمل.',
      oppDesc:
        'الشركات المعروضة هنا لديها وظائف حقيقية موثّقة جرى تحميلها للتو، مع فصل تام بين الشواغر المؤكدة والإشارات المحتملة.',
      oppCta: 'استكشاف الفرص',

      cvTitle: 'جهّز ملفاً مهنياً يعكس خبرتك الحقيقية.',
      cvDesc: 'أنشئ أو استورد سيرتك الذاتية وراجع طلباتك قبل إرسالها.',
      cvCta: 'إنشاء سيرتي الكاملة',

      trackTitle: 'تابع طلباتك الحقيقية ومقابلاتك وردود أصحاب العمل.',
      trackDesc: 'اختر أي وظيفة حقيقية محمّلة في هذه الصفحة لتجربة تنظيم المتابعة مباشرة.',
      trackCtaPrimary: 'استعراض الشركات',
      trackCtaSecondary: 'فتح سجل المتابعة',

      servicesTitle: 'كل مراحل بحثك الوظيفي في مساحة واحدة.',

      finalTitle: 'فرصتك القادمة تبدأ هنا.',
      finalDesc: 'تصفّح الوظائف الموثّقة ونظّم جميع طلباتك من مساحة واحدة.',
      finalCta: 'البحث عن وظيفة',
      finalSecondary: 'إنشاء حساب',
      finalWorkspace: 'فتح مساحتي',
    },
  });

  const loadPublicOffers = useCallback(
    async (queryVal: string, countryVal: string, preset: OfferFilterPreset) => {
      setLoadingOffers(true);
      setOffersError(null);
      try {
        const effectiveCountry =
          countryVal.trim() ||
          (preset === 'europe'
            ? 'Europe'
            : preset === 'north_america'
              ? 'North America'
              : '');
        const effectiveWorkMode = preset === 'remote' ? 'Remote' : '';

        const requests: [
          Promise<Awaited<ReturnType<typeof fetchLiveJobFeeds>> | null>,
          Promise<Awaited<ReturnType<typeof fetchServerEmployerJobs>> | null>,
        ] = [
          preset === 'direct'
            ? Promise.resolve(null)
            : fetchLiveJobFeeds({
                query: queryVal.trim(),
                country: effectiveCountry,
                workMode: effectiveWorkMode,
              }),
          fetchServerEmployerJobs(20),
        ];

        const [feedsResult, employerResult] = await Promise.allSettled(requests);

        const combined: PublicVerifiedOffer[] = [];
        let latestTimestamp = '';

        if (
          employerResult.status === 'fulfilled' &&
          employerResult.value &&
          Array.isArray(employerResult.value.jobs)
        ) {
          const qLower = queryVal.trim().toLowerCase();
          const cLower = effectiveCountry.toLowerCase();
          const matchedEmployer = employerResult.value.jobs.filter((job) => {
            const matchQ =
              !qLower ||
              job.title.toLowerCase().includes(qLower) ||
              job.companyName.toLowerCase().includes(qLower) ||
              (job.description || '').toLowerCase().includes(qLower);
            const matchC =
              !cLower ||
              (job.country || '').toLowerCase().includes(cLower) ||
              (job.city || '').toLowerCase().includes(cLower) ||
              (job.workMode || '').toLowerCase().includes(cLower);
            const matchMode =
              !effectiveWorkMode ||
              (job.workMode || '').toLowerCase() === effectiveWorkMode.toLowerCase();
            return matchQ && matchC && matchMode;
          });
          if (matchedEmployer.length > 0) {
            matchedEmployer.forEach((job) => {
              combined.push(mapEmployerJobToPublicOffer(job));
            });
          }
        }

        if (feedsResult.status === 'fulfilled' && feedsResult.value) {
          const feedJobs = Array.isArray(feedsResult.value.jobs) ? feedsResult.value.jobs : [];
          if (feedsResult.value.fetchedAt) {
            latestTimestamp = feedsResult.value.fetchedAt;
          }
          feedJobs.forEach((job) => {
            combined.push(mapFeedJobToPublicOffer(job));
          });
        } else if (preset !== 'direct' && combined.length === 0) {
          throw new Error('Feeds unavailable');
        }

        setAllLiveOffers(combined);
        setVerifiedAt(latestTimestamp || new Date().toISOString());
      } catch {
        setAllLiveOffers([]);
        setOffersError(copy.offersErrorMsg);
      } finally {
        setLoadingOffers(false);
      }
    },
    [copy.offersErrorMsg]
  );

  useEffect(() => {
    void loadPublicOffers('', '', 'all');
  }, [loadPublicOffers]);

  const visibleOffers = useMemo(() => allLiveOffers.slice(0, 5), [allLiveOffers]);

  // Real active hiring companies derived exclusively from live loaded verified offers
  const activeCompanies = useMemo<ActiveHiringCompany[]>(() => {
    const map = new Map<string, ActiveHiringCompany>();
    for (const offer of allLiveOffers) {
      const key = offer.company.trim().toLowerCase();
      if (!key) continue;
      const existing = map.get(key);
      if (existing) {
        existing.openCount += 1;
      } else {
        map.set(key, {
          name: offer.company,
          location: offer.location,
          openCount: 1,
          sampleRole: offer.title,
          officialUrl: offer.sourceUrl,
          isEmployerDirect: offer.isEmployerDirect,
        });
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.openCount - a.openCount)
      .slice(0, 4);
  }, [allLiveOffers]);

  const handleToggleTrialOffer = (offer: PublicVerifiedOffer) => {
    setTrialList((prev) => {
      const exists = prev.some((item) => item.offer.id === offer.id);
      if (exists) {
        return prev.filter((item) => item.offer.id !== offer.id);
      }
      const nextItem: TrialTrackedOffer = { offer, stage: 'a_preparer', note: '' };
      return [nextItem, ...prev].slice(0, 4);
    });
  };

  const handleUpdateTrialStage = (offerId: string, stage: TrialStage) => {
    setTrialList((prev) =>
      prev.map((item) => (item.offer.id === offerId ? { ...item, stage } : item))
    );
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setActivePreset('all');
    void loadPublicOffers(searchQuery, searchCountry, 'all');
  };

  const handleSelectPreset = (preset: OfferFilterPreset) => {
    setActivePreset(preset);
    if (preset !== 'all') {
      setSearchCountry('');
    }
    void loadPublicOffers(searchQuery, '', preset);
  };

  const scrollToSection = (id: string) => {
    setMobileNavOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const navLinks: Array<{
    label: string;
    tab: WorkspaceTab;
    subTab?: CareerSubTab;
  }> = [
    { label: copy.navJobs, tab: 'jobs' },
    { label: copy.navOpportunities, tab: 'hidden' },
    { label: copy.navCv, tab: 'cv' },
    { label: copy.navCompanies, tab: 'companies' },
    { label: copy.navTracking, tab: 'career', subTab: 'tracker' },
  ];

  const filterPresets: Array<{ key: OfferFilterPreset; label: string }> = [
    { key: 'all', label: copy.presetAll },
    { key: 'europe', label: copy.presetEurope },
    { key: 'north_america', label: copy.presetNorthAmerica },
    { key: 'remote', label: copy.presetRemote },
    { key: 'direct', label: copy.presetDirect },
  ];

  const stageLabels: Record<TrialStage, string> = isFr
    ? {
        a_preparer: 'À préparer',
        envoyee: 'Envoyée',
        entretien: 'Entretien',
        reponse: 'Réponse reçue',
      }
    : {
        a_preparer: 'To prepare',
        envoyee: 'Sent',
        entretien: 'Interview',
        reponse: 'Reply received',
      };

  const cvFeatures = isFr
    ? [
        'Importation de votre CV existant (PDF et Word .docx)',
        'Mise en page claire et fidèle à votre vraie expérience',
        'Rédaction de lettres de motivation adaptées à chaque poste',
        'Candidatures spontanées relues et validées par vos soins avant envoi',
        'Exportation propre au format PDF et Word (.docx)',
        'Préparation structurée pour aborder vos entretiens avec confiance',
      ]
    : [
        'Import your existing CV (PDF and Word .docx)',
        'Clear layout strictly faithful to your real experience',
        'Cover letters adapted to each role',
        'Spontaneous applications reviewed and approved by you before sending',
        'Clean PDF and native Word (.docx) export',
        'Structured preparation to approach interviews with confidence',
      ];

  const serviceCards: Array<{
    key: string;
    eyebrow: string;
    title: string;
    desc: string;
    cta: string;
    featured?: boolean;
    icon: typeof Globe;
    previewLines: string[];
    action: () => void;
  }> = [
    {
      key: 'discovery',
      eyebrow: isFr ? 'OFFRES D’EMPLOI' : 'JOB OFFERS',
      title: isFr
        ? 'Recherche internationale d’emplois réels.'
        : 'International search for real job openings.',
      desc: isFr
        ? 'Explorez des offres d’entreprises qui recrutent dans plusieurs pays et continents, avec leurs liens officiels.'
        : 'Explore listings from hiring companies across countries and continents with official links.',
      cta: isFr ? 'Explorer les offres' : 'Explore jobs',
      icon: Globe,
      previewLines: [
        isFr ? 'Pays, ville, télétravail, type de contrat' : 'Country, city, remote, contract filters',
        isFr ? 'Lien direct vers l’annonce officielle' : 'Direct link to the official posting',
      ],
      action: () => onNavigate('jobs'),
    },
    {
      key: 'hidden',
      eyebrow: isFr ? 'OPPORTUNITÉS PROFESSIONNELLES' : 'OPPORTUNITIES',
      title: isFr
        ? 'Offres confirmées et pistes probables clairement séparées.'
        : 'Confirmed openings and probable leads clearly separated.',
      desc: isFr
        ? 'Identifiez les entreprises en développement pour préparer des candidatures spontanées ciblées, sans jamais confondre piste probable et poste ouvert.'
        : 'Identify growing companies for targeted spontaneous outreach without ever confusing probable leads with confirmed openings.',
      cta: isFr ? 'Voir les opportunités' : 'Explore opportunities',
      featured: true,
      icon: Compass,
      previewLines: [
        isFr ? 'Distinction stricte confirmé / probable' : 'Strict confirmed vs probable clarity',
        isFr ? 'Candidatures spontanées validées par vous' : 'User-approved spontaneous outreach',
      ],
      action: () => onNavigate('hidden'),
    },
    {
      key: 'cv',
      eyebrow: isFr ? 'CV & LETTRES' : 'CV & LETTERS',
      title: isFr
        ? 'Préparez un CV et une lettre fidèles à votre parcours.'
        : 'Prepare resumes and letters faithful to your experience.',
      desc: isFr
        ? 'Importez votre CV PDF ou Word, adaptez vos documents à chaque offre et exportez des fichiers soignés sans jamais inventer de compétences.'
        : 'Import PDF or Word resumes, adapt documents to each role, and export clean files grounded strictly in your real background.',
      cta: isFr ? 'Préparer mon CV' : 'Prepare my CV',
      icon: FileText,
      previewLines: [
        isFr ? 'Import & export PDF et Word (.docx)' : 'PDF and Word (.docx) import & export',
        isFr ? 'Plusieurs versions selon le poste visé' : 'Multiple saved versions per target role',
      ],
      action: () => onNavigate('cv'),
    },
    {
      key: 'companies',
      eyebrow: isFr ? 'ENTREPRISES & RECRUTEURS' : 'COMPANIES & RECRUITERS',
      title: isFr
        ? 'Sites officiels et coordonnées vérifiables.'
        : 'Official websites and verifiable business contacts.',
      desc: isFr
        ? 'Consultez les pages carrières officielles, distinguez les contacts vérifiés des contacts non vérifiés et accédez à l’espace employeurs.'
        : 'Review official careers pages, distinguish verified contacts from unverified ones, and access the direct employer space.',
      cta: isFr ? 'Consulter les entreprises' : 'Browse companies',
      icon: Building2,
      previewLines: [
        isFr ? 'Contacts vérifiés / non vérifiés séparés' : 'Verified vs unverified contacts labeled',
        isFr ? 'Aucune adresse e-mail inventée' : 'Zero fabricated email addresses',
      ],
      action: () => onNavigate('companies'),
    },
    {
      key: 'applications',
      eyebrow: isFr ? 'SUIVI PROFESSIONNEL' : 'APPLICATION TRACKING',
      title: isFr
        ? 'Suivez toutes vos candidatures au même endroit.'
        : 'Track every application and reply in one workspace.',
      desc: isFr
        ? 'Gardez l’historique exact de vos envois, pièces jointes, entretiens et réponses employeurs, avec synchronisation Gmail facultative.'
        : 'Keep exact records of submissions, attachments, interviews, and employer replies with optional Gmail sync.',
      cta: isFr ? 'Ouvrir mon suivi' : 'Open tracker',
      icon: Briefcase,
      previewLines: [
        isFr ? 'Statuts réels et date d’envoi enregistrée' : 'Real statuses and recorded send dates',
        isFr ? 'Synchronisation Google / Gmail facultative' : 'Optional Google / Gmail sync',
      ],
      action: () => onNavigate('career', 'tracker'),
    },
    {
      key: 'verify',
      eyebrow: isFr ? 'VÉRIFICATION & ENTRETIENS' : 'VERIFICATION & INTERVIEWS',
      title: isFr
        ? 'Contrôlez une offre et préparez vos entretiens.'
        : 'Verify offers and prepare for interviews.',
      desc: isFr
        ? 'Vérifiez la fiabilité d’une annonce avant de partager vos documents personnels et préparez sereinement vos échanges avec les recruteurs.'
        : 'Check offer reliability before sharing personal documents and prepare thoughtfully for recruiter interviews.',
      cta: isFr ? 'Vérifier une offre' : 'Verify an offer',
      icon: ShieldCheck,
      previewLines: [
        isFr ? 'Contrôle des liens et points de vigilance' : 'Link verification and caution checks',
        isFr ? 'Préparation structurée aux entretiens' : 'Structured interview preparation',
      ],
      action: () => onNavigate('verify'),
    },
  ];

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
            'Contact officiel & délégué à la protection des données : contact@jobfounds.com.',
            'Hébergement & infrastructure : serveur applicatif hébergé sur infrastructure sécurisée HTTPS (Hostinger / Google Cloud & Firebase). Les paiements par carte bancaire, lorsqu’ils sont activés, sont traités exclusivement par Stripe (aucune donnée bancaire n’est stockée sur JOBFOUNDS).',
            'Propriété intellectuelle : l’interface, la marque JOBFOUNDS et les contenus éditoriaux sont protégés. Les marques, logos et annonces d’entreprises tierces demeurent la propriété exclusive de leurs détenteurs respectifs.',
          ]
        : [
            'Platform Publisher: JOBFOUNDS (jobfounds.com) — Independent international career guidance, job search, employer connection, and application-tracking service.',
            'Official Contact & Data Protection Contact: contact@jobfounds.com.',
            'Hosting & Infrastructure: Hosted on HTTPS-encrypted cloud infrastructure (Hostinger / Google Cloud & Firebase). Optional card payments are processed exclusively through Stripe; JOBFOUNDS never stores payment card numbers.',
            'Intellectual Property: The JOBFOUNDS interface, brand, and original editorial content are protected. Third-party company names, logos, and external job listings remain the exclusive property of their respective owners.',
          ],
      actionLabel: isFr ? 'Contacter l’équipe' : 'Contact Team',
      onAction: () => {
        setInfoModal('contact');
      },
    },
    terms: {
      title: isFr ? 'Conditions générales d’utilisation (CGU)' : 'Terms of Use',
      paragraphs: isFr
        ? [
            '1. Objet : JOBFOUNDS met à disposition un espace permettant de consulter des offres d’emploi, préparer des dossiers de candidature, suivre ses démarches et, pour les employeurs, publier des postes ouverts.',
            '2. Responsabilité de l’utilisateur : chaque candidat et chaque employeur garantit l’exactitude, la sincérité et la légalité des informations publiées ou transmises (CV, lettres, offres d’emploi, coordonnées).',
            '3. Offres tierces & abonnements : les annonces externes renvoient vers les sites officiels des employeurs, qui restent seuls responsables de leur contenu et de leur recrutement. Les formules payantes éventuelles sont sans engagement et résiliables à tout moment depuis le portail de facturation.',
            '4. Absence de garantie d’embauche : JOBFOUNDS est un outil d’accompagnement et de mise en relation ; il ne garantit ni réponse, ni entretien, ni signature de contrat de travail.',
          ]
        : [
            '1. Scope: JOBFOUNDS provides a workspace to browse job openings, prepare application materials, track submissions, and allow employers to publish open roles.',
            '2. User Responsibility: Candidates and employers are solely responsible for the accuracy, honesty, and legality of all information they publish or submit (CVs, cover letters, job listings, and contact details).',
            '3. Third-Party Listings & Subscriptions: External job postings link to official employer sites, which remain solely responsible for hiring terms. Optional paid plans carry no lock-in and can be canceled anytime via the billing portal.',
            '4. No Employment Guarantee: JOBFOUNDS is a career and recruitment workspace; it never guarantees replies, interviews, or job offers.',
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
            '1. Formules candidats & tarifs : JOBFOUNDS propose deux abonnements mensuels candidats sans engagement de durée : Plan Starter à 10 $ USD / mois et Plan Premium à 25 $ USD / mois. L’accès employeur / recruteur pour publier des offres directes est gratuit.',
            '2. Paiement sécurisé & renouvellement : les paiements sont traités exclusivement par Stripe Checkout (carte bancaire). L’abonnement est activé uniquement après confirmation réelle du paiement par Stripe et se renouvelle automatiquement chaque mois à date anniversaire.',
            '3. Changement de formule & résiliation : vous pouvez passer du Plan Starter au Plan Premium (ou inversement) avec prorata automatique Stripe, ou résilier à tout moment en un clic depuis « Mon compte → Abonnement → Gérer sur Stripe ». La résiliation prend effet à la fin de la période mensuelle déjà réglée.',
            '4. Remboursements & assistance : en cas d’erreur de facturation ou de prélèvement en double, contactez contact@jobfounds.com sous 14 jours avec votre reçu Stripe. Les accès numériques déjà consommés sur la période en cours ne sont pas remboursés au prorata sauf obligation légale applicable.',
          ]
        : [
            '1. Candidate Plans & Pricing: JOBFOUNDS offers two monthly no-lock-in candidate subscriptions: Starter Plan at $10 USD / month and Premium Plan at $25 USD / month. Employer job posting remains free.',
            '2. Secure Payment & Renewal: Payments are processed exclusively by Stripe Checkout. Subscriptions activate only upon confirmed Stripe payment and renew monthly automatically.',
            '3. Plan Switching & Cancellation: You may upgrade or downgrade between Starter and Premium with automatic Stripe proration, or cancel anytime from Account → Subscription → Manage on Stripe. Access remains active until the end of the paid billing cycle.',
            '4. Refunds & Support: For billing errors or duplicate charges, contact contact@jobfounds.com within 14 days with your Stripe receipt. Consumed digital subscription periods are non-refundable unless required by local law.',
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
            '4. Vos droits (RGPD) : vous disposez d’un droit d’accès, de rectification, de portabilité (export JSON) et de suppression intégrale de votre compte directement depuis la rubrique « Compte & RGPD » ou en écrivant à contact@jobfounds.com.',
          ]
        : [
            '1. Purpose of Processing: Information you enter (profile, resumes, tracked applications, alert preferences) is used strictly to run your JOBFOUNDS workspace and perform actions you explicitly confirm.',
            '2. Legal Basis & Consent: Processing is based on delivering the requested service and your explicit consent. Google sign-in and Gmail reply sync are completely optional and revocable anytime.',
            '3. Security & Non-Sale Commitment: Data is protected with HTTPS encryption and per-account access controls. We never sell personal data to third parties.',
            '4. Your Rights (GDPR): You can access, rectify, export (JSON), or permanently delete your account and stored data directly inside Account & Privacy or by emailing contact@jobfounds.com.',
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
            'Pour toute question, signalement d’une offre douteuse, demande RGPD ou besoin employeur, écrivez-nous à contact@jobfounds.com.',
            'Les employeurs et recruteurs peuvent également accéder directement au portail dédié pour publier leurs offres et gérer leurs candidatures.',
          ]
        : [
            'For support, reporting a suspicious listing, privacy requests, or employer inquiries, write to contact@jobfounds.com.',
            'Employers and recruiters can also open the employer portal directly to publish verified listings and manage incoming applications.',
          ],
      actionLabel: isFr ? 'Espace employeurs & recruteurs' : 'Open Employer Portal',
      onAction: () => {
        setInfoModal(null);
        onNavigate('recruiters');
      },
    },
  };

  return (
    <div className="min-h-screen bg-white text-jf-navy flex flex-col overflow-x-clip">
      {/* 1. STICKY WHITE COMMERCIAL NAVBAR */}
      <header className="sticky top-0 z-40 h-16 sm:h-[72px] bg-white/95 backdrop-blur-md border-b border-jf-border">
        <div className="max-w-[1280px] mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="flex items-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-jf-blue rounded cursor-pointer"
            aria-label="JOBFOUNDS"
          >
            <BrandLogo size="md" />
          </button>

          <nav
            aria-label="Navigation principale"
            className="hidden lg:flex items-center gap-6 xl:gap-7 text-sm font-medium text-jf-dark"
          >
            {navLinks.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => onNavigate(item.tab, item.subTab)}
                className="hover:text-jf-blue transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 border-transparent hover:border-jf-sky cursor-pointer"
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => scrollToSection('tarifs')}
              className="hover:text-jf-blue transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 border-transparent hover:border-jf-sky cursor-pointer"
            >
              {isFr ? 'Tarifs' : 'Pricing'}
            </button>
          </nav>

          <div className="hidden lg:flex items-center gap-4 shrink-0">
            {signedInEmail ? (
              <button
                type="button"
                onClick={() => onNavigate('account')}
                className="text-sm font-medium text-jf-dark hover:text-jf-blue transition-colors whitespace-nowrap cursor-pointer"
              >
                {copy.navWorkspace}
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                className="text-sm font-medium text-jf-dark hover:text-jf-blue transition-colors whitespace-nowrap cursor-pointer"
              >
                {copy.navLogin}
              </button>
            )}
            <button
              type="button"
              onClick={() => (signedInEmail ? onNavigate('jobs') : onStartRegister())}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-full transition-all shadow-sm hover:shadow-md whitespace-nowrap cursor-pointer"
            >
              {copy.navStart}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setMobileNavOpen((v) => !v)}
            aria-label={mobileNavOpen ? 'Fermer le menu' : 'Ouvrir le menu'}
            className="lg:hidden p-2 rounded-lg text-jf-navy hover:bg-jf-ice focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-jf-blue"
          >
            {mobileNavOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
        </div>

        {/* Mobile Drawer */}
        {mobileNavOpen && (
          <div className="lg:hidden bg-white border-b border-jf-border px-4 py-5 space-y-4 shadow-xl">
            <nav className="flex flex-col space-y-1">
              {navLinks.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    onNavigate(item.tab, item.subTab);
                  }}
                  className="text-left px-3 py-2.5 text-sm font-semibold text-jf-navy hover:bg-jf-ice rounded-lg"
                >
                  {item.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  scrollToSection('tarifs');
                }}
                className="text-left px-3 py-2.5 text-sm font-semibold text-jf-navy hover:bg-jf-ice rounded-lg"
              >
                {isFr ? 'Tarifs' : 'Pricing'}
              </button>
            </nav>

            <div className="pt-3 border-t border-jf-border flex flex-col gap-2.5">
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
                className="w-full px-4 py-2.5 text-sm font-semibold text-jf-navy border border-jf-border rounded-full hover:bg-jf-ice"
              >
                {signedInEmail ? copy.navWorkspace : copy.navLogin}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  if (signedInEmail) {
                    onNavigate('jobs');
                  } else {
                    onStartRegister();
                  }
                }}
                className="w-full px-4 py-2.5 text-sm font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-full"
              >
                {copy.navStart}
              </button>

              <div className="pt-2 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500">
                  {isFr ? 'Langue' : 'Language'}
                </span>
                <select
                  value={lang}
                  onChange={(e) => onChangeLang(e.target.value as Lang)}
                  aria-label="Language"
                  className="text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border rounded-lg px-2.5 py-1.5"
                >
                  {SUPPORTED_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label} — {l.native}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">
        {/* 2. ICONIC CENTERED MONUMENTAL HERO */}
        <section className="relative overflow-hidden bg-gradient-to-b from-white via-[#F4F8FC]/65 to-[#F4F8FC] pt-14 sm:pt-20 lg:pt-24 pb-14 sm:pb-20">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[820px] h-[360px] rounded-full bg-jf-sky/25 blur-3xl"
          />

          <div className="relative max-w-[1040px] mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-8">
            <motion.h1
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
              className="font-display font-extrabold text-jf-navy tracking-tight leading-[1.06] text-[clamp(2.25rem,5.1vw,4.25rem)] max-w-4xl mx-auto"
            >
              <span className="block">{copy.heroTitle1}</span>
              <span className="block mt-2">
                {copy.heroTitle2Prefix}
                <span className="relative inline-block px-1.5">
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-1 sm:bottom-2 h-[42%] bg-jf-sky/75 -z-10 rounded-sm"
                  />
                  <span className="text-jf-navy">{copy.heroTitle2Highlight}</span>
                </span>
              </span>
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
              className="max-w-2xl mx-auto text-base sm:text-lg text-slate-600 leading-relaxed"
            >
              {copy.heroSub}
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.15, ease: [0.16, 1, 0.3, 1] }}
              className="flex flex-col sm:flex-row items-center justify-center gap-3.5 pt-2"
            >
              <button
                type="button"
                onClick={() => onNavigate('jobs')}
                className="group w-full sm:w-auto px-8 py-4 text-sm sm:text-base font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-full shadow-[0_14px_34px_-10px_rgba(40,123,199,0.6)] transition-all inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <span>{copy.heroCtaPrimary}</span>
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </button>
              <button
                type="button"
                onClick={() => scrollToSection('offres-verifiees')}
                className="w-full sm:w-auto px-8 py-4 text-sm sm:text-base font-semibold text-jf-navy bg-white hover:bg-jf-soft/50 border border-jf-border-strong rounded-full transition-colors whitespace-nowrap cursor-pointer"
              >
                {copy.heroCtaSecondary}
              </button>
            </motion.div>
          </div>
        </section>

        {/* 3. REAL LIVE SHOWCASE #1 — VERIFIED JOB OFFERS FROM LIVE SOURCES */}
        <section id="offres-verifiees" className="bg-[#F4F8FC] pb-20 sm:pb-28 pt-2">
          <motion.div
            {...REVEAL}
            className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8"
          >
            <div className="bg-white border border-jf-border rounded-3xl shadow-[0_24px_70px_-30px_rgba(6,19,47,0.18)] overflow-hidden">
              <div className="p-6 sm:p-8 border-b border-jf-border bg-gradient-to-r from-white via-[#F9FCFF] to-jf-ice/60 space-y-6">
                <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                  <div className="space-y-1.5">
                    <h2 className="font-display text-2xl sm:text-3xl font-bold text-jf-navy tracking-tight">
                      {copy.showcaseTitle}
                    </h2>
                    <p className="text-sm sm:text-base text-slate-600 max-w-2xl">
                      {copy.showcaseSubtitle}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void loadPublicOffers(searchQuery, searchCountry, activePreset)}
                    disabled={loadingOffers}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-jf-dark bg-white hover:bg-jf-ice border border-jf-border rounded-full transition-colors whitespace-nowrap self-start lg:self-auto cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingOffers ? 'animate-spin' : ''}`} />
                    <span>{copy.offersRetry}</span>
                  </button>
                </div>

                <form
                  onSubmit={handleSearchSubmit}
                  className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center"
                >
                  <div className="md:col-span-5 relative">
                    <Search
                      aria-hidden="true"
                      className="w-4 h-4 text-jf-blue absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={copy.searchPlaceholderJob}
                      aria-label={copy.searchPlaceholderJob}
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-jf-border rounded-xl text-jf-navy placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-jf-sky focus:border-jf-blue"
                    />
                  </div>
                  <div className="md:col-span-4 relative">
                    <MapPin
                      aria-hidden="true"
                      className="w-4 h-4 text-jf-blue absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    />
                    <input
                      type="text"
                      value={searchCountry}
                      onChange={(e) => setSearchCountry(e.target.value)}
                      placeholder={copy.searchPlaceholderCountry}
                      aria-label={copy.searchPlaceholderCountry}
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-jf-border rounded-xl text-jf-navy placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-jf-sky focus:border-jf-blue"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <button
                      type="submit"
                      className="w-full px-5 py-2.5 text-sm font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-xl transition-colors whitespace-nowrap cursor-pointer"
                    >
                      {copy.searchBtn}
                    </button>
                  </div>
                </form>

                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div
                    role="tablist"
                    aria-label={isFr ? 'Filtrer les offres' : 'Filter offers'}
                    className="inline-flex flex-wrap items-center gap-1 p-1 bg-jf-ice rounded-xl border border-jf-border self-start"
                  >
                    {filterPresets.map((preset) => {
                      const active = activePreset === preset.key;
                      return (
                        <button
                          key={preset.key}
                          role="tab"
                          aria-selected={active}
                          type="button"
                          onClick={() => handleSelectPreset(preset.key)}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                            active
                              ? 'bg-white text-jf-navy shadow-xs'
                              : 'text-slate-600 hover:text-jf-navy'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="divide-y divide-jf-border">
                {loadingOffers && (
                  <div className="p-6 sm:p-8 space-y-4">
                    {[0, 1, 2].map((idx) => (
                      <div key={idx} className="animate-pulse flex items-center justify-between gap-4 py-2">
                        <div className="space-y-2 flex-1">
                          <div className="h-3 w-44 bg-jf-ice rounded" />
                          <div className="h-5 w-72 max-w-full bg-jf-soft/70 rounded" />
                          <div className="h-3 w-56 bg-jf-ice rounded" />
                        </div>
                        <div className="h-9 w-28 bg-jf-ice rounded-full shrink-0" />
                      </div>
                    ))}
                    <p className="text-xs text-slate-500">{copy.offersLoading}</p>
                  </div>
                )}

                {!loadingOffers && offersError && (
                  <div className="p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <p className="text-sm text-jf-dark">{offersError}</p>
                    <button
                      type="button"
                      onClick={() => void loadPublicOffers(searchQuery, searchCountry, activePreset)}
                      className="px-4 py-2 text-xs font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-full whitespace-nowrap cursor-pointer"
                    >
                      {copy.offersRetry}
                    </button>
                  </div>
                )}

                {!loadingOffers && !offersError && visibleOffers.length === 0 && (
                  <div className="p-8 text-center space-y-3">
                    <p className="text-sm text-slate-600 max-w-lg mx-auto">{copy.offersEmptyMsg}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setSearchCountry('');
                        setActivePreset('all');
                        void loadPublicOffers('', '', 'all');
                      }}
                      className="px-4 py-2 text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border rounded-full hover:bg-jf-soft/60 cursor-pointer"
                    >
                      {isFr ? 'Réinitialiser le filtre' : 'Reset filter'}
                    </button>
                  </div>
                )}

                {!loadingOffers &&
                  !offersError &&
                  visibleOffers.map((offer) => {
                    const officialHref = safeExternalUrl(offer.sourceUrl);
                    const isInTrial = trialList.some((item) => item.offer.id === offer.id);
                    return (
                      <article
                        key={offer.id}
                        className="px-6 sm:px-8 py-5 hover:bg-jf-ice/45 transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                            <span className="font-semibold text-jf-navy">{offer.company}</span>
                          </div>
                          <h3 className="font-display text-base sm:text-lg font-bold text-jf-navy leading-snug">
                            {offer.title}
                          </h3>
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-500">
                            <span>{offer.location}</span>
                            {offer.workMode && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{offer.workMode}</span>
                              </>
                            )}
                            {offer.contractType && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{offer.contractType}</span>
                              </>
                            )}
                            {offer.publishedDate && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  {formatDisplayDate(offer.publishedDate, lang)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleTrialOffer(offer)}
                            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-full border transition-colors whitespace-nowrap cursor-pointer ${
                              isInTrial
                                ? 'bg-jf-soft/70 text-jf-navy border-jf-blue/40'
                                : 'bg-white text-jf-dark border-jf-border hover:bg-jf-ice'
                            }`}
                          >
                            <BookmarkPlus className="w-3.5 h-3.5 shrink-0" />
                            <span>{isInTrial ? copy.offersTracked : copy.offersTrack}</span>
                          </button>

                          {officialHref && (
                            <a
                              href={officialHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold text-jf-navy bg-white hover:bg-jf-ice border border-jf-border rounded-full transition-colors whitespace-nowrap"
                            >
                              <span>{copy.offersOfficial}</span>
                              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                            </a>
                          )}

                          <button
                            type="button"
                            onClick={() => onNavigate('jobs')}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-full transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <span>{copy.offersApply}</span>
                            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                          </button>
                        </div>
                      </article>
                    );
                  })}
              </div>

              <div className="px-6 sm:px-8 py-4 bg-jf-ice/55 border-t border-jf-border flex flex-wrap items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('jobs')}
                  className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-jf-blue hover:text-jf-blue-hover transition-colors whitespace-nowrap cursor-pointer"
                >
                  <span>{copy.offersSeeAll}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </motion.div>
        </section>

        {/* 4. REAL LIVE SHOWCASE #2 — DEEP NAVY ACTIVE EMPLOYERS & CONFIRMED VS PROBABLE */}
        <section id="opportunites" className="bg-jf-navy text-white py-20 sm:py-28">
          <motion.div
            {...REVEAL}
            className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-14 items-center"
          >
            {/* Left: REAL Active Companies Recruiting Right Now (Derived from Live Offers) */}
            <div className="lg:col-span-6 space-y-4">
              <div className="rounded-3xl bg-white/[0.04] border border-white/12 p-6 sm:p-7 space-y-5">
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/10">
                  <div>
                    <p className="text-xs font-bold tracking-wider uppercase text-jf-sky">
                      {isFr ? 'Entreprises actives en ce moment' : 'Employers Hiring Right Now'}
                    </p>
                    <p className="text-xs text-jf-soft/75 mt-0.5">
                      {isFr
                        ? 'Issues directement des offres réelles vérifiées ci-dessus'
                        : 'Derived directly from the live verified openings above'}
                    </p>
                  </div>
                  {verifiedAt && (
                    <span className="font-mono tabular-nums text-xs text-jf-soft/75 shrink-0">
                      {formatDisplayDate(verifiedAt, lang)}
                    </span>
                  )}
                </div>

                {loadingOffers && (
                  <div className="space-y-3">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="h-16 rounded-2xl bg-white/[0.05] animate-pulse" />
                    ))}
                  </div>
                )}

                {!loadingOffers && activeCompanies.length === 0 && (
                  <div className="p-5 rounded-2xl bg-white/[0.04] border border-white/10 text-sm text-jf-soft/85">
                    {isFr
                      ? 'Aucune entreprise chargée pour le filtre actuel. Actualisez les offres ou lancez une recherche plus large.'
                      : 'No companies loaded for the current filter. Refresh the listings or broaden your search.'}
                  </div>
                )}

                {!loadingOffers && activeCompanies.length > 0 && (
                  <div className="divide-y divide-white/10">
                    {activeCompanies.map((company) => {
                      const href = safeExternalUrl(company.officialUrl);
                      return (
                        <div
                          key={company.name}
                          className="py-4 first:pt-1 last:pb-1 flex items-center justify-between gap-4"
                        >
                          <div className="flex items-start gap-3.5 min-w-0">
                            <div
                              aria-hidden="true"
                              className="w-10 h-10 rounded-xl bg-white/10 border border-white/15 text-jf-sky font-display font-bold text-xs flex items-center justify-center shrink-0"
                            >
                              {companyInitials(company.name)}
                            </div>
                            <div className="min-w-0">
                              <p className="font-display text-sm sm:text-base font-bold text-white truncate">
                                {company.name}
                              </p>
                              <p className="text-xs text-jf-soft/80 truncate mt-0.5">
                                {company.sampleRole}
                              </p>
                              <p className="text-xs text-jf-soft/65 mt-0.5">
                                {company.location} ·{' '}
                                <span className="font-mono tabular-nums text-jf-sky">
                                  {company.openCount}{' '}
                                  {company.openCount > 1
                                    ? isFr
                                      ? 'offres'
                                      : 'open roles'
                                    : isFr
                                      ? 'offre'
                                      : 'open role'}
                                </span>
                              </p>
                            </div>
                          </div>

                          {href && (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs font-semibold text-jf-sky hover:text-white transition-colors shrink-0 whitespace-nowrap"
                            >
                              <span>{isFr ? 'Voir' : 'View'}</span>
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

              </div>
            </div>

            {/* Right: Headline, Narrative & CTA */}
            <div className="lg:col-span-6 space-y-6">
              <div className="text-xs font-bold tracking-wider uppercase text-jf-sky">
                {copy.oppKicker}
              </div>
              <h2 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold text-white leading-[1.12] tracking-tight">
                {copy.oppTitle}
              </h2>
              <p className="text-base text-jf-soft/90 leading-relaxed">
                {copy.oppDesc}
              </p>

              <ul className="space-y-3.5 pt-2 text-sm text-white/95">
                {(isFr
                  ? [
                      'Entreprises réellement existantes avec site officiel et page recrutement vérifiables.',
                      'Séparation claire entre offres ouvertes confirmées et signaux probables de croissance.',
                      'Candidatures spontanées préparées et toujours validées par vos soins avant envoi.',
                    ]
                  : [
                      'Real existing employers with verifiable official websites and career pages.',
                      'Clear separation between confirmed open roles and probable growth signals.',
                      'Spontaneous outreach always reviewed and approved by you before sending.',
                    ]
                ).map((item) => (
                  <li key={item} className="flex items-start gap-3">
                    <span className="mt-0.5 w-5 h-5 rounded-full bg-jf-blue/30 text-jf-sky flex items-center justify-center shrink-0">
                      <Check className="w-3.5 h-3.5" />
                    </span>
                    <span className="leading-relaxed">{item}</span>
                  </li>
                ))}
              </ul>

              <div className="pt-3">
                <button
                  type="button"
                  onClick={() => onNavigate('hidden')}
                  className="group inline-flex items-center gap-2 px-7 py-3.5 text-sm font-semibold text-jf-navy bg-jf-sky hover:bg-white rounded-full transition-colors whitespace-nowrap cursor-pointer"
                >
                  <span>{copy.oppCta}</span>
                  <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                </button>
              </div>
            </div>
          </motion.div>
        </section>

        {/* 5. CV & APPLICATION PREPARATION */}
        <section id="accompagnement" className="bg-white py-20 sm:py-28 border-b border-jf-border">
          <motion.div
            {...REVEAL}
            className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center"
          >
            {/* Left: Narrative & Primary Action */}
            <div className="lg:col-span-6 space-y-6">
              <h2 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold text-jf-navy leading-[1.12] tracking-tight">
                {copy.cvTitle}
              </h2>
              <p className="text-base text-slate-600 leading-relaxed">
                {copy.cvDesc}
              </p>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => onNavigate('cv')}
                  className="group inline-flex items-center gap-2 px-7 py-3.5 text-sm font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-full shadow-sm transition-colors whitespace-nowrap cursor-pointer"
                >
                  <span>{copy.cvCta}</span>
                  <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                </button>
              </div>
            </div>

            {/* Right: Clean Checklist */}
            <div className="lg:col-span-6">
              <ul className="space-y-3.5 text-sm text-jf-dark bg-[#F4F8FC] border border-jf-border rounded-3xl p-6 sm:p-8">
                {cvFeatures.map((feat) => (
                  <li key={feat} className="flex items-start gap-3">
                    <span className="mt-0.5 w-5 h-5 rounded-full bg-jf-soft text-jf-blue flex items-center justify-center shrink-0">
                      <Check className="w-3.5 h-3.5" />
                    </span>
                    <span className="font-medium leading-relaxed">{feat}</span>
                  </li>
                ))}
              </ul>
            </div>
          </motion.div>
        </section>

        {/* 6. REAL LIVE SHOWCASE #4 — INTERACTIVE TRACKER USING REAL LOADED OFFERS */}
        <section id="entreprises" className="bg-[#F4F8FC] py-20 sm:py-28 border-b border-jf-border">
          <motion.div
            {...REVEAL}
            className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-14 items-center"
          >
            {/* Left: Real Interactive Application Tracker Trial */}
            <div className="lg:col-span-6 order-2 lg:order-1">
              <div className="rounded-3xl bg-white border border-jf-border p-6 sm:p-8 shadow-[0_20px_50px_-28px_rgba(6,19,47,0.16)] space-y-5">
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-jf-border">
                  <p className="text-xs text-slate-500">
                    {isFr
                      ? 'Basé uniquement sur les offres réelles que vous sélectionnez'
                      : 'Built strictly from real listings you select'}
                  </p>
                  {trialList.length > 0 && (
                    <span className="font-mono tabular-nums text-xs font-semibold text-jf-navy">
                      {trialList.length}
                    </span>
                  )}
                </div>

                {trialList.length === 0 ? (
                  <div className="p-5 rounded-2xl bg-jf-ice/70 border border-jf-border space-y-4">
                    <p className="text-sm text-jf-dark leading-relaxed">
                      {isFr
                        ? 'Aucune candidature fictive n’est préchargée. Sélectionnez une offre réelle ci-dessous (ou dans la liste en haut de page) pour tester le suivi étape par étape :'
                        : 'Zero fake applications are preloaded. Pick a real live offer below (or from the list above) to test stage-by-stage tracking:'}
                    </p>

                    {!loadingOffers && visibleOffers.length > 0 && (
                      <div className="space-y-2">
                        {visibleOffers.slice(0, 2).map((offer) => (
                          <button
                            key={offer.id}
                            type="button"
                            onClick={() => handleToggleTrialOffer(offer)}
                            className="w-full text-left p-3.5 rounded-xl bg-white hover:bg-jf-soft/45 border border-jf-border transition-colors flex items-center justify-between gap-3 cursor-pointer"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-jf-navy truncate">
                                {offer.title}
                              </p>
                              <p className="text-xs text-slate-500 truncate">
                                {offer.company} · {offer.location}
                              </p>
                            </div>
                            <span className="text-xs font-semibold text-jf-blue shrink-0">
                              + {isFr ? 'Ajouter' : 'Add'}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {trialList.map((item) => (
                      <div
                        key={item.offer.id}
                        className="p-4 rounded-2xl bg-jf-ice/60 border border-jf-border space-y-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-jf-navy truncate">
                              {item.offer.title}
                            </p>
                            <p className="text-xs text-slate-600 truncate">
                              {item.offer.company} · {item.offer.location}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleToggleTrialOffer(item.offer)}
                            aria-label={isFr ? 'Retirer du suivi' : 'Remove from tracker'}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-jf-navy hover:bg-white cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {(Object.keys(stageLabels) as TrialStage[]).map((st) => {
                            const active = item.stage === st;
                            return (
                              <button
                                key={st}
                                type="button"
                                onClick={() => handleUpdateTrialStage(item.offer.id, st)}
                                className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                                  active
                                    ? 'bg-jf-navy text-white border-jf-navy'
                                    : 'bg-white text-slate-600 border-jf-border hover:text-jf-navy'
                                }`}
                              >
                                {stageLabels[st]}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

              </div>
            </div>

            {/* Right: Narrative & Dual Actions */}
            <div className="lg:col-span-6 order-1 lg:order-2 space-y-6">
              <h2 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold text-jf-navy leading-[1.12] tracking-tight">
                {copy.trackTitle}
              </h2>
              <p className="text-base text-slate-600 leading-relaxed">
                {copy.trackDesc}
              </p>

              <ul className="space-y-3 text-sm text-jf-dark">
                {(isFr
                  ? [
                      'Date et heure réelles d’envoi conservées avec les pièces jointes transmises.',
                      'Réponses des employeurs inscrits directement visibles dans votre espace.',
                      'Connexion Google / Gmail facultative pour retrouver vos échanges recruteurs.',
                    ]
                  : [
                      'Real submission date and attached documents recorded accurately.',
                      'Replies from registered employers visible directly in your account.',
                      'Optional Google / Gmail connection to organize recruiter email replies.',
                    ]
                ).map((line) => (
                  <li key={line} className="flex items-start gap-3">
                    <span className="mt-0.5 w-5 h-5 rounded-full bg-jf-soft text-jf-blue flex items-center justify-center shrink-0">
                      <Check className="w-3.5 h-3.5" />
                    </span>
                    <span className="font-medium">{line}</span>
                  </li>
                ))}
              </ul>

              <div className="pt-2 flex flex-wrap items-center gap-3.5">
                <button
                  type="button"
                  onClick={() => onNavigate('companies')}
                  className="group inline-flex items-center gap-2 px-7 py-3.5 text-sm font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-full transition-colors whitespace-nowrap cursor-pointer"
                >
                  <span>{copy.trackCtaPrimary}</span>
                  <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('career', 'tracker')}
                  className="px-6 py-3.5 text-sm font-semibold text-jf-navy bg-white hover:bg-jf-soft/50 border border-jf-border-strong rounded-full transition-colors whitespace-nowrap cursor-pointer"
                >
                  {copy.trackCtaSecondary}
                </button>
              </div>
            </div>
          </motion.div>
        </section>

        {/* 7. ORIGINAL 6-CARD SUITE GRID */}
        <section className="bg-white py-20 sm:py-28 border-b border-jf-border">
          <motion.div
            {...REVEAL}
            className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 space-y-12"
          >
            <div className="max-w-2xl">
              <h2 className="font-display text-3xl sm:text-4xl font-bold text-jf-navy leading-tight tracking-tight">
                {copy.servicesTitle}
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {serviceCards.map((card) => {
                const Icon = card.icon;
                const featured = Boolean(card.featured);
                return (
                  <div
                    key={card.key}
                    className={`rounded-2xl p-6 sm:p-7 border flex flex-col justify-between gap-6 transition-all ${
                      featured
                        ? 'bg-jf-navy text-white border-jf-navy shadow-[0_20px_50px_-24px_rgba(6,19,47,0.45)]'
                        : 'bg-white text-jf-navy border-jf-border hover:border-jf-blue/50 hover:shadow-[0_14px_36px_-22px_rgba(6,19,47,0.16)]'
                    }`}
                  >
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-3">
                        <span
                          className={`text-[11px] font-bold tracking-wider uppercase ${
                            featured ? 'text-jf-sky' : 'text-jf-blue'
                          }`}
                        >
                          {card.eyebrow}
                        </span>
                        <span
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                            featured ? 'bg-white/10 text-jf-sky' : 'bg-jf-ice text-jf-blue'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </span>
                      </div>

                      <h3
                        className={`font-display text-xl font-bold leading-snug ${
                          featured ? 'text-white' : 'text-jf-navy'
                        }`}
                      >
                        {card.title}
                      </h3>

                      <p
                        className={`text-sm leading-relaxed ${
                          featured ? 'text-jf-soft/85' : 'text-slate-600'
                        }`}
                      >
                        {card.desc}
                      </p>

                      <div
                        className={`pt-3 border-t space-y-1.5 text-xs ${
                          featured
                            ? 'border-white/12 text-jf-soft/90'
                            : 'border-jf-border text-slate-500'
                        }`}
                      >
                        {card.previewLines.map((line) => (
                          <div key={line} className="font-medium">
                            {line}
                          </div>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={card.action}
                      className={`group inline-flex items-center gap-1.5 text-sm font-semibold self-start cursor-pointer ${
                        featured
                          ? 'text-jf-sky hover:text-white'
                          : 'text-jf-blue hover:text-jf-blue-hover'
                      }`}
                    >
                      <span>{card.cta}</span>
                      <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </motion.div>
        </section>

        {/* 7B. DIRECT EMPLOYER & RECRUITER ONBOARDING CALLOUT */}
        <section className="bg-[#F4F8FC] py-16 sm:py-20 border-b border-jf-border">
          <motion.div
            {...REVEAL}
            className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8"
          >
            <div className="rounded-3xl bg-white border border-jf-border p-8 sm:p-10 lg:p-12 shadow-[0_20px_50px_-30px_rgba(6,19,47,0.14)] grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-8 space-y-3.5">
                <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-jf-blue">
                  <Building2 className="w-4 h-4" />
                  <span>{isFr ? 'Espace Employeurs & Recruteurs' : 'Employers & Recruiters'}</span>
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-jf-navy tracking-tight leading-snug">
                  {isFr
                    ? 'Vous recrutez ? Publiez vos offres directement sur JOBFOUNDS.'
                    : 'Hiring right now? Publish your open roles directly on JOBFOUNDS.'}
                </h2>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-2xl">
                  {isFr
                    ? 'Diffusez vos annonces en quelques minutes, recevez des candidatures structurées et échangez directement avec les candidats depuis votre portail employeur.'
                    : 'Publish your vacancies in minutes, receive structured applications, and communicate directly with candidates from your dedicated employer portal.'}
                </p>
              </div>
              <div className="lg:col-span-4 flex flex-col sm:flex-row lg:flex-col gap-3 lg:items-end">
                <button
                  type="button"
                  onClick={() => onSelectPersona('recruiter', 'recruiters')}
                  className="group w-full sm:w-auto lg:w-full inline-flex items-center justify-center gap-2 px-7 py-3.5 text-sm font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-full transition-colors whitespace-nowrap cursor-pointer"
                >
                  <span>{isFr ? 'Publier une offre' : 'Post a Job Opening'}</span>
                  <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onSelectPersona('recruiter', 'recruiters')}
                  className="w-full sm:w-auto lg:w-full px-6 py-3 text-sm font-semibold text-jf-navy bg-jf-ice hover:bg-jf-soft/60 border border-jf-border rounded-full transition-colors whitespace-nowrap cursor-pointer"
                >
                  {isFr ? 'Ouvrir l’espace recruteur' : 'Open Employer Portal'}
                </button>
              </div>
            </div>
          </motion.div>
        </section>

        {/* 7B. PUBLIC TRANSPARENT PRICING (STARTER $10 / PREMIUM $25) */}
        <section id="tarifs" className="bg-jf-ice border-t border-jf-border py-20 sm:py-24">
          <motion.div
            {...REVEAL}
            className="max-w-[1120px] mx-auto px-4 sm:px-6 lg:px-8 space-y-12"
          >
            <div className="max-w-2xl mx-auto text-center space-y-3">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-jf-blue">
                {isFr ? 'TARIFS TRANSPARENTS · SANS ENGAGEMENT' : 'TRANSPARENT PRICING · CANCEL ANYTIME'}
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-extrabold text-jf-navy tracking-tight">
                {isFr
                  ? 'Deux formules claires pour votre recherche d’emploi'
                  : 'Two clear plans for your job search'}
              </h2>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                {isFr
                  ? 'La consultation des offres publiques est ouverte. Choisissez Starter ou Premium selon le niveau d’accompagnement souhaité. Les employeurs publient leurs postes gratuitement.'
                  : 'Public job browsing is open. Choose Starter or Premium based on your needs. Employers publish job openings for free.'}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
              {/* PLAN STARTER — 10 $ / mois */}
              <div className="bg-white border border-jf-border rounded-2xl p-7 sm:p-8 flex flex-col justify-between space-y-6">
                <div className="space-y-5">
                  <div className="flex items-baseline justify-between gap-4 border-b border-jf-border pb-5">
                    <div>
                      <h3 className="font-display text-xl font-bold text-jf-navy">
                        {isFr ? 'Plan Starter' : 'Starter Plan'}
                      </h3>
                      <p className="text-xs text-slate-500 mt-1">
                        {isFr ? 'L’essentiel pour chercher et postuler' : 'Essentials to search and apply'}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="font-display text-3xl font-extrabold text-jf-navy tabular-nums">
                        10 $
                      </span>
                      <span className="text-xs text-slate-500 block">
                        {isFr ? 'USD / mois' : 'USD / month'}
                      </span>
                    </div>
                  </div>

                  <ul className="space-y-2.5 text-sm text-slate-700">
                    {(isFr
                      ? [
                          'Rechercher et consulter les offres d’emploi réelles',
                          'Envoyer des candidatures aux offres disponibles',
                          'Importer son CV (PDF, Word .docx ou texte)',
                          'Modifier et actualiser son CV au format Standard',
                          'Compléter son profil professionnel complet',
                          'Recevoir des notifications sur ses candidatures',
                        ]
                      : [
                          'Search and browse verified live job offers',
                          'Submit applications to available openings',
                          'Import your CV (PDF, Word .docx, or text)',
                          'Edit and update your CV in Standard format',
                          'Complete your full professional profile',
                          'Receive notifications about your applications',
                        ]
                    ).map((feat) => (
                      <li key={feat} className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-jf-blue shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>

                  <div className="pt-3 border-t border-slate-100 space-y-1.5 text-xs text-slate-500">
                    <p className="font-semibold text-slate-600">
                      {isFr ? 'Non inclus dans Starter :' : 'Not included in Starter:'}
                    </p>
                    <p>
                      {isFr
                        ? 'Modèles de CV professionnels JOBFOUNDS, création automatique de lettres de motivation, optimisation recruteur, matching avancé et candidatures automatiques.'
                        : 'JOBFOUNDS pro CV templates, automatic cover letters, recruiter CV optimization, advanced matching, and automatic applications.'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => (signedInEmail ? onNavigate('account') : onStartRegister())}
                  className="w-full py-3 px-5 rounded-xl border border-jf-navy text-jf-navy hover:bg-jf-ice font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isFr ? 'Choisir le Plan Starter (10 $/mois)' : 'Choose Starter Plan ($10/mo)'}
                </button>
              </div>

              {/* PLAN PREMIUM — 25 $ / mois */}
              <div className="bg-jf-navy text-white border border-jf-navy rounded-2xl p-7 sm:p-8 flex flex-col justify-between space-y-6 shadow-xl">
                <div className="space-y-5">
                  <div className="flex items-baseline justify-between gap-4 border-b border-white/15 pb-5">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-jf-sky mb-1">
                        {isFr ? 'ACCÈS COMPLET CANDIDAT' : 'FULL CANDIDATE ACCESS'}
                      </div>
                      <h3 className="font-display text-xl font-bold text-white">
                        {isFr ? 'Plan Premium' : 'Premium Plan'}
                      </h3>
                      <p className="text-xs text-jf-soft/80 mt-1">
                        {isFr
                          ? 'Toutes les fonctionnalités candidates JOBFOUNDS'
                          : 'Every JOBFOUNDS candidate capability'}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="font-display text-3xl font-extrabold text-white tabular-nums">
                        25 $
                      </span>
                      <span className="text-xs text-jf-soft/80 block">
                        {isFr ? 'USD / mois' : 'USD / month'}
                      </span>
                    </div>
                  </div>

                  <ul className="space-y-2.5 text-sm text-white/90">
                    {(isFr
                      ? [
                          'Toutes les fonctionnalités du Plan Starter incluses',
                          'Accès à tous les modèles professionnels de CV JOBFOUNDS',
                          'Création automatique de lettres de motivation adaptées aux offres',
                          'Optimisation du CV selon les exigences des recruteurs & audit ATS',
                          'Analyse approfondie du profil et matching avancé sur 9 critères',
                          'Candidatures automatiques selon vos préférences (consentement explicite requis)',
                          'Suivi avancé des candidatures (11 statuts) & détection des réponses recruteurs',
                        ]
                      : [
                          'All Starter Plan features included',
                          'Access to all JOBFOUNDS professional CV templates',
                          'Automatic cover letters tailored to each opening',
                          'Recruiter-aligned CV optimization & ATS audit',
                          'Deep profile analysis & 9-criteria smart matching',
                          'Automatic applications by preferences (explicit consent required)',
                          '11-status CRM tracking & recruiter reply detection',
                        ]
                    ).map((feat) => (
                      <li key={feat} className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-jf-sky shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>

                  <p className="pt-3 border-t border-white/15 text-xs text-jf-soft/80 leading-relaxed">
                    {isFr
                      ? 'Transparence automatisation : JOBFOUNDS transmet automatiquement avec preuve réelle sur les offres directes et canaux RH ouverts. Lorsque le portail d’un employeur exige une validation manuelle (formulaire protégé / captcha), le dossier complet (CV + lettre) est préparé en 1 clic pour votre finalisation.'
                      : 'Automation transparency: JOBFOUNDS submits directly with proof on open channels and direct employer postings. When an external employer portal requires manual completion, your tailored dossier is prepared in 1 click for your final submission.'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => (signedInEmail ? onNavigate('account') : onStartRegister())}
                  className="w-full py-3 px-5 rounded-xl bg-jf-blue hover:bg-jf-blue-hover text-white font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isFr ? 'Choisir le Plan Premium (25 $/mois)' : 'Choose Premium Plan ($25/mo)'}
                </button>
              </div>
            </div>

            <div className="text-center text-xs text-slate-500">
              {isFr ? (
                <>
                  Paiement sécurisé par Stripe · Résiliation en 1 clic à tout moment ·{' '}
                  <button
                    type="button"
                    onClick={() => setInfoModal('cgv')}
                    className="text-jf-blue hover:underline font-medium cursor-pointer"
                  >
                    Consulter les Conditions Générales de Vente (CGV)
                  </button>
                </>
              ) : (
                <>
                  Secured by Stripe · Cancel anytime in 1 click ·{' '}
                  <button
                    type="button"
                    onClick={() => setInfoModal('cgv')}
                    className="text-jf-blue hover:underline font-medium cursor-pointer"
                  >
                    Read Terms of Sale & Cancellation Policy
                  </button>
                </>
              )}
            </div>
          </motion.div>
        </section>

        {/* 8. FINAL FULL-BLEED DEEP NAVY CTA */}
        <section className="bg-jf-navy text-white py-20 sm:py-28">
          <motion.div
            {...REVEAL}
            className="max-w-[920px] mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-6"
          >
            <h2 className="font-display text-3xl sm:text-4xl lg:text-5xl font-extrabold text-white tracking-tight leading-tight">
              {copy.finalTitle}
            </h2>
            <p className="text-base sm:text-lg text-jf-soft/90 max-w-2xl mx-auto leading-relaxed">
              {copy.finalDesc}
            </p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3.5 pt-3">
              <button
                type="button"
                onClick={() => onNavigate('jobs')}
                className="group w-full sm:w-auto px-8 py-4 text-sm sm:text-base font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-full shadow-[0_14px_34px_-10px_rgba(40,123,199,0.65)] transition-all inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <span>{copy.finalCta}</span>
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </button>
              <button
                type="button"
                onClick={() => (signedInEmail ? onNavigate('account') : onStartRegister())}
                className="w-full sm:w-auto px-8 py-4 text-sm sm:text-base font-semibold text-white bg-white/10 hover:bg-white/15 border border-white/20 rounded-full transition-colors whitespace-nowrap cursor-pointer"
              >
                {signedInEmail ? copy.finalWorkspace : copy.finalSecondary}
              </button>
            </div>
          </motion.div>
        </section>
      </main>

      {/* CLEAN COMMERCIAL FOOTER */}
      <footer className="bg-white border-t border-jf-border py-14 text-slate-600">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-10">
            <div className="md:col-span-4 space-y-4">
              <BrandLogo size="sm" />
              <p className="text-sm text-slate-600 leading-relaxed max-w-sm">
                {isFr
                  ? 'Plateforme internationale d’accompagnement professionnel, de recherche d’emploi vérifiée, de recrutement et de suivi des candidatures.'
                  : 'International platform for career guidance, verified job search, recruitment, and application tracking.'}
              </p>
            </div>

            <div className="md:col-span-3 space-y-3">
              <h3 className="text-sm font-semibold text-jf-navy">
                {isFr ? 'Plateforme' : 'Platform'}
              </h3>
              <ul className="space-y-2.5 text-sm">
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigate('jobs')}
                    className="hover:text-jf-blue transition-colors cursor-pointer"
                  >
                    {copy.navJobs}
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigate('hidden')}
                    className="hover:text-jf-blue transition-colors cursor-pointer"
                  >
                    {copy.navOpportunities}
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigate('companies')}
                    className="hover:text-jf-blue transition-colors cursor-pointer"
                  >
                    {copy.navCompanies}
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onSelectPersona('recruiter', 'recruiters')}
                    className="hover:text-jf-blue transition-colors cursor-pointer"
                  >
                    {isFr ? 'Espace employeurs & recruteurs' : 'Employers & Recruiters'}
                  </button>
                </li>
              </ul>
            </div>

            <div className="md:col-span-3 space-y-3">
              <h3 className="text-sm font-semibold text-jf-navy">
                {isFr ? 'Transparence & Légal' : 'Transparency & Legal'}
              </h3>
              <ul className="space-y-2.5 text-sm">
                <li>
                  <button
                    type="button"
                    onClick={() => setInfoModal('about')}
                    className="hover:text-jf-blue transition-colors cursor-pointer"
                  >
                    {isFr ? 'À propos de JOBFOUNDS' : 'About JOBFOUNDS'}
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setInfoModal('legal')}
                    className="hover:text-jf-blue transition-colors cursor-pointer"
                  >
                    {isFr ? 'Mentions légales' : 'Legal Notice'}
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setInfoModal('terms')}
                    className="hover:text-jf-blue transition-colors cursor-pointer"
                  >
                    {isFr ? 'Conditions d’utilisation (CGU)' : 'Terms of Use'}
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setInfoModal('cgv')}
                    className="hover:text-jf-blue transition-colors cursor-pointer"
                  >
                    {isFr ? 'Conditions de vente & Résiliation (CGV)' : 'Terms of Sale & Cancellation'}
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setInfoModal('privacy')}
                    className="hover:text-jf-blue transition-colors cursor-pointer"
                  >
                    {isFr ? 'Politique de confidentialité (RGPD)' : 'Privacy Policy (GDPR)'}
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setInfoModal('limits')}
                    className="hover:text-jf-blue transition-colors cursor-pointer"
                  >
                    {isFr ? 'Limites du service' : 'Service Limitations'}
                  </button>
                </li>
              </ul>
            </div>

            <div className="md:col-span-2 space-y-3">
              <h3 className="text-sm font-semibold text-jf-navy">
                {isFr ? 'Contact & Langue' : 'Contact & Language'}
              </h3>
              <a
                href="mailto:contact@jobfounds.com"
                className="inline-flex items-center gap-1.5 text-sm text-jf-blue hover:text-jf-blue-hover transition-colors break-all"
              >
                <Mail className="w-4 h-4 shrink-0" />
                <span>contact@jobfounds.com</span>
              </a>
              <div className="pt-2">
                <label htmlFor="landing-footer-lang" className="sr-only">
                  Language
                </label>
                <select
                  id="landing-footer-lang"
                  value={lang}
                  onChange={(e) => onChangeLang(e.target.value as Lang)}
                  className="w-full text-xs font-semibold text-jf-navy bg-jf-ice border border-jf-border rounded-lg px-2.5 py-2"
                >
                  {SUPPORTED_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label} — {l.native}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-jf-border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-slate-500">
            <p>
              © {new Date().getFullYear()} JOBFOUNDS.{' '}
              {isFr ? 'Tous droits réservés.' : 'All rights reserved.'}
            </p>
            <p>
              {isFr
                ? 'Plateforme d’accompagnement professionnel — aucune promesse d’emploi garanti.'
                : 'Professional career platform — no guaranteed employment promises.'}
            </p>
          </div>
        </div>
      </footer>

      {/* LEGAL / TRUST / CONTACT MODAL */}
      {infoModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="landing-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-jf-navy/55 backdrop-blur-xs"
          onClick={() => setInfoModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white border border-jf-border p-6 sm:p-7 space-y-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <h2
                id="landing-modal-title"
                className="font-display text-xl font-bold text-jf-navy"
              >
                {infoModalContent[infoModal].title}
              </h2>
              <button
                type="button"
                onClick={() => setInfoModal(null)}
                aria-label={isFr ? 'Fermer' : 'Close'}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-jf-ice hover:text-jf-navy cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-sm text-slate-600 leading-relaxed">
              {infoModalContent[infoModal].paragraphs.map((p, idx) => (
                <p key={idx}>{p}</p>
              ))}
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setInfoModal(null)}
                className="px-4 py-2 text-sm font-semibold text-jf-dark bg-jf-ice hover:bg-jf-soft/60 rounded-full cursor-pointer"
              >
                {isFr ? 'Fermer' : 'Close'}
              </button>
              {infoModalContent[infoModal].actionLabel && infoModalContent[infoModal].onAction && (
                <button
                  type="button"
                  onClick={infoModalContent[infoModal].onAction}
                  className="px-5 py-2 text-sm font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-full cursor-pointer"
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
