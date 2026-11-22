import { Injectable } from '@nestjs/common';

import { academyNow, academyTimezone } from '../common/academy-time.util';
import { PdfLayout } from './pdf-layout';

export type PdfLanguage = 'ar' | 'en';

/** What a weekly report PDF is built from — the same shape the API already returns. */
export type WeeklyReportPdfData = {
  id: string;
  weekStart: string;
  status: string;
  isLate: boolean;
  teacher: { firstName: string; lastName: string };
  group: { name: string };
  branch: { name: string };
  course: { name: string };
  specializations: string[];
  subject: { name: string };
  previousSessionDate: string | null;
  previousContent: string | null;
  previousGoals: string | null;
  previousProgress: number | null;
  previousProblems: string | null;
  previousNotes: string | null;
  nextSessionDate: string | null;
  nextContent: string | null;
  nextGoals: string | null;
  nextMaterials: string | null;
  firstSubmittedAt: Date | null;
  submittedAt: Date | null;
  reviewedAt: Date | null;
  reviewedBy: { name: string } | null;
  reviewNote: string | null;
};

export type ObservationPdfData = {
  id: string;
  date: string;
  goals: string;
  content: string;
  problems: string | null;
  progress: number;
  teacher: { firstName: string; lastName: string };
  group: { name: string };
  branch: { name: string } | null;
  course: { name: string } | null;
  specializations: string[];
  /** The linked timetable session, when the observation has one. */
  session: { date: string; startTime: string; endTime: string } | null;
  updatedAt: Date;
};

export type GroupProgressPdfData = {
  group: { name: string };
  branch: { name: string } | null;
  course: { name: string } | null;
  specializations: string[];
  /** Set when the record is one teacher's own; null for a manager's whole-group view. */
  teacher: { firstName: string; lastName: string } | null;
  /** The group's progress under the configured rule, null before any observation. */
  progress: number | null;
  progressMode: 'average' | 'latest';
  observations: {
    date: string;
    progress: number;
    goals: string;
    content: string;
    problems: string | null;
    teacher: { firstName: string; lastName: string };
  }[];
};

const TEXT = {
  ar: {
    academy: 'أكاديمية درجات · Daradjat Academy',
    weeklyReport: 'التقرير الأسبوعي',
    week: 'أسبوع',
    observation: 'ملاحظة حصة',
    progress: 'سجل تقدم المجموعة',
    teacher: 'الأستاذ',
    group: 'المجموعة',
    course: 'الدورة',
    subject: 'المادة',
    specialization: 'التخصص',
    branch: 'الفرع',
    status: 'الحالة',
    late: 'متأخر',
    yes: 'نعم',
    no: 'لا',
    firstSubmitted: 'تاريخ أول إرسال',
    lastSubmitted: 'تاريخ آخر إرسال',
    previous: 'الحصة السابقة',
    sessionDate: 'تاريخ الحصة',
    taught: 'ما تم تدريسه',
    goals: 'أهداف الحصة',
    progressAchieved: 'نسبة التقدم المحقق',
    problems: 'مشاكل، ملاحظات أو صعوبات',
    notes: 'ملاحظات إضافية',
    next: 'الحصة القادمة',
    plannedDate: 'التاريخ المبرمج',
    plannedContent: 'ما سيُدرَّس',
    plannedGoals: 'الأهداف المسطّرة',
    materials: 'الوسائل وملاحظات التحضير',
    review: 'المراجعة',
    reviewer: 'المراجِع',
    reviewedAt: 'تاريخ المراجعة',
    reviewNote: 'ملاحظة المراجِع',
    date: 'التاريخ',
    session: 'الحصة',
    content: 'محتوى الحصة',
    goalsProgress: 'نسبة إنجاز الأهداف',
    updatedAt: 'آخر تحديث',
    groupProgress: 'تقدم المجموعة',
    ruleAverage: 'متوسط نسب الإنجاز في الملاحظات المسجّلة',
    ruleLatest: 'نسبة الإنجاز في آخر ملاحظة مسجّلة',
    calculation: 'طريقة الحساب',
    observationCount: 'عدد الملاحظات',
    observations: 'الملاحظات المسجّلة',
    noObservations: 'لا توجد ملاحظات مسجّلة لهذه المجموعة بعد.',
    none: 'بدون تخصص',
    page: 'صفحة',
    generated: 'أُنشئ في',
    statuses: {
      DRAFT: 'مسودة',
      SUBMITTED: 'مُرسَل',
      RESUBMITTED: 'أُعيد إرساله',
      RETURNED: 'أُعيد للتصحيح',
      REVIEWED: 'تمت مراجعته',
    } as Record<string, string>,
    specializations: {
      CODING: 'البرمجة',
      ROBOTICS: 'الروبوتيك',
      LANGUAGES: 'اللغات',
    } as Record<string, string>,
    separator: '، ',
  },
  en: {
    academy: 'Daradjat Academy',
    weeklyReport: 'Weekly report',
    week: 'Week of',
    observation: 'Session observation',
    progress: 'Group progress record',
    teacher: 'Teacher',
    group: 'Group',
    course: 'Course',
    subject: 'Subject',
    specialization: 'Specialization',
    branch: 'Branch',
    status: 'Status',
    late: 'Late',
    yes: 'Yes',
    no: 'No',
    firstSubmitted: 'First submitted',
    lastSubmitted: 'Last submitted',
    previous: 'Previous session',
    sessionDate: 'Session date',
    taught: 'What was taught',
    goals: 'Session goals',
    progressAchieved: 'Progress achieved',
    problems: 'Problems, remarks or difficulties',
    notes: 'Additional notes',
    next: 'Upcoming session',
    plannedDate: 'Planned date',
    plannedContent: 'Planned content',
    plannedGoals: 'Planned objectives',
    materials: 'Materials / preparation notes',
    review: 'Review',
    reviewer: 'Reviewer',
    reviewedAt: 'Reviewed on',
    reviewNote: 'Reviewer note',
    date: 'Date',
    session: 'Session',
    content: 'Session content',
    goalsProgress: 'Goals achieved',
    updatedAt: 'Last updated',
    groupProgress: 'Group progress',
    ruleAverage: 'Average of the progress recorded in the observations',
    ruleLatest: 'Progress recorded in the most recent observation',
    calculation: 'How it is calculated',
    observationCount: 'Observations',
    observations: 'Recorded observations',
    noObservations: 'No observation has been recorded for this group yet.',
    none: 'No specialization',
    page: 'Page',
    generated: 'Generated',
    statuses: {
      DRAFT: 'Draft',
      SUBMITTED: 'Submitted',
      RESUBMITTED: 'Resubmitted',
      RETURNED: 'Returned for correction',
      REVIEWED: 'Reviewed',
    } as Record<string, string>,
    specializations: {
      CODING: 'Coding',
      ROBOTICS: 'Robotics',
      LANGUAGES: 'Languages',
    } as Record<string, string>,
    separator: ', ',
  },
};

/**
 * Dates are printed DD/MM/YYYY and times HH:mm on purpose: inside Arabic text the
 * Unicode bidirectional rules keep "13/10/2026" and "10:30" in one piece, whereas
 * "2026-10-13" is displayed with its parts in reverse order.
 */
function day(ymd: string | null): string | null {
  if (!ymd) return null;
  const [y, m, d] = ymd.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

/** An instant as the academy's wall clock. */
function instant(value: Date | null): string | null {
  if (!value) return null;
  const local = academyNow(value);
  return `${day(local.date.toISOString())} ${local.time}`;
}

function addDays(ymd: string, days: number): string {
  const date = new Date(`${ymd}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const fullName = (p: { firstName: string; lastName: string }) =>
  `${p.firstName} ${p.lastName}`.trim();

/**
 * Renders records as A4 PDF documents. It only draws what it is given: every
 * caller has already loaded the records through the service that enforces who
 * may see them, so nothing here can widen access — and nothing here invents a
 * field. An empty optional field prints as a dash.
 */
@Injectable()
export class RecordsPdfService {
  private specializations(values: string[], language: PdfLanguage): string {
    const t = TEXT[language];
    return values.length
      ? values
          .map((value) => t.specializations[value] ?? value)
          .join(t.separator)
      : t.none;
  }

  private finish(pdf: PdfLayout, language: PdfLanguage): Promise<Buffer> {
    const t = TEXT[language];
    const stamp = `${instant(new Date())} (${academyTimezone()})`;
    return pdf.end(
      (page, pages) => `${t.page} ${page}/${pages} — ${t.generated} ${stamp}`,
    );
  }

  /** One or several weekly reports; each one starts on its own page. */
  weeklyReports(
    reports: WeeklyReportPdfData[],
    language: PdfLanguage,
  ): Promise<Buffer> {
    const t = TEXT[language];
    const pdf = new PdfLayout(language === 'ar', { title: t.weeklyReport });

    reports.forEach((report, index) => {
      if (index > 0) pdf.newPage();
      pdf.header(
        t.academy,
        t.weeklyReport,
        `${t.week} ${day(report.weekStart)} — ${day(addDays(report.weekStart, 6))}`,
      );
      pdf.field(t.teacher, fullName(report.teacher));
      pdf.field(t.group, report.group.name);
      pdf.field(t.course, report.course.name);
      pdf.field(t.subject, report.subject.name);
      pdf.field(
        t.specialization,
        this.specializations(report.specializations, language),
      );
      pdf.field(t.branch, report.branch.name);
      pdf.field(
        t.status,
        `${t.statuses[report.status] ?? report.status}${report.isLate ? ` (${t.late})` : ''}`,
      );
      pdf.field(t.firstSubmitted, instant(report.firstSubmittedAt));
      if (
        report.submittedAt &&
        report.firstSubmittedAt &&
        report.submittedAt.getTime() !== report.firstSubmittedAt.getTime()
      ) {
        pdf.field(t.lastSubmitted, instant(report.submittedAt));
      }

      pdf.section(t.previous);
      pdf.field(t.sessionDate, day(report.previousSessionDate));
      pdf.field(
        t.progressAchieved,
        report.previousProgress === null ? null : `${report.previousProgress}%`,
      );
      pdf.space(4);
      pdf.block(t.taught, report.previousContent);
      pdf.block(t.goals, report.previousGoals);
      pdf.block(t.problems, report.previousProblems);
      pdf.block(t.notes, report.previousNotes);

      pdf.section(t.next);
      pdf.field(t.plannedDate, day(report.nextSessionDate));
      pdf.space(4);
      pdf.block(t.plannedContent, report.nextContent);
      pdf.block(t.plannedGoals, report.nextGoals);
      pdf.block(t.materials, report.nextMaterials);

      // Only when there is something to say: an unreviewed report has no review section.
      if (report.reviewedAt || report.reviewNote) {
        pdf.section(t.review);
        pdf.field(t.reviewer, report.reviewedBy?.name ?? null);
        pdf.field(t.reviewedAt, instant(report.reviewedAt));
        pdf.space(4);
        pdf.block(t.reviewNote, report.reviewNote);
      }
    });

    return this.finish(pdf, language);
  }

  /** One or several session observations; each one starts on its own page. */
  observations(
    observations: ObservationPdfData[],
    language: PdfLanguage,
  ): Promise<Buffer> {
    const t = TEXT[language];
    const pdf = new PdfLayout(language === 'ar', { title: t.observation });

    observations.forEach((observation, index) => {
      if (index > 0) pdf.newPage();
      pdf.header(t.academy, t.observation, day(observation.date) ?? undefined);
      pdf.field(t.teacher, fullName(observation.teacher));
      pdf.field(t.group, observation.group.name);
      if (observation.course) pdf.field(t.course, observation.course.name);
      pdf.field(
        t.specialization,
        this.specializations(observation.specializations, language),
      );
      if (observation.branch) pdf.field(t.branch, observation.branch.name);
      pdf.field(t.date, day(observation.date));
      pdf.field(
        t.session,
        observation.session
          ? `${day(observation.session.date)} · ${observation.session.startTime} - ${observation.session.endTime}`
          : null,
      );
      pdf.field(t.goalsProgress, `${observation.progress}%`);
      pdf.field(t.updatedAt, instant(observation.updatedAt));

      pdf.section(t.observation);
      pdf.block(t.goals, observation.goals);
      pdf.block(t.content, observation.content);
      pdf.block(t.problems, observation.problems);
    });

    return this.finish(pdf, language);
  }

  /** A group's progress: the computed figure and the observations it comes from. */
  groupProgress(
    data: GroupProgressPdfData,
    language: PdfLanguage,
  ): Promise<Buffer> {
    const t = TEXT[language];
    const pdf = new PdfLayout(language === 'ar', { title: t.progress });

    pdf.header(t.academy, t.progress, data.group.name);
    pdf.field(t.group, data.group.name);
    if (data.course) pdf.field(t.course, data.course.name);
    pdf.field(
      t.specialization,
      this.specializations(data.specializations, language),
    );
    if (data.branch) pdf.field(t.branch, data.branch.name);
    if (data.teacher) pdf.field(t.teacher, fullName(data.teacher));
    pdf.field(
      t.groupProgress,
      data.progress === null ? null : `${data.progress}%`,
    );
    pdf.field(
      t.calculation,
      data.progressMode === 'latest' ? t.ruleLatest : t.ruleAverage,
    );
    pdf.field(t.observationCount, data.observations.length);

    pdf.section(t.observations);
    if (data.observations.length === 0) {
      pdf.paragraph(t.noObservations);
    }
    for (const observation of data.observations) {
      pdf.paragraph(
        `${day(observation.date)} — ${observation.progress}%${data.teacher ? '' : ` — ${fullName(observation.teacher)}`}`,
        { font: 'bold', size: 11.5 },
      );
      pdf.block(t.goals, observation.goals);
      pdf.block(t.content, observation.content);
      pdf.block(t.problems, observation.problems);
      pdf.rule();
    }

    return this.finish(pdf, language);
  }
}
