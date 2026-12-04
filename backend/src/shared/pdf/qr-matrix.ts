/**
 * Minimal pure-TypeScript ISO/IEC 18004 QR Code matrix generator (Byte mode, ECC Level M, Versions 1–6)
 * plus a pdfkit vector helper for crisp, self-contained Hall Ticket verification QR rendering.
 */
import type PDFDocument from 'pdfkit';

// Version 1..6 ECC-M parameters: [totalDataCodewords, ecPerBlock, numBlocksGroup1, dataPerBlockG1, numBlocksGroup2, dataPerBlockG2, alignmentCenters[]]
interface QrVersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  ecPerBlock: number;
  g1Blocks: number;
  g1Data: number;
  g2Blocks: number;
  g2Data: number;
  align: number[];
}

const SPECS: QrVersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 16, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, align: [] },
  { version: 2, size: 25, dataCodewords: 28, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, align: [6, 18] },
  { version: 3, size: 29, dataCodewords: 44, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, align: [6, 22] },
  { version: 4, size: 33, dataCodewords: 64, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, align: [6, 26] },
  { version: 5, size: 37, dataCodewords: 86, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, align: [6, 30] },
  { version: 6, size: 41, dataCodewords: 108, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, align: [6, 34] },
];

// GF(256) log/exp tables with primitive polynomial 0x11d (ISO 18004)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]!;
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGenerator(degree: number): Uint8Array {
  let poly: number[] = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      next[j]! ^= poly[j]!;
      next[j + 1]! ^= gfMul(poly[j]!, factor);
    }
    poly = next;
  }
  return Uint8Array.from(poly);
}

function rsRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGenerator(ecLen);
  const res = new Uint8Array(data.length + ecLen);
  res.set(data, 0);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i]!;
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j]! ^= gfMul(gen[j]!, coef);
      }
    }
  }
  return res.subarray(data.length);
}

function bchFormatInfo(maskId: number): number {
  // ECC level M = 00 -> 5-bit data = (0 << 3) | maskId
  const data = maskId & 7;
  let d = data << 10;
  const poly = 0b10100110111;
  for (let i = 14; i >= 10; i--) {
    if ((d >> i) & 1) d ^= poly << (i - 10);
  }
  return (((data << 10) | d) ^ 0b101010000010010) & 0x7fff;
}

function encodeBytesToCodewords(bytes: Uint8Array, spec: QrVersionSpec): number[] {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8); // Char count indicator (v1..v9 = 8 bits)
  for (const b of bytes) pushBits(b, 8);

  const maxBits = spec.dataCodewords * 8;
  const terminator = Math.min(4, maxBits - bits.length);
  pushBits(0, terminator);
  while (bits.length % 8 !== 0) bits.push(0);

  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let cw = 0;
    for (let j = 0; j < 8; j++) cw = (cw << 1) | bits[i + j]!;
    out.push(cw);
  }
  const pad = [0xec, 0x11];
  let idx = 0;
  while (out.length < spec.dataCodewords) {
    out.push(pad[idx % 2]!);
    idx += 1;
  }
  return out;
}

function interleaveCodewords(data: number[], spec: QrVersionSpec): number[] {
  const blocks: Uint8Array[] = [];
  const eccs: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < spec.g1Blocks; i++) {
    const blk = Uint8Array.from(data.slice(offset, offset + spec.g1Data));
    offset += spec.g1Data;
    blocks.push(blk);
    eccs.push(rsRemainder(blk, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.g2Blocks; i++) {
    const blk = Uint8Array.from(data.slice(offset, offset + spec.g2Data));
    offset += spec.g2Data;
    blocks.push(blk);
    eccs.push(rsRemainder(blk, spec.ecPerBlock));
  }
  const res: number[] = [];
  const maxD = Math.max(spec.g1Data, spec.g2Data);
  for (let c = 0; c < maxD; c++) {
    for (const blk of blocks) {
      if (c < blk.length) res.push(blk[c]!);
    }
  }
  for (let c = 0; c < spec.ecPerBlock; c++) {
    for (const ec of eccs) res.push(ec[c]!);
  }
  return res;
}

const MASK_FNS: Array<(r: number, c: number) => boolean> = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function penalty(grid: boolean[][]): number {
  const n = grid.length;
  let score = 0;
  for (let r = 0; r < n; r++) {
    let run = 1;
    for (let c = 1; c < n; c++) {
      if (grid[r]![c] === grid[r]![c - 1]) run += 1;
      else {
        if (run >= 5) score += run - 2;
        run = 1;
      }
    }
    if (run >= 5) score += run - 2;
  }
  for (let c = 0; c < n; c++) {
    let run = 1;
    for (let r = 1; r < n; r++) {
      if (grid[r]![c] === grid[r - 1]![c]) run += 1;
      else {
        if (run >= 5) score += run - 2;
        run = 1;
      }
    }
    if (run >= 5) score += run - 2;
  }
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = grid[r]![c];
      if (grid[r]![c + 1] === v && grid[r + 1]![c] === v && grid[r + 1]![c + 1] === v) score += 3;
    }
  }
  return score;
}

export function generateQrMatrix(text: string): boolean[][] {
  const bytes = Buffer.from(text, 'utf8');
  // Need space for 12 header bits + 4 terminator bits -> byte capacity = dataCodewords - 2
  const spec = SPECS.find((s) => bytes.length <= s.dataCodewords - 2);
  if (!spec) {
    throw new Error(`QR payload length (${bytes.length} bytes) exceeds Version 6 capacity`);
  }

  const size = spec.size;
  const fixed: Array<Array<boolean | null>> = Array.from({ length: size }, () => Array(size).fill(null));
  const setFixed = (r: number, c: number, val: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) fixed[r]![c] = val;
  };

  const drawFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        if (dr === -1 || dr === 7 || dc === -1 || dc === 7) setFixed(r, c, false);
        else if (dr === 0 || dr === 6 || dc === 0 || dc === 6) setFixed(r, c, true);
        else if (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4) setFixed(r, c, true);
        else setFixed(r, c, false);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (const r0 of spec.align) {
    for (const c0 of spec.align) {
      if (fixed[r0]![c0] !== null) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const onEdge = Math.abs(dr) === 2 || Math.abs(dc) === 2;
          setFixed(r0 + dr, c0 + dc, onEdge || (dr === 0 && dc === 0));
        }
      }
    }
  }

  for (let i = 8; i < size - 8; i++) {
    if (fixed[6]![i] === null) setFixed(6, i, i % 2 === 0);
    if (fixed[i]![6] === null) setFixed(i, 6, i % 2 === 0);
  }
  setFixed(size - 8, 8, true); // Dark module

  // Reserve format info cells temporarily as false before masking
  const formatReserved = new Set<string>();
  const reserve = (r: number, c: number) => {
    if (fixed[r]![c] === null) fixed[r]![c] = false;
    formatReserved.add(`${r}:${c}`);
  };
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      reserve(8, i);
      reserve(i, 8);
    }
  }
  for (let i = 0; i < 8; i++) reserve(8, size - 1 - i);
  for (let i = 0; i < 7; i++) reserve(size - 1 - i, 8);

  const codewords = interleaveCodewords(encodeBytesToCodewords(bytes, spec), spec);
  const allBits: number[] = [];
  for (const cw of codewords) {
    for (let i = 7; i >= 0; i--) allBits.push((cw >> i) & 1);
  }

  let bestGrid: boolean[][] | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let maskId = 0; maskId < MASK_FNS.length; maskId++) {
    const maskFn = MASK_FNS[maskId]!;
    const grid: boolean[][] = fixed.map((row) => row.map((v) => v === true));
    let bitIdx = 0;
    let upward = true;
    for (let col = size - 1; col >= 0; col -= 2) {
      if (col === 6) col -= 1;
      for (let step = 0; step < size; step++) {
        const r = upward ? size - 1 - step : step;
        for (const c of [col, col - 1]) {
          if (c < 0) continue;
          if (fixed[r]![c] === null && !formatReserved.has(`${r}:${c}`)) {
            const rawBit = bitIdx < allBits.length ? allBits[bitIdx++]! === 1 : false;
            grid[r]![c] = maskFn(r, c) ? !rawBit : rawBit;
          }
        }
      }
      upward = !upward;
    }

    const fmt = bchFormatInfo(maskId);
    const fmtBit = (idx: number) => ((fmt >> idx) & 1) === 1;
    // Place 15 format bits around top-left and bottom-left/top-right finders
    const tlCoords: Array<[number, number]> = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    for (let i = 0; i < 15; i++) {
      const [r, c] = tlCoords[14 - i]!;
      grid[r]![c] = fmtBit(i);
    }
    // Bottom-left vertical ((size-1,8)..(size-7,8) = bits 14..8) and top-right horizontal ((8,size-8)..(8,size-1) = bits 7..0)
    for (let i = 0; i < 7; i++) grid[size - 1 - i]![8] = fmtBit(14 - i);
    for (let i = 7; i < 15; i++) grid[8]![size - 15 + i] = fmtBit(14 - i);

    const sc = penalty(grid);
    if (sc < bestScore) {
      bestScore = sc;
      bestGrid = grid;
    }
  }

  return bestGrid!;
}

export function drawQrToPdf(
  doc: InstanceType<typeof PDFDocument>,
  payload: string,
  x: number,
  y: number,
  sizePt: number,
): void {
  const matrix = generateQrMatrix(payload);
  const quiet = 2;
  const totalModules = matrix.length + quiet * 2;
  const modulePt = sizePt / totalModules;

  doc.save();
  doc.rect(x, y, sizePt, sizePt).fill('#FFFFFF');
  doc.fillColor('#000000');
  for (let r = 0; r < matrix.length; r++) {
    for (let c = 0; c < matrix.length; c++) {
      if (matrix[r]![c]) {
        doc.rect(x + (c + quiet) * modulePt, y + (r + quiet) * modulePt, modulePt, modulePt).fill();
      }
    }
  }
  doc.restore();
}

