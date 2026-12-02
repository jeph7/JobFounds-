import React from 'react';
import { CvDocument, CvFontFamily, CvLayoutMode, CvTemplateId, Lang } from '../types';
import { resolveCvTemplate } from '../data/cvTemplates';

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
    summary: string;
    experience: string;
    education: string;
    skills: string;
    softSkills: string;
    languages: string;
    certifications: string;
    projects: string;
    otherInfo: string;
  }
> = {
  fr: {
    summary: 'Résumé professionnel',
    experience: 'Expériences professionnelles',
    education: 'Formations & Diplômes',
    skills: 'Compétences techniques',
    softSkills: 'Compétences personnelles',
    languages: 'Langues',
    certifications: 'Certifications',
    projects: 'Projets clés',
    otherInfo: 'Informations complémentaires',
  },
  en: {
    summary: 'Professional Summary',
    experience: 'Professional Experience',
    education: 'Education',
    skills: 'Technical Skills',
    softSkills: 'Soft Skills',
    languages: 'Languages',
    certifications: 'Certifications',
    projects: 'Key Projects',
    otherInfo: 'Additional Information',
  },
  es: {
    summary: 'Resumen profesional',
    experience: 'Experiencia profesional',
    education: 'Formación',
    skills: 'Competencias técnicas',
    softSkills: 'Habilidades personales',
    languages: 'Idiomas',
    certifications: 'Certificaciones',
    projects: 'Proyectos',
    otherInfo: 'Información adicional',
  },
  de: {
    summary: 'Berufliches Profil',
    experience: 'Berufserfahrung',
    education: 'Ausbildung',
    skills: 'Fachkompetenzen',
    softSkills: 'Sozialkompetenzen',
    languages: 'Sprachen',
    certifications: 'Zertifizierungen',
    projects: 'Projekte',
    otherInfo: 'Weitere Angaben',
  },
  pt: {
    summary: 'Resumo profissional',
    experience: 'Experiência profissional',
    education: 'Formação',
    skills: 'Competências técnicas',
    softSkills: 'Competências pessoais',
    languages: 'Idiomas',
    certifications: 'Certificações',
    projects: 'Projetos',
    otherInfo: 'Informações adicionais',
  },
  ar: {
    summary: 'الملخص المهني',
    experience: 'الخبرة المهنية',
    education: 'التعليم',
    skills: 'المهارات التقنية',
    softSkills: 'المهارات الشخصية',
    languages: 'اللغات',
    certifications: 'الشهادات',
    projects: 'المشاريع',
    otherInfo: 'معلومات إضافية',
  },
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
  const layout = layoutOverride || cv.layout || tpl.defaultLayout;
  const labels = LABELS[lang] || LABELS.en;

  const fontClass =
    font === 'serif' ? 'font-serif' : font === 'mono' ? 'font-mono' : 'font-sans';

  const contactItems = [cv.location, cv.email, cv.phone, cv.linkedin].filter(Boolean);
  const isAcademicOrStudent = tpl.id === 'academic' || tpl.id === 'student';

  const SectionHeading: React.FC<{ title: string }> = ({ title }) => (
    <div className="mb-2 mt-3.5 first:mt-0">
      <h4
        className="text-[10px] font-bold uppercase tracking-[0.14em]"
        style={{ color: accent }}
      >
        {title}
      </h4>
      <div className="mt-1 h-[1.5px] w-full opacity-25" style={{ backgroundColor: accent }} />
    </div>
  );

  const renderExperiences = () =>
    cv.experiences.length > 0 && (
      <section>
        <SectionHeading title={labels.experience} />
        <div className="space-y-3">
          {cv.experiences.map((exp) => (
            <div key={exp.id}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="font-bold text-[#06132F] text-[12px]">
                  {exp.role || 'Poste'}
                  {exp.company ? (
                    <span className="font-semibold text-[#1F385C]"> · {exp.company}</span>
                  ) : null}
                </div>
                <span className="text-[10px] text-[#556E91] tabular-nums">
                  {[exp.location, exp.period].filter(Boolean).join(' · ')}
                </span>
              </div>
              {exp.highlights.filter(Boolean).length > 0 && (
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] leading-[1.45] text-[#1F385C]">
                  {exp.highlights.filter(Boolean).map((h, i) => (
                    <li key={i}>{h}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      </section>
    );

  const renderEducation = () =>
    cv.education.length > 0 && (
      <section>
        <SectionHeading title={labels.education} />
        <div className="space-y-1.5">
          {cv.education.map((edu) => (
            <div key={edu.id} className="flex flex-wrap items-baseline justify-between gap-2 text-[11px]">
              <div>
                <span className="font-bold text-[#06132F]">{edu.degree}</span>
                {edu.institution ? (
                  <span className="text-[#1F385C]"> — {edu.institution}</span>
                ) : null}
                {edu.location ? <span className="text-[#556E91]"> ({edu.location})</span> : null}
              </div>
              <span className="text-[10px] text-[#556E91] tabular-nums">{edu.year}</span>
            </div>
          ))}
        </div>
      </section>
    );

  const renderProjects = () =>
    (cv.projects || []).length > 0 && (
      <section>
        <SectionHeading title={labels.projects} />
        <div className="space-y-2">
          {(cv.projects || []).map((p) => (
            <div key={p.id} className="text-[11px]">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-bold text-[#06132F]">
                  {p.name}
                  {p.role ? <span className="font-normal text-[#556E91]"> · {p.role}</span> : null}
                </span>
                {p.period ? <span className="text-[10px] text-[#556E91]">{p.period}</span> : null}
              </div>
              {p.description && <p className="mt-0.5 text-[#1F385C] leading-[1.4]">{p.description}</p>}
              {p.link && <p className="text-[10px] text-[#287BC7] truncate">{p.link}</p>}
            </div>
          ))}
        </div>
      </section>
    );

  const renderCertifications = () =>
    (cv.certifications || []).length > 0 && (
      <section>
        <SectionHeading title={labels.certifications} />
        <div className="space-y-1">
          {(cv.certifications || []).map((c) => (
            <div key={c.id} className="flex items-baseline justify-between gap-2 text-[11px]">
              <span className="text-[#06132F]">
                <span className="font-semibold">{c.name}</span>
                {c.issuer ? <span className="text-[#556E91]"> — {c.issuer}</span> : null}
              </span>
              {c.year ? <span className="text-[10px] text-[#556E91] tabular-nums">{c.year}</span> : null}
            </div>
          ))}
        </div>
      </section>
    );

  const renderSkillsBlock = () => (
    <>
      {cv.skills.length > 0 && (
        <section>
          <SectionHeading title={labels.skills} />
          <p className="text-[11px] leading-[1.5] text-[#1F385C]">
            {cv.skills.join('  ·  ')}
          </p>
        </section>
      )}
      {(cv.softSkills || []).length > 0 && (
        <section>
          <SectionHeading title={labels.softSkills} />
          <p className="text-[11px] leading-[1.5] text-[#1F385C]">
            {(cv.softSkills || []).join('  ·  ')}
          </p>
        </section>
      )}
      {cv.languages.length > 0 && (
        <section>
          <SectionHeading title={labels.languages} />
          <p className="text-[11px] leading-[1.5] text-[#1F385C]">
            {cv.languages.join('  ·  ')}
          </p>
        </section>
      )}
    </>
  );

  const renderHeader = () => {
    if (tpl.headerStyle === 'dark-banner') {
      return (
        <div className="px-6 py-5 text-white" style={{ backgroundColor: accent }}>
          <h3 className="text-[20px] font-bold tracking-tight leading-tight">
            {cv.fullName || 'Votre Nom'}
          </h3>
          {cv.headline && <p className="mt-1 text-[12px] text-white/85">{cv.headline}</p>}
          {contactItems.length > 0 && (
            <p className="mt-2 text-[10px] text-white/75">{contactItems.join('  ·  ')}</p>
          )}
        </div>
      );
    }

    if (tpl.headerStyle === 'centered') {
      return (
        <div className="border-b px-6 py-5 text-center" style={{ borderColor: `${accent}33` }}>
          <h3 className="text-[20px] font-bold tracking-tight" style={{ color: accent }}>
            {cv.fullName || 'Votre Nom'}
          </h3>
          {cv.headline && <p className="mt-1 text-[12px] text-[#1F385C]">{cv.headline}</p>}
          {contactItems.length > 0 && (
            <p className="mt-1.5 text-[10px] text-[#556E91]">{contactItems.join('  ·  ')}</p>
          )}
        </div>
      );
    }

    if (tpl.headerStyle === 'accent-bar') {
      return (
        <div className="border-t-4 px-6 py-5 border-b border-slate-200" style={{ borderTopColor: accent }}>
          <h3 className="text-[20px] font-bold tracking-tight text-[#06132F]">
            {cv.fullName || 'Votre Nom'}
          </h3>
          {cv.headline && (
            <p className="mt-0.5 text-[12px] font-medium" style={{ color: accent }}>
              {cv.headline}
            </p>
          )}
          {contactItems.length > 0 && (
            <p className="mt-1.5 text-[10px] text-[#556E91]">{contactItems.join('  ·  ')}</p>
          )}
        </div>
      );
    }

    if (tpl.headerStyle === 'split-accent') {
      return (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 px-6 py-5" style={{ borderBottomColor: accent }}>
          <div>
            <h3 className="text-[20px] font-bold tracking-tight" style={{ color: accent }}>
              {cv.fullName || 'Votre Nom'}
            </h3>
            {cv.headline && <p className="mt-0.5 text-[12px] text-[#1F385C]">{cv.headline}</p>}
          </div>
          <div className="text-right text-[10px] text-[#556E91] space-y-0.5">
            {contactItems.map((item, idx) => (
              <div key={idx}>{item}</div>
            ))}
          </div>
        </div>
      );
    }

    if (tpl.headerStyle === 'mono-grid') {
      return (
        <div className="border-b border-slate-300 bg-slate-50 px-6 py-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-[19px] font-bold tracking-tight" style={{ color: accent }}>
              {cv.fullName || 'Votre Nom'}
            </h3>
            {cv.location && <span className="text-[10px] text-[#556E91]">{cv.location}</span>}
          </div>
          {cv.headline && <p className="mt-0.5 text-[11.5px] font-semibold text-[#1F385C]">{cv.headline}</p>}
          <p className="mt-1 text-[10px] text-[#556E91]">
            {[cv.email, cv.phone, cv.linkedin].filter(Boolean).join('  |  ')}
          </p>
        </div>
      );
    }

    // clean
    return (
      <div className="border-b border-slate-200 px-6 py-5">
        <h3 className="text-[20px] font-bold tracking-tight text-[#06132F]">
          {cv.fullName || 'Votre Nom'}
        </h3>
        {cv.headline && <p className="mt-0.5 text-[12px] text-[#556E91]">{cv.headline}</p>}
        {contactItems.length > 0 && (
          <p className="mt-1.5 text-[10px] text-[#556E91]">{contactItems.join('  ·  ')}</p>
        )}
      </div>
    );
  };

  return (
    <div
      className={`${fontClass} w-full overflow-hidden bg-white text-[#06132F] ${
        miniature ? 'pointer-events-none select-none' : 'rounded-xl border border-slate-200 shadow-sm'
      }`}
    >
      {renderHeader()}

      {layout === 'sidebar' ? (
        <div className="grid grid-cols-[33%_67%] divide-x divide-slate-200">
          <aside className="bg-slate-50/80 p-5 space-y-3">
            {renderSkillsBlock()}
            {renderCertifications()}
            {cv.otherInfo && (
              <section>
                <SectionHeading title={labels.otherInfo} />
                <p className="text-[10.5px] leading-[1.45] text-[#1F385C] whitespace-pre-line">
                  {cv.otherInfo}
                </p>
              </section>
            )}
          </aside>
          <main className="p-5 space-y-3">
            {cv.summary && (
              <section>
                <SectionHeading title={labels.summary} />
                <p className="text-[11px] leading-[1.5] text-[#1F385C]">{cv.summary}</p>
              </section>
            )}
            {isAcademicOrStudent ? (
              <>
                {renderEducation()}
                {renderExperiences()}
              </>
            ) : (
              <>
                {renderExperiences()}
                {renderEducation()}
              </>
            )}
            {renderProjects()}
          </main>
        </div>
      ) : layout === 'split' ? (
        <div className="p-6 space-y-3">
          {cv.summary && (
            <section>
              <SectionHeading title={labels.summary} />
              <p className="text-[11px] leading-[1.5] text-[#1F385C]">{cv.summary}</p>
            </section>
          )}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-[64%_36%]">
            <div className="space-y-3">
              {isAcademicOrStudent ? (
                <>
                  {renderEducation()}
                  {renderExperiences()}
                </>
              ) : (
                <>
                  {renderExperiences()}
                  {renderEducation()}
                </>
              )}
              {renderProjects()}
            </div>
            <div className="space-y-3 border-t border-slate-200 pt-3 md:border-l md:border-t-0 md:pl-4 md:pt-0">
              {renderSkillsBlock()}
              {renderCertifications()}
              {cv.otherInfo && (
                <section>
                  <SectionHeading title={labels.otherInfo} />
                  <p className="text-[10.5px] leading-[1.45] text-[#1F385C] whitespace-pre-line">
                    {cv.otherInfo}
                  </p>
                </section>
              )}
            </div>
          </div>
        </div>
      ) : (
        // single column (ATS optimal)
        <div className="p-6 space-y-3">
          {cv.summary && (
            <section>
              <SectionHeading title={labels.summary} />
              <p className="text-[11px] leading-[1.5] text-[#1F385C]">{cv.summary}</p>
            </section>
          )}
          {isAcademicOrStudent ? (
            <>
              {renderEducation()}
              {renderExperiences()}
            </>
          ) : (
            <>
              {renderExperiences()}
              {renderEducation()}
            </>
          )}
          {renderProjects()}
          {renderSkillsBlock()}
          {renderCertifications()}
          {cv.otherInfo && (
            <section>
              <SectionHeading title={labels.otherInfo} />
              <p className="text-[11px] leading-[1.5] text-[#1F385C] whitespace-pre-line">
                {cv.otherInfo}
              </p>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
