import { Global, Module } from '@nestjs/common';

import { RecordsPdfService } from './records-pdf.service';

/** Global: every records module (weekly reports, observations, teachers) prints through it. */
@Global()
@Module({
  providers: [RecordsPdfService],
  exports: [RecordsPdfService],
})
export class PdfModule {}
