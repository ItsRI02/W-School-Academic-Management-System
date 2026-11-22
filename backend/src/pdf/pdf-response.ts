import { BadRequestException } from '@nestjs/common';
import type { Response } from 'express';

import { PdfLanguage } from './records-pdf.service';

/** `?lang=en` for English labels; anything else is Arabic, the application's default. */
export function pdfLanguage(value: unknown): PdfLanguage {
  return value === 'en' ? 'en' : 'ar';
}

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** How many records one export may hold: a bound on work, well above any real selection. */
export const MAX_EXPORT = 50;

/** Parses `?ids=a,b,c`: 1 to MAX_EXPORT distinct UUIDs, or a 400. */
export function parseIds(value: unknown): string[] {
  const ids = [
    ...new Set(
      (typeof value === 'string' ? value : '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ];
  if (ids.length === 0) {
    throw new BadRequestException('ids is required: one or more record ids');
  }
  if (ids.length > MAX_EXPORT) {
    throw new BadRequestException(
      `At most ${MAX_EXPORT} records can be exported at once`,
    );
  }
  if (ids.some((id) => !UUID.test(id))) {
    throw new BadRequestException('ids must be UUIDs separated by commas');
  }
  return ids;
}

/** Sends the document as a download named `<name>.pdf`. */
export function sendPdf(res: Response, pdf: Buffer, name: string): void {
  // The name is built by the server from fixed words, dates and id fragments only.
  const safe = name.replace(/[^A-Za-z0-9._-]/g, '-');
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${safe}.pdf"`,
    'Content-Length': String(pdf.length),
    // A personal record: never stored by a shared cache.
    'Cache-Control': 'private, no-store',
  });
  res.end(pdf);
}
