import { existsSync } from 'fs';
import { join } from 'path';
// eslint-disable-next-line @typescript-eslint/no-require-imports
import PDFDocument = require('pdfkit');

import { hasArabic, isRtlParagraph, visualRuns } from './bidi-text';

/** ISO 216 A4 in PDF points (1/72 inch): 210 × 297 mm. */
export const A4 = { width: 595.28, height: 841.89 };
const MARGIN = { top: 56, bottom: 62, side: 50 };
const CONTENT_WIDTH = A4.width - 2 * MARGIN.side;

const COLORS = {
  text: '#17343b',
  muted: '#5d7479',
  accent: '#075d68',
  rule: '#d5e3e5',
  band: '#eef6f6',
};

type FontName = 'regular' | 'bold';
type TextStyle = { font?: FontName; size?: number; color?: string };

/** The fonts shipped with the application (assets/fonts): Cairo covers Arabic and Latin. */
function fontPath(file: string): string {
  const candidates = [
    join(process.cwd(), 'assets', 'fonts', file),
    join(__dirname, '..', '..', 'assets', 'fonts', file),
    join(__dirname, '..', '..', '..', 'assets', 'fonts', file),
  ];
  const found = candidates.find((path) => existsSync(path));
  if (!found) {
    throw new Error(
      `PDF font "${file}" not found — expected it in assets/fonts next to the application.`,
    );
  }
  return found;
}

/**
 * A small page-layout engine over PDFKit for documents that are mostly Arabic.
 *
 * PDFKit draws glyphs left to right and wraps lines assuming the same, so this
 * class does its own line breaking and placement: text is wrapped by measured
 * width, each line is split into single-direction runs (see bidi-text.ts), and
 * the runs are placed one by one — from the right margin for a right-to-left
 * paragraph. Every block checks the space left on the page first, so nothing is
 * ever drawn past the bottom margin: long text simply continues on a new A4 page.
 */
export class PdfLayout {
  private readonly doc: PDFKit.PDFDocument;
  private readonly chunks: Buffer[] = [];
  private readonly finished: Promise<Buffer>;
  private y = MARGIN.top;

  /** `rtl` is the direction of the document itself: where labels and headings sit. */
  constructor(
    private readonly rtl: boolean,
    info: { title: string },
  ) {
    this.doc = new PDFDocument({
      size: 'A4',
      margin: 0, // every position is computed here
      bufferPages: true, // page numbers are written once the page count is known
      info: { Title: info.title, Creator: 'Daradjat Academy' },
    });
    this.doc.registerFont('regular', fontPath('Cairo-Regular.ttf'));
    this.doc.registerFont('bold', fontPath('Cairo-Bold.ttf'));
    this.finished = new Promise((resolve, reject) => {
      this.doc.on('data', (chunk: Buffer) => this.chunks.push(chunk));
      this.doc.on('end', () => resolve(Buffer.concat(this.chunks)));
      this.doc.on('error', reject);
    });
  }

  // ------------------------------------------------------------ measuring

  private use(style: TextStyle) {
    this.doc
      .font(style.font ?? 'regular')
      .fontSize(style.size ?? 11)
      .fillColor(style.color ?? COLORS.text);
  }

  /** Width of a piece of text in the current font. Arabic is measured shaped. */
  private widthOf(text: string): number {
    return this.doc.widthOfString(
      text,
      hasArabic(text) ? { features: [] } : {},
    );
  }

  private lineHeight(size: number): number {
    return size * 1.75;
  }

  /**
   * Breaks one paragraph into lines no wider than `width`, splitting a word only
   * if it alone is too wide. Each word is measured once: Arabic letters never join
   * across a space, so a line's width is the sum of its words and spaces.
   */
  private wrap(paragraph: string, width: number): string[] {
    const space = this.widthOf(' ');
    const lines: string[] = [];
    let line = '';
    let lineWidth = 0;

    const push = () => {
      if (line) lines.push(line);
      line = '';
      lineWidth = 0;
    };

    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      let wordWidth = this.widthOf(word);
      if (line && lineWidth + space + wordWidth > width) push();

      // A single unbroken string wider than the column (a URL, a long token):
      // cut it at the widest prefix that fits, found by bisection.
      while (wordWidth > width) {
        let low = 1;
        let high = word.length - 1;
        while (low < high) {
          const middle = Math.ceil((low + high) / 2);
          if (this.widthOf(word.slice(0, middle)) <= width) low = middle;
          else high = middle - 1;
        }
        lines.push(word.slice(0, low));
        word = word.slice(low);
        wordWidth = this.widthOf(word);
      }

      line = line ? `${line} ${word}` : word;
      lineWidth += (lineWidth ? space : 0) + wordWidth;
    }
    push();
    return lines;
  }

  // ------------------------------------------------------------ drawing

  /** Starts a new page when fewer than `height` points remain on this one. */
  private ensure(height: number) {
    if (this.y + height <= A4.height - MARGIN.bottom) return;
    this.doc.addPage({ size: 'A4', margin: 0 });
    this.y = MARGIN.top;
  }

  /** Draws one already-wrapped line inside [left, left + width], on the side its direction calls for. */
  private drawLine(
    line: string,
    left: number,
    width: number,
    paragraphRtl: boolean,
    alignRight: boolean,
  ) {
    const runs = visualRuns(line, paragraphRtl);
    const total = runs.reduce((sum, run) => sum + this.widthOf(run.text), 0);
    let x = alignRight ? left + width - total : left;
    for (const run of runs) {
      this.doc.text(run.text, x, this.y, {
        lineBreak: false,
        // Passing `features` makes PDFKit shape the run as one piece, so an Arabic
        // run is joined and laid out right-to-left as a whole, not word by word.
        ...(hasArabic(run.text) ? { features: [] } : {}),
      });
      x += this.widthOf(run.text);
    }
  }

  /**
   * Text that wraps and flows across pages. Each paragraph takes its own reading
   * direction from its first letter; it sits on the document's side of the column.
   */
  private flow(
    text: string,
    style: TextStyle,
    box: { left: number; width: number } = {
      left: MARGIN.side,
      width: CONTENT_WIDTH,
    },
  ) {
    this.use(style);
    const height = this.lineHeight(style.size ?? 11);
    for (const paragraph of text.split(/\r?\n/)) {
      if (paragraph.trim() === '') {
        this.y += height / 2;
        continue;
      }
      const paragraphRtl = isRtlParagraph(paragraph)
        ? true
        : hasArabic(paragraph)
          ? true
          : !/[A-Za-z]/.test(paragraph) && this.rtl;
      for (const line of this.wrap(paragraph, box.width)) {
        this.ensure(height);
        this.use(style); // a new page resets nothing, but stay explicit
        this.drawLine(line, box.left, box.width, paragraphRtl, this.rtl);
        this.y += height;
      }
    }
  }

  // ------------------------------------------------------------ blocks

  /** The band at the top of the first page: academy name and document title. */
  header(academy: string, title: string, subtitle?: string) {
    this.doc.rect(0, 0, A4.width, 6).fill(COLORS.accent);
    this.y = MARGIN.top - 20;
    this.flow(academy, { font: 'bold', size: 10, color: COLORS.muted });
    this.flow(title, { font: 'bold', size: 20, color: COLORS.accent });
    if (subtitle) this.flow(subtitle, { size: 11, color: COLORS.muted });
    this.rule();
  }

  rule() {
    this.y += 6;
    this.ensure(10);
    this.doc
      .moveTo(MARGIN.side, this.y)
      .lineTo(A4.width - MARGIN.side, this.y)
      .lineWidth(0.8)
      .strokeColor(COLORS.rule)
      .stroke();
    this.y += 12;
  }

  /** A section title on a tinted band; kept together with the first lines under it. */
  section(title: string) {
    this.y += 8;
    this.ensure(30 + this.lineHeight(11) * 2);
    this.doc
      .roundedRect(MARGIN.side, this.y, CONTENT_WIDTH, 26, 5)
      .fill(COLORS.band);
    const top = this.y;
    this.y = top + 3;
    this.flow(
      title,
      { font: 'bold', size: 12.5, color: COLORS.accent },
      { left: MARGIN.side + 10, width: CONTENT_WIDTH - 20 },
    );
    this.y = top + 34;
  }

  /** "Label: value" on one row, the label on the document's leading side. Empty values print as a dash. */
  field(label: string, value: string | number | null | undefined) {
    const text =
      value === null || value === undefined || value === ''
        ? '—'
        : String(value);
    const labelWidth = 150;
    const gap = 12;
    const valueWidth = CONTENT_WIDTH - labelWidth - gap;
    const labelLeft = this.rtl
      ? A4.width - MARGIN.side - labelWidth
      : MARGIN.side;
    const valueLeft = this.rtl ? MARGIN.side : MARGIN.side + labelWidth + gap;

    this.ensure(this.lineHeight(11));
    const top = this.y;
    const page = this.doc.bufferedPageRange().count;
    this.flow(
      label,
      { font: 'bold', size: 10, color: COLORS.muted },
      { left: labelLeft, width: labelWidth },
    );
    const afterLabel = this.y;
    // The value starts level with its label — unless the label itself moved to a new page.
    if (this.doc.bufferedPageRange().count === page) this.y = top;
    this.flow(text, { size: 11 }, { left: valueLeft, width: valueWidth });
    if (this.doc.bufferedPageRange().count === page) {
      this.y = Math.max(this.y, afterLabel);
    }
    this.y += 2;
  }

  /** A block of free text under its own small label — for the long answers of a report. */
  block(label: string, value: string | null | undefined) {
    this.ensure(this.lineHeight(10) + this.lineHeight(11));
    this.flow(label, { font: 'bold', size: 10, color: COLORS.muted });
    this.flow(value && value.trim() ? value : '—', { size: 11 });
    this.y += 6;
  }

  paragraph(text: string, style: TextStyle = {}) {
    this.flow(text, style);
  }

  space(points = 8) {
    this.y += points;
  }

  /** The next record of a multi-record export starts on a fresh page. */
  newPage() {
    this.doc.addPage({ size: 'A4', margin: 0 });
    this.y = MARGIN.top;
  }

  /** Writes the footer on every page, then closes the document. */
  async end(footer: (page: number, pages: number) => string): Promise<Buffer> {
    const { start, count } = this.doc.bufferedPageRange();
    for (let i = 0; i < count; i += 1) {
      this.doc.switchToPage(start + i);
      this.y = A4.height - MARGIN.bottom + 22;
      this.use({ size: 8.5, color: COLORS.muted });
      const line = footer(i + 1, count);
      this.drawLine(
        line,
        MARGIN.side,
        CONTENT_WIDTH,
        isRtlParagraph(line),
        this.rtl,
      );
    }
    this.doc.end();
    return this.finished;
  }
}
