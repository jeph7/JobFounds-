import type {
  CvCertification,
  CvDocument,
  CvEducation,
  CvExperience,
  CvProject,
  Lang,
} from '../types';
import type { CvExtractionReportClient } from './api';
import { extractTextFromOle2WordDoc } from './ole2DocParser';

export type DetectedCvFormat = 'pdf' | 'docx' | 'doc' | 'txt' | 'image';

export interface ParsedCvStructure {
  fullName: string;
  headline: string;
  email: string;
  phone: string;
  location: string;
  linkedin: string;
  summary: string;
  experiences: CvExperience[];
  education: CvEducation[];
  skills: string[];
  softSkills: string[];
  languages: string[];
  certifications: CvCertification[];
  projects: CvProject[];
  otherInfo: string;
}

export interface FileParseResult {
  fileName: string;
  format: DetectedCvFormat;
  mimeType: string;
  sizeBytes: number;
  pageCount?: number;
  rawText: string;
  structuredCv: ParsedCvStructure;
  needsOcr: boolean;
  extractionSource:
    | 'pdfjs_local'
    | 'mammoth_docx_local'
    | 'ole2_doc_local'
    | 'legacy_doc_local'
    | 'txt_local'
    | 'tesseract_ocr_local'
    | 'image_ocr_required';
  warnings: string[];
}

export class FileParseError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'FileParseError';
    this.code = code;
  }
}

export const MAX_CV_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export const SUPPORTED_CV_EXTENSIONS = [
  '.pdf',
  '.doc',
  '.docx',
  '.txt',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
] as const;

export const SUPPORTED_CV_MIMES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

function isFr(lang?: Lang | string): boolean {
  return String(lang || 'fr').toLowerCase().startsWith('fr');
}

function clamp(str: unknown, maxLen: number): string {
  return String(str ?? '')
    .replace(/\u0000/g, '')
    .trim()
    .slice(0, maxLen);
}

function bytesToAscii(bytes: Uint8Array, start: number, end: number): string {
  const slice = bytes.subarray(start, Math.min(end, bytes.length));
  let out = '';
  for (let i = 0; i < slice.length; i++) {
    out += String.fromCharCode(slice[i]);
  }
  return out;
}

function decodeUtf8OrLatin1(bytes: Uint8Array): string {
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (!utf8.includes('\uFFFD')) {
    return utf8.replace(/^\uFEFF/, '');
  }
  try {
    return new TextDecoder('windows-1252').decode(bytes);
  } catch {
    return new TextDecoder('iso-8859-1').decode(bytes);
  }
}

/**
 * Detects file format from filename, MIME type, AND binary magic bytes.
 * Seamlessly handles misnamed files (e.g., .doc that is actually a .docx ZIP archive)
 * and mobile uploads without extensions.
 */
export function detectFileFormat(
  fileName: string,
  mimeType: string,
  bytes: Uint8Array,
  lang?: Lang | string
): { format: DetectedCvFormat; resolvedMime: string } {
  const fr = isFr(lang);
  const lower = (fileName || '').toLowerCase();
  const mime = (mimeType || '').toLowerCase();

  const headerAscii = bytesToAscii(bytes, 0, 1024);
  const sigIsPdf = headerAscii.includes('%PDF-');
  const sigIsZip =
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04;
  const sigIsOle2 =
    bytes.length >= 4 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0;
  const sigIsRtf = headerAscii.trimStart().startsWith('{\\rtf');
  const sigIsPng =
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47;
  const sigIsJpeg =
    bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const sigIsWebp =
    bytes.length >= 12 &&
    bytesToAscii(bytes, 0, 4) === 'RIFF' &&
    bytesToAscii(bytes, 8, 12) === 'WEBP';

  let format: DetectedCvFormat | null = null;
  let resolvedMime = mime;

  if (lower.endsWith('.pdf') || mime === 'application/pdf') {
    format = 'pdf';
    resolvedMime = 'application/pdf';
  } else if (
    lower.endsWith('.docx') ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    format = 'docx';
    resolvedMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  } else if (lower.endsWith('.doc') || mime === 'application/msword') {
    format = 'doc';
    resolvedMime = 'application/msword';
  } else if (lower.endsWith('.txt') || mime === 'text/plain') {
    format = 'txt';
    resolvedMime = 'text/plain';
  } else if (lower.endsWith('.png') || mime === 'image/png') {
    format = 'image';
    resolvedMime = 'image/png';
  } else if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || mime === 'image/jpeg' || mime === 'image/jpg') {
    format = 'image';
    resolvedMime = 'image/jpeg';
  } else if (lower.endsWith('.webp') || mime === 'image/webp') {
    format = 'image';
    resolvedMime = 'image/webp';
  }

  // Fallback to binary signature detection when extension/MIME is missing or generic
  if (!format) {
    if (sigIsPdf) {
      format = 'pdf';
      resolvedMime = 'application/pdf';
    } else if (sigIsPng) {
      format = 'image';
      resolvedMime = 'image/png';
    } else if (sigIsJpeg) {
      format = 'image';
      resolvedMime = 'image/jpeg';
    } else if (sigIsWebp) {
      format = 'image';
      resolvedMime = 'image/webp';
    } else if (sigIsZip) {
      format = 'docx';
      resolvedMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    } else if (sigIsOle2 || sigIsRtf) {
      format = 'doc';
      resolvedMime = 'application/msword';
    }
  }

  // Handle misnamed files seamlessly
  if (format === 'doc' && sigIsZip) {
    format = 'docx';
    resolvedMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  } else if (format === 'docx' && (sigIsOle2 || sigIsRtf)) {
    format = 'doc';
    resolvedMime = 'application/msword';
  } else if (format === 'image') {
    if (sigIsPng) resolvedMime = 'image/png';
    else if (sigIsWebp) resolvedMime = 'image/webp';
    else if (sigIsJpeg) resolvedMime = 'image/jpeg';
    else {
      throw new FileParseError(
        'CORRUPTED_IMAGE',
        fr
          ? 'Ce fichier image semble corrompu ou invalide. Importez une photo nette JPG, PNG ou WEBP de votre CV.'
          : 'This image file appears corrupted or invalid. Please upload a valid JPG, PNG, or WEBP photo of your CV.'
      );
    }
  }

  if (!format) {
    throw new FileParseError(
      'UNSUPPORTED_FORMAT',
      fr
        ? `Format non pris en charge (« ${fileName} »). Importez un fichier PDF, DOC, DOCX, TXT ou image (JPG, PNG, WEBP).`
        : `Unsupported format ("${fileName}"). Upload a PDF, DOC, DOCX, TXT, or image (JPG, PNG, WEBP) file.`
    );
  }

  if (format === 'pdf' && !sigIsPdf) {
    throw new FileParseError(
      'CORRUPTED_PDF',
      fr
        ? 'Ce fichier PDF semble corrompu ou invalide (signature %PDF manquante). Vérifiez le fichier ou exportez-le à nouveau.'
        : 'This PDF file appears corrupted or invalid (missing %PDF header). Please re-export the file.'
    );
  }

  if (format === 'docx' && !sigIsZip) {
    throw new FileParseError(
      'CORRUPTED_DOCX',
      fr
        ? 'Ce fichier DOCX est corrompu ou n’est pas un document Word valide. Essayez de le ré-enregistrer en .docx ou .pdf.'
        : 'This DOCX file is corrupted or not a valid Word document. Please re-save it as .docx or .pdf.'
    );
  }

  return { format, resolvedMime };
}

/**
 * Reconstructs clean reading-order text lines from PDF.js TextContent items
 * using visual Y/X coordinates (handles Word, Canva, Google Docs, and multi-column layouts).
 */
interface PdfPositionedRun {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
  hasEOL: boolean;
}

function reconstructSingleColumnLines(runs: PdfPositionedRun[]): string[] {
  if (runs.length === 0) return [];

  const yTolerance = 3.5;
  const lineBuckets: Array<{ y: number; runs: PdfPositionedRun[] }> = [];

  for (const run of runs) {
    let bucket = lineBuckets.find((b) => Math.abs(b.y - run.y) <= yTolerance);
    if (!bucket) {
      bucket = { y: run.y, runs: [] };
      lineBuckets.push(bucket);
    }
    bucket.runs.push(run);
  }

  lineBuckets.sort((a, b) => b.y - a.y);

  const outputLines: string[] = [];
  for (const bucket of lineBuckets) {
    bucket.runs.sort((a, b) => a.x - b.x);
    let line = '';
    let prevEnd = -Infinity;
    for (const run of bucket.runs) {
      const piece = run.str;
      if (!piece) continue;
      if (line.length > 0 && prevEnd > -Infinity) {
        const gap = run.x - prevEnd;
        if (gap > 2.5 && !line.endsWith(' ') && !piece.startsWith(' ')) {
          line += gap > 28 ? '  ' : ' ';
        }
      }
      line += piece;
      prevEnd = run.x + Math.max(run.width, piece.length * 3.5);
    }
    const cleaned = line.replace(/[ \t]{2,}/g, ' ').trim();
    if (cleaned) outputLines.push(cleaned);
  }

  return outputLines;
}

function countDistinctYRows(runs: PdfPositionedRun[], tolerance = 4.5): number {
  const ys: number[] = [];
  for (const r of runs) {
    if (!ys.some((y) => Math.abs(y - r.y) <= tolerance)) {
      ys.push(r.y);
    }
  }
  return ys.length;
}

function maxTopFontSize(runs: PdfPositionedRun[]): number {
  if (runs.length === 0) return 0;
  let maxY = -Infinity;
  let minY = Infinity;
  for (const r of runs) {
    if (r.y > maxY) maxY = r.y;
    if (r.y < minY) minY = r.y;
  }
  const topCutoff = maxY - Math.max(80, (maxY - minY) * 0.28);
  let best = 0;
  for (const r of runs) {
    if (r.y >= topCutoff && r.str.trim().length >= 2 && r.fontSize > best) {
      best = r.fontSize;
    }
  }
  return best;
}

/**
 * Reconstructs clean reading-order lines from PDF.js text items, including
 * automatic spatial 2-column gutter detection for Canva / creative multi-column CVs.
 */
function reconstructPdfPageLines(items: any[]): string {
  const runs: PdfPositionedRun[] = [];
  for (const item of items) {
    if (!item || typeof item.str !== 'string') continue;
    const text = item.str.replace(/\u0000/g, '');
    if (!text.trim() && !item.hasEOL) continue;
    const tx = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
    const fontSize = Math.max(
      Math.hypot(Number(tx[0]) || 0, Number(tx[1]) || 0),
      Math.abs(Number(tx[3]) || 0),
      Number(item.height) || 0,
      8
    );
    const estWidth = Math.max(Number(item.width) || 0, text.trim().length * (fontSize * 0.48));
    runs.push({
      str: text,
      x: Number(tx[4]) || 0,
      y: Number(tx[5]) || 0,
      width: estWidth,
      fontSize,
      hasEOL: Boolean(item.hasEOL),
    });
  }

  if (runs.length === 0) return '';

  // Detect spatial 2-column layout (e.g. Canva 30/70, 35/65, 40/60, 50/50, 65/35)
  if (runs.length >= 10) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const r of runs) {
      if (r.x < minX) minX = r.x;
      if (r.x + r.width > maxX) maxX = r.x + r.width;
      if (r.y < minY) minY = r.y;
      if (r.y > maxY) maxY = r.y;
    }

    const pageWidth = maxX - minX;
    const pageHeight = maxY - minY;

    if (pageWidth >= 220 && pageHeight >= 100) {
      let bestSplit: {
        splitX: number;
        gap: number;
        bannerCutY: number;
        leftRuns: PdfPositionedRun[];
        rightRuns: PdfPositionedRun[];
        bannerRuns: PdfPositionedRun[];
      } | null = null;

      const scanStart = minX + pageWidth * 0.24;
      const scanEnd = minX + pageWidth * 0.76;

      for (let splitX = scanStart; splitX <= scanEnd; splitX += 4) {
        const crossing: PdfPositionedRun[] = [];
        for (const r of runs) {
          const endX = r.x + r.width;
          if (r.x < splitX - 3 && endX > splitX + 3) {
            crossing.push(r);
          }
        }

        // Allow crossing runs ONLY if they sit in a top full-width banner (top 28% of page)
        const bannerZoneY = maxY - pageHeight * 0.28;
        const bodyCrossing = crossing.filter((r) => r.y < bannerZoneY);
        if (bodyCrossing.length > Math.max(1, Math.floor(runs.length * 0.04))) {
          continue;
        }

        const bannerCutY =
          crossing.length > 0
            ? Math.min(...crossing.filter((r) => r.y >= bannerZoneY).map((r) => r.y)) - 3
            : maxY + 100;

        const bannerRuns: PdfPositionedRun[] = [];
        const leftRuns: PdfPositionedRun[] = [];
        const rightRuns: PdfPositionedRun[] = [];

        for (const r of runs) {
          if (r.y >= bannerCutY) {
            bannerRuns.push(r);
          } else if (r.x + r.width <= splitX + 4) {
            leftRuns.push(r);
          } else if (r.x >= splitX - 4) {
            rightRuns.push(r);
          } else {
            // Rare stray body crossing run: assign by midpoint
            if (r.x + r.width / 2 < splitX) leftRuns.push(r);
            else rightRuns.push(r);
          }
        }

        if (leftRuns.length < 3 || rightRuns.length < 3) continue;

        const leftRows = countDistinctYRows(leftRuns);
        const rightRows = countDistinctYRows(rightRuns);
        if (leftRows < 3 || rightRows < 3) continue;

        // Verify genuine vertical Y overlap between left & right columns (rules out indented single-column lists)
        const leftMinY = Math.min(...leftRuns.map((r) => r.y));
        const leftMaxY = Math.max(...leftRuns.map((r) => r.y));
        const rightMinY = Math.min(...rightRuns.map((r) => r.y));
        const rightMaxY = Math.max(...rightRuns.map((r) => r.y));
        const overlapTop = Math.min(leftMaxY, rightMaxY);
        const overlapBottom = Math.max(leftMinY, rightMinY);
        if (overlapTop - overlapBottom < Math.min(pageHeight * 0.22, 60)) continue;

        // Measure true visual horizontal gutter width between left max-end and right min-start
        const maxLeftEnd = Math.max(...leftRuns.map((r) => r.x + r.width));
        const minRightX = Math.min(...rightRuns.map((r) => r.x));
        const gap = minRightX - maxLeftEnd;
        if (gap < 8) continue;

        if (!bestSplit || gap > bestSplit.gap) {
          bestSplit = { splitX, gap, bannerCutY, leftRuns, rightRuns, bannerRuns };
        }
      }

      if (bestSplit) {
        const blocks: string[] = [];
        if (bestSplit.bannerRuns.length > 0) {
          const bannerText = reconstructSingleColumnLines(bestSplit.bannerRuns).join('\n');
          if (bannerText) blocks.push(bannerText);
        }

        const leftText = reconstructSingleColumnLines(bestSplit.leftRuns).join('\n');
        const rightText = reconstructSingleColumnLines(bestSplit.rightRuns).join('\n');

        // Put the column carrying the candidate's main header (larger top font) FIRST when there is no full-width banner
        const leftTopFont = maxTopFontSize(bestSplit.leftRuns);
        const rightTopFont = maxTopFontSize(bestSplit.rightRuns);
        const rightHasIdentityHeader =
          bestSplit.bannerRuns.length === 0 && rightTopFont > leftTopFont + 1.5;

        if (rightHasIdentityHeader) {
          if (rightText) blocks.push(rightText);
          if (leftText) blocks.push(leftText);
        } else {
          if (leftText) blocks.push(leftText);
          if (rightText) blocks.push(rightText);
        }

        return blocks.join('\n\n');
      }
    }
  }

  return reconstructSingleColumnLines(runs).join('\n');
}

let pdfWorkerConfigured = false;

/**
 * Extracts text from a PDF file using official Mozilla `pdfjs-dist`.
 */
export async function extractTextFromPdfArrayBuffer(
  arrayBuffer: ArrayBuffer,
  lang?: Lang | string
): Promise<{ text: string; pageCount: number }> {
  const fr = isFr(lang);
  const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');

  if (!pdfWorkerConfigured && typeof window !== 'undefined') {
    try {
      const workerMod = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
      if (workerMod?.default) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
      }
    } catch {
      // Fallback: pdfjs-dist will gracefully run its fake worker on the main thread
    }
    pdfWorkerConfigured = true;
  }

  // Copy bytes so PDF.js worker transfer cannot detach caller's buffer
  const dataCopy = new Uint8Array(arrayBuffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({
    data: dataCopy,
    useSystemFonts: true,
    useWorkerFetch: false,
  });

  let pdfDoc: any = null;
  try {
    pdfDoc = await loadingTask.promise;
    const totalPages = Math.min(Number(pdfDoc.numPages) || 0, 20);
    const pageTexts: string[] = [];

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      try {
        const content = await page.getTextContent();
        const pageStr = reconstructPdfPageLines(content?.items || []);
        if (pageStr) pageTexts.push(pageStr);
      } finally {
        page.cleanup?.();
      }
    }

    const combined = pageTexts
      .join('\n\n')
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    return { text: combined, pageCount: totalPages };
  } catch (err: any) {
    if (err?.name === 'PasswordException') {
      throw new FileParseError(
        'ENCRYPTED_PDF',
        fr
          ? 'Ce PDF est protégé par un mot de passe. Exportez une copie non protégée ou collez le contenu de votre CV à droite.'
          : 'This PDF is password-protected. Please export an unlocked copy or paste your CV text on the right.'
      );
    }
    throw new FileParseError(
      'PDF_READ_ERROR',
      fr
        ? 'Impossible de lire la structure de ce fichier PDF. Vérifiez qu’il n’est pas corrompu ou ré-exportez-le.'
        : 'Unable to read this PDF file structure. Please verify it is not corrupted or re-export it.'
    );
  } finally {
    if (pdfDoc) {
      await pdfDoc.destroy?.().catch(() => {});
    }
  }
}

/**
 * Extracts text from a `.docx` file using `mammoth` (`mammoth.browser.js` in browser).
 */
export async function extractTextFromDocxArrayBuffer(
  arrayBuffer: ArrayBuffer,
  lang?: Lang | string
): Promise<string> {
  const fr = isFr(lang);
  try {
    const mammothMod: any = await import('mammoth');
    const mammoth = mammothMod?.default?.extractRawText ? mammothMod.default : mammothMod;
    const nodeBufferCtor = typeof window === 'undefined' ? (globalThis as any).Buffer : undefined;
    const mammothInput = nodeBufferCtor
      ? { buffer: nodeBufferCtor.from(new Uint8Array(arrayBuffer)) }
      : { arrayBuffer: arrayBuffer.slice(0) };
    const result = await mammoth.extractRawText(mammothInput);
    const text = String(result?.value || '')
      .replace(/\r\n/g, '\n')
      .replace(/\u0000/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (text.replace(/\s+/g, '').length < 25) {
      throw new FileParseError(
        'UNREADABLE_DOCX',
        fr
          ? 'Le document DOCX ne contient pas suffisamment de texte lisible (il est peut-être vide ou composé uniquement d’images).'
          : 'The DOCX file does not contain enough readable text (it may be empty or image-only).'
      );
    }
    return text;
  } catch (err) {
    if (err instanceof FileParseError) throw err;
    throw new FileParseError(
      'CORRUPTED_DOCX',
      fr
        ? 'Impossible de lire ce fichier DOCX (fichier endommagé ou protégé par mot de passe).'
        : 'Could not read this DOCX file (file may be damaged or password-protected).'
    );
  }
}

function stripRtfToText(raw: string): string {
  const cleaned = raw
    .replace(/\{\\\*[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, ' ')
    .replace(
      /\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object|header[lrf]?|footer[lrf]?|listtable|listoverridetable)[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/gi,
      ' '
    );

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
 * Extracts text from legacy `.doc` files (RTF, Word XML/HTML, OLE2 Word 97-2003 binary, or plain text).
 */
export function extractTextFromLegacyDocBytes(bytes: Uint8Array, lang?: Lang | string): string {
  const fr = isFr(lang);
  const headAscii = bytesToAscii(bytes, 0, 64);

  if (headAscii.trimStart().startsWith('{\\rtf')) {
    const rawRtf = decodeUtf8OrLatin1(bytes);
    const rtfText = stripRtfToText(rawRtf);
    if (rtfText.replace(/\s+/g, '').length >= 25) return rtfText;
  }

  if (headAscii.includes('<?xml') || /<html/i.test(headAscii)) {
    const htmlText = decodeUtf8OrLatin1(bytes)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, '\n')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (htmlText.replace(/\s+/g, '').length >= 25) return htmlText;
  }

  const isOle2 =
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0;

  if (!isOle2) {
    let nullBytes = 0;
    const sampleLen = Math.min(bytes.length, 2048);
    for (let i = 0; i < sampleLen; i++) {
      if (bytes[i] === 0) nullBytes++;
    }
    if (sampleLen > 0 && nullBytes / sampleLen < 0.05) {
      const txt = decodeUtf8OrLatin1(bytes).replace(/\r\n/g, '\n').trim();
      if (txt.replace(/\s+/g, '').length >= 25) return txt;
    }
    throw new FileParseError(
      'UNREADABLE_DOC',
      fr
        ? 'Impossible d’extraire un texte exploitable de ce fichier .doc. Enregistrez-le en .docx ou .pdf et réessayez.'
        : 'Could not extract readable text from this legacy .doc file. Please save as .docx or .pdf and retry.'
    );
  }

  // Proper MS-DOC (Word 97–2003 OLE2 CFBF + FIB + Piece Table Clx/PlcPcd) parser first
  const ole2Parsed = extractTextFromOle2WordDoc(bytes);
  if (ole2Parsed?.encrypted) {
    throw new FileParseError(
      'ENCRYPTED_DOC',
      fr
        ? 'Ce fichier .doc est protégé par un mot de passe. Exportez une copie non protégée ou enregistrez-le en .docx / .pdf.'
        : 'This .doc file is password-protected. Please export an unlocked copy or save it as .docx / .pdf.'
    );
  }
  if (ole2Parsed && ole2Parsed.text.replace(/\s+/g, '').length >= 25) {
    return ole2Parsed.text;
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

  const latinRuns: string[] = [];
  let current = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if ((b >= 32 && b <= 126) || (b >= 192 && b <= 255) || b === 9 || b === 10 || b === 13) {
      current += b === 13 ? '\n' : String.fromCharCode(b);
    } else {
      if (current.trim().length >= 4) latinRuns.push(current.trim());
      current = '';
    }
  }
  if (current.trim().length >= 4) latinRuns.push(current.trim());

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const utf16Runs: string[] = [];
  let uCurrent = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const code = view.getUint16(i, true);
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
      if (uCurrent.trim().length >= 4) utf16Runs.push(uCurrent.trim());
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
  const best =
    unicodeLines.join('\n').length > asciiLines.join('\n').length ? unicodeLines : asciiLines;

  const deduped: string[] = [];
  for (const line of best) {
    if (deduped[deduped.length - 1] !== line) deduped.push(line);
  }
  const result = deduped.join('\n').trim();
  if (result.replace(/\s+/g, '').length < 25) {
    throw new FileParseError(
      'UNREADABLE_DOC',
      fr
        ? 'Impossible d’extraire un texte exploitable de ce fichier .doc (ancien format Word corrompu, protégé ou image). Enregistrez-le en .docx ou .pdf et réessayez.'
        : 'Could not extract readable text from this legacy .doc file (corrupted, encrypted, or image-only). Please save as .docx or .pdf and retry.'
    );
  }
  return result;
}

/**
 * Extracts text from a `.txt` file while rejecting binary files disguised as `.txt`.
 */
export function extractTextFromPlainTxtBytes(bytes: Uint8Array, lang?: Lang | string): string {
  const fr = isFr(lang);
  let nullBytes = 0;
  const sampleLen = Math.min(bytes.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0) nullBytes++;
  }
  if (sampleLen > 0 && nullBytes / sampleLen > 0.1) {
    throw new FileParseError(
      'CORRUPTED_TXT',
      fr
        ? 'Ce fichier .txt contient des données binaires illisibles. Importez un fichier texte brut UTF-8, PDF ou DOCX.'
        : 'This .txt file contains unreadable binary data. Please upload a plain UTF-8 text, PDF, or DOCX file.'
    );
  }
  const text = decodeUtf8OrLatin1(bytes).replace(/\r\n/g, '\n').trim();
  if (text.replace(/\s+/g, '').length < 25) {
    throw new FileParseError(
      'EMPTY_TXT',
      fr
        ? 'Le fichier texte est trop court ou vide pour contenir un CV exploitable.'
        : 'The text file is too short or empty to contain a valid resume.'
    );
  }
  return text;
}

/**
 * Deterministic, strictly factual CV text-to-structure parser.
 * Extracts only real information present in the document; never fabricates data.
 */
export function parseCvTextToStructure(rawText: string): ParsedCvStructure {
  const text = (rawText || '').replace(/\r\n/g, '\n').trim();
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const phoneMatch = text.match(
    /(?:\+\d{1,3}[\s.-]?(?:\(0\)[\s.-]?)?(?:\(?\d{1,4}\)?[\s.-]?){2,6}\d{2,4}|\b0\d(?:[\s.-]?\d{2}){4}\b|\b\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b)/
  );
  const linkedinMatch = text.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[a-zA-Z0-9_-]+/i);

  let fullName = '';
  let headline = '';
  let location = '';
  const contactNoise = /@|linkedin\.com|https?:\/\/|\+?\d{6,}/i;
  const sectionHeaderRx =
    /^(profil|résumé|resume|summary|about|à propos|présentation|objectif|expériences?|experiences?|work experience|parcours|formations?|education|études|diplômes|compétences|skills|technical skills|soft skills|savoir-être|savoir-faire|langues?|languages?|certifications?|projets?|projects?|centres d'intérêt|autres|other|interests)/i;

  const locationRx =
    /(paris|lyon|marseille|toulouse|bordeaux|nantes|lille|montréal|montreal|québec|quebec|toronto|ottawa|vancouver|london|londres|bruxelles|genève|zurich|lausanne|berlin|madrid|barcelone|new york|miami|boston|san francisco|atlanta|port-au-prince|cap-haïtien|cap-haitien|pétion-ville|petion-ville|delmas|jacmel|les cayes|gonaïves|haïti|haiti|dakar|abidjan|casablanca|rabat|tunis|alger|douala|yaoundé|kinshasa|lomé|cotonou|bamako|santo domingo|canada|france|suisse|belgique|usa|united states|états-unis|uk|germany|remote|télétravail)/i;

  for (let i = 0; i < Math.min(lines.length, 8); i++) {
    const l = lines[i];
    if (sectionHeaderRx.test(l)) break;
    if (
      !fullName &&
      !contactNoise.test(l) &&
      !locationRx.test(l) &&
      l.length >= 3 &&
      l.length <= 65 &&
      l.split(/\s+/).length <= 5
    ) {
      fullName = l.replace(/^[^a-zA-ZÀ-ÿ]+/, '').trim();
      continue;
    }
    if (
      fullName &&
      !headline &&
      !contactNoise.test(l) &&
      !locationRx.test(l) &&
      l.length >= 4 &&
      l.length <= 130
    ) {
      headline = l;
      continue;
    }
    if (!location && locationRx.test(l)) {
      const parts = l
        .split(/[|·•]/)
        .map((p) => p.trim())
        .filter((p) => p && !contactNoise.test(p));
      const locCandidate = parts.find((p) => locationRx.test(p)) || parts[0];
      if (locCandidate) location = locCandidate.slice(0, 120);
    }
  }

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
  const collapseSpacedLetters = (s: string) =>
    /^(?:[A-Za-zÀ-ÿ]\s+){4,}[A-Za-zÀ-ÿ]$/.test(s.trim()) ? s.replace(/\s+/g, '') : s;

  const matchSectionHeading = (rawCandidate: string): SectionKey | null => {
    const collapsed = collapseSpacedLetters(rawCandidate);
    const cleanHead = stripAccents(
      collapsed
        .replace(/^[\d.\s•▪▸◆●○■□★☆✓✔➢➤\-–—*#|/\\]+/, '')
        .replace(/[:\-–—_•*#|]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    );
    if (cleanHead.length < 3 || cleanHead.length > 56) return null;

    if (
      /^(contacts?|coordonnees|infos?\s+personnelles?|informations?\s+personnelles?|details?\s+personnels?)$/i.test(
        cleanHead
      )
    ) {
      return 'header';
    }
    if (
      /^(profil(\s+professionnel)?|profile|resume(\s+professionnel)?|summary|synthese|objectif(\s+professionnel)?|about(\s+me)?|a\s+propos|presentation|professional\s+summary|career\s+objective|introduction)$/i.test(
        cleanHead
      )
    ) {
      return 'summary';
    }
    if (
      /^(mes\s+)?(experiences?(\s+professionnelles?|\s+de\s+travail|\s+et\s+stages?)?|work\s+experience|professional\s+experience|employment(\s+history)?|parcours(\s+professionnel)?|postes?\s+occupes?|carrieres?|stages?\s+et\s+experiences?)$/i.test(
        cleanHead
      )
    ) {
      return 'experiences';
    }
    if (
      /^(mes\s+)?(formations?(\s+et\s+diplomes?|\s+academiques?)?|education(\s+and\s+training)?|etudes(\s+superieures?)?|diplomes?(\s+et\s+formations?)?|parcours\s+academique|scolarite|academic\s+background)$/i.test(
        cleanHead
      )
    ) {
      return 'education';
    }
    if (
      /^(soft\s+skills|competences\s+personnelles|savoir[\s-]+etre|qualites(\s+personnelles)?|atouts|interpersonal\s+skills|personal\s+skills)$/i.test(
        cleanHead
      )
    ) {
      return 'softSkills';
    }
    if (
      /^(mes\s+)?(competences?(\s+techniques?|\s+cles?|\s+professionnelles?|\s+informatiques?|\s+et\s+outils?)?|skills(\s+&\s+tools)?|technical\s+skills|core\s+competencies|savoir[\s-]+faire|technologies|outils(\s+informatiques?)?|logiciels?|expertise|aptitudes?|domaines?\s+de\s+competences?)$/i.test(
        cleanHead
      )
    ) {
      return 'skills';
    }
    if (/^(langues?(\s+parlees?|\s+etrangeres?)?|languages?)$/i.test(cleanHead)) {
      return 'languages';
    }
    if (
      /^(certifications?|licences?\s+et\s+certifications?|certificats?|attestations?|diplomes?\s*&\s*certifications?|formations?\s+complementaires?)$/i.test(
        cleanHead
      )
    ) {
      return 'certifications';
    }
    if (
      /^(projets?(\s+cles?|\s+realises?)?|projects?|realisations?|key\s+projects|portfolio)$/i.test(
        cleanHead
      )
    ) {
      return 'projects';
    }
    if (
      /^(autres?(\s+informations?)?|other(\s+information)?|centres?\s+d['’]interet|loisirs?|interests?|hobbies|benevolat|volunteering|publications?|references?|informations?\s+complementaires?)$/i.test(
        cleanHead
      )
    ) {
      return 'other';
    }
    return null;
  };

  for (const line of lines) {
    const directSection = matchSectionHeading(line);
    if (directSection) {
      currentSec = directSection;
      continue;
    }

    // Inline heading with colon, e.g. "Compétences : React, SQL, Figma"
    const colonIdx = line.indexOf(':');
    if (colonIdx > 2 && colonIdx <= 36) {
      const leftLabel = line.slice(0, colonIdx).trim();
      const rightContent = line.slice(colonIdx + 1).trim();
      const inlineSection = matchSectionHeading(leftLabel);
      if (inlineSection) {
        currentSec = inlineSection;
        if (rightContent) sections[currentSec].push(rightContent);
        continue;
      }
    }

    // Never let standalone email/phone/LinkedIn sidebar lines pollute non-header sections
    if (currentSec !== 'header' && contactNoise.test(line) && line.length <= 75 && !/\b(?:19|20)\d{2}\b/.test(line)) {
      sections.header.push(line);
      continue;
    }

    sections[currentSec].push(line);
  }

  // Fallback identity & location recovery for 2-column CVs where sidebar came before or after main column
  if (!fullName) {
    const candidateLines = [
      ...sections.header,
      ...text.split(/\n{2,}/).flatMap((blk) => blk.split('\n').slice(0, 3)),
    ]
      .map((l) => l.trim())
      .filter(Boolean);
    for (const l of candidateLines) {
      if (matchSectionHeading(l) || contactNoise.test(l) || locationRx.test(l)) continue;
      if (l.length >= 3 && l.length <= 65 && l.split(/\s+/).length <= 5 && !/^[•\-*▪▸]/.test(l)) {
        fullName = l.replace(/^[^a-zA-ZÀ-ÿ]+/, '').trim();
        break;
      }
    }
  }
  if (!location) {
    for (const l of sections.header) {
      if (locationRx.test(l)) {
        const parts = l
          .split(/[|·•]/)
          .map((p) => p.trim())
          .filter((p) => p && !contactNoise.test(p));
        const locCandidate = parts.find((p) => locationRx.test(p)) || parts[0];
        if (locCandidate) {
          location = locCandidate.slice(0, 120);
          break;
        }
      }
    }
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

  const experiences: CvExperience[] = [];
  const dateRx =
    /(?:(?:janv?|févr?|fevr?|mars|avr|mai|juin|juil|ao[uû]t|sept?|oct|nov|d[ée]c|jan|feb|mar|apr|may|jun|jul|aug|sep|dec)\.?\s+)?(?:19|20)\d{2}\s*[-–—/]\s*(?:(?:(?:janv?|févr?|fevr?|mars|avr|mai|juin|juil|ao[uû]t|sept?|oct|nov|d[ée]c|jan|feb|mar|apr|may|jun|jul|aug|sep|dec)\.?\s+)?(?:19|20)\d{2}|présent|present|actuel(?:lement)?|current|aujourd['’]hui|en\s+cours)/i;

  let activeExp: CvExperience | null = null;
  for (const line of sections.experiences) {
    const isBullet = /^[•\-*▪▸●○]/.test(line);
    const periodMatch = line.match(dateRx);
    const period = periodMatch ? periodMatch[0] : '';
    const stripped = period ? line.replace(period, '').replace(/[|()]/g, ' ').trim() : line;

    // If this line is purely a date range (e.g. "2021 - Present") immediately after a role/company header, attach it
    if (
      !isBullet &&
      period &&
      stripped.length < 3 &&
      activeExp &&
      !activeExp.period &&
      activeExp.highlights.length === 0
    ) {
      activeExp.period = clamp(period, 60);
      continue;
    }

    if (
      !isBullet &&
      (Boolean(period) ||
        line.includes('—') ||
        line.includes(' | ') ||
        line.includes(' - ') ||
        !activeExp)
    ) {
      if (activeExp) experiences.push(activeExp);
      const parts = stripped.split(/\s*[—–\-|@]\s*/).filter(Boolean);
      activeExp = {
        id: `exp_${experiences.length + 1}`,
        role: clamp(parts[0] || stripped, 120),
        company: clamp(parts[1] || '', 120),
        location: clamp(parts[2] || '', 100),
        period: clamp(period, 60),
        highlights: [],
      };
    } else if (activeExp) {
      const cleaned = line.replace(/^[•\-*▪▸●○]\s*/, '').trim();
      if (cleaned) activeExp.highlights.push(clamp(cleaned, 300));
    }
  }
  if (activeExp) experiences.push(activeExp);

  const education: CvEducation[] = [];
  for (const line of sections.education) {
    const yearMatch = line.match(/(?:19|20)\d{2}(?:\s*[-–—]\s*(?:19|20)\d{2})?/);
    const year = yearMatch ? yearMatch[0] : '';
    const stripped = year ? line.replace(year, '').replace(/[()]/g, '').trim() : line;
    const parts = stripped.split(/\s*[—–\-|,]\s*/).filter(Boolean);
    if (parts.length > 0) {
      education.push({
        id: `edu_${education.length + 1}`,
        degree: clamp(parts[0], 140),
        institution: clamp(parts.slice(1).join(' · ') || '', 140),
        year: clamp(year, 30),
      });
    }
  }

  const certifications: CvCertification[] = [];
  for (const line of sections.certifications) {
    const clean = line.replace(/^[•\-*▪▸]\s*/, '').trim();
    const yearMatch = clean.match(/(?:19|20)\d{2}/);
    const year = yearMatch ? yearMatch[0] : '';
    const stripped = year ? clean.replace(year, '').replace(/[()]/g, '').trim() : clean;
    const parts = stripped.split(/\s*[—–\-|,]\s*/).filter(Boolean);
    if (parts[0]) {
      certifications.push({
        id: `cert_${certifications.length + 1}`,
        name: clamp(parts[0], 140),
        issuer: clamp(parts[1] || '', 120),
        year,
      });
    }
  }

  const projects: CvProject[] = [];
  for (const line of sections.projects) {
    const clean = line.replace(/^[•\-*▪▸]\s*/, '').trim();
    const parts = clean.split(/\s*[:—–\-]\s*/);
    if (parts[0]) {
      projects.push({
        id: `proj_${projects.length + 1}`,
        name: clamp(parts[0], 120),
        description: clamp(parts.slice(1).join(' — ') || clean, 400),
      });
    }
  }

  let summaryText = sections.summary.join(' ').trim();
  const parsedSkills = splitTokenList(sections.skills, 35);
  const parsedSoftSkills = splitTokenList(sections.softSkills, 20);
  const parsedLanguages = splitTokenList(sections.languages, 12);

  // Fallback for creative / 2-column PDFs whose headings didn't match standard titles:
  // Never discard real extracted text — preserve date-anchored entries & body content.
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
    const leftover: string[] = [];
    for (const l of bodyLines) {
      if (dateRx.test(l)) {
        const periodMatch = l.match(dateRx);
        const period = periodMatch ? periodMatch[0] : '';
        const stripped = period ? l.replace(period, '').replace(/[|()]/g, ' ').trim() : l;
        const parts = stripped.split(/\s*[—–\-|@]\s*/).filter(Boolean);
        experiences.push({
          id: `exp_${experiences.length + 1}`,
          role: clamp(parts[0] || stripped, 120),
          company: clamp(parts[1] || '', 120),
          location: clamp(parts[2] || '', 100),
          period: clamp(period, 60),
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
    fullName: clamp(fullName, 120),
    headline: clamp(headline, 220),
    email: clamp(emailMatch?.[0] || '', 200),
    phone: clamp(phoneMatch?.[0]?.trim() || '', 60),
    location: clamp(location, 160),
    linkedin: clamp(linkedinMatch?.[0] || '', 240),
    summary: clamp(summaryText, 2800),
    experiences: experiences.slice(0, 20),
    education: education.slice(0, 12),
    skills: parsedSkills,
    softSkills: parsedSoftSkills,
    languages: parsedLanguages,
    certifications: certifications.slice(0, 15),
    projects: projects.slice(0, 12),
    otherInfo: clamp(sections.other.join('\n'), 1800),
  };
}

/**
 * Main client-side file parser for CvBuilder.
 * Uses `pdfjs-dist` for PDFs, `mammoth` for DOCX, plus real local parsers for DOC and TXT.
 * Detects scanned image-only PDFs and image files (`needsOcr: true`) for server OCR routing.
 */
export async function parseCvFile(
  file: File,
  lang?: Lang | string
): Promise<FileParseResult> {
  const fr = isFr(lang);

  if (!file || file.size === 0) {
    throw new FileParseError(
      'EMPTY_FILE',
      fr ? 'Le fichier sélectionné est vide (0 octet).' : 'The selected file is empty (0 bytes).'
    );
  }

  if (file.size > MAX_CV_FILE_BYTES) {
    throw new FileParseError(
      'FILE_TOO_LARGE',
      fr
        ? 'Fichier trop volumineux (limite : 10 Mo). Compressez votre CV avant l’importation.'
        : 'File exceeds the 10 MB limit. Please compress your CV and try again.'
    );
  }

  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  const { format, resolvedMime } = detectFileFormat(file.name, file.type || '', bytes, lang);

  if (format === 'image') {
    return {
      fileName: file.name,
      format: 'image',
      mimeType: resolvedMime,
      sizeBytes: file.size,
      rawText: '',
      structuredCv: parseCvTextToStructure(''),
      needsOcr: true,
      extractionSource: 'image_ocr_required',
      warnings: [],
    };
  }

  if (format === 'pdf') {
    const { text, pageCount } = await extractTextFromPdfArrayBuffer(arrayBuffer, lang);
    const nonWsLen = text.replace(/\s+/g, '').length;
    if (nonWsLen < 40) {
      // Scanned image-only PDF — route cleanly to multimodal OCR on the server
      return {
        fileName: file.name,
        format: 'pdf',
        mimeType: resolvedMime,
        sizeBytes: file.size,
        pageCount,
        rawText: text,
        structuredCv: parseCvTextToStructure(text),
        needsOcr: true,
        extractionSource: 'pdfjs_local',
        warnings: [
          fr
            ? 'PDF scanné (image) détecté — envoi vers le moteur OCR pour lecture.'
            : 'Scanned (image-based) PDF detected — routing to OCR engine for reading.',
        ],
      };
    }

    return {
      fileName: file.name,
      format: 'pdf',
      mimeType: resolvedMime,
      sizeBytes: file.size,
      pageCount,
      rawText: text,
      structuredCv: parseCvTextToStructure(text),
      needsOcr: false,
      extractionSource: 'pdfjs_local',
      warnings: [],
    };
  }

  if (format === 'docx') {
    const text = await extractTextFromDocxArrayBuffer(arrayBuffer, lang);
    return {
      fileName: file.name,
      format: 'docx',
      mimeType: resolvedMime,
      sizeBytes: file.size,
      rawText: text,
      structuredCv: parseCvTextToStructure(text),
      needsOcr: false,
      extractionSource: 'mammoth_docx_local',
      warnings: [],
    };
  }

  if (format === 'doc') {
    const isOle2Doc =
      bytes.length >= 8 &&
      bytes[0] === 0xd0 &&
      bytes[1] === 0xcf &&
      bytes[2] === 0x11 &&
      bytes[3] === 0xe0;
    const text = extractTextFromLegacyDocBytes(bytes, lang);
    return {
      fileName: file.name,
      format: 'doc',
      mimeType: resolvedMime,
      sizeBytes: file.size,
      rawText: text,
      structuredCv: parseCvTextToStructure(text),
      needsOcr: false,
      extractionSource: isOle2Doc ? 'ole2_doc_local' : 'legacy_doc_local',
      warnings: [],
    };
  }

  const text = extractTextFromPlainTxtBytes(bytes, lang);
  return {
    fileName: file.name,
    format: 'txt',
    mimeType: resolvedMime,
    sizeBytes: file.size,
    rawText: text,
    structuredCv: parseCvTextToStructure(text),
    needsOcr: false,
    extractionSource: 'txt_local',
    warnings: [],
  };
}

/**
 * Builds a CvExtractionReportClient compatible with CvBuilder from a local parse result.
 */
export function buildLocalExtractionReport(
  result: FileParseResult,
  parsed: Partial<CvDocument>,
  extraWarnings: string[] = []
): CvExtractionReportClient {
  return {
    fileName: result.fileName,
    detectedFormat: result.format,
    sizeBytes: result.sizeBytes,
    extractedChars: result.rawText.length,
    extractionMethod: 'deterministic_parser',
    sectionsDetected: {
      identity: Boolean(parsed.fullName?.trim()),
      contact: Boolean(
        parsed.email?.trim() ||
          parsed.phone?.trim() ||
          parsed.location?.trim() ||
          parsed.linkedin?.trim()
      ),
      summary: Boolean(parsed.summary?.trim()),
      experiencesCount: Array.isArray(parsed.experiences) ? parsed.experiences.length : 0,
      educationCount: Array.isArray(parsed.education) ? parsed.education.length : 0,
      skillsCount: Array.isArray(parsed.skills) ? parsed.skills.length : 0,
      softSkillsCount: Array.isArray(parsed.softSkills) ? parsed.softSkills.length : 0,
      languagesCount: Array.isArray(parsed.languages) ? parsed.languages.length : 0,
      certificationsCount: Array.isArray(parsed.certifications) ? parsed.certifications.length : 0,
      projectsCount: Array.isArray(parsed.projects) ? parsed.projects.length : 0,
      otherInfo: Boolean(parsed.otherInfo?.trim()),
    },
    warnings: [...result.warnings, ...extraWarnings],
  };
}

/**
 * Encodes UTF-8 string cleanly to base64 without deprecated `unescape()`.
 */
export function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
