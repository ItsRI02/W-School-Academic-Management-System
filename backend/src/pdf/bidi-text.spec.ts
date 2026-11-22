import { hasArabic, isRtlParagraph, visualRuns } from './bidi-text';

/** The runs as they sit on the page, left to right: "<direction>:<text>". */
const page = (line: string, baseRtl = true) =>
  visualRuns(line, baseRtl).map(
    (run) => `${run.rtl ? 'rtl' : 'ltr'}:${run.text}`,
  );

describe('bidirectional text for PDFs', () => {
  it('knows which way a paragraph reads from its first letter', () => {
    expect(isRtlParagraph('الحصة السابقة')).toBe(true);
    expect(isRtlParagraph('85% من الأهداف')).toBe(true);
    expect(isRtlParagraph('Functions and parameters')).toBe(false);
    expect(isRtlParagraph('Python درس')).toBe(false);
    expect(isRtlParagraph('2026 — 85%')).toBe(false);
    expect(hasArabic('quiz من 20')).toBe(true);
    expect(hasArabic('quiz 20')).toBe(false);
  });

  it('keeps a plain Arabic line as one right-to-left run, in typing order', () => {
    expect(page('الحصة السابقة')).toEqual(['rtl:الحصة السابقة']);
  });

  it('keeps a plain Latin line as one left-to-right run', () => {
    expect(page('Functions and parameters', false)).toEqual([
      'ltr:Functions and parameters',
    ]);
  });

  it('puts a Latin word inside Arabic text in its own left-to-right run, placed between the Arabic ones', () => {
    // Read right to left: التقدم في | Python | اليوم — so on the page, left to right:
    expect(page('التقدم في Python اليوم')).toEqual([
      'rtl: اليوم',
      'ltr:Python',
      'rtl:التقدم في ',
    ]);
  });

  it('keeps numbers readable inside Arabic text', () => {
    expect(page('الفقرة رقم 12 من الدرس')).toEqual([
      'rtl: من الدرس',
      'ltr:12',
      'rtl:الفقرة رقم ',
    ]);
    // A date written with slashes and a time stay in one piece each.
    expect(page('أُنشئ في 13/10/2026 10:30')).toEqual([
      'ltr:10:30',
      'ltr: ',
      'ltr:13/10/2026',
      'rtl:أُنشئ في ',
    ]);
  });

  it('mirrors brackets in right-to-left text so they still enclose', () => {
    // Typed "(مبتدئون)": handed to the font engine as ")مبتدئون(", which it draws reversed.
    expect(page('Python Beginners (مبتدئون)')).toEqual([
      'rtl: )مبتدئون(',
      'ltr:Python Beginners',
    ]);
    // A bracket with no Arabic next to it is put in visual order here.
    expect(page('النقاط (88/100)')).toEqual([
      'ltr:(',
      'ltr:88/100',
      'rtl:النقاط )',
    ]);
  });

  it('leaves an Arabic word inside an English line as a right-to-left run', () => {
    expect(page('Group مبتدئون A', false)).toEqual([
      'ltr:Group ',
      'rtl:مبتدئون',
      'ltr: A',
    ]);
  });

  it('handles an empty line', () => {
    expect(page('')).toEqual([]);
  });
});
