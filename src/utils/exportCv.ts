import { jsPDF } from 'jspdf';
import { toCanvas } from 'html-to-image';
import {
  AlignmentType,
  BorderStyle,
  Document,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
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
    contact: string;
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
    contact: 'Contact',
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
    contact: 'Contact',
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
    contact: 'Contacto',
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
    contact: 'Kontakt',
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
    contact: 'Contato',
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
    contact: 'التواصل',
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

function cleanHex(hex: string | undefined, fallback = '102B52'): string {
  const clean = (hex || '').replace('#', '').trim().toUpperCase();
  return /^[0-9A-F]{6}$/.test(clean) ? clean : fallback;
}

function isDarkHex(hex: string): boolean {
  const [r, g, b] = hexToRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum < 0.55;
}

function decodePhotoDataUrl(
  dataUrl?: string
): { bytes: Uint8Array; type: 'jpg' | 'png'; jsPdfFormat: 'JPEG' | 'PNG' } | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = /^data:image\/(jpeg|jpg|png);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const isPng = match[1].toLowerCase() === 'png';
  const b64 = match[2];
  try {
    let bytes: Uint8Array;
    if (typeof atob === 'function') {
      const bin = atob(b64);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else if (typeof Buffer !== 'undefined') {
      bytes = new Uint8Array(Buffer.from(b64, 'base64'));
    } else {
      return null;
    }
    if (bytes.length < 32) return null;
    return {
      bytes,
      type: isPng ? 'png' : 'jpg',
      jsPdfFormat: isPng ? 'PNG' : 'JPEG',
    };
  } catch {
    return null;
  }
}

interface TemplatePalette {
  mode: 'sidebar' | 'split' | 'banner' | 'framed' | 'minimal';
  sidebarFill: string;
  sidebarDark: boolean;
  accent: string;
  secondary: string;
}

function getTemplateExportPalette(cv: CvDocument): TemplatePalette {
  const tpl = resolveCvTemplate(cv.template);
  const accent = cleanHex(cv.accentColor || tpl.defaultAccent);
  const secondary = cleanHex(tpl.secondaryAccent, 'F1F5F9');
  const chosenLayout = cv.layout || tpl.defaultLayout;

  if (chosenLayout === 'single') {
    return {
      mode: tpl.hasPhoto ? 'banner' : 'minimal',
      sidebarFill: tpl.hasPhoto ? accent : 'FFFFFF',
      sidebarDark: tpl.hasPhoto,
      accent,
      secondary,
    };
  }

  if (chosenLayout === 'split') {
    return {
      mode: 'split',
      sidebarFill: 'F8FAFC',
      sidebarDark: false,
      accent,
      secondary,
    };
  }

  switch (tpl.id) {
    case 'modern':
      return { mode: 'sidebar', sidebarFill: accent, sidebarDark: true, accent, secondary: 'F7F5F0' };
    case 'finance':
      return { mode: 'sidebar', sidebarFill: accent, sidebarDark: true, accent, secondary: 'F2F2F2' };
    case 'marketing':
      return { mode: 'sidebar', sidebarFill: 'D8DEC4', sidebarDark: false, accent, secondary: 'D8DEC4' };
    case 'academic':
      return { mode: 'sidebar', sidebarFill: 'EAE2DA', sidebarDark: false, accent, secondary: 'EAE2DA' };
    case 'engineer':
      return { mode: 'sidebar', sidebarFill: 'EBF2F5', sidebarDark: false, accent, secondary: 'EBF2F5' };
    case 'executive':
      return { mode: 'sidebar', sidebarFill: 'F8F9FB', sidebarDark: false, accent, secondary: 'A68940' };
    case 'tech':
      return { mode: 'sidebar', sidebarFill: 'F4F8FC', sidebarDark: false, accent, secondary: '00AEEF' };
    case 'creative':
      return { mode: 'sidebar', sidebarFill: 'F2FBF9', sidebarDark: false, accent, secondary: '0D7F76' };
    case 'sales':
      return { mode: 'sidebar', sidebarFill: 'F8FAFC', sidebarDark: false, accent, secondary: 'EFF4FF' };
    case 'student':
    case 'international':
      return chosenLayout === 'sidebar'
        ? { mode: 'sidebar', sidebarFill: accent, sidebarDark: true, accent, secondary }
        : { mode: 'banner', sidebarFill: accent, sidebarDark: true, accent, secondary };
    case 'classic':
      return chosenLayout === 'sidebar'
        ? { mode: 'sidebar', sidebarFill: accent, sidebarDark: true, accent, secondary }
        : { mode: 'framed', sidebarFill: 'FFFFFF', sidebarDark: false, accent, secondary };
    case 'minimalist':
    default:
      return chosenLayout === 'sidebar'
        ? { mode: 'sidebar', sidebarFill: accent, sidebarDark: true, accent, secondary }
        : { mode: 'minimal', sidebarFill: 'FFFFFF', sidebarDark: false, accent, secondary };
  }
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
      ...(cv.certifications || []).map(
        (c) => `${c.name}${c.issuer ? ` — ${c.issuer}` : ''}${c.year ? ` (${c.year})` : ''}`
      )
    );
  }
  if ((cv.projects || []).length > 0) {
    lines.push(
      '',
      'PROJECTS',
      ...(cv.projects || []).map(
        (p) => `${p.name}${p.period ? ` (${p.period})` : ''}: ${p.description}`
      )
    );
  }
  if (cv.otherInfo?.trim()) {
    lines.push('', 'OTHER INFORMATION', cv.otherInfo.trim());
  }

  return lines.join('\n').trim();
}

/**
 * Vector jsPDF builder that preserves the template's sidebar / banner / frame structure
 * and embeds the portrait photo when available. Used as standalone builder & fallback.
 */
export function buildCvJsPdfDocument(cv: CvDocument, lang: Lang): jsPDF {
  const labels = SECTION_LABELS[lang] || SECTION_LABELS.en;
  const tpl = resolveCvTemplate(cv.template);
  const palette = getTemplateExportPalette(cv);
  const accentColor = hexToRgb(palette.accent);
  const sidebarRgb = hexToRgb(palette.sidebarFill);
  const fontChoice = cv.fontFamily || tpl.defaultFont;
  const pdfFont =
    fontChoice === 'serif' ? 'times' : fontChoice === 'mono' ? 'courier' : 'helvetica';
  const photo = tpl.hasPhoto ? decodePhotoDataUrl(cv.photoUrl) : null;

  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // SIDEBAR LAYOUT (9 of 13 templates)
  if (palette.mode === 'sidebar') {
    const sidebarW = 192;
    const mainX = sidebarW + 26;
    const mainW = pageWidth - mainX - 32;

    const drawSidebarBg = () => {
      doc.setFillColor(...sidebarRgb);
      doc.rect(0, 0, sidebarW, pageHeight, 'F');
      if (tpl.id === 'executive' || tpl.id === 'tech' || tpl.id === 'creative') {
        doc.setFillColor(...accentColor);
        doc.rect(0, 0, pageWidth, 10, 'F');
      }
    };

    drawSidebarBg();

    const sideTextRgb: [number, number, number] = palette.sidebarDark
      ? [255, 255, 255]
      : [20, 32, 52];
    const sideMutedRgb: [number, number, number] = palette.sidebarDark
      ? [226, 236, 245]
      : [71, 85, 105];

    let sy = 34;
    if (photo && cv.photoUrl) {
      try {
        doc.addImage(cv.photoUrl, photo.jsPdfFormat, (sidebarW - 86) / 2, sy, 86, 86);
        sy += 104;
      } catch {
        // Skip photo if invalid
      }
    }

    const drawSideHeading = (title: string) => {
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(9);
      doc.setTextColor(...(palette.sidebarDark ? ([255, 255, 255] as [number, number, number]) : accentColor));
      doc.text(title.toUpperCase(), 20, sy);
      sy += 5;
      doc.setDrawColor(...(palette.sidebarDark ? ([255, 255, 255] as [number, number, number]) : accentColor));
      doc.setLineWidth(0.6);
      doc.line(20, sy, sidebarW - 20, sy);
      sy += 13;
    };

    drawSideHeading(labels.contact);
    doc.setFont(pdfFont, 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...sideTextRgb);
    for (const item of [cv.phone, cv.email, cv.location, cv.linkedin].filter(Boolean)) {
      const wrapped = doc.splitTextToSize(item, sidebarW - 40);
      doc.text(wrapped, 20, sy);
      sy += wrapped.length * 11 + 4;
    }
    sy += 8;

    if (cv.skills.length > 0 && sy < pageHeight - 80) {
      drawSideHeading(labels.skills);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...sideTextRgb);
      for (const s of cv.skills.slice(0, 14)) {
        if (sy > pageHeight - 40) break;
        const wrapped = doc.splitTextToSize(`• ${s}`, sidebarW - 40);
        doc.text(wrapped, 20, sy);
        sy += wrapped.length * 11 + 2;
      }
      sy += 8;
    }

    if (cv.languages.length > 0 && sy < pageHeight - 60) {
      drawSideHeading(labels.languages);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...sideMutedRgb);
      for (const l of cv.languages.slice(0, 8)) {
        if (sy > pageHeight - 30) break;
        const wrapped = doc.splitTextToSize(l, sidebarW - 40);
        doc.text(wrapped, 20, sy);
        sy += wrapped.length * 11 + 3;
      }
      sy += 8;
    }

    if ((cv.softSkills || []).length > 0 && sy < pageHeight - 60) {
      drawSideHeading(labels.softSkills);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...sideMutedRgb);
      for (const sf of (cv.softSkills || []).slice(0, 8)) {
        if (sy > pageHeight - 28) break;
        const wrapped = doc.splitTextToSize(`• ${sf}`, sidebarW - 40);
        doc.text(wrapped, 20, sy);
        sy += wrapped.length * 11 + 2;
      }
    }

    // Right main column
    let y = 44;
    const ensureMainSpace = (needed: number) => {
      if (y + needed > pageHeight - 40) {
        doc.addPage();
        drawSidebarBg();
        y = 44;
      }
    };

    doc.setFont(pdfFont, 'bold');
    doc.setFontSize(22);
    doc.setTextColor(...accentColor);
    const nameLines = doc.splitTextToSize(cv.fullName || 'Candidate', mainW);
    doc.text(nameLines, mainX, y);
    y += nameLines.length * 24 + 2;

    if (cv.headline) {
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(11);
      doc.setTextColor(71, 85, 105);
      const hlLines = doc.splitTextToSize(cv.headline, mainW);
      doc.text(hlLines, mainX, y);
      y += hlLines.length * 14 + 10;
    }

    const drawMainHeading = (title: string) => {
      ensureMainSpace(32);
      doc.setFillColor(...accentColor);
      doc.rect(mainX, y - 11, mainW, 17, 'F');
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(9.2);
      doc.setTextColor(255, 255, 255);
      doc.text(title.toUpperCase(), mainX + 8, y + 1);
      y += 20;
    };

    if (cv.summary.trim()) {
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(9.4);
      doc.setTextColor(30, 41, 59);
      const sumLines = doc.splitTextToSize(cv.summary, mainW);
      ensureMainSpace(sumLines.length * 13 + 10);
      doc.text(sumLines, mainX, y);
      y += sumLines.length * 13 + 12;
    }

    if (cv.experiences.length > 0) {
      drawMainHeading(labels.experience);
      for (const exp of cv.experiences) {
        ensureMainSpace(44);
        doc.setFont(pdfFont, 'bold');
        doc.setFontSize(10);
        doc.setTextColor(15, 23, 42);
        doc.text(`${exp.role}${exp.company ? ` — ${exp.company}` : ''}`, mainX, y);
        y += 12;
        const meta = [exp.location, exp.period].filter(Boolean).join(' · ');
        if (meta) {
          doc.setFont(pdfFont, 'italic');
          doc.setFontSize(8.5);
          doc.setTextColor(100, 116, 139);
          doc.text(meta, mainX, y);
          y += 12;
        }
        doc.setFont(pdfFont, 'normal');
        doc.setFontSize(9);
        doc.setTextColor(30, 41, 59);
        for (const bullet of exp.highlights.filter(Boolean)) {
          const bLines = doc.splitTextToSize(`• ${bullet}`, mainW - 8);
          ensureMainSpace(bLines.length * 12 + 3);
          doc.text(bLines, mainX + 4, y);
          y += bLines.length * 12 + 2;
        }
        y += 7;
      }
    }

    if (cv.education.length > 0) {
      drawMainHeading(labels.education);
      for (const edu of cv.education) {
        ensureMainSpace(28);
        doc.setFont(pdfFont, 'bold');
        doc.setFontSize(9.5);
        doc.setTextColor(15, 23, 42);
        doc.text(edu.degree, mainX, y);
        y += 12;
        doc.setFont(pdfFont, 'normal');
        doc.setFontSize(8.8);
        doc.setTextColor(71, 85, 105);
        doc.text([edu.institution, edu.location, edu.year].filter(Boolean).join(' · '), mainX, y);
        y += 14;
      }
    }

    if ((cv.projects || []).length > 0) {
      drawMainHeading(labels.projects);
      for (const p of cv.projects || []) {
        ensureMainSpace(30);
        doc.setFont(pdfFont, 'bold');
        doc.setFontSize(9.5);
        doc.setTextColor(15, 23, 42);
        doc.text(`${p.name}${p.period ? ` (${p.period})` : ''}`, mainX, y);
        y += 12;
        if (p.description) {
          doc.setFont(pdfFont, 'normal');
          doc.setFontSize(9);
          doc.setTextColor(30, 41, 59);
          const dLines = doc.splitTextToSize(p.description, mainW);
          ensureMainSpace(dLines.length * 12);
          doc.text(dLines, mainX, y);
          y += dLines.length * 12 + 6;
        }
      }
    }

    if ((cv.certifications || []).length > 0) {
      drawMainHeading(labels.certifications);
      for (const c of cv.certifications || []) {
        ensureMainSpace(18);
        doc.setFont(pdfFont, 'normal');
        doc.setFontSize(9);
        doc.setTextColor(30, 41, 59);
        doc.text([c.name, c.issuer, c.year].filter(Boolean).join(' · '), mainX, y);
        y += 13;
      }
    }

    if (cv.otherInfo?.trim()) {
      drawMainHeading(labels.otherInfo);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(9);
      doc.setTextColor(30, 41, 59);
      const oLines = doc.splitTextToSize(cv.otherInfo.trim(), mainW);
      ensureMainSpace(oLines.length * 12);
      doc.text(oLines, mainX, y);
    }

    return doc;
  }

  // SPLIT 2-ZONE LAYOUT (Header band + 2 balanced columns)
  if (palette.mode === 'split') {
    const margin = 42;
    const colGap = 24;
    const leftW = Math.round((pageWidth - margin * 2 - colGap) * 0.62);
    const rightX = margin + leftW + colGap;
    const rightW = pageWidth - rightX - margin;
    const contactLine = [cv.location, cv.email, cv.phone, cv.linkedin].filter(Boolean).join('  ·  ');

    const drawSplitHeader = () => {
      doc.setFillColor(248, 250, 252);
      doc.rect(0, 0, pageWidth, 110, 'F');
      doc.setFillColor(...accentColor);
      doc.rect(0, 0, pageWidth, 6, 'F');
      doc.setDrawColor(...accentColor);
      doc.setLineWidth(1.2);
      doc.line(0, 110, pageWidth, 110);
    };

    drawSplitHeader();

    let textStartX = margin;
    if (photo && cv.photoUrl) {
      try {
        doc.addImage(cv.photoUrl, photo.jsPdfFormat, margin, 22, 68, 68);
        textStartX = margin + 84;
      } catch {
        // Skip invalid photo
      }
    }

    doc.setFont(pdfFont, 'bold');
    doc.setFontSize(20);
    doc.setTextColor(...accentColor);
    doc.text(cv.fullName || 'Candidate', textStartX, 42);

    if (cv.headline) {
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(10.5);
      doc.setTextColor(51, 65, 85);
      doc.text(cv.headline, textStartX, 60);
    }

    if (contactLine) {
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(100, 116, 139);
      const cLines = doc.splitTextToSize(contactLine, pageWidth - textStartX - margin);
      doc.text(cLines, textStartX, 78);
    }

    let ly = 132;
    let ry = 132;

    const ensureLeftSpace = (needed: number) => {
      if (ly + needed > pageHeight - 40) {
        doc.addPage();
        ly = 44;
      }
    };

    const drawSplitHeading = (title: string, x: number, yPos: number, w: number): number => {
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(...accentColor);
      doc.text(title.toUpperCase(), x, yPos);
      doc.setDrawColor(...accentColor);
      doc.setLineWidth(0.8);
      doc.line(x, yPos + 5, x + w, yPos + 5);
      return yPos + 18;
    };

    // Left Zone (62%): Summary, Experience, Projects
    if (cv.summary.trim()) {
      ensureLeftSpace(48);
      ly = drawSplitHeading(labels.summary, margin, ly, leftW);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(9.2);
      doc.setTextColor(30, 41, 59);
      const sumLines = doc.splitTextToSize(cv.summary, leftW);
      ensureLeftSpace(sumLines.length * 13 + 8);
      doc.text(sumLines, margin, ly);
      ly += sumLines.length * 13 + 14;
    }

    if (cv.experiences.length > 0) {
      ensureLeftSpace(48);
      ly = drawSplitHeading(labels.experience, margin, ly, leftW);
      for (const exp of cv.experiences) {
        ensureLeftSpace(42);
        doc.setFont(pdfFont, 'bold');
        doc.setFontSize(9.8);
        doc.setTextColor(15, 23, 42);
        doc.text(`${exp.role}${exp.company ? ` — ${exp.company}` : ''}`, margin, ly);
        ly += 12;
        const meta = [exp.location, exp.period].filter(Boolean).join(' · ');
        if (meta) {
          doc.setFont(pdfFont, 'italic');
          doc.setFontSize(8.5);
          doc.setTextColor(100, 116, 139);
          doc.text(meta, margin, ly);
          ly += 11;
        }
        doc.setFont(pdfFont, 'normal');
        doc.setFontSize(8.8);
        doc.setTextColor(30, 41, 59);
        for (const bullet of exp.highlights.filter(Boolean)) {
          const bLines = doc.splitTextToSize(`• ${bullet}`, leftW - 6);
          ensureLeftSpace(bLines.length * 12 + 3);
          doc.text(bLines, margin + 4, ly);
          ly += bLines.length * 12 + 2;
        }
        ly += 8;
      }
    }

    if ((cv.projects || []).length > 0) {
      ensureLeftSpace(40);
      ly = drawSplitHeading(labels.projects, margin, ly, leftW);
      for (const p of cv.projects || []) {
        ensureLeftSpace(30);
        doc.setFont(pdfFont, 'bold');
        doc.setFontSize(9.4);
        doc.setTextColor(15, 23, 42);
        doc.text(`${p.name}${p.period ? ` (${p.period})` : ''}`, margin, ly);
        ly += 12;
        if (p.description) {
          doc.setFont(pdfFont, 'normal');
          doc.setFontSize(8.8);
          doc.setTextColor(30, 41, 59);
          const dLines = doc.splitTextToSize(p.description, leftW);
          ensureLeftSpace(dLines.length * 12);
          doc.text(dLines, margin, ly);
          ly += dLines.length * 12 + 6;
        }
      }
    }

    // Right Zone (38%): Education, Skills, Soft Skills, Languages, Certifications, Other Info
    doc.setPage(1);
    const ensureRightFits = (needed: number) => ry + needed <= pageHeight - 36;

    if (cv.education.length > 0 && ensureRightFits(36)) {
      ry = drawSplitHeading(labels.education, rightX, ry, rightW);
      for (const edu of cv.education) {
        if (!ensureRightFits(28)) break;
        doc.setFont(pdfFont, 'bold');
        doc.setFontSize(9.2);
        doc.setTextColor(15, 23, 42);
        const degLines = doc.splitTextToSize(edu.degree, rightW);
        doc.text(degLines, rightX, ry);
        ry += degLines.length * 12;
        doc.setFont(pdfFont, 'normal');
        doc.setFontSize(8.4);
        doc.setTextColor(71, 85, 105);
        const instLines = doc.splitTextToSize([edu.institution, edu.location, edu.year].filter(Boolean).join(' · '), rightW);
        doc.text(instLines, rightX, ry);
        ry += instLines.length * 11 + 8;
      }
    }

    if (cv.skills.length > 0 && ensureRightFits(36)) {
      ry = drawSplitHeading(labels.skills, rightX, ry, rightW);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(8.6);
      doc.setTextColor(30, 41, 59);
      for (const s of cv.skills.slice(0, 16)) {
        if (!ensureRightFits(14)) break;
        const wrapped = doc.splitTextToSize(`• ${s}`, rightW);
        doc.text(wrapped, rightX, ry);
        ry += wrapped.length * 11 + 2;
      }
      ry += 8;
    }

    if ((cv.softSkills || []).length > 0 && ensureRightFits(36)) {
      ry = drawSplitHeading(labels.softSkills, rightX, ry, rightW);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(8.6);
      doc.setTextColor(30, 41, 59);
      for (const sf of (cv.softSkills || []).slice(0, 10)) {
        if (!ensureRightFits(14)) break;
        const wrapped = doc.splitTextToSize(`• ${sf}`, rightW);
        doc.text(wrapped, rightX, ry);
        ry += wrapped.length * 11 + 2;
      }
      ry += 8;
    }

    if (cv.languages.length > 0 && ensureRightFits(32)) {
      ry = drawSplitHeading(labels.languages, rightX, ry, rightW);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(8.6);
      doc.setTextColor(30, 41, 59);
      for (const l of cv.languages.slice(0, 8)) {
        if (!ensureRightFits(14)) break;
        const wrapped = doc.splitTextToSize(l, rightW);
        doc.text(wrapped, rightX, ry);
        ry += wrapped.length * 11 + 3;
      }
      ry += 8;
    }

    if ((cv.certifications || []).length > 0 && ensureRightFits(32)) {
      ry = drawSplitHeading(labels.certifications, rightX, ry, rightW);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(30, 41, 59);
      for (const c of cv.certifications || []) {
        if (!ensureRightFits(18)) break;
        const wrapped = doc.splitTextToSize([c.name, c.issuer, c.year].filter(Boolean).join(' · '), rightW);
        doc.text(wrapped, rightX, ry);
        ry += wrapped.length * 11 + 4;
      }
      ry += 8;
    }

    if (cv.otherInfo?.trim() && ensureRightFits(32)) {
      ry = drawSplitHeading(labels.otherInfo, rightX, ry, rightW);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(30, 41, 59);
      const oLines = doc.splitTextToSize(cv.otherInfo.trim(), rightW);
      if (ensureRightFits(oLines.length * 11)) {
        doc.text(oLines, rightX, ry);
      }
    }

    return doc;
  }

  // SINGLE / BANNER / FRAMED LAYOUT (student, international, classic, minimalist)
  const margin = palette.mode === 'framed' ? 52 : 46;
  const maxWidth = pageWidth - margin * 2;
  let y = 52;

  const drawFrameIfNeeded = () => {
    if (palette.mode === 'framed') {
      doc.setDrawColor(...accentColor);
      doc.setLineWidth(1.5);
      doc.rect(24, 24, pageWidth - 48, pageHeight - 48);
    }
  };
  drawFrameIfNeeded();

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 48) {
      doc.addPage();
      drawFrameIfNeeded();
      y = 52;
    }
  };

  const contactLine = [cv.location, cv.email, cv.phone, cv.linkedin].filter(Boolean).join('  ·  ');

  if (palette.mode === 'banner') {
    doc.setFillColor(...accentColor);
    doc.rect(0, 0, pageWidth, 114, 'F');
    const textStartX = photo ? margin + 88 : margin;
    if (photo && cv.photoUrl) {
      try {
        doc.addImage(cv.photoUrl, photo.jsPdfFormat, margin, 18, 74, 74);
      } catch {
        // Ignore invalid photo
      }
    }
    doc.setFont(pdfFont, 'bold');
    doc.setFontSize(20);
    doc.setTextColor(255, 255, 255);
    doc.text(cv.fullName || 'Candidate', textStartX, 44);
    doc.setFont(pdfFont, 'normal');
    doc.setFontSize(11);
    doc.setTextColor(232, 240, 250);
    doc.text(cv.headline || '', textStartX, 64);
    doc.setFontSize(9);
    doc.setTextColor(216, 232, 248);
    const wrappedContact = doc.splitTextToSize(contactLine, pageWidth - textStartX - margin);
    doc.text(wrappedContact, textStartX, 82);
    y = 136;
  } else {
    const centered = palette.mode === 'framed';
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
    doc.setLineWidth(1);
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

  if (cv.summary.trim()) {
    drawSectionTitle(labels.summary);
    doc.setFont(pdfFont, 'normal');
    doc.setFontSize(9.8);
    doc.setTextColor(30, 41, 59);
    const lines = doc.splitTextToSize(cv.summary, maxWidth);
    ensureSpace(lines.length * 14);
    doc.text(lines, margin, y);
    y += lines.length * 14 + 12;
  }

  if (cv.experiences.length > 0) {
    drawSectionTitle(labels.experience);
    for (const exp of cv.experiences) {
      ensureSpace(46);
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(6, 19, 47);
      doc.text(`${exp.role}${exp.company ? ` — ${exp.company}` : ''}`, margin, y);
      if (exp.period) {
        doc.setFont(pdfFont, 'normal');
        doc.setFontSize(9);
        doc.setTextColor(85, 110, 145);
        const metaWidth = doc.getTextWidth(exp.period);
        doc.text(exp.period, pageWidth - margin - metaWidth, y);
      }
      y += 13;
      if (exp.location) {
        doc.setFont(pdfFont, 'normal');
        doc.setFontSize(9);
        doc.setTextColor(85, 110, 145);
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
  }

  if (cv.education.length > 0) {
    drawSectionTitle(labels.education);
    for (const edu of cv.education) {
      ensureSpace(28);
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(10);
      doc.setTextColor(6, 19, 47);
      doc.text(edu.degree, margin, y);
      if (edu.year) {
        doc.setFont(pdfFont, 'normal');
        doc.setFontSize(9);
        doc.setTextColor(85, 110, 145);
        const yearWidth = doc.getTextWidth(edu.year);
        doc.text(edu.year, pageWidth - margin - yearWidth, y);
      }
      y += 13;
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(9);
      doc.setTextColor(31, 56, 92);
      doc.text([edu.institution, edu.location].filter(Boolean).join(' · '), margin, y);
      y += 15;
    }
  }

  if ((cv.projects || []).length > 0) {
    drawSectionTitle(labels.projects);
    for (const p of cv.projects || []) {
      ensureSpace(30);
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(9.8);
      doc.setTextColor(6, 19, 47);
      doc.text(`${p.name}${p.period ? ` (${p.period})` : ''}`, margin, y);
      y += 12;
      if (p.description) {
        doc.setFont(pdfFont, 'normal');
        doc.setFontSize(9.2);
        doc.setTextColor(31, 56, 92);
        const dLines = doc.splitTextToSize(p.description, maxWidth);
        ensureSpace(dLines.length * 13);
        doc.text(dLines, margin, y);
        y += dLines.length * 13 + 7;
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
    const sfLines = doc.splitTextToSize((cv.softSkills || []).join('  ·  '), maxWidth);
    ensureSpace(sfLines.length * 14);
    doc.text(sfLines, margin, y);
    y += sfLines.length * 14 + 10;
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

/**
 * Exports a pixel-faithful A4 PDF directly from the live rendered CV template DOM node
 * (preserving all 13 designs: waves, ribbons, sidebars, portrait photos, gauges, timelines, and colors).
 * Falls back cleanly to the upgraded vector jsPDF builder if called without a DOM node.
 */
export async function exportCvAsPdf(
  cv: CvDocument,
  lang: Lang,
  sourceElement?: HTMLElement | null
): Promise<void> {
  const safeName = (cv.fullName || 'CV').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const safeVer = (cv.versionName || 'JOBFOUNDS').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const fileName = `${safeName}_${safeVer}.pdf`;

  if (sourceElement && typeof window !== 'undefined') {
    try {
      if (document.fonts && typeof document.fonts.ready?.then === 'function') {
        await document.fonts.ready;
      }

      const canvas = await toCanvas(sourceElement, {
        pixelRatio: 2.5,
        backgroundColor: '#ffffff',
        cacheBust: true,
        skipAutoScale: true,
      });

      if (canvas.width > 0 && canvas.height > 0) {
        const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
        const pageW = pdf.internal.pageSize.getWidth(); // 595.28 pt
        const pageH = pdf.internal.pageSize.getHeight(); // 841.89 pt

        const renderedHeightAtFullWidth = (canvas.height * pageW) / canvas.width;

        // If CV fits within ~1.06× A4 page height, scale cleanly to a single crisp A4 page
        if (renderedHeightAtFullWidth <= pageH * 1.06) {
          const fitScale = Math.min(pageW / canvas.width, pageH / canvas.height);
          const drawW = canvas.width * fitScale;
          const drawH = canvas.height * fitScale;
          const offsetX = (pageW - drawW) / 2;
          const imgData = canvas.toDataURL('image/jpeg', 0.95);
          pdf.addImage(imgData, 'JPEG', offsetX, 0, drawW, drawH, undefined, 'FAST');
        } else {
          // Multi-page crisp A4 slicing without distorting aspect ratio
          const sliceHeightPx = Math.floor((canvas.width * pageH) / pageW);
          let yOffsetPx = 0;
          let pageIndex = 0;

          while (yOffsetPx < canvas.height) {
            const currentSliceH = Math.min(sliceHeightPx, canvas.height - yOffsetPx);
            const sliceCanvas = document.createElement('canvas');
            sliceCanvas.width = canvas.width;
            sliceCanvas.height = currentSliceH;
            const ctx = sliceCanvas.getContext('2d');
            if (!ctx) break;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
            ctx.drawImage(
              canvas,
              0,
              yOffsetPx,
              canvas.width,
              currentSliceH,
              0,
              0,
              canvas.width,
              currentSliceH
            );

            if (pageIndex > 0) pdf.addPage();
            const drawH = (currentSliceH * pageW) / canvas.width;
            const sliceData = sliceCanvas.toDataURL('image/jpeg', 0.94);
            pdf.addImage(sliceData, 'JPEG', 0, 0, pageW, drawH, undefined, 'FAST');

            yOffsetPx += currentSliceH;
            pageIndex += 1;
          }
        }

        pdf.save(fileName);
        return;
      }
    } catch {
      // Fall back gracefully to vector PDF if browser canvas capture is blocked
    }
  }

  const doc = buildCvJsPdfDocument(cv, lang);
  doc.save(fileName);
}

const NO_BORDERS = {
  top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
};

/**
 * Generates a styled Office Open XML (.docx) Word document reflecting the chosen template's
 * structure (2-column sidebar, colored banner, steel-blue framed, or minimalist serif)
 * and embedding the candidate's portrait photo when available.
 */
export function buildCvWordDocument(cv: CvDocument, lang: Lang): Document {
  const labels = SECTION_LABELS[lang] || SECTION_LABELS.en;
  const tpl = resolveCvTemplate(cv.template);
  const palette = getTemplateExportPalette(cv);
  const accentHex = palette.accent;
  const fontChoice = cv.fontFamily || tpl.defaultFont;
  const docxFont =
    fontChoice === 'serif' ? 'Georgia' : fontChoice === 'mono' ? 'Consolas' : 'Calibri';
  const photo = tpl.hasPhoto ? decodePhotoDataUrl(cv.photoUrl) : null;

  const makeSectionHeader = (title: string, fillBanner = false) =>
    new Paragraph({
      spacing: { before: 200, after: 80 },
      shading: fillBanner
        ? { type: ShadingType.CLEAR, fill: accentHex, color: 'auto' }
        : undefined,
      border: fillBanner
        ? undefined
        : {
            bottom: {
              color: accentHex,
              space: 4,
              style: BorderStyle.SINGLE,
              size: 6,
            },
          },
      children: [
        new TextRun({
          text: fillBanner ? `  ${title.toUpperCase()}` : title.toUpperCase(),
          bold: true,
          color: fillBanner ? 'FFFFFF' : accentHex,
          size: 20,
          font: docxFont,
        }),
      ],
    });

  const buildMainBodyParagraphs = (includeSkillsAndLangs: boolean, useFilledHeaders: boolean): Paragraph[] => {
    const out: Paragraph[] = [];

    if (cv.summary.trim()) {
      out.push(
        makeSectionHeader(labels.summary, useFilledHeaders),
        new Paragraph({
          spacing: { after: 110 },
          children: [
            new TextRun({
              text: cv.summary,
              color: '1F385C',
              size: 19,
              font: docxFont,
            }),
          ],
        })
      );
    }

    const pushExperiences = () => {
      if (cv.experiences.length === 0) return;
      out.push(makeSectionHeader(labels.experience, useFilledHeaders));
      for (const exp of cv.experiences) {
        out.push(
          new Paragraph({
            spacing: { before: 100, after: 30 },
            children: [
              new TextRun({
                text: `${exp.role}${exp.company ? ` — ${exp.company}` : ''}`,
                bold: true,
                color: '06132F',
                size: 20,
                font: docxFont,
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 50 },
            children: [
              new TextRun({
                text: [exp.location, exp.period].filter(Boolean).join('  ·  '),
                color: '556E91',
                size: 17,
                italics: true,
                font: docxFont,
              }),
            ],
          })
        );
        for (const highlight of exp.highlights.filter(Boolean)) {
          out.push(
            new Paragraph({
              bullet: { level: 0 },
              spacing: { after: 35 },
              children: [
                new TextRun({
                  text: highlight,
                  color: '1F385C',
                  size: 19,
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
      out.push(makeSectionHeader(labels.education, useFilledHeaders));
      for (const edu of cv.education) {
        out.push(
          new Paragraph({
            spacing: { before: 70, after: 40 },
            children: [
              new TextRun({
                text: edu.degree,
                bold: true,
                color: '06132F',
                size: 19,
                font: docxFont,
              }),
              new TextRun({
                text: `${edu.institution ? ` — ${edu.institution}` : ''}${edu.year ? ` (${edu.year})` : ''}`,
                color: '1F385C',
                size: 19,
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
      out.push(makeSectionHeader(labels.projects, useFilledHeaders));
      for (const p of cv.projects || []) {
        out.push(
          new Paragraph({
            spacing: { before: 70, after: 30 },
            children: [
              new TextRun({
                text: `${p.name}${p.period ? ` (${p.period})` : ''}`,
                bold: true,
                color: '06132F',
                size: 19,
                font: docxFont,
              }),
            ],
          })
        );
        if (p.description) {
          out.push(
            new Paragraph({
              spacing: { after: 55 },
              children: [
                new TextRun({
                  text: p.description,
                  color: '1F385C',
                  size: 18,
                  font: docxFont,
                }),
              ],
            })
          );
        }
      }
    }

    if (includeSkillsAndLangs && cv.skills.length > 0) {
      out.push(
        makeSectionHeader(labels.skills, useFilledHeaders),
        new Paragraph({
          spacing: { after: 90 },
          children: [
            new TextRun({
              text: cv.skills.join('  ·  '),
              color: '1F385C',
              size: 19,
              font: docxFont,
            }),
          ],
        })
      );
    }

    if (includeSkillsAndLangs && (cv.softSkills || []).length > 0) {
      out.push(
        makeSectionHeader(labels.softSkills, useFilledHeaders),
        new Paragraph({
          spacing: { after: 90 },
          children: [
            new TextRun({
              text: (cv.softSkills || []).join('  ·  '),
              color: '1F385C',
              size: 19,
              font: docxFont,
            }),
          ],
        })
      );
    }

    if (includeSkillsAndLangs && cv.languages.length > 0) {
      out.push(
        makeSectionHeader(labels.languages, useFilledHeaders),
        new Paragraph({
          spacing: { after: 90 },
          children: [
            new TextRun({
              text: cv.languages.join('  ·  '),
              color: '1F385C',
              size: 19,
              font: docxFont,
            }),
          ],
        })
      );
    }

    if ((cv.certifications || []).length > 0) {
      out.push(makeSectionHeader(labels.certifications, useFilledHeaders));
      for (const c of cv.certifications || []) {
        out.push(
          new Paragraph({
            spacing: { after: 45 },
            children: [
              new TextRun({
                text: c.name,
                bold: true,
                color: '06132F',
                size: 19,
                font: docxFont,
              }),
              new TextRun({
                text: `${c.issuer ? ` — ${c.issuer}` : ''}${c.year ? ` (${c.year})` : ''}`,
                color: '1F385C',
                size: 19,
                font: docxFont,
              }),
            ],
          })
        );
      }
    }

    if (cv.otherInfo?.trim()) {
      out.push(
        makeSectionHeader(labels.otherInfo, useFilledHeaders),
        new Paragraph({
          spacing: { after: 90 },
          children: [
            new TextRun({
              text: cv.otherInfo.trim(),
              color: '1F385C',
              size: 19,
              font: docxFont,
            }),
          ],
        })
      );
    }

    return out;
  };

  // SIDEBAR 2-COLUMN DOCX LAYOUT
  if (palette.mode === 'sidebar') {
    const sideText = palette.sidebarDark ? 'FFFFFF' : '1E293B';
    const sideHeadingColor = palette.sidebarDark ? 'FFFFFF' : accentHex;
    const sidebarChildren: Paragraph[] = [];

    if (photo) {
      sidebarChildren.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 160 },
          children: [
            new ImageRun({
              data: photo.bytes,
              type: photo.type,
              transformation: { width: 92, height: 92 },
            }),
          ],
        })
      );
    }

    const pushSideHeading = (title: string) => {
      sidebarChildren.push(
        new Paragraph({
          spacing: { before: 160, after: 70 },
          border: {
            bottom: {
              color: sideHeadingColor,
              space: 3,
              style: BorderStyle.SINGLE,
              size: 4,
            },
          },
          children: [
            new TextRun({
              text: title.toUpperCase(),
              bold: true,
              color: sideHeadingColor,
              size: 19,
              font: docxFont,
            }),
          ],
        })
      );
    };

    pushSideHeading(labels.contact);
    for (const item of [cv.phone, cv.email, cv.location, cv.linkedin].filter(Boolean)) {
      sidebarChildren.push(
        new Paragraph({
          spacing: { after: 45 },
          children: [
            new TextRun({
              text: item,
              color: sideText,
              size: 17,
              font: docxFont,
            }),
          ],
        })
      );
    }

    if (cv.skills.length > 0) {
      pushSideHeading(labels.skills);
      for (const s of cv.skills) {
        sidebarChildren.push(
          new Paragraph({
            spacing: { after: 35 },
            children: [
              new TextRun({
                text: `• ${s}`,
                color: sideText,
                size: 17,
                font: docxFont,
              }),
            ],
          })
        );
      }
    }

    if (cv.languages.length > 0) {
      pushSideHeading(labels.languages);
      for (const l of cv.languages) {
        sidebarChildren.push(
          new Paragraph({
            spacing: { after: 35 },
            children: [
              new TextRun({
                text: l,
                color: sideText,
                size: 17,
                font: docxFont,
              }),
            ],
          })
        );
      }
    }

    if ((cv.softSkills || []).length > 0) {
      pushSideHeading(labels.softSkills);
      for (const sf of cv.softSkills || []) {
        sidebarChildren.push(
          new Paragraph({
            spacing: { after: 35 },
            children: [
              new TextRun({
                text: `• ${sf}`,
                color: sideText,
                size: 17,
                font: docxFont,
              }),
            ],
          })
        );
      }
    }

    const mainChildren: Paragraph[] = [
      new Paragraph({
        spacing: { after: 40 },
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
        spacing: { after: 140 },
        children: [
          new TextRun({
            text: cv.headline || '',
            color: '475569',
            size: 22,
            font: docxFont,
          }),
        ],
      }),
      ...buildMainBodyParagraphs(false, tpl.id === 'modern' || tpl.id === 'executive' || tpl.id === 'marketing'),
    ];

    const layoutTable = new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: {
        ...NO_BORDERS,
        insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 33, type: WidthType.PERCENTAGE },
              shading: { type: ShadingType.CLEAR, fill: palette.sidebarFill, color: 'auto' },
              margins: { top: 240, bottom: 240, left: 200, right: 200 },
              verticalAlign: VerticalAlign.TOP,
              borders: NO_BORDERS,
              children: sidebarChildren,
            }),
            new TableCell({
              width: { size: 67, type: WidthType.PERCENTAGE },
              margins: { top: 240, bottom: 240, left: 280, right: 160 },
              verticalAlign: VerticalAlign.TOP,
              borders: NO_BORDERS,
              children: mainChildren,
            }),
          ],
        }),
      ],
    });

    return new Document({
      creator: 'JOBFOUNDS',
      title: `${cv.fullName} — CV`,
      sections: [
        {
          properties: {
            page: {
              margin: { top: 360, bottom: 360, left: 360, right: 360 },
            },
          },
          children: [layoutTable],
        },
      ],
    });
  }

  // SPLIT 2-ZONE HEADER + BALANCED 2-COLUMN BODY DOCX LAYOUT
  if (palette.mode === 'split') {
    const headerLeft = new Paragraph({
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
    });
    const headerRole = new Paragraph({
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: cv.headline || '',
          color: '475569',
          size: 21,
          font: docxFont,
        }),
      ],
    });
    const headerContact = new Paragraph({
      children: [
        new TextRun({
          text: [cv.email, cv.phone, cv.location, cv.linkedin].filter(Boolean).join('  ·  '),
          color: '334155',
          size: 18,
          font: docxFont,
        }),
      ],
    });

    const headerCells: TableCell[] = [
      new TableCell({
        width: { size: photo ? 80 : 100, type: WidthType.PERCENTAGE },
        shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
        margins: { top: 200, bottom: 200, left: 220, right: 160 },
        verticalAlign: VerticalAlign.CENTER,
        borders: {
          ...NO_BORDERS,
          bottom: { style: BorderStyle.SINGLE, size: 12, color: accentHex },
        },
        children: [headerLeft, headerRole, headerContact],
      }),
    ];

    if (photo) {
      headerCells.push(
        new TableCell({
          width: { size: 20, type: WidthType.PERCENTAGE },
          shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
          margins: { top: 160, bottom: 160, left: 80, right: 180 },
          verticalAlign: VerticalAlign.CENTER,
          borders: {
            ...NO_BORDERS,
            bottom: { style: BorderStyle.SINGLE, size: 12, color: accentHex },
          },
          children: [
            new Paragraph({
              alignment: AlignmentType.RIGHT,
              children: [
                new ImageRun({
                  data: photo.bytes,
                  type: photo.type,
                  transformation: { width: 78, height: 78 },
                }),
              ],
            }),
          ],
        })
      );
    }

    const leftBodyChildren: Paragraph[] = [];
    if (cv.summary.trim()) {
      leftBodyChildren.push(
        makeSectionHeader(labels.summary, false),
        new Paragraph({
          spacing: { after: 100 },
          children: [new TextRun({ text: cv.summary, color: '334155', size: 19, font: docxFont })],
        })
      );
    }
    if (cv.experiences.length > 0) {
      leftBodyChildren.push(makeSectionHeader(labels.experience, false));
      for (const exp of cv.experiences) {
        leftBodyChildren.push(
          new Paragraph({
            spacing: { before: 80, after: 30 },
            children: [
              new TextRun({
                text: `${exp.role}${exp.company ? ` — ${exp.company}` : ''}`,
                bold: true,
                color: '0F172A',
                size: 20,
                font: docxFont,
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 45 },
            children: [
              new TextRun({
                text: [exp.location, exp.period].filter(Boolean).join('  ·  '),
                color: '64748B',
                size: 17,
                italics: true,
                font: docxFont,
              }),
            ],
          })
        );
        for (const h of exp.highlights.filter(Boolean)) {
          leftBodyChildren.push(
            new Paragraph({
              bullet: { level: 0 },
              spacing: { after: 30 },
              children: [new TextRun({ text: h, color: '334155', size: 18, font: docxFont })],
            })
          );
        }
      }
    }
    if ((cv.projects || []).length > 0) {
      leftBodyChildren.push(makeSectionHeader(labels.projects, false));
      for (const p of cv.projects || []) {
        leftBodyChildren.push(
          new Paragraph({
            spacing: { after: 45 },
            children: [
              new TextRun({ text: `${p.name}${p.period ? ` (${p.period})` : ''}: `, bold: true, color: '0F172A', size: 18, font: docxFont }),
              new TextRun({ text: p.description || '', color: '334155', size: 18, font: docxFont }),
            ],
          })
        );
      }
    }

    const rightBodyChildren: Paragraph[] = [];
    if (cv.education.length > 0) {
      rightBodyChildren.push(makeSectionHeader(labels.education, false));
      for (const edu of cv.education) {
        rightBodyChildren.push(
          new Paragraph({
            spacing: { before: 60, after: 40 },
            children: [
              new TextRun({ text: edu.degree, bold: true, color: '0F172A', size: 18, font: docxFont }),
              new TextRun({
                text: `${edu.institution ? `\n${edu.institution}` : ''}${edu.year ? ` (${edu.year})` : ''}`,
                color: '475569',
                size: 17,
                font: docxFont,
              }),
            ],
          })
        );
      }
    }
    if (cv.skills.length > 0) {
      rightBodyChildren.push(makeSectionHeader(labels.skills, false));
      for (const s of cv.skills) {
        rightBodyChildren.push(
          new Paragraph({
            spacing: { after: 30 },
            children: [new TextRun({ text: `• ${s}`, color: '334155', size: 18, font: docxFont })],
          })
        );
      }
    }
    if ((cv.softSkills || []).length > 0) {
      rightBodyChildren.push(
        makeSectionHeader(labels.softSkills, false),
        new Paragraph({
          spacing: { after: 60 },
          children: [new TextRun({ text: (cv.softSkills || []).join(' · '), color: '334155', size: 18, font: docxFont })],
        })
      );
    }
    if (cv.languages.length > 0) {
      rightBodyChildren.push(
        makeSectionHeader(labels.languages, false),
        new Paragraph({
          spacing: { after: 60 },
          children: [new TextRun({ text: cv.languages.join(' · '), color: '334155', size: 18, font: docxFont })],
        })
      );
    }
    if ((cv.certifications || []).length > 0) {
      rightBodyChildren.push(makeSectionHeader(labels.certifications, false));
      for (const c of cv.certifications || []) {
        rightBodyChildren.push(
          new Paragraph({
            spacing: { after: 35 },
            children: [new TextRun({ text: `${c.name}${c.year ? ` (${c.year})` : ''}`, color: '334155', size: 18, font: docxFont })],
          })
        );
      }
    }
    if (cv.otherInfo?.trim()) {
      rightBodyChildren.push(
        makeSectionHeader(labels.otherInfo, false),
        new Paragraph({
          spacing: { after: 60 },
          children: [new TextRun({ text: cv.otherInfo.trim(), color: '475569', size: 18, font: docxFont })],
        })
      );
    }

    return new Document({
      creator: 'JOBFOUNDS',
      title: `${cv.fullName} — CV`,
      sections: [
        {
          properties: { page: { margin: { top: 360, bottom: 360, left: 360, right: 360 } } },
          children: [
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              borders: NO_BORDERS,
              rows: [new TableRow({ children: headerCells })],
            }),
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              borders: {
                ...NO_BORDERS,
                insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
              },
              rows: [
                new TableRow({
                  children: [
                    new TableCell({
                      width: { size: 62, type: WidthType.PERCENTAGE },
                      margins: { top: 200, bottom: 200, left: 160, right: 200 },
                      verticalAlign: VerticalAlign.TOP,
                      borders: NO_BORDERS,
                      children: leftBodyChildren,
                    }),
                    new TableCell({
                      width: { size: 38, type: WidthType.PERCENTAGE },
                      margins: { top: 200, bottom: 200, left: 200, right: 160 },
                      verticalAlign: VerticalAlign.TOP,
                      borders: {
                        ...NO_BORDERS,
                        left: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' },
                      },
                      children: rightBodyChildren,
                    }),
                  ],
                }),
              ],
            }),
          ],
        },
      ],
    });
  }

  // BANNER / FRAMED / MINIMALIST DOCX LAYOUT
  const sectionChildren: Array<Paragraph | Table> = [];

  if (palette.mode === 'banner') {
    const headerCells: TableCell[] = [];
    if (photo) {
      headerCells.push(
        new TableCell({
          width: { size: 18, type: WidthType.PERCENTAGE },
          shading: { type: ShadingType.CLEAR, fill: accentHex, color: 'auto' },
          margins: { top: 200, bottom: 200, left: 220, right: 80 },
          verticalAlign: VerticalAlign.CENTER,
          borders: NO_BORDERS,
          children: [
            new Paragraph({
              children: [
                new ImageRun({
                  data: photo.bytes,
                  type: photo.type,
                  transformation: { width: 78, height: 78 },
                }),
              ],
            }),
          ],
        })
      );
    }

    headerCells.push(
      new TableCell({
        width: { size: photo ? 82 : 100, type: WidthType.PERCENTAGE },
        shading: { type: ShadingType.CLEAR, fill: accentHex, color: 'auto' },
        margins: { top: 220, bottom: 220, left: photo ? 100 : 260, right: 240 },
        verticalAlign: VerticalAlign.CENTER,
        borders: NO_BORDERS,
        children: [
          new Paragraph({
            spacing: { after: 50 },
            children: [
              new TextRun({
                text: cv.fullName || 'Candidate',
                bold: true,
                color: isDarkHex(accentHex) ? 'FFFFFF' : '06132F',
                size: 40,
                font: docxFont,
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 60 },
            children: [
              new TextRun({
                text: cv.headline || '',
                color: isDarkHex(accentHex) ? 'E2ECF5' : '1F385C',
                size: 22,
                font: docxFont,
              }),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun({
                text: [cv.location, cv.email, cv.phone, cv.linkedin].filter(Boolean).join('  ·  '),
                color: isDarkHex(accentHex) ? 'CBDCEB' : '475569',
                size: 18,
                font: docxFont,
              }),
            ],
          }),
        ],
      })
    );

    sectionChildren.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: NO_BORDERS,
        rows: [new TableRow({ children: headerCells })],
      }),
      ...buildMainBodyParagraphs(true, false)
    );
  } else {
    const centered = palette.mode === 'framed';
    sectionChildren.push(
      new Paragraph({
        alignment: centered ? AlignmentType.CENTER : AlignmentType.LEFT,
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
        alignment: centered ? AlignmentType.CENTER : AlignmentType.LEFT,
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
        alignment: centered ? AlignmentType.CENTER : AlignmentType.LEFT,
        spacing: { after: 160 },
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
      ...buildMainBodyParagraphs(true, false)
    );
  }

  return new Document({
    creator: 'JOBFOUNDS',
    title: `${cv.fullName} — CV`,
    sections: [{ children: sectionChildren }],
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
