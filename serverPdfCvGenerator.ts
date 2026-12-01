// Pure TypeScript ATS-Friendly Tailored PDF 1.4 CV Generator for JOBFOUNDS
// Generates valid, standards-compliant PDF 1.4 binaries with WinAnsi Latin-1 support
// Strictly factual: highlights & reorders ONLY the candidate's real skills & experiences.

import { clampStr } from './serverSecurity.ts';

export interface TailoredPdfCvInput {
  candidateName: string;
  candidateEmail: string;
  profile?: Record<string, any> | null;
  cv?: Record<string, any> | null;
  emailSignature?: string;
  targetOffer: {
    companyName: string;
    roleTitle: string;
    location?: string;
    matchedSkills?: string[];
    requiredSkills?: string[];
  };
}

export interface TailoredPdfCvResult {
  filename: string;
  contentType: 'application/pdf';
  buffer: Buffer;
  base64Content: string;
  matchedSkills: string[];
}

// Convert Unicode string safely to PDF WinAnsiEncoding (ISO-8859-1 subset + common typography)
function encodePdfWinAnsi(input: string): string {
  const normalized = String(input || '')
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '-')
    .replace(/\u00A0/g, ' ')
    .replace(/\u0153/g, 'oe')
    .replace(/\u0152/g, 'OE')
    .replace(/\u20AC/g, 'EUR')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');

  let out = '';
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i);
    if (code === 0x28 || code === 0x29 || code === 0x5c) {
      out += `\\${normalized[i]}`;
    } else if (code >= 0x20 && code <= 0x7e) {
      out += normalized[i];
    } else if (code >= 0xa0 && code <= 0xff) {
      out += `\\${code.toString(8).padStart(3, '0')}`;
    } else {
      out += ' ';
    }
  }
  return out;
}

function wrapTextLines(text: string, maxChars: number): string[] {
  const paragraphs = String(text || '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= maxChars) {
        current += ` ${word}`;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

interface DrawLine {
  text: string;
  font: 'F1' | 'F2'; // F1 = Helvetica, F2 = Helvetica-Bold
  size: number;
  leading: number;
  color: [number, number, number];
  indent?: number;
  dividerAfter?: boolean;
}

function buildPdfDocumentFromLines(lines: DrawLine[]): Buffer {
  const PAGE_WIDTH = 595; // A4 width in pt
  const PAGE_HEIGHT = 842; // A4 height in pt
  const MARGIN_X = 48;
  const TOP_Y = PAGE_HEIGHT - 50;
  const BOTTOM_Y = 54;

  // Paginate lines across one or more A4 pages
  const pages: string[][] = [];
  let currentOps: string[] = [];
  let cursorY = TOP_Y;

  const pushPage = () => {
    if (currentOps.length > 0) {
      pages.push(currentOps);
      currentOps = [];
    }
    cursorY = TOP_Y;
  };

  for (const line of lines) {
    if (cursorY - line.leading < BOTTOM_Y) {
      pushPage();
    }

    if (line.text.length > 0) {
      const [r, g, b] = line.color;
      const x = MARGIN_X + (line.indent || 0);
      currentOps.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg`);
      currentOps.push(`BT /${line.font} ${line.size} Tf 1 0 0 1 ${x} ${cursorY.toFixed(1)} Tm (${encodePdfWinAnsi(line.text)}) Tj ET`);
    }

    cursorY -= line.leading;

    if (line.dividerAfter) {
      const lineY = cursorY + 4;
      currentOps.push('0.820 0.855 0.900 RG 0.8 w');
      currentOps.push(`${MARGIN_X} ${lineY.toFixed(1)} m ${PAGE_WIDTH - MARGIN_X} ${lineY.toFixed(1)} l S`);
      cursorY -= 8;
    }
  }
  pushPage();

  if (pages.length === 0) {
    pages.push(['BT /F1 11 Tf 1 0 0 1 48 780 Tm (Curriculum Vitae) Tj ET']);
  }

  // Build PDF object table:
  // 1: Catalog
  // 2: Pages
  // 3: Font Helvetica (F1) with WinAnsiEncoding
  // 4: Font Helvetica-Bold (F2) with WinAnsiEncoding
  // 5..: Pairs of [PageObj, ContentStreamObj]
  const objects: string[] = [];
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');

  const pageObjNums: number[] = [];
  for (let i = 0; i < pages.length; i += 1) {
    pageObjNums.push(5 + i * 2);
  }
  objects.push(
    `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>`
  );
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

  for (let i = 0; i < pages.length; i += 1) {
    const contentNum = 6 + i * 2;
    const streamBody = pages[i].join('\n');
    const streamByteLen = Buffer.byteLength(streamBody, 'latin1');

    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNum} 0 R >>`
    );
    objects.push(`<< /Length ${streamByteLen} >>\nstream\n${streamBody}\nendstream`);
  }

  // Assemble PDF binary with exact byte offsets for xref
  const chunks: Buffer[] = [];
  let offset = 0;
  const offsets: number[] = [0]; // index 0 is free object 0

  const appendLatin1 = (s: string) => {
    const buf = Buffer.from(s, 'latin1');
    chunks.push(buf);
    offset += buf.length;
  };

  appendLatin1('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(offset);
    appendLatin1(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`);
  }

  const xrefOffset = offset;
  appendLatin1(`xref\n0 ${objects.length + 1}\n`);
  appendLatin1('0000000000 65535 f \n');
  for (let i = 1; i <= objects.length; i += 1) {
    appendLatin1(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }

  appendLatin1(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  return Buffer.concat(chunks);
}

function sanitizeFilenameToken(raw: string): string {
  const cleaned = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return cleaned || 'Candidate';
}

export function generateTailoredPdfCv(input: TailoredPdfCvInput): TailoredPdfCvResult {
  const profile = input.profile || {};
  const cv = input.cv || {};

  const fullName = clampStr(
    String(cv.fullName || profile.fullName || input.candidateName || 'Candidat JOBFOUNDS'),
    120
  );
  const headline = clampStr(
    String(cv.headline || profile.currentTitle || input.targetOffer.roleTitle || 'Professionnel'),
    140
  );
  const email = clampStr(String(cv.email || profile.email || input.candidateEmail || ''), 140);
  const phone = clampStr(String(cv.phone || profile.phone || ''), 60);
  const location = clampStr(String(cv.location || profile.originCountry || ''), 120);
  const linkedin = clampStr(String(cv.linkedin || profile.linkedin || ''), 160);

  // Merge strictly real candidate skills (CV + profile)
  const rawSkills: string[] = Array.from(
    new Set(
      [
        ...(Array.isArray(cv.skills) ? cv.skills : []),
        ...(Array.isArray(profile.skills) ? profile.skills : []),
      ]
        .map((s) => clampStr(String(s || '').trim(), 60))
        .filter(Boolean)
    )
  );

  // Identify strictly factual overlap with the target job offer
  const requiredSet = new Set(
    [
      ...(input.targetOffer.matchedSkills || []),
      ...(input.targetOffer.requiredSkills || []),
    ]
      .map((s) => s.toLowerCase().trim())
      .filter(Boolean)
  );
  const roleLower = `${input.targetOffer.roleTitle} ${input.targetOffer.companyName}`.toLowerCase();

  const matchedSkills: string[] = [];
  const otherSkills: string[] = [];
  for (const skill of rawSkills) {
    const sl = skill.toLowerCase();
    if (
      requiredSet.has(sl) ||
      Array.from(requiredSet).some((r) => r.includes(sl) || sl.includes(r)) ||
      (sl.length >= 3 && roleLower.includes(sl))
    ) {
      matchedSkills.push(skill);
    } else {
      otherSkills.push(skill);
    }
  }
  const orderedSkills = [...matchedSkills, ...otherSkills];

  const languages: string[] = Array.from(
    new Set(
      [
        ...(Array.isArray(cv.languages) ? cv.languages : []),
        ...(Array.isArray(profile.languages) ? profile.languages : []),
      ]
        .map((l) => clampStr(String(l || '').trim(), 60))
        .filter(Boolean)
    )
  );

  const summaryRaw = clampStr(
    String(
      cv.summary ||
        profile.summary ||
        (profile.yearsExperience
          ? `${headline} avec ${profile.yearsExperience} ans d'experience professionnelle.`
          : `${headline} - Dossier de candidature aligne sur le poste ${input.targetOffer.roleTitle}.`)
    ),
    900
  );

  const experiences: Array<{
    role: string;
    company: string;
    period: string;
    location: string;
    bullets: string[];
  }> = Array.isArray(cv.experiences)
    ? cv.experiences.slice(0, 8).map((exp: any) => ({
        role: clampStr(String(exp?.role || exp?.title || ''), 120),
        company: clampStr(String(exp?.company || ''), 120),
        period: clampStr(String(exp?.period || exp?.dates || ''), 80),
        location: clampStr(String(exp?.location || ''), 80),
        bullets: Array.isArray(exp?.bullets)
          ? exp.bullets.map((b: any) => clampStr(String(b || '').trim(), 260)).filter(Boolean)
          : typeof exp?.description === 'string' && exp.description.trim()
            ? [clampStr(exp.description.trim(), 320)]
            : [],
      }))
    : [];

  const education: Array<{ degree: string; school: string; period: string }> = Array.isArray(cv.education)
    ? cv.education.slice(0, 6).map((edu: any) => ({
        degree: clampStr(String(edu?.degree || edu?.title || ''), 140),
        school: clampStr(String(edu?.school || edu?.institution || ''), 140),
        period: clampStr(String(edu?.period || edu?.year || ''), 60),
      }))
    : profile.highestDegree
      ? [{ degree: clampStr(String(profile.highestDegree), 140), school: '', period: '' }]
      : [];

  const NAVY: [number, number, number] = [0.055, 0.118, 0.251];
  const BLUE: [number, number, number] = [0.145, 0.388, 0.922];
  const DARK: [number, number, number] = [0.15, 0.19, 0.25];
  const MUTED: [number, number, number] = [0.38, 0.44, 0.52];

  const drawLines: DrawLine[] = [];

  // Header block
  drawLines.push({
    text: fullName,
    font: 'F2',
    size: 20,
    leading: 24,
    color: NAVY,
  });
  drawLines.push({
    text: headline,
    font: 'F2',
    size: 11.5,
    leading: 16,
    color: BLUE,
  });

  const contactParts = [email, phone, location, linkedin].filter(Boolean);
  if (contactParts.length > 0) {
    for (const cLine of wrapTextLines(contactParts.join('  |  '), 88)) {
      drawLines.push({
        text: cLine,
        font: 'F1',
        size: 9.5,
        leading: 13,
        color: MUTED,
      });
    }
  }

  // Target role context line
  drawLines.push({
    text: `Candidature ciblee : ${clampStr(input.targetOffer.roleTitle, 90)} - ${clampStr(input.targetOffer.companyName, 60)}`,
    font: 'F1',
    size: 9,
    leading: 14,
    color: MUTED,
    dividerAfter: true,
  });

  // Section 1: Summary
  if (summaryRaw) {
    drawLines.push({
      text: 'PROFIL PROFESSIONNEL',
      font: 'F2',
      size: 10.5,
      leading: 15,
      color: NAVY,
    });
    for (const l of wrapTextLines(summaryRaw, 92)) {
      drawLines.push({ text: l, font: 'F1', size: 9.8, leading: 13.5, color: DARK });
    }
    drawLines.push({ text: '', font: 'F1', size: 8, leading: 8, color: DARK });
  }

  // Section 2: Reordered Skills (Matched first, strictly factual)
  if (orderedSkills.length > 0) {
    drawLines.push({
      text: 'COMPETENCES CLES',
      font: 'F2',
      size: 10.5,
      leading: 15,
      color: NAVY,
    });
    if (matchedSkills.length > 0) {
      for (const l of wrapTextLines(`Prioritaires pour ce poste : ${matchedSkills.join(', ')}`, 90)) {
        drawLines.push({ text: l, font: 'F2', size: 9.5, leading: 13.5, color: DARK });
      }
    }
    if (otherSkills.length > 0) {
      for (const l of wrapTextLines(`Autres competences maitrisees : ${otherSkills.join(', ')}`, 92)) {
        drawLines.push({ text: l, font: 'F1', size: 9.5, leading: 13.5, color: MUTED });
      }
    }
    drawLines.push({ text: '', font: 'F1', size: 8, leading: 8, color: DARK });
  }

  // Section 3: Work Experience
  if (experiences.length > 0) {
    drawLines.push({
      text: 'EXPERIENCES PROFESSIONNELLES',
      font: 'F2',
      size: 10.5,
      leading: 15,
      color: NAVY,
      dividerAfter: true,
    });
    for (const exp of experiences) {
      const header = [exp.role, exp.company].filter(Boolean).join(' - ');
      const meta = [exp.period, exp.location].filter(Boolean).join(' | ');
      if (header) {
        for (const l of wrapTextLines(header, 86)) {
          drawLines.push({ text: l, font: 'F2', size: 10, leading: 14, color: NAVY });
        }
      }
      if (meta) {
        drawLines.push({ text: meta, font: 'F1', size: 9, leading: 12.5, color: MUTED });
      }
      for (const b of exp.bullets.slice(0, 6)) {
        const bLines = wrapTextLines(`- ${b}`, 86);
        for (const bl of bLines) {
          drawLines.push({ text: bl, font: 'F1', size: 9.4, leading: 13, color: DARK, indent: 8 });
        }
      }
      drawLines.push({ text: '', font: 'F1', size: 6, leading: 6, color: DARK });
    }
  }

  // Section 4: Education
  if (education.length > 0) {
    drawLines.push({
      text: 'FORMATION & DIPLOMES',
      font: 'F2',
      size: 10.5,
      leading: 15,
      color: NAVY,
      dividerAfter: true,
    });
    for (const edu of education) {
      const lineText = [edu.degree, edu.school, edu.period].filter(Boolean).join(' - ');
      if (lineText) {
        for (const l of wrapTextLines(lineText, 90)) {
          drawLines.push({ text: l, font: 'F1', size: 9.5, leading: 13.5, color: DARK });
        }
      }
    }
    drawLines.push({ text: '', font: 'F1', size: 8, leading: 8, color: DARK });
  }

  // Section 5: Languages & Work Authorization
  const extras: string[] = [];
  if (languages.length > 0) extras.push(`Langues : ${languages.join(', ')}`);
  if (profile.workAuthorization) extras.push(`Autorisation / Mobilite : ${String(profile.workAuthorization)}`);
  if (profile.availability) extras.push(`Disponibilite : ${String(profile.availability)}`);
  if (extras.length > 0) {
    drawLines.push({
      text: 'INFORMATIONS COMPLEMENTAIRES',
      font: 'F2',
      size: 10.5,
      leading: 15,
      color: NAVY,
    });
    for (const ex of extras) {
      for (const l of wrapTextLines(ex, 90)) {
        drawLines.push({ text: l, font: 'F1', size: 9.4, leading: 13, color: DARK });
      }
    }
  }

  const buffer = buildPdfDocumentFromLines(drawLines);
  const filename = `CV_${sanitizeFilenameToken(fullName)}_${sanitizeFilenameToken(
    input.targetOffer.companyName
  )}_${sanitizeFilenameToken(input.targetOffer.roleTitle)}.pdf`;

  return {
    filename,
    contentType: 'application/pdf',
    buffer,
    base64Content: buffer.toString('base64'),
    matchedSkills,
  };
}
