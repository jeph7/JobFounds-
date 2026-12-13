import { GoogleGenAI } from '@google/genai';
import {
  getDailyAiUsageSummary,
  isSourceEnabled,
  listAllActiveCareerJobs,
  logAiUsage,
  recordSourceCall,
} from './serverEngineDb.ts';
import { detectScamRedFlags } from './serverApplicationEngine.ts';
import { getDeployVaultEnvValue } from './serverDeployEngine.ts';
import { clampStr, isSafePublicHttpUrl, sanitizeHttpUrl } from './serverSecurity.ts';

const FEED_GEMINI_MODEL = 'gemini-4-hydrogen';

function readFeedEnv(key: string): string {
  const fromProcess = (process.env[key] || '').trim();
  if (fromProcess) return fromProcess;
  try {
    return (getDeployVaultEnvValue(key) || '').trim();
  } catch {
    return '';
  }
}

export interface NormalizedFeedJob {
  id: string;
  companyId?: string;
  title: string;
  company: string;
  country: string;
  city: string;
  workMode: 'Remote' | 'Hybrid' | 'On-site';
  contractType: 'Full-time' | 'Part-time' | 'Contract' | 'Internship' | 'Freelance';
  experienceLevel: string;
  degreeRequired: string;
  salaryRange: string;
  salaryMinAnnualUsd?: number;
  languages: string[];
  skills: string[];
  publishedDate: string;
  applicationDeadline?: string;
  sourceName: string;
  sourceUrl: string;
  verificationStatus: 'Verified' | 'Partially Verified' | 'Unverified';
  verificationSummary: string;
  description: string;
  recruiterHint?: string;
  visaSponsorship?: string;
}

// -----------------------------------------------------------------------------
// International Geography & Multilingual Country/Region Normalization
// Strictly respects real-world geography across all 7 global regions:
// Europe, North America, Latin America, Caribbean, Africa, Asia, Oceania
// -----------------------------------------------------------------------------
type GlobalRegionId =
  | 'europe'
  | 'north_america'
  | 'latin_america'
  | 'caribbean'
  | 'africa'
  | 'asia'
  | 'oceania';

interface RegionDefinition {
  id: GlobalRegionId;
  /** Exact names used when a user searches for this region */
  triggers: string[];
  /** Umbrella labels employers use in job locations that include this region */
  broadLabels: string[];
}

interface CountryDefinition {
  region: GlobalRegionId;
  /** Exact multilingual names and major cities belonging strictly to this country */
  aliases: string[];
}

const REGION_DEFINITIONS: Record<GlobalRegionId, RegionDefinition> = {
  europe: {
    id: 'europe',
    triggers: ['europe', 'eu', 'european union', 'union europeenne', 'emea'],
    broadLabels: ['europe', 'eu', 'european union', 'european economic area', 'eea', 'emea'],
  },
  north_america: {
    id: 'north_america',
    triggers: ['north america', 'amerique du nord', 'americas', 'ameriques'],
    broadLabels: ['north america', 'amerique du nord', 'americas', 'ameriques', 'noram', 'na'],
  },
  latin_america: {
    id: 'latin_america',
    triggers: [
      'latin america',
      'amerique latine',
      'latam',
      'south america',
      'amerique du sud',
      'central america',
      'amerique centrale',
    ],
    broadLabels: [
      'latin america',
      'amerique latine',
      'latam',
      'south america',
      'amerique du sud',
      'central america',
      'amerique centrale',
      'americas',
      'ameriques',
    ],
  },
  caribbean: {
    id: 'caribbean',
    triggers: ['caribbean', 'caraibes', 'antilles', 'west indies'],
    broadLabels: ['caribbean', 'caraibes', 'antilles', 'west indies', 'americas', 'ameriques', 'latam'],
  },
  africa: {
    id: 'africa',
    triggers: ['africa', 'afrique'],
    broadLabels: ['africa', 'afrique', 'emea'],
  },
  asia: {
    id: 'asia',
    triggers: ['asia', 'asie', 'apac', 'asia-pacific', 'middle east', 'moyen-orient'],
    broadLabels: ['asia', 'asie', 'apac', 'asia-pacific', 'middle east', 'moyen-orient', 'mena'],
  },
  oceania: {
    id: 'oceania',
    triggers: ['oceania', 'oceanie', 'anz'],
    broadLabels: ['oceania', 'oceanie', 'apac', 'asia-pacific', 'anz'],
  },
};

const COUNTRY_DEFINITIONS: Record<string, CountryDefinition> = {
  // Europe
  france: {
    region: 'europe',
    aliases: ['france', 'paris', 'lyon', 'marseille', 'toulouse', 'bordeaux', 'lille', 'nantes', 'strasbourg', 'nice'],
  },
  germany: {
    region: 'europe',
    aliases: ['germany', 'allemagne', 'deutschland', 'berlin', 'munich', 'munchen', 'hamburg', 'frankfurt', 'cologne'],
  },
  switzerland: {
    region: 'europe',
    aliases: ['switzerland', 'suisse', 'schweiz', 'zurich', 'geneva', 'geneve', 'basel', 'lausanne', 'bern'],
  },
  'united kingdom': {
    region: 'europe',
    aliases: ['united kingdom', 'royaume-uni', 'uk', 'england', 'angleterre', 'scotland', 'london', 'londres', 'manchester', 'edinburgh', 'bristol'],
  },
  spain: {
    region: 'europe',
    aliases: ['spain', 'espagne', 'espana', 'madrid', 'barcelona', 'barcelone', 'valencia', 'seville'],
  },
  italy: {
    region: 'europe',
    aliases: ['italy', 'italie', 'italia', 'milan', 'milano', 'rome', 'roma', 'turin', 'florence'],
  },
  belgium: {
    region: 'europe',
    aliases: ['belgium', 'belgique', 'belgie', 'brussels', 'bruxelles', 'antwerp', 'ghent'],
  },
  netherlands: {
    region: 'europe',
    aliases: ['netherlands', 'pays-bas', 'holland', 'amsterdam', 'rotterdam', 'utrecht', 'eindhoven'],
  },
  ireland: {
    region: 'europe',
    aliases: ['ireland', 'irlande', 'dublin', 'cork', 'galway'],
  },
  portugal: {
    region: 'europe',
    aliases: ['portugal', 'lisbon', 'lisbonne', 'lisboa', 'porto'],
  },
  sweden: {
    region: 'europe',
    aliases: ['sweden', 'suede', 'stockholm', 'gothenburg', 'malmo'],
  },
  poland: {
    region: 'europe',
    aliases: ['poland', 'pologne', 'warsaw', 'varsovie', 'krakow', 'wroclaw'],
  },
  austria: {
    region: 'europe',
    aliases: ['austria', 'autriche', 'vienna', 'vienne', 'wien'],
  },
  denmark: {
    region: 'europe',
    aliases: ['denmark', 'danemark', 'copenhagen', 'copenhague'],
  },
  norway: {
    region: 'europe',
    aliases: ['norway', 'norvege', 'oslo'],
  },
  finland: {
    region: 'europe',
    aliases: ['finland', 'finlande', 'helsinki'],
  },
  luxembourg: {
    region: 'europe',
    aliases: ['luxembourg'],
  },
  'czech republic': {
    region: 'europe',
    aliases: ['czech republic', 'czechia', 'republique tcheque', 'prague', 'praha'],
  },
  romania: {
    region: 'europe',
    aliases: ['romania', 'roumanie', 'bucharest', 'bucarest'],
  },
  greece: {
    region: 'europe',
    aliases: ['greece', 'grece', 'athens', 'athenes'],
  },

  // North America
  'united states': {
    region: 'north_america',
    aliases: [
      'united states',
      'etats-unis',
      'usa',
      'us',
      'u.s.',
      'new york',
      'san francisco',
      'seattle',
      'austin',
      'boston',
      'chicago',
      'miami',
      'los angeles',
      'california',
      'texas',
      'florida',
      'washington dc',
    ],
  },
  canada: {
    region: 'north_america',
    aliases: ['canada', 'toronto', 'montreal', 'vancouver', 'ottawa', 'calgary', 'quebec', 'edmonton'],
  },

  // Caribbean (Americas — strictly distinct from Africa)
  haiti: {
    region: 'caribbean',
    aliases: ['haiti', 'ayiti', 'port-au-prince', 'cap-haitien', 'petion-ville', 'jacmel', 'les cayes', 'gonaives'],
  },
  'dominican republic': {
    region: 'caribbean',
    aliases: ['dominican republic', 'republique dominicaine', 'santo domingo', 'saint-domingue', 'santiago de los caballeros', 'punta cana'],
  },
  jamaica: {
    region: 'caribbean',
    aliases: ['jamaica', 'jamaique', 'kingston', 'montego bay'],
  },
  'trinidad and tobago': {
    region: 'caribbean',
    aliases: ['trinidad and tobago', 'trinidad', 'trinite-et-tobago', 'port of spain'],
  },
  barbados: {
    region: 'caribbean',
    aliases: ['barbados', 'barbade', 'bridgetown'],
  },
  bahamas: {
    region: 'caribbean',
    aliases: ['bahamas', 'nassau'],
  },
  'puerto rico': {
    region: 'caribbean',
    aliases: ['puerto rico', 'porto rico', 'san juan'],
  },
  cuba: {
    region: 'caribbean',
    aliases: ['cuba', 'havana', 'la havane'],
  },
  guadeloupe: {
    region: 'caribbean',
    aliases: ['guadeloupe', 'pointe-a-pitre'],
  },
  martinique: {
    region: 'caribbean',
    aliases: ['martinique', 'fort-de-france'],
  },
  'saint lucia': {
    region: 'caribbean',
    aliases: ['saint lucia', 'sainte-lucie', 'castries'],
  },
  curacao: {
    region: 'caribbean',
    aliases: ['curacao', 'willemstad'],
  },
  aruba: {
    region: 'caribbean',
    aliases: ['aruba', 'oranjestad'],
  },

  // Latin America
  mexico: {
    region: 'latin_america',
    aliases: ['mexico', 'mexique', 'mexico city', 'cdmx', 'guadalajara', 'monterrey'],
  },
  brazil: {
    region: 'latin_america',
    aliases: ['brazil', 'bresil', 'brasil', 'sao paulo', 'rio de janeiro', 'belo horizonte', 'curitiba'],
  },
  colombia: {
    region: 'latin_america',
    aliases: ['colombia', 'colombie', 'bogota', 'medellin', 'cali', 'barranquilla'],
  },
  argentina: {
    region: 'latin_america',
    aliases: ['argentina', 'argentine', 'buenos aires', 'cordoba', 'rosario'],
  },
  chile: {
    region: 'latin_america',
    aliases: ['chile', 'chili', 'santiago', 'valparaiso'],
  },
  peru: {
    region: 'latin_america',
    aliases: ['peru', 'perou', 'lima'],
  },
  'costa rica': {
    region: 'latin_america',
    aliases: ['costa rica', 'san jose'],
  },
  uruguay: {
    region: 'latin_america',
    aliases: ['uruguay', 'montevideo'],
  },
  ecuador: {
    region: 'latin_america',
    aliases: ['ecuador', 'equateur', 'quito', 'guayaquil'],
  },
  panama: {
    region: 'latin_america',
    aliases: ['panama', 'panama city'],
  },
  paraguay: {
    region: 'latin_america',
    aliases: ['paraguay', 'asuncion'],
  },
  bolivia: {
    region: 'latin_america',
    aliases: ['bolivia', 'bolivie', 'la paz', 'santa cruz'],
  },
  guatemala: {
    region: 'latin_america',
    aliases: ['guatemala'],
  },

  // Africa
  senegal: {
    region: 'africa',
    aliases: ['senegal', 'dakar', 'thies'],
  },
  'ivory coast': {
    region: 'africa',
    aliases: ['ivory coast', "cote d'ivoire", 'cote d ivoire', 'cote divoire', 'abidjan'],
  },
  morocco: {
    region: 'africa',
    aliases: ['morocco', 'maroc', 'casablanca', 'rabat', 'marrakech', 'tangier', 'tanger'],
  },
  tunisia: {
    region: 'africa',
    aliases: ['tunisia', 'tunisie', 'tunis'],
  },
  algeria: {
    region: 'africa',
    aliases: ['algeria', 'algerie', 'algiers', 'alger'],
  },
  nigeria: {
    region: 'africa',
    aliases: ['nigeria', 'lagos', 'abuja'],
  },
  kenya: {
    region: 'africa',
    aliases: ['kenya', 'nairobi', 'mombasa'],
  },
  'south africa': {
    region: 'africa',
    aliases: ['south africa', 'afrique du sud', 'cape town', 'le cap', 'johannesburg', 'pretoria'],
  },
  cameroon: {
    region: 'africa',
    aliases: ['cameroon', 'cameroun', 'douala', 'yaounde'],
  },
  ghana: {
    region: 'africa',
    aliases: ['ghana', 'accra'],
  },
  egypt: {
    region: 'africa',
    aliases: ['egypt', 'egypte', 'cairo', 'le caire', 'alexandria'],
  },
  rwanda: {
    region: 'africa',
    aliases: ['rwanda', 'kigali'],
  },
  ethiopia: {
    region: 'africa',
    aliases: ['ethiopia', 'ethiopie', 'addis ababa'],
  },
  benin: {
    region: 'africa',
    aliases: ['benin', 'cotonou'],
  },
  togo: {
    region: 'africa',
    aliases: ['togo', 'lome'],
  },
  mauritius: {
    region: 'africa',
    aliases: ['mauritius', 'maurice', 'ile maurice', 'port louis'],
  },
  madagascar: {
    region: 'africa',
    aliases: ['madagascar', 'antananarivo'],
  },
  tanzania: {
    region: 'africa',
    aliases: ['tanzania', 'tanzanie', 'dar es salaam'],
  },
  uganda: {
    region: 'africa',
    aliases: ['uganda', 'ouganda', 'kampala'],
  },

  // Asia
  japan: {
    region: 'asia',
    aliases: ['japan', 'japon', 'tokyo', 'osaka', 'kyoto'],
  },
  singapore: {
    region: 'asia',
    aliases: ['singapore', 'singapour'],
  },
  india: {
    region: 'asia',
    aliases: ['india', 'inde', 'bengaluru', 'bangalore', 'mumbai', 'hyderabad', 'pune', 'delhi', 'chennai'],
  },
  'south korea': {
    region: 'asia',
    aliases: ['south korea', 'coree du sud', 'korea', 'seoul', 'busan'],
  },
  uae: {
    region: 'asia',
    aliases: ['uae', 'united arab emirates', 'emirats arabes unis', 'dubai', 'abu dhabi'],
  },
  'saudi arabia': {
    region: 'asia',
    aliases: ['saudi arabia', 'arabie saoudite', 'riyadh', 'riyad', 'jeddah'],
  },
  qatar: {
    region: 'asia',
    aliases: ['qatar', 'doha'],
  },
  philippines: {
    region: 'asia',
    aliases: ['philippines', 'manila', 'manille', 'cebu'],
  },
  vietnam: {
    region: 'asia',
    aliases: ['vietnam', 'hanoi', 'ho chi minh'],
  },
  indonesia: {
    region: 'asia',
    aliases: ['indonesia', 'indonesie', 'jakarta', 'bali'],
  },
  thailand: {
    region: 'asia',
    aliases: ['thailand', 'thailande', 'bangkok'],
  },
  malaysia: {
    region: 'asia',
    aliases: ['malaysia', 'malaisie', 'kuala lumpur'],
  },
  taiwan: {
    region: 'asia',
    aliases: ['taiwan', 'taipei'],
  },
  'hong kong': {
    region: 'asia',
    aliases: ['hong kong'],
  },
  china: {
    region: 'asia',
    aliases: ['china', 'chine', 'beijing', 'shanghai', 'shenzhen'],
  },
  israel: {
    region: 'asia',
    aliases: ['israel', 'tel aviv', 'jerusalem'],
  },

  // Oceania
  australia: {
    region: 'oceania',
    aliases: ['australia', 'australie', 'sydney', 'melbourne', 'brisbane', 'perth', 'adelaide'],
  },
  'new zealand': {
    region: 'oceania',
    aliases: ['new zealand', 'nouvelle-zelande', 'auckland', 'wellington', 'christchurch'],
  },
  fiji: {
    region: 'oceania',
    aliases: ['fiji', 'fidji', 'suva'],
  },
};

const GLOBAL_WORLDWIDE_LABELS = new Set([
  'anywhere',
  'worldwide',
  'global',
  'international',
  'everywhere',
  'remote worldwide',
  'remote global',
  'remote anywhere',
  'anywhere in the world',
  'work from anywhere',
  'all regions',
  'global remote',
]);

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasGeoTerm(haystack: string, rawTerm: string): boolean {
  const term = stripAccents(rawTerm);
  if (!term) return false;
  const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(term)}(?:$|[^a-z0-9])`, 'i');
  return re.test(haystack);
}

function hasBroadRegionLabel(locHay: string, regionId: GlobalRegionId, rawLabel: string): boolean {
  const lbl = stripAccents(rawLabel);
  if (!hasGeoTerm(locHay, lbl)) return false;

  // "South Africa" is a specific country, not the continent-wide "Africa" umbrella
  if (lbl === 'africa' && /\bsouth\s+africa\b/.test(locHay.replace(/\bafrica\b/g, (m) => m))) {
    const withoutSouthAfrica = locHay.replace(/\bsouth\s+africa\b/g, ' ');
    if (!hasGeoTerm(withoutSouthAfrica, 'africa')) return false;
  }

  // "EMEA" listings that explicitly restrict to European countries/timezones should not leak into African country searches
  if (
    lbl === 'emea' &&
    regionId === 'africa' &&
    /\b(european timezones|eu only|germany|uk|united kingdom|ireland|france|spain|poland|netherlands|switzerland|italy)\b/.test(
      locHay
    )
  ) {
    return false;
  }

  // "Americas" / "LATAM" listings that say "US only" or "USA only" should not match outside the US
  if (
    (lbl === 'americas' || lbl === 'latam') &&
    /\b(us only|usa only|united states only)\b/.test(locHay)
  ) {
    return false;
  }

  return true;
}

function findMatchedRegionTrigger(normToken: string): GlobalRegionId | null {
  for (const def of Object.values(REGION_DEFINITIONS)) {
    if (def.triggers.includes(normToken)) {
      return def.id;
    }
  }
  return null;
}

function findMatchedCountryDef(normToken: string): { key: string; def: CountryDefinition } | null {
  for (const [key, def] of Object.entries(COUNTRY_DEFINITIONS)) {
    if (stripAccents(key) === normToken || def.aliases.some((a) => stripAccents(a) === normToken)) {
      return { key, def };
    }
  }
  return null;
}

function isWorldwideRemote(countryField: string, workMode: string): boolean {
  if (workMode !== 'Remote') return false;
  const norm = stripAccents(countryField).replace(/[,/|()_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (GLOBAL_WORLDWIDE_LABELS.has(norm)) return true;
  if (
    /\b(worldwide|anywhere|everywhere|work from anywhere)\b/.test(norm) &&
    !/\b(only|except|excluding|us|usa|uk|eu|europe|emea|latam|apac|canada|germany|france)\b/.test(norm)
  ) {
    return true;
  }
  return false;
}

/**
 * 4-tier strict geography scoring (matches ONLY job.country & job.city, never job.title):
 *   3 = Exact requested country/city match (or country belonging to the requested region)
 *   2 = Explicit regional umbrella match (e.g. "Americas" / "Caribbean" for Haiti; "EMEA" / "Europe" for France)
 *   1 = Truly unrestricted Worldwide / Anywhere Remote role
 *   0 = Different country or unrelated region (strictly excluded)
 */
export function matchJobGeographyScore(job: NormalizedFeedJob, countryTokens: string[]): number {
  if (countryTokens.length === 0) return 1;
  const locHay = stripAccents(`${job.country} ${job.city}`);
  let bestScore = 0;

  for (const rawTok of countryTokens) {
    const norm = stripAccents(rawTok);
    if (!norm || norm === 'monde' || norm === 'worldwide' || norm === 'global') {
      bestScore = Math.max(bestScore, 1);
      continue;
    }

    // 1. User searched a continent / region (e.g., "Caraïbes", "Europe", "Amérique latine", "Afrique")
    const regionId = findMatchedRegionTrigger(norm);
    if (regionId) {
      const regionDef = REGION_DEFINITIONS[regionId];
      // Direct region member country match -> tier 3
      for (const countryDef of Object.values(COUNTRY_DEFINITIONS)) {
        if (countryDef.region !== regionId) continue;
        if (countryDef.aliases.some((alias) => hasGeoTerm(locHay, alias))) {
          bestScore = Math.max(bestScore, 3);
          break;
        }
      }
      // Explicit regional umbrella label match (e.g. "Caribbean", "Americas", "EMEA", "APAC") -> tier 2
      if (bestScore < 3 && regionDef.broadLabels.some((lbl) => hasBroadRegionLabel(locHay, regionId, lbl))) {
        bestScore = Math.max(bestScore, 2);
      }
      continue;
    }

    // 2. User searched a specific country or city (e.g., "Haïti", "Sénégal", "France", "Brésil", "Japon")
    const countryMatch = findMatchedCountryDef(norm);
    if (countryMatch) {
      // Exact country or city match -> tier 3
      if (countryMatch.def.aliases.some((alias) => hasGeoTerm(locHay, alias))) {
        bestScore = Math.max(bestScore, 3);
        continue;
      }
      // Explicit regional umbrella eligible for that country (ONLY broad region names, NEVER another country!) -> tier 2
      const regionDef = REGION_DEFINITIONS[countryMatch.def.region];
      if (regionDef.broadLabels.some((lbl) => hasBroadRegionLabel(locHay, countryMatch.def.region, lbl))) {
        bestScore = Math.max(bestScore, 2);
      }
      continue;
    }

    // 3. Any other country/city name typed by the user -> strict word-boundary match
    if (hasGeoTerm(locHay, norm)) {
      bestScore = Math.max(bestScore, 3);
    }
  }

  if (bestScore > 0) return bestScore;

  // 4. Genuine Worldwide / Anywhere remote jobs are eligible everywhere, ranked strictly below exact & regional matches
  if (isWorldwideRemote(job.country, job.workMode)) {
    return 1;
  }
  return 0;
}

function mapCountryToJobicyGeo(countryTokens: string[]): string | null {
  if (countryTokens.length === 0) return null;
  const joined = stripAccents(countryTokens.join(' '));
  // Only pass a Jobicy geo slug when Jobicy natively supports that exact country or when the user explicitly searched that region.
  // Never force geo=emea for an individual African country or geo=latam for a single Caribbean country (Jobicy returns unrelated countries).
  const geoMap: Array<[RegExp, string]> = [
    [/\b(france|paris)\b/, 'france'],
    [/\b(germany|allemagne|berlin|munich)\b/, 'germany'],
    [/\b(united kingdom|royaume-uni|uk|london)\b/, 'uk'],
    [/\b(spain|espagne|madrid|barcelona)\b/, 'spain'],
    [/\b(italy|italie|milan|rome)\b/, 'italy'],
    [/\b(netherlands|pays-bas|amsterdam)\b/, 'netherlands'],
    [/\b(switzerland|suisse|zurich|geneva)\b/, 'switzerland'],
    [/\b(canada|toronto|montreal|vancouver)\b/, 'canada'],
    [/\b(united states|etats-unis|usa|us)\b/, 'usa'],
    [/\b(mexico|mexique)\b/, 'mexico'],
    [/\b(brazil|bresil)\b/, 'brazil'],
    [/\b(argentina|argentine)\b/, 'argentina'],
    [/\b(australia|australie|sydney|melbourne)\b/, 'australia'],
    [/\b(new zealand|nouvelle-zelande)\b/, 'new-zealand'],
    [/\b(japan|japon|tokyo)\b/, 'japan'],
    [/\b(singapore|singapour)\b/, 'singapore'],
    [/\b(india|inde)\b/, 'india'],
    [/^(europe|eu|european union|union europeenne)$/, 'europe'],
    [/^(latin america|amerique latine|latam|south america|amerique du sud)$/, 'latam'],
    [/^(asia|asie|apac|asia-pacific|oceania|oceanie)$/, 'apac'],
    [/^(emea)$/, 'emea'],
  ];
  for (const [re, geo] of geoMap) {
    if (re.test(joined)) return geo;
  }
  return null;
}

function stripHtml(html: string): string {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function isDeadlineExpired(deadline?: string): boolean {
  if (!deadline) return false;
  const ts = Date.parse(deadline);
  if (Number.isNaN(ts)) return false;
  return ts < Date.now() - 86_400_000;
}

function isStaleListing(publishedDate?: string): boolean {
  if (!publishedDate) return false;
  const ts = Date.parse(publishedDate);
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts > 120 * 86_400_000;
}

function loadVerifiedAtsJobsFromDb(): NormalizedFeedJob[] {
  try {
    const active = listAllActiveCareerJobs(250);
    return active.map((cj) => {
      const locParts = (cj.location || '').split(',').map((s) => s.trim()).filter(Boolean);
      const city = cj.workMode === 'Remote' ? 'Remote' : locParts[0] || cj.location || 'International';
      const rawContract = (cj.contractType || '').toLowerCase();
      const contractType: NormalizedFeedJob['contractType'] = rawContract.includes('intern')
        ? 'Internship'
        : rawContract.includes('part')
          ? 'Part-time'
          : rawContract.includes('freelance')
            ? 'Freelance'
            : rawContract.includes('contract')
              ? 'Contract'
              : 'Full-time';
      return {
        id: `ats_${cj.id}`,
        companyId: cj.companyId,
        title: cj.title,
        company: cj.companyName,
        country: cj.country || 'International',
        city,
        workMode: cj.workMode,
        contractType,
        experienceLevel: /senior|staff|lead|principal|director/i.test(cj.title)
          ? 'Senior'
          : /junior|entry|intern|graduate/i.test(cj.title)
            ? 'Junior'
            : 'Mid-level',
        degreeRequired: 'Not specified',
        salaryRange: 'Disclosed on official portal',
        languages: /france|paris|bruxelles|montr[eé]al|gen[eè]ve|ha[iï]ti|s[eé]n[eé]gal|abidjan|maroc/i.test(
          `${cj.country} ${cj.location}`
        )
          ? ['French', 'English']
          : /brazil|br[eé]sil|s[aã]o paulo/i.test(`${cj.country} ${cj.location}`)
            ? ['Portuguese', 'English']
            : /spain|mexico|colombia|argentina|chile|peru|dominican/i.test(`${cj.country} ${cj.location}`)
              ? ['Spanish', 'English']
              : ['English'],
        skills: cj.skills.length ? cj.skills.slice(0, 8) : [cj.department || cj.companySector || 'Corporate'],
        publishedDate: (cj.firstSeenAt || new Date().toISOString()).slice(0, 10),
        applicationDeadline: cj.applicationDeadline || undefined,
        sourceName: cj.atsSource || 'Official Employer ATS',
        sourceUrl: sanitizeHttpUrl(cj.url),
        verificationStatus: 'Verified',
        verificationSummary: `Offre officielle vérifiée directement sur le portail ATS de ${cj.companyName} (${cj.atsSource}). Dernier contrôle actif le ${(cj.lastSeenAt || '').slice(0, 10)}.`,
        description: `Poste officiel ${cj.title}${cj.department ? ` au sein du département ${cj.department}` : ''} chez ${cj.companyName} (${cj.location}, ${cj.workMode}). Secteur : ${cj.companySector || 'Entreprise vérifiée'}.`,
        recruiterHint: `Portail officiel ${cj.atsSource} · ${cj.companyName}`,
        visaSponsorship: 'Voir conditions sur le portail officiel',
      };
    });
  } catch {
    return [];
  }
}

interface FeedCacheEntry {
  jobs: NormalizedFeedJob[];
  fetchedAt: number;
}

const FEED_CACHE_TTL_MS = 5 * 60_000;
const FEED_CACHE_STALE_MAX_MS = 30 * 60_000;
const providerFeedCache = new Map<string, FeedCacheEntry>();

async function withProviderFeedCache(
  cacheKey: string,
  fetcher: () => Promise<NormalizedFeedJob[]>
): Promise<NormalizedFeedJob[]> {
  const now = Date.now();
  const cached = providerFeedCache.get(cacheKey);
  if (cached && now - cached.fetchedAt < FEED_CACHE_TTL_MS) {
    return cached.jobs;
  }
  const fresh = await fetcher();
  if (fresh.length > 0) {
    if (providerFeedCache.size > 80) {
      const oldestKey = providerFeedCache.keys().next().value;
      if (oldestKey) providerFeedCache.delete(oldestKey);
    }
    providerFeedCache.set(cacheKey, { jobs: fresh, fetchedAt: now });
    return fresh;
  }
  // If external API temporarily rate-limited (429) or timed out, reuse recent cached listings up to 30 min
  if (cached && now - cached.fetchedAt < FEED_CACHE_STALE_MAX_MS) {
    return cached.jobs;
  }
  return [];
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 4500): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'JOBFOUNDS-Platform/1.0',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchArbeitnowJobs(): Promise<NormalizedFeedJob[]> {
  if (!isSourceEnabled('arbeitnow_api')) return [];
  const data = await fetchJsonWithTimeout('https://www.arbeitnow.com/api/job-board-api');
  if (!Array.isArray(data?.data)) {
    recordSourceCall('arbeitnow_api', false, 'Empty or unreachable response');
    return [];
  }
  recordSourceCall('arbeitnow_api', true);
  return data.data.slice(0, 85).map((item: any, idx: number) => {
    const location = String(item.location || 'Germany');
    const parts = location.split(',').map((s: string) => s.trim()).filter(Boolean);
    const city = parts[0] || 'Berlin';
    const country = parts.length > 1 ? parts[parts.length - 1] : 'Germany / Europe';
    const createdDate =
      typeof item.created_at === 'number'
        ? new Date(item.created_at * 1000).toISOString().slice(0, 10)
        : new Date().toISOString().slice(0, 10);
    const tags = Array.isArray(item.tags) ? item.tags.map(String).slice(0, 8) : [];
    const jobTypes = Array.isArray(item.job_types) ? item.job_types.map(String).join(' ').toLowerCase() : '';
    const contractType: NormalizedFeedJob['contractType'] = jobTypes.includes('intern')
      ? 'Internship'
      : jobTypes.includes('part')
        ? 'Part-time'
        : jobTypes.includes('freelance')
          ? 'Freelance'
          : jobTypes.includes('contract')
            ? 'Contract'
            : 'Full-time';

    return {
      id: `feed_arbeitnow_${item.slug || idx}`,
      title: clampStr(item.title, 160) || 'Role',
      company: clampStr(item.company_name, 120) || 'Employer',
      country,
      city,
      workMode: item.remote ? 'Remote' : 'On-site',
      contractType,
      experienceLevel: 'Mid-level',
      degreeRequired: 'Not specified',
      salaryRange: 'Disclosed on application',
      languages: ['English', 'German'],
      skills: tags.length ? tags : ['International Role'],
      publishedDate: createdDate,
      applicationDeadline: typeof item.deadline === 'string' ? item.deadline.slice(0, 10) : undefined,
      sourceName: 'Arbeitnow Live Feed',
      sourceUrl: sanitizeHttpUrl(item.url),
      verificationStatus: 'Partially Verified',
      verificationSummary:
        'Direct public feed listing from Arbeitnow job board API. Verify employer domain prior to submitting personal documents.',
      description: stripHtml(item.description).slice(0, 600) || 'View full job description on the official source.',
      recruiterHint: `Direct Job Board Feed · ${item.company_name || 'Employer'}`,
      visaSponsorship: tags.some((t: string) => /visa/i.test(t))
        ? 'Mentioned in listing'
        : 'Not specified',
    };
  });
}

async function fetchRemotiveJobs(queryText: string): Promise<NormalizedFeedJob[]> {
  if (!isSourceEnabled('remotive_api')) return [];
  const enQuery = translateQueryForEnglishFeeds(queryText);
  const fetchSlice = async (searchTerm: string): Promise<any[]> => {
    const params = new URLSearchParams({ limit: '50' });
    if (searchTerm) params.set('search', searchTerm);
    const data = await fetchJsonWithTimeout(`https://remotive.com/api/remote-jobs?${params.toString()}`, 5000);
    return Array.isArray(data?.jobs) ? data.jobs : [];
  };

  let rawJobs = await fetchSlice(enQuery || queryText);
  if (rawJobs.length < 5 && (enQuery || queryText)) {
    const fallbackJobs = await fetchSlice('');
    const seen = new Set(rawJobs.map((j: any) => String(j?.id || '')));
    for (const j of fallbackJobs) {
      const k = String(j?.id || '');
      if (!seen.has(k)) {
        seen.add(k);
        rawJobs.push(j);
      }
    }
  }
  if (rawJobs.length === 0) {
    recordSourceCall('remotive_api', false, 'Empty or unreachable response');
    return [];
  }
  recordSourceCall('remotive_api', true);
  return rawJobs.slice(0, 55).map((item: any, idx: number) => {
    const loc = clampStr(item.candidate_required_location, 100) || 'Worldwide';
    const rawType = String(item.job_type || '').toLowerCase();
    const contractType: NormalizedFeedJob['contractType'] = rawType.includes('contract')
      ? 'Contract'
      : rawType.includes('freelance')
        ? 'Freelance'
        : rawType.includes('part')
          ? 'Part-time'
          : rawType.includes('intern')
            ? 'Internship'
            : 'Full-time';

    return {
      id: `feed_remotive_${item.id || idx}`,
      title: clampStr(item.title, 160) || 'Remote Position',
      company: clampStr(item.company_name, 120) || 'Employer',
      country: loc,
      city: 'Remote',
      workMode: 'Remote',
      contractType,
      experienceLevel: /senior|staff|lead|principal/i.test(String(item.title || ''))
        ? 'Senior'
        : /junior|entry/i.test(String(item.title || ''))
          ? 'Junior'
          : 'Mid-level',
      degreeRequired: 'Not specified',
      salaryRange: clampStr(item.salary, 100) || 'Disclosed on application',
      languages: ['English'],
      skills: Array.isArray(item.tags) && item.tags.length
        ? item.tags.map(String).slice(0, 8)
        : [clampStr(item.category, 60) || 'Remote'],
      publishedDate: String(item.publication_date || new Date().toISOString()).slice(0, 10),
      applicationDeadline: typeof item.expiration_date === 'string' ? item.expiration_date.slice(0, 10) : undefined,
      sourceName: 'Remotive Live Feed',
      sourceUrl: sanitizeHttpUrl(item.url),
      verificationStatus: 'Partially Verified',
      verificationSummary:
        'Direct public remote listing from Remotive API. Official listing URL provided for direct application.',
      description: stripHtml(item.description).slice(0, 600) || 'View full remote role details on source.',
      recruiterHint: `Remote Hiring Team · ${item.company_name || 'Employer'}`,
      visaSponsorship: 'Remote / Location-flexible',
    };
  });
}

function mapCountryToMuseLocation(countryTokens: string[]): string {
  const joined = stripAccents(countryTokens.join(' '));
  if (/france|paris/.test(joined)) return 'Paris, France';
  if (/canada|montreal/.test(joined)) return 'Toronto, Canada';
  if (/united kingdom|royaume|london|\buk\b/.test(joined)) return 'London, United Kingdom';
  if (/germany|allemagne|berlin/.test(joined)) return 'Berlin, Germany';
  if (/spain|espagne|madrid/.test(joined)) return 'Madrid, Spain';
  if (/netherlands|pays-bas|amsterdam/.test(joined)) return 'Amsterdam, Netherlands';
  if (/switzerland|suisse|zurich|geneva/.test(joined)) return 'Zurich, Switzerland';
  return '';
}

async function fetchMuseJobs(countryTokens: string[] = []): Promise<NormalizedFeedJob[]> {
  if (!isSourceEnabled('themuse_api')) return [];
  const museLoc = mapCountryToMuseLocation(countryTokens);
  const urls = [
    museLoc
      ? `https://www.themuse.com/api/public/jobs?page=1&location=${encodeURIComponent(museLoc)}`
      : 'https://www.themuse.com/api/public/jobs?page=1',
    'https://www.themuse.com/api/public/jobs?page=2',
  ];
  const [d1, d2] = await Promise.all(urls.map((u) => fetchJsonWithTimeout(u, 4500)));
  const results = [
    ...(Array.isArray(d1?.results) ? d1.results : []),
    ...(Array.isArray(d2?.results) ? d2.results : []),
  ];
  if (results.length === 0) {
    recordSourceCall('themuse_api', false, 'Empty or unreachable response');
    return [];
  }
  recordSourceCall('themuse_api', true);
  return results.slice(0, 50).map((item: any, idx: number) => {
    const locList: string[] = Array.isArray(item.locations)
      ? item.locations.map((l: any) => String(l?.name || '').trim()).filter(Boolean)
      : [];
    const locName = locList[0] || 'Worldwide';
    const isRemote = /remote|flexible/i.test(locName);
    const parts = locName.split(',').map((s: string) => s.trim()).filter(Boolean);
    const usStateAbbrev = /^[A-Z]{2}$/;
    let city = isRemote ? 'Remote' : parts[0] || 'International';
    let country = 'Worldwide';
    if (isRemote) {
      if (/\b(us|usa|united states)\b/i.test(locName)) country = 'United States';
      else if (/\b(uk|united kingdom)\b/i.test(locName)) country = 'United Kingdom';
      else if (/\b(canada)\b/i.test(locName)) country = 'Canada';
      else if (/\b(europe|emea)\b/i.test(locName)) country = 'Europe';
      else country = 'Worldwide';
    } else if (parts.length >= 2) {
      const lastPart = parts[parts.length - 1];
      country = usStateAbbrev.test(lastPart) ? 'United States' : lastPart;
    } else if (parts.length === 1) {
      country = parts[0];
      city = parts[0];
    }
    const level = String(item.levels?.[0]?.name || 'Mid-level');
    const cats = Array.isArray(item.categories)
      ? item.categories.map((c: any) => String(c?.name || '')).filter(Boolean)
      : [];

    return {
      id: `feed_muse_${item.id || idx}`,
      title: clampStr(item.name, 160) || 'Position',
      company: clampStr(item.company?.name, 120) || 'Enterprise Employer',
      country,
      city,
      workMode: isRemote ? 'Remote' : 'Hybrid',
      contractType: 'Full-time',
      experienceLevel: level,
      degreeRequired: 'Not specified',
      salaryRange: 'Disclosed on application',
      languages: ['English'],
      skills: cats.length ? cats.slice(0, 6) : ['Corporate'],
      publishedDate: String(item.publication_date || new Date().toISOString()).slice(0, 10),
      sourceName: 'The Muse Live Feed',
      sourceUrl: sanitizeHttpUrl(item.refs?.landing_page),
      verificationStatus: 'Partially Verified',
      verificationSummary:
        'Public listing from The Muse API. Independent verification on the official employer career portal is recommended.',
      description: stripHtml(item.contents).slice(0, 600) || 'View full role specifications on official employer portal.',
      recruiterHint: `Direct Corporate Feed · ${item.company?.name || 'Employer'}`,
      visaSponsorship: 'Check official listing',
    };
  });
}

async function fetchJobicyJobs(queryText: string, countryTokens: string[]): Promise<NormalizedFeedJob[]> {
  if (!isSourceEnabled('jobicy_api')) return [];
  const geo = mapCountryToJobicyGeo(countryTokens);
  const enQuery = translateQueryForEnglishFeeds(queryText);
  const tagWord = (enQuery || queryText).split(/\s+/).find((w) => w.length >= 3) || '';

  const callJobicy = async (useTag: boolean): Promise<any[]> => {
    const params = new URLSearchParams({ count: '50' });
    if (geo) params.set('geo', geo);
    if (useTag && tagWord) params.set('tag', tagWord);
    const data = await fetchJsonWithTimeout(`https://jobicy.com/api/v2/remote-jobs?${params.toString()}`, 5000);
    return Array.isArray(data?.jobs) ? data.jobs : [];
  };

  let rawJobs = await callJobicy(Boolean(tagWord));
  // Jobicy's tag filter is strict; if it returned few/no jobs, fetch the broader geo/global feed so bilingual matching still catches real matches
  if (rawJobs.length < 5 && tagWord) {
    const broader = await callJobicy(false);
    const seen = new Set(rawJobs.map((j: any) => String(j?.id || '')));
    for (const j of broader) {
      const k = String(j?.id || '');
      if (!seen.has(k)) {
        seen.add(k);
        rawJobs.push(j);
      }
    }
  }
  if (rawJobs.length === 0) {
    recordSourceCall('jobicy_api', false, 'Empty or unreachable response');
    return [];
  }
  recordSourceCall('jobicy_api', true);
  return rawJobs.slice(0, 50).map((item: any, idx: number) => {
    const geoStr = clampStr(item.jobGeo, 100) || 'Anywhere';
    const rawTypes = Array.isArray(item.jobType) ? item.jobType.join(' ').toLowerCase() : String(item.jobType || '').toLowerCase();
    const contractType: NormalizedFeedJob['contractType'] = rawTypes.includes('contract')
      ? 'Contract'
      : rawTypes.includes('part')
        ? 'Part-time'
        : rawTypes.includes('intern')
          ? 'Internship'
          : rawTypes.includes('freelance')
            ? 'Freelance'
            : 'Full-time';
    const minSal = Number(item.salaryMin) || 0;
    const maxSal = Number(item.salaryMax) || 0;
    const currency = clampStr(item.salaryCurrency, 12) || 'USD';
    const salaryRange =
      minSal > 0 && maxSal > 0
        ? `${minSal.toLocaleString()} - ${maxSal.toLocaleString()} ${currency}`
        : minSal > 0
          ? `${minSal.toLocaleString()}+ ${currency}`
          : 'Disclosed on application';
    const industries = Array.isArray(item.jobIndustry) ? item.jobIndustry.map(String).filter(Boolean) : [];
    const pubIso = item.pubDate ? new Date(item.pubDate).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);

    return {
      id: `feed_jobicy_${item.id || idx}`,
      title: clampStr(item.jobTitle, 160) || 'International Position',
      company: clampStr(item.companyName, 120) || 'Employer',
      country: geoStr,
      city: /anywhere|worldwide|europe|latam|apac|emea/i.test(geoStr) ? 'Remote' : geoStr,
      workMode: 'Remote',
      contractType,
      experienceLevel: clampStr(item.jobLevel, 50) || 'Mid-level',
      degreeRequired: 'Not specified',
      salaryRange,
      salaryMinAnnualUsd: minSal > 0 && currency === 'USD' ? minSal : undefined,
      languages: ['English'],
      skills: industries.length ? industries.slice(0, 6) : ['International Remote'],
      publishedDate: pubIso,
      sourceName: 'Jobicy International Feed',
      sourceUrl: sanitizeHttpUrl(item.url),
      verificationStatus: 'Partially Verified',
      verificationSummary:
        'Direct public international listing from Jobicy API with direct redirect to the original offer URL.',
      description: stripHtml(item.jobExcerpt || item.jobDescription).slice(0, 600) || 'View full job details on source.',
      recruiterHint: `International Recruiting Team · ${item.companyName || 'Employer'}`,
      visaSponsorship: 'Remote / Regional eligibility',
    };
  });
}

async function fetchHimalayasJobs(queryText = ''): Promise<NormalizedFeedJob[]> {
  if (!isSourceEnabled('himalayas_api')) return [];
  const enQuery = translateQueryForEnglishFeeds(queryText);
  const urls: string[] = [];
  if (enQuery) {
    urls.push(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(enQuery)}&limit=50`);
  }
  urls.push('https://himalayas.app/jobs/api?limit=50');

  const settled = await Promise.all(urls.map((u) => fetchJsonWithTimeout(u, 5000)));
  const combinedRaw: any[] = [];
  const seenGuids = new Set<string>();
  for (const data of settled) {
    if (!Array.isArray(data?.jobs)) continue;
    for (const item of data.jobs) {
      const k = String(item?.guid || item?.applicationLink || `${item?.companyName}_${item?.title}`);
      if (seenGuids.has(k)) continue;
      seenGuids.add(k);
      combinedRaw.push(item);
    }
  }
  if (combinedRaw.length === 0) {
    recordSourceCall('himalayas_api', false, 'Empty or unreachable response');
    return [];
  }
  recordSourceCall('himalayas_api', true);
  return combinedRaw.slice(0, 75).map((item: any, idx: number) => {
    const locs = Array.isArray(item.locationRestrictions)
      ? item.locationRestrictions.map(String).filter(Boolean)
      : [];
    const country = locs.length > 0 ? locs.slice(0, 4).join(', ') : 'Worldwide';
    const rawType = String(item.employmentType || '').toLowerCase();
    const contractType: NormalizedFeedJob['contractType'] = rawType.includes('contract')
      ? 'Contract'
      : rawType.includes('part')
        ? 'Part-time'
        : rawType.includes('intern')
          ? 'Internship'
          : rawType.includes('freelance')
            ? 'Freelance'
            : 'Full-time';
    const minSal = Number(item.minSalary) || 0;
    const maxSal = Number(item.maxSalary) || 0;
    const currency = clampStr(item.currency, 12) || 'USD';
    const salaryRange =
      minSal > 0 && maxSal > 0
        ? `${minSal.toLocaleString()} - ${maxSal.toLocaleString()} ${currency}`
        : minSal > 0
          ? `${minSal.toLocaleString()}+ ${currency}`
          : 'Disclosed on application';
    const cats = Array.isArray(item.categories) ? item.categories.map(String).filter(Boolean) : [];
    const pubDate =
      typeof item.pubDate === 'number'
        ? new Date(item.pubDate * 1000).toISOString().slice(0, 10)
        : new Date().toISOString().slice(0, 10);
    const expiryDate =
      typeof item.expiryDate === 'number'
        ? new Date(item.expiryDate * 1000).toISOString().slice(0, 10)
        : undefined;
    const seniority = Array.isArray(item.seniority) && item.seniority[0] ? String(item.seniority[0]) : 'Mid-level';

    return {
      id: `feed_himalayas_${idx}_${String(item.guid || '').slice(-16).replace(/[^a-zA-Z0-9_-]/g, '')}`,
      title: clampStr(item.title, 160) || 'Global Position',
      company: clampStr(item.companyName, 120) || 'Employer',
      country,
      city: locs.length === 1 ? locs[0] : 'Remote',
      workMode: 'Remote',
      contractType,
      experienceLevel: seniority,
      degreeRequired: 'Not specified',
      salaryRange,
      salaryMinAnnualUsd: minSal > 0 && currency === 'USD' ? minSal : undefined,
      languages: /france|belgium|switzerland|canada|senegal|haiti|morocco/i.test(country)
        ? ['French', 'English']
        : ['English'],
      skills: cats.length ? cats.slice(0, 8) : ['Global Remote'],
      publishedDate: pubDate,
      applicationDeadline: expiryDate,
      sourceName: 'Himalayas Global Feed',
      sourceUrl: sanitizeHttpUrl(item.applicationLink || item.guid),
      verificationStatus: 'Partially Verified',
      verificationSummary:
        'Public global job listing from Himalayas API with verified official application URL and explicit geographic eligibility.',
      description: stripHtml(item.excerpt || item.description).slice(0, 600) || 'View full job specifications on source.',
      recruiterHint: `Global Talent Team · ${item.companyName || 'Employer'}`,
      visaSponsorship: locs.length === 0 ? 'Worldwide Remote' : `Eligible: ${country}`,
    };
  });
}

async function fetchReliefWebJobs(
  queryText: string,
  countryTokens: string[]
): Promise<NormalizedFeedJob[]> {
  if (!isSourceEnabled('reliefweb_api')) return [];
  const appName = readFeedEnv('RELIEFWEB_APPNAME');
  if (!appName) return []; // ReliefWeb API v2 requires an approved appname (https://apidoc.reliefweb.int/#appname)

  const params = new URLSearchParams({
    appname: appName,
    limit: '35',
    preset: 'latest',
  });
  for (const field of [
    'title',
    'url',
    'date.created',
    'date.closing',
    'country.name',
    'city.name',
    'source.name',
    'career_categories.name',
    'theme.name',
    'type.name',
    'experience.name',
    'body',
  ]) {
    params.append('fields[include][]', field);
  }
  const searchBits: string[] = [];
  if (queryText && queryText.length >= 2) searchBits.push(queryText);
  if (countryTokens.length > 0 && countryTokens[0] !== 'worldwide') {
    searchBits.push(countryTokens[0]);
  }
  if (searchBits.length > 0) {
    params.set('query[value]', searchBits.join(' ').slice(0, 100));
  }

  const data = await fetchJsonWithTimeout(`https://api.reliefweb.int/v2/jobs?${params.toString()}`, 5000);
  if (!Array.isArray(data?.data)) {
    recordSourceCall('reliefweb_api', false, 'Empty or unauthorized ReliefWeb v2 response');
    return [];
  }
  recordSourceCall('reliefweb_api', true);
  return data.data.slice(0, 35).map((item: any, idx: number) => {
    const f = item?.fields || {};
    const countries: string[] = Array.isArray(f.country)
      ? f.country.map((c: any) => String(c?.name || '').trim()).filter(Boolean)
      : [];
    const cities: string[] = Array.isArray(f.city)
      ? f.city.map((c: any) => String(c?.name || '').trim()).filter(Boolean)
      : [];
    const orgs: string[] = Array.isArray(f.source)
      ? f.source.map((s: any) => String(s?.name || '').trim()).filter(Boolean)
      : [];
    const themes: string[] = [
      ...(Array.isArray(f.career_categories)
        ? f.career_categories.map((c: any) => String(c?.name || '').trim())
        : []),
      ...(Array.isArray(f.theme) ? f.theme.map((t: any) => String(t?.name || '').trim()) : []),
    ].filter(Boolean);
    const rawType = Array.isArray(f.type)
      ? f.type.map((t: any) => String(t?.name || '').toLowerCase()).join(' ')
      : '';
    const contractType: NormalizedFeedJob['contractType'] = rawType.includes('consult')
      ? 'Contract'
      : rawType.includes('intern')
        ? 'Internship'
        : rawType.includes('volunteer')
          ? 'Part-time'
          : 'Full-time';
    const countryStr = countries.length > 0 ? countries.slice(0, 3).join(', ') : 'International';
    const cityStr = cities[0] || (countries[0] ? countries[0] : 'International');
    const expStr = Array.isArray(f.experience) && f.experience[0]?.name
      ? String(f.experience[0].name)
      : 'Mid-level';
    const bodyPlain = stripHtml(String(f.body || '')).slice(0, 600);
    const isFrench = /haiti|haïti|senegal|sénégal|france|belgium|cameroon|ivory|côte|mali|niger|congo|burkina|benin|togo|chad|madagascar|morocco|tunisia/i.test(
      `${countryStr} ${String(f.title || '')}`
    );

    return {
      id: `feed_reliefweb_${item.id || idx}`,
      title: clampStr(f.title, 160) || 'International Role',
      company: clampStr(orgs[0], 120) || 'International Organization',
      country: countryStr,
      city: cityStr,
      workMode: /remote|home-based|télétravail/i.test(`${f.title || ''} ${cityStr}`) ? 'Remote' : 'On-site',
      contractType,
      experienceLevel: expStr,
      degreeRequired: 'Bachelor / Master (see official listing)',
      salaryRange: 'According to organization scale',
      languages: isFrench ? ['French', 'English'] : ['English'],
      skills: themes.length > 0 ? Array.from(new Set(themes)).slice(0, 6) : ['International Operations'],
      publishedDate: String(f.date?.created || new Date().toISOString()).slice(0, 10),
      applicationDeadline: typeof f.date?.closing === 'string' ? f.date.closing.slice(0, 10) : undefined,
      sourceName: 'ReliefWeb (UN OCHA) Live Feed',
      sourceUrl: sanitizeHttpUrl(f.url),
      verificationStatus: 'Verified',
      verificationSummary:
        'Official verified international posting from UN OCHA ReliefWeb covering NGOs, health, logistics, finance, administration, and engineering worldwide.',
      description: bodyPlain || 'View official role requirements and application instructions on ReliefWeb.',
      recruiterHint: `Human Resources · ${orgs[0] || 'International Organization'}`,
      visaSponsorship: 'Check official listing',
    };
  });
}

async function fetchWorkingNomadsJobs(queryText: string): Promise<NormalizedFeedJob[]> {
  if (!isSourceEnabled('workingnomads_api')) return [];
  const data = await fetchJsonWithTimeout('https://www.workingnomads.com/api/exposed_jobs/', 5000);
  if (!Array.isArray(data)) {
    recordSourceCall('workingnomads_api', false, 'Empty or unreachable response');
    return [];
  }
  recordSourceCall('workingnomads_api', true);
  const enQuery = translateQueryForEnglishFeeds(queryText);
  const tokens = Array.from(
    new Set(
      `${stripAccents(queryText)} ${stripAccents(enQuery)}`
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 3)
    )
  );
  const filtered =
    tokens.length > 0
      ? data.filter((j: any) => {
          const hay = stripAccents(
            `${j?.title || ''} ${j?.company_name || ''} ${j?.category_name || ''} ${j?.tags || ''} ${j?.location || ''}`
          );
          return tokens.some((t) => hay.includes(t));
        })
      : data;
  const list = filtered.length > 0 ? filtered : data;

  return list.slice(0, 60).map((j: any, idx: number) => {
    const rawTags = String(j?.tags || '')
      .split(',')
      .map((t: string) => t.trim())
      .filter(Boolean);
    const cat = String(j?.category_name || '').trim();
    const skills = Array.from(new Set([...(cat ? [cat] : []), ...rawTags])).slice(0, 6);
    const loc = clampStr(j?.location, 120) || 'Worldwide';
    const desc = stripHtml(String(j?.description || '')).slice(0, 600);
    const companyName = clampStr(j?.company_name, 120) || 'Hiring Company';
    return {
      id: `feed_wn_${idx}_${String(j?.url || '').slice(-10).replace(/\W/g, '')}`,
      title: clampStr(j?.title, 160) || 'International Remote Role',
      company: companyName,
      country: loc,
      city: /worldwide|anywhere/i.test(loc) ? 'Remote (Worldwide)' : loc.split(',')[0].trim() || 'Remote',
      workMode: 'Remote',
      contractType: 'Full-time',
      experienceLevel: /senior|lead|staff|principal|manager|director/i.test(String(j?.title || ''))
        ? 'Senior (5+ yrs)'
        : /junior|entry|intern/i.test(String(j?.title || ''))
          ? 'Junior'
          : 'Mid-level',
      degreeRequired: 'Relevant experience / Bachelor',
      salaryRange: 'Competitive (see listing)',
      languages: ['English'],
      skills: skills.length > 0 ? skills : ['Remote Collaboration'],
      publishedDate: String(j?.pub_date || new Date().toISOString()).slice(0, 10),
      sourceName: 'Working Nomads Multi-Sector Live Feed',
      sourceUrl: sanitizeHttpUrl(j?.url),
      verificationStatus: 'Verified',
      verificationSummary:
        'Live public multi-sector opportunity from Working Nomads covering Development, Sales, Marketing, Education, Administration, Design, Management, and Customer Success.',
      description: desc || `${cat || 'International'} opportunity at ${companyName}.`,
      recruiterHint: `Hiring Team · ${companyName}`,
      visaSponsorship: /worldwide|anywhere/i.test(loc) ? 'Worldwide Remote' : `Eligible: ${loc}`,
    };
  });
}

function mapCountryToAdzunaCode(countryTokens: string[]): string {
  const joined = countryTokens.join(' ').toLowerCase();
  if (/france|paris|lyon|marseille/.test(joined)) return 'fr';
  if (/united kingdom|uk|london|england|royaume/.test(joined)) return 'gb';
  if (/canada|montreal|toronto|quebec/.test(joined)) return 'ca';
  if (/germany|allemagne|berlin|munich/.test(joined)) return 'de';
  if (/netherlands|pays-bas|amsterdam/.test(joined)) return 'nl';
  if (/brazil|brésil|sao paulo/.test(joined)) return 'br';
  if (/south africa|afrique du sud|johannesburg/.test(joined)) return 'za';
  if (/india|inde|bangalore|mumbai/.test(joined)) return 'in';
  if (/singapore|singapour/.test(joined)) return 'sg';
  if (/australia|australie|sydney|melbourne/.test(joined)) return 'au';
  if (/italy|italie|milan|rome/.test(joined)) return 'it';
  if (/spain|espagne|madrid|barcelona/.test(joined)) return 'es';
  if (/poland|pologne|warsaw/.test(joined)) return 'pl';
  if (/united states|usa|etats-unis|new york|miami/.test(joined)) return 'us';
  return 'fr';
}

async function fetchAdzunaJobs(
  queryText: string,
  countryTokens: string[]
): Promise<NormalizedFeedJob[]> {
  const appId = readFeedEnv('ADZUNA_APP_ID');
  const appKey = readFeedEnv('ADZUNA_APP_KEY');
  if (!appId || !appKey || !isSourceEnabled('adzuna_api')) return [];

  const cc = mapCountryToAdzunaCode(countryTokens);
  const fetchPage = async (page: number): Promise<any[]> => {
    const params = new URLSearchParams({
      app_id: appId,
      app_key: appKey,
      results_per_page: '50',
    });
    if (queryText && queryText.length >= 2) {
      params.set('what', queryText);
    }
    const url = `https://api.adzuna.com/v1/api/jobs/${cc}/search/${page}?${params.toString()}`;
    const data = await fetchJsonWithTimeout(url, 5500);
    return Array.isArray(data?.results) ? data.results : [];
  };

  const [p1, p2] = await Promise.all([fetchPage(1), fetchPage(2)]);
  const combinedResults = [...p1, ...p2];
  if (combinedResults.length === 0) {
    recordSourceCall('adzuna_api', false, 'Empty or unreachable response');
    return [];
  }
  recordSourceCall('adzuna_api', true);
  const countryLabelMap: Record<string, string> = {
    fr: 'France',
    gb: 'United Kingdom',
    us: 'United States',
    ca: 'Canada',
    de: 'Germany',
    nl: 'Netherlands',
    br: 'Brazil',
    za: 'South Africa',
    in: 'India',
    sg: 'Singapore',
    au: 'Australia',
    it: 'Italy',
    es: 'Spain',
    pl: 'Poland',
  };
  return combinedResults.slice(0, 100).map((item: any, idx: number) => {
    const locDisplay = String(item.location?.display_name || '');
    const area: string[] = Array.isArray(item.location?.area) ? item.location.area.map(String) : [];
    const country = area[0] || countryLabelMap[cc] || 'International';
    const city = area[area.length - 1] || locDisplay || country;
    const minSal = Number(item.salary_min) || 0;
    const maxSal = Number(item.salary_max) || 0;
    const salaryRange =
      minSal > 0 && maxSal > 0
        ? `${Math.round(minSal).toLocaleString()} - ${Math.round(maxSal).toLocaleString()}`
        : minSal > 0
          ? `${Math.round(minSal).toLocaleString()}+`
          : 'Disclosed on application';
    const contractRaw = String(item.contract_time || item.contract_type || '').toLowerCase();
    const contractType: NormalizedFeedJob['contractType'] = contractRaw.includes('part')
      ? 'Part-time'
      : contractRaw.includes('contract')
        ? 'Contract'
        : 'Full-time';
    const catLabel = clampStr(item.category?.label, 60);
    return {
      id: `feed_adzuna_${cc}_${item.id || idx}`,
      title: clampStr(item.title, 160) || 'Position',
      company: clampStr(item.company?.display_name, 120) || 'Employer',
      country,
      city,
      workMode: /remote|télétravail/i.test(`${item.title || ''} ${locDisplay}`) ? 'Remote' : 'On-site',
      contractType,
      experienceLevel: /senior|lead|manager|director/i.test(String(item.title || '')) ? 'Senior' : 'Mid-level',
      degreeRequired: 'Not specified',
      salaryRange,
      languages: cc === 'fr' ? ['French'] : cc === 'de' ? ['German', 'English'] : ['English'],
      skills: catLabel ? [catLabel] : ['Multi-Sector'],
      publishedDate: String(item.created || new Date().toISOString()).slice(0, 10),
      sourceName: `Adzuna Multi-Sector (${cc.toUpperCase()})`,
      sourceUrl: sanitizeHttpUrl(item.redirect_url),
      verificationStatus: 'Partially Verified',
      verificationSummary:
        'Multi-sector live listing retrieved from Adzuna API with direct redirect to the employer posting.',
      description: stripHtml(item.description).slice(0, 600) || 'View full job specifications on source.',
      recruiterHint: `Hiring Team · ${item.company?.display_name || 'Employer'}`,
      visaSponsorship: 'Check official listing',
    };
  });
}

async function fetchJoobleJobs(
  queryText: string,
  countryTokens: string[]
): Promise<NormalizedFeedJob[]> {
  const apiKey = readFeedEnv('JOOBLE_API_KEY');
  if (!apiKey || !isSourceEnabled('jooble_api')) return [];

  const fetchPage = async (page: string): Promise<any[]> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    try {
      const res = await fetch(`https://jooble.org/api/${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          keywords: queryText || '',
          location: countryTokens[0] || '',
          page,
          ResultOnPage: '50',
        }),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as { jobs?: any[] };
      return Array.isArray(data?.jobs) ? data.jobs : [];
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    const [p1, p2] = await Promise.all([fetchPage('1'), fetchPage('2')]);
    const combinedJobs = [...p1, ...p2];
    if (combinedJobs.length === 0) {
      recordSourceCall('jooble_api', false, 'Empty or unreachable response');
      return [];
    }
    recordSourceCall('jooble_api', true);
    return combinedJobs.slice(0, 100).map((item: any, idx: number) => {
      const loc = clampStr(item.location, 100) || countryTokens[0] || 'International';
      const rawType = String(item.type || '').toLowerCase();
      const contractType: NormalizedFeedJob['contractType'] = rawType.includes('part')
        ? 'Part-time'
        : rawType.includes('contract') || rawType.includes('temp')
          ? 'Contract'
          : rawType.includes('intern')
            ? 'Internship'
            : 'Full-time';
      return {
        id: `feed_jooble_${item.id || idx}`,
        title: clampStr(item.title, 160) || 'Position',
        company: clampStr(item.company, 120) || 'Employer',
        country: loc,
        city: loc,
        workMode: /remote|télétravail/i.test(`${item.title || ''} ${loc}`) ? 'Remote' : 'On-site',
        contractType,
        experienceLevel: /senior|lead|manager/i.test(String(item.title || '')) ? 'Senior' : 'Mid-level',
        degreeRequired: 'Not specified',
        salaryRange: clampStr(item.salary, 100) || 'Disclosed on application',
        languages: ['English'],
        skills: ['Multi-Sector'],
        publishedDate: String(item.updated || new Date().toISOString()).slice(0, 10),
        sourceName: 'Jooble International Feed',
        sourceUrl: sanitizeHttpUrl(item.link),
        verificationStatus: 'Partially Verified',
        verificationSummary:
          'Multi-sector international listing from Jooble API with direct link to the source posting.',
        description: stripHtml(item.snippet).slice(0, 600) || 'View full job details on source.',
        recruiterHint: `Recruiting Team · ${item.company || 'Employer'}`,
        visaSponsorship: 'Check official listing',
      };
    });
  } catch (err) {
    recordSourceCall('jooble_api', false, err instanceof Error ? err.message : String(err));
    return [];
  }
}

async function fetchRemoteOkJobs(): Promise<NormalizedFeedJob[]> {
  if (!isSourceEnabled('remoteok_api')) return [];
  const data = await fetchJsonWithTimeout('https://remoteok.com/api', 5000);
  if (!Array.isArray(data)) {
    recordSourceCall('remoteok_api', false, 'Empty or unreachable response');
    return [];
  }
  recordSourceCall('remoteok_api', true);
  // First element of RemoteOK API is legal/notice metadata
  const rows = data.filter((item: any) => item && typeof item === 'object' && item.position && item.company);
  return rows.slice(0, 90).map((item: any, idx: number) => {
    const companyName = clampStr(item.company, 120) || 'Employer';
    const title = clampStr(item.position, 160) || 'Remote Position';
    const loc = clampStr(item.location, 100) || 'Worldwide';
    const minSal = Number(item.salary_min) || 0;
    const maxSal = Number(item.salary_max) || 0;
    const salaryRange =
      minSal > 0 && maxSal > 0
        ? `$${Math.round(minSal).toLocaleString()} - $${Math.round(maxSal).toLocaleString()}`
        : minSal > 0
          ? `$${Math.round(minSal).toLocaleString()}+`
          : 'Competitive (see listing)';
    const tags = Array.isArray(item.tags)
      ? item.tags.map((t: any) => clampStr(t, 40)).filter(Boolean).slice(0, 8)
      : [];
    const rawUrl = sanitizeHttpUrl(item.apply_url || item.url);
    return {
      id: `feed_remoteok_${item.id || idx}`,
      title,
      company: companyName,
      country: /worldwide|anywhere|global|^$/i.test(loc) ? 'Worldwide' : loc,
      city: /worldwide|anywhere|global|^$/i.test(loc) ? 'Remote (Worldwide)' : loc,
      workMode: 'Remote',
      contractType: 'Full-time',
      experienceLevel: /senior|lead|staff|principal|manager|director/i.test(title)
        ? 'Senior (5+ yrs)'
        : /junior|entry|intern/i.test(title)
          ? 'Junior'
          : 'Mid-level',
      degreeRequired: 'Relevant experience',
      salaryRange,
      salaryMinAnnualUsd: minSal > 0 ? minSal : undefined,
      languages: ['English'],
      skills: tags.length > 0 ? tags : ['Remote Collaboration'],
      publishedDate: String(item.date || new Date().toISOString()).slice(0, 10),
      sourceName: 'RemoteOK Public JSON API',
      sourceUrl: rawUrl,
      verificationStatus: 'Verified',
      verificationSummary: 'Live international remote job posting retrieved from the official RemoteOK public JSON feed.',
      description: stripHtml(item.description || '').slice(0, 650) || `${title} at ${companyName}.`,
      recruiterHint: `Hiring Team · ${companyName}`,
      visaSponsorship: /worldwide|anywhere/i.test(loc) ? 'Worldwide Remote' : `Region: ${loc}`,
    };
  });
}

function decodeXmlEntities(raw: string): string {
  return String(raw || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

async function fetchWeWorkRemotelyRss(): Promise<NormalizedFeedJob[]> {
  if (!isSourceEnabled('weworkremotely_rss')) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch('https://weworkremotely.com/remote-jobs.rss', {
      signal: controller.signal,
      headers: {
        Accept: 'application/rss+xml, application/xml, text/xml',
        'User-Agent': 'JOBFOUNDS-Engine/1.0 (+https://jobfounds.com)',
      },
    });
    if (!res.ok) {
      recordSourceCall('weworkremotely_rss', false, `HTTP ${res.status}`);
      return [];
    }
    const xml = (await res.text()).slice(0, 450_000);
    recordSourceCall('weworkremotely_rss', true);
    const items = Array.from(xml.matchAll(/<item>([\s\S]*?)<\/item>/gi));
    const jobs: NormalizedFeedJob[] = [];
    for (let i = 0; i < Math.min(items.length, 55); i++) {
      const block = items[i][1] || '';
      const readTag = (tag: string) => {
        const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
        return decodeXmlEntities(m?.[1] || '');
      };
      const rawTitle = readTag('title');
      const link = sanitizeHttpUrl(readTag('link'));
      if (!rawTitle || !link) continue;
      // WeWorkRemotely format: "Company Name: Job Title"
      const colonIdx = rawTitle.indexOf(':');
      const companyName = clampStr(colonIdx > 0 ? rawTitle.slice(0, colonIdx) : 'Employer', 120);
      const title = clampStr(colonIdx > 0 ? rawTitle.slice(colonIdx + 1) : rawTitle, 160);
      const region = clampStr(readTag('region'), 100) || 'Worldwide';
      const category = clampStr(readTag('category'), 80);
      const pubDateRaw = readTag('pubDate');
      const parsedDate = pubDateRaw && Number.isFinite(Date.parse(pubDateRaw))
        ? new Date(Date.parse(pubDateRaw)).toISOString().slice(0, 10)
        : new Date().toISOString().slice(0, 10);
      const desc = stripHtml(readTag('description')).slice(0, 600);
      const jobType = clampStr(readTag('type'), 40).toLowerCase();
      const contractType: NormalizedFeedJob['contractType'] = jobType.includes('contract')
        ? 'Contract'
        : jobType.includes('part')
          ? 'Part-time'
          : 'Full-time';

      jobs.push({
        id: `feed_wwr_${i}_${title.slice(0, 14).replace(/[^a-z0-9]/gi, '')}`,
        title,
        company: companyName,
        country: /anywhere|worldwide/i.test(region) ? 'Worldwide' : region,
        city: /anywhere|worldwide/i.test(region) ? 'Remote (Worldwide)' : region,
        workMode: 'Remote',
        contractType,
        experienceLevel: /senior|lead|staff|principal|manager|director/i.test(title) ? 'Senior' : 'Mid-level',
        degreeRequired: 'Relevant experience',
        salaryRange: 'See official listing',
        languages: ['English'],
        skills: category ? [category] : ['Remote'],
        publishedDate: parsedDate,
        sourceName: 'We Work Remotely Official RSS',
        sourceUrl: link,
        verificationStatus: 'Verified',
        verificationSummary: 'Live job opportunity retrieved directly from the official We Work Remotely RSS feed.',
        description: desc || `${title} at ${companyName}.`,
        recruiterHint: `Hiring Team · ${companyName}`,
        visaSponsorship: /anywhere|worldwide/i.test(region) ? 'Worldwide Remote' : `Region: ${region}`,
      });
    }
    return jobs;
  } catch (err) {
    recordSourceCall('weworkremotely_rss', false, err instanceof Error ? err.message : String(err));
    return [];
  } finally {
    clearTimeout(timer);
  }
}

interface MultiSectorAtsBoard {
  provider: 'smartrecruiters' | 'greenhouse' | 'recruitee' | 'workable' | 'ashby' | 'lever';
  slug: string;
  companyName: string;
  sectorTag: string;
  keywords: RegExp;
  directSubmitCapable?: boolean;
}

const MULTI_SECTOR_ATS_BOARDS: MultiSectorAtsBoard[] = [
  // Direct-Submit Verified Public ATS Boards (Recruitee & Workable — JOBFOUNDS submits directly with CV PDF!)
  {
    provider: 'recruitee',
    slug: 'bunq',
    companyName: 'bunq',
    sectorTag: 'Finance, Tech, Operations & Support',
    keywords: /financ|bank|compta|account|operat|support|client|legal|jurist|rh|hr|market|sales|commerc|dev|engin|ingenieur|data|product|design|manag|analyst/i,
    directSubmitCapable: true,
  },
  {
    provider: 'recruitee',
    slug: 'channable',
    companyName: 'Channable',
    sectorTag: 'E-commerce, Sales, Marketing & Tech',
    keywords: /sales|commerc|market|client|support|success|account|dev|engin|ingenieur|data|product|operat|financ|rh|hr|manag/i,
    directSubmitCapable: true,
  },
  {
    provider: 'workable',
    slug: 'epignosis',
    companyName: 'Epignosis',
    sectorTag: 'Education, EdTech, Sales & Engineering',
    keywords: /educat|teach|prof|enseign|format|sales|commerc|market|support|client|dev|engin|ingenieur|product|design|manag|financ|hr|rh/i,
    directSubmitCapable: true,
  },
  {
    provider: 'workable',
    slug: 'skroutz',
    companyName: 'Skroutz',
    sectorTag: 'Commerce, Logistics, Operations & Tech',
    keywords: /logist|supply|operat|commerc|sales|market|support|client|dev|engin|ingenieur|data|product|financ|manag/i,
    directSubmitCapable: true,
  },
  {
    provider: 'workable',
    slug: 'blueground',
    companyName: 'Blueground',
    sectorTag: 'Hospitality, Real Estate & Operations',
    keywords: /hotel|hospital|immobil|real estate|operat|client|guest|sales|commerc|financ|market|manag|admin|assist/i,
    directSubmitCapable: true,
  },
  // Verified Live France / Europe / Global Multi-Sector Official ATS Boards (Ashby & Lever)
  {
    provider: 'ashby',
    slug: 'pennylane',
    companyName: 'Pennylane',
    sectorTag: 'Accounting, Finance, Sales & Tech (France/Europe)',
    keywords: /compta|account|financ|audit|control|sales|commerc|market|client|support|rh|hr|legal|jurist|dev|engin|ingenieur|data|product|operat|admin|manag|projet|project/i,
  },
  {
    provider: 'ashby',
    slug: 'alan',
    companyName: 'Alan',
    sectorTag: 'Healthcare, Insurance, Care & Operations (France/Europe)',
    keywords: /sant|health|medic|care|assur|insur|client|support|sales|commerc|market|financ|legal|rh|hr|dev|engin|ingenieur|data|product|operat|manag/i,
  },
  {
    provider: 'ashby',
    slug: 'qonto',
    companyName: 'Qonto',
    sectorTag: 'Finance, Compliance, Operations & Tech (France/Europe)',
    keywords: /financ|compta|account|bank|complianc|risk|legal|jurist|client|support|sales|commerc|market|dev|engin|ingenieur|data|product|operat|rh|hr|manag/i,
  },
  {
    provider: 'ashby',
    slug: 'notion',
    companyName: 'Notion',
    sectorTag: 'Global SaaS, Sales, Operations, Finance & Engineering',
    keywords: /sales|commerc|market|operat|financ|legal|support|client|dev|engin|ingenieur|data|product|design|rh|hr|manag|educat/i,
  },
  {
    provider: 'lever',
    slug: 'blablacar',
    companyName: 'BlaBlaCar',
    sectorTag: 'Mobility, Operations, Marketing & Tech (France/Europe)',
    keywords: /mobilit|transport|logist|operat|market|sales|commerc|client|support|financ|dev|engin|ingenieur|data|product|manag/i,
  },
  // Agriculture & Food
  {
    provider: 'smartrecruiters',
    slug: 'SyngentaGroup',
    companyName: 'Syngenta Group',
    sectorTag: 'Agriculture & Food',
    keywords: /agri|agro|farm|crop|seed|plant|bio|food|chem|envir|rural|terrain|supply|field|soil|terre|elevage/i,
  },
  {
    provider: 'smartrecruiters',
    slug: 'LouisDreyfusCompany',
    companyName: 'Louis Dreyfus Company',
    sectorTag: 'Agriculture & Food',
    keywords: /agri|agro|food|commodit|grain|cotton|coffee|sugar|plant|operat|logisti|supply|financ|trade|farm/i,
  },
  {
    provider: 'greenhouse',
    slug: 'oneacrefund',
    companyName: 'One Acre Fund',
    sectorTag: 'Agriculture & NGO',
    keywords: /agri|agro|farm|rural|ong|ngo|organi|develop|humanit|program|field|africa|kenya|rwanda|social|grant/i,
  },
  // Healthcare & Medical
  {
    provider: 'greenhouse',
    slug: 'onemedical',
    companyName: 'One Medical',
    sectorTag: 'Healthcare & Medical',
    keywords: /sant|health|medic|doct|nurs|infirm|clinic|care|patient|pharma|therap|soin|hopit|assist/i,
  },
  {
    provider: 'smartrecruiters',
    slug: 'Eurofins',
    companyName: 'Eurofins',
    sectorTag: 'Healthcare & Science',
    keywords: /sant|health|lab|bio|chem|pharma|nurs|infirm|clinic|food|agro|scien|qualit|microbio|diagnost/i,
  },
  {
    provider: 'greenhouse',
    slug: 'mavenclinic',
    companyName: 'Maven Clinic',
    sectorTag: 'Healthcare & Medical',
    keywords: /sant|health|medic|nurs|infirm|clinic|care|patient|therap|psych|sage|midwif/i,
  },
  // Civil Engineering, Construction & Infrastructure
  {
    provider: 'smartrecruiters',
    slug: 'SGS',
    companyName: 'SGS',
    sectorTag: 'Civil Engineering & Inspection',
    keywords: /civil|btp|construc|infra|travaux|chantier|structur|geotech|inspect|qualit|agri|envir|mining|energ|engin|ingenieur/i,
  },
  {
    provider: 'smartrecruiters',
    slug: 'BoschGroup',
    companyName: 'Bosch',
    sectorTag: 'Engineering & Industry',
    keywords: /civil|mecan|mechan|electr|industr|manufact|mainten|engin|ingenieur|infra|energ|auto|qualit|logist|project|projet/i,
  },
  {
    provider: 'smartrecruiters',
    slug: 'Colliers',
    companyName: 'Colliers',
    sectorTag: 'Civil Engineering & Real Estate',
    keywords: /civil|construc|btp|archit|real estate|immobil|projet|project|infra|building|batiment|facilit|urban|valuat/i,
  },
  // Education & Teaching
  {
    provider: 'greenhouse',
    slug: 'achievementfirst',
    companyName: 'Achievement First',
    sectorTag: 'Education & Teaching',
    keywords: /prof|enseign|teach|educ|school|ecole|academ|math|scien|hist|lang|student|princip|direct|pedagog|format|tuteur|tutor/i,
  },
  {
    provider: 'greenhouse',
    slug: 'teachforall',
    companyName: 'Teach For All',
    sectorTag: 'Education & NGO',
    keywords: /prof|enseign|teach|educ|school|ecole|ong|ngo|organi|program|develop|lead|format|academ/i,
  },
  // NGO & International Organizations
  {
    provider: 'greenhouse',
    slug: 'givedirectly',
    companyName: 'GiveDirectly',
    sectorTag: 'NGO & International Organizations',
    keywords: /ong|ngo|organi|humanit|nonprofit|develop|program|coord|field|africa|social|grant|fund|donor|eval|m&e/i,
  },
  {
    provider: 'greenhouse',
    slug: 'humanrightswatch',
    companyName: 'Human Rights Watch',
    sectorTag: 'NGO & International Organizations',
    keywords: /ong|ngo|organi|humanit|right|droit|legal|jurist|avocat|advoc|research|cherch|polic|internat|program|coord/i,
  },
  {
    provider: 'greenhouse',
    slug: 'clintonfoundation',
    companyName: 'Clinton Foundation',
    sectorTag: 'NGO & International Organizations',
    keywords: /ong|ngo|organi|foundat|humanit|develop|sant|health|climat|agri|program|coord|caribbean|haiti|africa|grant/i,
  },
  {
    provider: 'greenhouse',
    slug: 'aclu',
    companyName: 'ACLU',
    sectorTag: 'Legal & Nonprofit',
    keywords: /droit|jurist|avocat|legal|law|attorney|counsel|ong|ngo|organi|nonprofit|advoc|polic|communi/i,
  },
  // Hospitality, Culinary & Facilities
  {
    provider: 'smartrecruiters',
    slug: 'Accor',
    companyName: 'Accor',
    sectorTag: 'Hospitality & Services',
    keywords: /hotel|hospital|recept|cuisin|chef|restaur|touris|event|accueil|client|financ|rh|hr|manag/i,
  },
  {
    provider: 'smartrecruiters',
    slug: 'Sodexo',
    companyName: 'Sodexo',
    sectorTag: 'Facilities, Food & Healthcare Services',
    keywords: /cuisin|chef|nutrit|food|facilit|mainten|hospital|hotel|sant|health|technic|operat|logist|manag/i,
  },
  // Construction Materials, Industry & Education
  {
    provider: 'smartrecruiters',
    slug: 'SaintGobain',
    companyName: 'Saint-Gobain',
    sectorTag: 'Construction, Industry & Materials',
    keywords: /civil|btp|construc|materi|industr|mecan|electr|ingenieur|engineer|supply|logist|financ|compta|sales|commerc/i,
  },
  {
    provider: 'greenhouse',
    slug: 'coursera',
    companyName: 'Coursera',
    sectorTag: 'Education & Learning',
    keywords: /educat|teach|prof|enseign|format|academ|universit|pedagog|content|program|sales|operat/i,
  },
  {
    provider: 'greenhouse',
    slug: 'khanacademy',
    companyName: 'Khan Academy',
    sectorTag: 'Education & Nonprofit',
    keywords: /educat|teach|prof|enseign|format|academ|school|ecole|ong|ngo|nonprofit|content|curricul/i,
  },
  {
    provider: 'smartrecruiters',
    slug: 'Eurofins',
    companyName: 'Eurofins',
    sectorTag: 'Healthcare, Laboratory, Food & Environment',
    keywords: /sant|health|med|biolog|lab|laborat|pharma|chim|chem|agri|agro|food|aliment|environ|qualit|technic|ingenieur|engineer|scien/i,
  },
  {
    provider: 'smartrecruiters',
    slug: 'BoschGroup',
    companyName: 'Bosch',
    sectorTag: 'Engineering, Construction Systems, Energy & Industry',
    keywords: /ingenieur|engineer|civil|mecan|electr|industr|energ|btp|construc|facilit|logist|supply|financ|compta|rh|hr|project|projet|manag|mainten/i,
  },
  {
    provider: 'greenhouse',
    slug: 'oneacrefund',
    companyName: 'One Acre Fund',
    sectorTag: 'Agriculture, Agronomy & International NGO',
    keywords: /agri|agronom|farm|crop|soil|rural|ong|ngo|organi|humanit|develop|program|coord|field|africa|supply|logist|financ/i,
  },
  {
    provider: 'greenhouse',
    slug: 'duolingo',
    companyName: 'Duolingo',
    sectorTag: 'Education & Linguistics',
    keywords: /educat|teach|prof|enseign|format|linguist|lang|curricul|pedagog|academ|design|product/i,
  },
  {
    provider: 'greenhouse',
    slug: 'zocdoc',
    companyName: 'Zocdoc',
    sectorTag: 'Healthcare & Medical Services',
    keywords: /sant|health|medic|clinic|patient|doctor|nurse|infirm|hospital|care|sales|operat/i,
  },
  {
    provider: 'greenhouse',
    slug: 'wikimedia',
    companyName: 'Wikimedia Foundation',
    sectorTag: 'Education, Research & International NGO',
    keywords: /ong|ngo|organi|nonprofit|educat|research|cherch|legal|droit|jurist|polic|communi|program|grant/i,
  },
  {
    provider: 'smartrecruiters',
    slug: 'Equinox',
    companyName: 'Equinox',
    sectorTag: 'Health, Wellness & Hospitality',
    keywords: /health|sant|well|coach|train|sport|hotel|hospital|recept|manag|sales|operat/i,
  },
];

function translateQueryForEnglishFeeds(rawQuery: string): string {
  const clean = stripAccents(rawQuery || '').trim();
  if (!clean) return '';
  const phraseMap: Array<[RegExp, string]> = [
    [/ingenieur\s+civil|genie\s+civil|conducteur\s+de\s+travaux|\bbtp\b/i, 'civil engineer'],
    [/developpeur\s+web|developpeur\s+fullstack|developpeur\s+logiciel/i, 'software developer'],
    [/chef\s+de\s+projet|gestionnaire\s+de\s+projet/i, 'project manager'],
    [/assistant\s+administratif|assistante\s+administrative/i, 'administrative assistant'],
    [/ressources\s+humaines/i, 'human resources'],
    [/service\s+client|support\s+client|charge\s+de\s+clientele/i, 'customer support'],
    [/responsable\s+marketing|charge\s+de\s+marketing/i, 'marketing'],
    [/responsable\s+commercial|charge\s+d.?affaires/i, 'sales'],
    [/controleur\s+de\s+gestion/i, 'financial controller'],
    [/data\s+scientist|scientifique\s+des\s+donnees/i, 'data scientist'],
    [/analyste\s+de\s+donnees/i, 'data analyst'],
    [/developpeur|programmeur/i, 'developer'],
    [/ingenieur/i, 'engineer'],
    [/agronom|agricult|agricole|agroaliment/i, 'agriculture'],
    [/infirmier|infirmiere|aide\s+soignant|soignant/i, 'nurse'],
    [/medecin|docteur/i, 'physician'],
    [/pharmacien/i, 'pharmacist'],
    [/professeur|enseignant|instituteur|formateur/i, 'teacher'],
    [/organisation|humanitaire|\bong\b/i, 'program'],
    [/cuisinier/i, 'chef'],
    [/hotellerie|receptionniste/i, 'hotel'],
    [/juriste|avocat/i, 'legal'],
    [/comptable|comptabilite/i, 'accountant'],
    [/commercial|vendeur|vente/i, 'sales'],
    [/architecte/i, 'architect'],
    [/mecanique|mecanicien/i, 'mechanical'],
    [/electrique|electricien/i, 'electrical'],
    [/logistique|approvisionnement/i, 'logistics'],
    [/technicien/i, 'technician'],
    [/chauffeur|livreur/i, 'driver'],
    [/secretaire|administratif/i, 'administrative'],
    [/recruteur|\brh\b/i, 'recruiter'],
    [/financier|finance/i, 'finance'],
    [/analyste/i, 'analyst'],
    [/gestionnaire|responsable/i, 'manager'],
    [/securite|cybersecurite/i, 'security'],
    [/biologiste|laboratoire/i, 'laboratory'],
    [/sante|medical/i, 'healthcare'],
  ];
  for (const [rx, en] of phraseMap) {
    if (rx.test(clean)) return en;
  }
  return clean.split(/\s+/).slice(0, 3).join(' ');
}

function mapQueryForGlobalAts(rawQuery: string): string {
  const en = translateQueryForEnglishFeeds(rawQuery);
  return en.split(/\s+/)[0] || en;
}

const ISO2_COUNTRY_NAMES: Record<string, string> = {
  fr: 'France',
  us: 'United States',
  ca: 'Canada',
  gb: 'United Kingdom',
  uk: 'United Kingdom',
  ch: 'Switzerland',
  de: 'Germany',
  es: 'Spain',
  it: 'Italy',
  be: 'Belgium',
  nl: 'Netherlands',
  pt: 'Portugal',
  ie: 'Ireland',
  lu: 'Luxembourg',
  at: 'Austria',
  pl: 'Poland',
  se: 'Sweden',
  dk: 'Denmark',
  no: 'Norway',
  fi: 'Finland',
  br: 'Brazil',
  mx: 'Mexico',
  co: 'Colombia',
  ar: 'Argentina',
  cl: 'Chile',
  pe: 'Peru',
  ht: 'Haiti',
  do: 'Dominican Republic',
  jm: 'Jamaica',
  gp: 'Guadeloupe',
  mq: 'Martinique',
  sn: 'Senegal',
  ci: 'Ivory Coast',
  ma: 'Morocco',
  tn: 'Tunisia',
  dz: 'Algeria',
  cm: 'Cameroon',
  ke: 'Kenya',
  za: 'South Africa',
  ng: 'Nigeria',
  gh: 'Ghana',
  rw: 'Rwanda',
  ug: 'Uganda',
  tz: 'Tanzania',
  au: 'Australia',
  nz: 'New Zealand',
  sg: 'Singapore',
  in: 'India',
  jp: 'Japan',
  ae: 'United Arab Emirates',
  sa: 'Saudi Arabia',
  qa: 'Qatar',
};

async function fetchSmartRecruitersLiveBoard(
  board: MultiSectorAtsBoard,
  srQuery: string,
  limit = 16
): Promise<NormalizedFeedJob[]> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (srQuery) params.set('q', srQuery);
  const data = await fetchJsonWithTimeout(
    `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(board.slug)}/postings?${params.toString()}`,
    4500
  );
  const items: any[] = Array.isArray(data?.content) ? data.content : [];
  return items
    .map((item, idx): NormalizedFeedJob | null => {
      const title = clampStr(item?.name, 160);
      const id = String(item?.id || idx);
      const url = sanitizeHttpUrl(
        `https://jobs.smartrecruiters.com/${board.slug}/${id}`
      );
      if (!title || !url) return null;
      const city = clampStr(item?.location?.city || item?.location?.region || 'International', 80);
      const countryCode = clampStr(item?.location?.country || '', 40).toLowerCase();
      const countryName = ISO2_COUNTRY_NAMES[countryCode] || (countryCode ? countryCode.toUpperCase() : 'International');
      const isRemote = Boolean(item?.location?.remote);
      const workMode: NormalizedFeedJob['workMode'] = isRemote
        ? 'Remote'
        : /hybrid/i.test(`${title} ${item?.location?.region || ''}`)
          ? 'Hybrid'
          : 'On-site';
      const dept = clampStr(item?.department?.label || board.sectorTag, 80);
      const published = typeof item?.releasedDate === 'string' && item.releasedDate.length >= 10
        ? item.releasedDate.slice(0, 10)
        : new Date().toISOString().slice(0, 10);
      return {
        id: `feed_sr_${board.slug.toLowerCase()}_${id}`,
        title,
        company: board.companyName,
        country: countryName,
        city: isRemote ? `Remote (${city})` : city,
        workMode,
        contractType: /intern|stage/i.test(title)
          ? 'Internship'
          : /contract|cdd|temp/i.test(title)
            ? 'Contract'
            : /part[- ]?time/i.test(title)
              ? 'Part-time'
              : 'Full-time',
        experienceLevel: /senior|lead|director|head|principal|manager/i.test(title)
          ? 'Senior'
          : /intern|junior|entry|graduate|assistant/i.test(title)
            ? 'Junior'
            : 'Mid-level',
        degreeRequired: 'See official listing',
        salaryRange: 'See official listing',
        languages: ['fr', 'be', 'ch', 'ca', 'ht', 'sn', 'ci', 'ma', 'tn', 'cm', 'lu', 'gp', 'mq'].includes(countryCode)
          ? ['French', 'English']
          : ['English'],
        skills: [dept, board.sectorTag].filter(Boolean),
        publishedDate: published,
        sourceName: `Official ATS · ${board.companyName}`,
        sourceUrl: url,
        verificationStatus: 'Verified',
        verificationSummary: `Live official job retrieved directly from ${board.companyName} SmartRecruiters portal.`,
        description: `${title} — ${dept} at ${board.companyName} (${city}, ${countryName}).`,
        recruiterHint: `Official Careers · ${board.companyName}`,
        visaSponsorship: 'See official listing',
      };
    })
    .filter((x): x is NormalizedFeedJob => Boolean(x));
}

async function fetchGreenhouseLiveBoard(
  board: MultiSectorAtsBoard,
  limit = 25
): Promise<NormalizedFeedJob[]> {
  const data = await fetchJsonWithTimeout(
    `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board.slug)}/jobs`,
    4500
  );
  const items: any[] = Array.isArray(data?.jobs) ? data.jobs : [];
  return items
    .slice(0, limit)
    .map((item, idx): NormalizedFeedJob | null => {
      const title = clampStr(item?.title, 160);
      const url = sanitizeHttpUrl(item?.absolute_url);
      if (!title || !url) return null;
      const loc = clampStr(item?.location?.name || 'International', 100);
      const workMode: NormalizedFeedJob['workMode'] = /remote|anywhere|worldwide/i.test(loc)
        ? 'Remote'
        : /hybrid/i.test(loc)
          ? 'Hybrid'
          : 'On-site';
      const published = typeof item?.updated_at === 'string' && item.updated_at.length >= 10
        ? item.updated_at.slice(0, 10)
        : new Date().toISOString().slice(0, 10);
      return {
        id: `feed_gh_${board.slug}_${item?.id || idx}`,
        title,
        company: board.companyName,
        country: /remote|worldwide/i.test(loc) ? 'Worldwide' : loc,
        city: loc,
        workMode,
        contractType: /intern|fellow/i.test(title)
          ? 'Internship'
          : /contract|consult/i.test(title)
            ? 'Contract'
            : /part[- ]?time/i.test(title)
              ? 'Part-time'
              : 'Full-time',
        experienceLevel: /senior|lead|director|head|principal|manager|chief/i.test(title)
          ? 'Senior'
          : /intern|junior|entry|associate|assistant/i.test(title)
            ? 'Junior'
            : 'Mid-level',
        degreeRequired: 'See official listing',
        salaryRange: 'See official listing',
        languages: /france|paris|geneva|gen[eè]ve|montreal|haiti|senegal|dakar|abidjan/i.test(loc)
          ? ['French', 'English']
          : ['English'],
        skills: [board.sectorTag],
        publishedDate: published,
        sourceName: `Official ATS · ${board.companyName}`,
        sourceUrl: url,
        verificationStatus: 'Verified',
        verificationSummary: `Live official job retrieved directly from ${board.companyName} Greenhouse portal.`,
        description: `${title} — ${board.sectorTag} at ${board.companyName} (${loc}).`,
        recruiterHint: `Official Careers · ${board.companyName}`,
        visaSponsorship: 'See official listing',
      };
    })
    .filter((x): x is NormalizedFeedJob => Boolean(x));
}

async function fetchRecruiteeLiveBoard(
  board: MultiSectorAtsBoard,
  limit = 30
): Promise<NormalizedFeedJob[]> {
  const data = await fetchJsonWithTimeout(
    `https://${encodeURIComponent(board.slug)}.recruitee.com/api/offers/`,
    4500
  );
  const items: any[] = Array.isArray(data?.offers) ? data.offers : [];
  return items
    .slice(0, limit)
    .map((item, idx): NormalizedFeedJob | null => {
      const title = clampStr(item?.title, 160);
      const canonicalRecruiteeUrl = item?.slug
        ? `https://${encodeURIComponent(board.slug)}.recruitee.com/o/${encodeURIComponent(String(item.slug))}`
        : '';
      const url = sanitizeHttpUrl(canonicalRecruiteeUrl || item?.careers_apply_url || item?.careers_url);
      if (!title || !url) return null;
      const city = clampStr(item?.city || item?.location || 'Europe', 80);
      const country = clampStr(item?.country || 'Europe', 80);
      const isRemote = Boolean(item?.remote);
      const isHybrid = Boolean(item?.hybrid);
      const workMode: NormalizedFeedJob['workMode'] = isRemote
        ? 'Remote'
        : isHybrid
          ? 'Hybrid'
          : 'On-site';
      const dept = clampStr(item?.department || board.sectorTag, 80);
      const published =
        typeof item?.published_at === 'string' && item.published_at.length >= 10
          ? item.published_at.slice(0, 10)
          : new Date().toISOString().slice(0, 10);
      return {
        id: `feed_recruitee_${board.slug}_${item?.id || idx}`,
        title,
        company: board.companyName,
        country: isRemote && !country ? 'Worldwide' : country,
        city: isRemote ? `Remote (${city})` : city,
        workMode,
        contractType: /intern|stage/i.test(title)
          ? 'Internship'
          : /part[- ]?time/i.test(String(item?.employment_type_code || ''))
            ? 'Part-time'
            : 'Full-time',
        experienceLevel: /senior|lead|director|head|principal|manager/i.test(title)
          ? 'Senior'
          : /intern|junior|entry|graduate/i.test(title)
            ? 'Junior'
            : 'Mid-level',
        degreeRequired: 'See official listing',
        salaryRange: 'See official listing',
        languages: /france|belgium|switzerland|canada/i.test(`${country} ${city}`)
          ? ['French', 'English']
          : ['English'],
        skills: [dept, board.sectorTag].filter(Boolean),
        publishedDate: published,
        sourceName: `Direct ATS (Recruitee) · ${board.companyName}`,
        sourceUrl: url,
        verificationStatus: 'Verified',
        verificationSummary: `Live official job on ${board.companyName} Recruitee portal (supports direct JOBFOUNDS submission).`,
        description: stripHtml(item?.description || '').slice(0, 600) || `${title} — ${dept} at ${board.companyName} (${city}, ${country}).`,
        recruiterHint: `Official Careers · ${board.companyName}`,
        visaSponsorship: 'See official listing',
      };
    })
    .filter((x): x is NormalizedFeedJob => Boolean(x));
}

async function fetchWorkableLiveBoard(
  board: MultiSectorAtsBoard,
  limit = 30
): Promise<NormalizedFeedJob[]> {
  const data = await fetchJsonWithTimeout(
    `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(board.slug)}`,
    4500
  );
  const items: any[] = Array.isArray(data?.jobs) ? data.jobs : [];
  return items
    .slice(0, limit)
    .map((item, idx): NormalizedFeedJob | null => {
      const title = clampStr(item?.title, 160);
      const url = sanitizeHttpUrl(
        item?.application_url || item?.url || (item?.shortcode ? `https://apply.workable.com/${board.slug}/j/${item.shortcode}/` : '')
      );
      if (!title || !url) return null;
      const city = clampStr(item?.city || 'International', 80);
      const country = clampStr(item?.country || 'Europe', 80);
      const isRemote = Boolean(item?.telecommuting);
      const workMode: NormalizedFeedJob['workMode'] = isRemote
        ? 'Remote'
        : /hybrid/i.test(`${title} ${city}`)
          ? 'Hybrid'
          : 'On-site';
      const dept = clampStr(item?.department || board.sectorTag, 80);
      const published =
        typeof item?.published_on === 'string' && item.published_on.length >= 10
          ? item.published_on.slice(0, 10)
          : new Date().toISOString().slice(0, 10);
      return {
        id: `feed_workable_${board.slug}_${item?.shortcode || idx}`,
        title,
        company: board.companyName,
        country: isRemote && !country ? 'Worldwide' : country,
        city: isRemote ? `Remote (${city})` : city,
        workMode,
        contractType: /intern|stage/i.test(title) ? 'Internship' : 'Full-time',
        experienceLevel: /senior|lead|director|head|principal|manager/i.test(title)
          ? 'Senior'
          : /intern|junior|entry/i.test(title)
            ? 'Junior'
            : 'Mid-level',
        degreeRequired: 'See official listing',
        salaryRange: 'See official listing',
        languages: /france|belgium|switzerland|canada/i.test(`${country} ${city}`)
          ? ['French', 'English']
          : ['English'],
        skills: [dept, board.sectorTag].filter(Boolean),
        publishedDate: published,
        sourceName: `Direct ATS (Workable) · ${board.companyName}`,
        sourceUrl: url,
        verificationStatus: 'Verified',
        verificationSummary: `Live official job on ${board.companyName} Workable portal (supports direct JOBFOUNDS submission).`,
        description: `${title} — ${dept} at ${board.companyName} (${city}, ${country}).`,
        recruiterHint: `Official Careers · ${board.companyName}`,
        visaSponsorship: 'See official listing',
      };
    })
    .filter((x): x is NormalizedFeedJob => Boolean(x));
}

async function fetchAshbyLiveBoard(
  board: MultiSectorAtsBoard,
  limit = 60
): Promise<NormalizedFeedJob[]> {
  const data = await fetchJsonWithTimeout(
    `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board.slug)}`,
    4500
  );
  const items: any[] = Array.isArray(data?.jobs) ? data.jobs : [];
  return items
    .slice(0, limit)
    .map((item, idx): NormalizedFeedJob | null => {
      const title = clampStr(item?.title, 160);
      const url = sanitizeHttpUrl(item?.applyUrl || item?.jobUrl);
      if (!title || !url) return null;
      const loc = clampStr(item?.location || 'International', 100);
      const isRemote = Boolean(item?.isRemote) || /remote|worldwide|anywhere/i.test(loc);
      const workMode: NormalizedFeedJob['workMode'] = isRemote
        ? 'Remote'
        : /hybrid/i.test(String(item?.workplaceType || loc))
          ? 'Hybrid'
          : 'On-site';
      const dept = clampStr(item?.department || item?.team || board.sectorTag, 80);
      const published =
        typeof item?.publishedAt === 'string' && item.publishedAt.length >= 10
          ? item.publishedAt.slice(0, 10)
          : new Date().toISOString().slice(0, 10);
      const country = /paris|france|lyon|nantes|bordeaux|lille/i.test(loc)
        ? 'France'
        : /london|uk|united kingdom/i.test(loc)
          ? 'United Kingdom'
          : /berlin|munich|germany/i.test(loc)
            ? 'Germany'
            : /barcelona|madrid|spain/i.test(loc)
              ? 'Spain'
              : /milan|italy/i.test(loc)
                ? 'Italy'
                : /canada|toronto|montreal/i.test(loc)
                  ? 'Canada'
                  : /remote|worldwide|anywhere/i.test(loc)
                    ? 'Worldwide'
                    : loc;
      return {
        id: `feed_ashby_${board.slug}_${item?.id || idx}`,
        title,
        company: board.companyName,
        country,
        city: loc,
        workMode,
        contractType: /intern|stage/i.test(title)
          ? 'Internship'
          : /contract/i.test(String(item?.employmentType || ''))
            ? 'Contract'
            : 'Full-time',
        experienceLevel: /senior|lead|director|head|principal|manager/i.test(title)
          ? 'Senior'
          : /intern|junior|entry|graduate/i.test(title)
            ? 'Junior'
            : 'Mid-level',
        degreeRequired: 'See official listing',
        salaryRange: 'See official listing',
        languages: /france|paris|belgium|switzerland|canada/i.test(`${country} ${loc}`)
          ? ['French', 'English']
          : ['English'],
        skills: [dept, board.sectorTag].filter(Boolean),
        publishedDate: published,
        sourceName: `Official ATS · ${board.companyName}`,
        sourceUrl: url,
        verificationStatus: 'Verified',
        verificationSummary: `Live official job retrieved directly from ${board.companyName} Ashby careers portal.`,
        description: stripHtml(item?.descriptionPlain || item?.descriptionHtml || '').slice(0, 600) || `${title} — ${dept} at ${board.companyName} (${loc}).`,
        recruiterHint: `Official Careers · ${board.companyName}`,
        visaSponsorship: 'See official listing',
      };
    })
    .filter((x): x is NormalizedFeedJob => Boolean(x));
}

async function fetchLeverLiveBoard(
  board: MultiSectorAtsBoard,
  limit = 35
): Promise<NormalizedFeedJob[]> {
  const data = await fetchJsonWithTimeout(
    `https://api.lever.co/v0/postings/${encodeURIComponent(board.slug)}?mode=json&limit=${limit}`,
    4500
  );
  const items: any[] = Array.isArray(data) ? data : [];
  return items
    .slice(0, limit)
    .map((item, idx): NormalizedFeedJob | null => {
      const title = clampStr(item?.text, 160);
      const url = sanitizeHttpUrl(item?.applyUrl || item?.hostedUrl);
      if (!title || !url) return null;
      const loc = clampStr(item?.categories?.location || 'Europe', 100);
      const dept = clampStr(item?.categories?.department || item?.categories?.team || board.sectorTag, 80);
      const isRemote = /remote/i.test(`${loc} ${item?.workplaceType || ''}`);
      const workMode: NormalizedFeedJob['workMode'] = isRemote
        ? 'Remote'
        : /hybrid/i.test(String(item?.workplaceType || loc))
          ? 'Hybrid'
          : 'On-site';
      const country = /paris|france|lyon/i.test(loc)
        ? 'France'
        : /spain|madrid/i.test(loc)
          ? 'Spain'
          : /germany|berlin/i.test(loc)
            ? 'Germany'
            : /remote|worldwide/i.test(loc)
              ? 'Worldwide'
              : loc;
      const published =
        typeof item?.createdAt === 'number'
          ? new Date(item.createdAt).toISOString().slice(0, 10)
          : new Date().toISOString().slice(0, 10);
      return {
        id: `feed_lever_${board.slug}_${item?.id || idx}`,
        title,
        company: board.companyName,
        country,
        city: loc,
        workMode,
        contractType: /intern|stage/i.test(title) ? 'Internship' : 'Full-time',
        experienceLevel: /senior|lead|director|head|manager/i.test(title) ? 'Senior' : 'Mid-level',
        degreeRequired: 'See official listing',
        salaryRange: 'See official listing',
        languages: /france|paris/i.test(loc) ? ['French', 'English'] : ['English'],
        skills: [dept, board.sectorTag].filter(Boolean),
        publishedDate: published,
        sourceName: `Official ATS · ${board.companyName}`,
        sourceUrl: url,
        verificationStatus: 'Verified',
        verificationSummary: `Live official job retrieved directly from ${board.companyName} Lever careers portal.`,
        description: stripHtml(item?.descriptionPlain || '').slice(0, 600) || `${title} — ${dept} at ${board.companyName} (${loc}).`,
        recruiterHint: `Official Careers · ${board.companyName}`,
        visaSponsorship: 'See official listing',
      };
    })
    .filter((x): x is NormalizedFeedJob => Boolean(x));
}

async function fetchMultiSectorLiveAtsJobs(queryText: string): Promise<NormalizedFeedJob[]> {
  const cleanQ = stripAccents(queryText || '').trim();
  const enQ = translateQueryForEnglishFeeds(cleanQ);
  const combinedQ = `${cleanQ} ${enQ}`.trim();

  const directCapableBoards = MULTI_SECTOR_ATS_BOARDS.filter((b) => b.directSubmitCapable);
  const matchedBoards = combinedQ
    ? MULTI_SECTOR_ATS_BOARDS.filter((b) => b.keywords.test(combinedQ))
    : MULTI_SECTOR_ATS_BOARDS.slice(0, 12);

  // Deduplicate selected boards by provider+slug and ALWAYS include direct-submit Recruitee/Workable + major multi-sector boards
  const uniqueSelected: MultiSectorAtsBoard[] = [];
  const seenKey = new Set<string>();
  const addBoard = (b: MultiSectorAtsBoard) => {
    const k = `${b.provider}:${b.slug.toLowerCase()}`;
    if (seenKey.has(k)) return;
    seenKey.add(k);
    uniqueSelected.push(b);
  };

  for (const b of matchedBoards.filter((x) => x.directSubmitCapable)) addBoard(b);
  for (const b of directCapableBoards.slice(0, 3)) addBoard(b);
  for (const b of matchedBoards) {
    if (uniqueSelected.length >= 12) break;
    addBoard(b);
  }
  if (uniqueSelected.length < 10) {
    for (const b of MULTI_SECTOR_ATS_BOARDS.filter((x) => x.provider === 'ashby' || x.provider === 'smartrecruiters')) {
      if (uniqueSelected.length >= 12) break;
      addBoard(b);
    }
  }

  const srQuery = mapQueryForGlobalAts(cleanQ);
  const results = await Promise.allSettled(
    uniqueSelected.map((board) => {
      if (board.provider === 'recruitee') {
        return withProviderFeedCache(`recruitee_live::${board.slug}`, () => fetchRecruiteeLiveBoard(board, 35));
      }
      if (board.provider === 'workable') {
        return withProviderFeedCache(`workable_live::${board.slug}`, () => fetchWorkableLiveBoard(board, 35));
      }
      if (board.provider === 'ashby') {
        return withProviderFeedCache(`ashby_live::${board.slug}`, () => fetchAshbyLiveBoard(board, 65));
      }
      if (board.provider === 'lever') {
        return withProviderFeedCache(`lever_live::${board.slug}`, () => fetchLeverLiveBoard(board, 35));
      }
      if (board.provider === 'smartrecruiters') {
        return withProviderFeedCache(`sr_live::${board.slug}::${srQuery || 'all'}`, () =>
          fetchSmartRecruitersLiveBoard(board, srQuery, 20)
        );
      }
      return withProviderFeedCache(`gh_live::${board.slug}`, () => fetchGreenhouseLiveBoard(board, 45));
    })
  );

  const out: NormalizedFeedJob[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled' && r.value.length > 0) {
      out.push(...r.value);
    }
  }
  return out;
}

const GROUNDED_WEB_CACHE_TTL_MS = 15 * 60_000;
const groundedWebJobsCache = new Map<string, { jobs: NormalizedFeedJob[]; fetchedAt: number }>();

async function fetchGroundedMultiSectorWebJobs(
  queryText: string,
  countryTokens: string[],
  cityText: string
): Promise<NormalizedFeedJob[]> {
  const apiKey = readFeedEnv('GEMINI_API_KEY');
  if (!apiKey) return [];
  if (!queryText && countryTokens.length === 0 && !cityText) return [];
  const budget = getDailyAiUsageSummary();
  if (!budget.withinBudget) return [];

  const cacheKey = `${queryText.toLowerCase()}::${countryTokens.join(',').toLowerCase()}::${cityText.toLowerCase()}`;
  const cached = groundedWebJobsCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < GROUNDED_WEB_CACHE_TTL_MS) {
    return cached.jobs;
  }

  const startedAt = Date.now();
  const targetRole = queryText || 'Emploi / Offre active';
  const targetGeo = [cityText, ...countryTokens].filter(Boolean).join(', ') || 'International';

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const prompt = `Search the live web using Google Search to find 6 to 10 REAL, CURRENTLY OPEN job postings matching:
Role / Field: ${targetRole}
Location / Country: ${targetGeo}

RULES:
1. Return ONLY real, currently active job postings found verbatim in live Google Search results from real employer career pages, hospitals, universities, schools, NGOs, UN agencies, ReliefWeb, government portals, agricultural/engineering firms, or legitimate job boards.
2. NEVER fabricate any job title, company, or URL. Every URL must be a real public https:// URL returned by search.
3. Return ONLY valid JSON (no markdown fences):
{
  "jobs": [
    {
      "title": "Exact job title",
      "company": "Exact employer or organization name",
      "country": "Country name",
      "city": "City or Remote",
      "workMode": "Remote | Hybrid | On-site",
      "contractType": "Full-time | Part-time | Contract | Internship | Freelance",
      "sourceName": "Name of official site or portal",
      "sourceUrl": "https://...",
      "skills": ["Skill 1", "Skill 2"],
      "description": "Concise 1-2 sentence factual summary"
    }
  ]
}`;

    let response: any = null;
    let usedModel = FEED_GEMINI_MODEL;
    for (const candidateModel of [FEED_GEMINI_MODEL, 'gemini-3.1-flash-lite']) {
      try {
        response = await ai.models.generateContent({
          model: candidateModel,
          contents: prompt,
          config: { tools: [{ googleSearch: {} }] },
        });
        usedModel = candidateModel;
        break;
      } catch {
        response = null;
      }
    }
    if (!response) return [];

    const rawText = (response.text || '').trim();
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    const parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : null;
    const rawItems: any[] = Array.isArray(parsed?.jobs) ? parsed.jobs : [];

    logAiUsage({
      uid: 'system_job_feed',
      endpoint: 'job_feeds:grounded_web_discovery',
      model: usedModel,
      promptTokens: 700,
      outputTokens: 650,
      status: 'ok',
      latencyMs: Date.now() - startedAt,
    });

    const today = new Date().toISOString().slice(0, 10);
    const jobs: NormalizedFeedJob[] = [];
    for (let i = 0; i < Math.min(rawItems.length, 12); i++) {
      const item = rawItems[i];
      const title = clampStr(item?.title, 160);
      const company = clampStr(item?.company, 120);
      const url = sanitizeHttpUrl(item?.sourceUrl);
      if (!title || !company || !url || !isSafePublicHttpUrl(url)) continue;
      if (detectScamRedFlags(`${title} ${item?.description || ''}`).length > 0) continue;
      const rawMode = String(item?.workMode || 'On-site');
      const workMode: NormalizedFeedJob['workMode'] =
        rawMode === 'Remote' || rawMode === 'Hybrid' ? rawMode : 'On-site';
      const rawContract = String(item?.contractType || 'Full-time');
      const contractType: NormalizedFeedJob['contractType'] =
        rawContract === 'Part-time' ||
        rawContract === 'Contract' ||
        rawContract === 'Internship' ||
        rawContract === 'Freelance'
          ? rawContract
          : 'Full-time';
      const country = clampStr(item?.country || countryTokens[0] || 'International', 80);
      const city = clampStr(item?.city || country, 80);
      jobs.push({
        id: `feed_web_${Date.now().toString(36)}_${i}`,
        title,
        company,
        country,
        city,
        workMode,
        contractType,
        experienceLevel: /senior|lead|director|chef|responsable|principal/i.test(title)
          ? 'Senior'
          : /junior|stage|intern|assistant/i.test(title)
            ? 'Junior'
            : 'Mid-level',
        degreeRequired: 'Voir offre officielle',
        salaryRange: 'Voir offre officielle',
        languages: /haiti|france|canada|quebec|montreal|suisse|belgique|senegal|maroc|cote|cameroun/i.test(
          `${country} ${city} ${title}`
        )
          ? ['French', 'English']
          : ['English'],
        skills: Array.isArray(item?.skills)
          ? item.skills.map((s: any) => clampStr(s, 50)).filter(Boolean).slice(0, 6)
          : [targetRole],
        publishedDate: today,
        sourceName: clampStr(item?.sourceName || 'Live Web Career Search', 90),
        sourceUrl: url,
        verificationStatus: 'Partially Verified',
        verificationSummary: 'Live job opportunity retrieved directly from public employer/portal web search.',
        description: clampStr(item?.description || `${title} — ${company} (${city}, ${country}).`, 600),
        recruiterHint: `Careers · ${company}`,
        visaSponsorship: 'Voir offre officielle',
      });
    }

    if (groundedWebJobsCache.size > 60) {
      const oldest = groundedWebJobsCache.keys().next().value;
      if (oldest) groundedWebJobsCache.delete(oldest);
    }
    groundedWebJobsCache.set(cacheKey, { jobs, fetchedAt: Date.now() });
    return jobs;
  } catch {
    return [];
  }
}

export async function fetchAggregatedLiveJobFeeds(filters: {
  query?: string;
  country?: string;
  city?: string;
  workMode?: string;
  contractType?: string;
  excludedCompanies?: string[];
}): Promise<{ jobs: NormalizedFeedJob[]; activeProviders: string[]; filteredOutCount: number }> {
  const q = clampStr(filters.query, 120).toLowerCase();
  const ctryTokens = clampStr(filters.country, 120)
    .toLowerCase()
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const cty = clampStr(filters.city, 80).toLowerCase();
  const mode = clampStr(filters.workMode, 30);
  const contract = clampStr(filters.contractType, 30);
  const excludedTokens = (Array.isArray(filters.excludedCompanies) ? filters.excludedCompanies : [])
    .map((x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter((x) => x.length >= 2);

  const verifiedAts = loadVerifiedAtsJobsFromDb();
  const jobicyGeoKey = mapCountryToJobicyGeo(ctryTokens) || 'global';
  const adzunaKey = mapCountryToAdzunaCode(ctryTokens);
  const [
    multiSectorAts,
    arbeitnow,
    remotive,
    muse,
    jobicy,
    himalayas,
    workingNomads,
    remoteOk,
    wwrRss,
    reliefweb,
    adzuna,
    jooble,
  ] = await Promise.all([
    withProviderFeedCache(`multisector_ats::${q || 'balanced'}`, () => fetchMultiSectorLiveAtsJobs(q)),
    withProviderFeedCache('arbeitnow::all', () => fetchArbeitnowJobs()),
    withProviderFeedCache(`remotive::${q || 'all'}`, () => fetchRemotiveJobs(q)),
    withProviderFeedCache(`themuse::${ctryTokens[0] || 'global'}`, () => fetchMuseJobs(ctryTokens)),
    withProviderFeedCache(`jobicy::${jobicyGeoKey}::${q || 'all'}`, () => fetchJobicyJobs(q, ctryTokens)),
    withProviderFeedCache(`himalayas::${q || 'all'}`, () => fetchHimalayasJobs(q)),
    withProviderFeedCache(`workingnomads::${q || 'all'}`, () => fetchWorkingNomadsJobs(q)),
    withProviderFeedCache('remoteok::all', () => fetchRemoteOkJobs()),
    withProviderFeedCache('weworkremotely::rss', () => fetchWeWorkRemotelyRss()),
    withProviderFeedCache(`reliefweb::${ctryTokens[0] || 'all'}::${q || 'all'}`, () =>
      fetchReliefWebJobs(q, ctryTokens)
    ),
    withProviderFeedCache(`adzuna::${adzunaKey}::${q || 'all'}`, () => fetchAdzunaJobs(q, ctryTokens)),
    withProviderFeedCache(`jooble::${ctryTokens[0] || 'all'}::${q || 'all'}`, () =>
      fetchJoobleJobs(q, ctryTokens)
    ),
  ]);

  const activeProviders: string[] = [];
  if (verifiedAts.length || multiSectorAts.length) activeProviders.push('Official ATS (Greenhouse/Lever/Ashby/Workday/SmartRecruiters/Recruitee/Workable)');
  if (reliefweb.length) activeProviders.push('ReliefWeb UN OCHA (Multi-Sector Global)');
  if (adzuna.length) activeProviders.push('Adzuna Multi-Sector');
  if (jooble.length) activeProviders.push('Jooble International');
  if (remoteOk.length) activeProviders.push('RemoteOK Public API');
  if (wwrRss.length) activeProviders.push('We Work Remotely RSS');
  if (workingNomads.length) activeProviders.push('Working Nomads Multi-Sector');
  if (himalayas.length) activeProviders.push('Himalayas Global');
  if (jobicy.length) activeProviders.push('Jobicy International');
  if (remotive.length) activeProviders.push('Remotive');
  if (arbeitnow.length) activeProviders.push('Arbeitnow');
  if (muse.length) activeProviders.push('The Muse');

  // Official ATS and verified multi-sector jobs come first so verified listings take priority over duplicate aggregator entries
  const combined = [
    ...multiSectorAts,
    ...verifiedAts,
    ...reliefweb,
    ...adzuna,
    ...jooble,
    ...remoteOk,
    ...wwrRss,
    ...workingNomads,
    ...himalayas,
    ...jobicy,
    ...remotive,
    ...arbeitnow,
    ...muse,
  ];
  const seenSemantic = new Set<string>();
  let filteredOutCount = 0;

  const QUERY_STOPWORDS = new Set([
    'de', 'du', 'des', 'le', 'la', 'les', 'en', 'et', 'ou', 'un', 'une', 'pour', 'avec', 'dans', 'sur',
    'the', 'and', 'or', 'for', 'with', 'in', 'of', 'at', 'to', 'a', 'an', 'h', 'f', 'hf', 'm', 'w',
  ]);
  const BILINGUAL_SYNONYMS: Record<string, string[]> = {
    developpeur: ['developer', 'software', 'programmer'],
    developer: ['developpeur', 'software', 'programmer'],
    ingenieur: ['engineer', 'engineering'],
    engineer: ['ingenieur', 'engineering'],
    logiciel: ['software', 'application'],
    software: ['logiciel', 'developer'],
    fullstack: ['fullstack', 'full-stack'],
    frontend: ['frontend', 'front-end'],
    backend: ['backend', 'back-end'],
    comptable: ['accountant', 'accounting', 'bookkeeper', 'auditor'],
    accountant: ['comptable', 'accounting', 'bookkeeper'],
    commercial: ['sales', 'account executive', 'business development'],
    sales: ['commercial', 'account executive'],
    projet: ['project', 'program'],
    project: ['projet', 'program'],
    produit: ['product'],
    product: ['produit'],
    marketing: ['marketing', 'growth', 'brand'],
    logistique: ['logistics', 'supply chain'],
    logistics: ['logistique', 'supply chain'],
    // Healthcare & Medical
    sante: ['health', 'healthcare', 'medical', 'clinical', 'hospital', 'patient'],
    health: ['sante', 'healthcare', 'medical', 'clinical'],
    medecin: ['physician', 'doctor', 'medical doctor', 'clinician', 'primary care'],
    doctor: ['medecin', 'physician', 'clinician', 'medical doctor'],
    infirmier: ['nurse', 'nursing', 'nurse practitioner', 'medical assistant', 'clinical'],
    infirmiere: ['nurse', 'nursing', 'nurse practitioner', 'medical assistant', 'clinical'],
    nurse: ['infirmier', 'infirmiere', 'nursing', 'clinical'],
    pharmacien: ['pharmacist', 'pharmacy'],
    biologiste: ['biologist', 'biology', 'laboratory', 'microbiology'],
    laboratoire: ['laboratory', 'biologist', 'diagnostic', 'chemist'],
    soignant: ['nurse', 'medical assistant', 'clinical', 'patient care'],
    // Agriculture, Agronomy & Food
    agriculture: ['agricultural', 'agronomy', 'agronomist', 'farming', 'crop', 'seeds', 'grains', 'cotton', 'rural'],
    agricole: ['agriculture', 'agricultural', 'agronomy', 'farming', 'crop', 'seeds'],
    agronome: ['agronomist', 'agronomy', 'agriculture', 'agricultural', 'crop', 'soil', 'seeds', 'farming'],
    agroalimentaire: ['food', 'agriculture', 'crop', 'specialty', 'vegetables', 'grain'],
    environnement: ['environment', 'environmental', 'sustainability', 'climate', 'ecology'],
    // Civil Engineering, Construction & Architecture
    civil: ['civil', 'structural', 'construction', 'infrastructure', 'geotechnical', 'obras civiles', 'fiscalizacao'],
    genie: ['engineering', 'engineer'],
    btp: ['construction', 'civil', 'infrastructure', 'building'],
    construction: ['btp', 'civil', 'building', 'infrastructure'],
    travaux: ['construction', 'civil', 'works', 'infrastructure'],
    chantier: ['construction', 'civil', 'site supervisor', 'works'],
    architecte: ['architect', 'architecture', 'urban'],
    geometre: ['surveyor', 'geomatics', 'civil'],
    // Education, Teaching & Research
    professeur: ['teacher', 'professor', 'educator', 'instructor', 'lecturer', 'faculty', 'academic'],
    enseignant: ['teacher', 'educator', 'instructor', 'teaching', 'faculty', 'school'],
    teacher: ['professeur', 'enseignant', 'educator', 'instructor', 'teaching'],
    education: ['teaching', 'school', 'academic', 'educator', 'teacher'],
    ecole: ['school', 'education', 'teacher', 'academic'],
    formateur: ['trainer', 'instructor', 'educator', 'teacher'],
    chercheur: ['researcher', 'research', 'scientist'],
    // NGO, Humanitarian & International Organizations
    ong: ['ngo', 'nonprofit', 'humanitarian', 'foundation', 'advocacy', 'grant', 'donor', 'relief'],
    ngo: ['ong', 'nonprofit', 'humanitarian', 'foundation', 'advocacy', 'relief'],
    organisation: ['ngo', 'nonprofit', 'foundation', 'humanitarian', 'advocacy', 'grant', 'relief', 'un', 'charity'],
    organization: ['ngo', 'nonprofit', 'foundation', 'humanitarian', 'advocacy', 'relief'],
    humanitaire: ['humanitarian', 'relief', 'ngo', 'nonprofit', 'foundation'],
    developpement: ['development', 'program', 'international'],
    coordinateur: ['coordinator', 'officer', 'program'],
    // Legal, Hospitality, Industry, Energy, HR, Admin
    rh: ['human resources', 'recruiter', 'talent acquisition', 'people operations'],
    recruteur: ['recruiter', 'talent acquisition'],
    securite: ['security', 'safety', 'hse'],
    security: ['securite', 'cybersecurity', 'safety'],
    donnees: ['data', 'analytics', 'scientist'],
    data: ['donnees', 'analytics', 'scientist'],
    analyste: ['analyst', 'analytics'],
    analyst: ['analyste', 'analytics'],
    gestionnaire: ['manager', 'coordinator', 'administrator'],
    responsable: ['manager', 'head', 'lead', 'director'],
    chef: ['chef', 'cook', 'culinary', 'manager', 'lead'],
    cuisinier: ['chef', 'cook', 'culinary', 'kitchen'],
    hotellerie: ['hotel', 'hospitality', 'front desk', 'reception', 'guest'],
    receptionniste: ['reception', 'front desk', 'hospitality', 'guest'],
    technicien: ['technician', 'maintenance', 'operator'],
    mecanique: ['mechanical', 'industrial', 'manufacturing'],
    electrique: ['electrical', 'electronics', 'energy'],
    energie: ['energy', 'renewable', 'power', 'climate'],
    juriste: ['legal', 'counsel', 'lawyer', 'attorney', 'compliance'],
    avocat: ['attorney', 'lawyer', 'counsel', 'legal'],
    droit: ['legal', 'counsel', 'attorney', 'rights', 'advocacy'],
    financier: ['financial', 'finance', 'controller'],
    administratif: ['administrative', 'office manager', 'coordinator'],
  };

  const normalizedQuery = stripAccents(q).replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim();
  const compactQuery = normalizedQuery.replace(/\s+/g, '');
  const queryTokens = normalizedQuery
    .split(/[^a-z0-9+#]+/)
    .filter((t) => t.length >= 2 && !QUERY_STOPWORDS.has(t));

  const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const containsTerm = (haystack: string, term: string): boolean => {
    if (!term) return false;
    // Use word boundary matching for short or ambiguous words so 'rn'/'md'/'law'/'care'/'site' never match unrelated substrings
    if (term.length <= 5 || !term.includes(' ')) {
      return new RegExp(`(?:^|[^a-z0-9])${escapeRegex(term)}(?:$|[^a-z0-9])`).test(haystack);
    }
    return haystack.includes(term);
  };

  const computeQueryRelevanceScore = (job: NormalizedFeedJob): number => {
    if (!normalizedQuery) return 10;
    const titleNorm = stripAccents(job.title).replace(/[-_/]+/g, ' ');
    const metaNorm = stripAccents(`${job.company} ${job.skills.join(' ')}`).replace(/[-_/]+/g, ' ');
    const fullNorm = stripAccents(
      `${job.title} ${job.company} ${job.description} ${job.skills.join(' ')}`
    ).replace(/[-_/]+/g, ' ');
    const fullCompact = fullNorm.replace(/\s+/g, '');

    if (titleNorm.includes(normalizedQuery)) return 100;
    if (fullNorm.includes(normalizedQuery) || (compactQuery.length >= 5 && fullCompact.includes(compactQuery))) {
      return 85;
    }
    if (queryTokens.length === 0) return 10;

    let titleHits = 0;
    let metaHits = 0;
    let totalHits = 0;
    for (const token of queryTokens) {
      const variants = [token, ...(BILINGUAL_SYNONYMS[token] || [])];
      const hitTitle = variants.some((v) => containsTerm(titleNorm, v));
      const hitMeta = hitTitle || variants.some((v) => containsTerm(metaNorm, v));
      const hitFull = hitMeta || variants.some((v) => containsTerm(fullNorm, v));
      if (hitTitle) titleHits++;
      if (hitMeta) metaHits++;
      if (hitFull) totalHits++;
    }

    // For multi-word queries (e.g. "ingénieur civil"), require ALL tokens for 2-word queries or >= 70% for longer queries
    // so generic words like "ingenieur" never return unrelated "Data Engineer" listings.
    const requiredTotal = queryTokens.length <= 2 ? queryTokens.length : Math.ceil(queryTokens.length * 0.7);
    if (totalHits < requiredTotal) return 0;

    return titleHits * 35 + metaHits * 15 + totalHits * 10;
  };

  const scoredWithRel: Array<{ job: NormalizedFeedJob; geoScore: number; relScore: number }> = [];

  for (const job of combined) {
    if (!job.sourceUrl) {
      filteredOutCount++;
      continue;
    }
    if (excludedTokens.length > 0) {
      const compNorm = job.company.toLowerCase().replace(/[^a-z0-9]/g, '');
      const urlNorm = job.sourceUrl.toLowerCase();
      if (excludedTokens.some((ex) => (compNorm && (compNorm === ex || compNorm.includes(ex))) || urlNorm.includes(ex))) {
        filteredOutCount++;
        continue;
      }
    }
    if (isDeadlineExpired(job.applicationDeadline) || isStaleListing(job.publishedDate)) {
      filteredOutCount++;
      continue;
    }
    if (detectScamRedFlags(`${job.title} ${job.description}`).length > 0) {
      filteredOutCount++;
      continue;
    }

    const semKey = `${job.company.toLowerCase().trim()}::${job.title.toLowerCase().trim()}::${job.city.toLowerCase().trim()}`;
    if (seenSemantic.has(semKey)) {
      filteredOutCount++;
      continue;
    }
    seenSemantic.add(semKey);

    const relScore = q ? computeQueryRelevanceScore(job) : 10;
    if (q && relScore === 0) {
      continue;
    }

    const geoScore = matchJobGeographyScore(job, ctryTokens);
    if (ctryTokens.length > 0 && geoScore === 0) {
      continue;
    }
    if (cty && !stripAccents(`${job.city} ${job.country}`).includes(stripAccents(cty))) {
      continue;
    }
    if (mode && job.workMode !== mode) continue;
    if (contract && job.contractType !== contract) continue;

    scoredWithRel.push({ job, geoScore, relScore });
  }

  // When searching for a specific profession or country and direct feeds have fewer than 8 matches,
  // automatically enrich with live Google Search Grounded real employer postings (cached 15 min)
  if ((q || ctryTokens.length > 0 || cty) && scoredWithRel.length < 8) {
    const groundedWeb = await fetchGroundedMultiSectorWebJobs(q, ctryTokens, cty);
    if (groundedWeb.length > 0) {
      activeProviders.push('Live Global Web Career Search');
      for (const job of groundedWeb) {
        if (!job.sourceUrl) continue;
        if (excludedTokens.length > 0) {
          const compNorm = job.company.toLowerCase().replace(/[^a-z0-9]/g, '');
          const urlNorm = job.sourceUrl.toLowerCase();
          if (excludedTokens.some((ex) => (compNorm && (compNorm === ex || compNorm.includes(ex))) || urlNorm.includes(ex))) {
            continue;
          }
        }
        const semKey = `${job.company.toLowerCase().trim()}::${job.title.toLowerCase().trim()}::${job.city.toLowerCase().trim()}`;
        if (seenSemantic.has(semKey)) continue;
        seenSemantic.add(semKey);
        if (mode && job.workMode !== mode) continue;
        if (contract && job.contractType !== contract) continue;
        const geoScore = ctryTokens.length > 0 ? Math.max(1, matchJobGeographyScore(job, ctryTokens)) : 1;
        scoredWithRel.push({ job, geoScore, relScore: 65 });
      }
    }
  }

  // Rank Direct-Submit ATS & Verified official ATS alongside exact-country matches, and NEVER let one aggregator (Adzuna) monopolize the feed
  const providerBucket = (sourceName: string): string => {
    const low = String(sourceName || '').toLowerCase();
    if (low.includes('direct ats (recruitee)') || low.includes('direct ats (workable)')) return 'direct_ats';
    if (low.includes('official ats')) return 'official_ats';
    if (low.includes('adzuna')) return 'adzuna';
    if (low.includes('jooble')) return 'jooble';
    if (low.includes('reliefweb')) return 'reliefweb';
    if (low.includes('himalayas')) return 'himalayas';
    if (low.includes('jobicy')) return 'jobicy';
    if (low.includes('remotive')) return 'remotive';
    if (low.includes('working nomads')) return 'workingnomads';
    if (low.includes('remoteok')) return 'remoteok';
    if (low.includes('we work remotely')) return 'wwr';
    if (low.includes('arbeitnow')) return 'arbeitnow';
    if (low.includes('muse')) return 'themuse';
    return 'other';
  };

  scoredWithRel.sort((a, b) => {
    const aDirect = providerBucket(a.job.sourceName) === 'direct_ats' ? 1 : 0;
    const bDirect = providerBucket(b.job.sourceName) === 'direct_ats' ? 1 : 0;
    if (b.geoScore !== a.geoScore) return b.geoScore - a.geoScore;
    if (bDirect !== aDirect) return bDirect - aDirect;
    if (b.relScore !== a.relScore) return b.relScore - a.relScore;
    if (a.job.verificationStatus === 'Verified' && b.job.verificationStatus !== 'Verified') return -1;
    if (b.job.verificationStatus === 'Verified' && a.job.verificationStatus !== 'Verified') return 1;
    return (b.job.publishedDate || '').localeCompare(a.job.publishedDate || '');
  });

  // Fair multi-source interleaving: if non-aggregator sources have matches, prevent any single aggregator (Adzuna/Jooble) from drowning them out
  const nonAggregatorCount = scoredWithRel.filter((s) => {
    const b = providerBucket(s.job.sourceName);
    return b !== 'adzuna' && b !== 'jooble';
  }).length;

  let diversified: NormalizedFeedJob[];
  if (nonAggregatorCount >= 8) {
    const buckets = new Map<string, NormalizedFeedJob[]>();
    const bucketOrder: string[] = [];
    for (const s of scoredWithRel) {
      const b = providerBucket(s.job.sourceName);
      if (!buckets.has(b)) {
        buckets.set(b, []);
        bucketOrder.push(b);
      }
      buckets.get(b)!.push(s.job);
    }
    // Prioritize non-aggregator providers ahead of adzuna/jooble in round-robin order
    bucketOrder.sort((a, b) => {
      const weight = (k: string) => (k === 'direct_ats' ? 0 : k === 'official_ats' ? 1 : k === 'adzuna' || k === 'jooble' ? 9 : 2);
      return weight(a) - weight(b);
    });
    const maxAdzunaSlots = Math.max(20, Math.min(45, Math.ceil(nonAggregatorCount * 0.65)));
    let adzunaTaken = 0;
    diversified = [];
    let progress = true;
    while (progress && diversified.length < 250) {
      progress = false;
      for (const b of bucketOrder) {
        const arr = buckets.get(b);
        if (!arr || arr.length === 0) continue;
        if ((b === 'adzuna' || b === 'jooble') && adzunaTaken >= maxAdzunaSlots) continue;
        const nextJob = arr.shift()!;
        diversified.push(nextJob);
        if (b === 'adzuna' || b === 'jooble') adzunaTaken++;
        progress = true;
        if (diversified.length >= 250) break;
      }
    }
  } else {
    diversified = scoredWithRel.slice(0, 250).map((s) => s.job);
  }

  return {
    jobs: diversified,
    activeProviders,
    filteredOutCount,
  };
}

