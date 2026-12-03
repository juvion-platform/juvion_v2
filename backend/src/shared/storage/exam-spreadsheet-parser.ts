import zlib from 'zlib';
import { AppError } from '../../middleware/errorHandler';

const MAX_SPREADSHEET_BYTES = 10 * 1024 * 1024; // 10 MiB
const MAX_UNCOMPRESSED_XML_BYTES = 20 * 1024 * 1024; // Anti-zip-bomb cap
const MAX_ROWS = 5000;

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (inQuotes) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (src[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

function extractZipEntries(buf: Buffer): Map<string, Buffer> {
  // Parse ZIP End of Central Directory (0x06054b50) to reliably read compressed entries
  let eocdOffset = -1;
  for (let i = Math.max(0, buf.length - 65557); i <= buf.length - 22; i++) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
    }
  }
  if (eocdOffset < 0) {
    throw new AppError(400, 'Invalid XLSX archive: End-of-central-directory missing');
  }

  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const entries = new Map<string, Buffer>();
  let totalUncompressed = 0;

  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;
  while (pos + 46 <= cdEnd && pos + 46 <= buf.length) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (uncompSize > MAX_UNCOMPRESSED_XML_BYTES || totalUncompressed + uncompSize > MAX_UNCOMPRESSED_XML_BYTES) {
      throw new AppError(400, 'XLSX uncompressed XML exceeds safe size limit');
    }
    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      continue;
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) continue;
    const slice = buf.subarray(dataStart, dataEnd);

    if (method === 0) {
      if (slice.length > MAX_UNCOMPRESSED_XML_BYTES || totalUncompressed + slice.length > MAX_UNCOMPRESSED_XML_BYTES) {
        throw new AppError(400, 'XLSX uncompressed XML exceeds safe size limit');
      }
      entries.set(name, slice);
      totalUncompressed += slice.length;
    } else if (method === 8) {
      let inflated: Buffer;
      try {
        inflated = zlib.inflateRawSync(slice, { maxOutputLength: MAX_UNCOMPRESSED_XML_BYTES });
      } catch {
        throw new AppError(400, 'Malformed or oversized XLSX archive stream');
      }
      if (totalUncompressed + inflated.length > MAX_UNCOMPRESSED_XML_BYTES) {
        throw new AppError(400, 'XLSX uncompressed XML exceeds safe size limit');
      }
      entries.set(name, inflated);
      totalUncompressed += inflated.length;
    }
  }
  return entries;
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, '').toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

function parseXlsxRows(buf: Buffer): string[][] {
  const entries = extractZipEntries(buf);
  const sharedStringsXml = entries.get('xl/sharedStrings.xml')?.toString('utf8') ?? '';
  const sharedStrings: string[] = [];
  if (sharedStringsXml) {
    const siMatches = sharedStringsXml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) ?? [];
    for (const si of siMatches) {
      const textParts = Array.from(si.matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g)).map((m) => decodeXmlEntities(m[1] ?? ''));
      sharedStrings.push(textParts.join('').trim());
    }
  }

  const sheetKey = entries.has('xl/worksheets/sheet1.xml')
    ? 'xl/worksheets/sheet1.xml'
    : Array.from(entries.keys()).find((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k));
  if (!sheetKey) {
    throw new AppError(400, 'XLSX workbook contains no worksheet XML');
  }

  const sheetXml = entries.get(sheetKey)!.toString('utf8');
  const rows: string[][] = [];
  const rowMatches = sheetXml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) ?? [];
  for (const rowXml of rowMatches) {
    const rowCells: string[] = [];
    const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let match: RegExpExecArray | null;
    while ((match = cellRegex.exec(rowXml)) !== null) {
      const attrs = match[1] ?? '';
      const inner = match[2] ?? '';
      const refMatch = attrs.match(/\br="([A-Z]+\d+)"/i);
      const typeMatch = attrs.match(/\bt="([^"]+)"/i);
      const cellIdx = refMatch ? colRefToIndex(refMatch[1]!) : rowCells.length;
      if (cellIdx > 256) {
        throw new AppError(400, `Spreadsheet column index ${cellIdx} exceeds safe limit (256 columns)`);
      }
      const cellType = typeMatch?.[1] ?? '';
      let val = '';
      if (cellType === 'inlineStr') {
        const inlineMatch = inner.match(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/);
        val = decodeXmlEntities(inlineMatch?.[1] ?? '').trim();
      } else {
        const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
        const rawV = decodeXmlEntities(vMatch?.[1] ?? '').trim();
        if (cellType === 's') {
          val = sharedStrings[Number(rawV)] ?? '';
        } else {
          val = rawV;
        }
      }
      while (rowCells.length < cellIdx) rowCells.push('');
      rowCells[cellIdx] = val;
    }
    if (rowCells.some((c) => c !== '')) rows.push(rowCells);
  }
  return rows;
}

export interface ParsedSpreadsheetRow {
  rowNumber: number;
  raw: Record<string, string>;
}

/**
 * Parses CSV or OOXML XLSX spreadsheets cleanly into normalized key-value rows
 * with strict size, row-count, and zip-bomb bounds.
 */
export function parseMarksSpreadsheet(buffer: Buffer, fileName = 'marks.csv', mimeType = ''): ParsedSpreadsheetRow[] {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new AppError(400, 'Uploaded marks file is empty');
  }
  if (buffer.length > MAX_SPREADSHEET_BYTES) {
    throw new AppError(400, 'Marks file exceeds 10 MiB limit');
  }

  const isXlsx =
    fileName.toLowerCase().endsWith('.xlsx') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04);

  const matrix = isXlsx ? parseXlsxRows(buffer) : parseCsvRows(buffer.toString('utf8'));
  if (matrix.length < 2) {
    throw new AppError(400, 'Spreadsheet must contain a header row and at least one data row');
  }
  if (matrix.length - 1 > MAX_ROWS) {
    throw new AppError(400, `Spreadsheet exceeds maximum ${MAX_ROWS} rows per import`);
  }

  const headers = matrix[0]!.map((h) => h.trim().toLowerCase().replace(/[\s_-]+/g, ''));
  const parsed: ParsedSpreadsheetRow[] = [];
  for (let r = 1; r < matrix.length; r++) {
    const cells = matrix[r]!;
    const raw: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (!key) continue;
      raw[key] = String(cells[c] ?? '').trim();
    }
    parsed.push({ rowNumber: r + 1, raw });
  }
  return parsed;
}
