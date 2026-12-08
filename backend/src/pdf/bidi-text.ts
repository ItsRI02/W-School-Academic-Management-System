// bidi-js is a UMD module whose export is the factory itself.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import bidiFactory = require('bidi-js');

type Bidi = {
  getEmbeddingLevels(
    text: string,
    direction: 'ltr' | 'rtl' | 'auto',
  ): { levels: Uint8Array };
  getReorderedIndices(
    text: string,
    embedding: { levels: Uint8Array },
  ): number[];
  getMirroredCharactersMap(
    text: string,
    levels: Uint8Array,
  ): Map<number, string>;
};

const bidi = (bidiFactory as unknown as () => Bidi)();

/** Arabic letters (base block, supplement, presentation forms). */
const ARABIC =
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFC]/;
/** A letter with a direction of its own: Arabic/Hebrew, or Latin/Greek/Cyrillic. */
const STRONG =
  /[A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;

/** True when the paragraph reads right-to-left: its first strong letter is Arabic or Hebrew. */
export function isRtlParagraph(text: string): boolean {
  const first = STRONG.exec(text);
  return !!first && /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/.test(first[0]);
}

export function hasArabic(text: string): boolean {
  return ARABIC.test(text);
}

export type VisualRun = {
  /** The run's characters in logical (typing) order. */
  text: string;
  /** True when the run is drawn right-to-left. */
  rtl: boolean;
};

/**
 * One line of text split into the pieces a PDF needs, left to right as they
 * appear on the page.
 *
 * A PDF has no notion of text direction: glyphs go where they are put. Arabic
 * mixed with numbers or Latin words ("progress 85% in Python") therefore has to be
 * reordered first, by the Unicode Bidirectional Algorithm, into runs of a single
 * direction. Each run keeps its characters in logical order — the font engine
 * shapes an Arabic run and lays it out right-to-left itself — and only the
 * order of the runs, and the mirroring of brackets, is decided here.
 */
export function visualRuns(line: string, baseRtl: boolean): VisualRun[] {
  if (line.length === 0) return [];
  const embedding = bidi.getEmbeddingLevels(line, baseRtl ? 'rtl' : 'ltr');
  const order = bidi.getReorderedIndices(line, embedding);
  // Unlike the two calls above, this one takes the bare levels array.
  const mirrored = bidi.getMirroredCharactersMap(line, embedding.levels);

  const runs: { from: number; to: number; rtl: boolean }[] = [];
  let previous = -2;
  for (const index of order) {
    const rtl = (embedding.levels[index] & 1) === 1;
    const current = runs[runs.length - 1];
    // Same direction and the next character in reading order: the run continues.
    if (current && current.rtl === rtl && index === previous + (rtl ? -1 : 1)) {
      current.from = Math.min(current.from, index);
      current.to = Math.max(current.to, index);
    } else {
      runs.push({ from: index, to: index, rtl });
    }
    previous = index;
  }

  return runs.map((run) => {
    const logical = line.slice(run.from, run.to + 1);
    if (!run.rtl) return { text: logical, rtl: false };

    // In a right-to-left run a bracket is drawn mirrored — "(" as ")" — so that
    // the pair still encloses its content. The font engine does not do this.
    const mirror = (i: number) => mirrored.get(i) ?? line[i];
    let text = '';
    if (hasArabic(logical)) {
      // Handed over in typing order: the font engine shapes the Arabic and lays
      // the whole run out right-to-left itself.
      for (let i = run.from; i <= run.to; i += 1) text += mirror(i);
      return { text, rtl: true };
    }
    // No Arabic letter in it — punctuation between two numbers, a lone bracket.
    // To the font engine that is plain left-to-right glyphs, so it is put in
    // visual order here.
    for (let i = run.to; i >= run.from; i -= 1) text += mirror(i);
    return { text, rtl: false };
  });
}
