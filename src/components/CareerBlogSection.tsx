import { useMemo, useState } from 'react';
import { ArrowRight, BookOpen, Search, X } from 'lucide-react';
import { Lang, WorkspaceTab } from '../types';

export type BlogCareerSubTab = 'tracker' | 'interview' | 'mobility';

export interface CareerBlogGuide {
  id: string;
  categoryFr: string;
  categoryEn: string;
  readTimeFr: string;
  readTimeEn: string;
  titleFr: string;
  titleEn: string;
  summaryFr: string;
  summaryEn: string;
  sectionsFr: Array<{ heading: string; body: string }>;
  sectionsEn: Array<{ heading: string; body: string }>;
  ctaTab: WorkspaceTab;
  ctaSubTab?: BlogCareerSubTab;
  ctaLabelFr: string;
  ctaLabelEn: string;
  artKey: 'ats' | 'international' | 'interview' | 'remote' | 'application' | 'visa' | 'salary' | 'followup';
}

export const CAREER_BLOG_GUIDES: CareerBlogGuide[] = [
  {
    id: 'ats-compatible-cv',
    categoryFr: 'CV & ATS',
    categoryEn: 'Resume & ATS',
    readTimeFr: 'Guide pratique · 5 min',
    readTimeEn: 'Practical guide · 5 min',
    titleFr: 'Comment créer un CV compatible avec les systèmes ATS ?',
    titleEn: 'How to build an ATS-compatible resume that passes screening',
    summaryFr:
      'La méthode structurée pour concevoir un CV lisible par les logiciels de tri (Greenhouse, Lever, Workday, Ashby) sans jamais déformer votre vrai parcours.',
    summaryEn:
      'A practical method to structure a clean resume parsed accurately by Greenhouse, Lever, Workday, and Ashby without inventing skills.',
    sectionsFr: [
      {
        heading: '1. Privilégiez une mise en page mono-colonne claire',
        body: 'Les logiciels ATS extraient le texte ligne par ligne. Les tableaux imbriqués, graphiques de compétences et en-têtes complexes brouillent la lecture automatique. Utilisez des rubriques standards : Résumé professionnel, Expériences, Compétences clés, Formation et Langues.',
      },
      {
        heading: '2. Alignez vos mots-clés réels avec la fiche de poste',
        body: 'Repérez les compétences techniques, outils métier et responsabilités mentionnés dans l’annonce officielle. Reformulez vos réalisations existantes avec la terminologie exacte du recruteur sans jamais ajouter de compétences que vous ne maîtrisez pas.',
      },
      {
        heading: '3. Quantifiez vos résultats et vérifiez votre score avant envoi',
        body: 'Chaque expérience gagne en impact avec un contexte, une action et un résultat mesurable. Avant de soumettre votre candidature, passez votre CV dans l’analyseur ATS de JOBFOUNDS pour repérer les mots-clés manquants.',
      },
    ],
    sectionsEn: [
      {
        heading: '1. Keep a clean single-column structure',
        body: 'Applicant Tracking Systems parse resumes top to bottom. Nested tables, skill-bar graphics, and multi-column sidebars frequently scramble text extraction. Stick to standard headings: Summary, Experience, Core Skills, Education, and Languages.',
      },
      {
        heading: '2. Mirror genuine skills from the official job posting',
        body: 'Identify required tools, domain terms, and deliverables from the job description. Express your real experience using the employer’s terminology without ever fabricating qualifications.',
      },
      {
        heading: '3. Quantify impact and run an ATS check before submitting',
        body: 'Pair every major role with concrete scope and measurable outcomes. Run your resume through the JOBFOUNDS ATS Analyzer before applying to catch formatting or keyword gaps.',
      },
    ],
    ctaTab: 'ats',
    ctaLabelFr: 'Ouvrir l’analyseur ATS',
    ctaLabelEn: 'Open ATS Analyzer',
    artKey: 'ats',
  },
  {
    id: 'find-international-job',
    categoryFr: 'Carrière internationale',
    categoryEn: 'International Search',
    readTimeFr: 'Guide pratique · 6 min',
    readTimeEn: 'Practical guide · 6 min',
    titleFr: 'Comment trouver un emploi à l’international ?',
    titleEn: 'How to find a verified international job step by step',
    summaryFr:
      'Cibler les bons marchés, vérifier la fiabilité des annonces et structurer vos candidatures transfrontalières depuis un seul espace.',
    summaryEn:
      'Target the right hiring markets, verify real employer openings, and run a structured cross-border search from one workspace.',
    sectionsFr: [
      {
        heading: '1. Ciblez des pays et fuseaux horaires cohérents avec votre profil',
        body: 'Définissez 2 à 4 pays prioritaires ou une zone de télétravail international dans votre profil JOBFOUNDS. Concentrer vos candidatures sur des marchés où vos langues et vos compétences sont demandées augmente nettement le taux de réponse.',
      },
      {
        heading: '2. Vérifiez toujours la source officielle avant de postuler',
        body: 'Privilégiez les offres reliées au portail carrière officiel de l’entreprise ou aux employeurs directs vérifiés. Écartez systématiquement toute annonce demandant des frais, un paiement ou une messagerie non professionnelle.',
      },
      {
        heading: '3. Adaptez votre dossier aux usages du pays visé',
        body: 'Le format du CV, les attentes salariales et les délais de recrutement varient entre l’Europe, l’Amérique du Nord et le Moyen-Orient. Préparez une version dédiée de votre CV par région cible dans JOBFOUNDS.',
      },
    ],
    sectionsEn: [
      {
        heading: '1. Focus on target countries aligned with your languages and skills',
        body: 'Select 2 to 4 priority countries or remote regions in your JOBFOUNDS profile. Focused applications in markets that actively recruit your skill set dramatically outperform scattershot applying.',
      },
      {
        heading: '2. Verify the official employer source before applying',
        body: 'Prioritize openings linked to official company career portals or verified direct employers. Always avoid listings requesting fees, deposits, or unverified messaging channels.',
      },
      {
        heading: '3. Tailor your resume format to regional norms',
        body: 'Resume conventions, compensation formats, and hiring timelines differ across Europe, North America, and APAC. Maintain tailored versions in JOBFOUNDS for each target market.',
      },
    ],
    ctaTab: 'jobs',
    ctaLabelFr: 'Explorer les offres internationales',
    ctaLabelEn: 'Explore international openings',
    artKey: 'international',
  },
  {
    id: 'succeed-job-interview',
    categoryFr: 'Entretiens',
    categoryEn: 'Interviews',
    readTimeFr: 'Guide pratique · 5 min',
    readTimeEn: 'Practical guide · 5 min',
    titleFr: 'Comment réussir un entretien d’embauche ?',
    titleEn: 'How to prepare and succeed in a job interview',
    summaryFr:
      'Structurer vos réponses avec la méthode STAR, anticiper les questions techniques et poser les bonnes questions au recruteur.',
    summaryEn:
      'Structure clear STAR answers, prepare role-specific questions, and demonstrate calm readiness during international interviews.',
    sectionsFr: [
      {
        heading: '1. Préparez 4 expériences clés au format STAR',
        body: 'Pour chaque réalisation marquante, préparez en moins de deux minutes : Situation, Tâche, Actions concrètes menées et Résultat obtenu. Ce format reste clair en français comme en anglais.',
      },
      {
        heading: '2. Étudiez les enjeux réels de l’entreprise',
        body: 'Consultez la fiche entreprise, les postes ouverts et l’actualité récente de l’employeur pour montrer que vous comprenez le contexte du poste et les priorités de l’équipe.',
      },
      {
        heading: '3. Entraînez-vous à voix haute avant le rendez-vous',
        body: 'Utilisez le Coach Entretien de JOBFOUNDS pour répéter les questions comportementales, affiner votre discours et préparer 3 questions pertinentes à poser en fin d’échange.',
      },
    ],
    sectionsEn: [
      {
        heading: '1. Prepare 4 core stories using the STAR framework',
        body: 'Keep each example under two minutes: Situation, Task, concrete Actions you led, and measurable Result. Clear structure communicates seniority in any language.',
      },
      {
        heading: '2. Research the employer’s hiring priorities',
        body: 'Review open roles, team structure, and product context before your call so your examples speak directly to the problems the team is solving.',
      },
      {
        heading: '3. Practice out loud with structured feedback',
        body: 'Use the JOBFOUNDS Interview Coach to rehearse behavioral and role-specific questions and prepare 3 thoughtful closing questions.',
      },
    ],
    ctaTab: 'career',
    ctaSubTab: 'interview',
    ctaLabelFr: 'Lancer le Coach Entretien',
    ctaLabelEn: 'Launch Interview Coach',
    artKey: 'interview',
  },
  {
    id: 'accessible-remote-jobs',
    categoryFr: 'Télétravail',
    categoryEn: 'Remote Work',
    readTimeFr: 'Guide pratique · 4 min',
    readTimeEn: 'Practical guide · 4 min',
    titleFr: 'Comment identifier les offres de télétravail réellement accessibles ?',
    titleEn: 'How to identify truly accessible remote job openings',
    summaryFr:
      'Faire la différence entre télétravail mondial, télétravail restreint à un pays et mode hybride avant d’investir du temps sur une candidature.',
    summaryEn:
      'Distinguish global work-from-anywhere roles from country-restricted remote and hybrid postings before spending time applying.',
    sectionsFr: [
      {
        heading: '1. Vérifiez toujours la restriction géographique réelle',
        body: 'Une annonce indiquée « Remote » peut en réalité exiger une résidence fiscale aux États-Unis ou dans l’Union européenne. Recherchez les mentions explicites : Worldwide, EMEA, CET ±3h ou pays autorisés.',
      },
      {
        heading: '2. Contrôlez le fuseau horaire et le statut contractuel',
        body: 'Les équipes distribuées précisent souvent une plage de chevauchement horaire ainsi que le mode de contractualisation (CDI local, portage EOR ou contrat indépendant international).',
      },
      {
        heading: '3. Filtrez par télétravail et compatibilité sur JOBFOUNDS',
        body: 'Combinez le filtre Télétravail avec le Smart Job Matching pour prioriser les postes réellement compatibles avec votre pays de résidence et vos langues de travail.',
      },
    ],
    sectionsEn: [
      {
        heading: '1. Check actual geographic and tax residency constraints',
        body: 'Many listings labeled "Remote" still require residency in a single country or region. Look for explicit indicators such as Worldwide, EMEA, Americas, or time-zone overlap windows.',
      },
      {
        heading: '2. Confirm contract structure and overlap hours',
        body: 'Distributed employers usually specify expected overlap hours and whether they hire via local entity, Employer of Record (EOR), or international contractor agreements.',
      },
      {
        heading: '3. Combine Remote filtering with Smart Job Matching',
        body: 'Use JOBFOUNDS remote filters alongside Smart Matching to surface roles genuinely aligned with your country and languages.',
      },
    ],
    ctaTab: 'jobs',
    ctaLabelFr: 'Filtrer les offres télétravail',
    ctaLabelEn: 'Filter remote openings',
    artKey: 'remote',
  },
  {
    id: 'prepare-professional-application',
    categoryFr: 'Candidature',
    categoryEn: 'Applications',
    readTimeFr: 'Guide pratique · 4 min',
    readTimeEn: 'Practical guide · 4 min',
    titleFr: 'Comment préparer une candidature professionnelle ?',
    titleEn: 'How to prepare a clear, recruiter-ready application',
    summaryFr:
      'Assembler un CV ciblé, un message d’accompagnement concis et les bons justificatifs pour capter l’attention dès la première lecture.',
    summaryEn:
      'Pair a focused resume with a concise cover note and verifiable links so hiring managers see your fit immediately.',
    sectionsFr: [
      {
        heading: '1. Un CV adapté vaut mieux que dix envois génériques',
        body: 'Ajustez le titre de votre CV et les 3 lignes d’introduction au poste ciblé. Mettez en tête les réalisations les plus proches des missions décrites par l’employeur.',
      },
      {
        heading: '2. Rédigez un message d’accompagnement court et factuel',
        body: 'Limitez votre message à 3 paragraphes courts : pourquoi ce poste précis, deux preuves concrètes de votre parcours, et votre disponibilité pour un échange.',
      },
      {
        heading: '3. Relisez chaque détail avant validation finale',
        body: 'Nom de l’entreprise, intitulé du poste, format PDF propre et liens fonctionnels : JOBFOUNDS vous permet de préparer, vérifier et enregistrer chaque envoi dans votre suivi CRM.',
      },
    ],
    sectionsEn: [
      {
        heading: '1. One tailored application beats ten generic submissions',
        body: 'Align your headline and summary to the exact role and lead with the accomplishments closest to the team’s goals.',
      },
      {
        heading: '2. Keep your introductory message brief and specific',
        body: 'Write three concise paragraphs: why this role fits your background, two concrete proof points from your work, and your availability.',
      },
      {
        heading: '3. Audit every detail before sending',
        body: 'Double-check company spelling, role title, clean PDF formatting, and working portfolio links before recording the submission in your JOBFOUNDS tracker.',
      },
    ],
    ctaTab: 'cv',
    ctaLabelFr: 'Créer mon CV ciblé',
    ctaLabelEn: 'Build a tailored resume',
    artKey: 'application',
  },
  {
    id: 'visa-work-permit-guide',
    categoryFr: 'Visas & Mobilité',
    categoryEn: 'Visas & Mobility',
    readTimeFr: 'Guide pratique · 5 min',
    readTimeEn: 'Practical guide · 5 min',
    titleFr: 'Comment comprendre les exigences de visa et de permis de travail ?',
    titleEn: 'How to understand visa and work permit requirements abroad',
    summaryFr:
      'Identifier tôt les conditions de parrainage employeur, les délais administratifs et les programmes de mobilité qualifiée selon votre destination.',
    summaryEn:
      'Clarify employer sponsorship rules, processing timelines, and skilled-worker pathways early in your international search.',
    sectionsFr: [
      {
        heading: '1. Distinguez permis lié à un employeur et mobilité ouverte',
        body: 'Selon votre nationalité et le pays visé, certains permis nécessitent un contrat signé avec un employeur agréé (ex. Carte Bleue européenne, Skilled Worker UK, permis fermé Canada), tandis que d’autres voies reposent sur un visa talents ou résident.',
      },
      {
        heading: '2. Anticipez les délais et seuils de qualification',
        body: 'Les autorités d’immigration vérifient généralement le niveau de diplôme, les années d’expérience et un seuil salarial minimum. Vérifiez toujours les textes officiels gouvernementaux du pays cible.',
      },
      {
        heading: '3. Utilisez le module Mobilité & Visa de JOBFOUNDS',
        body: 'Préparez votre projet de relocation avec l’outil Visa & Mobilité pour clarifier les grandes catégories d’autorisations et préparer vos questions RH dès le premier entretien.',
      },
    ],
    sectionsEn: [
      {
        heading: '1. Separate employer-sponsored permits from open mobility routes',
        body: 'Depending on your citizenship and destination, some permits require a licensed sponsoring employer (such as EU Blue Card, UK Skilled Worker, or closed permits), while others rely on talent or residency pathways.',
      },
      {
        heading: '2. Check qualification thresholds and processing times early',
        body: 'Immigration authorities typically verify degree credentials, relevant years of experience, and minimum salary thresholds. Always confirm final rules on official government portals.',
      },
      {
        heading: '3. Map your destination with JOBFOUNDS Mobility tools',
        body: 'Use the Visa & Work Permit Checker inside JOBFOUNDS to understand key pathways before discussing relocation timelines with recruiters.',
      },
    ],
    ctaTab: 'career',
    ctaSubTab: 'mobility',
    ctaLabelFr: 'Vérifier les options visa',
    ctaLabelEn: 'Check visa pathways',
    artKey: 'visa',
  },
  {
    id: 'salary-benchmarking-abroad',
    categoryFr: 'Salaires',
    categoryEn: 'Compensation',
    readTimeFr: 'Guide pratique · 4 min',
    readTimeEn: 'Practical guide · 4 min',
    titleFr: 'Comment évaluer et négocier votre salaire selon le pays ?',
    titleEn: 'How to benchmark and negotiate salary across countries',
    summaryFr:
      'Comparer le brut, le net, le coût de la vie et les avantages locaux afin de formuler une fourchette salariale crédible en entretien.',
    summaryEn:
      'Compare gross vs. net pay, cost of living, and local benefits so you share realistic compensation expectations in interviews.',
    sectionsFr: [
      {
        heading: '1. Raisonnez en rémunération globale et pouvoir d’achat local',
        body: 'Un salaire brut identique n’offre pas le même niveau de vie entre Paris, Zurich, Montréal, Berlin ou Lisbonne. Intégrez fiscalité, protection sociale, congés et bonus dans votre comparaison.',
      },
      {
        heading: '2. Présentez une fourchette réaliste appuyée sur le marché',
        body: 'Lorsque le recruteur demande vos prétentions, proposez une fourchette cohérente avec le poste, le niveau de séniorité et le pays, tout en précisant que vous évaluez l’ensemble du package.',
      },
      {
        heading: '3. Simulez vos repères dans Salary Intelligence',
        body: 'Consultez l’outil Salary Intelligence de JOBFOUNDS pour préparer votre fourchette cible avant l’entretien final.',
      },
    ],
    sectionsEn: [
      {
        heading: '1. Compare total compensation and local purchasing power',
        body: 'The same gross salary translates very differently across Paris, Zurich, Toronto, Berlin, or Lisbon. Factor in taxes, healthcare, paid leave, and bonuses.',
      },
      {
        heading: '2. Share a market-grounded range with confidence',
        body: 'When asked for expectations, offer a well-researched range tailored to the country and seniority level while noting openness to the overall package.',
      },
      {
        heading: '3. Prepare benchmarks in Salary Intelligence',
        body: 'Review JOBFOUNDS Salary Intelligence before final-stage negotiations so your numbers stay clear and defensible.',
      },
    ],
    ctaTab: 'career',
    ctaSubTab: 'mobility',
    ctaLabelFr: 'Ouvrir Salary Intelligence',
    ctaLabelEn: 'Open Salary Intelligence',
    artKey: 'salary',
  },
  {
    id: 'application-followup-crm',
    categoryFr: 'Suivi & Relances',
    categoryEn: 'Tracking & Follow-up',
    readTimeFr: 'Guide pratique · 4 min',
    readTimeEn: 'Practical guide · 4 min',
    titleFr: 'Comment suivre vos candidatures et relancer les recruteurs efficacement ?',
    titleEn: 'How to track applications and follow up with recruiters professionally',
    summaryFr:
      'Centraliser chaque candidature, planifier vos relances au bon rythme et garder une trace précise des échanges recruteurs.',
    summaryEn:
      'Centralize every application, time polite follow-ups cleanly, and keep recruiter replies organized in one pipeline.',
    sectionsFr: [
      {
        heading: '1. Enregistrez chaque candidature dès l’envoi',
        body: 'Notez systématiquement l’intitulé exact, la version du CV transmise, le lien de l’annonce officielle et la date d’envoi afin d’être prêt si le recruteur vous rappelle plusieurs jours plus tard.',
      },
      {
        heading: '2. Relancez de manière sobre après 7 à 10 jours ouvrés',
        body: 'Un court message de relance rappelant votre intérêt et votre disponibilité suffit. Évitez les relances répétitives qui nuisent à la perception professionnelle.',
      },
      {
        heading: '3. Pilotez tout depuis le CRM Candidatures JOBFOUNDS',
        body: 'Suivez les étapes (Envoyée, Entretien, Offre), programmez vos rappels et centralisez les réponses recruteurs directement dans votre espace.',
      },
    ],
    sectionsEn: [
      {
        heading: '1. Log every submission immediately',
        body: 'Record the exact role title, resume version sent, official listing link, and submission date so you are immediately prepared when a recruiter replies.',
      },
      {
        heading: '2. Send one concise follow-up after 7–10 business days',
        body: 'A brief, polite note reaffirming your interest and availability keeps your application visible without feeling pushy.',
      },
      {
        heading: '3. Manage your full pipeline in the JOBFOUNDS Tracker',
        body: 'Track stages from Applied to Interview and Offer while keeping recruiter replies organized in one timeline.',
      },
    ],
    ctaTab: 'career',
    ctaSubTab: 'tracker',
    ctaLabelFr: 'Ouvrir le suivi candidatures',
    ctaLabelEn: 'Open Application Tracker',
    artKey: 'followup',
  },
];

/**
 * Bespoke horizontal vector-editorial thumbnails reproducing the exact crisp pastel aesthetic,
 * floating white UI cards, and blue-violet accent geometry of the design reference.
 * 100% career & international recruitment motifs — zero travel icons.
 */
function BlogEditorialArt({ artKey }: { artKey: CareerBlogGuide['artKey'] }) {
  switch (artKey) {
    case 'ats':
      return (
        <svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" className="w-full h-full block transition-transform duration-500 ease-out group-hover:scale-[1.045]">
          <defs>
            <linearGradient id="bg-ats" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#EEF4FF" />
              <stop offset="100%" stopColor="#D5E2FF" />
            </linearGradient>
            <linearGradient id="acc-ats" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#2563EB" />
              <stop offset="100%" stopColor="#4F46E5" />
            </linearGradient>
          </defs>
          <rect width="320" height="180" fill="url(#bg-ats)" />
          <circle cx="272" cy="24" r="72" fill="#C7D7FF" opacity="0.52" />
          <circle cx="38" cy="166" r="56" fill="#FFFFFF" opacity="0.5" />
          <g transform="rotate(-4 148 92)" style={{ filter: 'drop-shadow(0 8px 16px rgba(11,18,32,0.12))' }}>
            <rect x="64" y="34" width="154" height="114" rx="14" fill="#FFFFFF" />
            <rect x="80" y="50" width="44" height="8" rx="4" fill="#DCE7FF" />
            <rect x="80" y="66" width="96" height="11" rx="5.5" fill="url(#acc-ats)" />
            <rect x="80" y="88" width="118" height="6" rx="3" fill="#E4E9F2" />
            <rect x="80" y="101" width="98" height="6" rx="3" fill="#E4E9F2" />
            <rect x="80" y="114" width="76" height="6" rx="3" fill="#DCE7FF" />
            <rect x="80" y="128" width="48" height="8" rx="4" fill="#EEF4FF" />
            <rect x="134" y="128" width="54" height="8" rx="4" fill="#EEF4FF" />
          </g>
          <g style={{ filter: 'drop-shadow(0 8px 14px rgba(37,99,235,0.22))' }}>
            <circle cx="234" cy="96" r="28" fill="url(#acc-ats)" />
            <path d="M222 96.5l8 8 16-17" fill="none" stroke="#FFFFFF" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </svg>
      );

    case 'international':
      return (
        <svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" className="w-full h-full block transition-transform duration-500 ease-out group-hover:scale-[1.045]">
          <defs>
            <linearGradient id="bg-intl" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#F3F1FE" />
              <stop offset="100%" stopColor="#E0DAFB" />
            </linearGradient>
            <linearGradient id="acc-intl" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#2563EB" />
              <stop offset="100%" stopColor="#4F46E5" />
            </linearGradient>
          </defs>
          <rect width="320" height="180" fill="url(#bg-intl)" />
          <circle cx="268" cy="148" r="76" fill="#D5C8FA" opacity="0.45" />
          <circle cx="52" cy="24" r="54" fill="#FFFFFF" opacity="0.52" />
          <circle cx="160" cy="92" r="54" fill="#FFFFFF" style={{ filter: 'drop-shadow(0 10px 18px rgba(11,18,32,0.11))' }} />
          <circle cx="160" cy="92" r="40" fill="none" stroke="#DCE7FF" strokeWidth="2" />
          <ellipse cx="160" cy="92" rx="20" ry="40" fill="none" stroke="#93B4FD" strokeWidth="1.8" />
          <path d="M120 92h80M128 72h64M128 112h64" stroke="#DCE7FF" strokeWidth="1.6" />
          <path d="M98 110 Q158 34 226 68" fill="none" stroke="url(#acc-intl)" strokeWidth="2.4" strokeDasharray="3 6" strokeLinecap="round" />
          <g style={{ filter: 'drop-shadow(0 6px 12px rgba(11,18,32,0.12))' }}>
            <rect x="44" y="96" width="76" height="36" rx="10" fill="#FFFFFF" />
            <circle cx="62" cy="114" r="8" fill="#EEF4FF" />
            <circle cx="62" cy="114" r="3.5" fill="#2563EB" />
            <rect x="76" y="107" width="32" height="5.5" rx="2.75" fill="#0B1220" opacity="0.82" />
            <rect x="76" y="117" width="22" height="4.5" rx="2.25" fill="#7C899C" opacity="0.55" />
          </g>
          <g style={{ filter: 'drop-shadow(0 6px 12px rgba(11,18,32,0.12))' }}>
            <rect x="198" y="48" width="80" height="36" rx="10" fill="#FFFFFF" />
            <circle cx="216" cy="66" r="8" fill="url(#acc-intl)" />
            <path d="M212.5 66l2.5 2.5 4.8-5" fill="none" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            <rect x="230" y="59" width="36" height="5.5" rx="2.75" fill="#0B1220" opacity="0.82" />
            <rect x="230" y="69" width="24" height="4.5" rx="2.25" fill="#4F46E5" opacity="0.55" />
          </g>
        </svg>
      );

    case 'interview':
      return (
        <svg viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" className="w-full h-full block transition-transform duration-500 ease-out group-hover:scale-[1.045]">
          <defs>
            <linearGradient id="bg-int" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#EFFAF5" />
              <stop offset="100%" stopColor="#D3EFE2" />
            </linearGradient>
            <linearGradient id="acc-int" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#2563EB" />
              <stop offset="100%" stopColor="#4F46E5" />
            </linearGradient>
          </defs>
          <rect width="320" height="200" fill="url(#bg-int)" />
          <circle cx="268" cy="34" r="68" fill="#B7E4CE" opacity="0.45" />
          <circle cx="48" cy="176" r="56" fill="#FFFFFF" opacity="0.5" />
          <g style={{ filter: 'drop-shadow(0 8px 16px rgba(11,18,32,0.12))' }}>
            <rect x="52" y="42" width="142" height="72" rx="16" fill="#FFFFFF" />
            <circle cx="78" cy="70" r="12" fill="#EEF4FF" />
            <circle cx="78" cy="67" r="4.5" fill="#2563EB" />
            <path d="M70 79c1.8-3.8 14.2-3.8 16 0" stroke="#2563EB" strokeWidth="2.2" strokeLinecap="round" fill="none" />
            <rect x="100" y="60" width="74" height="8" rx="4" fill="#0B1220" opacity="0.82" />
            <rect x="100" y="75" width="58" height="6" rx="3" fill="#CBD5E1" />
            <rect x="100" y="88" width="44" height="6" rx="3" fill="#DCE7FF" />
          </g>
          <g style={{ filter: 'drop-shadow(0 8px 16px rgba(37,99,235,0.20))' }}>
            <rect x="128" y="96" width="142" height="64" rx="16" fill="url(#acc-int)" />
            <rect x="148" y="114" width="84" height="7" rx="3.5" fill="#FFFFFF" opacity="0.92" />
            <rect x="148" y="128" width="102" height="6" rx="3" fill="#FFFFFF" opacity="0.55" />
            <rect x="148" y="140" width="60" height="6" rx="3" fill="#FFFFFF" opacity="0.4" />
          </g>
        </svg>
      );

    case 'remote':
      return (
        <svg viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" className="w-full h-full block transition-transform duration-500 ease-out group-hover:scale-[1.045]">
          <defs>
            <linearGradient id="bg-rem" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#EEF6FF" />
              <stop offset="100%" stopColor="#D7E8FF" />
            </linearGradient>
            <linearGradient id="acc-rem" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#2563EB" />
              <stop offset="100%" stopColor="#4F46E5" />
            </linearGradient>
          </defs>
          <rect width="320" height="200" fill="url(#bg-rem)" />
          <circle cx="54" cy="36" r="64" fill="#C2DCFF" opacity="0.5" />
          <circle cx="276" cy="176" r="60" fill="#FFFFFF" opacity="0.48" />
          <g style={{ filter: 'drop-shadow(0 10px 18px rgba(11,18,32,0.13))' }}>
            <rect x="74" y="42" width="172" height="108" rx="14" fill="#FFFFFF" />
            <rect x="86" y="54" width="148" height="84" rx="8" fill="#F6F9FE" />
            <rect x="100" y="68" width="66" height="9" rx="4.5" fill="url(#acc-rem)" />
            <rect x="100" y="86" width="118" height="6" rx="3" fill="#DCE7FF" />
            <rect x="100" y="99" width="94" height="6" rx="3" fill="#E4E9F2" />
            <rect x="100" y="114" width="44" height="14" rx="7" fill="#E7F6F0" />
            <rect x="152" y="114" width="52" height="14" rx="7" fill="#EEF4FF" />
            <rect x="54" y="150" width="212" height="12" rx="6" fill="#0B1220" opacity="0.88" />
          </g>
        </svg>
      );

    case 'application':
      return (
        <svg viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" className="w-full h-full block transition-transform duration-500 ease-out group-hover:scale-[1.045]">
          <defs>
            <linearGradient id="bg-app" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#FFF6EA" />
              <stop offset="100%" stopColor="#FFE4C8" />
            </linearGradient>
            <linearGradient id="acc-app" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#2563EB" />
              <stop offset="100%" stopColor="#4F46E5" />
            </linearGradient>
          </defs>
          <rect width="320" height="200" fill="url(#bg-app)" />
          <circle cx="266" cy="30" r="70" fill="#FFD8B0" opacity="0.5" />
          <circle cx="42" cy="180" r="56" fill="#FFFFFF" opacity="0.48" />
          <g style={{ filter: 'drop-shadow(0 10px 18px rgba(11,18,32,0.12))' }}>
            <rect x="88" y="34" width="144" height="132" rx="14" fill="#FFFFFF" />
            <rect x="106" y="54" width="108" height="10" rx="5" fill="#0B1220" opacity="0.84" />
            <rect x="106" y="74" width="84" height="6" rx="3" fill="#CBD5E1" />
            <rect x="106" y="88" width="98" height="6" rx="3" fill="#E4E9F2" />
            <rect x="106" y="102" width="74" height="6" rx="3" fill="#E4E9F2" />
            <rect x="106" y="124" width="108" height="24" rx="10" fill="url(#acc-app)" />
            <rect x="136" y="133" width="48" height="6" rx="3" fill="#FFFFFF" opacity="0.95" />
          </g>
        </svg>
      );

    case 'visa':
      return (
        <svg viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" className="w-full h-full block transition-transform duration-500 ease-out group-hover:scale-[1.045]">
          <defs>
            <linearGradient id="bg-visa" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#F3F1FE" />
              <stop offset="100%" stopColor="#DDD6FE" />
            </linearGradient>
            <linearGradient id="acc-visa" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#2563EB" />
              <stop offset="100%" stopColor="#4F46E5" />
            </linearGradient>
          </defs>
          <rect width="320" height="200" fill="url(#bg-visa)" />
          <circle cx="52" cy="170" r="68" fill="#C4B5FD" opacity="0.45" />
          <circle cx="272" cy="36" r="56" fill="#FFFFFF" opacity="0.48" />
          <g transform="rotate(-5 160 100)" style={{ filter: 'drop-shadow(0 10px 18px rgba(11,18,32,0.13))' }}>
            <rect x="70" y="46" width="180" height="108" rx="16" fill="#FFFFFF" />
            <rect x="88" y="64" width="42" height="52" rx="10" fill="#EEF4FF" />
            <circle cx="109" cy="83" r="9" fill="#2563EB" opacity="0.85" />
            <path d="M97 104c2.8-6 21.2-6 24 0" stroke="#4F46E5" strokeWidth="2.4" strokeLinecap="round" fill="none" />
            <rect x="142" y="68" width="84" height="9" rx="4.5" fill="url(#acc-visa)" />
            <rect x="142" y="86" width="66" height="6" rx="3" fill="#CBD5E1" />
            <rect x="142" y="100" width="54" height="6" rx="3" fill="#DCE7FF" />
            <rect x="88" y="128" width="138" height="10" rx="5" fill="#F0F4FA" />
          </g>
        </svg>
      );

    case 'salary':
      return (
        <svg viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" className="w-full h-full block transition-transform duration-500 ease-out group-hover:scale-[1.045]">
          <defs>
            <linearGradient id="bg-sal" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#EFFAF5" />
              <stop offset="100%" stopColor="#D1EFE0" />
            </linearGradient>
            <linearGradient id="acc-sal" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#2563EB" />
              <stop offset="100%" stopColor="#4F46E5" />
            </linearGradient>
          </defs>
          <rect width="320" height="200" fill="url(#bg-sal)" />
          <circle cx="268" cy="166" r="68" fill="#B2E4CB" opacity="0.45" />
          <circle cx="48" cy="32" r="52" fill="#FFFFFF" opacity="0.5" />
          <g style={{ filter: 'drop-shadow(0 10px 18px rgba(11,18,32,0.12))' }}>
            <rect x="64" y="38" width="192" height="124" rx="16" fill="#FFFFFF" />
            <rect x="88" y="114" width="24" height="28" rx="6" fill="#DCE7FF" />
            <rect x="124" y="96" width="24" height="46" rx="6" fill="#93B4FD" />
            <rect x="160" y="78" width="24" height="64" rx="6" fill="#3B82F6" />
            <rect x="196" y="60" width="24" height="82" rx="6" fill="url(#acc-sal)" />
            <path d="M96 98 L136 80 L172 68 L208 48" fill="none" stroke="#0E9F6E" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="208" cy="48" r="5" fill="#0E9F6E" />
          </g>
        </svg>
      );

    case 'followup':
      return (
        <svg viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" className="w-full h-full block transition-transform duration-500 ease-out group-hover:scale-[1.045]">
          <defs>
            <linearGradient id="bg-fup" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#EEF4FF" />
              <stop offset="100%" stopColor="#D8E4FF" />
            </linearGradient>
            <linearGradient id="acc-fup" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#2563EB" />
              <stop offset="100%" stopColor="#4F46E5" />
            </linearGradient>
          </defs>
          <rect width="320" height="200" fill="url(#bg-fup)" />
          <circle cx="268" cy="36" r="66" fill="#C7D7FF" opacity="0.52" />
          <circle cx="44" cy="170" r="56" fill="#FFFFFF" opacity="0.5" />
          <g style={{ filter: 'drop-shadow(0 10px 18px rgba(11,18,32,0.12))' }}>
            <rect x="64" y="38" width="192" height="124" rx="16" fill="#FFFFFF" />
            {[
              { y: 58, done: true, w: 94 },
              { y: 92, done: true, w: 112 },
              { y: 126, done: false, w: 80 },
            ].map((row, idx) => (
              <g key={idx}>
                <circle cx="92" cy={row.y + 8} r="10" fill={row.done ? '#E7F6F0' : '#EEF4FF'} />
                {row.done ? (
                  <path
                    d={`M87.5 ${row.y + 8}l3 3 6-6.5`}
                    fill="none"
                    stroke="#0E9F6E"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ) : (
                  <circle cx="92" cy={row.y + 8} r="4" fill="url(#acc-fup)" />
                )}
                <rect x="112" y={row.y + 1} width={row.w} height="7" rx="3.5" fill={idx === 2 ? 'url(#acc-fup)' : '#0B1220'} opacity={idx === 2 ? 1 : 0.8} />
                <rect x="112" y={row.y + 12} width={row.w - 28} height="5" rx="2.5" fill="#CBD5E1" />
              </g>
            ))}
          </g>
        </svg>
      );
  }
}

interface CareerBlogSectionProps {
  lang: Lang;
  onNavigate: (tab: WorkspaceTab, subTab?: BlogCareerSubTab) => void;
}

export function CareerBlogSection({ lang, onNavigate }: CareerBlogSectionProps) {
  const isFr = lang === 'fr';
  const [activeGuide, setActiveGuide] = useState<CareerBlogGuide | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryQuery, setLibraryQuery] = useState('');
  const [libraryCategory, setLibraryCategory] = useState<string>('all');

  const categories = useMemo(() => {
    const unique = Array.from(
      new Set(CAREER_BLOG_GUIDES.map((g) => (isFr ? g.categoryFr : g.categoryEn)))
    );
    return unique;
  }, [isFr]);

  const filteredLibraryGuides = useMemo(() => {
    const q = libraryQuery.trim().toLowerCase();
    return CAREER_BLOG_GUIDES.filter((g) => {
      const cat = isFr ? g.categoryFr : g.categoryEn;
      if (libraryCategory !== 'all' && cat !== libraryCategory) return false;
      if (!q) return true;
      const hay = `${isFr ? g.titleFr : g.titleEn} ${isFr ? g.summaryFr : g.summaryEn} ${cat}`.toLowerCase();
      return hay.includes(q);
    });
  }, [isFr, libraryCategory, libraryQuery]);

  return (
    <>
      <section
        id="blog"
        className="bg-[#F6F9FE] border-t border-[#E4E9F2] py-[72px] sm:py-[84px] px-[18px] text-center"
      >
        <div className="max-w-[1160px] mx-auto">
          <h2 className="font-display font-extrabold text-[clamp(28px,5.6vw,44px)] leading-[1.08] tracking-[-0.03em] text-[#0B1220] mb-10">
            {isFr ? 'À lire avant de postuler' : 'Read before you apply'}
          </h2>

          {/* Exact Reference 6-Column Asymmetric Responsive Editorial Grid:
              - Desktop (lg): 6 cols -> First 2 cards span 3 cols (2:1 wide thumb), next 6 cards span 2 cols (16:10 thumb)
              - Tablet (sm): 2 cols -> First 2 cards span 2 cols side-by-side (1.15fr / 1fr), rest 2-col
              - Mobile (<sm): Card 1 full-width vertical hero, rest compact horizontal rows (116px thumb + title) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-[14px] sm:gap-5 lg:gap-6 text-left">
            {CAREER_BLOG_GUIDES.map((guide, index) => {
              const isFeatured = index < 2;
              const isFirst = index === 0;
              const title = isFr ? guide.titleFr : guide.titleEn;
              const cat = isFr ? guide.categoryFr : guide.categoryEn;
              const readTime = isFr ? guide.readTimeFr : guide.readTimeEn;

              const cardGridClass = isFirst
                ? 'grid-cols-1 gap-4 p-[9px] pb-5 sm:col-span-2 sm:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] sm:items-center sm:gap-7 sm:p-[10px] lg:col-span-3 lg:grid-cols-1 lg:items-start lg:content-start lg:gap-[18px] lg:p-[10px] lg:pb-6'
                : isFeatured
                  ? 'grid-cols-[116px_minmax(0,1fr)] gap-[14px] items-center p-[9px] sm:col-span-2 sm:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] sm:items-center sm:gap-7 sm:p-[10px] lg:col-span-3 lg:grid-cols-1 lg:items-start lg:content-start lg:gap-[18px] lg:p-[10px] lg:pb-6'
                  : 'grid-cols-[116px_minmax(0,1fr)] gap-[14px] items-center p-[9px] sm:grid-cols-1 sm:items-start sm:content-start sm:gap-4 sm:p-[10px] sm:pb-5 lg:col-span-2';

              const thumbAspectClass = isFeatured
                ? 'aspect-[16/10] lg:aspect-[2/1]'
                : 'aspect-[16/10]';

              const titleSizeClass = isFirst
                ? 'text-[20px] leading-[1.22] px-2 sm:px-0 sm:pr-5 sm:text-[clamp(22px,3vw,28px)] sm:leading-[1.16] sm:tracking-[-0.03em] lg:px-[10px] lg:text-[22px] lg:leading-[1.22]'
                : isFeatured
                  ? 'text-[15.5px] leading-[1.3] pr-2 sm:pr-5 sm:text-[clamp(22px,3vw,28px)] sm:leading-[1.16] sm:tracking-[-0.03em] lg:px-[10px] lg:text-[22px] lg:leading-[1.22]'
                  : 'text-[15.5px] leading-[1.3] pr-2 sm:px-[10px] sm:text-[18px] sm:leading-[1.28]';

              return (
                <button
                  key={guide.id}
                  type="button"
                  onClick={() => setActiveGuide(guide)}
                  className={`group grid bg-white border border-[#E4E9F2] rounded-[20px] sm:rounded-[22px] shadow-[var(--jf-card-sh)] text-left text-[#0B1220] transition-all duration-200 hover:-translate-y-1 hover:shadow-[var(--jf-lift-sh)] hover:border-[#DCE7FF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-2 cursor-pointer ${cardGridClass}`}
                >
                  <span
                    className={`block relative w-full ${thumbAspectClass} rounded-[13px] sm:rounded-[14px] overflow-hidden bg-[#EEF4FF]`}
                    aria-hidden="true"
                  >
                    <BlogEditorialArt artKey={guide.artKey} />
                  </span>

                  <span className="flex flex-col gap-2 min-w-0">
                    <span
                      className={`font-display font-bold tracking-[-0.02em] text-[#0B1220] group-hover:text-[#1D4ED8] transition-colors break-words ${titleSizeClass}`}
                    >
                      {title}
                    </span>
                    <span
                      className={`hidden sm:flex items-center gap-2 text-xs text-[#7C899C] font-medium ${
                        isFeatured ? 'sm:px-0 lg:px-[10px]' : 'sm:px-[10px]'
                      }`}
                    >
                      <span>{cat}</span>
                      <span aria-hidden="true">·</span>
                      <span>{readTime}</span>
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setLibraryOpen(true)}
            className="group inline-flex items-center gap-2.5 mt-9 h-[50px] px-6 bg-white border border-[#E4E9F2] rounded-[14px] shadow-[var(--jf-card-sh)] text-[15px] font-semibold tracking-[-0.01em] text-[#0B1220] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[var(--jf-lift-sh)] hover:border-[#DCE7FF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-2 cursor-pointer"
          >
            <span>{isFr ? 'Voir tous les articles' : 'View all articles'}</span>
            <ArrowRight className="w-4 h-4 text-[#2563EB] transition-transform duration-200 group-hover:translate-x-1" />
          </button>
        </div>
      </section>

      {/* Full Searchable Editorial Library Modal ("Voir tous les articles") */}
      {libraryOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/60 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label={isFr ? 'Bibliothèque éditoriale JOBFOUNDS' : 'JOBFOUNDS Editorial Library'}
        >
          <div className="w-full max-w-4xl max-h-[88vh] bg-[#F6F9FE] border border-[#E4E9F2] rounded-[24px] shadow-[var(--jf-drop-sh)] flex flex-col overflow-hidden">
            <div className="px-6 py-5 bg-white border-b border-[#E4E9F2] flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.06em] text-[#1D4ED8]">
                  {isFr ? 'Guides éditoriaux JOBFOUNDS' : 'JOBFOUNDS Editorial Guides'}
                </p>
                <h3 className="font-display text-xl sm:text-2xl font-extrabold text-[#0B1220] mt-0.5">
                  {isFr ? 'Tous nos guides emploi & carrière internationale' : 'All international career & hiring guides'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setLibraryOpen(false)}
                aria-label={isFr ? 'Fermer' : 'Close'}
                className="p-2 rounded-[12px] text-[#4A5568] hover:text-[#0B1220] hover:bg-[#F6F9FE] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-6 py-4 bg-white border-b border-[#E4E9F2] space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-[#7C899C] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={libraryQuery}
                  onChange={(e) => setLibraryQuery(e.target.value)}
                  placeholder={isFr ? 'Rechercher un sujet (ATS, visa, entretien, télétravail…)' : 'Search a topic (ATS, visa, interview, remote…)'}
                  className="w-full h-11 pl-10 pr-4 rounded-[12px] bg-[#F6F9FE] border border-[#E4E9F2] text-sm text-[#0B1220] placeholder:text-[#7C899C] focus:outline-none focus:bg-white focus:border-[#2563EB] focus:ring-4 focus:ring-[#2563EB]/12"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setLibraryCategory('all')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-[10px] transition-colors cursor-pointer ${
                    libraryCategory === 'all'
                      ? 'bg-[#0B1220] text-white'
                      : 'bg-[#F6F9FE] text-[#4A5568] hover:text-[#0B1220]'
                  }`}
                >
                  {isFr ? 'Tous les sujets' : 'All topics'}
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setLibraryCategory(cat)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-[10px] transition-colors cursor-pointer ${
                      libraryCategory === cat
                        ? 'bg-[#2563EB] text-white'
                        : 'bg-[#F6F9FE] text-[#4A5568] hover:text-[#0B1220]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-6 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredLibraryGuides.map((guide) => (
                <button
                  key={guide.id}
                  type="button"
                  onClick={() => {
                    setLibraryOpen(false);
                    setActiveGuide(guide);
                  }}
                  className="group flex flex-col bg-white border border-[#E4E9F2] rounded-[20px] p-3 text-left shadow-[var(--jf-card-sh)] hover:-translate-y-0.5 hover:shadow-[var(--jf-lift-sh)] hover:border-[#DCE7FF] transition-all cursor-pointer"
                >
                  <span className="block w-full aspect-[16/10] rounded-[13px] overflow-hidden bg-[#EEF4FF] mb-3.5">
                    <BlogEditorialArt artKey={guide.artKey} />
                  </span>
                  <div className="px-2 pb-2 flex-1 flex flex-col">
                    <div className="text-xs text-[#7C899C] font-medium mb-1.5">
                      {isFr ? guide.categoryFr : guide.categoryEn} · {isFr ? guide.readTimeFr : guide.readTimeEn}
                    </div>
                    <h4 className="font-display font-bold text-[17px] leading-[1.3] text-[#0B1220] group-hover:text-[#1D4ED8] transition-colors mb-2">
                      {isFr ? guide.titleFr : guide.titleEn}
                    </h4>
                    <p className="text-sm text-[#4A5568] leading-relaxed line-clamp-2">
                      {isFr ? guide.summaryFr : guide.summaryEn}
                    </p>
                  </div>
                </button>
              ))}
              {filteredLibraryGuides.length === 0 && (
                <div className="md:col-span-2 py-10 text-center text-sm text-[#4A5568]">
                  {isFr ? 'Aucun guide ne correspond à votre recherche.' : 'No editorial guide matches your search.'}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full Guide Reader Modal */}
      {activeGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/60 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label={isFr ? activeGuide.titleFr : activeGuide.titleEn}
        >
          <div className="w-full max-w-2xl max-h-[88vh] bg-white border border-[#E4E9F2] rounded-[24px] shadow-[var(--jf-drop-sh)] flex flex-col overflow-hidden">
            <div className="relative h-44 sm:h-52 w-full bg-[#EEF4FF] shrink-0">
              <BlogEditorialArt artKey={activeGuide.artKey} />
              <button
                type="button"
                onClick={() => setActiveGuide(null)}
                aria-label={isFr ? 'Fermer le guide' : 'Close guide'}
                className="absolute top-4 right-4 w-9 h-9 rounded-full bg-white/95 border border-[#E4E9F2] text-[#0B1220] flex items-center justify-center shadow-sm hover:bg-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 sm:p-8 overflow-y-auto space-y-5">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#7C899C]">
                <span className="text-[#1D4ED8] font-semibold">
                  {isFr ? 'Guide éditorial JOBFOUNDS' : 'JOBFOUNDS Editorial Guide'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{isFr ? activeGuide.categoryFr : activeGuide.categoryEn}</span>
                <span aria-hidden="true">·</span>
                <span>{isFr ? activeGuide.readTimeFr : activeGuide.readTimeEn}</span>
              </div>

              <h3 className="font-display text-2xl sm:text-[28px] font-extrabold leading-[1.18] tracking-[-0.03em] text-[#0B1220]">
                {isFr ? activeGuide.titleFr : activeGuide.titleEn}
              </h3>

              <p className="text-[15px] leading-[1.7] text-[#4A5568]">
                {isFr ? activeGuide.summaryFr : activeGuide.summaryEn}
              </p>

              <div className="space-y-4 pt-2 border-t border-[#E4E9F2]">
                {(isFr ? activeGuide.sectionsFr : activeGuide.sectionsEn).map((sec) => (
                  <div key={sec.heading} className="space-y-1.5">
                    <h4 className="font-display text-base font-bold text-[#0B1220]">{sec.heading}</h4>
                    <p className="text-[14.5px] leading-[1.7] text-[#4A5568]">{sec.body}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="px-6 sm:px-8 py-4 bg-[#F6F9FE] border-t border-[#E4E9F2] flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  const targetTab = activeGuide.ctaTab;
                  const targetSub = activeGuide.ctaSubTab;
                  setActiveGuide(null);
                  onNavigate(targetTab, targetSub);
                }}
                className="inline-flex items-center gap-2 h-11 px-5 rounded-[12px] text-sm font-bold gop-grad-btn cursor-pointer"
              >
                <BookOpen className="w-4 h-4" />
                <span>{isFr ? activeGuide.ctaLabelFr : activeGuide.ctaLabelEn}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setActiveGuide(null)}
                className="h-11 px-4 rounded-[12px] text-sm font-semibold text-[#4A5568] hover:text-[#0B1220] hover:bg-white border border-transparent hover:border-[#E4E9F2] transition-colors cursor-pointer"
              >
                {isFr ? 'Fermer' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
