import { describe, it, expect } from 'vitest';
import { generateQrMatrix } from '../qr-matrix';
import { PdfRenderer } from '../PdfRenderer';
import { drawQrToPdf } from '../qr-matrix';

describe('pure-TS ISO 18004 QR matrix generator', () => {
  it('generates valid square matrices with 7x7 finder patterns in three corners', () => {
    const m1 = generateQrMatrix('HT:EX26:00001');
    const size = m1.length;
    expect(size).toBe(21); // 13 bytes fits Version 1 ECC-M (capacity 14 bytes)
    expect(m1.every((r) => r.length === size)).toBe(true);

    // Top-left, top-right, bottom-left 7x7 finder outer borders must be true
    for (let i = 0; i < 7; i++) {
      expect(m1[0]![i]).toBe(true);
      expect(m1[6]![i]).toBe(true);
      expect(m1[i]![0]).toBe(true);
      expect(m1[i]![6]).toBe(true);
      expect(m1[0]![size - 1 - i]).toBe(true);
      expect(m1[size - 1]![i]).toBe(true);
    }
    // Center 3x3 finder squares
    expect(m1[3]![3]).toBe(true);
    expect(m1[3]![size - 4]).toBe(true);
    expect(m1[size - 4]![3]).toBe(true);

    // Top-left format info strip must match bottom-left/top-right redundant format strip bit-for-bit
    const tlCoords: Array<[number, number]> = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    const brCoords: Array<[number, number]> = [
      [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
      [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
    ];
    for (let i = 0; i < 15; i++) {
      expect(m1[brCoords[i]![0]]![brCoords[i]![1]]).toBe(m1[tlCoords[i]![0]]![tlCoords[i]![1]]);
    }
  });

  it('draws QR vector blocks inside PdfRenderer cleanly', async () => {
    const buf = await new PdfRenderer({ compress: false })
      .header({ title: 'Hall Ticket Test' })
      .custom((doc) => {
        drawQrToPdf(doc, 'https://verify.juvion.local/ht/abc123token456', 440, 120, 80);
      })
      .build();
    expect(buf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(800);
  });
});
