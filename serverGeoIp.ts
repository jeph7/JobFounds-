import type { Request } from 'express';
import { clampStr, extractClientIp } from './serverSecurity.ts';

export interface ResolvedIpGeo {
  ip: string;
  country: string;
  countryCode: string;
  region: string;
  city: string;
  timezone: string;
  lat: number | null;
  lng: number | null;
  source: 'ip_header' | 'ip_lookup' | 'none';
}

interface CacheEntry {
  geo: ResolvedIpGeo;
  expiresAt: number;
}

const geoCache = new Map<string, CacheEntry>();
const GEO_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

export function isPrivateOrLocalIp(rawIp: string): boolean {
  const ip = (rawIp || '').trim().toLowerCase().replace(/^::ffff:/, '');
  if (!ip || ip === 'unknown' || ip === '::1' || ip === '0.0.0.0' || ip === 'localhost') {
    return true;
  }
  if (/^127\./.test(ip)) return true;
  if (/^10\./.test(ip)) return true;
  if (/^192\.168\./.test(ip)) return true;
  if (/^169\.254\./.test(ip)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(ip)) return true;
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) return true;
  return false;
}

function parseFiniteNum(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Extracts approximate IP-based geographic info from trusted edge/proxy headers first
 * (Cloudflare, Cloud Run / App Engine, Vercel, Fastly) without making external calls.
 */
export function extractGeoFromProxyHeaders(req: Request, ip: string): ResolvedIpGeo | null {
  const countryCode = clampStr(
    req.headers['cf-ipcountry'] ||
      req.headers['x-vercel-ip-country'] ||
      req.headers['x-appengine-country'] ||
      req.headers['x-country-code'] ||
      '',
    8
  ).toUpperCase();

  if (!countryCode || countryCode === 'XX' || countryCode === 'ZZ' || countryCode === 'T1') {
    return null;
  }

  const rawCity = clampStr(
    req.headers['cf-ipcity'] ||
      req.headers['x-vercel-ip-city'] ||
      req.headers['x-appengine-city'] ||
      '',
    100
  );
  const rawRegion = clampStr(
    req.headers['cf-region'] ||
      req.headers['x-vercel-ip-country-region'] ||
      req.headers['x-appengine-region'] ||
      '',
    100
  );
  const rawTz = clampStr(
    req.headers['cf-timezone'] || req.headers['x-vercel-ip-timezone'] || '',
    80
  );
  const latRaw =
    req.headers['cf-iplatitude'] || req.headers['x-vercel-ip-latitude'] || '';
  const lngRaw =
    req.headers['cf-iplongitude'] || req.headers['x-vercel-ip-longitude'] || '';

  let lat = parseFiniteNum(latRaw);
  let lng = parseFiniteNum(lngRaw);

  if (lat === null || lng === null) {
    const appEngineLatLng = String(req.headers['x-appengine-citylatlong'] || '').trim();
    if (appEngineLatLng.includes(',')) {
      const [a, b] = appEngineLatLng.split(',');
      lat = parseFiniteNum(a);
      lng = parseFiniteNum(b);
    }
  }

  let countryName = countryCode;
  try {
    const displayNames = new Intl.DisplayNames(['fr', 'en'], { type: 'region' });
    const resolvedName = displayNames.of(countryCode);
    if (resolvedName) countryName = resolvedName;
  } catch {
    // keep ISO code fallback
  }

  let city = rawCity;
  try {
    if (city.includes('%')) city = decodeURIComponent(city);
  } catch {
    // keep raw
  }

  return {
    ip,
    country: clampStr(countryName, 100),
    countryCode,
    region: rawRegion,
    city: clampStr(city, 100),
    timezone: rawTz,
    lat,
    lng,
    source: 'ip_header',
  };
}

/**
 * Resolves an approximate geographic estimate from an IP address using proxy headers first,
 * then a timeout-bounded, cached IP geolocation lookup for public IPs.
 * Never returns GPS-level precision claims; always marks source as ip_header / ip_lookup / none.
 */
export async function resolveIpGeoForRequest(req: Request): Promise<ResolvedIpGeo> {
  const rawIp = extractClientIp(req);
  const cleanIp = clampStr(rawIp.replace(/^::ffff:/, ''), 80);

  const fromHeaders = extractGeoFromProxyHeaders(req, cleanIp);
  if (fromHeaders) {
    return fromHeaders;
  }

  const emptyGeo: ResolvedIpGeo = {
    ip: cleanIp,
    country: '',
    countryCode: '',
    region: '',
    city: '',
    timezone: '',
    lat: null,
    lng: null,
    source: 'none',
  };

  if (isPrivateOrLocalIp(cleanIp)) {
    return emptyGeo;
  }

  const cached = geoCache.get(cleanIp);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.geo;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    // Validate IP format strictly before placing into URL path (IPv4 or IPv6 only)
    if (!/^[0-9a-fA-F:.]{3,64}$/.test(cleanIp)) {
      return emptyGeo;
    }
    const res = await fetch(`https://ipwho.is/${encodeURIComponent(cleanIp)}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'JOBFOUNDS/1.0' },
    });
    if (!res.ok) return emptyGeo;
    const data = (await res.json()) as Record<string, any>;
    if (!data || data.success === false) return emptyGeo;

    const resolved: ResolvedIpGeo = {
      ip: cleanIp,
      country: clampStr(data.country || '', 100),
      countryCode: clampStr(data.country_code || '', 8).toUpperCase(),
      region: clampStr(data.region || '', 100),
      city: clampStr(data.city || '', 100),
      timezone: clampStr(data.timezone?.id || data.timezone || '', 80),
      lat: parseFiniteNum(data.latitude),
      lng: parseFiniteNum(data.longitude),
      source: 'ip_lookup',
    };

    if (geoCache.size > 2000) {
      geoCache.clear();
    }
    geoCache.set(cleanIp, { geo: resolved, expiresAt: Date.now() + GEO_CACHE_TTL_MS });
    return resolved;
  } catch {
    return emptyGeo;
  } finally {
    clearTimeout(timer);
  }
}
