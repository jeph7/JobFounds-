import { ArrowLeft, Compass, Mail, ShieldCheck } from 'lucide-react';
import { Lang } from '../types';
import { BrandLogo } from './ui';
import type { LegalRouteKey } from './LegalPages';

interface NotFoundPageProps {
  pathname: string;
  lang: Lang;
  onGoHome: () => void;
  onOpenLegal: (route: LegalRouteKey) => void;
}

export function NotFoundPage({ pathname, lang, onGoHome, onOpenLegal }: NotFoundPageProps) {
  const isFr = lang === 'fr';

  return (
    <div className="min-h-screen bg-[#F6F9FE] text-[#0B1220] flex flex-col">
      <header className="bg-white border-b border-[#E4E9F2] px-4 sm:px-8 py-4">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onGoHome}
            className="flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-lg cursor-pointer"
            aria-label="JOBFOUNDS"
          >
            <BrandLogo size="sm" />
          </button>
          <button
            type="button"
            onClick={onGoHome}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0B1220] text-white text-xs font-semibold hover:bg-[#1C2534] whitespace-nowrap cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            {isFr ? 'Accueil JOBFOUNDS' : 'JOBFOUNDS Home'}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-14">
        <section className="max-w-xl w-full bg-white border border-[#E4E9F2] rounded-2xl p-8 sm:p-10 text-center space-y-6 shadow-[var(--jf-card-sh)]">
          <p className="font-mono tabular-nums text-5xl sm:text-6xl font-bold text-[#1D4ED8]">404</p>
          <div className="space-y-2">
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#0B1220]">
              {isFr ? 'Page introuvable' : 'Page not found'}
            </h1>
            <p className="text-sm sm:text-base text-[#4A5568] leading-relaxed">
              {isFr
                ? 'L’adresse demandée n’existe pas ou a été déplacée. Vous pouvez revenir à l’accueil JOBFOUNDS ou explorer nos pages légales.'
                : 'The requested URL does not exist or has been moved. Return to the JOBFOUNDS home page or review our legal pages.'}
            </p>
            <p className="font-mono text-xs text-[#4A5568] bg-[#F6F9FE] border border-[#E4E9F2] rounded-lg px-3 py-1.5 inline-block max-w-full truncate">
              {pathname}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={onGoHome}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl gop-grad-btn text-sm font-semibold whitespace-nowrap cursor-pointer"
            >
              <Compass className="w-4 h-4" aria-hidden="true" />
              {isFr ? 'Retourner à l’accueil' : 'Return to homepage'}
            </button>
            <button
              type="button"
              onClick={() => onOpenLegal('mentions-legales')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#CBD5E1] bg-white text-sm font-semibold text-[#0B1220] hover:bg-[#F6F9FE] whitespace-nowrap cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
              {isFr ? 'Mentions légales' : 'Legal Notice'}
            </button>
          </div>

          <div className="pt-4 border-t border-[#E4E9F2] text-xs text-[#4A5568]">
            <a
              href="mailto:vadivan@scholarmindpro.com"
              className="inline-flex items-center gap-1.5 font-semibold text-[#1D4ED8] hover:underline"
            >
              <Mail className="w-3.5 h-3.5" aria-hidden="true" />
              vadivan@scholarmindpro.com
            </a>
          </div>
        </section>
      </main>
    </div>
  );
}
