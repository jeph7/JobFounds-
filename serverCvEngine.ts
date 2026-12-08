import zlib from 'node:zlib';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import mammoth from 'mammoth';
import { extractText as extractPdfJsText, getDocumentProxy } from 'unpdf';
import { clampStr } from './serverSecurity.ts';

const FAST_AI_MODEL = 'gemini-3.1-flash-lite';
const FALLBACK_AI_MODEL = 'gemini-3.1-flash-lite';

export interface ParsedCvPayload {
  fullName: string;
  headline: string;
  email: string;
  phone: string;
  location: string;
  linkedin: string;
  summary: string;
  experiences: Array<{
    id: string;
    role: string;
    company: string;
    location: string;
    period: string;
    highlights: string[];
  }>;
  education: Array<{
    id: string;
    degree: string;
    institution: string;
    year: string;
    location?: string;
  }>;
  skills: string[];
  softSkills: string[];
  languages: string[];
  certifications: Array<{
    id: string;
    name: string;
    issuer: string;
    year: string;
  }>;
  projects: Array<{
    id: string;
    name: string;
    role?: string;
    period?: string;
    description: string;
    link?: string;
  }>;
  otherInfo: string;
}

export interface CvExtractionReport {
  fileName: string;
  detectedFormat: 'pdf' | 'docx' | 'doc' | 'txt' | 'image';
  sizeBytes: number;
  extractedChars: number;
  extractionMethod:
    | 'gemini_pdf_multimodal'
    | 'gemini_image_ocr'
    | 'gemini_structured'
    | 'deterministic_parser';
  sectionsDetected: {
    identity: boolean;
    contact: boolean;
    summary: boolean;
    experiencesCount: number;
    educationCount: number;
    skillsCount: number;
    softSkillsCount: number;
    languagesCount: number;
    certificationsCount: number;
    projectsCount: number;
    otherInfo: boolean;
  };
  warnings: string[];
}

export class CvImportValidationError extends Error {
  statusCode: number;
  code: string;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export const MAX_CV_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export const EXPANDED_CV_PARSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    fullName: { type: Type.STRING },
    headline: { type: Type.STRING },
    email: { type: Type.STRING },
    phone: { type: Type.STRING },
    location: { type: Type.STRING },
    linkedin: { type: Type.STRING },
    summary: { type: Type.STRING },
    experiences: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          role: { type: Type.STRING },
          company: { type: Type.STRING },
          location: { type: Type.STRING },
          period: { type: Type.STRING },
          highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['id', 'role', 'company', 'location', 'period', 'highlights'],
      },
    },
    education: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          degree: { type: Type.STRING },
          institution: { type: Type.STRING },
          year: { type: Type.STRING },
          location: { type: Type.STRING },
        },
        required: ['id', 'degree', 'institution', 'year'],
      },
    },
    skills: { type: Type.ARRAY, items: { type: Type.STRING } },
    softSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
    languages: { type: Type.ARRAY, items: { type: Type.STRING } },
    certifications: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          name: { type: Type.STRING },
          issuer: { type: Type.STRING },
          year: { type: Type.STRING },
        },
        required: ['id', 'name', 'issuer', 'year'],
      },
    },
    projects: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          name: { type: Type.STRING },
          role: { type: Type.STRING },
          period: { type: Type.STRING },
          description: { type: Type.STRING },
          link: { type: Type.STRING },
        },
        required: ['id', 'name', 'description'],
      },
    },
    otherInfo: { type: Type.STRING },
  },
  required: [
    'fullName',
    'headline',
    'email',
    'phone',
    'location',
    'summary',
    'experiences',
    'education',
    'skills',
    'softSkills',
    'languages',
    'certifications',
    'projects',
    'otherInfo',
  ],
};

function isFr(lang?: string): boolean {
  return (lang || 'fr').toLowerCase().startsWith('fr');
}

function parseJsonSafe<T>(raw: string | undefined): T | null {
  const txt = (raw || '').trim();
  if (!txt) return null;
  try {
    return JSON.parse(txt) as T;
  } catch {
    const fenced = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim()) as T;
      } catch {
        return null;
      }
    }
    const first = txt.indexOf('{');
    const last = txt.lastIndexOf('}');
    if (first !== -1 && last > first) {
      try {
        return JSON.parse(txt.slice(first, last + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Strips RTF control words for legacy `.doc` files that are actually RTF documents.
 */
function stripRtfToText(raw: string): string {
  // Strip known RTF metadata/binary groups (fonttbl, colortbl, stylesheet, info, pict, ignorable \* destinations)
  // without stripping the root {\rtf1 ...} body.
  let cleaned = raw
    .replace(/\{\\\*[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, ' ')
    .replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object|header[lrf]?|footer[lrf]?|listtable|listoverridetable)[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/gi, ' ');

  return cleaned
    .replace(/\\par[d]?\b\s?/g, '\n')
    .replace(/\\line\b\s?/g, '\n')
    .replace(/\\tab\b\s?/g, ' ')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u(-?\d+)\??/g, (_, code) => {
      const n = parseInt(code, 10);
      return String.fromCharCode(n < 0 ? n + 65536 : n);
    })
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extracts readable text from a legacy Microsoft Word `.doc` binary (OLE2 Compound File),
 * RTF-disguised `.doc`, or Word XML/HTML `.doc`.
 */
export function extractTextFromLegacyDocBuffer(buffer: Buffer): string {
  const headAscii = buffer.subarray(0, 64).toString('latin1');
  if (headAscii.trimStart().startsWith('{\\rtf')) {
    const utf8Text = buffer.toString('utf8');
    const rawRtf = utf8Text.includes('\uFFFD') ? buffer.toString('latin1') : utf8Text;
    return stripRtfToText(rawRtf);
  }
  if (headAscii.includes('<?xml') || /<html/i.test(headAscii)) {
    return buffer
      .toString('utf8')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, '\n')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // OLE2 Compound Binary magic bytes: D0 CF 11 E0 A1 B1 1A E1
  const isOle2 =
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0;

  if (!isOle2) {
    // Some users save plain text with .doc extension
    let nullBytes = 0;
    const sampleLen = Math.min(buffer.length, 2048);
    for (let i = 0; i < sampleLen; i++) {
      if (buffer[i] === 0) nullBytes++;
    }
    if (sampleLen > 0 && nullBytes / sampleLen < 0.05) {
      return buffer.toString('utf8').replace(/\r\n/g, '\n').trim();
    }
    return '';
  }

  const noisePatterns = [
    /^Root Entry$/i,
    /^WordDocument$/i,
    /^1Table$/i,
    /^0Table$/i,
    /^SummaryInformation$/i,
    /^DocumentSummaryInformation$/i,
    /^CompObj$/i,
    /^Microsoft (Office )?Word/i,
    /^Normal(\.dotm?)?$/i,
    /^Times New Roman$/i,
    /^Calibri$/i,
    /^Cambria$/i,
    /^Arial$/i,
    /^Heading \d+$/i,
    /^Default Paragraph Font$/i,
    /^Table Normal$/i,
    /^No List$/i,
    /^Hyperlink$/i,
  ];

  const isNoise = (line: string) =>
    line.length < 2 || noisePatterns.some((rx) => rx.test(line.trim()));

  // Strategy 1: Extract readable ASCII/Latin-1 runs (Word 97-2003 compressed 8-bit text)
  const latinRuns: string[] = [];
  let current = '';
  for (let i = 0; i < buffer.length; i++) {
    const b = buffer[i];
    if ((b >= 32 && b <= 126) || (b >= 192 && b <= 255) || b === 9 || b === 10 || b === 13) {
      current += b === 13 ? '\n' : String.fromCharCode(b);
    } else {
      if (current.trim().length >= 4) {
        latinRuns.push(current.trim());
      }
      current = '';
    }
  }
  if (current.trim().length >= 4) latinRuns.push(current.trim());

  // Strategy 2: Extract UTF-16LE runs (Word Unicode text streams)
  const utf16Runs: string[] = [];
  let uCurrent = '';
  for (let i = 0; i + 1 < buffer.length; i += 2) {
    const code = buffer.readUInt16LE(i);
    if (
      (code >= 32 && code <= 126) ||
      (code >= 192 && code <= 591) ||
      code === 9 ||
      code === 10 ||
      code === 13 ||
      code === 0x2019 ||
      code === 0x2013 ||
      code === 0x2014 ||
      code === 0x2022
    ) {
      uCurrent += code === 13 ? '\n' : String.fromCharCode(code);
    } else {
      if (uCurrent.trim().length >= 4) {
        utf16Runs.push(uCurrent.trim());
      }
      uCurrent = '';
    }
  }
  if (uCurrent.trim().length >= 4) utf16Runs.push(uCurrent.trim());

  const cleanLines = (runs: string[]) =>
    runs
      .flatMap((r) => r.split('\n'))
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter((l) => {
        if (isNoise(l)) return false;
        const alphaCount = (l.match(/[a-zA-ZÀ-ÿ0-9]/g) || []).length;
        return alphaCount >= Math.max(3, Math.floor(l.length * 0.55));
      });

  const asciiLines = cleanLines(latinRuns);
  const unicodeLines = cleanLines(utf16Runs);
  const best = unicodeLines.join('\n').length > asciiLines.join('\n').length ? unicodeLines : asciiLines;

  // Deduplicate consecutive identical lines
  const deduped: string[] = [];
  for (const line of best) {
    if (deduped[deduped.length - 1] !== line) deduped.push(line);
  }
  return deduped.join('\n').trim();
}

function decodePdfLiteralString(raw: string): string {
  return raw
    .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)))
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\n')
    .replace(/\\t/g, ' ')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\');
}

function decodePdfHexString(hex: string): string {
  const clean = hex.replace(/\s+/g, '');
  if (clean.length < 2) return '';
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  // UTF-16BE BOM (FEFF)
  if (padded.toUpperCase().startsWith('FEFF') && padded.length >= 8) {
    let out = '';
    for (let i = 4; i + 3 < padded.length; i += 4) {
      const code = parseInt(padded.slice(i, i + 4), 16);
      if (code >= 32 || code === 9 || code === 10) out += String.fromCharCode(code);
    }
    return out;
  }
  let out = '';
  for (let i = 0; i + 1 < padded.length; i += 2) {
    const code = parseInt(padded.slice(i, i + 2), 16);
    if ((code >= 32 && code <= 126) || (code >= 160 && code <= 255) || code === 9 || code === 10) {
      out += String.fromCharCode(code);
    }
  }
  return out;
}

function extractPdfOperatorsFromContentStream(streamText: string, pieces: string[]): void {
  let match: RegExpExecArray | null;

  // Match literal text operators: (Hello World) Tj / ' / "
  const parenRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")/g;
  while ((match = parenRegex.exec(streamText)) !== null) {
    const cleaned = decodePdfLiteralString(match[1]).trim();
    if (cleaned.length >= 2) pieces.push(cleaned);
  }

  // Match hex text operators: <48656C6C6F> Tj
  const hexRegex = /<([0-9a-fA-F\s]{4,})>\s*(?:Tj|'|")/g;
  while ((match = hexRegex.exec(streamText)) !== null) {
    const cleaned = decodePdfHexString(match[1]).trim();
    if (cleaned.length >= 2) pieces.push(cleaned);
  }

  // Match array text operators: [(Hello) -20 (World)] TJ or [<4865> -10 <6C6C6F>] TJ
  const tjArrayRegex = /\[((?:[^\]\\]|\\.)*)\]\s*TJ/g;
  while ((match = tjArrayRegex.exec(streamText)) !== null) {
    const inner = match[1];
    const subParts: string[] = [];
    const tokenRx = /\(([^()\\]*(?:\\.[^()\\]*)*)\)|<([0-9a-fA-F\s]{2,})>/g;
    let sub: RegExpExecArray | null;
    while ((sub = tokenRx.exec(inner)) !== null) {
      if (sub[1] !== undefined) {
        subParts.push(decodePdfLiteralString(sub[1]));
      } else if (sub[2] !== undefined) {
        subParts.push(decodePdfHexString(sub[2]));
      }
    }
    const joined = subParts.join('').trim();
    if (joined.length >= 2) pieces.push(joined);
  }
}

/**
 * Extracts real text from BOTH uncompressed PDFs and FlateDecode-compressed PDFs
 * (Word, Canva, LibreOffice, Google Docs exports) with strict memory bounds against zlib bombs.
 */
export function extractBasicTextFromPdfBuffer(buffer: Buffer): string {
  const pieces: string[] = [];

  // 1. Scan uncompressed text operators in raw buffer
  const raw = buffer.toString('latin1');
  extractPdfOperatorsFromContentStream(raw, pieces);

  // 2. Scan and safely inflate FlateDecode binary streams (`stream ... endstream`)
  const streamToken = Buffer.from('stream');
  const endStreamToken = Buffer.from('endstream');
  const MAX_SINGLE_STREAM_BYTES = 4 * 1024 * 1024;
  const MAX_TOTAL_INFLATED_BYTES = 16 * 1024 * 1024;
  let totalInflated = 0;
  let cursor = 0;

  while (cursor < buffer.length && totalInflated < MAX_TOTAL_INFLATED_BYTES) {
    const startIdx = buffer.indexOf(streamToken, cursor);
    if (startIdx === -1) break;

    // Ensure "stream" is not part of "endstream"
    if (startIdx >= 3 && buffer.subarray(startIdx - 3, startIdx).toString('latin1') === 'end') {
      cursor = startIdx + streamToken.length;
      continue;
    }

    let dataStart = startIdx + streamToken.length;
    if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) dataStart += 2;
    else if (buffer[dataStart] === 0x0a || buffer[dataStart] === 0x0d) dataStart += 1;
    else {
      cursor = startIdx + streamToken.length;
      continue;
    }

    const endIdx = buffer.indexOf(endStreamToken, dataStart);
    if (endIdx === -1) break;

    let dataEnd = endIdx;
    while (dataEnd > dataStart && (buffer[dataEnd - 1] === 0x0a || buffer[dataEnd - 1] === 0x0d)) {
      dataEnd--;
    }

    const streamSlice = buffer.subarray(dataStart, dataEnd);
    cursor = endIdx + endStreamToken.length;

    if (streamSlice.length < 4 || streamSlice.length > MAX_SINGLE_STREAM_BYTES) continue;

    let inflated: Buffer | null = null;
    try {
      inflated = zlib.inflateSync(streamSlice, { maxOutputLength: MAX_SINGLE_STREAM_BYTES });
    } catch {
      try {
        inflated = zlib.inflateRawSync(streamSlice, { maxOutputLength: MAX_SINGLE_STREAM_BYTES });
      } catch {
        inflated = null;
      }
    }

    if (inflated && inflated.length > 0) {
      totalInflated += inflated.length;
      const inflatedStr = inflated.toString('latin1');
      if (inflatedStr.includes('Tj') || inflatedStr.includes('TJ')) {
        extractPdfOperatorsFromContentStream(inflatedStr, pieces);
      }
    }
  }

  // Deduplicate consecutive identical fragments while keeping document reading order
  const deduped: string[] = [];
  for (const p of pieces) {
    if (deduped[deduped.length - 1] !== p) deduped.push(p);
  }
  return deduped.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Extracts real Unicode text from modern PDFs (Word, Canva, Google Docs, LibreOffice,
 * Chrome Print-to-PDF, CIDFont/ToUnicode CMaps) via serverless PDF.js (`unpdf`),
 * falling back to our stream-inflating extractor if needed.
 */
export async function extractPdfTextRobust(buffer: Buffer): Promise<string> {
  try {
    const doc = await getDocumentProxy(new Uint8Array(buffer));
    try {
      const result = await extractPdfJsText(doc, { mergePages: true });
      const text = (typeof result?.text === 'string' ? result.text : '')
        .replace(/\r\n/g, '\n')
        .replace(/\u0000/g, '')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (text.replace(/\s+/g, '').length >= 25) {
        return text;
      }
    } finally {
      await doc.cleanup?.().catch(() => {});
    }
  } catch {
    // Fall back to low-level stream extractor below
  }
  return extractBasicTextFromPdfBuffer(buffer);
}

/**
 * Validates file format, size, and binary magic bytes strictly.
 * Throws CvImportValidationError with user-friendly message on invalid, corrupted, or oversized files.
 */
export async function validateAndExtractCvFile(params: {
  fileName: string;
  mimeType?: string;
  base64Data: string;
  lang?: string;
}): Promise<{
  format: 'pdf' | 'docx' | 'doc' | 'txt' | 'image';
  imageMime?: 'image/png' | 'image/jpeg' | 'image/webp';
  buffer: Buffer;
  extractedText: string;
  sizeBytes: number;
}> {
  const fr = isFr(params.lang);
  const fileName = clampStr(params.fileName || '', 240);
  const lowerName = fileName.toLowerCase();
  const mime = (params.mimeType || '').toLowerCase();

  if (!params.base64Data || typeof params.base64Data !== 'string') {
    throw new CvImportValidationError(
      'EMPTY_FILE',
      fr ? 'Aucun fichier reçu. Sélectionnez un fichier PDF, DOC, DOCX ou TXT.' : 'No file received. Please select a PDF, DOC, DOCX, or TXT file.',
      400
    );
  }

  // Strip optional data URL prefix if sent by browser
  const cleanB64 = params.base64Data.includes(',')
    ? params.base64Data.slice(params.base64Data.indexOf(',') + 1)
    : params.base64Data;

  const buffer = Buffer.from(cleanB64, 'base64');
  if (!buffer || buffer.length === 0) {
    throw new CvImportValidationError(
      'EMPTY_FILE',
      fr ? 'Le fichier envoyé est vide (0 octet).' : 'The uploaded file is empty (0 bytes).',
      400
    );
  }

  if (buffer.length > MAX_CV_FILE_BYTES) {
    throw new CvImportValidationError(
      'FILE_TOO_LARGE',
      fr
        ? 'Fichier trop volumineux (maximum 10 Mo). Compressez votre CV ou exportez-le sans images lourdes.'
        : 'File is too large (maximum 10 MB). Please compress your CV or export without heavy images.',
      413
    );
  }

  let format: 'pdf' | 'docx' | 'doc' | 'txt' | 'image' | null = null;
  let imageMime: 'image/png' | 'image/jpeg' | 'image/webp' | undefined;
  if (lowerName.endsWith('.pdf') || mime === 'application/pdf') format = 'pdf';
  else if (
    lowerName.endsWith('.docx') ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    format = 'docx';
  } else if (lowerName.endsWith('.doc') || mime === 'application/msword') {
    format = 'doc';
  } else if (lowerName.endsWith('.txt') || mime === 'text/plain') {
    format = 'txt';
  } else if (
    lowerName.endsWith('.png') ||
    mime === 'image/png'
  ) {
    format = 'image';
    imageMime = 'image/png';
  } else if (
    lowerName.endsWith('.jpg') ||
    lowerName.endsWith('.jpeg') ||
    mime === 'image/jpeg'
  ) {
    format = 'image';
    imageMime = 'image/jpeg';
  } else if (
    lowerName.endsWith('.webp') ||
    mime === 'image/webp'
  ) {
    format = 'image';
    imageMime = 'image/webp';
  }

  // Also detect binary signatures so mobile uploads without file extensions or with generic MIME types still work
  const sigIsPdf = buffer.subarray(0, 1024).toString('latin1').includes('%PDF-');
  const sigIsPng =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47;
  const sigIsJpeg =
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff;
  const sigIsWebp =
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  const sigIsZip =
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;
  const sigIsOle2 =
    buffer.length >= 4 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0;

  if (!format) {
    if (sigIsPdf) {
      format = 'pdf';
    } else if (sigIsPng) {
      format = 'image';
      imageMime = 'image/png';
    } else if (sigIsJpeg) {
      format = 'image';
      imageMime = 'image/jpeg';
    } else if (sigIsWebp) {
      format = 'image';
      imageMime = 'image/webp';
    } else if (sigIsZip) {
      format = 'docx';
    } else if (sigIsOle2) {
      format = 'doc';
    }
  }

  // Handle misnamed files seamlessly (e.g. a .doc file that is actually a .docx ZIP archive, or a .jpg that is actually PNG)
  if (format === 'doc' && sigIsZip) {
    format = 'docx';
  }

  if (!format) {
    throw new CvImportValidationError(
      'UNSUPPORTED_FORMAT',
      fr
        ? 'Format de fichier non pris en charge. Importez un CV au format PDF, DOC, DOCX, TXT ou image (JPG, PNG, WEBP).'
        : 'Unsupported file format. Please upload a PDF, DOC, DOCX, TXT, or image (JPG, PNG, WEBP) resume.',
      415
    );
  }

  if (format === 'image') {
    if (!sigIsPng && !sigIsJpeg && !sigIsWebp) {
      throw new CvImportValidationError(
        'CORRUPTED_IMAGE',
        fr
          ? 'Ce fichier image semble corrompu ou invalide. Importez une photo nette JPG, PNG ou WEBP de votre CV.'
          : 'This image file appears corrupted or invalid. Please upload a valid JPG, PNG, or WEBP photo of your CV.',
        422
      );
    }
    const resolvedMime: 'image/png' | 'image/jpeg' | 'image/webp' = sigIsPng
      ? 'image/png'
      : sigIsWebp
        ? 'image/webp'
        : 'image/jpeg';
    return {
      format: 'image',
      imageMime: resolvedMime,
      buffer,
      extractedText: '',
      sizeBytes: buffer.length,
    };
  }

  if (format === 'pdf') {
    if (!sigIsPdf) {
      throw new CvImportValidationError(
        'CORRUPTED_PDF',
        fr
          ? 'Ce fichier PDF semble corrompu ou invalide (signature %PDF manquante). Vérifiez le fichier ou exportez-le à nouveau.'
          : 'This PDF file appears corrupted or invalid (missing %PDF header). Please re-export the file.',
        422
      );
    }
    const pdfText = await extractPdfTextRobust(buffer);
    return { format: 'pdf', buffer, extractedText: pdfText, sizeBytes: buffer.length };
  }

  if (format === 'docx') {
    if (!sigIsZip) {
      // Sometimes users rename a legacy .doc or RTF file to .docx
      if (sigIsOle2 || buffer.subarray(0, 32).toString('latin1').trimStart().startsWith('{\\rtf')) {
        const legacyText = extractTextFromLegacyDocBuffer(buffer);
        if (legacyText.replace(/\s+/g, '').length >= 25) {
          return { format: 'doc', buffer, extractedText: legacyText, sizeBytes: buffer.length };
        }
      }
      throw new CvImportValidationError(
        'CORRUPTED_DOCX',
        fr
          ? 'Ce fichier DOCX est corrompu ou n’est pas un document Word valide. Essayez de le ré-enregistrer en .docx ou .pdf.'
          : 'This DOCX file is corrupted or not a valid Word document. Please re-save it as .docx or .pdf.',
        422
      );
    }
    try {
      const mammothRes = await mammoth.extractRawText({ buffer });
      const text = (mammothRes.value || '').replace(/\r\n/g, '\n').trim();
      if (text.replace(/\s+/g, '').length < 25) {
        throw new CvImportValidationError(
          'UNREADABLE_DOCX',
          fr
            ? 'Le document DOCX ne contient pas suffisamment de texte lisible (il est peut-être vide ou composé uniquement d’images).'
            : 'The DOCX file does not contain enough readable text (it may be empty or image-only).',
          422
        );
      }
      return { format: 'docx', buffer, extractedText: text, sizeBytes: buffer.length };
    } catch (err) {
      if (err instanceof CvImportValidationError) throw err;
      throw new CvImportValidationError(
        'CORRUPTED_DOCX',
        fr
          ? 'Impossible de lire ce fichier DOCX (fichier endommagé ou protégé par mot de passe).'
          : 'Could not read this DOCX file (file may be damaged or password-protected).',
        422
      );
    }
  }

  if (format === 'doc') {
    const text = extractTextFromLegacyDocBuffer(buffer);
    if (text.replace(/\s+/g, '').length < 25) {
      throw new CvImportValidationError(
        'UNREADABLE_DOC',
        fr
          ? 'Impossible d’extraire un texte exploitable de ce fichier .doc (ancien format Word corrompu, protégé ou image). Enregistrez-le en .docx ou .pdf et réessayez.'
          : 'Could not extract readable text from this legacy .doc file (may be corrupted, encrypted, or image-only). Please save as .docx or .pdf and retry.',
        422
      );
    }
    return { format: 'doc', buffer, extractedText: text, sizeBytes: buffer.length };
  }

  // TXT validation: reject binary disguised as .txt
  let nullBytes = 0;
  const sampleLen = Math.min(buffer.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buffer[i] === 0) nullBytes++;
  }
  if (sampleLen > 0 && nullBytes / sampleLen > 0.1) {
    throw new CvImportValidationError(
      'CORRUPTED_TXT',
      fr
        ? 'Ce fichier .txt contient des données binaires illisibles. Importez un fichier texte brut UTF-8, PDF ou DOCX.'
        : 'This .txt file contains unreadable binary data. Please upload a plain UTF-8 text, PDF, or DOCX file.',
      422
    );
  }
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  if (text.replace(/\s+/g, '').length < 25) {
    throw new CvImportValidationError(
      'EMPTY_TXT',
      fr
        ? 'Le fichier texte est trop court ou vide pour contenir un CV exploitable.'
        : 'The text file is too short or empty to contain a valid resume.',
      422
    );
  }
  return { format: 'txt', buffer, extractedText: text, sizeBytes: buffer.length };
}

/**
 * Deterministic factual CV parser from extracted text (strictly extracts only what is present; zero invention).
 */
export function parseCvTextDeterministically(rawText: string): ParsedCvPayload {
  const text = (rawText || '').replace(/\r\n/g, '\n').trim();
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const phoneMatch = text.match(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?){2,4}\d{2,4}/);
  const linkedinMatch = text.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[a-zA-Z0-9_-]+/i);

  // Heuristic for name & headline in top 5 lines
  let fullName = '';
  let headline = '';
  let location = '';
  const contactNoise = /@|linkedin\.com|http|\+?\d{6,}/i;
  const sectionHeaderRx =
    /^(profil|résumé|resume|summary|about|à propos|expériences?|experiences?|work experience|parcours|formations?|education|études|diplômes|compétences|skills|technical skills|soft skills|savoir-être|langues?|languages?|certifications?|projets?|projects?|centres d'intérêt|autres|other|interests)/i;

  for (let i = 0; i < Math.min(lines.length, 6); i++) {
    const l = lines[i];
    if (sectionHeaderRx.test(l)) break;
    if (!fullName && !contactNoise.test(l) && l.length >= 3 && l.length <= 65 && l.split(/\s+/).length <= 5) {
      fullName = l.replace(/^[^a-zA-ZÀ-ÿ]+/, '').trim();
      continue;
    }
    if (fullName && !headline && !contactNoise.test(l) && l.length >= 4 && l.length <= 130) {
      headline = l;
      continue;
    }
    if (
      !location &&
      /(paris|lyon|marseille|montréal|montreal|québec|quebec|toronto|ottawa|london|londres|bruxelles|genève|zurich|berlin|madrid|new york|miami|boston|san francisco|port-au-prince|cap-haïtien|cap-haitien|pétion-ville|petion-ville|delmas|haïti|haiti|dakar|abidjan|casablanca|rabat|tunis|alger|douala|yaoundé|kinshasa|santo domingo|canada|france|suisse|belgique|usa|uk|germany|remote|télétravail)/i.test(
        l
      )
    ) {
      const parts = l.split(/[|·•]/).map((p) => p.trim()).filter((p) => !contactNoise.test(p));
      if (parts[0]) location = parts[0].slice(0, 120);
    }
  }

  // Split text into sections by recognizable headings
  type SectionKey =
    | 'header'
    | 'summary'
    | 'experiences'
    | 'education'
    | 'skills'
    | 'softSkills'
    | 'languages'
    | 'certifications'
    | 'projects'
    | 'other';

  const sections: Record<SectionKey, string[]> = {
    header: [],
    summary: [],
    experiences: [],
    education: [],
    skills: [],
    softSkills: [],
    languages: [],
    certifications: [],
    projects: [],
    other: [],
  };

  let currentSec: SectionKey = 'header';
  const stripAccents = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  for (const line of lines) {
    // Strip leading bullets/icons/numbers and trailing colons/punctuation when testing section headings
    const cleanHead = stripAccents(
      line
        .replace(/^[\d.\s•▪▸◆●○■□★☆✓✔➢➤\-–—*#|/\\]+/, '')
        .replace(/[:\-–—_•*#|]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    );
    if (cleanHead.length >= 3 && cleanHead.length <= 56) {
      if (
        /^(profil(\s+professionnel)?|profile|resume(\s+professionnel)?|summary|synthese|objectif(\s+professionnel)?|about(\s+me)?|a\s+propos|presentation|professional\s+summary|career\s+objective|introduction)$/i.test(
          cleanHead
        )
      ) {
        currentSec = 'summary';
        continue;
      }
      if (
        /^(mes\s+)?(experiences?(\s+professionnelles?|\s+de\s+travail|\s+et\s+stages?)?|work\s+experience|professional\s+experience|employment(\s+history)?|parcours(\s+professionnel)?|postes?\s+occupes?|carrieres?|stages?\s+et\s+experiences?)$/i.test(
          cleanHead
        )
      ) {
        currentSec = 'experiences';
        continue;
      }
      if (
        /^(mes\s+)?(formations?(\s+et\s+diplomes?|\s+academiques?)?|education(\s+and\s+training)?|etudes(\s+superieures?)?|diplomes?(\s+et\s+formations?)?|parcours\s+academique|scolarite|academic\s+background)$/i.test(
          cleanHead
        )
      ) {
        currentSec = 'education';
        continue;
      }
      if (
        /^(soft\s+skills|competences\s+personnelles|savoir[\s-]+etre|qualites(\s+personnelles)?|atouts|interpersonal\s+skills|personal\s+skills)$/i.test(
          cleanHead
        )
      ) {
        currentSec = 'softSkills';
        continue;
      }
      if (
        /^(mes\s+)?(competences?(\s+techniques?|\s+cles?|\s+professionnelles?|\s+informatiques?|\s+et\s+outils?)?|skills(\s+&\s+tools)?|technical\s+skills|core\s+competencies|savoir[\s-]+faire|technologies|outils(\s+informatiques?)?|logiciels?|expertise|aptitudes?|domaines?\s+de\s+competences?)$/i.test(
          cleanHead
        )
      ) {
        currentSec = 'skills';
        continue;
      }
      if (/^(langues?(\s+parlees?|\s+etrangeres?)?|languages?)$/i.test(cleanHead)) {
        currentSec = 'languages';
        continue;
      }
      if (
        /^(certifications?|licences?\s+et\s+certifications?|certificats?|attestations?|diplomes?\s*&\s*certifications?|formations?\s+complementaires?)$/i.test(
          cleanHead
        )
      ) {
        currentSec = 'certifications';
        continue;
      }
      if (
        /^(projets?(\s+cles?|\s+realises?)?|projects?|realisations?|key\s+projects|portfolio)$/i.test(
          cleanHead
        )
      ) {
        currentSec = 'projects';
        continue;
      }
      if (
        /^(autres?(\s+informations?)?|other(\s+information)?|centres?\s+d['’]interet|loisirs?|interests?|hobbies|benevolat|volunteering|publications?|references?|informations?\s+complementaires?)$/i.test(
          cleanHead
        )
      ) {
        currentSec = 'other';
        continue;
      }
    }
    sections[currentSec].push(line);
  }

  const splitTokenList = (arr: string[], max: number) =>
    Array.from(
      new Set(
        arr
          .flatMap((l) => l.replace(/^[•\-*–—▪▸]\s*/, '').split(/[,;|·•/]/))
          .map((s) => s.replace(/^[^:]+:\s*/, '').trim())
          .filter((s) => s.length >= 2 && s.length <= 60)
      )
    ).slice(0, max);

  // Parse experiences
  const experiences: ParsedCvPayload['experiences'] = [];
  const dateRx = /(?:19|20)\d{2}\s*[-–—/]\s*(?:(?:19|20)\d{2}|présent|present|actuel|current|aujourd'hui)/i;
  let activeExp: ParsedCvPayload['experiences'][number] | null = null;

  for (const line of sections.experiences) {
    const isBullet = /^[•\-*▪▸]/.test(line);
    if (!isBullet && (dateRx.test(line) || line.includes('—') || line.includes(' | ') || line.includes(' - ') || !activeExp)) {
      if (activeExp) experiences.push(activeExp);
      const periodMatch = line.match(dateRx);
      const period = periodMatch ? periodMatch[0] : '';
      const stripped = period ? line.replace(period, '').replace(/[|()]/g, ' ').trim() : line;
      const parts = stripped.split(/\s*[—–\-|@]\s*/).filter(Boolean);
      activeExp = {
        id: `exp_${experiences.length + 1}`,
        role: clampStr(parts[0] || stripped, 120),
        company: clampStr(parts[1] || '', 120),
        location: clampStr(parts[2] || '', 100),
        period: clampStr(period, 60),
        highlights: [],
      };
    } else if (activeExp) {
      const cleaned = line.replace(/^[•\-*▪▸]\s*/, '').trim();
      if (cleaned) activeExp.highlights.push(clampStr(cleaned, 300));
    }
  }
  if (activeExp) experiences.push(activeExp);

  // Parse education
  const education: ParsedCvPayload['education'] = [];
  for (const line of sections.education) {
    const yearMatch = line.match(/(?:19|20)\d{2}(?:\s*[-–—]\s*(?:19|20)\d{2})?/);
    const year = yearMatch ? yearMatch[0] : '';
    const stripped = year ? line.replace(year, '').replace(/[()]/g, '').trim() : line;
    const parts = stripped.split(/\s*[—–\-|,]\s*/).filter(Boolean);
    if (parts.length > 0) {
      education.push({
        id: `edu_${education.length + 1}`,
        degree: clampStr(parts[0], 140),
        institution: clampStr(parts.slice(1).join(' · ') || '', 140),
        year: clampStr(year, 30),
      });
    }
  }

  // Parse certifications
  const certifications: ParsedCvPayload['certifications'] = [];
  for (const line of sections.certifications) {
    const clean = line.replace(/^[•\-*]\s*/, '').trim();
    const yearMatch = clean.match(/(?:19|20)\d{2}/);
    const year = yearMatch ? yearMatch[0] : '';
    const stripped = year ? clean.replace(year, '').replace(/[()]/g, '').trim() : clean;
    const parts = stripped.split(/\s*[—–\-|,]\s*/).filter(Boolean);
    if (parts[0]) {
      certifications.push({
        id: `cert_${certifications.length + 1}`,
        name: clampStr(parts[0], 140),
        issuer: clampStr(parts[1] || '', 120),
        year,
      });
    }
  }

  // Parse projects
  const projects: ParsedCvPayload['projects'] = [];
  for (const line of sections.projects) {
    const clean = line.replace(/^[•\-*]\s*/, '').trim();
    const parts = clean.split(/\s*[:—–\-]\s*/);
    if (parts[0]) {
      projects.push({
        id: `proj_${projects.length + 1}`,
        name: clampStr(parts[0], 120),
        description: clampStr(parts.slice(1).join(' — ') || clean, 400),
      });
    }
  }

  // Fallback for creative / 2-column PDFs whose headings didn't match standard titles:
  // Never discard real extracted text — extract date-anchored entries and preserve body text in summary.
  let summaryText = sections.summary.join(' ').trim();
  const parsedSkills = splitTokenList(sections.skills, 35);
  const parsedSoftSkills = splitTokenList(sections.softSkills, 20);
  const parsedLanguages = splitTokenList(sections.languages, 12);

  if (
    experiences.length === 0 &&
    education.length === 0 &&
    parsedSkills.length === 0 &&
    summaryText.length < 15 &&
    sections.header.length > 2
  ) {
    const bodyLines = sections.header.filter(
      (l) => l !== fullName && l !== headline && !contactNoise.test(l)
    );
    // Extract any date-anchored lines as real experience entries
    const leftover: string[] = [];
    for (const l of bodyLines) {
      if (dateRx.test(l)) {
        const periodMatch = l.match(dateRx);
        const period = periodMatch ? periodMatch[0] : '';
        const stripped = period ? l.replace(period, '').replace(/[|()]/g, ' ').trim() : l;
        const parts = stripped.split(/\s*[—–\-|@]\s*/).filter(Boolean);
        experiences.push({
          id: `exp_${experiences.length + 1}`,
          role: clampStr(parts[0] || stripped, 120),
          company: clampStr(parts[1] || '', 120),
          location: clampStr(parts[2] || '', 100),
          period: clampStr(period, 60),
          highlights: [],
        });
      } else {
        leftover.push(l);
      }
    }
    if (!summaryText && leftover.length > 0) {
      summaryText = leftover.join(' — ').trim();
    }
  }

  return {
    fullName: clampStr(fullName, 120),
    headline: clampStr(headline, 220),
    email: clampStr(emailMatch?.[0] || '', 200),
    phone: clampStr(phoneMatch?.[0]?.trim() || '', 60),
    location: clampStr(location, 160),
    linkedin: clampStr(linkedinMatch?.[0] || '', 240),
    summary: clampStr(summaryText, 2800),
    experiences: experiences.slice(0, 20),
    education: education.slice(0, 12),
    skills: parsedSkills,
    softSkills: parsedSoftSkills,
    languages: parsedLanguages,
    certifications: certifications.slice(0, 15),
    projects: projects.slice(0, 12),
    otherInfo: clampStr(sections.other.join('\n'), 1800),
  };
}

export function normalizeParsedCv(raw: any): ParsedCvPayload {
  const cleanStrList = (arr: any, max: number) =>
    Array.from(
      new Set(
        (Array.isArray(arr) ? arr : [])
          .map((s) => clampStr(String(s || ''), 80))
          .filter(Boolean)
      )
    ).slice(0, max);

  const experiences = (Array.isArray(raw?.experiences) ? raw.experiences : [])
    .slice(0, 25)
    .map((e: any, idx: number) => ({
      id: clampStr(e?.id || `exp_${idx + 1}`, 40),
      role: clampStr(e?.role || '', 140),
      company: clampStr(e?.company || '', 140),
      location: clampStr(e?.location || '', 120),
      period: clampStr(e?.period || '', 80),
      highlights: (Array.isArray(e?.highlights) ? e.highlights : [])
        .map((h: any) => clampStr(String(h || ''), 360))
        .filter(Boolean)
        .slice(0, 10),
    }))
    .filter((e: any) => e.role || e.company || e.highlights.length > 0);

  const education = (Array.isArray(raw?.education) ? raw.education : [])
    .slice(0, 15)
    .map((ed: any, idx: number) => ({
      id: clampStr(ed?.id || `edu_${idx + 1}`, 40),
      degree: clampStr(ed?.degree || '', 160),
      institution: clampStr(ed?.institution || '', 160),
      year: clampStr(ed?.year || '', 40),
      location: clampStr(ed?.location || '', 120),
    }))
    .filter((ed: any) => ed.degree || ed.institution);

  const certifications = (Array.isArray(raw?.certifications) ? raw.certifications : [])
    .slice(0, 20)
    .map((c: any, idx: number) => ({
      id: clampStr(c?.id || `cert_${idx + 1}`, 40),
      name: clampStr(c?.name || '', 160),
      issuer: clampStr(c?.issuer || '', 140),
      year: clampStr(c?.year || '', 30),
    }))
    .filter((c: any) => c.name);

  const projects = (Array.isArray(raw?.projects) ? raw.projects : [])
    .slice(0, 15)
    .map((p: any, idx: number) => ({
      id: clampStr(p?.id || `proj_${idx + 1}`, 40),
      name: clampStr(p?.name || '', 140),
      role: clampStr(p?.role || '', 100),
      period: clampStr(p?.period || '', 60),
      description: clampStr(p?.description || '', 500),
      link: clampStr(p?.link || '', 240),
    }))
    .filter((p: any) => p.name || p.description);

  return {
    fullName: clampStr(raw?.fullName || '', 120),
    headline: clampStr(raw?.headline || '', 220),
    email: clampStr(raw?.email || '', 200),
    phone: clampStr(raw?.phone || '', 60),
    location: clampStr(raw?.location || '', 160),
    linkedin: clampStr(raw?.linkedin || '', 240),
    summary: clampStr(raw?.summary || '', 3000),
    experiences,
    education,
    skills: cleanStrList(raw?.skills, 40),
    softSkills: cleanStrList(raw?.softSkills, 25),
    languages: cleanStrList(raw?.languages, 15),
    certifications,
    projects,
    otherInfo: clampStr(raw?.otherInfo || '', 2000),
  };
}

export function hasSubstantiveCvContent(cv: ParsedCvPayload): boolean {
  let signals = 0;
  if (cv.fullName.trim().length >= 2) signals++;
  if (cv.email.trim().length >= 5 || cv.phone.trim().length >= 6) signals++;
  if (cv.headline.trim().length >= 3) signals++;
  if (cv.summary.trim().length >= 15) signals++;
  if (cv.experiences.length > 0) signals += 2;
  if (cv.education.length > 0) signals += 1;
  if (cv.skills.length > 0) signals += 1;
  if (cv.languages.length > 0) signals += 1;
  if (cv.certifications.length > 0 || cv.projects.length > 0) signals += 1;
  return signals >= 2;
}

export function buildExtractionReport(params: {
  fileName: string;
  format: 'pdf' | 'docx' | 'doc' | 'txt' | 'image';
  sizeBytes: number;
  extractedChars: number;
  method: CvExtractionReport['extractionMethod'];
  parsed: ParsedCvPayload;
  warnings?: string[];
}): CvExtractionReport {
  const { parsed } = params;
  return {
    fileName: params.fileName,
    detectedFormat: params.format,
    sizeBytes: params.sizeBytes,
    extractedChars: params.extractedChars,
    extractionMethod: params.method,
    sectionsDetected: {
      identity: Boolean(parsed.fullName),
      contact: Boolean(parsed.email || parsed.phone || parsed.location || parsed.linkedin),
      summary: Boolean(parsed.summary),
      experiencesCount: parsed.experiences.length,
      educationCount: parsed.education.length,
      skillsCount: parsed.skills.length,
      softSkillsCount: parsed.softSkills.length,
      languagesCount: parsed.languages.length,
      certificationsCount: parsed.certifications.length,
      projectsCount: parsed.projects.length,
      otherInfo: Boolean(parsed.otherInfo),
    },
    warnings: params.warnings || [],
  };
}

async function callGeminiWithTimeout(
  ai: GoogleGenAI,
  params: { model: string; contents: any; config?: Record<string, any> },
  timeoutMs: number
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`AI request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  const mergedConfig: Record<string, any> = {
    ...(params.config || {}),
    abortSignal: controller.signal,
  };
  // Gemini 4 defaults to ThinkingLevel.HIGH (60-110s latency); use LOW for fast structured extraction
  if (params.model.startsWith('gemini-4-') && !mergedConfig.thinkingConfig) {
    mergedConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
  }

  try {
    return await Promise.race([
      ai.models.generateContent({
        model: params.model,
        contents: params.contents,
        config: mergedConfig,
      }),
      timeoutPromise,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Full real import pipeline for PDF, DOCX, DOC, TXT, and image (JPG, PNG, WEBP) files.
 * Never hangs past proxy timeouts and never reports fake success when content cannot be read.
 */
export async function processImportedCvFile(params: {
  fileName: string;
  mimeType?: string;
  base64Data: string;
  lang?: string;
  model: string;
  getAiClient?: () => GoogleGenAI;
}): Promise<{ cv: ParsedCvPayload; report: CvExtractionReport }> {
  const fr = isFr(params.lang);
  const validated = await validateAndExtractCvFile(params);
  const warnings: string[] = [];
  const integrityRule =
    'ABSOLUTE INTEGRITY RULE: Extract ONLY real information explicitly present in the uploaded CV document. NEVER invent, fabricate, or guess degrees, employers, dates, skills, certifications, or projects. Leave any absent field empty.';

  let parsed: ParsedCvPayload | null = null;
  let method: CvExtractionReport['extractionMethod'] = 'deterministic_parser';
  let aiAttemptedAndFailed = false;

  const cleanB64 = params.base64Data.includes(',')
    ? params.base64Data.slice(params.base64Data.indexOf(',') + 1)
    : params.base64Data;

  const hasRichLocalText =
    validated.extractedText.replace(/\s+/g, '').length >= 80;
  const requiresMultimodalOcr =
    validated.format === 'image' ||
    (validated.format === 'pdf' && !hasRichLocalText);

  // Attempt fast-first Gemini structured extraction with strict per-call timeouts
  // Primary: gemini-3.1-flash-lite (2-5s latency); Fallback: params.model (gemini-4-hydrogen LOW)
  if (params.getAiClient) {
    try {
      const ai = params.getAiClient();
      const modelOrder = Array.from(
        new Set([FAST_AI_MODEL, params.model || FALLBACK_AI_MODEL].filter(Boolean))
      );

      const callFastWithFallback = async (
        contents: any,
        config: Record<string, any>,
        primaryTimeoutMs: number,
        fallbackTimeoutMs: number
      ) => {
        let lastErr: unknown = null;
        for (let i = 0; i < modelOrder.length; i++) {
          const modelName = modelOrder[i];
          const timeoutMs = i === 0 ? primaryTimeoutMs : fallbackTimeoutMs;
          try {
            return await callGeminiWithTimeout(
              ai,
              { model: modelName, contents, config },
              timeoutMs
            );
          } catch (err) {
            lastErr = err;
          }
        }
        throw lastErr instanceof Error ? lastErr : new Error('AI extraction unavailable');
      };

      if (requiresMultimodalOcr) {
        const inlineMime =
          validated.format === 'image'
            ? validated.imageMime || 'image/jpeg'
            : 'application/pdf';
        const response = await callFastWithFallback(
          {
            parts: [
              {
                inlineData: {
                  mimeType: inlineMime,
                  data: cleanB64,
                },
              },
              {
                text:
                  validated.format === 'image'
                    ? 'Perform accurate OCR and extract ALL structured CV information faithfully from this resume image/photo: fullName, headline, email, phone, location, linkedin, summary, experiences, education, technical skills, personal softSkills, languages, certifications, projects, and otherInfo. Preserve the original language and exact facts. Do NOT invent missing fields.'
                    : 'Perform accurate document reading (including OCR if pages are scanned images) and extract ALL structured CV information faithfully from this PDF resume: fullName, headline, email, phone, location, linkedin, summary, experiences, education, technical skills, personal softSkills, languages, certifications, projects, and otherInfo. Preserve the original language and exact facts. Do NOT invent missing fields.',
              },
            ],
          },
          {
            systemInstruction: integrityRule,
            responseMimeType: 'application/json',
            responseSchema: EXPANDED_CV_PARSE_SCHEMA,
          },
          22_000,
          16_000
        );
        const rawJson = parseJsonSafe<any>(response.text);
        if (rawJson) {
          parsed = normalizeParsedCv(rawJson);
          method = validated.format === 'image' ? 'gemini_image_ocr' : 'gemini_pdf_multimodal';
        }
      } else {
        const response = await callFastWithFallback(
          `Extract ALL structured CV information faithfully from this extracted document text: fullName, headline, email, phone, location, linkedin, summary, experiences, education, technical skills, personal softSkills, languages, certifications, projects, and otherInfo. Preserve the original language and exact facts without inventing anything.\n\nDOCUMENT TEXT:\n${validated.extractedText.slice(0, 32000)}`,
          {
            systemInstruction: integrityRule,
            responseMimeType: 'application/json',
            responseSchema: EXPANDED_CV_PARSE_SCHEMA,
          },
          15_000,
          12_000
        );
        const rawJson = parseJsonSafe<any>(response.text);
        if (rawJson) {
          parsed = normalizeParsedCv(rawJson);
          method = 'gemini_structured';
        }
      }
    } catch {
      aiAttemptedAndFailed = true;
      if (!requiresMultimodalOcr) {
        warnings.push(
          fr
            ? 'Service IA temporairement surchargé — analyse structurée locale appliquée directement sur le texte réel extrait.'
            : 'AI service temporarily busy — local structured parser applied directly to the real extracted text.'
        );
      }
    }
  }

  // Fallback to deterministic parser on real extracted text if AI failed or returned incomplete data
  if (!parsed || !hasSubstantiveCvContent(parsed)) {
    if (validated.extractedText && validated.extractedText.replace(/\s+/g, '').length >= 25) {
      parsed = parseCvTextDeterministically(validated.extractedText);
      method = 'deterministic_parser';
    }
  }

  if (!parsed || !hasSubstantiveCvContent(parsed)) {
    if (requiresMultimodalOcr && aiAttemptedAndFailed) {
      throw new CvImportValidationError(
        'OCR_SERVICE_BUSY',
        fr
          ? 'Le moteur OCR (lecture photo/PDF scanné) est momentanément surchargé. Réessayez dans quelques secondes ou importez votre CV en PDF texte, DOCX ou TXT.'
          : 'The OCR engine (photo/scanned PDF reader) is momentarily busy. Please retry in a few seconds or upload a text-based PDF, DOCX, or TXT file.',
        503
      );
    }
    throw new CvImportValidationError(
      'UNREADABLE_CONTENT',
      fr
        ? 'Impossible d’extraire des informations exploitables de ce fichier (image floue, document protégé ou contenu non reconnu comme CV). Vérifiez le document et réessayez.'
        : 'Could not extract readable CV information from this file (blurry image, password-protected file, or content not recognized as a resume). Please check the file and retry.',
      422
    );
  }

  const report = buildExtractionReport({
    fileName: params.fileName || `cv.${validated.format}`,
    format: validated.format,
    sizeBytes: validated.sizeBytes,
    extractedChars:
      validated.extractedText.length ||
      JSON.stringify(parsed).length,
    method,
    parsed,
    warnings,
  });

  return { cv: parsed, report };
}

/**
 * Deterministic + AI Job Offer vs CV ATS Comparison (strictly factual, zero fabrication).
 */
export async function analyzeCvAgainstOffer(params: {
  cv: Record<string, any>;
  offerText: string;
  lang?: string;
  model: string;
  getAiClient?: () => GoogleGenAI;
}): Promise<{
  atsScore: number;
  matchingSkills: string[];
  missingSkills: string[];
  importantAtsKeywords: string[];
  relevantExperiences: Array<{ role: string; company: string; reason: string }>;
  improvements: string[];
  integrityNote: string;
}> {
  const fr = isFr(params.lang);
  const offerText = clampStr(params.offerText || '', 12000);
  const cv = params.cv || {};

  // Try Gemini analysis first for rich semantic ATS matching (with fallback model on transient 503/429)
  if (params.getAiClient) {
    try {
      const ai = params.getAiClient();
      const outputLang = fr ? 'French' : 'English';
      const promptContents = `Compare this candidate's real CV against the target job offer in ${outputLang}.
STRICT INTEGRITY RULE: NEVER invent or suggest adding skills, degrees, certifications, or experiences the candidate does not possess. Clearly distinguish matching skills already in the CV from missing skills required by the job offer.

CANDIDATE CV:
${JSON.stringify(cv)}

TARGET JOB OFFER:
${offerText}`;
      const reqConfig = {
        responseMimeType: 'application/json' as const,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            atsScore: { type: Type.INTEGER },
            matchingSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
            missingSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
            importantAtsKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
            relevantExperiences: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  role: { type: Type.STRING },
                  company: { type: Type.STRING },
                  reason: { type: Type.STRING },
                },
                required: ['role', 'company', 'reason'],
              },
            },
            improvements: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: [
            'atsScore',
            'matchingSkills',
            'missingSkills',
            'importantAtsKeywords',
            'relevantExperiences',
            'improvements',
          ],
        },
      };
      let response;
      try {
        response = await callGeminiWithTimeout(
          ai,
          { model: FAST_AI_MODEL, contents: promptContents, config: reqConfig },
          15_000
        );
      } catch {
        response = await callGeminiWithTimeout(
          ai,
          { model: params.model, contents: promptContents, config: reqConfig },
          14_000
        );
      }
      const parsed = parseJsonSafe<any>(response.text);
      if (parsed && typeof parsed.atsScore === 'number') {
        return {
          atsScore: Math.min(100, Math.max(0, Math.round(parsed.atsScore))),
          matchingSkills: (parsed.matchingSkills || []).slice(0, 20),
          missingSkills: (parsed.missingSkills || []).slice(0, 20),
          importantAtsKeywords: (parsed.importantAtsKeywords || []).slice(0, 20),
          relevantExperiences: (parsed.relevantExperiences || []).slice(0, 8),
          improvements: (parsed.improvements || []).slice(0, 10),
          integrityNote: fr
            ? 'Analyse strictement fidèle à votre parcours réel : aucune compétence, diplôme ou expérience n’a été inventé.'
            : 'Analysis strictly faithful to your real background: no skills, degrees, or experiences were fabricated.',
        };
      }
    } catch {
      // Fall back cleanly to deterministic ATS analyzer below
    }
  }

  // Deterministic ATS comparison fallback
  const normalize = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

  const cvText = normalize(
    [
      cv.headline,
      cv.summary,
      ...(Array.isArray(cv.skills) ? cv.skills : []),
      ...(Array.isArray(cv.softSkills) ? cv.softSkills : []),
      ...(Array.isArray(cv.languages) ? cv.languages : []),
      ...(Array.isArray(cv.experiences)
        ? cv.experiences.flatMap((e: any) => [e.role, e.company, ...(e.highlights || [])])
        : []),
    ].join(' ')
  );
  const normOffer = normalize(offerText);

  const cvSkills: string[] = [
    ...(Array.isArray(cv.skills) ? cv.skills : []),
    ...(Array.isArray(cv.softSkills) ? cv.softSkills : []),
  ]
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  const matchingSkills = cvSkills.filter((sk) => normOffer.includes(normalize(sk)));

  // Extract candidate keywords from offer (capitalized tech/domain terms + common multi-sector terms)
  const stopWords = new Set([
    'avec', 'pour', 'dans', 'vous', 'nous', 'votre', 'notre', 'sont', 'être', 'avoir',
    'plus', 'tout', 'tous', 'cette', 'pour', 'chez', 'poste', 'emploi', 'travail', 'équipe',
    'with', 'from', 'that', 'this', 'your', 'have', 'will', 'work', 'team', 'role', 'about',
    'experience', 'years', 'looking', 'strong', 'skills', 'ability', 'including', 'their',
  ]);
  const offerTokens = Array.from(
    new Set(
      (offerText.match(/[A-Za-zÀ-ÿ0-9+#.]{3,}/g) || [])
        .map((t) => t.replace(/^\.+|\.+$/g, ''))
        .filter((t) => t.length >= 3 && !stopWords.has(normalize(t)))
    )
  ).slice(0, 45);

  const importantAtsKeywords = offerTokens.slice(0, 15);
  const missingSkills = offerTokens
    .filter((tok) => !cvText.includes(normalize(tok)))
    .slice(0, 12);

  const relevantExperiences = (Array.isArray(cv.experiences) ? cv.experiences : [])
    .map((exp: any) => {
      const expText = normalize(`${exp.role} ${exp.company} ${(exp.highlights || []).join(' ')}`);
      const overlap = offerTokens.filter((t) => expText.includes(normalize(t)));
      return {
        role: String(exp.role || ''),
        company: String(exp.company || ''),
        hits: overlap.length,
        reason:
          overlap.length > 0
            ? fr
              ? `Mots-clés alignés : ${overlap.slice(0, 5).join(', ')}`
              : `Aligned keywords: ${overlap.slice(0, 5).join(', ')}`
            : '',
      };
    })
    .filter((e: any) => e.hits > 0)
    .sort((a: any, b: any) => b.hits - a.hits)
    .slice(0, 5)
    .map(({ role, company, reason }: any) => ({ role, company, reason }));

  const keywordRatio =
    importantAtsKeywords.length > 0
      ? importantAtsKeywords.filter((k) => cvText.includes(normalize(k))).length /
        importantAtsKeywords.length
      : 0.5;
  const atsScore = Math.min(98, Math.max(25, Math.round(35 + keywordRatio * 60)));

  const improvements: string[] = [];
  if (matchingSkills.length > 0) {
    improvements.push(
      fr
        ? `Placez en haut de la section Compétences vos atouts déjà validés pour cette offre : ${matchingSkills.slice(0, 5).join(', ')}.`
        : `Highlight your verified matching skills near the top of your Skills section: ${matchingSkills.slice(0, 5).join(', ')}.`
    );
  }
  if (missingSkills.length > 0) {
    improvements.push(
      fr
        ? `Mots-clés présents dans l’offre mais absents de votre CV : ${missingSkills.slice(0, 5).join(', ')}. Ajoutez uniquement ceux que vous maîtrisez réellement.`
        : `Keywords present in the offer but missing from your CV: ${missingSkills.slice(0, 5).join(', ')}. Add only those you genuinely possess.`
    );
  }
  if (!cv.summary || String(cv.summary).trim().length < 40) {
    improvements.push(
      fr
        ? 'Rédigez une synthèse professionnelle concise (3 à 4 lignes) orientée vers le titre de poste visé.'
        : 'Add a concise 3–4 line professional summary aligned with the target role.'
    );
  }

  return {
    atsScore,
    matchingSkills: matchingSkills.slice(0, 15),
    missingSkills,
    importantAtsKeywords,
    relevantExperiences,
    improvements,
    integrityNote: fr
      ? 'Analyse strictement fidèle à votre parcours réel : aucune compétence, diplôme ou expérience n’a été inventé.'
      : 'Analysis strictly faithful to your real background: no skills, degrees, or experiences were fabricated.',
  };
}
