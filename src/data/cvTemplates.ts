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
  secondaryAccent?: string;
  defaultFont: CvFontFamily;
  defaultLayout: CvLayoutMode;
  hasPhoto: boolean;
  headerStyle: 'clean' | 'accent-bar' | 'dark-banner' | 'centered' | 'mono-grid' | 'split-accent';
}

export const CV_ACCENT_PALETTE: Array<{ nameFr: string; nameEn: string; hex: string }> = [
  { nameFr: 'Sauge Éditorial', nameEn: 'Editorial Sage', hex: '#749982' },
  { nameFr: 'Marine & Or', nameEn: 'Executive Navy', hex: '#1B273A' },
  { nameFr: 'Sable Taupe', nameEn: 'Warm Sand Taupe', hex: '#B89578' },
  { nameFr: 'Sarcelle Profond', nameEn: 'Deep Teal', hex: '#005F63' },
  { nameFr: 'Bleu Royal', nameEn: 'Royal Blue', hex: '#003366' },
  { nameFr: 'Turquoise Vif', nameEn: 'Vivid Turquoise', hex: '#00A89D' },
  { nameFr: 'Minuit Élégant', nameEn: 'Midnight Slate', hex: '#1C2538' },
  { nameFr: 'Bleu Pétrole', nameEn: 'Petrol Blue', hex: '#0B4D61' },
  { nameFr: 'Cobalt Moderne', nameEn: 'Modern Cobalt', hex: '#3B66F5' },
  { nameFr: 'Anthracite Olive', nameEn: 'Olive Charcoal', hex: '#3D3F3D' },
  { nameFr: 'Azur Panoramique', nameEn: 'Azure Skyline', hex: '#0B4FDE' },
  { nameFr: 'Bleu Acier Classique', nameEn: 'Classic Steel Blue', hex: '#3B6291' },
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
  { id: 'sidebar', labelFr: 'Colonne latérale', labelEn: 'Sidebar Layout' },
  { id: 'single', labelFr: '1 colonne (ATS optimal)', labelEn: 'Single Column (ATS Optimal)' },
  { id: 'split', labelFr: 'Structure 2 zones', labelEn: 'Structured Split' },
];

/**
 * Standard ATS templates included in Free & Professional plans.
 * All remaining signature JOBFOUNDS templates require Plan Premium (canUseProCvTemplates).
 */
export const STANDARD_CV_TEMPLATE_IDS = new Set<string>([
  'modern',
  'classic',
  'minimalist',
  'standard',
  'structured',
]);

export function isProCvTemplate(templateId?: string | null): boolean {
  if (!templateId) return false;
  return !STANDARD_CV_TEMPLATE_IDS.has(String(templateId));
}

/**
 * The 13 authentic, fully editable professional CV templates.
 * Canonical template IDs are preserved for full Firestore & export compatibility.
 */
export const CV_TEMPLATES: CvTemplateDefinition[] = [
  {
    id: 'modern',
    nameFr: 'Sauge Éditorial',
    nameEn: 'Sage Editorial',
    categoryGroup: 'business_creative',
    descriptionFr:
      'Colonne latérale vert sauge avec photo carrée, bandeaux blancs nets et typographie éditoriale raffinée sur fond crème.',
    descriptionEn:
      'Sage-green sidebar with square portrait frame, crisp white section bars, and refined editorial serif typography on warm cream.',
    sectorsFr: ['Gestion de projet', 'Communication', 'Marketing', 'RH'],
    sectorsEn: ['Project Mgmt', 'Communications', 'Marketing', 'HR'],
    atsScore: 95,
    atsLabelFr: 'ATS 95 % · Modifiable',
    atsLabelEn: 'ATS 95% · Editable',
    defaultAccent: '#749982',
    secondaryAccent: '#F7F5F0',
    defaultFont: 'sans',
    defaultLayout: 'sidebar',
    hasPhoto: true,
    headerStyle: 'split-accent',
  },
  {
    id: 'executive',
    nameFr: 'Marine & Or Exécutif',
    nameEn: 'Navy & Gold Executive',
    categoryGroup: 'executive_finance',
    descriptionFr:
      'Rubans diagonaux marine et or, photo circulaire cerclée d’or, barres de compétences et bandeaux sombres haute prestance.',
    descriptionEn:
      'Diagonal navy-and-gold corner ribbons, gold-ringed circular portrait, skill progress bars, and bold dark section banners.',
    sectorsFr: ['Direction', 'Management', 'Marketing Digital', 'Conseil'],
    sectorsEn: ['Executive', 'Management', 'Digital Marketing', 'Consulting'],
    atsScore: 94,
    atsLabelFr: 'ATS 94 % · Modifiable',
    atsLabelEn: 'ATS 94% · Editable',
    defaultAccent: '#1B273A',
    secondaryAccent: '#A68940',
    defaultFont: 'sans',
    defaultLayout: 'sidebar',
    hasPhoto: true,
    headerStyle: 'accent-bar',
  },
  {
    id: 'academic',
    nameFr: 'Sable Chronologique',
    nameEn: 'Warm Sand Timeline',
    categoryGroup: 'general',
    descriptionFr:
      'Colonne sable chaleureuse avec photo circulaire et profil détaillé, associée à une frise chronologique épurée à droite.',
    descriptionEn:
      'Warm sand left sidebar with circular portrait and full bio, paired with a crisp hollow-dot vertical timeline on the right.',
    sectorsFr: ['Polyvalent', 'Conseil', 'RH', 'Administration', 'Services'],
    sectorsEn: ['All Sectors', 'Consulting', 'HR', 'Administration', 'Services'],
    atsScore: 96,
    atsLabelFr: 'ATS 96 % · Modifiable',
    atsLabelEn: 'ATS 96% · Editable',
    defaultAccent: '#B89578',
    secondaryAccent: '#EAE2DA',
    defaultFont: 'sans',
    defaultLayout: 'sidebar',
    hasPhoto: true,
    headerStyle: 'clean',
  },
  {
    id: 'engineer',
    nameFr: 'Sarcelle Structuré',
    nameEn: 'Deep Teal Structured',
    categoryGroup: 'tech_engineering',
    descriptionFr:
      'Bandeau horizontal vert sarcelle mettant en valeur l’intitulé du poste, colonne latérale bleu glacier et listes à coches nettes.',
    descriptionEn:
      'Full-width deep teal role banner overlapped by a circular portrait, pale ice sidebar, and clean checkmark skill lists.',
    sectorsFr: ['Ingénierie', 'Operations', 'Gestion', 'Industrie', 'Tech'],
    sectorsEn: ['Engineering', 'Operations', 'Management', 'Industry', 'Tech'],
    atsScore: 96,
    atsLabelFr: 'ATS 96 % · Modifiable',
    atsLabelEn: 'ATS 96% · Editable',
    defaultAccent: '#005F63',
    secondaryAccent: '#EBF2F5',
    defaultFont: 'sans',
    defaultLayout: 'sidebar',
    hasPhoto: true,
    headerStyle: 'dark-banner',
  },
  {
    id: 'tech',
    nameFr: 'Azur Vague Dynamique',
    nameEn: 'Royal Blue Wave',
    categoryGroup: 'tech_engineering',
    descriptionFr:
      'Vagues géométriques bleu marine et cyan, titres capsules dynamiques, frise verticale et jauges visuelles pour logiciels et compétences.',
    descriptionEn:
      'Dynamic navy-and-cyan geometric waves, pill section headers, vertical experience timeline, and software proficiency bars.',
    sectorsFr: ['Design & Web', 'Tech / IT', 'Digital', 'Création', 'Produit'],
    sectorsEn: ['Design & Web', 'Tech / IT', 'Digital', 'Creative', 'Product'],
    atsScore: 93,
    atsLabelFr: 'ATS 93 % · Modifiable',
    atsLabelEn: 'ATS 93% · Editable',
    defaultAccent: '#003366',
    secondaryAccent: '#00AEEF',
    defaultFont: 'sans',
    defaultLayout: 'sidebar',
    hasPhoto: true,
    headerStyle: 'dark-banner',
  },
  {
    id: 'creative',
    nameFr: 'Turquoise Géométrique',
    nameEn: 'Turquoise Geometric',
    categoryGroup: 'business_creative',
    descriptionFr:
      'En-tête et pied de page facettés turquoise, photo cerclée, bandeaux asymétriques, frises verticales et anneaux circulaires de langues.',
    descriptionEn:
      'Faceted turquoise header & footer waves, bold ringed portrait, curved section banners, timeline, and circular language gauges.',
    sectorsFr: ['Créatif', 'Communication', 'UX / UI', 'Événementiel', 'Médias'],
    sectorsEn: ['Creative', 'Communications', 'UX / UI', 'Events', 'Media'],
    atsScore: 92,
    atsLabelFr: 'ATS 92 % · Modifiable',
    atsLabelEn: 'ATS 92% · Editable',
    defaultAccent: '#00A89D',
    secondaryAccent: '#0D7F76',
    defaultFont: 'sans',
    defaultLayout: 'sidebar',
    hasPhoto: true,
    headerStyle: 'dark-banner',
  },
  {
    id: 'finance',
    nameFr: 'Élégance Minuit',
    nameEn: 'Midnight Elegance',
    categoryGroup: 'executive_finance',
    descriptionFr:
      'Colonne bleu nuit contrastée avec notations par points, en-têtes arrondis sobres, frise chronologique et grille de compétences 3 colonnes.',
    descriptionEn:
      'Deep midnight sidebar with 5-dot proficiency indicators, outlined tab headers, timeline, and a 3-column skills matrix.',
    sectorsFr: ['Commerce', 'Finance', 'Audit', 'Direction Commerciale', 'Conseil'],
    sectorsEn: ['Commercial', 'Finance', 'Audit', 'Sales Leadership', 'Consulting'],
    atsScore: 95,
    atsLabelFr: 'ATS 95 % · Modifiable',
    atsLabelEn: 'ATS 95% · Editable',
    defaultAccent: '#1C2538',
    secondaryAccent: '#F2F2F2',
    defaultFont: 'sans',
    defaultLayout: 'sidebar',
    hasPhoto: true,
    headerStyle: 'dark-banner',
  },
  {
    id: 'student',
    nameFr: 'Pétrole Exécutif',
    nameEn: 'Petrol Gradient Banner',
    categoryGroup: 'general',
    descriptionFr:
      'Grand bandeau dégradé bleu pétrole avec coordonnées icônées sur 3 colonnes, photo carrée près du profil et lecture fluide 1 colonne.',
    descriptionEn:
      'Rich petrol-teal gradient header with 3-column contact strip, portrait beside profile summary, and crisp single-column body.',
    sectorsFr: ['Hôtellerie', 'Restauration', 'Service Client', 'Premier emploi', 'Tous secteurs'],
    sectorsEn: ['Hospitality', 'Customer Service', 'Operations', 'Early Career', 'All Sectors'],
    atsScore: 98,
    atsLabelFr: 'ATS 98 % · Optimal',
    atsLabelEn: 'ATS 98% · Optimal',
    defaultAccent: '#0B4D61',
    secondaryAccent: '#348FA6',
    defaultFont: 'sans',
    defaultLayout: 'single',
    hasPhoto: true,
    headerStyle: 'dark-banner',
  },
  {
    id: 'minimalist',
    nameFr: 'Atelier Minimaliste (Sans photo)',
    nameEn: 'Minimalist Slab-Serif (No Photo)',
    categoryGroup: 'general',
    descriptionFr:
      'Mise en page 100 % ATS sans photo : typographie serif affirmée, coordonnées alignées à droite avec icônes sarcelle et filets fins.',
    descriptionEn:
      'Photo-free ATS-optimal single-column design with bold slab-serif headings, right-aligned teal contact icons, and crisp dividers.',
    sectorsFr: ['Tech', 'Finance', 'Conseil', 'International', 'Tous secteurs'],
    sectorsEn: ['Tech', 'Finance', 'Consulting', 'International', 'All Sectors'],
    atsScore: 99,
    atsLabelFr: 'ATS 99 % · Optimal',
    atsLabelEn: 'ATS 99% · Optimal',
    defaultAccent: '#1F7A8C',
    secondaryAccent: '#1E293B',
    defaultFont: 'serif',
    defaultLayout: 'single',
    hasPhoto: false,
    headerStyle: 'clean',
  },
  {
    id: 'sales',
    nameFr: 'Cobalt Chronologique',
    nameEn: 'Cobalt Modern Timeline',
    categoryGroup: 'business_creative',
    descriptionFr:
      'Design suisse blanc ultra-lisible avec accents bleu cobalt, photo circulaire à droite, barres fines et frise bleue verticale.',
    descriptionEn:
      'Crisp Swiss-modern white sheet with royal cobalt accents, top-right circular portrait, sleek skill bars, and blue timeline.',
    sectorsFr: ['Vente & Retail', 'Luxe', 'Relation Client', 'Business Dev', 'Digital'],
    sectorsEn: ['Sales & Retail', 'Luxury', 'Client Relations', 'Business Dev', 'Digital'],
    atsScore: 97,
    atsLabelFr: 'ATS 97 % · Modifiable',
    atsLabelEn: 'ATS 97% · Editable',
    defaultAccent: '#3B66F5',
    secondaryAccent: '#EEF2FF',
    defaultFont: 'sans',
    defaultLayout: 'split',
    hasPhoto: true,
    headerStyle: 'clean',
  },
  {
    id: 'marketing',
    nameFr: 'Olive Graphique',
    nameEn: 'Olive Monochrome',
    categoryGroup: 'business_creative',
    descriptionFr:
      'Colonne gris-olive minimaliste avec monogramme géométrique, titres majuscules espacés et bandeaux anthracite très lisibles.',
    descriptionEn:
      'Muted olive-gray sidebar with geometric emblem, tracked uppercase typography, and high-contrast charcoal section banners.',
    sectorsFr: ['Réseaux Sociaux', 'Contenu', 'Marketing', 'Journalisme', 'Studio'],
    sectorsEn: ['Social Media', 'Content', 'Marketing', 'Journalism', 'Studio'],
    atsScore: 96,
    atsLabelFr: 'ATS 96 % · Modifiable',
    atsLabelEn: 'ATS 96% · Editable',
    defaultAccent: '#3D3F3D',
    secondaryAccent: '#D3D8D1',
    defaultFont: 'sans',
    defaultLayout: 'sidebar',
    hasPhoto: false,
    headerStyle: 'split-accent',
  },
  {
    id: 'international',
    nameFr: 'Azur Panoramique',
    nameEn: 'Azure Skyline Banner',
    categoryGroup: 'academic_global',
    descriptionFr:
      'Bandeau supérieur bleu azur graphique avec photo encadrée blanc, bloc profil/contact séparé par filet vertical et corps très clair.',
    descriptionEn:
      'Vibrant electric-blue architectural banner with framed square portrait, split profile & contact header, and clean body sections.',
    sectorsFr: ['Cosmétique & Retail', 'Vente', 'International', 'Services', 'Tourisme'],
    sectorsEn: ['Retail & Beauty', 'Sales', 'International', 'Services', 'Hospitality'],
    atsScore: 97,
    atsLabelFr: 'ATS 97 % · Modifiable',
    atsLabelEn: 'ATS 97% · Editable',
    defaultAccent: '#0B4FDE',
    secondaryAccent: '#2176FF',
    defaultFont: 'sans',
    defaultLayout: 'single',
    hasPhoto: true,
    headerStyle: 'dark-banner',
  },
  {
    id: 'classic',
    nameFr: 'Cadre Classique Bleu (Sans photo)',
    nameEn: 'Classic Framed Blue (No Photo)',
    categoryGroup: 'academic_global',
    descriptionFr:
      'Encadrement bleu acier traditionnel, typographie serif institutionnelle, rubans demi-largeur et dates alignées par barre verticale.',
    descriptionEn:
      'Traditional steel-blue outer frame, institutional serif typography, flush-left blue ribbon headings, and date-pipe alignment.',
    sectorsFr: ['Administration', 'Bureau', 'Fonction Publique', 'Canada / Québec', 'Tous secteurs'],
    sectorsEn: ['Administration', 'Office & Ops', 'Public Sector', 'North America', 'All Sectors'],
    atsScore: 99,
    atsLabelFr: 'ATS 99 % · Optimal',
    atsLabelEn: 'ATS 99% · Optimal',
    defaultAccent: '#3B6291',
    secondaryAccent: '#FFFFFF',
    defaultFont: 'serif',
    defaultLayout: 'single',
    hasPhoto: false,
    headerStyle: 'accent-bar',
  },
];

export function resolveCvTemplate(templateId?: CvTemplateId): CvTemplateDefinition {
  if (templateId === 'standard') return CV_TEMPLATES.find((t) => t.id === 'classic') || CV_TEMPLATES[0];
  if (templateId === 'structured') return CV_TEMPLATES.find((t) => t.id === 'modern') || CV_TEMPLATES[0];
  return CV_TEMPLATES.find((t) => t.id === templateId) || CV_TEMPLATES[0];
}

const CV_PHOTO_STORAGE_PREFIX = 'jobfounds_cv_photo_v1_';

export function loadCvPhoto(cvId?: string): string {
  if (!cvId || typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(`${CV_PHOTO_STORAGE_PREFIX}${cvId}`) || '';
  } catch {
    return '';
  }
}

export function saveCvPhoto(cvId: string, dataUrl: string | null): void {
  if (!cvId || typeof window === 'undefined') return;
  try {
    const key = `${CV_PHOTO_STORAGE_PREFIX}${cvId}`;
    if (!dataUrl) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, dataUrl);
    }
  } catch {
    // Ignore storage quota errors silently
  }
}

export function getSamplePreviewCv(lang: string): CvDocument {
  const isFr = lang === 'fr';
  return {
    id: 'sample_preview',
    versionName: isFr ? 'Aperçu modèle' : 'Template Preview',
    updatedAt: new Date().toISOString().slice(0, 10),
    template: 'modern',
    fullName: isFr ? 'Camille Laurent' : 'Jordan Bennett',
    headline: isFr
      ? 'Chargée de Projet & Opérations'
      : 'Senior Project & Operations Lead',
    email: 'camille.laurent@exemple.fr',
    phone: '+33 6 12 34 56 78',
    location: isFr ? 'Paris, France' : 'London, UK',
    linkedin: 'linkedin.com/in/camille-laurent',
    summary: isFr
      ? 'Professionnelle dynamique et organisée avec 7 ans d’expérience en coordination de projets, relation client et amélioration continue. Orientée résultats avec rigueur et esprit d’équipe.'
      : 'Dynamic and organized specialist with 7 years leading cross-functional projects, client operations, and measurable process improvements.',
    experiences: [
      {
        id: 'sample_1',
        role: isFr ? 'Chargée de Projet Senior' : 'Senior Project Lead',
        company: 'Groupe Horizon',
        location: isFr ? 'Paris' : 'London',
        period: isFr ? '2021 – Présent' : '2021 – Present',
        highlights: isFr
          ? [
              'Pilotage complet de projets multi-équipes et suivi budgétaire de 4 filiales.',
              'Réduction de 28 % des délais opérationnels grâce à la standardisation.',
            ]
          : [
              'Led cross-functional rollout across 4 subsidiaries with full budget ownership.',
              'Reduced operational turnaround time by 28% via workflow standardization.',
            ],
      },
      {
        id: 'sample_2',
        role: isFr ? 'Coordinatrice Opérations' : 'Operations Coordinator',
        company: 'Atlas Services',
        location: isFr ? 'Lyon' : 'Manchester',
        period: '2018 – 2021',
        highlights: isFr
          ? [
              'Création des tableaux de bord KPI et animation des revues hebdomadaires.',
              'Coordination des prestataires externes et fidélisation de 40 comptes clés.',
            ]
          : [
              'Built weekly KPI dashboards and managed 40 strategic client accounts.',
            ],
      },
    ],
    education: [
      {
        id: 'edu_s1',
        degree: isFr ? 'Master Management & Communication' : 'MSc Management & Strategy',
        institution: isFr ? 'Université Paris-Dauphine' : 'University of Manchester',
        year: '2016 – 2018',
      },
      {
        id: 'edu_s2',
        degree: isFr ? 'Licence Gestion & Marketing' : 'BA Business & Marketing',
        institution: isFr ? 'Université de Lyon' : 'University of Leeds',
        year: '2013 – 2016',
      },
    ],
    skills: isFr
      ? ['Gestion de projet', 'Communication', 'Analyse KPI', 'Pack Office', 'Budget & P&L', 'Agile / Scrum']
      : ['Project Mgmt', 'Communications', 'KPI Analytics', 'MS Office', 'Budgeting', 'Agile / Scrum'],
    softSkills: isFr ? ['Leadership', 'Créativité', 'Organisation', 'Esprit d’équipe'] : ['Leadership', 'Creativity', 'Organization', 'Teamwork'],
    languages: isFr ? ['Français – Natif', 'Anglais – Courant', 'Espagnol – Intermédiaire'] : ['English – Native', 'French – Fluent', 'Spanish – Intermediate'],
    certifications: [
      { id: 'c1', name: 'PMP — Project Management Professional', issuer: 'PMI', year: '2023' },
    ],
    projects: [
      {
        id: 'p1',
        name: isFr ? 'Refonte Portail Clients' : 'Client Portal Launch',
        period: '2024',
        description: isFr
          ? 'Déploiement bilingue adopté par 15 000 utilisateurs actifs.'
          : 'Bilingual platform launch adopted by 15,000 active users.',
      },
    ],
    otherInfo: isFr ? 'Voyages · Lecture · Photographie · Natation' : 'Travel · Reading · Photography · Swimming',
  };
}
