/**
 * Pure TypeScript OLE2 Compound File Binary Format (CFBF) + MS-DOC Word Binary
 * Format (FIB + Clx + PlcPcd Piece Table) parser.
 *
 * Works identically in browsers and Node.js with zero external dependencies.
 * Extracts genuine body text from Word 97–2003 (.doc) documents in true reading
 * order while decoding CP1252 compressed pieces, UTF-16LE Unicode pieces, and
 * stripping hidden MS Word field-code instructions.
 */

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const MAXREGSECT = 0xfffffffa;

export interface Ole2DocParseResult {
  text: string;
  encrypted: boolean;
  pieceCount: number;
}

interface Ole2DirEntry {
  name: string;
  objectType: number;
  startSector: number;
  streamSize: number;
}

function readUint16LE(buf: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 2 > buf.length) return 0;
  return buf[offset] | (buf[offset + 1] << 8);
}

function readUint32LE(buf: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 4 > buf.length) return 0;
  return (
    (buf[offset] |
      (buf[offset + 1] << 8) |
      (buf[offset + 2] << 16) |
      (buf[offset + 3] << 24)) >>>
    0
  );
}

function isOle2Magic(bytes: Uint8Array): boolean {
  if (bytes.length < 512) return false;
  for (let i = 0; i < OLE2_MAGIC.length; i++) {
    if (bytes[i] !== OLE2_MAGIC[i]) return false;
  }
  return true;
}

function decodeCp1252(slice: Uint8Array): string {
  try {
    return new TextDecoder('windows-1252').decode(slice);
  } catch {
    try {
      return new TextDecoder('iso-8859-1').decode(slice);
    } catch {
      let out = '';
      for (let i = 0; i < slice.length; i++) out += String.fromCharCode(slice[i]);
      return out;
    }
  }
}

function decodeUtf16LE(slice: Uint8Array): string {
  const evenLen = slice.length - (slice.length % 2);
  if (evenLen <= 0) return '';
  try {
    return new TextDecoder('utf-16le').decode(slice.subarray(0, evenLen));
  } catch {
    let out = '';
    for (let i = 0; i < evenLen; i += 2) {
      out += String.fromCharCode(slice[i] | (slice[i + 1] << 8));
    }
    return out;
  }
}

/**
 * Reads a full sector chain from the OLE2 container using the FAT table.
 */
function readSectorChain(
  bytes: Uint8Array,
  fat: Uint32Array,
  startSector: number,
  sectorSize: number,
  maxBytes?: number
): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  let sect = startSector;
  const visited = new Set<number>();
  const maxSectors = Math.min(fat.length + 2, 131072);

  while (sect <= MAXREGSECT && !visited.has(sect) && visited.size < maxSectors) {
    visited.add(sect);
    const fileOffset = (sect + 1) * sectorSize;
    if (fileOffset + sectorSize > bytes.length) {
      if (fileOffset < bytes.length) {
        const partial = bytes.subarray(fileOffset);
        chunks.push(partial);
        total += partial.length;
      }
      break;
    }
    chunks.push(bytes.subarray(fileOffset, fileOffset + sectorSize));
    total += sectorSize;
    if (maxBytes !== undefined && total >= maxBytes) break;
    if (sect >= fat.length) break;
    sect = fat[sect];
  }

  const outLen = maxBytes !== undefined ? Math.min(total, maxBytes) : total;
  const out = new Uint8Array(outLen);
  let pos = 0;
  for (const chunk of chunks) {
    const take = Math.min(chunk.length, outLen - pos);
    if (take <= 0) break;
    out.set(chunk.subarray(0, take), pos);
    pos += take;
  }
  return out;
}

/**
 * Reads a mini-stream chain (for OLE2 streams smaller than miniStreamCutoffSize, usually 4096 bytes).
 */
function readMiniStreamChain(
  miniStream: Uint8Array,
  miniFat: Uint32Array,
  startSector: number,
  miniSectorSize: number,
  streamSize: number
): Uint8Array {
  const out = new Uint8Array(streamSize);
  let pos = 0;
  let sect = startSector;
  const visited = new Set<number>();

  while (sect <= MAXREGSECT && pos < streamSize && !visited.has(sect)) {
    visited.add(sect);
    const offset = sect * miniSectorSize;
    if (offset >= miniStream.length) break;
    const take = Math.min(miniSectorSize, miniStream.length - offset, streamSize - pos);
    out.set(miniStream.subarray(offset, offset + take), pos);
    pos += take;
    if (sect >= miniFat.length) break;
    sect = miniFat[sect];
  }
  return out.subarray(0, pos);
}

/**
 * Parses an OLE2 CFBF container and returns a map of lowercase stream names -> stream bytes.
 */
function parseOle2Streams(bytes: Uint8Array): Map<string, Uint8Array> | null {
  if (!isOle2Magic(bytes)) return null;

  const sectorShift = readUint16LE(bytes, 30);
  const miniSectorShift = readUint16LE(bytes, 32);
  if (sectorShift < 7 || sectorShift > 16 || miniSectorShift < 4 || miniSectorShift > 12) {
    return null;
  }
  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << miniSectorShift;

  const firstDirSector = readUint32LE(bytes, 48);
  const miniStreamCutoff = readUint32LE(bytes, 56) || 4096;
  const firstMiniFatSector = readUint32LE(bytes, 60);
  const numMiniFatSectors = readUint32LE(bytes, 64);
  const firstDifatSector = readUint32LE(bytes, 68);
  const numDifatSectors = readUint32LE(bytes, 72);

  // 1. Collect FAT sector indices from header DIFAT (109 entries) + DIFAT chain
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const s = readUint32LE(bytes, 76 + i * 4);
    if (s <= MAXREGSECT) fatSectors.push(s);
  }

  let difatSect = firstDifatSector;
  const visitedDifat = new Set<number>();
  let difatCount = 0;
  while (
    difatSect <= MAXREGSECT &&
    difatCount < Math.min(numDifatSectors, 1024) &&
    !visitedDifat.has(difatSect)
  ) {
    visitedDifat.add(difatSect);
    difatCount++;
    const base = (difatSect + 1) * sectorSize;
    if (base + sectorSize > bytes.length) break;
    const entriesPerSect = sectorSize / 4 - 1;
    for (let i = 0; i < entriesPerSect; i++) {
      const s = readUint32LE(bytes, base + i * 4);
      if (s <= MAXREGSECT) fatSectors.push(s);
    }
    difatSect = readUint32LE(bytes, base + entriesPerSect * 4);
  }

  if (fatSectors.length === 0) return null;

  // 2. Build the full FAT table
  const entriesPerFatSector = sectorSize / 4;
  const fat = new Uint32Array(fatSectors.length * entriesPerFatSector);
  for (let i = 0; i < fatSectors.length; i++) {
    const base = (fatSectors[i] + 1) * sectorSize;
    if (base + sectorSize > bytes.length) continue;
    for (let j = 0; j < entriesPerFatSector; j++) {
      fat[i * entriesPerFatSector + j] = readUint32LE(bytes, base + j * 4);
    }
  }

  // 3. Read Directory entries (each 128 bytes)
  const dirBytes = readSectorChain(bytes, fat, firstDirSector, sectorSize);
  const entries: Ole2DirEntry[] = [];
  for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
    const nameLen = readUint16LE(dirBytes, off + 64);
    const objectType = dirBytes[off + 66];
    if (objectType === 0 || nameLen < 2 || nameLen > 64) continue;
    const rawName = decodeUtf16LE(dirBytes.subarray(off, off + Math.max(0, nameLen - 2)));
    const startSector = readUint32LE(dirBytes, off + 116);
    const sizeLow = readUint32LE(dirBytes, off + 120);
    entries.push({
      name: rawName.replace(/\u0000/g, '').trim(),
      objectType,
      startSector,
      streamSize: sizeLow,
    });
  }

  const rootEntry = entries.find((e) => e.objectType === 5) || entries[0];
  if (!rootEntry) return null;

  // 4. Build MiniStream and MiniFAT if present
  let miniStream: Uint8Array = new Uint8Array(0);
  let miniFat: Uint32Array = new Uint32Array(0);
  if (rootEntry.startSector <= MAXREGSECT && rootEntry.streamSize > 0) {
    miniStream = readSectorChain(
      bytes,
      fat,
      rootEntry.startSector,
      sectorSize,
      rootEntry.streamSize
    );
  }
  if (firstMiniFatSector <= MAXREGSECT && numMiniFatSectors > 0) {
    const miniFatRaw = readSectorChain(
      bytes,
      fat,
      firstMiniFatSector,
      sectorSize,
      numMiniFatSectors * sectorSize
    );
    miniFat = new Uint32Array(Math.floor(miniFatRaw.length / 4));
    for (let i = 0; i < miniFat.length; i++) {
      miniFat[i] = readUint32LE(miniFatRaw, i * 4);
    }
  }

  // 5. Extract needed streams (WordDocument, 1Table, 0Table)
  const wanted = new Set(['worddocument', '1table', '0table']);
  const streams = new Map<string, Uint8Array>();

  for (const entry of entries) {
    if (entry.objectType !== 2) continue; // 2 = Stream
    const key = entry.name.toLowerCase();
    if (!wanted.has(key)) continue;
    if (entry.streamSize === 0 || entry.startSector === FREESECT || entry.startSector === ENDOFCHAIN) {
      continue;
    }

    const streamData =
      entry.streamSize < miniStreamCutoff && miniStream.length > 0 && miniFat.length > 0
        ? readMiniStreamChain(miniStream, miniFat, entry.startSector, miniSectorSize, entry.streamSize)
        : readSectorChain(bytes, fat, entry.startSector, sectorSize, entry.streamSize);

    streams.set(key, streamData);
  }

  return streams;
}

/**
 * Cleans MS Word binary text control characters:
 * - Strips field code instructions (\x13 ... \x14) while preserving visible display text (\x14 ... \x15)
 * - Converts paragraph marks (\r, \x0b, \x0c) to newlines
 * - Converts table cell delimiters (\x07) cleanly to separators/newlines
 */
function cleanWordBinaryText(raw: string): string {
  let out = '';
  let fieldDepth = 0;
  let inFieldDisplay = false;
  let consecutiveCellMarks = 0;

  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);

    // MS Word field codes: 0x13 = begin instruction, 0x14 = begin display text, 0x15 = end field
    if (code === 0x13) {
      fieldDepth++;
      inFieldDisplay = false;
      continue;
    }
    if (code === 0x14) {
      if (fieldDepth > 0) inFieldDisplay = true;
      continue;
    }
    if (code === 0x15) {
      if (fieldDepth > 0) fieldDepth--;
      if (fieldDepth === 0) inFieldDisplay = false;
      continue;
    }
    if (fieldDepth > 0 && !inFieldDisplay) {
      // Skip hidden HYPERLINK / TOC / PAGE / MERGEFIELD instruction text
      continue;
    }

    if (code === 0x07) {
      consecutiveCellMarks++;
      // Single \x07 = cell separator; double \x07\x07 = end of table row
      if (consecutiveCellMarks === 1) {
        out += ' | ';
      } else {
        out += '\n';
      }
      continue;
    }
    consecutiveCellMarks = 0;

    if (code === 0x0d || code === 0x0b || code === 0x0c) {
      out += '\n';
      continue;
    }
    if (code === 0x09) {
      out += '  ';
      continue;
    }
    // Skip embedded object / footnote / drawing anchors (\x01..\x08, \x0e..\x1f)
    if (code < 0x20 && code !== 0x0a) {
      continue;
    }
    // Non-breaking space / soft hyphen
    if (code === 0x00a0) {
      out += ' ';
      continue;
    }
    if (code === 0x00ad || code === 0x001f) {
      continue;
    }

    out += raw[i];
  }

  return out
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]*\|[ \t]*\n/g, '\n')
    .replace(/^[ \t]*\|[ \t]*/gm, '')
    .replace(/[ \t]{3,}/g, '  ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extracts body text from a genuine MS-DOC (Word 97–2003 OLE2) binary file using
 * the File Information Block (FIB) and Piece Table (Clx / PlcPcd).
 */
export function extractTextFromOle2WordDoc(bytes: Uint8Array): Ole2DocParseResult | null {
  const streams = parseOle2Streams(bytes);
  if (!streams) return null;

  const wordDoc = streams.get('worddocument');
  if (!wordDoc || wordDoc.length < 0x01aa) return null;

  const wIdent = readUint16LE(wordDoc, 0);
  // 0xA5EC = Word 97-2003 FIB magic (0xA5DC = Word 6/95)
  if (wIdent !== 0xa5ec && wIdent !== 0xa5dc) return null;

  const flags = readUint16LE(wordDoc, 10);
  const fEncrypted = (flags & 0x0100) !== 0;
  if (fEncrypted) {
    return { text: '', encrypted: true, pieceCount: 0 };
  }

  const use1Table = (flags & 0x0200) !== 0;
  const tableStream =
    streams.get(use1Table ? '1table' : '0table') ||
    streams.get(use1Table ? '0table' : '1table');
  if (!tableStream || tableStream.length < 16) return null;

  // FibRgFcLcb97: fcClx at 0x01A2 (418), lcbClx at 0x01A6 (422)
  const fcClx = readUint32LE(wordDoc, 0x01a2);
  const lcbClx = readUint32LE(wordDoc, 0x01a6);
  // FibRgLw97: ccpText (main document character count) at 0x004C (76)
  const ccpText = readUint32LE(wordDoc, 0x004c);

  if (lcbClx === 0 || fcClx + lcbClx > tableStream.length) return null;

  // Walk Clx: skip Prc entries (clxt === 0x01), find Pcdt (clxt === 0x02)
  let pos = fcClx;
  const clxEnd = fcClx + lcbClx;
  let pcdtOffset = -1;
  let pcdtLen = 0;

  while (pos < clxEnd) {
    const clxt = tableStream[pos];
    if (clxt === 0x01) {
      // Prc: 1 byte clxt + 2 bytes cbGrpprl + cbGrpprl bytes
      if (pos + 3 > clxEnd) break;
      const cbGrpprl = readUint16LE(tableStream, pos + 1);
      pos += 3 + cbGrpprl;
    } else if (clxt === 0x02) {
      // Pcdt: 1 byte clxt + 4 bytes lcb + PlcPcd
      if (pos + 5 > clxEnd) break;
      pcdtLen = readUint32LE(tableStream, pos + 1);
      pcdtOffset = pos + 5;
      break;
    } else {
      break;
    }
  }

  if (pcdtOffset < 0 || pcdtLen < 16 || pcdtOffset + pcdtLen > tableStream.length) {
    return null;
  }

  // PlcPcd: (n + 1) * 4 bytes of CP + n * 8 bytes of PCD => pcdtLen = 4 + 12*n
  const pieceCount = Math.floor((pcdtLen - 4) / 12);
  if (pieceCount <= 0 || pieceCount > 100000) return null;

  const pcdArrayOffset = pcdtOffset + (pieceCount + 1) * 4;
  const parts: string[] = [];
  const mainDocEndCp = ccpText > 0 ? ccpText : Number.MAX_SAFE_INTEGER;

  for (let i = 0; i < pieceCount; i++) {
    const cpStart = readUint32LE(tableStream, pcdtOffset + i * 4);
    const cpEnd = readUint32LE(tableStream, pcdtOffset + (i + 1) * 4);
    if (cpEnd <= cpStart) continue;
    // Stop after main document body (exclude headers/footers/footnotes/comments/textbox junk beyond ccpText
    // unless main text is tiny, in which case include textboxes too)
    if (cpStart >= mainDocEndCp && parts.join('').trim().length >= 80) {
      break;
    }

    const effectiveEnd =
      cpStart < mainDocEndCp && cpEnd > mainDocEndCp ? mainDocEndCp : cpEnd;
    const charCount = effectiveEnd - cpStart;
    if (charCount <= 0 || charCount > 500_000) continue;

    // Each PCD is 8 bytes: 2 bytes flags, 4 bytes fc, 2 bytes prm
    const fcRaw = readUint32LE(tableStream, pcdArrayOffset + i * 8 + 2);
    const isCompressedCp1252 = (fcRaw & 0x40000000) !== 0;
    const fcValue = fcRaw & 0x3fffffff;

    if (isCompressedCp1252) {
      const byteOffset = Math.floor(fcValue / 2);
      if (byteOffset >= wordDoc.length) continue;
      const slice = wordDoc.subarray(byteOffset, Math.min(byteOffset + charCount, wordDoc.length));
      parts.push(decodeCp1252(slice));
    } else {
      const byteOffset = fcValue;
      if (byteOffset >= wordDoc.length) continue;
      const byteLen = charCount * 2;
      const slice = wordDoc.subarray(byteOffset, Math.min(byteOffset + byteLen, wordDoc.length));
      parts.push(decodeUtf16LE(slice));
    }
  }

  const cleaned = cleanWordBinaryText(parts.join(''));
  return {
    text: cleaned,
    encrypted: false,
    pieceCount,
  };
}
