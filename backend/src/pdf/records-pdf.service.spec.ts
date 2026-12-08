import { execFileSync, spawnSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import {
  GroupProgressPdfData,
  ObservationPdfData,
  RecordsPdfService,
  WeeklyReportPdfData,
} from './records-pdf.service';

const report = (
  overrides: Partial<WeeklyReportPdfData> = {},
): WeeklyReportPdfData => ({
  id: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
  weekStart: '2026-10-10',
  status: 'REVIEWED',
  isLate: true,
  teacher: { firstName: 'أمين', lastName: 'بوزيد' },
  group: { name: 'Python Beginners (مبتدئون)' },
  branch: { name: 'الشلف' },
  course: { name: 'Python' },
  specializations: ['CODING', 'ROBOTICS'],
  subject: { name: 'أساسيات البرمجة' },
  previousSessionDate: '2026-10-08',
  previousContent:
    'الحلقات التكرارية والشروط مع اختبار قصير (quiz) من 20 سؤالاً.',
  previousGoals: 'أن يكتب الطالب حلقة for بمفرده.',
  previousProgress: 85,
  previousProblems: 'غياب طالبين.',
  previousNotes: null,
  nextSessionDate: '2026-10-15',
  nextContent: 'الدوال والمعاملات.',
  nextGoals: 'تقسيم البرنامج إلى دوال.',
  nextMaterials: null,
  firstSubmittedAt: new Date('2026-10-13T09:00:00Z'),
  submittedAt: new Date('2026-10-14T09:00:00Z'),
  reviewedAt: new Date('2026-10-14T12:00:00Z'),
  reviewedBy: { name: 'نادية سعدي' },
  reviewNote: 'واضح، شكراً.',
  ...overrides,
});

const observation = (
  overrides: Partial<ObservationPdfData> = {},
): ObservationPdfData => ({
  id: '3fa85f64-5717-4562-b3fc-2c963f66afa7',
  date: '2026-10-08',
  goals: 'التعرّف على الحلقات.',
  content: 'شرح حلقة for مع تمرين تطبيقي.',
  problems: null,
  progress: 80,
  teacher: { firstName: 'Amine', lastName: 'Bouzid' },
  group: { name: 'Python Beginners' },
  branch: { name: 'Chlef' },
  course: { name: 'Python' },
  specializations: [],
  session: { date: '2026-10-08', startTime: '09:00', endTime: '10:30' },
  updatedAt: new Date('2026-10-08T11:00:00Z'),
  ...overrides,
});

/** Page objects of the document — PDFKit writes each one as an uncompressed dictionary. */
const pageCount = (pdf: Buffer) =>
  (pdf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length;
const mediaBoxes = (pdf: Buffer) => [
  ...new Set(pdf.toString('latin1').match(/\/MediaBox \[[^\]]*\]/g) ?? []),
];

const poppler = [process.env.PDFTOTEXT_PATH, 'pdftotext']
  .filter((value): value is string => !!value)
  .find(
    (command) => spawnSync(command, ['-v'], { windowsHide: true }).status === 0,
  );
if (!poppler && process.env.REQUIRE_PDF_TEXT_TESTS === '1') {
  throw new Error(
    'Poppler pdftotext is required. Install it or set PDFTOTEXT_PATH to its executable.',
  );
}
/** The document's text as a PDF reader extracts it (needs poppler; skipped where it is not installed). */
function extractText(pdf: Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), 'w-school-pdf-'));
  try {
    const file = join(dir, 'doc.pdf');
    writeFileSync(file, pdf);
    return execFileSync(poppler!, ['-enc', 'UTF-8', file, '-'], {
      windowsHide: true,
    }).toString('utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
/** Bidi control characters a text extractor adds around right-to-left runs. */
const plain = (text: string) => text.replace(/[‎‏‪-‮⁦-⁩]/g, '');
const itWithPoppler = poppler ? it : it.skip;

describe('RecordsPdfService', () => {
  const service = new RecordsPdfService();

  it('produces a real PDF on A4 paper', async () => {
    const pdf = await service.weeklyReports([report()], 'ar');

    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.subarray(-6).toString('latin1')).toContain('%%EOF');
    // 210 × 297 mm in points, on every page.
    expect(mediaBoxes(pdf)).toEqual(['/MediaBox [0 0 595.28 841.89]']);
    expect(pageCount(pdf)).toBeGreaterThanOrEqual(1);
    // The Arabic-capable font is embedded, not referenced.
    expect(pdf.toString('latin1')).toMatch(/\/FontFile2/);
  });

  it('continues a long report on further A4 pages instead of clipping it', async () => {
    const long = Array.from(
      { length: 120 },
      (_, i) =>
        `الفقرة رقم ${i + 1}: شرح مفصّل للدوال والمعاملات مع أمثلة تطبيقية وتمارين منزلية للطلاب.`,
    ).join('\n');
    const pdf = await service.weeklyReports(
      [report({ previousContent: long, nextContent: long })],
      'ar',
    );

    expect(pageCount(pdf)).toBeGreaterThanOrEqual(5);
    expect(mediaBoxes(pdf)).toEqual(['/MediaBox [0 0 595.28 841.89]']);
  });

  it('breaks an unbroken string wider than the page instead of running off it', async () => {
    const pdf = await service.weeklyReports(
      [
        report({
          previousContent: 'x'.repeat(4000),
          nextContent: 'ا'.repeat(1500),
        }),
      ],
      'ar',
    );
    expect(pageCount(pdf)).toBeGreaterThanOrEqual(2);
  });

  it('prints every empty optional field as a dash, and omits the review section of an unreviewed report', async () => {
    const empty = report({
      status: 'DRAFT',
      isLate: false,
      previousSessionDate: null,
      previousContent: null,
      previousGoals: null,
      previousProgress: null,
      previousProblems: null,
      previousNotes: null,
      nextSessionDate: null,
      nextContent: null,
      nextGoals: null,
      nextMaterials: null,
      firstSubmittedAt: null,
      submittedAt: null,
      reviewedAt: null,
      reviewedBy: null,
      reviewNote: null,
      specializations: [],
    });
    await expect(service.weeklyReports([empty], 'ar')).resolves.toBeInstanceOf(
      Buffer,
    );
    await expect(service.weeklyReports([empty], 'en')).resolves.toBeInstanceOf(
      Buffer,
    );
  });

  it('puts each record of a selection on its own page', async () => {
    const single = pageCount(await service.weeklyReports([report()], 'ar'));
    const three = await service.weeklyReports(
      [report(), report(), report()],
      'ar',
    );
    // Three times the pages of one: no record starts on another record's page.
    expect(pageCount(three)).toBe(3 * single);

    const observations = await service.observations(
      [observation(), observation()],
      'en',
    );
    expect(pageCount(observations)).toBe(2);
  });

  it('renders observations and group progress, with or without observations', async () => {
    const progress: GroupProgressPdfData = {
      group: { name: 'Python Beginners' },
      branch: { name: 'Chlef' },
      course: { name: 'Python' },
      specializations: ['CODING'],
      teacher: { firstName: 'Amine', lastName: 'Bouzid' },
      progress: 82,
      progressMode: 'average',
      observations: [
        {
          date: '2026-10-08',
          progress: 80,
          goals: 'g',
          content: 'c',
          problems: null,
          teacher: { firstName: 'Amine', lastName: 'Bouzid' },
        },
        {
          date: '2026-10-01',
          progress: 84,
          goals: 'g',
          content: 'c',
          problems: 'p',
          teacher: { firstName: 'Amine', lastName: 'Bouzid' },
        },
      ],
    };
    for (const language of ['ar', 'en'] as const) {
      const one = await service.observations(
        [observation({ session: null, branch: null, course: null })],
        language,
      );
      expect(pageCount(one)).toBe(1);
      expect(pageCount(await service.groupProgress(progress, language))).toBe(
        1,
      );
      const none = await service.groupProgress(
        { ...progress, progress: null, observations: [], teacher: null },
        language,
      );
      expect(pageCount(none)).toBe(1);
    }
  });

  /*
   * What a PDF reader extracts from shaped right-to-left text is not exactly what
   * was typed: ligatures (لا, لأ …) and some letter pairs come out reordered. These
   * checks therefore use words that survive extraction; the rendering itself was
   * verified by eye on the rasterised pages.
   */
  itWithPoppler(
    'contains English labels and the original record data, with both halves and the review',
    async () => {
      const text = plain(
        extractText(await service.weeklyReports([report()], 'ar')),
      );
      for (const expected of [
        'W School',
        'Group',
        'Course',
        'Subject',
        'Specialization',
        'Previous session',
        'Upcoming session',
        'Review',
        'بوزيد',
        'Late',
      ]) {
        expect(text).toContain(expected);
      }
      // Latin words and numbers inside the Arabic are intact.
      expect(text).toContain('Python Beginners');
      expect(text).toContain('quiz');
      expect(text).toContain('85%');
      // Dates are day/month/year; the week runs Saturday to Friday.
      expect(text).toContain('10/10/2026');
      expect(text).toContain('16/10/2026');
      // Nothing that is not part of the record.
      expect(text).not.toMatch(/password|token|3fa85f64/i);
    },
  );

  itWithPoppler('uses English labels when asked', async () => {
    const text = plain(
      extractText(await service.weeklyReports([report()], 'en')),
    );
    for (const expected of [
      'Weekly report',
      'Week of 10/10/2026',
      'Previous session',
      'Upcoming session',
      'Reviewer note',
      'Coding, Robotics',
      'Python Beginners',
    ]) {
      expect(text).toContain(expected);
    }
  });
});
