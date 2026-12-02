import { jsPDF } from 'jspdf';
import {
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  TextRun,
} from 'docx';
import { CvDocument, Lang } from '../types';
import { resolveCvTemplate } from '../data/cvTemplates';

const SECTION_LABELS: Record<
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
    summary: 'Synthèse professionnelle',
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
    education: 'Formación académica',
    skills: 'Competencias técnicas',
    softSkills: 'Competencias personales',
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
    education: 'Formação acadêmica',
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

function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '#102B52').replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return [16, 43, 82];
}

export function serializeCvToPlainText(cv: CvDocument): string {
  const lines: string[] = [
    cv.fullName,
    cv.headline,
    [cv.location, cv.email, cv.phone, cv.linkedin].filter(Boolean).join(' | '),
    '',
    'PROFIL / SUMMARY',
    cv.summary,
    '',
    'EXPERIENCE',
    ...cv.experiences.flatMap((exp) => [
      `${exp.role} — ${exp.company} (${exp.location}) | ${exp.period}`,
      ...exp.highlights.map((h) => `- ${h}`),
      '',
    ]),
    'EDUCATION',
    ...cv.education.map(
      (edu) => `${edu.degree} — ${edu.institution}${edu.location ? `, ${edu.location}` : ''} (${edu.year})`
    ),
    '',
    'SKILLS',
    cv.skills.join(', '),
  ];

  if ((cv.softSkills || []).length > 0) {
    lines.push('', 'SOFT SKILLS', (cv.softSkills || []).join(', '));
  }
  if (cv.languages.length > 0) {
    lines.push('', 'LANGUAGES', cv.languages.join(', '));
  }
  if ((cv.certifications || []).length > 0) {
    lines.push(
      '',
      'CERTIFICATIONS',
      ...(cv.certifications || []).map((c) => `${c.name}${c.issuer ? ` — ${c.issuer}` : ''}${c.year ? ` (${c.year})` : ''}`)
    );
  }
  if ((cv.projects || []).length > 0) {
    lines.push(
      '',
      'PROJECTS',
      ...(cv.projects || []).map((p) => `${p.name}${p.period ? ` (${p.period})` : ''}: ${p.description}`)
    );
  }
  if (cv.otherInfo?.trim()) {
    lines.push('', 'OTHER INFORMATION', cv.otherInfo.trim());
  }

  return lines.join('\n').trim();
}

export function buildCvJsPdfDocument(cv: CvDocument, lang: Lang): jsPDF {
  const labels = SECTION_LABELS[lang] || SECTION_LABELS.en;
  const tpl = resolveCvTemplate(cv.template);
  const accentHex = cv.accentColor || tpl.defaultAccent;
  const accentColor = hexToRgb(accentHex);
  const fontChoice = cv.fontFamily || tpl.defaultFont;
  const pdfFont =
    fontChoice === 'serif' ? 'times' : fontChoice === 'mono' ? 'courier' : 'helvetica';

  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 46;
  const maxWidth = pageWidth - margin * 2;
  let y = 52;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 46) {
      doc.addPage();
      y = 50;
    }
  };

  // Header matching template style
  const contactLine = [cv.location, cv.email, cv.phone, cv.linkedin].filter(Boolean).join('  ·  ');

  if (tpl.headerStyle === 'dark-banner') {
    doc.setFillColor(...accentColor);
    doc.rect(0, 0, pageWidth, 108, 'F');
    doc.setFont(pdfFont, 'bold');
    doc.setFontSize(20);
    doc.setTextColor(255, 255, 255);
    doc.text(cv.fullName || 'Candidate', margin, 42);
    doc.setFont(pdfFont, 'normal');
    doc.setFontSize(11);
    doc.setTextColor(232, 240, 250);
    doc.text(cv.headline || '', margin, 62);
    doc.setFontSize(9);
    doc.setTextColor(208, 224, 242);
    const wrappedContact = doc.splitTextToSize(contactLine, maxWidth);
    doc.text(wrappedContact, margin, 80);
    y = 132;
  } else {
    if (tpl.headerStyle === 'accent-bar') {
      doc.setFillColor(...accentColor);
      doc.rect(0, 0, pageWidth, 8, 'F');
    }
    const centered = tpl.headerStyle === 'centered';
    doc.setFont(pdfFont, 'bold');
    doc.setFontSize(20);
    doc.setTextColor(...accentColor);
    doc.text(cv.fullName || 'Candidate', centered ? pageWidth / 2 : margin, y, {
      align: centered ? 'center' : 'left',
    });
    y += 20;

    if (cv.headline) {
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(11);
      doc.setTextColor(55, 75, 105);
      doc.text(cv.headline, centered ? pageWidth / 2 : margin, y, {
        align: centered ? 'center' : 'left',
      });
      y += 16;
    }

    if (contactLine) {
      doc.setFontSize(9);
      doc.setTextColor(100, 116, 139);
      const wrappedContact = doc.splitTextToSize(contactLine, maxWidth);
      doc.text(wrappedContact, centered ? pageWidth / 2 : margin, y, {
        align: centered ? 'center' : 'left',
      });
      y += wrappedContact.length * 13 + 8;
    }

    doc.setDrawColor(...accentColor);
    doc.setLineWidth(0.9);
    doc.line(margin, y, pageWidth - margin, y);
    y += 18;
  }

  const drawSectionTitle = (title: string) => {
    ensureSpace(34);
    doc.setFont(pdfFont, 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...accentColor);
    doc.text(title.toUpperCase(), margin, y);
    y += 6;
    doc.setDrawColor(213, 228, 242);
    doc.setLineWidth(0.7);
    doc.line(margin, y, pageWidth - margin, y);
    y += 14;
  };

  const renderSummary = () => {
    if (!cv.summary.trim()) return;
    drawSectionTitle(labels.summary);
    doc.setFont(pdfFont, 'normal');
    doc.setFontSize(9.8);
    doc.setTextColor(30, 41, 59);
    const lines = doc.splitTextToSize(cv.summary, maxWidth);
    ensureSpace(lines.length * 14);
    doc.text(lines, margin, y);
    y += lines.length * 14 + 12;
  };

  const renderExperiences = () => {
    if (cv.experiences.length === 0) return;
    drawSectionTitle(labels.experience);
    for (const exp of cv.experiences) {
      ensureSpace(46);
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(6, 19, 47);
      doc.text(`${exp.role}${exp.company ? ` — ${exp.company}` : ''}`, margin, y);

      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(9);
      doc.setTextColor(85, 110, 145);
      const rightMeta = exp.period || '';
      if (rightMeta) {
        const metaWidth = doc.getTextWidth(rightMeta);
        doc.text(rightMeta, pageWidth - margin - metaWidth, y);
      }
      y += 13;

      if (exp.location) {
        doc.text(exp.location, margin, y);
        y += 12;
      }

      doc.setFontSize(9.5);
      doc.setTextColor(31, 56, 92);
      for (const bullet of exp.highlights.filter(Boolean)) {
        const bulletLines = doc.splitTextToSize(`•  ${bullet}`, maxWidth - 10);
        ensureSpace(bulletLines.length * 13 + 4);
        doc.text(bulletLines, margin + 6, y);
        y += bulletLines.length * 13 + 3;
      }
      y += 7;
    }
  };

  const renderEducation = () => {
    if (cv.education.length === 0) return;
    drawSectionTitle(labels.education);
    for (const edu of cv.education) {
      ensureSpace(28);
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(10);
      doc.setTextColor(6, 19, 47);
      doc.text(edu.degree, margin, y);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(9);
      doc.setTextColor(85, 110, 145);
      if (edu.year) {
        const yearWidth = doc.getTextWidth(edu.year);
        doc.text(edu.year, pageWidth - margin - yearWidth, y);
      }
      y += 13;
      doc.setTextColor(31, 56, 92);
      doc.text(
        [edu.institution, edu.location].filter(Boolean).join(' · '),
        margin,
        y
      );
      y += 15;
    }
  };

  renderSummary();
  if (tpl.id === 'academic' || tpl.id === 'student') {
    renderEducation();
    renderExperiences();
  } else {
    renderExperiences();
    renderEducation();
  }

  if ((cv.projects || []).length > 0) {
    drawSectionTitle(labels.projects);
    for (const p of cv.projects || []) {
      ensureSpace(34);
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(10);
      doc.setTextColor(6, 19, 47);
      doc.text(`${p.name}${p.role ? ` · ${p.role}` : ''}`, margin, y);
      if (p.period) {
        doc.setFont(pdfFont, 'normal');
        doc.setFontSize(9);
        doc.setTextColor(85, 110, 145);
        const w = doc.getTextWidth(p.period);
        doc.text(p.period, pageWidth - margin - w, y);
      }
      y += 13;
      if (p.description) {
        doc.setFont(pdfFont, 'normal');
        doc.setFontSize(9.5);
        doc.setTextColor(31, 56, 92);
        const descLines = doc.splitTextToSize(p.description, maxWidth);
        ensureSpace(descLines.length * 13);
        doc.text(descLines, margin, y);
        y += descLines.length * 13 + 6;
      }
    }
  }

  if (cv.skills.length > 0) {
    drawSectionTitle(labels.skills);
    doc.setFont(pdfFont, 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(31, 56, 92);
    const skillLines = doc.splitTextToSize(cv.skills.join('  ·  '), maxWidth);
    ensureSpace(skillLines.length * 14);
    doc.text(skillLines, margin, y);
    y += skillLines.length * 14 + 10;
  }

  if ((cv.softSkills || []).length > 0) {
    drawSectionTitle(labels.softSkills);
    doc.setFont(pdfFont, 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(31, 56, 92);
    const softLines = doc.splitTextToSize((cv.softSkills || []).join('  ·  '), maxWidth);
    ensureSpace(softLines.length * 14);
    doc.text(softLines, margin, y);
    y += softLines.length * 14 + 10;
  }

  if (cv.languages.length > 0) {
    drawSectionTitle(labels.languages);
    doc.setFont(pdfFont, 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(31, 56, 92);
    const langLines = doc.splitTextToSize(cv.languages.join('  ·  '), maxWidth);
    ensureSpace(langLines.length * 14);
    doc.text(langLines, margin, y);
    y += langLines.length * 14 + 10;
  }

  if ((cv.certifications || []).length > 0) {
    drawSectionTitle(labels.certifications);
    for (const c of cv.certifications || []) {
      ensureSpace(18);
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(6, 19, 47);
      doc.text(`${c.name}${c.issuer ? ` — ${c.issuer}` : ''}`, margin, y);
      if (c.year) {
        doc.setFont(pdfFont, 'normal');
        doc.setFontSize(9);
        doc.setTextColor(85, 110, 145);
        const w = doc.getTextWidth(c.year);
        doc.text(c.year, pageWidth - margin - w, y);
      }
      y += 14;
    }
    y += 4;
  }

  if (cv.otherInfo?.trim()) {
    drawSectionTitle(labels.otherInfo);
    doc.setFont(pdfFont, 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(31, 56, 92);
    const otherLines = doc.splitTextToSize(cv.otherInfo.trim(), maxWidth);
    ensureSpace(otherLines.length * 14);
    doc.text(otherLines, margin, y);
  }

  return doc;
}

export function exportCvAsPdf(cv: CvDocument, lang: Lang): void {
  const doc = buildCvJsPdfDocument(cv, lang);
  const safeName = (cv.fullName || 'CV').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const safeVer = (cv.versionName || 'JOBFOUNDS').replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`${safeName}_${safeVer}.pdf`);
}

export function buildCvWordDocument(cv: CvDocument, lang: Lang): Document {
  const labels = SECTION_LABELS[lang] || SECTION_LABELS.en;
  const tpl = resolveCvTemplate(cv.template);
  const accentHex = (cv.accentColor || tpl.defaultAccent).replace('#', '').toUpperCase();
  const fontChoice = cv.fontFamily || tpl.defaultFont;
  const docxFont =
    fontChoice === 'serif' ? 'Georgia' : fontChoice === 'mono' ? 'Consolas' : 'Calibri';

  const makeSectionHeader = (title: string) =>
    new Paragraph({
      spacing: { before: 220, after: 90 },
      border: {
        bottom: {
          color: 'D5E4F2',
          space: 4,
          style: BorderStyle.SINGLE,
          size: 6,
        },
      },
      children: [
        new TextRun({
          text: title.toUpperCase(),
          bold: true,
          color: accentHex,
          size: 21,
          font: docxFont,
        }),
      ],
    });

  const children: Paragraph[] = [
    new Paragraph({
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: cv.fullName || 'Candidate',
          bold: true,
          color: accentHex,
          size: 40,
          font: docxFont,
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 80 },
      children: [
        new TextRun({
          text: cv.headline || '',
          color: '1F385C',
          size: 23,
          font: docxFont,
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 180 },
      border: {
        bottom: {
          color: accentHex,
          space: 6,
          style: BorderStyle.SINGLE,
          size: 8,
        },
      },
      children: [
        new TextRun({
          text: [cv.location, cv.email, cv.phone, cv.linkedin].filter(Boolean).join('  ·  '),
          color: '556E91',
          size: 19,
          font: docxFont,
        }),
      ],
    }),
  ];

  if (cv.summary.trim()) {
    children.push(
      makeSectionHeader(labels.summary),
      new Paragraph({
        spacing: { after: 120 },
        children: [
          new TextRun({
            text: cv.summary,
            color: '1F385C',
            size: 20,
            font: docxFont,
          }),
        ],
      })
    );
  }

  const pushExperiences = () => {
    if (cv.experiences.length === 0) return;
    children.push(makeSectionHeader(labels.experience));
    for (const exp of cv.experiences) {
      children.push(
        new Paragraph({
          spacing: { before: 120, after: 40 },
          children: [
            new TextRun({
              text: `${exp.role}${exp.company ? ` — ${exp.company}` : ''}`,
              bold: true,
              color: '06132F',
              size: 21,
              font: docxFont,
            }),
          ],
        }),
        new Paragraph({
          spacing: { after: 60 },
          children: [
            new TextRun({
              text: [exp.location, exp.period].filter(Boolean).join('  ·  '),
              color: '556E91',
              size: 18,
              italics: true,
              font: docxFont,
            }),
          ],
        })
      );

      for (const highlight of exp.highlights.filter(Boolean)) {
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { after: 40 },
            children: [
              new TextRun({
                text: highlight,
                color: '1F385C',
                size: 20,
                font: docxFont,
              }),
            ],
          })
        );
      }
    }
  };

  const pushEducation = () => {
    if (cv.education.length === 0) return;
    children.push(makeSectionHeader(labels.education));
    for (const edu of cv.education) {
      children.push(
        new Paragraph({
          spacing: { before: 80, after: 40 },
          children: [
            new TextRun({
              text: edu.degree,
              bold: true,
              color: '06132F',
              size: 20,
              font: docxFont,
            }),
            new TextRun({
              text: `${edu.institution ? ` — ${edu.institution}` : ''}${edu.year ? ` (${edu.year})` : ''}`,
              color: '1F385C',
              size: 20,
              font: docxFont,
            }),
          ],
        })
      );
    }
  };

  if (tpl.id === 'academic' || tpl.id === 'student') {
    pushEducation();
    pushExperiences();
  } else {
    pushExperiences();
    pushEducation();
  }

  if ((cv.projects || []).length > 0) {
    children.push(makeSectionHeader(labels.projects));
    for (const p of cv.projects || []) {
      children.push(
        new Paragraph({
          spacing: { before: 80, after: 40 },
          children: [
            new TextRun({
              text: `${p.name}${p.period ? ` (${p.period})` : ''}`,
              bold: true,
              color: '06132F',
              size: 20,
              font: docxFont,
            }),
          ],
        })
      );
      if (p.description) {
        children.push(
          new Paragraph({
            spacing: { after: 60 },
            children: [
              new TextRun({
                text: p.description,
                color: '1F385C',
                size: 19,
                font: docxFont,
              }),
            ],
          })
        );
      }
    }
  }

  if (cv.skills.length > 0) {
    children.push(
      makeSectionHeader(labels.skills),
      new Paragraph({
        spacing: { after: 100 },
        children: [
          new TextRun({
            text: cv.skills.join('  ·  '),
            color: '1F385C',
            size: 20,
            font: docxFont,
          }),
        ],
      })
    );
  }

  if ((cv.softSkills || []).length > 0) {
    children.push(
      makeSectionHeader(labels.softSkills),
      new Paragraph({
        spacing: { after: 100 },
        children: [
          new TextRun({
            text: (cv.softSkills || []).join('  ·  '),
            color: '1F385C',
            size: 20,
            font: docxFont,
          }),
        ],
      })
    );
  }

  if (cv.languages.length > 0) {
    children.push(
      makeSectionHeader(labels.languages),
      new Paragraph({
        spacing: { after: 100 },
        children: [
          new TextRun({
            text: cv.languages.join('  ·  '),
            color: '1F385C',
            size: 20,
            font: docxFont,
          }),
        ],
      })
    );
  }

  if ((cv.certifications || []).length > 0) {
    children.push(makeSectionHeader(labels.certifications));
    for (const c of cv.certifications || []) {
      children.push(
        new Paragraph({
          spacing: { after: 50 },
          children: [
            new TextRun({
              text: c.name,
              bold: true,
              color: '06132F',
              size: 20,
              font: docxFont,
            }),
            new TextRun({
              text: `${c.issuer ? ` — ${c.issuer}` : ''}${c.year ? ` (${c.year})` : ''}`,
              color: '1F385C',
              size: 20,
              font: docxFont,
            }),
          ],
        })
      );
    }
  }

  if (cv.otherInfo?.trim()) {
    children.push(
      makeSectionHeader(labels.otherInfo),
      new Paragraph({
        spacing: { after: 100 },
        children: [
          new TextRun({
            text: cv.otherInfo.trim(),
            color: '1F385C',
            size: 20,
            font: docxFont,
          }),
        ],
      })
    );
  }

  return new Document({
    creator: 'JOBFOUNDS',
    title: `${cv.fullName} — CV`,
    sections: [{ children }],
  });
}

/**
 * Generates a native Office Open XML (.docx) Word document styled with the selected CV template.
 */
export async function exportCvAsWord(cv: CvDocument, lang: Lang): Promise<void> {
  const wordDoc = buildCvWordDocument(cv, lang);
  const blob = await Packer.toBlob(wordDoc);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeName = (cv.fullName || 'CV').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const safeVer = (cv.versionName || 'JOBFOUNDS').replace(/[^a-zA-Z0-9_-]+/g, '_');
  link.href = url;
  link.download = `${safeName}_${safeVer}.docx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
