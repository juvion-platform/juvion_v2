import { describe, it, expect } from 'vitest';
import zlib from 'zlib';
import fs from 'fs';
import path from 'path';
import {
  buildQuestionPaperStorageKey,
  deleteConfidentialQuestionPaper,
  readConfidentialQuestionPaper,
  storeConfidentialQuestionPaper,
  validateQuestionPaperFile,
} from '../../../shared/storage/exam-storage';
import { parseMarksSpreadsheet } from '../../../shared/storage/exam-spreadsheet-parser';

/** Build a genuine minimal OOXML .xlsx zip buffer (sharedStrings + sheet1) in-memory for testing. */
function makeMinimalXlsxBuffer(rows: string[][]): Buffer {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (b: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  const strings: string[] = [];
  const strMap = new Map<string, number>();
  const addStr = (s: string) => {
    if (!strMap.has(s)) {
      strMap.set(s, strings.length);
      strings.push(s);
    }
    return strMap.get(s)!;
  };

  const sheetRowsXml = rows
    .map((r, rIdx) => {
      const cells = r
        .map((val, cIdx) => {
          const colLetter = String.fromCharCode(65 + cIdx);
          const ref = `${colLetter}${rIdx + 1}`;
          if (val !== '' && !Number.isNaN(Number(val)) && /^-?\d+(\.\d+)?$/.test(val)) {
            return `<c r="${ref}"><v>${val}</v></c>`;
          }
          const idx = addStr(val);
          return `<c r="${ref}" t="s"><v>${idx}</v></c>`;
        })
        .join('');
      return `<row r="${rIdx + 1}">${cells}</row>`;
    })
    .join('');

  const sharedStringsXml = Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${strings.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`,
    'utf8',
  );
  const sheetXml = Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRowsXml}</sheetData></worksheet>`,
    'utf8',
  );

  const files: Array<{ name: string; data: Buffer }> = [
    { name: 'xl/sharedStrings.xml', data: sharedStringsXml },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml },
  ];

  const localChunks: Buffer[] = [];
  const cdChunks: Buffer[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const comp = zlib.deflateRawSync(f.data);
    const crc = crc32(f.data);

    const lh = Buffer.alloc(30 + nameBuf.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(f.data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    nameBuf.copy(lh, 30);

    localChunks.push(lh, comp);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(f.data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);

    cdChunks.push(cd);
    offset += lh.length + comp.length;
  }

  const cdBuf = Buffer.concat(cdChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, cdBuf, eocd]);
}

describe('Phase 4 confidential QP vault & spreadsheet parser', () => {
  it('validates magic bytes and round-trips AES-256-GCM encrypted question paper storage', async () => {
    expect(() => validateQuestionPaperFile(Buffer.from('NOT-A-PDF'), 'application/pdf', 'fake.pdf')).toThrow('%PDF-');
    expect(() => validateQuestionPaperFile(Buffer.from('not-zip'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'fake.docx')).toThrow('DOCX');

    const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj << /Title (Confidential Test) >> endobj\n%%EOF\n', 'utf8');
    const meta = validateQuestionPaperFile(pdfBuf, 'application/pdf', 'cs201.pdf');
    expect(meta.extension).toBe('pdf');

    const key = buildQuestionPaperStorageKey('507f1f77bcf86cd799439011', '507f1f77bcf86cd799439022', 1, 'pdf');
    const stored = await storeConfidentialQuestionPaper({ storageKey: key, buffer: pdfBuf, mimeType: 'application/pdf' });
    expect(stored.storageProvider).toBe('local_encrypted');

    // Disk file MUST be encrypted (plaintext PDF header must not be visible at rest)
    const vaultPath = path.resolve(__dirname, '../../../../.exam-vault', `${key}.enc`);
    const cipherOnDisk = await fs.promises.readFile(vaultPath);
    expect(cipherOnDisk.subarray(0, 5).toString('utf8')).not.toBe('%PDF-');

    const restored = await readConfidentialQuestionPaper({
      storageProvider: stored.storageProvider,
      storageKey: key,
      encryptionIv: stored.encryptionIv!,
      encryptionTag: stored.encryptionTag!,
    });
    expect(restored.equals(pdfBuf)).toBe(true);

    await deleteConfidentialQuestionPaper({ storageProvider: stored.storageProvider, storageKey: key });
  });

  it('parses both CSV and genuine OOXML XLSX workbooks accurately', () => {
    const csvRows = parseMarksSpreadsheet(
      Buffer.from('dummyCode,markStatus,marks,remarks\nSCR-01,present,0,zero failing score\nSCR-02,absent,0,missed exam\n', 'utf8'),
      'marks.csv',
    );
    expect(csvRows).toHaveLength(2);
    expect(csvRows[0]!.raw.dummycode).toBe('SCR-01');
    expect(csvRows[0]!.raw.marks).toBe('0');
    expect(csvRows[1]!.raw.markstatus).toBe('absent');

    const xlsxBuf = makeMinimalXlsxBuffer([
      ['dummyCode', 'markStatus', 'marks'],
      ['SCR-X1', 'present', '54'],
      ['SCR-X2', 'present', '0'],
    ]);
    const xlsxRows = parseMarksSpreadsheet(xlsxBuf, 'marks.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(xlsxRows).toHaveLength(2);
    expect(xlsxRows[0]!.raw.dummycode).toBe('SCR-X1');
    expect(xlsxRows[0]!.raw.marks).toBe('54');
    expect(xlsxRows[1]!.raw.marks).toBe('0');
  });
});
