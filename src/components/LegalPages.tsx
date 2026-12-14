import { ArrowLeft, Cookie, Mail, ShieldCheck } from 'lucide-react';
import { Lang } from '../types';
import { SUPPORTED_LANGUAGES } from '../i18n';
import { BrandLogo } from './ui';

export type LegalRouteKey = 'mentions-legales' | 'confidentialite' | 'cgu';

interface LegalPagesProps {
  route: LegalRouteKey;
  lang: Lang;
  onChangeLang: (lang: Lang) => void;
  onNavigateLegal: (route: LegalRouteKey) => void;
  onGoHome: () => void;
  onOpenCookiePrefs: () => void;
}

export function LegalPages({
  route,
  lang,
  onChangeLang,
  onNavigateLegal,
  onGoHome,
  onOpenCookiePrefs,
}: LegalPagesProps) {
  const isFr = lang === 'fr';

  const pages: Record<
    LegalRouteKey,
    {
      title: string;
      updated: string;
      sections: Array<{ heading: string; body: string[] }>;
    }
  > = {
    'mentions-legales': {
      title: isFr ? 'Mentions légales' : 'Legal Notice',
      updated: isFr ? 'Dernière mise à jour : décembre 2026' : 'Last updated: December 2026',
      sections: isFr
        ? [
            {
              heading: '1. Éditeur de la plateforme',
              body: [
                'Le site jobfounds.com (JOBFOUNDS® — Powered by VADIVAN) est une plateforme internationale indépendante dédiée à la recherche d’offres d’emploi vérifiées, à la préparation de candidatures et au suivi de carrière.',
                'Contact officiel & Responsable de publication : vadivan@scholarmindpro.com.',
              ],
            },
            {
              heading: '2. Hébergement & Infrastructure technique',
              body: [
                'L’application et ses bases de données sont hébergées sur infrastructure cloud sécurisée HTTPS (Hostinger / Google Cloud & Firebase).',
                'Les paiements par carte bancaire sont traités exclusivement par Stripe Inc. ; aucune donnée de carte bancaire n’est stockée sur les serveurs JOBFOUNDS.',
              ],
            },
            {
              heading: '3. Propriété intellectuelle & offres tierces',
              body: [
                'L’architecture logicielle, le design, les textes éditoriaux et la marque JOBFOUNDS sont protégés par le droit d’auteur.',
                'Les offres d’emploi externes, marques et noms d’entreprises tierces appartiennent exclusivement à leurs employeurs respectifs et renvoient vers leurs canaux officiels.',
              ],
            },
          ]
        : [
            {
              heading: '1. Platform Publisher',
              body: [
                'jobfounds.com (JOBFOUNDS® — Powered by VADIVAN) is an independent international platform dedicated to verified job discovery, application preparation, and career tracking.',
                'Official contact & publication contact: vadivan@scholarmindpro.com.',
              ],
            },
            {
              heading: '2. Hosting & Infrastructure',
              body: [
                'The application and databases are hosted on HTTPS-encrypted cloud infrastructure (Hostinger / Google Cloud & Firebase).',
                'Card payments are processed exclusively through Stripe Inc.; JOBFOUNDS never stores payment card numbers.',
              ],
            },
            {
              heading: '3. Intellectual Property & Third-Party Listings',
              body: [
                'The JOBFOUNDS interface, editorial content, and software architecture are protected by copyright law.',
                'External job listings, company names, and corporate marks belong exclusively to their respective employers.',
              ],
            },
          ],
    },
    confidentialite: {
      title: isFr ? 'Politique de confidentialité & RGPD' : 'Privacy Policy & GDPR',
      updated: isFr ? 'Dernière mise à jour : décembre 2026' : 'Last updated: December 2026',
      sections: isFr
        ? [
            {
              heading: '1. Données collectées et finalité',
              body: [
                'JOBFOUNDS collecte uniquement les données nécessaires à votre espace candidat ou recruteur : nom, adresse e-mail, profil professionnel, CV importés ou rédigés, historique de simulations d’entretien et suivi de candidatures.',
                'Nous ne revendons jamais vos données personnelles à des tiers ou courtiers en données.',
              ],
            },
            {
              heading: '2. Base légale & consentement explicite',
              body: [
                'Le traitement repose sur l’exécution du service demandé (compte, CV, candidatures) et sur votre consentement explicite pour les options facultatives : connexion Gmail pour la synchronisation des réponses, analyse comportementale pendant l’entretien vidéo et cookies de mesure d’audience.',
              ],
            },
            {
              heading: '3. Cookies & mesure d’audience',
              body: [
                'Les cookies strictement nécessaires assurent l’authentification sécurisée (cookie HttpOnly) et la protection anti-CSRF. Les traceurs de mesure d’audience ne sont activés qu’avec votre consentement exprès via le bandeau cookies, révocable à tout moment.',
              ],
            },
            {
              heading: '4. Conservation, sécurité & vos droits (RGPD)',
              body: [
                'Les échanges sont chiffrés en HTTPS (TLS) et protégés par des contrôles d’accès stricts par utilisateur, avec sauvegardes quotidiennes chiffrées.',
                'Vous disposez d’un droit d’accès, de rectification, de portabilité (export JSON) et de suppression intégrale de votre compte depuis l’espace « Compte & RGPD » ou en écrivant à vadivan@scholarmindpro.com.',
              ],
            },
          ]
        : [
            {
              heading: '1. Data Collected & Purpose',
              body: [
                'JOBFOUNDS collects only the data needed to power your workspace: name, email address, professional profile, resumes, interview simulation history, and tracked applications.',
                'We never sell your personal data to third parties or data brokers.',
              ],
            },
            {
              heading: '2. Legal Basis & Explicit Consent',
              body: [
                'Processing is based on delivering the requested service and your explicit consent for optional features: Gmail reply synchronization, optional behavioral observations during mock video interviews, and audience analytics cookies.',
              ],
            },
            {
              heading: '3. Cookies & Analytics',
              body: [
                'Strictly necessary cookies support secure authentication (HttpOnly session) and CSRF security. Audience analytics are activated only after your explicit consent in the cookie preferences dialog and can be withdrawn anytime.',
              ],
            },
            {
              heading: '4. Retention, Security & GDPR Rights',
              body: [
                'All traffic is encrypted via HTTPS (TLS) with strict per-account access isolation and automated daily database backups.',
                'You may access, correct, export (JSON), or permanently delete your account inside Account & Privacy or by emailing vadivan@scholarmindpro.com.',
              ],
            },
          ],
    },
    cgu: {
      title: isFr
        ? 'Conditions générales d’utilisation & CGV'
        : 'Terms of Use & Terms of Sale',
      updated: isFr ? 'Dernière mise à jour : décembre 2026' : 'Last updated: December 2026',
      sections: isFr
        ? [
            {
              heading: '1. Objet du service',
              body: [
                'JOBFOUNDS met à disposition un espace de recherche d’offres d’emploi vérifiées, d’édition et d’analyse de CV, de coaching d’entretien et de gestion de candidatures.',
              ],
            },
            {
              heading: '2. Engagements de l’utilisateur',
              body: [
                'Chaque utilisateur s’engage à fournir des informations sincères et exactes dans son profil et ses CV, à respecter les conditions d’accès des sites employeurs externes et à ne pas tenter de contourner les quotas ou dispositifs de sécurité.',
              ],
            },
            {
              heading: '3. Formules, paiements Stripe & résiliation (CGV)',
              body: [
                'JOBFOUNDS propose un Plan Gratuit limité ainsi que deux abonnements mensuels sans engagement : Plan Professionnel (15,00 $ USD / mois) et Plan Premium (29,99 $ USD / mois).',
                'Les abonnements sont traités exclusivement via Stripe et résiliables en un clic depuis votre compte avant la prochaine échéance mensuelle. Pour toute question de facturation, écrivez sous 14 jours à vadivan@scholarmindpro.com.',
              ],
            },
            {
              heading: '4. Limites de responsabilité',
              body: [
                'JOBFOUNDS agit comme outil d’aide à la recherche d’emploi et ne garantit ni réponse recruteur, ni entretien, ni embauche. Les offres externes relèvent de la seule responsabilité des employeurs concernés.',
              ],
            },
          ]
        : [
            {
              heading: '1. Scope of Service',
              body: [
                'JOBFOUNDS provides verified job discovery, structured CV creation and ATS optimization, mock interview coaching, and application tracking.',
              ],
            },
            {
              heading: '2. User Responsibilities',
              body: [
                'Users agree to provide truthful profile and resume data, respect external employer portal rules, and refrain from circumventing plan quotas or security controls.',
              ],
            },
            {
              heading: '3. Plans, Stripe Billing & Cancellation',
              body: [
                'JOBFOUNDS offers a limited Free Plan plus two no-lock-in monthly subscriptions: Candidate Professional ($15.00 USD / month) and Candidate Premium ($29.99 USD / month).',
                'Subscriptions are billed exclusively via Stripe and may be canceled anytime from Account → Manage on Stripe. For billing support, email vadivan@scholarmindpro.com within 14 days.',
              ],
            },
            {
              heading: '4. Disclaimer',
              body: [
                'JOBFOUNDS is a career support platform and never guarantees employer replies, interviews, or job offers. External postings remain the sole responsibility of each hiring organization.',
              ],
            },
          ],
    },
  };

  const active = pages[route];

  return (
    <div className="min-h-screen bg-[#F6F9FE] text-[#0B1220] flex flex-col">
      <header className="bg-white border-b border-[#E4E9F2] px-4 sm:px-8 py-4">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={onGoHome}
            className="flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-lg cursor-pointer"
            aria-label="JOBFOUNDS"
          >
            <BrandLogo size="sm" />
          </button>

          <nav aria-label={isFr ? 'Pages légales' : 'Legal pages'} className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-semibold">
            {(
              [
                { id: 'mentions-legales', label: isFr ? 'Mentions légales' : 'Legal Notice' },
                { id: 'confidentialite', label: isFr ? 'Confidentialité' : 'Privacy' },
                { id: 'cgu', label: isFr ? 'CGU & CGV' : 'Terms' },
              ] as Array<{ id: LegalRouteKey; label: string }>
            ).map((item) => (
              <a
                key={item.id}
                href={`/${item.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigateLegal(item.id);
                }}
                className={`px-3 py-1.5 rounded-lg whitespace-nowrap transition-colors ${
                  route === item.id
                    ? 'bg-[#0B1220] text-white'
                    : 'text-[#4A5568] hover:bg-[#EEF4FF] hover:text-[#0B1220]'
                }`}
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <select
              aria-label="Language"
              value={lang}
              onChange={(e) => onChangeLang(e.target.value as Lang)}
              className="text-xs font-semibold text-[#0B1220] bg-white border border-[#CBD5E1] rounded-lg px-2.5 py-1.5 cursor-pointer"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onGoHome}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0B1220] text-white text-xs font-semibold hover:bg-[#1C2534] whitespace-nowrap cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              {isFr ? 'Retour à l’accueil' : 'Back home'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 px-4 sm:px-8 py-10">
        <article className="max-w-4xl mx-auto bg-white border border-[#E4E9F2] rounded-2xl p-6 sm:p-10 space-y-8 shadow-[var(--jf-card-sh)]">
          <header className="space-y-2 border-b border-[#E4E9F2] pb-6">
            <p className="text-xs font-semibold text-[#1D4ED8] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              JOBFOUNDS · {active.updated}
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#0B1220]">
              {active.title}
            </h1>
          </header>

          <div className="space-y-6">
            {active.sections.map((sec) => (
              <section key={sec.heading} className="space-y-2.5">
                <h2 className="font-display text-lg font-bold text-[#0B1220]">{sec.heading}</h2>
                {sec.body.map((para, idx) => (
                  <p key={idx} className="text-sm sm:text-[15px] leading-relaxed text-[#2D3748]">
                    {para}
                  </p>
                ))}
              </section>
            ))}
          </div>

          <footer className="pt-6 border-t border-[#E4E9F2] flex flex-wrap items-center justify-between gap-3">
            <a
              href="mailto:vadivan@scholarmindpro.com"
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#1D4ED8] hover:underline"
            >
              <Mail className="w-4 h-4" aria-hidden="true" />
              vadivan@scholarmindpro.com
            </a>
            <button
              type="button"
              onClick={onOpenCookiePrefs}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B1220] hover:bg-[#F6F9FE] cursor-pointer"
            >
              <Cookie className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
              {isFr ? 'Gérer mes cookies' : 'Cookie preferences'}
            </button>
          </footer>
        </article>
      </main>
    </div>
  );
}
