import { CvDocument, CvFontFamily, CvLayoutMode, CvTemplateId } from '../types';

export interface CvTemplateDefinition {
  id: Exclude<CvTemplateId, 'standard' | 'structured'>;
  nameFr: string;
  nameEn: string;
  categoryGroup: 'general' | 'executive_finance' | 'tech_engineering' | 'business_creative' | 'academic_global';
  descriptionFr: string;
  descriptionEn: string;
  sectorsFr: string[];
  sectorsEn: string[];
  atsScore: number;
  atsLabelFr: string;
  atsLabelEn: string;
  defaultAccent: string;
  defaultFont: CvFontFamily;
  defaultLayout: CvLayoutMode;
  headerStyle: 'clean' | 'accent-bar' | 'dark-banner' | 'centered' | 'mono-grid' | 'split-accent';
}

export const CV_ACCENT_PALETTE: Array<{ nameFr: string; nameEn: string; hex: string }> = [
  { nameFr: 'Marine Exécutif', nameEn: 'Executive Navy', hex: '#06132F' },
  { nameFr: 'Bleu JOBFOUNDS', nameEn: 'JOBFOUNDS Blue', hex: '#102B52' },
  { nameFr: 'Azur Moderne', nameEn: 'Modern Azure', hex: '#287BC7' },
  { nameFr: 'Émeraude Sobre', nameEn: 'Slate Teal', hex: '#0F766E' },
  { nameFr: 'Cobalt Tech', nameEn: 'Tech Cobalt', hex: '#1D4ED8' },
  { nameFr: 'Anthracite', nameEn: 'Charcoal', hex: '#334155' },
  { nameFr: 'Bordeaux Cabinet', nameEn: 'Burgundy', hex: '#7F1D1D' },
  { nameFr: 'Indigo Studio', nameEn: 'Studio Indigo', hex: '#4338CA' },
];

export const CV_FONT_OPTIONS: Array<{
  id: CvFontFamily;
  labelFr: string;
  labelEn: string;
  cssClass: string;
}> = [
  { id: 'sans', labelFr: 'Sans-serif moderne', labelEn: 'Modern Sans', cssClass: 'font-sans' },
  { id: 'serif', labelFr: 'Serif éditorial', labelEn: 'Editorial Serif', cssClass: 'font-serif' },
  { id: 'mono', labelFr: 'Technique / Mono', labelEn: 'Technical Mono', cssClass: 'font-mono' },
];

export const CV_LAYOUT_OPTIONS: Array<{
  id: CvLayoutMode;
  labelFr: string;
  labelEn: string;
}> = [
  { id: 'single', labelFr: '1 colonne (ATS optimal)', labelEn: 'Single Column (ATS Optimal)' },
  { id: 'sidebar', labelFr: 'Colonne latérale', labelEn: 'Sidebar Layout' },
  { id: 'split', labelFr: 'En-tête structuré 2 zones', labelEn: 'Structured Split' },
];

export const CV_TEMPLATES: CvTemplateDefinition[] = [
  {
    id: 'classic',
    nameFr: 'Professionnel classique',
    nameEn: 'Classic Professional',
    categoryGroup: 'general',
    descriptionFr: 'Mise en page intemporelle, lisible en 6 secondes par tout recruteur et 100 % conforme aux logiciels ATS.',
    descriptionEn: 'Timeless single-column hierarchy built for instant recruiter scanning and maximum ATS parsing accuracy.',
    sectorsFr: ['Administration', 'Gestion', 'RH', 'Conseil', 'Tous secteurs'],
    sectorsEn: ['Administration', 'Management', 'HR', 'Consulting', 'All Sectors'],
    atsScore: 99,
    atsLabelFr: 'ATS 99 % · Optimal',
    atsLabelEn: 'ATS 99% · Optimal',
    defaultAccent: '#102B52',
    defaultFont: 'serif',
    defaultLayout: 'single',
    headerStyle: 'centered',
  },
  {
    id: 'modern',
    nameFr: 'Moderne',
    nameEn: 'Modern Structured',
    categoryGroup: 'general',
    descriptionFr: 'Bandeau supérieur raffiné avec séparateurs nets et colonne latérale équilibrée pour valoriser compétences et langues.',
    descriptionEn: 'Clean contemporary banner with balanced sidebar highlighting core skills, languages, and certifications.',
    sectorsFr: ['Produit', 'Digital', 'Operations', 'Tech', 'Services'],
    sectorsEn: ['Product', 'Digital', 'Operations', 'Tech', 'Services'],
    atsScore: 96,
    atsLabelFr: 'ATS 96 % · Très élevé',
    atsLabelEn: 'ATS 96% · Very High',
    defaultAccent: '#287BC7',
    defaultFont: 'sans',
    defaultLayout: 'sidebar',
    headerStyle: 'dark-banner',
  },
  {
    id: 'minimalist',
    nameFr: 'Minimaliste',
    nameEn: 'Minimalist Clean',
    categoryGroup: 'general',
    descriptionFr: 'Design ultra-épuré, respiration typographique et hiérarchie sobre sans surcharge visuelle.',
    descriptionEn: 'Ultra-clean typographic hierarchy with generous whitespace and zero visual clutter.',
    sectorsFr: ['Design', 'Architecture', 'Conseil', 'Tech', 'Startups'],
    sectorsEn: ['Design', 'Architecture', 'Consulting', 'Tech', 'Startups'],
    atsScore: 99,
    atsLabelFr: 'ATS 99 % · Optimal',
    atsLabelEn: 'ATS 99% · Optimal',
    defaultAccent: '#334155',
    defaultFont: 'sans',
    defaultLayout: 'single',
    headerStyle: 'clean',
  },
  {
    id: 'executive',
    nameFr: 'Exécutif / Direction',
    nameEn: 'Executive Leadership',
    categoryGroup: 'executive_finance',
    descriptionFr: 'Conçu pour cadres dirigeants, directeurs et managers seniors mettant l’accent sur l’impact stratégique et les résultats.',
    descriptionEn: 'Tailored for C-level leaders, directors, and senior managers emphasizing strategic impact and P&L outcomes.',
    sectorsFr: ['Direction Générale', 'Stratégie', 'Transformation', 'Board'],
    sectorsEn: ['Executive', 'Strategy', 'Transformation', 'Leadership'],
    atsScore: 98,
    atsLabelFr: 'ATS 98 % · Excellent',
    atsLabelEn: 'ATS 98% · Excellent',
    defaultAccent: '#06132F',
    defaultFont: 'serif',
    defaultLayout: 'single',
    headerStyle: 'accent-bar',
  },
  {
    id: 'tech',
    nameFr: 'Technique / Informatique',
    nameEn: 'Tech & Software',
    categoryGroup: 'tech_engineering',
    descriptionFr: 'Met en avant stack technique, projets clés, certifications cloud et réalisations mesurables pour ingénieurs logiciels et data.',
    descriptionEn: 'Highlights tech stack, key engineering projects, cloud certifications, and measurable delivery metrics.',
    sectorsFr: ['Développement', 'Cloud / DevOps', 'Data & IA', 'Cybersécurité'],
    sectorsEn: ['Software Dev', 'Cloud / DevOps', 'Data & AI', 'Cybersecurity'],
    atsScore: 97,
    atsLabelFr: 'ATS 97 % · Excellent',
    atsLabelEn: 'ATS 97% · Excellent',
    defaultAccent: '#1D4ED8',
    defaultFont: 'mono',
    defaultLayout: 'split',
    headerStyle: 'mono-grid',
  },
  {
    id: 'engineer',
    nameFr: 'Ingénieur',
    nameEn: 'Engineering & Industry',
    categoryGroup: 'tech_engineering',
    descriptionFr: 'Structure rigoureuse orientée projets industriels, normes techniques, certifications et responsabilités terrain.',
    descriptionEn: 'Rigorous engineering layout emphasizing industrial projects, standards, certifications, and technical leadership.',
    sectorsFr: ['Génie Civil', 'Mécanique', 'Énergie', 'Aéronautique', 'Industrie'],
    sectorsEn: ['Civil Eng.', 'Mechanical', 'Energy', 'Aerospace', 'Manufacturing'],
    atsScore: 97,
    atsLabelFr: 'ATS 97 % · Excellent',
    atsLabelEn: 'ATS 97% · Excellent',
    defaultAccent: '#0F766E',
    defaultFont: 'sans',
    defaultLayout: 'split',
    headerStyle: 'accent-bar',
  },
  {
    id: 'finance',
    nameFr: 'Finance et comptabilité',
    nameEn: 'Finance & Accounting',
    categoryGroup: 'executive_finance',
    descriptionFr: 'Présentation sobre et institutionnelle valorisant diplômes, certifications (CFA, CPA, DSCG) et réalisations chiffrées.',
    descriptionEn: 'Institutional precision format spotlighting financial credentials (CFA, CPA), audit scope, and quantified results.',
    sectorsFr: ['Banque', 'Audit', 'Comptabilité', 'Contrôle de gestion', 'M&A'],
    sectorsEn: ['Banking', 'Audit', 'Accounting', 'FP&A', 'Corporate Finance'],
    atsScore: 99,
    atsLabelFr: 'ATS 99 % · Optimal',
    atsLabelEn: 'ATS 99% · Optimal',
    defaultAccent: '#06132F',
    defaultFont: 'serif',
    defaultLayout: 'single',
    headerStyle: 'centered',
  },
  {
    id: 'marketing',
    nameFr: 'Marketing et communication',
    nameEn: 'Marketing & Brand',
    categoryGroup: 'business_creative',
    descriptionFr: 'Équilibre élégance éditoriale et clarté analytique pour mettre en avant campagnes, croissance et compétences digitales.',
    descriptionEn: 'Balances editorial poise with analytical clarity to showcase campaigns, growth KPIs, and digital channels.',
    sectorsFr: ['Marketing Digital', 'Communication', 'Brand', 'Growth', 'RP'],
    sectorsEn: ['Digital Marketing', 'Communications', 'Brand', 'Growth', 'PR'],
    atsScore: 95,
    atsLabelFr: 'ATS 95 % · Très élevé',
    atsLabelEn: 'ATS 95% · Very High',
    defaultAccent: '#4338CA',
    defaultFont: 'sans',
    defaultLayout: 'sidebar',
    headerStyle: 'split-accent',
  },
  {
    id: 'sales',
    nameFr: 'Commercial & Business Dev',
    nameEn: 'Sales & Business Dev',
    categoryGroup: 'business_creative',
    descriptionFr: 'Conçu pour faire ressortir immédiatement chiffres d’affaires, dépassements d’objectifs, grands comptes et négociations.',
    descriptionEn: 'Built to spotlight quota attainment, revenue impact, key account wins, and commercial expansion.',
    sectorsFr: ['Vente B2B', 'Account Management', 'Business Dev', 'Retail'],
    sectorsEn: ['B2B Sales', 'Account Mgmt', 'Business Dev', 'Retail'],
    atsScore: 97,
    atsLabelFr: 'ATS 97 % · Excellent',
    atsLabelEn: 'ATS 97% · Excellent',
    defaultAccent: '#7F1D1D',
    defaultFont: 'sans',
    defaultLayout: 'single',
    headerStyle: 'accent-bar',
  },
  {
    id: 'academic',
    nameFr: 'Académique & Recherche',
    nameEn: 'Academic & Research',
    categoryGroup: 'academic_global',
    descriptionFr: 'Format détaillé priorisant formations, diplômes, projets de recherche, publications, conférences et enseignements.',
    descriptionEn: 'Detailed scholarly structure prioritizing degrees, research projects, publications, grants, and teaching.',
    sectorsFr: ['Université', 'Recherche', 'Laboratoires', 'Santé', 'Institutions'],
    sectorsEn: ['Academia', 'Research', 'Labs', 'Healthcare', 'Institutions'],
    atsScore: 98,
    atsLabelFr: 'ATS 98 % · Excellent',
    atsLabelEn: 'ATS 98% · Excellent',
    defaultAccent: '#102B52',
    defaultFont: 'serif',
    defaultLayout: 'single',
    headerStyle: 'clean',
  },
  {
    id: 'student',
    nameFr: 'Étudiant / Premier emploi',
    nameEn: 'Student & Early Career',
    categoryGroup: 'general',
    descriptionFr: 'Met en avant formations, projets académiques, stages, langues et savoir-être pour convaincre dès la sortie d’études.',
    descriptionEn: 'Spotlights education, hands-on projects, internships, languages, and transferable strengths for early-career talent.',
    sectorsFr: ['Stages', 'Alternance', 'Jeunes Diplômés', 'Premier Emploi'],
    sectorsEn: ['Internships', 'Apprenticeships', 'Graduates', 'Entry-Level'],
    atsScore: 98,
    atsLabelFr: 'ATS 98 % · Excellent',
    atsLabelEn: 'ATS 98% · Excellent',
    defaultAccent: '#287BC7',
    defaultFont: 'sans',
    defaultLayout: 'split',
    headerStyle: 'clean',
  },
  {
    id: 'international',
    nameFr: 'International (Global / Anglo-saxon)',
    nameEn: 'International Global Standard',
    categoryGroup: 'academic_global',
    descriptionFr: 'Conforme aux standards internationaux (Europe, Amérique du Nord, UK, Moyen-Orient) : zéro photo, langues et mobilité visibles.',
    descriptionEn: 'Compliant with global hiring standards (US, Canada, UK, Europe, MENA): photo-free, clean ATS flow, languages upfront.',
    sectorsFr: ['Multinationales', 'ONG', 'Mobilité Internationale', 'Remote'],
    sectorsEn: ['Multinationals', 'NGOs', 'Global Mobility', 'Remote Roles'],
    atsScore: 99,
    atsLabelFr: 'ATS 99 % · Standard mondial',
    atsLabelEn: 'ATS 99% · Global Standard',
    defaultAccent: '#102B52',
    defaultFont: 'sans',
    defaultLayout: 'single',
    headerStyle: 'dark-banner',
  },
  {
    id: 'creative',
    nameFr: 'Créatif maîtrisé',
    nameEn: 'Refined Creative',
    categoryGroup: 'business_creative',
    descriptionFr: 'Identité visuelle affirmée avec bandeau contrasté et mise en avant de projets et portfolio tout en restant lisible par les ATS.',
    descriptionEn: 'Distinctive visual identity featuring bold accent framing and project showcase while preserving ATS text clarity.',
    sectorsFr: ['UX / UI', 'Direction Artistique', 'Médias', 'Événementiel', 'Mode'],
    sectorsEn: ['UX / UI', 'Art Direction', 'Media', 'Events', 'Creative'],
    atsScore: 93,
    atsLabelFr: 'ATS 93 % · Élevé',
    atsLabelEn: 'ATS 93% · High',
    defaultAccent: '#4338CA',
    defaultFont: 'sans',
    defaultLayout: 'sidebar',
    headerStyle: 'split-accent',
  },
];

export function resolveCvTemplate(templateId?: CvTemplateId): CvTemplateDefinition {
  if (templateId === 'standard') return CV_TEMPLATES[0]; // classic
  if (templateId === 'structured') return CV_TEMPLATES[1]; // modern
  return CV_TEMPLATES.find((t) => t.id === templateId) || CV_TEMPLATES[0];
}

export function getSamplePreviewCv(lang: string): CvDocument {
  const isFr = lang === 'fr';
  return {
    id: 'sample_preview',
    versionName: isFr ? 'Aperçu modèle' : 'Template Preview',
    updatedAt: new Date().toISOString().slice(0, 10),
    template: 'classic',
    fullName: isFr ? 'Camille Laurent' : 'Jordan Bennett',
    headline: isFr
      ? 'Responsable Produit & Operations Internationales'
      : 'Senior Product & International Operations Lead',
    email: 'contact@exemple-pro.com',
    phone: '+33 6 12 34 56 78',
    location: isFr ? 'Paris, France · Mobilité Internationale' : 'London, UK · International Mobility',
    linkedin: 'linkedin.com/in/profil-exemple',
    summary: isFr
      ? '7 ans d’expérience dans le pilotage de projets complexes et l’amélioration continue en environnement international. Coordination d’équipes pluridisciplinaires et livraison mesurable.'
      : '7 years leading cross-functional initiatives and operational scaling across European and North American markets with measurable delivery outcomes.',
    experiences: [
      {
        id: 'sample_1',
        role: isFr ? 'Chef de Projet Senior' : 'Senior Project Lead',
        company: 'Groupe Horizon',
        location: isFr ? 'Paris' : 'London',
        period: '2022 – Présent',
        highlights: isFr
          ? [
              'Pilotage d’un programme de déploiement multi-pays (4 filiales, équipe de 12 personnes).',
              'Réduction de 28 % des délais opérationnels grâce à la standardisation des processus.',
            ]
          : [
              'Led multi-country rollout across 4 subsidiaries managing a 12-person cross-functional team.',
              'Reduced operational cycle time by 28% through workflow standardization.',
            ],
      },
      {
        id: 'sample_2',
        role: isFr ? 'Analyste Operations' : 'Operations Analyst',
        company: 'Atlas Services',
        location: isFr ? 'Lyon' : 'Manchester',
        period: '2019 – 2022',
        highlights: isFr
          ? ['Mise en place des tableaux de bord KPI suivis par la direction générale.']
          : ['Built executive KPI reporting dashboards tracking weekly SLA performance.'],
      },
    ],
    education: [
      {
        id: 'edu_s1',
        degree: isFr ? 'Master Management & Stratégie' : 'MSc Management & Strategy',
        institution: isFr ? 'Université Paris-Dauphine' : 'University of Manchester',
        year: '2019',
      },
    ],
    skills: ['Gestion de projet', 'Analyse KPI', 'SQL', 'Agile / Scrum', 'Budget & P&L'],
    softSkills: isFr ? ['Leadership', 'Communication', 'Résolution de problèmes'] : ['Leadership', 'Communication', 'Problem Solving'],
    languages: isFr ? ['Français (Natif)', 'Anglais (C1)'] : ['English (Native)', 'French (C1)'],
    certifications: [
      { id: 'c1', name: 'PMP — Project Management Professional', issuer: 'PMI', year: '2023' },
    ],
    projects: [
      {
        id: 'p1',
        name: isFr ? 'Refonte Portail Clients' : 'Client Portal Modernization',
        period: '2024',
        description: isFr
          ? 'Déploiement bilingue adopté par 15 000 utilisateurs actifs.'
          : 'Bilingual platform launch adopted by 15,000 active users.',
      },
    ],
    otherInfo: '',
  };
}
