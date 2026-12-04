/**
 * PdfRenderer — thin, pure-presentation wrapper around pdfkit.
 *
 * This utility intentionally knows NOTHING about students, fees, invoices, or
 * any other business entity. It exposes a small set of layout primitives
 * (header, keyValueBlock, table, totals, footer) that callers compose into
 * a document. Business modules (commitment sheet, future transcripts,
 * receipts, certificates) build domain-specific PDFs by orchestrating calls
 * to these primitives.
 *
 * Design notes:
 * - `build()` buffers the document in memory via `Buffer.concat` over the
 *   `data` events. This is fine for our use case (commitment sheets ~ a few
 *   KB). For genuinely large PDFs, callers can use `pipeTo()` to stream
 *   directly to a Writable (e.g., an HTTP response or a blob-store upload).
 * - Each primitive returns `this` to allow fluent chaining.
 * - We defer drawing until `build()` / `pipeTo()` is called, so the same
 *   renderer instance can be re-used to stream twice (rare but cheap).
 *
 * See plan §1.8 and tasks.md Task 3.
 */
import PDFDocument from 'pdfkit';
import { Writable } from 'stream';

export interface PdfRendererOptions {
  pageSize?: 'A4' | 'Letter';
  /** Page margin in pt. Defaults to 50. */
  margin?: number;
  /**
   * Whether to FlateDecode-compress the PDF content streams. Defaults to
   * `true`. Callers (typically tests) can pass `false` to keep text content
   * as plain ASCII in the output buffer for easy assertion.
   */
  compress?: boolean;
}

export interface HeaderInput {
  /** Optional logo image bytes (PNG/JPEG). */
  logo?: Buffer;
  title: string;
  subtitle?: string;
}

export interface KeyValuePair {
  label: string;
  value: string;
}

export interface KeyValueBlockOptions {
  columns?: 2 | 3;
}

export interface TableInput {
  headers: string[];
  rows: Array<Array<string | number>>;
  title?: string;
  /** Optional relative or absolute weights per column; normalized to fit usable table width. */
  columnWidths?: number[];
  /** Optional text alignment per column. Defaults to 'left'. */
  columnAligns?: Array<'left' | 'center' | 'right'>;
  /** Body/header font size in pt. Defaults to 9.5. */
  fontSize?: number;
}

export interface TotalsInput {
  label: string;
  amount: string;
  style?: 'net' | 'gross' | 'subtotal';
}

export interface FooterInput {
  left?: string;
  center?: string;
  right?: string;
}

/**
 * A deferred draw operation. We queue these up during the builder calls and
 * execute them sequentially against a fresh PDFDocument inside `build()` /
 * `pipeTo()`. This keeps the public API synchronous-looking while avoiding
 * double-rendering when `build()` is called multiple times.
 */
type DrawOp = (doc: InstanceType<typeof PDFDocument>) => void;

export class PdfRenderer {
  private readonly pageSize: 'A4' | 'Letter';
  private readonly margin: number;
  private readonly compress: boolean;
  private readonly ops: DrawOp[] = [];

  constructor(opts?: PdfRendererOptions) {
    this.pageSize = opts?.pageSize ?? 'A4';
    this.margin = opts?.margin ?? 50;
    this.compress = opts?.compress ?? true;
  }

  // ─────────────────────────────── primitives ───────────────────────────────

  header(input: HeaderInput): this {
    const { logo, title, subtitle } = input;
    this.ops.push((doc) => {
      if (logo) {
        // Place the logo in the top-left corner at a sensible height.
        try {
          doc.image(logo, doc.x, doc.y, { fit: [60, 60] });
          doc.moveDown(0.5);
        } catch {
          // Invalid image buffer — skip gracefully; header text still renders.
        }
      }
      doc.font('Helvetica-Bold').fontSize(18).text(title, { align: 'center' });
      if (subtitle) {
        doc.moveDown(0.2);
        doc.font('Helvetica').fontSize(11).text(subtitle, { align: 'center' });
      }
      doc.moveDown(0.8);
      // Horizontal rule.
      const y = doc.y;
      doc
        .strokeColor('#CCCCCC')
        .lineWidth(0.5)
        .moveTo(doc.page.margins.left, y)
        .lineTo(doc.page.width - doc.page.margins.right, y)
        .stroke();
      doc.strokeColor('black').lineWidth(1);
      doc.moveDown(0.5);
    });
    return this;
  }

  keyValueBlock(pairs: KeyValuePair[], opts?: KeyValueBlockOptions): this {
    const columns = opts?.columns ?? 2;
    this.ops.push((doc) => {
      const left = doc.page.margins.left;
      const usableWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const colWidth = usableWidth / columns;
      const rowHeight = 18;

      let col = 0;
      let y = doc.y;
      doc.fontSize(10);

      for (const { label, value } of pairs) {
        const x = left + col * colWidth;
        doc.font('Helvetica-Bold').text(`${label}:`, x, y, {
          width: colWidth - 4,
          continued: false,
        });
        // pdfkit's text cursor advances after .text; we want the value on the
        // same logical line but offset. Simplest approach: render both on the
        // same y using absolute coords.
        const labelWidth = doc.widthOfString(`${label}:`) + 4;
        doc
          .font('Helvetica')
          .text(value, x + labelWidth, y, {
            width: colWidth - labelWidth - 4,
          });

        col += 1;
        if (col >= columns) {
          col = 0;
          y += rowHeight;
        }
      }
      if (col !== 0) {
        y += rowHeight;
      }
      doc.y = y;
      doc.x = left;
      doc.moveDown(0.5);
    });
    return this;
  }

  table(input: TableInput): this {
    const { headers, rows, title, columnWidths, columnAligns, fontSize = 9.5 } = input;
    this.ops.push((doc) => {
      const left = doc.page.margins.left;
      const usableWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const colCount = Math.max(1, headers.length);
      const colWidths = this.resolveColumnWidths(colCount, usableWidth, columnWidths);
      const colOffsets: number[] = [];
      let runningOffset = 0;
      for (const w of colWidths) {
        colOffsets.push(runningOffset);
        runningOffset += w;
      }

      const padX = 5;
      const padY = 5;
      const lineGap = 2;
      const minRowHeight = Math.ceil(fontSize + padY * 2 + 3);
      const maxY = doc.page.height - doc.page.margins.bottom - 4;

      const measureCellsHeight = (cells: Array<string | number>, bold: boolean): number => {
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
        let maxTextH = 0;
        for (let i = 0; i < colCount; i++) {
          const text = String(cells[i] ?? '');
          const cellW = Math.max(10, colWidths[i]! - padX * 2);
          const h = text.length > 0 ? doc.heightOfString(text, { width: cellW, lineGap }) : fontSize;
          if (h > maxTextH) maxTextH = h;
        }
        return Math.max(minRowHeight, Math.ceil(maxTextH) + padY * 2);
      };

      const headerHeight = measureCellsHeight(headers, true);
      const titleReserve = title ? 22 : 0;
      const firstRowHeight = rows.length > 0 ? measureCellsHeight(rows[0]!, false) : 0;

      if (doc.y + titleReserve + headerHeight + firstRowHeight > maxY && doc.y > doc.page.margins.top) {
        doc.addPage();
        doc.y = doc.page.margins.top;
      }

      if (title) {
        doc.font('Helvetica-Bold').fontSize(12).text(title, left, doc.y);
        doc.moveDown(0.35);
      }

      const renderHeader = (startY: number) => {
        doc
          .rect(left, startY, usableWidth, headerHeight)
          .fillColor('#EEEEEE')
          .fill()
          .fillColor('black');
        doc
          .strokeColor('#CCCCCC')
          .lineWidth(0.5)
          .moveTo(left, startY + headerHeight)
          .lineTo(left + usableWidth, startY + headerHeight)
          .stroke()
          .strokeColor('black')
          .lineWidth(1);
        doc.font('Helvetica-Bold').fontSize(fontSize).fillColor('black');
        headers.forEach((h, i) => {
          const cellW = Math.max(10, colWidths[i]! - padX * 2);
          doc.text(String(h), left + colOffsets[i]! + padX, startY + padY, {
            width: cellW,
            lineGap,
            align: columnAligns?.[i] ?? 'left',
          });
        });
        return startY + headerHeight;
      };

      let y = renderHeader(doc.y);

      // Body rows with dynamic row heights and automatic page-break pagination.
      for (const row of rows) {
        const rowH = measureCellsHeight(row, false);
        if (y + rowH > maxY && y > doc.page.margins.top + headerHeight) {
          doc.addPage();
          y = renderHeader(doc.page.margins.top);
        }
        doc.font('Helvetica').fontSize(fontSize).fillColor('black');
        for (let i = 0; i < colCount; i++) {
          const cellText = String(row[i] ?? '');
          const cellW = Math.max(10, colWidths[i]! - padX * 2);
          doc.text(cellText, left + colOffsets[i]! + padX, y + padY, {
            width: cellW,
            lineGap,
            align: columnAligns?.[i] ?? 'left',
          });
        }
        // Thin divider at exact bottom of wrapped row.
        doc
          .strokeColor('#DDDDDD')
          .lineWidth(0.35)
          .moveTo(left, y + rowH)
          .lineTo(left + usableWidth, y + rowH)
          .stroke();
        doc.strokeColor('black').lineWidth(1);
        y += rowH;
      }
      doc.y = Math.min(y + 8, doc.page.height - doc.page.margins.bottom);
      doc.x = left;
    });
    return this;
  }

  totals(input: TotalsInput): this {
    const { label, amount, style = 'subtotal' } = input;
    this.ops.push((doc) => {
      const left = doc.page.margins.left;
      const usableWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

      const isBold = style === 'net' || style === 'gross';
      doc.font(isBold ? 'Helvetica-Bold' : 'Helvetica').fontSize(style === 'net' ? 12 : 11);

      const y = doc.y;
      doc.text(label, left, y, { width: usableWidth / 2, align: 'right' });
      doc.text(amount, left + usableWidth / 2, y, {
        width: usableWidth / 2,
        align: 'right',
      });

      if (style === 'net') {
        // Heavy rule above a "net" total.
        doc
          .strokeColor('black')
          .lineWidth(1)
          .moveTo(left + usableWidth / 2, y - 2)
          .lineTo(left + usableWidth, y - 2)
          .stroke();
      }

      doc.moveDown(0.4);
    });
    return this;
  }

  footer(input: FooterInput): this {
    const { left, center, right } = input;
    this.ops.push((doc) => {
      // Render footer inside the bottom margin band without triggering auto-pagination.
      const marginLeft = doc.page.margins.left;
      const marginRight = doc.page.margins.right;
      const prevBottomMargin = doc.page.margins.bottom;
      const prevX = doc.x;
      const prevY = doc.y;
      const bottom = doc.page.height - prevBottomMargin + 12;
      const usableWidth = doc.page.width - marginLeft - marginRight;
      const colWidth = usableWidth / 3;

      doc.page.margins.bottom = 0;
      try {
        doc.font('Helvetica').fontSize(9).fillColor('#555555');

        if (left) {
          doc.text(left, marginLeft, bottom, { width: colWidth, align: 'left', lineBreak: false });
        }
        if (center) {
          doc.text(center, marginLeft + colWidth, bottom, {
            width: colWidth,
            align: 'center',
            lineBreak: false,
          });
        }
        if (right) {
          doc.text(right, marginLeft + 2 * colWidth, bottom, {
            width: colWidth,
            align: 'right',
            lineBreak: false,
          });
        }
        doc.fillColor('black');
      } finally {
        doc.page.margins.bottom = prevBottomMargin;
        doc.x = prevX;
        doc.y = prevY;
      }
    });
    return this;
  }

  custom(op: DrawOp): this {
    this.ops.push(op);
    return this;
  }

  // ──────────────────────────────── output ────────────────────────────────

  /**
   * Build the PDF and resolve to a Buffer containing the full document.
   */
  async build(): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = this.createDocument();
      const chunks: Buffer[] = [];

      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      try {
        for (const op of this.ops) op(doc);
      } catch (err) {
        reject(err as Error);
        return;
      }
      doc.end();
    });
  }

  /**
   * Stream the PDF to the provided Writable. Resolves when the stream
   * finishes (i.e., the consumer has flushed all bytes).
   */
  async pipeTo(stream: NodeJS.WritableStream): Promise<void> {
    return new Promise((resolve, reject) => {
      const doc = this.createDocument();

      // Forward errors from either end.
      doc.on('error', reject);
      if (stream instanceof Writable) {
        stream.on('error', reject);
      } else {
        // Older writable streams may not be `Writable` instances; best-effort.
        (stream as NodeJS.EventEmitter).on('error', reject);
      }
      (stream as NodeJS.EventEmitter).on('finish', () => resolve());

      doc.pipe(stream as NodeJS.WritableStream);

      try {
        for (const op of this.ops) op(doc);
      } catch (err) {
        reject(err as Error);
        return;
      }
      doc.end();
    });
  }

  // ──────────────────────────────── internals ────────────────────────────────

  private resolveColumnWidths(
    colCount: number,
    usableWidth: number,
    columnWidths?: number[],
  ): number[] {
    if (!columnWidths || columnWidths.length !== colCount) {
      return Array.from({ length: colCount }, () => usableWidth / colCount);
    }
    const positive = columnWidths.map((w) => (Number.isFinite(w) && w > 0 ? w : 1));
    const total = positive.reduce((sum, w) => sum + w, 0);
    if (total <= 0) {
      return Array.from({ length: colCount }, () => usableWidth / colCount);
    }
    return positive.map((w) => (w / total) * usableWidth);
  }

  private createDocument(): InstanceType<typeof PDFDocument> {
    return new PDFDocument({
      size: this.pageSize,
      margin: this.margin,
      compress: this.compress,
      info: {
        Producer: 'juvion-v2 PdfRenderer',
      },
    });
  }
}
