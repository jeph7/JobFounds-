import React from 'react';
import {
  Briefcase,
  Check,
  Globe,
  GraduationCap,
  Linkedin,
  Mail,
  MapPin,
  Phone,
  Sparkles,
  User,
} from 'lucide-react';
import { CvDocument, CvFontFamily, CvLayoutMode, CvTemplateId, Lang } from '../types';
import { loadCvPhoto, resolveCvTemplate } from '../data/cvTemplates';

interface CvDocumentRendererProps {
  cv: CvDocument;
  lang: Lang;
  templateOverride?: CvTemplateId;
  accentOverride?: string;
  fontOverride?: CvFontFamily;
  layoutOverride?: CvLayoutMode;
  miniature?: boolean;
}

const LABELS: Record<
  Lang,
  {
    profile: string;
    myProfile: string;
    objective: string;
    contact: string;
    contactMe: string;
    experience: string;
    education: string;
    skills: string;
    coreSkills: string;
    software: string;
    softSkills: string;
    languages: string;
    certifications: string;
    projects: string;
    interests: string;
    activities: string;
    phone: string;
    email: string;
    address: string;
  }
> = {
  fr: {
    profile: 'Profil',
    myProfile: 'Mon Profil',
    objective: 'Objectif de carrière',
    contact: 'Contact',
    contactMe: 'Contactez-moi !',
    experience: 'Expériences professionnelles',
    education: 'Formations',
    skills: 'Compétences',
    coreSkills: 'Compétences de base',
    software: 'Logiciels & Outils',
    softSkills: 'Personnalité',
    languages: 'Langues',
    certifications: 'Certifications & Prix',
    projects: 'Projets clés',
    interests: "Centres d'intérêt",
    activities: 'Activités & Autres',
    phone: 'Téléphone',
    email: 'Email',
    address: 'Adresse',
  },
  en: {
    profile: 'Profile',
    myProfile: 'My Profile',
    objective: 'Career Objective',
    contact: 'Contact',
    contactMe: 'Contact Me',
    experience: 'Professional Experience',
    education: 'Education',
    skills: 'Skills',
    coreSkills: 'Core Skills',
    software: 'Software & Tools',
    softSkills: 'Personality',
    languages: 'Languages',
    certifications: 'Certifications & Awards',
    projects: 'Key Projects',
    interests: 'Interests',
    activities: 'Activities & Other',
    phone: 'Phone',
    email: 'Email',
    address: 'Address',
  },
  es: {
    profile: 'Perfil',
    myProfile: 'Mi Perfil',
    objective: 'Objetivo profesional',
    contact: 'Contacto',
    contactMe: 'Contáctame',
    experience: 'Experiencia profesional',
    education: 'Formación',
    skills: 'Competencias',
    coreSkills: 'Competencias clave',
    software: 'Herramientas',
    softSkills: 'Personalidad',
    languages: 'Idiomas',
    certifications: 'Certificaciones',
    projects: 'Proyectos',
    interests: 'Intereses',
    activities: 'Actividades',
    phone: 'Teléfono',
    email: 'Email',
    address: 'Dirección',
  },
  de: {
    profile: 'Profil',
    myProfile: 'Mein Profil',
    objective: 'Karriereziel',
    contact: 'Kontakt',
    contactMe: 'Kontakt',
    experience: 'Berufserfahrung',
    education: 'Ausbildung',
    skills: 'Kompetenzen',
    coreSkills: 'Kernkompetenzen',
    software: 'Software & Tools',
    softSkills: 'Persönlichkeit',
    languages: 'Sprachen',
    certifications: 'Zertifizierungen',
    projects: 'Projekte',
    interests: 'Interessen',
    activities: 'Aktivitäten',
    phone: 'Telefon',
    email: 'E-Mail',
    address: 'Adresse',
  },
  pt: {
    profile: 'Perfil',
    myProfile: 'Meu Perfil',
    objective: 'Objetivo profissional',
    contact: 'Contato',
    contactMe: 'Contato',
    experience: 'Experiência profissional',
    education: 'Formação',
    skills: 'Competências',
    coreSkills: 'Competências-chave',
    software: 'Ferramentas',
    softSkills: 'Personalidade',
    languages: 'Idiomas',
    certifications: 'Certificações',
    projects: 'Projetos',
    interests: 'Interesses',
    activities: 'Atividades',
    phone: 'Telefone',
    email: 'Email',
    address: 'Endereço',
  },
  ar: {
    profile: 'الملف المهني',
    myProfile: 'نبذة عني',
    objective: 'الهدف المهني',
    contact: 'التواصل',
    contactMe: 'تواصل معي',
    experience: 'الخبرة المهنية',
    education: 'التعليم',
    skills: 'المهارات',
    coreSkills: 'المهارات الأساسية',
    software: 'البرامج والأدوات',
    softSkills: 'المهارات الشخصية',
    languages: 'اللغات',
    certifications: 'الشهادات',
    projects: 'المشاريع',
    interests: 'الاهتمامات',
    activities: 'أنشطة إضافية',
    phone: 'الهاتف',
    email: 'البريد',
    address: 'العنوان',
  },
};

function splitFullName(fullName: string): { first: string; last: string } {
  const parts = (fullName || 'Prénom Nom').trim().split(/\s+/);
  if (parts.length <= 1) return { first: parts[0] || 'Prénom', last: '' };
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

function getInitials(fullName: string): string {
  const parts = (fullName || 'CV').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'CV';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function parseInterestList(otherInfo?: string): string[] {
  if (!otherInfo?.trim()) return [];
  return otherInfo
    .split(/[\n·•,|;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 8);
}

/** Deterministic bar level (70%–92%) for visual skill bars without inventing numeric claims */
function skillBarPercent(index: number): number {
  const presets = [90, 84, 80, 76, 72, 86, 78, 74];
  return presets[index % presets.length];
}

function dotLevel(index: number): number {
  const presets = [5, 4, 4, 4, 3, 4];
  return presets[index % presets.length];
}

const PortraitAvatar: React.FC<{
  photoUrl?: string;
  fullName: string;
  accent: string;
  shape: 'circle' | 'square';
  className?: string;
  bgTint?: string;
}> = ({ photoUrl, fullName, accent, shape, className = 'h-24 w-24', bgTint }) => {
  const radius = shape === 'circle' ? 'rounded-full' : 'rounded-xs';
  if (photoUrl) {
    return (
      <div className={`overflow-hidden shrink-0 ${radius} ${className}`}>
        <img
          src={photoUrl}
          alt={fullName || 'Portrait'}
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`relative flex items-center justify-center overflow-hidden shrink-0 select-none ${radius} ${className}`}
      style={{ backgroundColor: bgTint || `${accent}1F` }}
      aria-label={fullName || 'Portrait'}
    >
      <svg viewBox="0 0 120 120" className="h-full w-full" aria-hidden="true">
        <rect width="120" height="120" fill={bgTint || '#E8EEF4'} />
        <circle cx="60" cy="44" r="21" fill={accent} fillOpacity="0.28" />
        <path
          d="M22 114 C22 86, 40 74, 60 74 C80 74, 98 86, 98 114 Z"
          fill={accent}
          fillOpacity="0.24"
        />
      </svg>
      <span
        className="absolute inset-0 flex items-center justify-center text-[15px] font-bold tracking-wide"
        style={{ color: accent }}
      >
        {getInitials(fullName)}
      </span>
    </div>
  );
};

export const CvDocumentRenderer: React.FC<CvDocumentRendererProps> = ({
  cv,
  lang,
  templateOverride,
  accentOverride,
  fontOverride,
  layoutOverride,
  miniature = false,
}) => {
  const tpl = resolveCvTemplate(templateOverride || cv.template);
  const accent = accentOverride || cv.accentColor || tpl.defaultAccent;
  const font = fontOverride || cv.fontFamily || tpl.defaultFont;
  const effectiveLayout: CvLayoutMode = layoutOverride || cv.layout || tpl.defaultLayout;
  const labels = LABELS[lang] || LABELS.fr;

  const fontClass =
    font === 'serif' ? 'font-serif' : font === 'mono' ? 'font-mono' : 'font-sans';

  const resolvedPhoto = cv.photoUrl || loadCvPhoto(cv.id) || '';
  const { first: firstName, last: lastName } = splitFullName(cv.fullName);
  const interests = parseInterestList(cv.otherInfo);
  const frameClass = `${fontClass} w-full overflow-hidden bg-white text-[#1E293B] ${
    miniature ? 'pointer-events-none select-none' : 'rounded-xl border border-slate-200 shadow-sm'
  }`;

  // =========================================================================
  // UNIVERSAL LAYOUT ADAPTER WHEN USER EXPLICITLY CHANGES STRUCTURE MODE
  // ('sidebar' | 'single' | 'split' !== tpl.defaultLayout)
  // =========================================================================
  if (effectiveLayout !== tpl.defaultLayout) {
    if (effectiveLayout === 'single') {
      return (
        <div className={`${frameClass} min-h-[780px] bg-white`}>
          <header
            className="px-7 py-5 text-white"
            style={{ backgroundColor: accent }}
          >
            <div className="flex items-center gap-4">
              {tpl.hasPhoto && (
                <PortraitAvatar
                  photoUrl={resolvedPhoto}
                  fullName={cv.fullName}
                  accent={accent}
                  shape="circle"
                  className="h-20 w-20 border-2 border-white/80"
                  bgTint="#EBF1F6"
                />
              )}
              <div className="min-w-0 flex-1">
                <h3 className="text-[23px] font-extrabold tracking-tight leading-tight text-white">
                  {cv.fullName || 'Prénom Nom'}
                </h3>
                {cv.headline && (
                  <p className="mt-0.5 text-[11.5px] font-medium text-white/90">{cv.headline}</p>
                )}
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[9.5px] text-white/90">
                  {cv.email && <span>{cv.email}</span>}
                  {cv.phone && <span className="tabular-nums">{cv.phone}</span>}
                  {cv.location && <span>{cv.location}</span>}
                  {cv.linkedin && <span>{cv.linkedin}</span>}
                </div>
              </div>
            </div>
          </header>

          <div className="px-7 py-6 space-y-4">
            {cv.summary && (
              <section className="space-y-1.5">
                <h4
                  className="border-b pb-1 text-[10.5px] font-bold uppercase tracking-[0.14em]"
                  style={{ color: accent, borderColor: `${accent}44` }}
                >
                  {labels.profile}
                </h4>
                <p className="text-[10px] leading-[1.55] text-[#334155]">{cv.summary}</p>
              </section>
            )}

            {cv.experiences.length > 0 && (
              <section className="space-y-2.5">
                <h4
                  className="border-b pb-1 text-[10.5px] font-bold uppercase tracking-[0.14em]"
                  style={{ color: accent, borderColor: `${accent}44` }}
                >
                  {labels.experience}
                </h4>
                <div className="space-y-3">
                  {cv.experiences.map((exp) => (
                    <div key={exp.id}>
                      <div className="flex items-baseline justify-between gap-3">
                        <div className="text-[11px] font-bold text-[#0F172A]">
                          {exp.role}
                          {exp.company ? ` — ${exp.company}` : ''}
                        </div>
                        <span className="shrink-0 text-[9.5px] font-semibold text-[#475569] tabular-nums">
                          {[exp.location, exp.period].filter(Boolean).join(' · ')}
                        </span>
                      </div>
                      {exp.highlights.filter(Boolean).length > 0 && (
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[10px] leading-[1.45] text-[#334155]">
                          {exp.highlights.filter(Boolean).map((h, i) => (
                            <li key={i}>{h}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {cv.education.length > 0 && (
              <section className="space-y-2">
                <h4
                  className="border-b pb-1 text-[10.5px] font-bold uppercase tracking-[0.14em]"
                  style={{ color: accent, borderColor: `${accent}44` }}
                >
                  {labels.education}
                </h4>
                <div className="space-y-1.5">
                  {cv.education.map((edu) => (
                    <div key={edu.id} className="flex items-baseline justify-between gap-3 text-[10px]">
                      <div>
                        <strong className="font-bold text-[#0F172A]">{edu.degree}</strong>
                        {edu.institution ? ` — ${edu.institution}` : ''}
                      </div>
                      <span className="shrink-0 text-[9.5px] text-[#475569] tabular-nums">{edu.year}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {(cv.skills.length > 0 || (cv.softSkills || []).length > 0) && (
              <section className="space-y-1.5">
                <h4
                  className="border-b pb-1 text-[10.5px] font-bold uppercase tracking-[0.14em]"
                  style={{ color: accent, borderColor: `${accent}44` }}
                >
                  {labels.skills}
                </h4>
                {cv.skills.length > 0 && (
                  <p className="text-[10px] leading-[1.55] text-[#1E293B]">
                    {cv.skills.join('  ·  ')}
                  </p>
                )}
                {(cv.softSkills || []).length > 0 && (
                  <p className="text-[9.5px] text-[#475569]">
                    <strong>{labels.softSkills} : </strong>
                    {(cv.softSkills || []).join('  ·  ')}
                  </p>
                )}
              </section>
            )}

            {((cv.projects || []).length > 0 || (cv.certifications || []).length > 0) && (
              <section className="space-y-1.5">
                <h4
                  className="border-b pb-1 text-[10.5px] font-bold uppercase tracking-[0.14em]"
                  style={{ color: accent, borderColor: `${accent}44` }}
                >
                  {(cv.projects || []).length > 0 ? labels.projects : labels.certifications}
                </h4>
                {(cv.projects || []).map((p) => (
                  <div key={p.id} className="text-[10px] text-[#334155]">
                    <strong className="text-[#0F172A]">{p.name}</strong>
                    {p.period ? ` (${p.period})` : ''}
                    {p.description ? ` — ${p.description}` : ''}
                  </div>
                ))}
                {(cv.certifications || []).map((c) => (
                  <div key={c.id} className="flex justify-between text-[10px] text-[#334155]">
                    <span>
                      <strong className="text-[#0F172A]">{c.name}</strong>
                      {c.issuer ? ` · ${c.issuer}` : ''}
                    </span>
                    <span className="tabular-nums">{c.year}</span>
                  </div>
                ))}
              </section>
            )}

            {(cv.languages.length > 0 || cv.otherInfo?.trim()) && (
              <section className="space-y-1">
                <h4
                  className="border-b pb-1 text-[10.5px] font-bold uppercase tracking-[0.14em]"
                  style={{ color: accent, borderColor: `${accent}44` }}
                >
                  {labels.languages} & {labels.activities}
                </h4>
                {cv.languages.length > 0 && (
                  <p className="text-[10px] text-[#334155]">{cv.languages.join('  ·  ')}</p>
                )}
                {cv.otherInfo?.trim() && (
                  <p className="text-[9.5px] text-[#475569]">{cv.otherInfo}</p>
                )}
              </section>
            )}
          </div>
        </div>
      );
    }

    if (effectiveLayout === 'split') {
      return (
        <div className={`${frameClass} min-h-[780px] bg-white`}>
          <header className="grid grid-cols-[1fr_auto] items-center gap-4 border-b-2 px-7 py-5 bg-[#F8FAFC]" style={{ borderColor: accent }}>
            <div>
              <h3 className="text-[24px] font-extrabold tracking-tight" style={{ color: accent }}>
                {cv.fullName || 'Prénom Nom'}
              </h3>
              {cv.headline && (
                <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#475569]">
                  {cv.headline}
                </p>
              )}
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[9.5px] text-[#334155]">
                {cv.email && <span>{cv.email}</span>}
                {cv.phone && <span className="tabular-nums">{cv.phone}</span>}
                {cv.location && <span>{cv.location}</span>}
                {cv.linkedin && <span>{cv.linkedin}</span>}
              </div>
            </div>
            {tpl.hasPhoto && (
              <PortraitAvatar
                photoUrl={resolvedPhoto}
                fullName={cv.fullName}
                accent={accent}
                shape="square"
                className="h-24 w-24 border border-slate-200 shadow-xs"
              />
            )}
          </header>

          <div className="grid grid-cols-[62%_38%] gap-6 px-7 py-6">
            <main className="space-y-4">
              {cv.summary && (
                <section className="space-y-1.5">
                  <h4 className="text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ color: accent }}>
                    {labels.profile}
                  </h4>
                  <p className="text-[10px] leading-[1.55] text-[#334155]">{cv.summary}</p>
                </section>
              )}

              {cv.experiences.length > 0 && (
                <section className="space-y-2.5">
                  <h4 className="text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ color: accent }}>
                    {labels.experience}
                  </h4>
                  <div className="space-y-3">
                    {cv.experiences.map((exp) => (
                      <div key={exp.id} className="border-l-2 pl-3" style={{ borderColor: `${accent}55` }}>
                        <div className="flex items-baseline justify-between gap-2">
                          <div className="text-[10.5px] font-bold text-[#0F172A]">{exp.role}</div>
                          <span className="shrink-0 text-[9px] text-[#64748B] tabular-nums">{exp.period}</span>
                        </div>
                        <div className="text-[9.5px] font-medium text-[#475569]">
                          {[exp.company, exp.location].filter(Boolean).join(' · ')}
                        </div>
                        {exp.highlights.filter(Boolean).length > 0 && (
                          <ul className="mt-1 list-disc space-y-0.5 pl-3.5 text-[9.5px] leading-[1.45] text-[#334155]">
                            {exp.highlights.filter(Boolean).map((h, i) => (
                              <li key={i}>{h}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {(cv.projects || []).length > 0 && (
                <section className="space-y-2">
                  <h4 className="text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ color: accent }}>
                    {labels.projects}
                  </h4>
                  {(cv.projects || []).map((p) => (
                    <div key={p.id} className="text-[9.5px] text-[#334155]">
                      <strong className="text-[#0F172A]">{p.name}</strong>
                      {p.period ? ` (${p.period})` : ''}
                      {p.description ? ` — ${p.description}` : ''}
                    </div>
                  ))}
                </section>
              )}
            </main>

            <aside className="space-y-4 border-l border-slate-200 pl-5">
              {cv.education.length > 0 && (
                <section className="space-y-2">
                  <h4 className="text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ color: accent }}>
                    {labels.education}
                  </h4>
                  <div className="space-y-2">
                    {cv.education.map((edu) => (
                      <div key={edu.id} className="text-[9.5px]">
                        <div className="font-bold text-[#0F172A]">{edu.degree}</div>
                        {edu.institution && <div className="text-[#475569]">{edu.institution}</div>}
                        {edu.year && <div className="text-[#64748B] tabular-nums">{edu.year}</div>}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {cv.skills.length > 0 && (
                <section className="space-y-1.5">
                  <h4 className="text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ color: accent }}>
                    {labels.skills}
                  </h4>
                  <ul className="space-y-1 text-[9.5px] text-[#334155]">
                    {cv.skills.slice(0, 12).map((s, i) => (
                      <li key={i}>• {s}</li>
                    ))}
                  </ul>
                </section>
              )}

              {(cv.softSkills || []).length > 0 && (
                <section className="space-y-1.5">
                  <h4 className="text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ color: accent }}>
                    {labels.softSkills}
                  </h4>
                  <p className="text-[9.5px] text-[#334155]">{(cv.softSkills || []).join(' · ')}</p>
                </section>
              )}

              {cv.languages.length > 0 && (
                <section className="space-y-1.5">
                  <h4 className="text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ color: accent }}>
                    {labels.languages}
                  </h4>
                  <div className="space-y-0.5 text-[9.5px] text-[#334155]">
                    {cv.languages.map((l, i) => (
                      <div key={i}>{l}</div>
                    ))}
                  </div>
                </section>
              )}

              {(cv.certifications || []).length > 0 && (
                <section className="space-y-1.5">
                  <h4 className="text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ color: accent }}>
                    {labels.certifications}
                  </h4>
                  {(cv.certifications || []).map((c) => (
                    <div key={c.id} className="text-[9.5px] text-[#334155]">
                      <strong className="text-[#0F172A]">{c.name}</strong>
                      {c.year ? ` (${c.year})` : ''}
                    </div>
                  ))}
                </section>
              )}

              {cv.otherInfo?.trim() && (
                <section className="space-y-1">
                  <h4 className="text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ color: accent }}>
                    {labels.activities}
                  </h4>
                  <p className="text-[9.5px] text-[#475569]">{cv.otherInfo}</p>
                </section>
              )}
            </aside>
          </div>
        </div>
      );
    }

    // effectiveLayout === 'sidebar' when template's default layout was 'single' or 'split'
    return (
      <div className={`${frameClass} grid grid-cols-[34%_66%] min-h-[780px]`}>
        <aside className="flex flex-col px-5 py-6 text-white space-y-5" style={{ backgroundColor: accent }}>
          {tpl.hasPhoto && (
            <div className="flex justify-center">
              <PortraitAvatar
                photoUrl={resolvedPhoto}
                fullName={cv.fullName}
                accent={accent}
                shape="circle"
                className="h-28 w-28 border-2 border-white/80"
                bgTint="#EBF1F6"
              />
            </div>
          )}

          <div className="space-y-2">
            <h4 className="border-b border-white/30 pb-1 text-[9.5px] font-bold uppercase tracking-[0.15em] text-white">
              {labels.contact}
            </h4>
            <div className="space-y-1.5 text-[9.5px] text-white/95">
              {cv.email && <div className="break-all">{cv.email}</div>}
              {cv.phone && <div className="tabular-nums">{cv.phone}</div>}
              {cv.location && <div>{cv.location}</div>}
              {cv.linkedin && <div className="break-all">{cv.linkedin}</div>}
            </div>
          </div>

          {cv.skills.length > 0 && (
            <div className="space-y-2">
              <h4 className="border-b border-white/30 pb-1 text-[9.5px] font-bold uppercase tracking-[0.15em] text-white">
                {labels.skills}
              </h4>
              <ul className="space-y-1 text-[9.5px] text-white/95">
                {cv.skills.slice(0, 12).map((s, i) => (
                  <li key={i}>• {s}</li>
                ))}
              </ul>
            </div>
          )}

          {cv.languages.length > 0 && (
            <div className="space-y-1.5">
              <h4 className="border-b border-white/30 pb-1 text-[9.5px] font-bold uppercase tracking-[0.15em] text-white">
                {labels.languages}
              </h4>
              <div className="space-y-1 text-[9.5px] text-white/95">
                {cv.languages.map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
              </div>
            </div>
          )}

          {(cv.softSkills || []).length > 0 && (
            <div className="space-y-1.5">
              <h4 className="border-b border-white/30 pb-1 text-[9.5px] font-bold uppercase tracking-[0.15em] text-white">
                {labels.softSkills}
              </h4>
              <div className="space-y-1 text-[9.5px] text-white/90">
                {(cv.softSkills || []).slice(0, 6).map((sf, i) => (
                  <div key={i}>• {sf}</div>
                ))}
              </div>
            </div>
          )}
        </aside>

        <main className="bg-white px-6 py-6 space-y-4">
          <header className="border-b pb-3" style={{ borderColor: `${accent}33` }}>
            <h3 className="text-[24px] font-extrabold leading-tight" style={{ color: accent }}>
              {cv.fullName || 'Prénom Nom'}
            </h3>
            {cv.headline && (
              <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#475569]">
                {cv.headline}
              </p>
            )}
            {cv.summary && (
              <p className="mt-2 text-[10px] leading-[1.55] text-[#334155]">{cv.summary}</p>
            )}
          </header>

          {cv.experiences.length > 0 && (
            <section className="space-y-2.5">
              <h4 className="text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ color: accent }}>
                {labels.experience}
              </h4>
              <div className="space-y-3">
                {cv.experiences.map((exp) => (
                  <div key={exp.id}>
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="text-[11px] font-bold text-[#0F172A]">{exp.role}</div>
                      <span className="shrink-0 text-[9.5px] text-[#64748B] tabular-nums">{exp.period}</span>
                    </div>
                    <div className="text-[9.5px] font-medium text-[#475569]">
                      {[exp.company, exp.location].filter(Boolean).join(' · ')}
                    </div>
                    {exp.highlights.filter(Boolean).length > 0 && (
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[9.5px] leading-[1.45] text-[#334155]">
                        {exp.highlights.filter(Boolean).map((h, i) => (
                          <li key={i}>{h}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {cv.education.length > 0 && (
            <section className="space-y-2">
              <h4 className="text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ color: accent }}>
                {labels.education}
              </h4>
              {cv.education.map((edu) => (
                <div key={edu.id} className="flex items-baseline justify-between gap-2 text-[10px]">
                  <div>
                    <strong className="font-bold text-[#0F172A]">{edu.degree}</strong>
                    {edu.institution ? ` — ${edu.institution}` : ''}
                  </div>
                  <span className="shrink-0 text-[9.5px] text-[#64748B] tabular-nums">{edu.year}</span>
                </div>
              ))}
            </section>
          )}

          {((cv.projects || []).length > 0 || (cv.certifications || []).length > 0 || cv.otherInfo?.trim()) && (
            <section className="space-y-1.5">
              <h4 className="text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ color: accent }}>
                {labels.projects} & {labels.certifications}
              </h4>
              {(cv.projects || []).map((p) => (
                <div key={p.id} className="text-[9.5px] text-[#334155]">
                  <strong className="text-[#0F172A]">{p.name}</strong>
                  {p.description ? ` — ${p.description}` : ''}
                </div>
              ))}
              {(cv.certifications || []).map((c) => (
                <div key={c.id} className="flex justify-between text-[9.5px] text-[#334155]">
                  <span>
                    <strong className="text-[#0F172A]">{c.name}</strong>
                    {c.issuer ? ` · ${c.issuer}` : ''}
                  </span>
                  <span className="tabular-nums">{c.year}</span>
                </div>
              ))}
              {cv.otherInfo?.trim() && (
                <p className="text-[9.5px] text-[#475569]">{cv.otherInfo}</p>
              )}
            </section>
          )}
        </main>
      </div>
    );
  }

  // =========================================================================
  // 1. MODERN — Sauge Éditorial (Camilla MARTINE)
  // =========================================================================
  if (tpl.id === 'modern') {
    const deepSage = '#35503F';
    return (
      <div className={`${frameClass} grid grid-cols-[35%_65%] min-h-[780px]`}>
        {/* Left Sage Sidebar */}
        <aside
          className="flex flex-col items-center px-5 py-6 text-white space-y-5"
          style={{ backgroundColor: accent }}
        >
          <PortraitAvatar
            photoUrl={resolvedPhoto}
            fullName={cv.fullName}
            accent={accent}
            shape="square"
            className="h-32 w-32 border-2 border-white/80 shadow-xs"
            bgTint="#EBF1EC"
          />

          {/* CONTACT */}
          <div className="w-full space-y-2.5">
            <div
              className="w-full bg-white py-1 text-center text-[9.5px] font-bold uppercase tracking-[0.16em]"
              style={{ color: accent }}
            >
              {labels.contact}
            </div>
            <div className="space-y-1.5 text-[9.5px] text-white/95">
              {cv.email && (
                <div className="flex items-center gap-2 break-all">
                  <Mail className="h-3 w-3 shrink-0" />
                  <span>{cv.email}</span>
                </div>
              )}
              {cv.phone && (
                <div className="flex items-center gap-2">
                  <Phone className="h-3 w-3 shrink-0" />
                  <span className="tabular-nums">{cv.phone}</span>
                </div>
              )}
              {cv.location && (
                <div className="flex items-center gap-2">
                  <MapPin className="h-3 w-3 shrink-0" />
                  <span>{cv.location}</span>
                </div>
              )}
              {cv.linkedin && (
                <div className="flex items-center gap-2 break-all">
                  <Linkedin className="h-3 w-3 shrink-0" />
                  <span>{cv.linkedin}</span>
                </div>
              )}
            </div>
          </div>

          {/* LANGUES */}
          {cv.languages.length > 0 && (
            <div className="w-full space-y-2">
              <div
                className="w-full bg-white py-1 text-center text-[9.5px] font-bold uppercase tracking-[0.16em]"
                style={{ color: accent }}
              >
                {labels.languages}
              </div>
              <div className="space-y-1 text-[9.5px] text-white/95">
                {cv.languages.map((l, i) => (
                  <div key={i} className="leading-snug">
                    {l}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* COMPÉTENCES */}
          {cv.skills.length > 0 && (
            <div className="w-full space-y-2">
              <div
                className="w-full bg-white py-1 text-center text-[9.5px] font-bold uppercase tracking-[0.16em]"
                style={{ color: accent }}
              >
                {labels.skills}
              </div>
              <div className="space-y-1 text-center text-[9.5px] text-white/95">
                {cv.skills.slice(0, 10).map((s, i) => (
                  <div key={i}>{s}</div>
                ))}
              </div>
            </div>
          )}

          {/* PERSONNALITÉ / SOFT SKILLS */}
          {(cv.softSkills || []).length > 0 && (
            <div className="w-full space-y-2">
              <div
                className="w-full bg-white py-1 text-center text-[9.5px] font-bold uppercase tracking-[0.16em]"
                style={{ color: accent }}
              >
                {labels.softSkills}
              </div>
              <ul className="grid grid-cols-2 gap-x-2 gap-y-1 text-[9px] text-white/95">
                {(cv.softSkills || []).slice(0, 6).map((item, i) => (
                  <li key={i} className="flex items-start gap-1">
                    <span>•</span>
                    <span className="truncate">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* CENTRES D'INTÉRÊT */}
          {interests.length > 0 && (
            <div className="w-full space-y-2">
              <div
                className="w-full bg-white py-1 text-center text-[9.5px] font-bold uppercase tracking-[0.16em]"
                style={{ color: accent }}
              >
                {labels.interests}
              </div>
              <ul className="grid grid-cols-2 gap-x-2 gap-y-1 text-[9px] text-white/95">
                {interests.slice(0, 6).map((item, i) => (
                  <li key={i} className="flex items-start gap-1">
                    <span>•</span>
                    <span className="truncate">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>

        {/* Right Warm Cream Main Column */}
        <main className="bg-[#F7F5F0] px-7 py-6 space-y-4">
          <div>
            <div className="text-[28px] font-light leading-none tracking-tight text-[#2F4537]">
              {firstName}
            </div>
            {lastName && (
              <div
                className="text-[28px] font-extrabold uppercase leading-[1.05] tracking-tight"
                style={{ color: deepSage }}
              >
                {lastName}
              </div>
            )}
            {cv.headline && (
              <p className="mt-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-[#5B6B60]">
                {cv.headline}
              </p>
            )}
            {cv.summary && (
              <p className="mt-2.5 text-[10.5px] leading-[1.55] text-[#45514A]">{cv.summary}</p>
            )}
          </div>

          {cv.education.length > 0 && (
            <section className="space-y-2.5">
              <div
                className="w-full py-1 text-center text-[9.5px] font-bold uppercase tracking-[0.16em] text-white"
                style={{ backgroundColor: accent }}
              >
                {labels.education}
              </div>
              <div className="space-y-2">
                {cv.education.map((edu) => (
                  <div key={edu.id} className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-[11px] font-bold text-[#253129]">{edu.degree}</div>
                      {edu.institution && (
                        <div className="text-[10px] italic text-[#5B6B60]">
                          {[edu.institution, edu.location].filter(Boolean).join(' – ')}
                        </div>
                      )}
                    </div>
                    <span className="shrink-0 text-[9.5px] font-semibold text-[#3C4F43] tabular-nums">
                      {edu.year}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {cv.experiences.length > 0 && (
            <section className="space-y-2.5">
              <div
                className="w-full py-1 text-center text-[9.5px] font-bold uppercase tracking-[0.16em] text-white"
                style={{ backgroundColor: accent }}
              >
                {labels.experience}
              </div>
              <div className="space-y-3">
                {cv.experiences.map((exp) => (
                  <div key={exp.id}>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-[11px] font-bold text-[#253129]">{exp.role}</div>
                        <div className="text-[10px] italic text-[#5B6B60]">
                          {[exp.company, exp.location].filter(Boolean).join(' – ')}
                        </div>
                      </div>
                      <span className="shrink-0 text-right text-[9.5px] font-semibold text-[#3C4F43] tabular-nums">
                        {exp.period}
                      </span>
                    </div>
                    {exp.highlights.filter(Boolean).length > 0 && (
                      <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[10px] leading-[1.45] text-[#45514A]">
                        {exp.highlights.filter(Boolean).map((h, i) => (
                          <li key={i}>{h}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {((cv.projects || []).length > 0 || (cv.certifications || []).length > 0 || cv.otherInfo?.trim()) && (
            <section className="space-y-2">
              <div
                className="w-full py-1 text-center text-[9.5px] font-bold uppercase tracking-[0.16em] text-white"
                style={{ backgroundColor: accent }}
              >
                {(cv.projects || []).length > 0 ? labels.projects : labels.certifications}
              </div>
              {(cv.projects || []).map((p) => (
                <div key={p.id} className="text-[10px] text-[#45514A]">
                  <span className="font-bold text-[#253129]">{p.name}</span>
                  {p.period ? ` (${p.period})` : ''}
                  {p.description ? ` — ${p.description}` : ''}
                </div>
              ))}
              {(cv.certifications || []).map((c) => (
                <div key={c.id} className="flex justify-between text-[10px] text-[#45514A]">
                  <span>
                    <strong className="text-[#253129]">{c.name}</strong>
                    {c.issuer ? ` · ${c.issuer}` : ''}
                  </span>
                  <span className="tabular-nums">{c.year}</span>
                </div>
              ))}
              {cv.otherInfo?.trim() && (
                <p className="text-[9.5px] text-[#45514A]">{cv.otherInfo}</p>
              )}
            </section>
          )}
        </main>
      </div>
    );
  }

  // =========================================================================
  // 2. EXECUTIVE — Marine & Or Exécutif (Navy & Gold Diagonal Ribbons)
  // =========================================================================
  if (tpl.id === 'executive') {
    const gold = '#A68940';
    return (
      <div className={`${frameClass} relative min-h-[780px] bg-white`}>
        {/* Top-left Navy + Gold Diagonal Corner */}
        <svg
          viewBox="0 0 260 175"
          className="pointer-events-none absolute left-0 top-0 h-[155px] w-[230px]"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polygon points="0,0 240,0 0,165" fill={gold} />
          <polygon points="0,0 226,0 0,155" fill={accent} />
        </svg>

        {/* Bottom-right Navy + Gold Diagonal Corner */}
        <svg
          viewBox="0 0 260 175"
          className="pointer-events-none absolute bottom-0 right-0 h-[145px] w-[225px]"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polygon points="260,175 20,175 260,5" fill={gold} />
          <polygon points="260,175 34,175 260,15" fill={accent} />
        </svg>

        <div className="relative z-10 grid grid-cols-[33%_67%] gap-5 px-5 py-5">
          {/* Left Column */}
          <aside className="space-y-4">
            <div className="flex justify-center pt-1">
              <PortraitAvatar
                photoUrl={resolvedPhoto}
                fullName={cv.fullName}
                accent={accent}
                shape="circle"
                className="h-32 w-32 border-[3px] shadow-md bg-white"
                bgTint="#F3EFE6"
              />
            </div>

            {/* Contact Icons */}
            <div className="space-y-2 pt-2 text-[10px] text-[#222B38]">
              {cv.phone && (
                <div className="flex items-center gap-2.5">
                  <Phone className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />
                  <span className="tabular-nums">{cv.phone}</span>
                </div>
              )}
              {cv.email && (
                <div className="flex items-center gap-2.5 break-all">
                  <Mail className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />
                  <span>{cv.email}</span>
                </div>
              )}
              {cv.location && (
                <div className="flex items-center gap-2.5">
                  <MapPin className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />
                  <span>{cv.location}</span>
                </div>
              )}
              {cv.linkedin && (
                <div className="flex items-center gap-2.5 break-all">
                  <Linkedin className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />
                  <span>{cv.linkedin}</span>
                </div>
              )}
            </div>

            {/* COMPÉTENCES with progress bars */}
            {cv.skills.length > 0 && (
              <div className="space-y-2">
                <div
                  className="py-1.5 text-center text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                  style={{ backgroundColor: accent }}
                >
                  {labels.skills}
                </div>
                <div className="space-y-2">
                  {cv.skills.slice(0, 6).map((skill, idx) => (
                    <div key={idx} className="space-y-0.5">
                      <div className="text-[10px] font-medium text-[#222B38]">{skill}</div>
                      <div className="h-1.5 w-full bg-slate-300">
                        <div
                          className="h-full"
                          style={{ width: `${skillBarPercent(idx)}%`, backgroundColor: accent }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* PERSONNALITÉ / SOFT SKILLS */}
            {(cv.softSkills || []).length > 0 && (
              <div className="space-y-2">
                <div
                  className="py-1.5 text-center text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                  style={{ backgroundColor: accent }}
                >
                  {labels.softSkills}
                </div>
                <div className="space-y-2">
                  {(cv.softSkills || []).slice(0, 4).map((s, idx) => (
                    <div key={idx} className="space-y-0.5">
                      <div className="text-[10px] font-medium text-[#222B38]">{s}</div>
                      <div className="h-1.5 w-full bg-slate-300">
                        <div
                          className="h-full"
                          style={{ width: `${skillBarPercent(idx + 1)}%`, backgroundColor: accent }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* LANGUES */}
            {cv.languages.length > 0 && (
              <div className="space-y-2">
                <div
                  className="py-1.5 text-center text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                  style={{ backgroundColor: accent }}
                >
                  {labels.languages}
                </div>
                <div className="space-y-2">
                  {cv.languages.slice(0, 4).map((l, idx) => (
                    <div key={idx} className="space-y-0.5">
                      <div className="text-[10px] font-medium text-[#222B38]">{l}</div>
                      <div className="h-1.5 w-full bg-slate-300">
                        <div
                          className="h-full"
                          style={{ width: `${Math.max(58, 92 - idx * 14)}%`, backgroundColor: accent }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </aside>

          {/* Right Main Column */}
          <main className="space-y-4 pb-16 pt-2">
            <div>
              <h3 className="text-[26px] font-extrabold uppercase leading-tight tracking-tight">
                <span style={{ color: gold }}>{firstName} </span>
                <span style={{ color: accent }}>{lastName}</span>
              </h3>
              {cv.headline && (
                <p className="mt-0.5 text-[11.5px] font-bold text-[#1E293B]">{cv.headline}</p>
              )}
              {cv.summary && (
                <p className="mt-1.5 text-[10px] leading-[1.5] text-[#334155]">{cv.summary}</p>
              )}
            </div>

            {cv.experiences.length > 0 && (
              <section className="space-y-3">
                <div
                  className="py-1.5 text-center text-[10.5px] font-bold uppercase tracking-[0.14em] text-white"
                  style={{ backgroundColor: accent }}
                >
                  {labels.experience}
                </div>
                <div className="space-y-3">
                  {cv.experiences.map((exp) => (
                    <div key={exp.id}>
                      <div className="text-[10.5px] font-extrabold uppercase text-[#0F172A]">
                        {[exp.company, exp.role].filter(Boolean).join(' | ')}
                      </div>
                      {(exp.period || exp.location) && (
                        <div className="text-[9.5px] font-semibold text-[#334155] tabular-nums">
                          {[exp.period, exp.location].filter(Boolean).join(' · ')}
                        </div>
                      )}
                      {exp.highlights.filter(Boolean).length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-[10px] leading-[1.45] text-[#334155]">
                          {exp.highlights.filter(Boolean).map((h, i) => (
                            <li key={i}>• {h}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {cv.education.length > 0 && (
              <section className="space-y-2.5">
                <div
                  className="py-1.5 text-center text-[10.5px] font-bold uppercase tracking-[0.14em] text-white"
                  style={{ backgroundColor: accent }}
                >
                  {labels.education}
                </div>
                <div className="space-y-2.5">
                  {cv.education.map((edu) => (
                    <div key={edu.id}>
                      <div className="text-[10.5px] font-extrabold uppercase text-[#0F172A]">
                        {[edu.degree, edu.institution].filter(Boolean).join(' / ')}
                      </div>
                      <div className="text-[9.5px] font-semibold text-[#334155] tabular-nums">
                        {[edu.year, edu.location].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {((cv.certifications || []).length > 0 || (cv.projects || []).length > 0 || cv.otherInfo?.trim()) && (
              <section className="space-y-1.5">
                <div
                  className="py-1 text-center text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                  style={{ backgroundColor: accent }}
                >
                  {(cv.projects || []).length > 0 ? labels.projects : labels.certifications}
                </div>
                {(cv.projects || []).map((p) => (
                  <div key={p.id} className="text-[10px] text-[#334155]">
                    <span className="font-semibold text-[#0F172A]">{p.name}</span>
                    {p.period ? ` (${p.period})` : ''}
                    {p.description ? ` — ${p.description}` : ''}
                  </div>
                ))}
                {(cv.certifications || []).map((c) => (
                  <div key={c.id} className="flex justify-between text-[10px] text-[#334155]">
                    <span className="font-semibold text-[#0F172A]">
                      {c.name}
                      {c.issuer ? ` — ${c.issuer}` : ''}
                    </span>
                    <span className="tabular-nums">{c.year}</span>
                  </div>
                ))}
                {cv.otherInfo?.trim() && (
                  <p className="text-[9.5px] text-[#475569]">{cv.otherInfo}</p>
                )}
              </section>
            )}
          </main>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 3. ACADEMIC — Sable Chronologique (Warm Sand Sidebar + Hollow-Dot Timeline)
  // =========================================================================
  if (tpl.id === 'academic') {
    const sandBg = '#EAE2DA';
    return (
      <div className={`${frameClass} grid grid-cols-[36%_64%] min-h-[780px]`}>
        {/* Left Warm Sand Sidebar */}
        <aside className="px-5 py-6 space-y-5 text-[#2C2520]" style={{ backgroundColor: sandBg }}>
          <div className="flex flex-col items-center text-center">
            <PortraitAvatar
              photoUrl={resolvedPhoto}
              fullName={cv.fullName}
              accent={accent}
              shape="circle"
              className="h-28 w-28 border-[3px] border-white shadow-xs"
              bgTint="#F7F3EE"
            />
            <h3 className="mt-4 text-[18px] font-extrabold uppercase tracking-wide text-[#1E1A17]">
              {cv.fullName || 'VOTRE NOM'}
            </h3>
            {cv.headline && (
              <p className="mt-1 text-[10.5px] text-[#574D45]">{cv.headline}</p>
            )}
          </div>

          {/* CONTACT */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between border-b border-[#C6B7A8] pb-1">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#1E1A17]">
                {labels.contact}
              </span>
              <Phone className="h-3.5 w-3.5 text-[#3B322C]" />
            </div>
            <div className="space-y-2 text-[9.5px] text-[#3B322C]">
              {cv.phone && (
                <div>
                  <div className="font-bold text-[#1E1A17]">{labels.phone}:</div>
                  <div className="tabular-nums">{cv.phone}</div>
                </div>
              )}
              {cv.email && (
                <div>
                  <div className="font-bold text-[#1E1A17]">{labels.email}:</div>
                  <div className="break-all">{cv.email}</div>
                </div>
              )}
              {cv.location && (
                <div>
                  <div className="font-bold text-[#1E1A17]">{labels.address}:</div>
                  <div>{cv.location}</div>
                </div>
              )}
              {cv.linkedin && (
                <div>
                  <div className="font-bold text-[#1E1A17]">LinkedIn:</div>
                  <div className="break-all">{cv.linkedin}</div>
                </div>
              )}
            </div>
          </div>

          {/* PROFIL */}
          {cv.summary && (
            <div className="space-y-2">
              <div className="flex items-center justify-between border-b border-[#C6B7A8] pb-1">
                <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#1E1A17]">
                  {labels.profile}
                </span>
                <User className="h-3.5 w-3.5 text-[#3B322C]" />
              </div>
              <p className="text-[9.5px] leading-[1.55] text-[#3B322C]">{cv.summary}</p>
            </div>
          )}

          {/* LANGUES */}
          {cv.languages.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between border-b border-[#C6B7A8] pb-1">
                <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#1E1A17]">
                  {labels.languages}
                </span>
                <Globe className="h-3.5 w-3.5 text-[#3B322C]" />
              </div>
              <div className="space-y-0.5 text-[9.5px] text-[#3B322C]">
                {cv.languages.map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
              </div>
            </div>
          )}
        </aside>

        {/* Right White Chronological Timeline */}
        <main className="bg-white px-6 py-6 space-y-5">
          {cv.experiences.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between border-b pb-1.5" style={{ borderColor: `${accent}66` }}>
                <h4 className="text-[11px] font-extrabold uppercase tracking-[0.12em]" style={{ color: accent }}>
                  {labels.experience}
                </h4>
                <Briefcase className="h-3.5 w-3.5" style={{ color: accent }} />
              </div>
              <div className="space-y-3.5">
                {cv.experiences.map((exp, idx) => (
                  <div key={exp.id} className="grid grid-cols-[78px_16px_1fr] gap-2">
                    <div className="text-[9px] leading-snug text-[#645950] tabular-nums">
                      {exp.period}
                    </div>
                    <div className="relative flex flex-col items-center">
                      <span
                        className="mt-1 h-2.5 w-2.5 rounded-full border-[1.5px] bg-white z-10"
                        style={{ borderColor: accent }}
                      />
                      {idx < cv.experiences.length - 1 && (
                        <span className="w-[1px] flex-1 bg-[#D8CDC2] mt-0.5" />
                      )}
                    </div>
                    <div className="pb-1">
                      <div className="text-[10px] font-semibold" style={{ color: accent }}>
                        {[exp.company, exp.location].filter(Boolean).join(', ')}
                      </div>
                      <div className="text-[11px] font-extrabold text-[#1E1A17]">{exp.role}</div>
                      {exp.highlights.filter(Boolean).length > 0 && (
                        <ul className="mt-1.5 space-y-1 text-[9.5px] leading-[1.45] text-[#453D37]">
                          {exp.highlights.filter(Boolean).map((h, i) => (
                            <li key={i} className="flex items-start gap-1.5">
                              <span className="mt-1.5 h-1 w-1 shrink-0 bg-[#453D37]" />
                              <span>{h}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {cv.education.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between border-b pb-1.5" style={{ borderColor: `${accent}66` }}>
                <h4 className="text-[11px] font-extrabold uppercase tracking-[0.12em]" style={{ color: accent }}>
                  {labels.education}
                </h4>
                <GraduationCap className="h-3.5 w-3.5" style={{ color: accent }} />
              </div>
              <div className="space-y-3">
                {cv.education.map((edu, idx) => (
                  <div key={edu.id} className="grid grid-cols-[78px_16px_1fr] gap-2">
                    <div className="text-[9px] text-[#645950] tabular-nums">{edu.year}</div>
                    <div className="relative flex flex-col items-center">
                      <span
                        className="mt-1 h-2.5 w-2.5 rounded-full border-[1.5px] bg-white z-10"
                        style={{ borderColor: accent }}
                      />
                      {idx < cv.education.length - 1 && (
                        <span className="w-[1px] flex-1 bg-[#D8CDC2] mt-0.5" />
                      )}
                    </div>
                    <div>
                      <div className="text-[10.5px] font-bold" style={{ color: accent }}>
                        {edu.degree}
                      </div>
                      {edu.institution && (
                        <div className="text-[9.5px] text-[#453D37]">
                          {[edu.institution, edu.location].filter(Boolean).join(', ')}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {(cv.skills.length > 0 || (cv.softSkills || []).length > 0) && (
            <section className="space-y-2">
              <div className="flex items-center justify-between border-b pb-1.5" style={{ borderColor: `${accent}66` }}>
                <h4 className="text-[11px] font-extrabold uppercase tracking-[0.12em]" style={{ color: accent }}>
                  {labels.skills}
                </h4>
                <Sparkles className="h-3.5 w-3.5" style={{ color: accent }} />
              </div>
              {cv.skills.length > 0 && (
                <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[9.5px] text-[#3B322C]">
                  {cv.skills.slice(0, 10).map((s, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <span className="mt-1.5 h-1 w-1 shrink-0 bg-[#3B322C]" />
                      <span>{s}</span>
                    </li>
                  ))}
                </ul>
              )}
              {(cv.softSkills || []).length > 0 && (
                <p className="text-[9.5px] text-[#574D45]">
                  <strong className="text-[#1E1A17]">{labels.softSkills} : </strong>
                  {(cv.softSkills || []).join(' · ')}
                </p>
              )}
            </section>
          )}

          {((cv.projects || []).length > 0 || (cv.certifications || []).length > 0 || cv.otherInfo?.trim()) && (
            <section className="space-y-2">
              <div className="flex items-center justify-between border-b pb-1.5" style={{ borderColor: `${accent}66` }}>
                <h4 className="text-[11px] font-extrabold uppercase tracking-[0.12em]" style={{ color: accent }}>
                  {(cv.projects || []).length > 0 ? labels.projects : labels.certifications}
                </h4>
                <Sparkles className="h-3.5 w-3.5" style={{ color: accent }} />
              </div>
              <div className="space-y-1 text-[9.5px] text-[#3B322C]">
                {(cv.projects || []).map((p) => (
                  <div key={p.id}>
                    <strong className="text-[#1E1A17]">{p.name}</strong>
                    {p.period ? ` (${p.period})` : ''}
                    {p.description ? ` — ${p.description}` : ''}
                  </div>
                ))}
                {(cv.certifications || []).map((c) => (
                  <div key={c.id} className="flex justify-between">
                    <span>
                      <strong className="text-[#1E1A17]">{c.name}</strong>
                      {c.issuer ? ` · ${c.issuer}` : ''}
                    </span>
                    <span className="tabular-nums">{c.year}</span>
                  </div>
                ))}
                {cv.otherInfo?.trim() && <p className="text-[#574D45]">{cv.otherInfo}</p>}
              </div>
            </section>
          )}
        </main>
      </div>
    );
  }

  // =========================================================================
  // 4. ENGINEER — Sarcelle Structuré (Deep Teal Full-Width Band + Pale Ice Sidebar)
  // =========================================================================
  if (tpl.id === 'engineer') {
    const iceBg = '#EBF2F5';
    return (
      <div className={`${frameClass} relative min-h-[780px] bg-white`}>
        {/* Top Split Header + Full-Width Teal Role Band */}
        <div className="relative">
          <div className="grid grid-cols-[38%_62%]">
            <div className="h-[100px]" style={{ backgroundColor: iceBg }} />
            <div className="bg-white px-6 pt-5 pb-3">
              <div className="text-[18px] font-extrabold uppercase leading-none text-[#0F172A]">
                {firstName}
              </div>
              {lastName && (
                <div className="text-[30px] font-black uppercase leading-none tracking-tight text-[#0F172A]">
                  {lastName}
                </div>
              )}
            </div>
          </div>

          {/* Deep Teal Horizontal Title Band */}
          <div
            className="grid grid-cols-[38%_62%] items-center py-2.5 text-white"
            style={{ backgroundColor: accent }}
          >
            <div />
            <div className="px-6 text-[11px] font-medium uppercase tracking-[0.12em]">
              {cv.headline || 'Poste recherché'}
            </div>
          </div>

          {/* Overlapping Top-Left Circular Portrait */}
          <div className="absolute left-7 top-4 z-10">
            <PortraitAvatar
              photoUrl={resolvedPhoto}
              fullName={cv.fullName}
              accent={accent}
              shape="circle"
              className="h-[118px] w-[118px] border-4 border-white shadow-sm"
              bgTint="#FFFFFF"
            />
          </div>
        </div>

        {/* Lower 2-Column Body */}
        <div className="grid grid-cols-[38%_62%] min-h-[630px]">
          <aside className="px-5 pt-9 pb-6 space-y-5" style={{ backgroundColor: iceBg }}>
            {/* CONTACT */}
            <div className="space-y-2">
              <h4
                className="border-b-2 pb-1 text-[10.5px] font-extrabold uppercase tracking-wider text-[#0F172A]"
                style={{ borderColor: accent }}
              >
                {labels.contact}
              </h4>
              <div className="space-y-1.5 text-[9.5px] text-[#1E293B]">
                {cv.email && (
                  <div className="flex items-center gap-2 break-all">
                    <Mail className="h-3.5 w-3.5 shrink-0 text-[#0F172A]" />
                    <span>{cv.email}</span>
                  </div>
                )}
                {cv.phone && (
                  <div className="flex items-center gap-2">
                    <Phone className="h-3.5 w-3.5 shrink-0 text-[#0F172A]" />
                    <span className="tabular-nums">{cv.phone}</span>
                  </div>
                )}
                {cv.location && (
                  <div className="flex items-center gap-2">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-[#0F172A]" />
                    <span>{cv.location}</span>
                  </div>
                )}
                {cv.linkedin && (
                  <div className="flex items-center gap-2 break-all">
                    <Linkedin className="h-3.5 w-3.5 shrink-0 text-[#0F172A]" />
                    <span>{cv.linkedin}</span>
                  </div>
                )}
              </div>
            </div>

            {/* MON PROFIL */}
            {cv.summary && (
              <div className="space-y-2">
                <h4
                  className="border-b-2 pb-1 text-[10.5px] font-extrabold uppercase tracking-wider text-[#0F172A]"
                  style={{ borderColor: accent }}
                >
                  {labels.myProfile}
                </h4>
                <p className="text-[9.5px] leading-[1.5] text-[#1E293B]">{cv.summary}</p>
              </div>
            )}

            {/* LOGICIELS / COMPÉTENCES with Checkmarks */}
            {cv.skills.length > 0 && (
              <div className="space-y-2">
                <h4
                  className="border-b-2 pb-1 text-[10.5px] font-extrabold uppercase tracking-wider text-[#0F172A]"
                  style={{ borderColor: accent }}
                >
                  {labels.software}
                </h4>
                <ul className="space-y-1 text-[9.5px] text-[#1E293B]">
                  {cv.skills.slice(0, 8).map((s, i) => (
                    <li key={i} className="flex items-center gap-1.5">
                      <Check className="h-3 w-3 shrink-0" style={{ color: accent }} />
                      <span>{s}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* LANGUES with Checkmarks */}
            {cv.languages.length > 0 && (
              <div className="space-y-2">
                <h4
                  className="border-b-2 pb-1 text-[10.5px] font-extrabold uppercase tracking-wider text-[#0F172A]"
                  style={{ borderColor: accent }}
                >
                  {labels.languages}
                </h4>
                <ul className="space-y-1 text-[9.5px] text-[#1E293B]">
                  {cv.languages.map((l, i) => (
                    <li key={i} className="flex items-center gap-1.5">
                      <Check className="h-3 w-3 shrink-0" style={{ color: accent }} />
                      <span>{l}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </aside>

          {/* Right White Main Body */}
          <main className="px-6 pt-9 pb-6 space-y-5">
            {cv.experiences.length > 0 && (
              <section className="space-y-3">
                <h4
                  className="border-b-2 pb-1 text-[10.5px] font-extrabold uppercase tracking-wider text-[#0F172A]"
                  style={{ borderColor: accent }}
                >
                  {labels.experience}
                </h4>
                <div className="space-y-3.5">
                  {cv.experiences.map((exp) => (
                    <div key={exp.id}>
                      <div className="text-[10.5px] font-extrabold uppercase text-[#0F172A]">
                        {exp.company || exp.role}
                      </div>
                      {exp.company && (
                        <div className="text-[10px] font-medium text-[#334155]">{exp.role}</div>
                      )}
                      {(exp.location || exp.period) && (
                        <div className="text-[9px] italic text-[#64748B] tabular-nums">
                          {[exp.location, exp.period].filter(Boolean).join(' | ')}
                        </div>
                      )}
                      {exp.highlights.filter(Boolean).length > 0 && (
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[9.5px] leading-[1.45] text-[#1E293B]">
                          {exp.highlights.filter(Boolean).map((h, i) => (
                            <li key={i}>{h}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {cv.education.length > 0 && (
              <section className="space-y-2.5">
                <h4
                  className="border-b-2 pb-1 text-[10.5px] font-extrabold uppercase tracking-wider text-[#0F172A]"
                  style={{ borderColor: accent }}
                >
                  {labels.education}
                </h4>
                <div className="space-y-2">
                  {cv.education.map((edu) => (
                    <div key={edu.id}>
                      <div className="text-[10.5px] font-extrabold uppercase text-[#0F172A]">
                        {edu.degree}
                      </div>
                      {edu.institution && (
                        <div className="text-[10px] text-[#334155]">{edu.institution}</div>
                      )}
                      <div className="text-[9px] italic text-[#64748B] tabular-nums">
                        {[edu.location, edu.year].filter(Boolean).join(' | ')}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {(cv.softSkills || []).length > 0 && (
              <div className="space-y-1.5">
                <h4
                  className="border-b-2 pb-1 text-[10.5px] font-extrabold uppercase tracking-wider text-[#0F172A]"
                  style={{ borderColor: accent }}
                >
                  {labels.softSkills}
                </h4>
                <p className="text-[9.5px] text-[#1E293B]">{(cv.softSkills || []).join(' · ')}</p>
              </div>
            )}

            {((cv.certifications || []).length > 0 || (cv.projects || []).length > 0 || cv.otherInfo?.trim()) && (
              <section className="space-y-2">
                <h4
                  className="border-b-2 pb-1 text-[10.5px] font-extrabold uppercase tracking-wider text-[#0F172A]"
                  style={{ borderColor: accent }}
                >
                  {(cv.projects || []).length > 0 ? labels.projects : labels.certifications}
                </h4>
                {(cv.projects || []).map((p) => (
                  <div key={p.id} className="text-[9.5px] text-[#1E293B]">
                    <strong className="text-[#0F172A]">{p.name}</strong>
                    {p.period ? ` (${p.period})` : ''}
                    {p.description ? ` — ${p.description}` : ''}
                  </div>
                ))}
                {(cv.certifications || []).map((c) => (
                  <div key={c.id} className="flex justify-between text-[9.5px] text-[#1E293B]">
                    <span>
                      <strong>{c.name}</strong>
                      {c.issuer ? ` · ${c.issuer}` : ''}
                    </span>
                    <span className="tabular-nums">{c.year}</span>
                  </div>
                ))}
                {cv.otherInfo?.trim() && <p className="text-[9.5px] text-[#334155]">{cv.otherInfo}</p>}
              </section>
            )}
          </main>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 5. TECH — Azur Vague Dynamique (ÉTIENNE DROUIN Navy & Cyan Wave)
  // =========================================================================
  if (tpl.id === 'tech') {
    const cyan = '#00AEEF';
    return (
      <div className={`${frameClass} relative min-h-[780px] bg-white pb-12`}>
        {/* Geometric Angled Top Wave Header */}
        <div className="relative h-[126px] w-full overflow-hidden">
          <svg
            viewBox="0 0 640 130"
            className="h-full w-full"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <polygon points="0,0 640,0 640,124 230,78 0,115" fill={cyan} />
            <polygon points="0,0 640,0 640,104 220,66 0,98" fill={accent} />
            <polygon points="295,0 320,0 135,78 118,78" fill={cyan} fillOpacity="0.6" />
          </svg>
          <div className="absolute right-6 top-6 max-w-[390px] text-right text-white">
            <h3 className="text-[26px] font-black uppercase tracking-wide leading-none">
              {cv.fullName || 'VOTRE NOM'}
            </h3>
            {cv.headline && (
              <p className="mt-1.5 text-[10.5px] font-medium uppercase tracking-[0.14em] text-white/90">
                {cv.headline}
              </p>
            )}
          </div>
        </div>

        {/* Overlapping Circular Portrait Top-Left */}
        <div className="absolute left-6 top-4 z-20">
          <PortraitAvatar
            photoUrl={resolvedPhoto}
            fullName={cv.fullName}
            accent={accent}
            shape="circle"
            className="h-[132px] w-[132px] border-[6px] border-white shadow-md"
            bgTint="#EBF3FA"
          />
        </div>

        {/* Body Grid */}
        <div className="grid grid-cols-[38%_62%] min-h-[600px]">
          {/* Light Gray Left Sidebar */}
          <aside className="bg-[#EFEFEF] px-5 pt-14 pb-6 space-y-5">
            {cv.summary && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider" style={{ color: accent }}>
                  <User className="h-3.5 w-3.5" />
                  <span>{labels.profile}</span>
                </div>
                <p className="text-[9.5px] leading-[1.55] text-[#334155]">{cv.summary}</p>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider" style={{ color: accent }}>
                <Mail className="h-3.5 w-3.5" />
                <span>{labels.contact}</span>
              </div>
              <div className="space-y-1.5 text-[9.5px] text-[#1E293B]">
                {cv.phone && (
                  <div className="flex items-center gap-2">
                    <Phone className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />
                    <span className="tabular-nums">{cv.phone}</span>
                  </div>
                )}
                {cv.email && (
                  <div className="flex items-center gap-2 break-all">
                    <Mail className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />
                    <span>{cv.email}</span>
                  </div>
                )}
                {cv.linkedin && (
                  <div className="flex items-center gap-2 break-all">
                    <Globe className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />
                    <span>{cv.linkedin}</span>
                  </div>
                )}
                {cv.location && (
                  <div className="flex items-center gap-2">
                    <MapPin className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />
                    <span>{cv.location}</span>
                  </div>
                )}
              </div>
            </div>

            {(cv.softSkills || []).length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider" style={{ color: accent }}>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{labels.softSkills}</span>
                </div>
                <div className="space-y-1.5">
                  {(cv.softSkills || [])
                    .slice(0, 6)
                    .map((item, idx) => (
                      <div key={idx} className="grid grid-cols-[54%_46%] items-center gap-2">
                        <span className="truncate text-[8.5px] font-medium uppercase text-[#334155]">
                          {item}
                        </span>
                        <div className="h-1.5 bg-slate-300">
                          <div
                            className="h-full bg-[#334155]"
                            style={{ width: `${skillBarPercent(idx)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}

            {cv.languages.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider" style={{ color: accent }}>
                  <Globe className="h-3.5 w-3.5" />
                  <span>{labels.languages}</span>
                </div>
                <div className="space-y-1 text-[9px] text-[#334155]">
                  {cv.languages.map((l, idx) => (
                    <div key={idx}>{l}</div>
                  ))}
                </div>
              </div>
            )}
          </aside>

          {/* Right White Main Column */}
          <main className="px-6 pt-3 pb-6 space-y-4">
            {cv.education.length > 0 && (
              <section className="space-y-2.5">
                <div
                  className="inline-flex min-w-[200px] items-center justify-center rounded-full px-6 py-1.5 text-[10.5px] font-extrabold uppercase tracking-widest text-white"
                  style={{ backgroundColor: accent, boxShadow: `5px 0 0 ${cyan}` }}
                >
                  {labels.education}
                </div>
                <div className="space-y-2">
                  {cv.education.map((edu) => (
                    <div key={edu.id}>
                      <div className="flex flex-wrap items-baseline gap-2 text-[10px]">
                        <span className="font-semibold text-[#475569]">{edu.institution}</span>
                        <span className="font-extrabold uppercase text-[#0F172A]">{edu.degree}</span>
                        <span className="ml-auto text-[9px] font-semibold text-[#64748B] tabular-nums">
                          {edu.year}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {cv.experiences.length > 0 && (
              <section className="space-y-2.5">
                <div
                  className="inline-flex min-w-[200px] items-center justify-center rounded-full px-6 py-1.5 text-[10.5px] font-extrabold uppercase tracking-widest text-white"
                  style={{ backgroundColor: accent, boxShadow: `5px 0 0 ${cyan}` }}
                >
                  {labels.experience}
                </div>
                <div className="space-y-3">
                  {cv.experiences.map((exp, idx) => (
                    <div key={exp.id} className="grid grid-cols-[64px_16px_1fr] gap-2">
                      <div className="text-[9px] font-bold text-[#475569] tabular-nums">
                        {exp.period}
                      </div>
                      <div className="flex flex-col items-center">
                        <span
                          className="mt-0.5 h-3 w-3 rounded-full"
                          style={{ backgroundColor: accent }}
                        />
                        {idx < cv.experiences.length - 1 && (
                          <span className="w-[2px] flex-1" style={{ backgroundColor: accent }} />
                        )}
                      </div>
                      <div className="pb-1">
                        <div className="text-[10px] font-extrabold uppercase text-[#0F172A]">
                          {exp.role}
                          {exp.company ? (
                            <span className="font-bold text-[#334155]"> · {exp.company}</span>
                          ) : null}
                        </div>
                        {exp.highlights.filter(Boolean).length > 0 && (
                          <p className="mt-0.5 text-[9.5px] leading-[1.45] text-[#475569]">
                            {exp.highlights.filter(Boolean).join(' ')}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {cv.skills.length > 0 && (
              <section className="space-y-2.5">
                <div
                  className="inline-flex min-w-[200px] items-center justify-center rounded-full px-6 py-1.5 text-[10.5px] font-extrabold uppercase tracking-widest text-white"
                  style={{ backgroundColor: accent, boxShadow: `5px 0 0 ${cyan}` }}
                >
                  {labels.software}
                </div>
                <div className="space-y-1.5 pt-1">
                  {cv.skills.slice(0, 6).map((s, idx) => (
                    <div key={idx} className="grid grid-cols-[44%_56%] items-center gap-3">
                      <span className="truncate text-[10px] font-medium uppercase text-[#334155]">
                        {s}
                      </span>
                      <div className="h-1.5 bg-slate-200">
                        <div
                          className="h-full bg-[#334155]"
                          style={{ width: `${skillBarPercent(idx)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {((cv.projects || []).length > 0 || (cv.certifications || []).length > 0 || cv.otherInfo?.trim()) && (
              <section className="space-y-2">
                <div
                  className="inline-flex min-w-[200px] items-center justify-center rounded-full px-6 py-1.5 text-[10.5px] font-extrabold uppercase tracking-widest text-white"
                  style={{ backgroundColor: accent, boxShadow: `5px 0 0 ${cyan}` }}
                >
                  {(cv.projects || []).length > 0 ? labels.projects : labels.certifications}
                </div>
                <div className="space-y-1 text-[9.5px] text-[#334155]">
                  {(cv.projects || []).map((p) => (
                    <div key={p.id}>
                      <strong className="text-[#0F172A]">{p.name}</strong>
                      {p.period ? ` (${p.period})` : ''}
                      {p.description ? ` — ${p.description}` : ''}
                    </div>
                  ))}
                  {(cv.certifications || []).map((c) => (
                    <div key={c.id} className="flex justify-between">
                      <span>
                        <strong className="text-[#0F172A]">{c.name}</strong>
                        {c.issuer ? ` · ${c.issuer}` : ''}
                      </span>
                      <span className="tabular-nums">{c.year}</span>
                    </div>
                  ))}
                  {cv.otherInfo?.trim() && <p>{cv.otherInfo}</p>}
                </div>
              </section>
            )}
          </main>
        </div>

        {/* Geometric Bottom Wave */}
        <svg
          viewBox="0 0 640 70"
          className="pointer-events-none absolute bottom-0 left-0 h-[56px] w-full"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polygon points="0,12 465,54 640,8 640,70 0,70" fill={cyan} />
          <polygon points="0,24 470,60 640,22 640,70 0,70" fill={accent} />
        </svg>
      </div>
    );
  }

  // =========================================================================
  // 6. CREATIVE — Turquoise Géométrique (CÉCILE RENÉ Faceted Waves + Circular Language Rings)
  // =========================================================================
  if (tpl.id === 'creative') {
    const deepTeal = '#0A8B82';
    return (
      <div className={`${frameClass} relative min-h-[780px] bg-white pb-14`}>
        {/* Faceted Turquoise Top Wave */}
        <svg
          viewBox="0 0 640 90"
          className="h-[74px] w-full"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polygon points="0,0 640,0 640,72 520,44 395,78 210,36 0,84" fill={accent} />
          <polygon points="150,0 530,0 395,78 210,36" fill={deepTeal} fillOpacity="0.45" />
          <polygon points="480,0 640,0 640,72 520,44" fill={deepTeal} fillOpacity="0.65" />
        </svg>

        <div className="relative z-10 -mt-12 grid grid-cols-[38%_62%] gap-5 px-5">
          {/* Left Column */}
          <aside className="space-y-4">
            <div className="flex flex-col items-center text-center">
              <div
                className="rounded-full p-1 bg-white shadow-sm"
                style={{ border: `5px solid ${accent}` }}
              >
                <PortraitAvatar
                  photoUrl={resolvedPhoto}
                  fullName={cv.fullName}
                  accent={accent}
                  shape="circle"
                  className="h-[126px] w-[126px]"
                  bgTint="#E7F7F6"
                />
              </div>
              <h3 className="mt-3 text-[22px] font-black uppercase tracking-tight text-[#0F172A]">
                {cv.fullName || 'VOTRE NOM'}
              </h3>
              {cv.headline && (
                <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: accent }}>
                  {cv.headline}
                </p>
              )}
              {cv.summary && (
                <p className="mt-2 text-left text-[9.5px] leading-[1.5] text-[#475569]">
                  {cv.summary}
                </p>
              )}
            </div>

            {/* CONTACT with asymmetric leaf icon badges */}
            <div className="space-y-2">
              <h4 className="text-center text-[11px] font-extrabold uppercase tracking-widest text-[#0F172A]">
                {labels.contact}
              </h4>
              <div className="space-y-2 text-[9.5px] text-[#1E293B]">
                {cv.phone && (
                  <div className="flex items-center gap-2.5">
                    <span
                      className="flex h-6 w-7 shrink-0 items-center justify-center rounded-tl-xl rounded-br-xl text-white"
                      style={{ backgroundColor: accent }}
                    >
                      <Phone className="h-3 w-3" />
                    </span>
                    <span className="tabular-nums">{cv.phone}</span>
                  </div>
                )}
                {cv.email && (
                  <div className="flex items-center gap-2.5 break-all">
                    <span
                      className="flex h-6 w-7 shrink-0 items-center justify-center rounded-tl-xl rounded-br-xl text-white"
                      style={{ backgroundColor: accent }}
                    >
                      <Mail className="h-3 w-3" />
                    </span>
                    <span>{cv.email}</span>
                  </div>
                )}
                {cv.linkedin && (
                  <div className="flex items-center gap-2.5 break-all">
                    <span
                      className="flex h-6 w-7 shrink-0 items-center justify-center rounded-tl-xl rounded-br-xl text-white"
                      style={{ backgroundColor: accent }}
                    >
                      <Globe className="h-3 w-3" />
                    </span>
                    <span>{cv.linkedin}</span>
                  </div>
                )}
                {cv.location && (
                  <div className="flex items-center gap-2.5">
                    <span
                      className="flex h-6 w-7 shrink-0 items-center justify-center rounded-tl-xl rounded-br-xl text-white"
                      style={{ backgroundColor: accent }}
                    >
                      <MapPin className="h-3 w-3" />
                    </span>
                    <span>{cv.location}</span>
                  </div>
                )}
              </div>
            </div>

            {/* COMPÉTENCES with horizontal bars */}
            {cv.skills.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-center text-[11px] font-extrabold uppercase tracking-widest text-[#0F172A]">
                  {labels.skills}
                </h4>
                <div className="space-y-1.5">
                  {cv.skills.slice(0, 6).map((s, idx) => (
                    <div key={idx} className="grid grid-cols-[52%_48%] items-center gap-2">
                      <span className="truncate text-[8.5px] uppercase text-[#334155]">{s}</span>
                      <div className="h-1.5 bg-slate-200">
                        <div
                          className="h-full bg-[#334155]"
                          style={{ width: `${skillBarPercent(idx)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </aside>

          {/* Right Main Column */}
          <main className="pt-14 space-y-4">
            {cv.education.length > 0 && (
              <section className="space-y-2.5">
                <div
                  className="rounded-tl-2xl rounded-br-2xl py-1.5 text-center text-[11px] font-extrabold uppercase tracking-widest text-white"
                  style={{ backgroundColor: accent }}
                >
                  {labels.education}
                </div>
                <div className="space-y-2.5">
                  {cv.education.map((edu, idx) => (
                    <div key={edu.id} className="grid grid-cols-[12px_74px_1fr] gap-2">
                      <div className="flex flex-col items-center">
                        <span className="mt-1 h-2 w-2 rounded-full bg-[#0F172A]" />
                        {idx < cv.education.length - 1 && (
                          <span className="w-[1.5px] flex-1 bg-[#334155]" />
                        )}
                      </div>
                      <div className="text-[9px] text-[#475569]">
                        <div className="tabular-nums">{edu.year}</div>
                        <div className="font-semibold text-[#1E293B]">{edu.institution}</div>
                      </div>
                      <div>
                        <div className="text-[10px] font-extrabold uppercase text-[#0F172A]">
                          {edu.degree}
                        </div>
                        {edu.location && (
                          <div className="text-[9px] text-[#64748B]">{edu.location}</div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {cv.experiences.length > 0 && (
              <section className="space-y-2.5">
                <div
                  className="rounded-tl-2xl rounded-br-2xl py-1.5 text-center text-[11px] font-extrabold uppercase tracking-widest text-white"
                  style={{ backgroundColor: accent }}
                >
                  {labels.experience}
                </div>
                <div className="space-y-3">
                  {cv.experiences.map((exp, idx) => (
                    <div key={exp.id} className="grid grid-cols-[12px_88px_1fr] gap-2">
                      <div className="flex flex-col items-center">
                        <span className="mt-1 h-2 w-2 rounded-full bg-[#0F172A]" />
                        {idx < cv.experiences.length - 1 && (
                          <span className="w-[1.5px] flex-1 bg-[#334155]" />
                        )}
                      </div>
                      <div>
                        <div className="text-[9.5px] font-bold uppercase text-[#1E293B]">
                          {exp.role}
                        </div>
                        <div className="text-[8.5px] text-[#64748B] tabular-nums">{exp.period}</div>
                      </div>
                      <div>
                        <div className="text-[10px] font-extrabold uppercase text-[#0F172A]">
                          {exp.company}
                        </div>
                        {exp.highlights.filter(Boolean).length > 0 && (
                          <p className="mt-0.5 text-[9.5px] leading-[1.45] text-[#475569]">
                            {exp.highlights.filter(Boolean).join(' ')}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* LANGUES as circular SVG rings */}
            {cv.languages.length > 0 && (
              <section className="space-y-3">
                <div
                  className="rounded-tl-2xl rounded-br-2xl py-1.5 text-center text-[11px] font-extrabold uppercase tracking-widest text-white"
                  style={{ backgroundColor: accent }}
                >
                  {labels.languages}
                </div>
                <div className="flex flex-wrap items-center justify-around gap-3 pt-1">
                  {cv.languages.slice(0, 3).map((l, idx) => {
                    const shortName = l.split(/[-–—(:]/)[0].trim();
                    const pct = idx === 0 ? 100 : idx === 1 ? 85 : 70;
                    const dash = Math.round((pct / 100) * 138);
                    return (
                      <div key={idx} className="relative flex h-16 w-16 items-center justify-center">
                        <svg viewBox="0 0 54 54" className="h-full w-full -rotate-90" aria-hidden="true">
                          <circle cx="27" cy="27" r="22" fill="none" stroke="#E2E8F0" strokeWidth="3.5" />
                          <circle
                            cx="27"
                            cy="27"
                            r="22"
                            fill="none"
                            stroke="#1E293B"
                            strokeWidth="3.5"
                            strokeDasharray={`${dash} 140`}
                            strokeLinecap="round"
                          />
                        </svg>
                        <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-1">
                          <span className="text-[8.5px] font-bold leading-tight text-[#0F172A] truncate max-w-[46px]">
                            {shortName}
                          </span>
                          <span className="text-[7.5px] font-semibold text-[#475569] tabular-nums">
                            {pct}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {((cv.projects || []).length > 0 || (cv.certifications || []).length > 0 || (cv.softSkills || []).length > 0 || cv.otherInfo?.trim()) && (
              <section className="space-y-2">
                <div
                  className="rounded-tl-2xl rounded-br-2xl py-1.5 text-center text-[11px] font-extrabold uppercase tracking-widest text-white"
                  style={{ backgroundColor: accent }}
                >
                  {(cv.projects || []).length > 0 ? labels.projects : labels.certifications}
                </div>
                <div className="space-y-1 text-[9.5px] text-[#334155]">
                  {(cv.projects || []).map((p) => (
                    <div key={p.id}>
                      <strong className="text-[#0F172A]">{p.name}</strong>
                      {p.period ? ` (${p.period})` : ''}
                      {p.description ? ` — ${p.description}` : ''}
                    </div>
                  ))}
                  {(cv.certifications || []).map((c) => (
                    <div key={c.id} className="flex justify-between">
                      <span>
                        <strong className="text-[#0F172A]">{c.name}</strong>
                        {c.issuer ? ` · ${c.issuer}` : ''}
                      </span>
                      <span className="tabular-nums">{c.year}</span>
                    </div>
                  ))}
                  {(cv.softSkills || []).length > 0 && (
                    <div>
                      <strong className="text-[#0F172A]">{labels.softSkills} : </strong>
                      {(cv.softSkills || []).join(', ')}
                    </div>
                  )}
                  {cv.otherInfo?.trim() && <p>{cv.otherInfo}</p>}
                </div>
              </section>
            )}
          </main>
        </div>

        {/* Faceted Bottom Turquoise Wave */}
        <svg
          viewBox="0 0 640 80"
          className="pointer-events-none absolute bottom-0 left-0 h-[62px] w-full"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polygon points="0,12 205,54 430,18 640,46 640,80 0,80" fill={accent} />
          <polygon points="120,80 205,16 470,68 640,80" fill={deepTeal} fillOpacity="0.55" />
        </svg>
      </div>
    );
  }

  // =========================================================================
  // 7. FINANCE — Élégance Minuit (Sandrine LEROY Midnight Sidebar + 5-Dot Matrix)
  // =========================================================================
  if (tpl.id === 'finance') {
    const renderDots = (filled: number, light = false) => (
      <span className="inline-flex items-center gap-0.5">
        {[1, 2, 3, 4, 5].map((n) => (
          <span
            key={n}
            className="h-1.5 w-1.5 rounded-full"
            style={{
              backgroundColor:
                n <= filled ? (light ? '#FFFFFF' : '#334155') : light ? 'rgba(255,255,255,0.28)' : '#CBD5E1',
            }}
          />
        ))}
      </span>
    );

    return (
      <div className={`${frameClass} grid grid-cols-[33%_67%] min-h-[780px]`}>
        {/* Deep Midnight Left Sidebar */}
        <aside className="px-5 py-6 text-white space-y-5" style={{ backgroundColor: accent }}>
          <div className="flex flex-col items-center text-center">
            <PortraitAvatar
              photoUrl={resolvedPhoto}
              fullName={cv.fullName}
              accent={accent}
              shape="circle"
              className="h-28 w-28 border-2 border-white/40"
              bgTint="#CBD5E1"
            />
            <h3 className="mt-4 text-[17px] font-bold tracking-tight text-white">
              {firstName} <span className="uppercase">{lastName}</span>
            </h3>
            {cv.headline && (
              <p className="mt-1 text-[10px] italic text-white/80 leading-snug">{cv.headline}</p>
            )}
          </div>

          {/* Contact */}
          <div className="space-y-2">
            <h4 className="text-[11px] font-bold text-white">{labels.contact}</h4>
            <div className="space-y-1.5 text-[9.5px] text-white/85">
              {cv.location && (
                <div className="flex items-center gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-xs bg-white/15">
                    <MapPin className="h-3 w-3" />
                  </span>
                  <span>{cv.location}</span>
                </div>
              )}
              {cv.phone && (
                <div className="flex items-center gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-xs bg-white/15">
                    <Phone className="h-3 w-3" />
                  </span>
                  <span className="tabular-nums">{cv.phone}</span>
                </div>
              )}
              {cv.email && (
                <div className="flex items-center gap-2 break-all">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-xs bg-white/15">
                    <Mail className="h-3 w-3" />
                  </span>
                  <span>{cv.email}</span>
                </div>
              )}
              {cv.linkedin && (
                <div className="flex items-center gap-2 break-all">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-xs bg-white/15">
                    <Globe className="h-3 w-3" />
                  </span>
                  <span>{cv.linkedin}</span>
                </div>
              )}
            </div>
          </div>

          {/* Langues with 5-dot indicators */}
          {cv.languages.length > 0 && (
            <div className="space-y-1.5">
              <h4 className="text-[11px] font-bold text-white">{labels.languages}</h4>
              <div className="space-y-1 text-[9.5px] text-white/85">
                {cv.languages.slice(0, 4).map((l, idx) => (
                  <div key={idx} className="flex items-center justify-between gap-2">
                    <span className="truncate">{l.split(/[-–—(]/)[0].trim()}</span>
                    {renderDots(Math.max(3, 5 - idx), true)}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Outils / Certifications */}
          {((cv.softSkills || []).length > 0 || (cv.certifications || []).length > 0) && (
            <div className="space-y-1.5">
              <h4 className="text-[11px] font-bold text-white">{labels.software}</h4>
              <div className="space-y-1 text-[9.5px] text-white/85">
                {((cv.softSkills || []).length > 0
                  ? cv.softSkills || []
                  : (cv.certifications || []).map((c) => c.name)
                )
                  .slice(0, 4)
                  .map((item, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2">
                      <span className="truncate">{item}</span>
                      {renderDots(dotLevel(idx), true)}
                    </div>
                  ))}
              </div>
            </div>
          )}

          {/* Intérêts */}
          {interests.length > 0 && (
            <div className="space-y-1.5">
              <h4 className="text-[11px] font-bold text-white">{labels.interests}</h4>
              <div className="space-y-1 text-[9.5px] text-white/85">
                {interests.slice(0, 4).map((item, idx) => (
                  <div key={idx} className="flex items-center justify-between gap-2">
                    <span className="truncate">{item}</span>
                    {renderDots(4, true)}
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>

        {/* Right Soft Gray Main Column */}
        <main className="bg-[#F2F2F2] pl-6 pr-0 py-6 space-y-5">
          {cv.summary && (
            <p className="pr-6 text-[10px] leading-[1.5] text-[#475569]">{cv.summary}</p>
          )}

          {cv.experiences.length > 0 && (
            <section className="space-y-3">
              <div className="ml-10 rounded-l-full border border-r-0 border-slate-400 bg-white/50 px-5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#334155]">
                {labels.experience}
              </div>
              <div className="pr-6 space-y-3">
                {cv.experiences.map((exp, idx) => (
                  <div key={exp.id} className="grid grid-cols-[68px_14px_1fr] gap-2">
                    <div className="text-[8.5px] font-bold text-[#1E293B] leading-snug tabular-nums">
                      <div>{exp.period}</div>
                      {exp.location && <div className="font-normal text-[#64748B]">{exp.location}</div>}
                    </div>
                    <div className="flex flex-col items-center">
                      <span className="mt-1 h-2.5 w-2.5 rounded-full bg-[#1E293B]" />
                      {idx < cv.experiences.length - 1 && (
                        <span className="w-[1px] flex-1 bg-slate-400" />
                      )}
                    </div>
                    <div>
                      <div className="text-[9.5px] uppercase">
                        <span className="font-extrabold text-[#0F172A]">{exp.company}</span>
                        {exp.role ? (
                          <span className="font-medium text-[#64748B]"> | {exp.role}</span>
                        ) : null}
                      </div>
                      {exp.highlights.filter(Boolean).length > 0 && (
                        <ul className="mt-1 list-disc space-y-0.5 pl-3.5 text-[9px] leading-[1.4] text-[#475569]">
                          {exp.highlights.filter(Boolean).map((h, i) => (
                            <li key={i}>{h}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {cv.education.length > 0 && (
            <section className="space-y-2.5">
              <div className="ml-10 rounded-l-full border border-r-0 border-slate-400 bg-white/50 px-5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#334155]">
                {labels.education}
              </div>
              <div className="pr-6 space-y-2">
                {cv.education.map((edu, idx) => (
                  <div key={edu.id} className="grid grid-cols-[68px_14px_1fr] gap-2">
                    <div className="text-[8.5px] font-bold text-[#1E293B] tabular-nums">
                      <div>{edu.year}</div>
                      {edu.location && <div className="font-normal text-[#64748B]">{edu.location}</div>}
                    </div>
                    <div className="flex flex-col items-center">
                      <span className="mt-1 h-2.5 w-2.5 rounded-full bg-[#1E293B]" />
                      {idx < cv.education.length - 1 && (
                        <span className="w-[1px] flex-1 bg-slate-400" />
                      )}
                    </div>
                    <div>
                      <div className="text-[9.5px] font-extrabold uppercase text-[#0F172A]">
                        {edu.institution || edu.degree}
                      </div>
                      <div className="text-[9px] text-[#475569]">{edu.degree}</div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {cv.skills.length > 0 && (
            <section className="space-y-3">
              <div className="ml-10 rounded-l-full border border-r-0 border-slate-400 bg-white/50 px-5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#334155]">
                {labels.skills}
              </div>
              <div className="grid grid-cols-3 gap-3 pr-6 text-center">
                {cv.skills.slice(0, 6).map((s, idx) => {
                  const dots = dotLevel(idx);
                  return (
                    <div key={idx} className="flex flex-col items-center gap-1">
                      <span className="text-[9px] font-medium text-[#334155] leading-tight">{s}</span>
                      {renderDots(dots, false)}
                      <span className="text-[8.5px] text-[#64748B] tabular-nums">{dots * 20}%</span>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {((cv.projects || []).length > 0 || ((cv.softSkills || []).length > 0 && (cv.certifications || []).length > 0)) && (
            <section className="space-y-2">
              <div className="ml-10 rounded-l-full border border-r-0 border-slate-400 bg-white/50 px-5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#334155]">
                {(cv.projects || []).length > 0 ? labels.projects : labels.certifications}
              </div>
              <div className="pr-6 space-y-1 text-[9.5px] text-[#334155]">
                {(cv.projects || []).map((p) => (
                  <div key={p.id}>
                    <strong className="text-[#0F172A]">{p.name}</strong>
                    {p.period ? ` (${p.period})` : ''}
                    {p.description ? ` — ${p.description}` : ''}
                  </div>
                ))}
                {(cv.certifications || []).map((c) => (
                  <div key={c.id} className="flex justify-between">
                    <span>
                      <strong className="text-[#0F172A]">{c.name}</strong>
                      {c.issuer ? ` · ${c.issuer}` : ''}
                    </span>
                    <span className="tabular-nums">{c.year}</span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </main>
      </div>
    );
  }

  // =========================================================================
  // 8. STUDENT — Pétrole Exécutif (FRANÇOIS FOURNIER Petrol Gradient Header)
  // =========================================================================
  if (tpl.id === 'student') {
    return (
      <div className={`${frameClass} min-h-[780px] bg-white`}>
        {/* Full-Width Petrol Gradient Header */}
        <header
          className="px-6 pt-6 pb-5 text-white"
          style={{
            background: `linear-gradient(125deg, ${accent} 0%, #348FA6 100%)`,
          }}
        >
          <div className="text-center">
            <h3 className="text-[22px] font-extrabold uppercase tracking-[0.08em]">
              {cv.fullName || 'VOTRE NOM'}
            </h3>
            {cv.headline && <p className="mt-1 text-[11px] text-white/90">{cv.headline}</p>}
          </div>

          <div className="my-3.5 h-[2px] w-full bg-black/20" />

          <div className="grid grid-cols-3 gap-3 text-[9.5px]">
            <div className="flex items-center gap-2">
              <Phone className="h-4 w-4 shrink-0 text-white/85" />
              <div className="min-w-0">
                <div className="font-bold">{labels.phone}</div>
                <div className="truncate text-white/85 tabular-nums">{cv.phone || '—'}</div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 shrink-0 text-white/85" />
              <div className="min-w-0">
                <div className="font-bold">{labels.email}</div>
                <div className="truncate text-white/85">{cv.email || '—'}</div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Linkedin className="h-4 w-4 shrink-0 text-white/85" />
              <div className="min-w-0">
                <div className="font-bold">LinkedIn</div>
                <div className="truncate text-white/85">{cv.linkedin || cv.location || '—'}</div>
              </div>
            </div>
          </div>
        </header>

        {/* Clean Single-Column Body */}
        <div className="px-6 py-5 space-y-4">
          {/* Portrait + Profil Row */}
          <div className="flex items-start gap-4">
            <PortraitAvatar
              photoUrl={resolvedPhoto}
              fullName={cv.fullName}
              accent={accent}
              shape="square"
              className="h-24 w-24 border border-slate-200"
              bgTint="#EBF4F7"
            />
            <div className="flex-1">
              <h4
                className="text-[11px] font-extrabold uppercase tracking-wider"
                style={{ color: accent }}
              >
                {labels.profile}
              </h4>
              <p className="mt-1.5 text-[10px] leading-[1.55] text-[#334155]">
                {cv.summary || cv.headline}
              </p>
            </div>
          </div>

          {cv.experiences.length > 0 && (
            <section className="space-y-3">
              <h4
                className="text-[11px] font-extrabold uppercase tracking-wider"
                style={{ color: accent }}
              >
                {labels.experience}
              </h4>
              <div className="space-y-3">
                {cv.experiences.map((exp) => (
                  <div key={exp.id}>
                    <div className="flex items-baseline justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-bold text-[#0F172A]">{exp.role}</div>
                        <div className="text-[10px] text-[#475569]">
                          {[exp.company, exp.location].filter(Boolean).join(', ')}
                        </div>
                      </div>
                      <span className="text-[9.5px] font-medium text-[#334155] tabular-nums">
                        {exp.period}
                      </span>
                    </div>
                    {exp.highlights.filter(Boolean).length > 0 && (
                      <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[10px] leading-[1.45] text-[#334155]">
                        {exp.highlights.filter(Boolean).map((h, i) => (
                          <li key={i}>{h}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {cv.education.length > 0 && (
            <section className="space-y-2">
              <h4
                className="text-[11px] font-extrabold uppercase tracking-wider"
                style={{ color: accent }}
              >
                {labels.education}
              </h4>
              <div className="space-y-1.5">
                {cv.education.map((edu) => (
                  <div key={edu.id} className="flex items-baseline justify-between gap-2">
                    <div>
                      <div className="text-[10.5px] font-bold text-[#0F172A]">{edu.degree}</div>
                      <div className="text-[10px] text-[#475569]">
                        {[edu.institution, edu.location].filter(Boolean).join(', ')}
                      </div>
                    </div>
                    <span className="text-[9.5px] text-[#334155] tabular-nums">{edu.year}</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {(cv.skills.length > 0 || (cv.softSkills || []).length > 0) && (
            <section className="space-y-1.5">
              <h4
                className="text-[11px] font-extrabold uppercase tracking-wider"
                style={{ color: accent }}
              >
                {labels.skills}
              </h4>
              {cv.skills.length > 0 && (
                <ul className="grid grid-cols-2 gap-x-6 gap-y-1 list-disc pl-4 text-[10px] text-[#1E293B]">
                  {cv.skills.slice(0, 10).map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              )}
              {(cv.softSkills || []).length > 0 && (
                <p className="text-[10px] text-[#334155]">
                  <strong className="text-[#0F172A]">{labels.softSkills} : </strong>
                  {(cv.softSkills || []).join('  ·  ')}
                </p>
              )}
            </section>
          )}

          {cv.languages.length > 0 && (
            <section className="space-y-1">
              <h4
                className="text-[11px] font-extrabold uppercase tracking-wider"
                style={{ color: accent }}
              >
                {labels.languages}
              </h4>
              <p className="text-[10px] text-[#334155]">{cv.languages.join('  ·  ')}</p>
            </section>
          )}

          {((cv.projects || []).length > 0 || (cv.certifications || []).length > 0 || cv.otherInfo?.trim()) && (
            <section className="space-y-1.5">
              <h4
                className="text-[11px] font-extrabold uppercase tracking-wider"
                style={{ color: accent }}
              >
                {(cv.projects || []).length > 0 ? labels.projects : labels.activities}
              </h4>
              {(cv.projects || []).map((p) => (
                <div key={p.id} className="text-[10px] text-[#334155]">
                  <strong className="text-[#0F172A]">{p.name}</strong>
                  {p.period ? ` (${p.period})` : ''}
                  {p.description ? ` — ${p.description}` : ''}
                </div>
              ))}
              {(cv.certifications || []).map((c) => (
                <div key={c.id} className="flex justify-between text-[10px] text-[#334155]">
                  <span>
                    <strong className="text-[#0F172A]">{c.name}</strong>
                    {c.issuer ? ` · ${c.issuer}` : ''}
                  </span>
                  <span className="tabular-nums">{c.year}</span>
                </div>
              ))}
              {cv.otherInfo?.trim() && (
                <p className="text-[10px] text-[#334155]">{cv.otherInfo}</p>
              )}
            </section>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // 9. MINIMALIST — Atelier Minimaliste (Photo-Free Slab-Serif Editorial ATS)
  // =========================================================================
  if (tpl.id === 'minimalist') {
    return (
      <div className={`${frameClass} min-h-[780px] bg-white px-8 py-7 space-y-4`}>
        {/* Header: Left Stacked Slab-Serif Name + Right Teal-Icon Contact Stack */}
        <header className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-[27px] font-black leading-[1.08] tracking-tight text-[#1E293B]">
              <div>{firstName}</div>
              {lastName && <div>{lastName}</div>}
            </h3>
            {cv.headline && (
              <p className="mt-1 text-[11px] font-medium text-[#475569]">{cv.headline}</p>
            )}
          </div>
          <div className="space-y-1 text-right text-[9.5px] text-[#475569]">
            {cv.location && (
              <div className="flex items-center justify-end gap-1.5">
                <span>{cv.location}</span>
                <MapPin className="h-3 w-3 shrink-0" style={{ color: accent }} />
              </div>
            )}
            {cv.phone && (
              <div className="flex items-center justify-end gap-1.5">
                <span className="tabular-nums">{cv.phone}</span>
                <Phone className="h-3 w-3 shrink-0" style={{ color: accent }} />
              </div>
            )}
            {cv.email && (
              <div className="flex items-center justify-end gap-1.5">
                <span>{cv.email}</span>
                <Mail className="h-3 w-3 shrink-0" style={{ color: accent }} />
              </div>
            )}
            {cv.linkedin && (
              <div className="flex items-center justify-end gap-1.5">
                <span>{cv.linkedin}</span>
                <Linkedin className="h-3 w-3 shrink-0" style={{ color: accent }} />
              </div>
            )}
          </div>
        </header>

        {cv.summary && (
          <p className="text-[10.5px] leading-[1.55] text-[#475569]">{cv.summary}</p>
        )}

        {/* Compétences (2-col with teal bullets) */}
        {cv.skills.length > 0 && (
          <section className="border-t border-slate-200 pt-3">
            <h4 className="text-[13.5px] font-black text-[#1E293B]">{labels.skills}</h4>
            <ul className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-[10px] text-[#475569]">
              {cv.skills.slice(0, 10).map((s, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span
                    className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: accent }}
                  />
                  <span>{s}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Expérience */}
        {cv.experiences.length > 0 && (
          <section className="border-t border-slate-200 pt-3 space-y-3">
            <h4 className="text-[13.5px] font-black text-[#1E293B]">
              {labels.experience}
            </h4>
            {cv.experiences.map((exp) => (
              <div key={exp.id}>
                {exp.period && (
                  <div className="text-[8.5px] font-semibold uppercase tracking-wider text-[#64748B] tabular-nums">
                    {exp.period}
                  </div>
                )}
                <div className="text-[12px] font-bold">
                  <span style={{ color: accent }}>{exp.role}</span>
                  {(exp.company || exp.location) && (
                    <span className="text-[#475569]">
                      {' '}
                      / {[exp.company, exp.location].filter(Boolean).join(', ')}
                    </span>
                  )}
                </div>
                {exp.highlights.filter(Boolean).length > 0 && (
                  <p className="mt-1 text-[10px] leading-[1.5] text-[#475569]">
                    {exp.highlights.filter(Boolean).join(' ')}
                  </p>
                )}
              </div>
            ))}
          </section>
        )}

        {/* Formation */}
        {cv.education.length > 0 && (
          <section className="border-t border-slate-200 pt-3 space-y-2.5">
            <h4 className="text-[13.5px] font-black text-[#1E293B]">
              {labels.education}
            </h4>
            {cv.education.map((edu) => (
              <div key={edu.id}>
                {edu.year && (
                  <div className="text-[8.5px] font-semibold uppercase tracking-wider text-[#64748B] tabular-nums">
                    {edu.year}
                  </div>
                )}
                <div className="text-[12px] font-bold">
                  <span style={{ color: accent }}>{edu.degree}</span>
                  {edu.institution && (
                    <span className="text-[#475569]">
                      {' '}
                      / {[edu.institution, edu.location].filter(Boolean).join(', ')}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </section>
        )}

        {/* Projets / Activités / Langues / Certifications / Soft Skills */}
        {(cv.languages.length > 0 || (cv.softSkills || []).length > 0 || (cv.certifications || []).length > 0 || (cv.projects || []).length > 0 || cv.otherInfo) && (
          <section className="border-t border-slate-200 pt-3">
            <h4 className="text-[13.5px] font-black text-[#1E293B]">
              {labels.activities}
            </h4>
            {(cv.projects || []).length > 0 && (
              <div className="mt-1.5 space-y-1 text-[10px] text-[#475569]">
                {(cv.projects || []).map((p) => (
                  <div key={p.id}>
                    <strong style={{ color: accent }}>{p.name}</strong>
                    {p.period ? ` (${p.period})` : ''}
                    {p.description ? ` — ${p.description}` : ''}
                  </div>
                ))}
              </div>
            )}
            <p className="mt-1.5 text-[10px] leading-[1.5] text-[#475569]">
              {[
                (cv.softSkills || []).length > 0 ? `${labels.softSkills} : ${(cv.softSkills || []).join(', ')}` : '',
                cv.languages.length > 0 ? `${labels.languages} : ${cv.languages.join(', ')}` : '',
                (cv.certifications || []).length > 0
                  ? `${labels.certifications} : ${(cv.certifications || []).map((c) => c.name).join(', ')}`
                  : '',
                cv.otherInfo || '',
              ]
                .filter(Boolean)
                .join('  ·  ')}
            </p>
          </section>
        )}
      </div>
    );
  }

  // =========================================================================
  // 10. SALES — Cobalt Chronologique (Elsa Manet Swiss Cobalt Timeline)
  // =========================================================================
  if (tpl.id === 'sales') {
    return (
      <div className={`${frameClass} min-h-[780px] bg-white px-7 py-6 space-y-5`}>
        {/* Header: Left Name + Cobalt Subtitle + Contact Grid | Right Circular Portrait */}
        <header className="flex items-start justify-between gap-4">
          <div className="flex-1 space-y-2.5">
            <div>
              <h3 className="text-[22px] font-extrabold tracking-tight text-[#0F172A]">
                {cv.fullName || 'Votre Nom'}
              </h3>
              {cv.headline && (
                <p className="text-[12px] font-medium" style={{ color: accent }}>
                  {cv.headline}
                </p>
              )}
              <div className="mt-2 h-[1.5px] w-24" style={{ backgroundColor: accent }} />
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[9.5px] text-[#334155]">
              {cv.phone && (
                <div className="flex items-center gap-1.5 tabular-nums">
                  <Phone className="h-3 w-3 text-slate-400 shrink-0" />
                  <span>{cv.phone}</span>
                </div>
              )}
              {cv.location && (
                <div className="flex items-center gap-1.5">
                  <MapPin className="h-3 w-3 text-slate-400 shrink-0" />
                  <span>{cv.location}</span>
                </div>
              )}
              {cv.email && (
                <div className="flex items-center gap-1.5 break-all">
                  <Mail className="h-3 w-3 text-slate-400 shrink-0" />
                  <span>{cv.email}</span>
                </div>
              )}
              {cv.linkedin && (
                <div className="flex items-center gap-1.5 break-all">
                  <Linkedin className="h-3 w-3 text-slate-400 shrink-0" />
                  <span>{cv.linkedin}</span>
                </div>
              )}
            </div>
          </div>

          <PortraitAvatar
            photoUrl={resolvedPhoto}
            fullName={cv.fullName}
            accent={accent}
            shape="circle"
            className="h-24 w-24 border border-slate-200"
            bgTint="#EEF2FF"
          />
        </header>

        {cv.summary && (
          <p className="text-[10px] leading-[1.55] text-[#334155]">{cv.summary}</p>
        )}

        {/* Asymmetric 2-Column Body */}
        <div className="grid grid-cols-[31%_69%] gap-6">
          {/* Left Column: Thin Cobalt Skill Bars + Languages + Interests */}
          <aside className="space-y-4">
            {cv.skills.length > 0 && (
              <div className="space-y-2.5">
                <h4 className="text-[11px] font-extrabold text-[#0F172A]">{labels.skills}</h4>
                <div className="space-y-2">
                  {cv.skills.slice(0, 6).map((s, idx) => (
                    <div key={idx} className="space-y-1">
                      <div className="text-[9.5px] leading-snug text-[#334155]">{s}</div>
                      <div className="h-[3px] w-full bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${skillBarPercent(idx)}%`, backgroundColor: accent }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {cv.languages.length > 0 && (
              <div className="space-y-1.5">
                <h4 className="text-[11px] font-extrabold text-[#0F172A]">{labels.languages}</h4>
                <div className="space-y-1 text-[9.5px] text-[#334155]">
                  {cv.languages.map((l, i) => (
                    <div key={i}>{l}</div>
                  ))}
                </div>
              </div>
            )}

            {interests.length > 0 && (
              <div className="space-y-1.5">
                <h4 className="text-[11px] font-extrabold text-[#0F172A]">{labels.interests}</h4>
                <div className="space-y-1 text-[9.5px] leading-snug text-[#334155]">
                  {interests.slice(0, 5).map((item, i) => (
                    <div key={i}>{item}</div>
                  ))}
                </div>
              </div>
            )}
          </aside>

          {/* Right Column: Cobalt Rail Vertical Timelines */}
          <main className="space-y-5">
            {cv.experiences.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <Briefcase className="h-4 w-4" style={{ color: accent }} />
                  <h4 className="text-[12px] font-extrabold text-[#0F172A]">{labels.experience}</h4>
                </div>
                <div className="space-y-3.5">
                  {cv.experiences.map((exp, idx) => (
                    <div key={exp.id} className="grid grid-cols-[12px_74px_1fr] gap-2">
                      <div className="flex flex-col items-center">
                        <span
                          className="mt-1 h-2 w-2 rounded-full"
                          style={{ backgroundColor: accent }}
                        />
                        {idx < cv.experiences.length - 1 && (
                          <span
                            className="w-[1.5px] flex-1 mt-0.5"
                            style={{ backgroundColor: `${accent}88` }}
                          />
                        )}
                      </div>
                      <div className="text-[8.5px] font-medium leading-snug tabular-nums" style={{ color: accent }}>
                        {exp.period}
                      </div>
                      <div>
                        <div className="text-[10.5px] font-bold text-[#0F172A]">{exp.role}</div>
                        <div className="text-[9.5px] text-[#64748B]">
                          {[exp.company, exp.location].filter(Boolean).join(', ')}
                        </div>
                        {exp.highlights.filter(Boolean).length > 0 && (
                          <ul className="mt-1 list-disc space-y-0.5 pl-3.5 text-[9.5px] leading-[1.45] text-[#334155]">
                            {exp.highlights.filter(Boolean).map((h, i) => (
                              <li key={i}>{h}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {cv.education.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <GraduationCap className="h-4 w-4" style={{ color: accent }} />
                  <h4 className="text-[12px] font-extrabold text-[#0F172A]">{labels.education}</h4>
                </div>
                <div className="space-y-2.5">
                  {cv.education.map((edu, idx) => (
                    <div key={edu.id} className="grid grid-cols-[12px_74px_1fr] gap-2">
                      <div className="flex flex-col items-center">
                        <span
                          className="mt-1 h-2 w-2 rounded-full"
                          style={{ backgroundColor: accent }}
                        />
                        {idx < cv.education.length - 1 && (
                          <span
                            className="w-[1.5px] flex-1 mt-0.5"
                            style={{ backgroundColor: `${accent}88` }}
                          />
                        )}
                      </div>
                      <div className="text-[8.5px] font-medium tabular-nums" style={{ color: accent }}>
                        {edu.year}
                      </div>
                      <div>
                        <div className="text-[10.5px] font-bold text-[#0F172A]">{edu.degree}</div>
                        <div className="text-[9.5px] text-[#64748B]">
                          {[edu.institution, edu.location].filter(Boolean).join(', ')}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
            {((cv.softSkills || []).length > 0 || (cv.certifications || []).length > 0 || (cv.projects || []).length > 0) && (
              <section className="space-y-2">
                <h4 className="text-[12px] font-extrabold text-[#0F172A]">
                  {(cv.projects || []).length > 0 ? labels.projects : labels.certifications}
                </h4>
                <div className="space-y-1 text-[9.5px] text-[#334155]">
                  {(cv.projects || []).map((p) => (
                    <div key={p.id}>
                      <strong className="text-[#0F172A]">{p.name}</strong>
                      {p.period ? ` (${p.period})` : ''}
                      {p.description ? ` — ${p.description}` : ''}
                    </div>
                  ))}
                  {(cv.certifications || []).map((c) => (
                    <div key={c.id} className="flex justify-between">
                      <span>
                        <strong className="text-[#0F172A]">{c.name}</strong>
                        {c.issuer ? ` · ${c.issuer}` : ''}
                      </span>
                      <span className="tabular-nums">{c.year}</span>
                    </div>
                  ))}
                  {(cv.softSkills || []).length > 0 && (
                    <div>
                      <strong className="text-[#0F172A]">{labels.softSkills} : </strong>
                      {(cv.softSkills || []).join(' · ')}
                    </div>
                  )}
                </div>
              </section>
            )}
          </main>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 11. MARKETING — Olive Graphique (CÉLIA ROBERT Olive Sidebar + Charcoal Bars)
  // =========================================================================
  if (tpl.id === 'marketing') {
    const oliveBg = '#D3D8D1';
    return (
      <div className={`${frameClass} grid grid-cols-[40%_60%] min-h-[780px]`}>
        {/* Olive-Gray Left Sidebar */}
        <aside className="px-6 py-7 space-y-5 text-[#2C2F2C]" style={{ backgroundColor: oliveBg }}>
          {/* Geometric Monogram Badge or User Photo */}
          <div>
            {resolvedPhoto ? (
              <PortraitAvatar
                photoUrl={resolvedPhoto}
                fullName={cv.fullName}
                accent={accent}
                shape="circle"
                className="h-16 w-16 border-2 border-white shadow-xs"
              />
            ) : (
              <div
                className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-white text-xs font-extrabold tracking-widest text-white shadow-xs"
                style={{ backgroundColor: accent }}
              >
                {getInitials(cv.fullName)}
              </div>
            )}

            <h3 className="mt-4 text-[22px] font-light uppercase tracking-[0.14em] leading-tight text-[#252825]">
              {cv.fullName || 'VOTRE NOM'}
            </h3>
            {cv.headline && (
              <p className="mt-1.5 text-[9px] font-medium uppercase tracking-[0.14em] text-[#4E534E]">
                {cv.headline}
              </p>
            )}
          </div>

          {/* OBJECTIF DE CARRIÈRE */}
          {cv.summary && (
            <div className="space-y-2.5">
              <div
                className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-white"
                style={{ backgroundColor: accent }}
              >
                {labels.objective}
              </div>
              <p className="text-[9.5px] leading-[1.55] text-[#353935]">{cv.summary}</p>
            </div>
          )}

          {/* COMPÉTENCES DE BASE */}
          {cv.skills.length > 0 && (
            <div className="space-y-2.5">
              <div
                className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-white"
                style={{ backgroundColor: accent }}
              >
                {labels.coreSkills}
              </div>
              <p className="text-[10px] leading-[1.6] text-[#2C2F2C]">
                {cv.skills.map((s) => `- ${s}`).join(' ')}
              </p>
            </div>
          )}

          {/* CONTACTEZ-MOI ! */}
          <div className="space-y-2.5">
            <div
              className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-white"
              style={{ backgroundColor: accent }}
            >
              {labels.contactMe}
            </div>
            <div className="space-y-1 text-[9.5px] leading-relaxed text-[#2C2F2C]">
              {cv.phone && <div className="tabular-nums">{labels.phone} : {cv.phone}</div>}
              {cv.email && <div className="break-all">{cv.email}</div>}
              {cv.location && <div>{cv.location}</div>}
              {cv.linkedin && <div className="break-all">{cv.linkedin}</div>}
            </div>
          </div>
        </aside>

        {/* Crisp White Right Main Column */}
        <main className="bg-white px-6 py-7 space-y-5">
          {cv.experiences.length > 0 && (
            <section className="space-y-3">
              <div
                className="px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-white"
                style={{ backgroundColor: accent }}
              >
                {labels.experience}
              </div>
              <div className="space-y-3.5">
                {cv.experiences.map((exp) => (
                  <div key={exp.id}>
                    <div className="text-[10.5px] font-bold uppercase tracking-wide text-[#252825]">
                      {exp.role}
                    </div>
                    <div className="text-[10px] font-semibold text-[#3F443F] tabular-nums">
                      {[exp.company, exp.period].filter(Boolean).join(' | ')}
                    </div>
                    {exp.highlights.filter(Boolean).length > 0 && (
                      <p className="mt-1 text-[9.5px] leading-[1.5] text-[#4B504B]">
                        {exp.highlights.filter(Boolean).map((h) => `- ${h}`).join(' ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {cv.education.length > 0 && (
            <section className="space-y-3">
              <div
                className="px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-white"
                style={{ backgroundColor: accent }}
              >
                {labels.education}
              </div>
              <div className="space-y-2.5">
                {cv.education.map((edu) => (
                  <div key={edu.id}>
                    <div className="text-[10.5px] font-bold uppercase tracking-wide text-[#252825]">
                      {edu.institution || edu.degree}
                    </div>
                    <div className="text-[10px] font-semibold text-[#3F443F]">{edu.degree}</div>
                    {edu.year && (
                      <div className="text-[9px] text-[#5B605B] tabular-nums">{edu.year}</div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {((cv.certifications || []).length > 0 || cv.languages.length > 0 || (cv.projects || []).length > 0) && (
            <section className="space-y-2.5">
              <div
                className="px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-white"
                style={{ backgroundColor: accent }}
              >
                {labels.certifications}
              </div>
              <div className="space-y-1 text-[9.5px] leading-[1.5] text-[#4B504B]">
                {(cv.certifications || []).map((c) => (
                  <div key={c.id}>
                    - {c.name}
                    {c.issuer ? ` (${c.issuer})` : ''} {c.year}
                  </div>
                ))}
                {(cv.projects || []).map((p) => (
                  <div key={p.id}>
                    - <strong>{p.name}</strong>
                    {p.description ? ` : ${p.description}` : ''}
                  </div>
                ))}
                {cv.languages.length > 0 && (
                  <div>- {labels.languages} : {cv.languages.join(', ')}</div>
                )}
                {(cv.softSkills || []).length > 0 && (
                  <div>- {labels.softSkills} : {(cv.softSkills || []).join(', ')}</div>
                )}
                {cv.otherInfo?.trim() && <div>- {cv.otherInfo}</div>}
              </div>
            </section>
          )}
        </main>
      </div>
    );
  }

  // =========================================================================
  // 12. INTERNATIONAL — Azur Panoramique (LAURE CHEVALIER Skyline Blue Banner)
  // =========================================================================
  if (tpl.id === 'international') {
    return (
      <div className={`${frameClass} min-h-[780px] bg-white px-6 py-5 space-y-5`}>
        {/* Electric Blue Skyline Banner */}
        <header
          className="relative overflow-hidden px-5 py-4 text-white"
          style={{
            background: `linear-gradient(120deg, ${accent} 0%, #2176FF 100%)`,
          }}
        >
          {/* Subtle Architectural Skyline SVG Backdrop */}
          <svg
            viewBox="0 0 600 120"
            className="pointer-events-none absolute inset-0 h-full w-full opacity-15"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <rect x="40" y="30" width="38" height="90" fill="#FFFFFF" />
            <rect x="86" y="15" width="46" height="105" fill="#FFFFFF" />
            <rect x="145" y="45" width="32" height="75" fill="#FFFFFF" />
            <rect x="260" y="20" width="54" height="100" fill="#FFFFFF" />
            <rect x="330" y="38" width="42" height="82" fill="#FFFFFF" />
            <rect x="420" y="10" width="60" height="110" fill="#FFFFFF" />
            <rect x="492" y="34" width="48" height="86" fill="#FFFFFF" />
            <rect x="550" y="22" width="36" height="98" fill="#FFFFFF" />
          </svg>

          <div className="relative z-10 flex items-center gap-5">
            <PortraitAvatar
              photoUrl={resolvedPhoto}
              fullName={cv.fullName}
              accent={accent}
              shape="square"
              className="h-24 w-24 border-2 border-white shadow-sm"
              bgTint="#EAF2FF"
            />
            <div className="min-w-0">
              <h3 className="text-[26px] font-black uppercase tracking-[0.06em] leading-none">
                {cv.fullName || 'VOTRE NOM'}
              </h3>
              {cv.headline && (
                <p className="mt-2 text-[10.5px] font-semibold uppercase tracking-[0.22em] text-white/95">
                  {cv.headline}
                </p>
              )}
            </div>
          </div>
        </header>

        {/* Split Profile + Right Vertical-Divided Contact */}
        <div className="grid grid-cols-[63%_37%] gap-5">
          <div>
            <h4 className="text-[11px] font-black uppercase tracking-wider text-[#0F172A]">
              {labels.profile}
            </h4>
            <p className="mt-1.5 text-[10px] leading-[1.55] text-[#334155]">
              {cv.summary || cv.headline}
            </p>
          </div>
          <div className="border-l border-slate-300 pl-4 space-y-2 text-[9.5px] text-[#334155]">
            {cv.phone && (
              <div className="flex items-center gap-2 tabular-nums">
                <Phone className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />
                <span>{cv.phone}</span>
              </div>
            )}
            {cv.email && (
              <div className="flex items-center gap-2 break-all">
                <Mail className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />
                <span>{cv.email}</span>
              </div>
            )}
            {cv.location && (
              <div className="flex items-center gap-2">
                <MapPin className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />
                <span>{cv.location}</span>
              </div>
            )}
            {cv.linkedin && (
              <div className="flex items-center gap-2 break-all">
                <Globe className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />
                <span>{cv.linkedin}</span>
              </div>
            )}
          </div>
        </div>

        {/* Experience */}
        {cv.experiences.length > 0 && (
          <section className="space-y-3">
            <h4 className="text-[11px] font-black uppercase tracking-wider text-[#0F172A]">
              {labels.experience}
            </h4>
            <div className="space-y-3">
              {cv.experiences.map((exp) => (
                <div key={exp.id}>
                  <div className="text-[11px] font-bold" style={{ color: accent }}>
                    {exp.role}
                  </div>
                  <div className="text-[9.5px] font-semibold uppercase tracking-wide text-[#334155] tabular-nums">
                    {[exp.period, [exp.company, exp.location].filter(Boolean).join(', ')]
                      .filter(Boolean)
                      .join(' | ')}
                  </div>
                  {exp.highlights.filter(Boolean).length > 0 && (
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[10px] leading-[1.45] text-[#334155]">
                      {exp.highlights.filter(Boolean).map((h, i) => (
                        <li key={i}>{h}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Education */}
        {cv.education.length > 0 && (
          <section className="space-y-2">
            <h4 className="text-[11px] font-black uppercase tracking-wider text-[#0F172A]">
              {labels.education}
            </h4>
            {cv.education.map((edu) => (
              <div key={edu.id}>
                <div className="text-[10.5px] font-bold" style={{ color: accent }}>
                  {[edu.institution, edu.location].filter(Boolean).join(' – ') || edu.degree}
                </div>
                <div className="text-[10px] text-[#334155] tabular-nums">
                  {[edu.year, edu.degree].filter(Boolean).join(' | ')}
                </div>
              </div>
            ))}
          </section>
        )}

        {/* Skills (2-col) + Languages */}
        {cv.skills.length > 0 && (
          <section className="space-y-1.5">
            <h4 className="text-[11px] font-black uppercase tracking-wider text-[#0F172A]">
              {labels.skills}
            </h4>
            <ul className="grid grid-cols-2 gap-x-6 gap-y-1 list-disc pl-4 text-[10px] text-[#334155]">
              {cv.skills.slice(0, 10).map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          </section>
        )}

        {cv.languages.length > 0 && (
          <p className="text-[10px] text-[#475569]">
            <strong className="uppercase text-[#0F172A]">{labels.languages} : </strong>
            {cv.languages.join(' · ')}
          </p>
        )}

        {((cv.softSkills || []).length > 0 || (cv.projects || []).length > 0 || (cv.certifications || []).length > 0 || cv.otherInfo?.trim()) && (
          <section className="space-y-1.5 border-t border-slate-200 pt-3 text-[10px] text-[#334155]">
            {(cv.softSkills || []).length > 0 && (
              <p>
                <strong className="uppercase text-[#0F172A]">{labels.softSkills} : </strong>
                {(cv.softSkills || []).join(' · ')}
              </p>
            )}
            {(cv.projects || []).map((p) => (
              <div key={p.id}>
                <strong style={{ color: accent }}>{p.name}</strong>
                {p.period ? ` (${p.period})` : ''}
                {p.description ? ` — ${p.description}` : ''}
              </div>
            ))}
            {(cv.certifications || []).map((c) => (
              <div key={c.id} className="flex justify-between">
                <span>
                  <strong className="text-[#0F172A]">{c.name}</strong>
                  {c.issuer ? ` · ${c.issuer}` : ''}
                </span>
                <span className="tabular-nums">{c.year}</span>
              </div>
            ))}
            {cv.otherInfo?.trim() && <p>{cv.otherInfo}</p>}
          </section>
        )}
      </div>
    );
  }

  // =========================================================================
  // 13. CLASSIC — Cadre Classique Bleu (Steel-Blue Outer Border + Flush-Left Ribbons)
  // =========================================================================
  return (
    <div
      className={`${frameClass} min-h-[780px] bg-white`}
      style={{ border: `12px solid ${accent}` }}
    >
      <div className="py-6 space-y-4">
        {/* Header: Serif Name Left + Labeled Contact Right */}
        <header className="px-6">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-3 border-b-2" style={{ borderColor: accent }}>
            <div>
              <h3 className="text-[26px] font-normal leading-tight" style={{ color: accent }}>
                {cv.fullName || 'Prénom Nom'}
              </h3>
              {cv.headline && (
                <p className="mt-0.5 text-[14px]" style={{ color: accent }}>
                  {cv.headline}
                </p>
              )}
            </div>
            <div className="space-y-0.5 text-[9.5px] text-[#1E293B]">
              {cv.location && (
                <div className="grid grid-cols-[58px_1fr] gap-2">
                  <span className="font-semibold">{labels.address} :</span>
                  <span>{cv.location}</span>
                </div>
              )}
              {cv.phone && (
                <div className="grid grid-cols-[58px_1fr] gap-2">
                  <span className="font-semibold">Tél. :</span>
                  <span className="tabular-nums">{cv.phone}</span>
                </div>
              )}
              {cv.email && (
                <div className="grid grid-cols-[58px_1fr] gap-2">
                  <span className="font-semibold">Courriel :</span>
                  <span className="break-all">{cv.email}</span>
                </div>
              )}
              {cv.linkedin && (
                <div className="grid grid-cols-[58px_1fr] gap-2">
                  <span className="font-semibold">LinkedIn :</span>
                  <span className="break-all">{cv.linkedin}</span>
                </div>
              )}
            </div>
          </div>
          {cv.summary && (
            <p className="mt-2.5 text-[10px] leading-[1.5] text-[#334155]">{cv.summary}</p>
          )}
        </header>

        {/* Formation (Flush-Left Half-Width Ribbon) */}
        {cv.education.length > 0 && (
          <section className="space-y-2.5">
            <div
              className="w-[68%] px-6 py-1 text-[13px] font-bold text-white"
              style={{ backgroundColor: accent }}
            >
              {labels.education}
            </div>
            <div className="px-6 space-y-1.5 text-[10px]">
              {cv.education.map((edu) => (
                <div key={edu.id} className="grid grid-cols-[72px_10px_1fr] items-baseline">
                  <span className="font-bold text-[#0F172A] tabular-nums">{edu.year || '—'}</span>
                  <span className="text-[#64748B]">|</span>
                  <span className="text-[#1E293B]">
                    <strong className="font-semibold">{edu.degree}</strong>
                    {edu.institution ? ` — ${edu.institution}` : ''}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Expérience professionnelle */}
        {cv.experiences.length > 0 && (
          <section className="space-y-2.5">
            <div
              className="w-[68%] px-6 py-1 text-[13px] font-bold text-white"
              style={{ backgroundColor: accent }}
            >
              {labels.experience}
            </div>
            <div className="px-6 space-y-3 text-[10px]">
              {cv.experiences.map((exp) => (
                <div key={exp.id} className="grid grid-cols-[88px_10px_1fr] items-baseline">
                  <span className="font-bold text-[#0F172A] tabular-nums">{exp.period || '—'}</span>
                  <span className="text-[#64748B]">|</span>
                  <div>
                    <div className="font-bold" style={{ color: accent }}>
                      {exp.role}
                      {exp.company ? ` — ${exp.company}` : ''}
                    </div>
                    {exp.highlights.filter(Boolean).length > 0 && (
                      <p className="mt-0.5 text-[9.5px] leading-[1.45] text-[#334155]">
                        {exp.highlights.filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Compétences */}
        {(cv.skills.length > 0 || cv.languages.length > 0) && (
          <section className="space-y-2">
            <div
              className="w-[68%] px-6 py-1 text-[13px] font-bold text-white"
              style={{ backgroundColor: accent }}
            >
              {labels.skills}
            </div>
            <div className="px-6 space-y-1 text-[10px] text-[#1E293B]">
              {cv.languages.length > 0 && (
                <div>
                  <strong>{labels.languages} : </strong>
                  {cv.languages.join(', ')}
                </div>
              )}
              {cv.skills.length > 0 && (
                <div>
                  <strong>{labels.skills} : </strong>
                  {cv.skills.join(', ')}
                </div>
              )}
              {(cv.softSkills || []).length > 0 && (
                <div>
                  <strong>{labels.softSkills} : </strong>
                  {(cv.softSkills || []).join(', ')}
                </div>
              )}
            </div>
          </section>
        )}

        {/* Loisirs / Autres / Certifications / Projets */}
        {(cv.otherInfo || (cv.certifications || []).length > 0 || (cv.projects || []).length > 0) && (
          <section className="space-y-2">
            <div
              className="w-[68%] px-6 py-1 text-[13px] font-bold text-white"
              style={{ backgroundColor: accent }}
            >
              {(cv.projects || []).length > 0 ? labels.projects : labels.interests}
            </div>
            <div className="px-6 space-y-1 text-[10px] text-[#1E293B]">
              {(cv.projects || []).map((p) => (
                <div key={p.id}>
                  <strong>{p.name}</strong>
                  {p.period ? ` (${p.period})` : ''}
                  {p.description ? ` — ${p.description}` : ''}
                </div>
              ))}
              {(cv.certifications || []).map((c) => (
                <div key={c.id}>
                  <strong>{c.name}</strong>
                  {c.issuer ? ` — ${c.issuer}` : ''} {c.year}
                </div>
              ))}
              {cv.otherInfo && <div>{cv.otherInfo}</div>}
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
