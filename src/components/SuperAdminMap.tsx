import { useMemo, useState } from 'react';
import { Globe, MapPin, Navigation } from 'lucide-react';

export interface SuperAdminMapPoint {
  id: string;
  label: string;
  country: string;
  city: string;
  lat: number;
  lng: number;
  count: number;
  precision: 'ip_estimate' | 'consented_gps';
}

interface SuperAdminMapProps {
  points: SuperAdminMapPoint[];
}

type RegionView = 'world' | 'europe' | 'americas' | 'africa' | 'asia';

const REGION_VIEWBOX: Record<RegionView, { label: string; viewBox: string }> = {
  world: { label: 'Monde', viewBox: '0 0 960 480' },
  europe: { label: 'Europe', viewBox: '410 55 200 130' },
  americas: { label: 'Amériques', viewBox: '70 40 340 380' },
  africa: { label: 'Afrique', viewBox: '410 155 210 215' },
  asia: { label: 'Asie-Pacifique', viewBox: '580 65 360 320' },
};

function project(lat: number, lng: number): { x: number; y: number } {
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const clampedLng = Math.max(-180, Math.min(180, lng));
  const x = ((clampedLng + 180) / 360) * 960;
  const y = ((90 - clampedLat) / 180) * 480;
  return { x, y };
}

export function SuperAdminMap({ points }: SuperAdminMapProps) {
  const [region, setRegion] = useState<RegionView>('world');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filterPrecision, setFilterPrecision] = useState<'all' | 'ip_estimate' | 'consented_gps'>('all');

  const visiblePoints = useMemo(() => {
    return points.filter((p) =>
      filterPrecision === 'all' ? true : p.precision === filterPrecision
    );
  }, [points, filterPrecision]);

  const selectedPoint = useMemo(
    () => visiblePoints.find((p) => p.id === selectedId) || visiblePoints[0] || null,
    [visiblePoints, selectedId]
  );

  const maxCount = useMemo(
    () => Math.max(1, ...visiblePoints.map((p) => p.count)),
    [visiblePoints]
  );

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-slate-600" />
          <h3 className="text-sm font-semibold text-slate-900">
            Carte interactive des inscriptions
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
            {(Object.keys(REGION_VIEWBOX) as RegionView[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setRegion(key)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  region === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {REGION_VIEWBOX[key].label}
              </button>
            ))}
          </div>
          <select
            value={filterPrecision}
            onChange={(e) => setFilterPrecision(e.target.value as any)}
            className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-700"
          >
            <option value="all">Toutes sources ({points.length})</option>
            <option value="ip_estimate">Estimations IP uniquement</option>
            <option value="consented_gps">GPS consentis uniquement</option>
          </select>
        </div>
      </div>

      <div className="relative bg-slate-50">
        <svg
          viewBox={REGION_VIEWBOX[region].viewBox}
          className="w-full h-[320px] md:h-[360px] select-none transition-all duration-300"
          role="img"
          aria-label="Carte mondiale des inscriptions utilisateurs"
        >
          {/* Subtle ocean & graticule */}
          <rect x="0" y="0" width="960" height="480" fill="#F8FAFC" />
          {[120, 240, 360].map((y) => (
            <line key={`lat-${y}`} x1="0" y1={y} x2="960" y2={y} stroke="#E2E8F0" strokeWidth="0.8" strokeDasharray="3 4" />
          ))}
          {[160, 320, 480, 640, 800].map((x) => (
            <line key={`lng-${x}`} x1={x} y1="0" x2={x} y2="480" stroke="#E2E8F0" strokeWidth="0.8" strokeDasharray="3 4" />
          ))}

          {/* Clean simplified continent silhouettes */}
          <g fill="#E2E8F0" stroke="#CBD5E1" strokeWidth="1">
            {/* North America & Caribbean */}
            <path d="M 65 75 L 155 55 L 250 60 L 295 105 L 265 150 L 235 170 L 210 215 L 185 210 L 155 175 L 115 150 L 85 110 Z" />
            <path d="M 275 180 L 302 182 L 306 196 L 282 198 Z" />
            {/* Greenland */}
            <path d="M 335 30 L 395 25 L 408 65 L 365 82 L 340 60 Z" />
            {/* South America */}
            <path d="M 248 228 L 308 235 L 348 278 L 332 342 L 295 408 L 270 402 L 258 320 L 240 265 Z" />
            {/* Europe */}
            <path d="M 442 78 L 500 62 L 560 72 L 575 128 L 535 148 L 495 145 L 460 154 L 442 132 L 452 108 Z" />
            {/* Africa */}
            <path d="M 445 168 L 520 162 L 568 188 L 586 245 L 555 322 L 522 355 L 495 342 L 478 265 L 440 228 Z" />
            {/* Asia */}
            <path d="M 565 70 L 700 58 L 835 80 L 845 135 L 795 182 L 758 225 L 710 220 L 668 235 L 620 198 L 572 162 Z" />
            {/* Japan & Maritime SE Asia */}
            <path d="M 832 135 L 855 128 L 860 160 L 836 165 Z" />
            <path d="M 745 245 L 818 250 L 826 270 L 752 268 Z" />
            {/* Oceania / Australia */}
            <path d="M 780 296 L 868 292 L 882 350 L 842 375 L 786 356 Z" />
            <path d="M 902 365 L 922 358 L 926 385 L 905 390 Z" />
          </g>

          {/* User location markers */}
          {visiblePoints.map((pt) => {
            const { x, y } = project(pt.lat, pt.lng);
            const isGps = pt.precision === 'consented_gps';
            const radius = isGps
              ? 4.5
              : Math.max(4, Math.min(13, 4 + (pt.count / maxCount) * 9));
            const isSelected = selectedPoint?.id === pt.id;
            const fill = isGps ? '#059669' : '#2563EB';
            const ring = isGps ? '#A7F3D0' : '#BFDBFE';
            return (
              <g
                key={pt.id}
                transform={`translate(${x}, ${y})`}
                onClick={() => setSelectedId(pt.id)}
                className="cursor-pointer"
              >
                <circle
                  r={radius + (isSelected ? 5 : 3)}
                  fill={ring}
                  fillOpacity={isSelected ? 0.75 : 0.45}
                />
                <circle
                  r={radius}
                  fill={fill}
                  stroke="#FFFFFF"
                  strokeWidth={isSelected ? 2 : 1.2}
                />
              </g>
            );
          })}
        </svg>

        {visiblePoints.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="bg-white/95 border border-slate-200 rounded-lg px-4 py-3 text-center max-w-sm">
              <p className="text-xs font-semibold text-slate-800">
                Aucun point géographique géolocalisé pour ce filtre
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Les coordonnées apparaissent automatiquement lors des connexions/inscriptions depuis une adresse IP publique ou après consentement GPS explicite.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Legend & selected marker details */}
      <div className="px-5 py-3 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-4 text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-600 inline-block" />
            <span>Estimation IP (approximative)</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" />
            <span>GPS exact (consentement explicite)</span>
          </span>
        </div>

        {selectedPoint && (
          <div className="inline-flex items-center gap-2 text-slate-800 font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-1">
            {selectedPoint.precision === 'consented_gps' ? (
              <Navigation className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <MapPin className="w-3.5 h-3.5 text-blue-600" />
            )}
            <span>{selectedPoint.label}</span>
            <span className="text-slate-400">·</span>
            <span className="tabular-nums font-semibold">
              {selectedPoint.count} {selectedPoint.count > 1 ? 'utilisateurs' : 'utilisateur'}
            </span>
            <span className="text-slate-400">·</span>
            <span className="text-[11px] text-slate-500 tabular-nums">
              {selectedPoint.lat.toFixed(2)}, {selectedPoint.lng.toFixed(2)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
