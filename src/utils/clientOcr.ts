import type { Lang } from '../types';

/**
 * Client-side OCR engine built on `tesseract.js` + `pdfjs-dist` canvas rendering.
 *
 * Guarantees that image CVs (JPG, PNG, WEBP) and scanned image-only PDFs can be
 * read directly inside the user's browser even when cloud AI / Gemini OCR is slow,
 * rate-limited (503), or unavailable.
 */

export type OcrProgressCallback = (message: string) => void;

function isFr(lang?: Lang | string): boolean {
  return String(lang || 'fr').toLowerCase().startsWith('fr');
}

/**
 * Pre-processes an image file on an offscreen canvas (grayscale + subtle contrast
 * stretch + optimal 1600–2200px width) to boost Tesseract accuracy on smartphone
 * CV photos and low-contrast scans.
 */
async function preprocessImageForOcr(
  file: File | Blob
): Promise<HTMLCanvasElement | Blob> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return file;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('IMAGE_LOAD_FAILED'));
      el.src = objectUrl;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) return file;

    // Target crisp 1800px width for readable text without blowing memory
    let scale = 1;
    if (natW < 1400) {
      scale = Math.min(2.2, 1800 / natW);
    } else if (natW > 2200) {
      scale = 2200 / natW;
    }

    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    // Light grayscale + contrast normalization to sharpen dark text on light paper
    try {
      const imageData = ctx.getImageData(0, 0, w, h);
      const d = imageData.data;
      const contrast = 1.25;
      const intercept = 128 * (1 - contrast);
      for (let i = 0; i < d.length; i += 4) {
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const adj = Math.max(0, Math.min(255, lum * contrast + intercept));
        d[i] = adj;
        d[i + 1] = adj;
        d[i + 2] = adj;
      }
      ctx.putImageData(imageData, 0, 0);
    } catch {
      // Security/memory fallback: keep un-filtered canvas
    }

    return canvas;
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Runs client-side Tesseract OCR (`fra+eng`) on an image (JPG, PNG, WEBP, or canvas/Buffer).
 */
export async function runClientImageOcr(
  input: File | Blob | Uint8Array | HTMLCanvasElement,
  lang?: Lang | string,
  onProgress?: OcrProgressCallback
): Promise<string> {
  const fr = isFr(lang);
  onProgress?.(
    fr ? 'Initialisation du moteur OCR local (Tesseract)...' : 'Initializing local OCR engine (Tesseract)...'
  );

  const tesseractMod: any = await import('tesseract.js');
  const createWorker = tesseractMod.createWorker || tesseractMod.default?.createWorker;
  if (typeof createWorker !== 'function') {
    throw new Error(fr ? 'Moteur OCR local indisponible.' : 'Local OCR engine unavailable.');
  }

  const ocrLangs = fr ? 'fra+eng' : 'eng+fra';
  const preparedInput =
    typeof Blob !== 'undefined' && input instanceof Blob
      ? await preprocessImageForOcr(input)
      : input instanceof Uint8Array && typeof window === 'undefined' && typeof (globalThis as any).Buffer !== 'undefined'
        ? (globalThis as any).Buffer.from(input)
        : input;

  const worker = await createWorker(ocrLangs, 1, {
    logger: (m: { status?: string; progress?: number }) => {
      if (!onProgress) return;
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        const pct = Math.round(m.progress * 100);
        onProgress(
          fr ? `Lecture OCR locale de l'image (${pct}%)...` : `Running local image OCR (${pct}%)...`
        );
      } else if (m.status === 'loading language traineddata') {
        onProgress(
          fr ? 'Chargement des langues OCR (FR/EN)...' : 'Loading OCR language models (EN/FR)...'
        );
      }
    },
  });

  try {
    const result = await worker.recognize(preparedInput, { rotateAuto: true });
    const rawText = String(result?.data?.text || '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return rawText;
  } finally {
    await worker.terminate().catch(() => {});
  }
}

/**
 * Renders scanned image-only PDF pages to `<canvas>` via `pdfjs-dist` (2.0x DPI)
 * and runs local `tesseract.js` OCR across pages 1..3 inside the browser.
 */
export async function runClientScannedPdfOcr(
  arrayBuffer: ArrayBuffer,
  lang?: Lang | string,
  onProgress?: OcrProgressCallback
): Promise<{ text: string; pagesOcred: number }> {
  const fr = isFr(lang);
  if (typeof document === 'undefined') {
    throw new Error(
      fr
        ? 'Le rendu OCR local de PDF scanné nécessite un navigateur.'
        : 'Local scanned PDF OCR rendering requires a browser canvas.'
    );
  }

  onProgress?.(
    fr ? 'Préparation des pages du PDF scanné...' : 'Rendering scanned PDF pages for local OCR...'
  );

  const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  try {
    const workerMod = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
    if (workerMod?.default && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
    }
  } catch {
    // Fallback to main-thread fake worker
  }

  const dataCopy = new Uint8Array(arrayBuffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({
    data: dataCopy,
    useSystemFonts: true,
    useWorkerFetch: false,
  });

  const pdfDoc: any = await loadingTask.promise;
  const maxPages = Math.min(Number(pdfDoc.numPages) || 0, 3);
  if (maxPages === 0) {
    await pdfDoc.destroy?.().catch(() => {});
    return { text: '', pagesOcred: 0 };
  }

  const tesseractMod: any = await import('tesseract.js');
  const createWorker = tesseractMod.createWorker || tesseractMod.default?.createWorker;
  const ocrLangs = fr ? 'fra+eng' : 'eng+fra';

  let currentPageIdx = 1;
  const worker = await createWorker(ocrLangs, 1, {
    logger: (m: { status?: string; progress?: number }) => {
      if (!onProgress) return;
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        const pct = Math.round(m.progress * 100);
        onProgress(
          fr
            ? `Lecture OCR locale du PDF — page ${currentPageIdx}/${maxPages} (${pct}%)...`
            : `Local PDF OCR — page ${currentPageIdx}/${maxPages} (${pct}%)...`
        );
      } else if (m.status === 'loading language traineddata') {
        onProgress(
          fr ? 'Chargement des modèles OCR (FR/EN)...' : 'Loading OCR models (EN/FR)...'
        );
      }
    },
  });

  const pageTexts: string[] = [];
  try {
    for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
      currentPageIdx = pageNum;
      onProgress?.(
        fr
          ? `Rendu de la page ${pageNum}/${maxPages} du PDF scanné...`
          : `Rendering scanned PDF page ${pageNum}/${maxPages}...`
      );
      const page = await pdfDoc.getPage(pageNum);
      try {
        const viewport = page.getViewport({ scale: 2.0 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;

        const ocrResult = await worker.recognize(canvas, { rotateAuto: true });
        const pageStr = String(ocrResult?.data?.text || '').trim();
        if (pageStr) pageTexts.push(pageStr);
      } finally {
        page.cleanup?.();
      }
    }
  } finally {
    await worker.terminate().catch(() => {});
    await pdfDoc.destroy?.().catch(() => {});
  }

  const combined = pageTexts
    .join('\n\n')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { text: combined, pagesOcred: maxPages };
}
