import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import type { Response } from 'express';

import { UserRole } from '../../generated/prisma/client';
import { parseIds, pdfLanguage, sendPdf } from '../pdf/pdf-response';
import { RecordsPdfService } from '../pdf/records-pdf.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { MANAGER_ROLES } from '../auth/roles.constants';
import { AuthUser } from '../auth/types/auth-user.type';
import {
  ListWeeklyReportsQueryDto,
  WeekQueryDto,
} from './dto/list-weekly-reports-query.dto';
import {
  ReturnWeeklyReportDto,
  ReviewWeeklyReportDto,
} from './dto/review-weekly-report.dto';
import { SendTestEmailDto } from './dto/send-test-email.dto';
import { WeeklyReportIntegrationsService } from './weekly-report-integrations.service';
import { WeeklyReportsService } from './weekly-reports.service';

/**
 * Follow-up of weekly reports.
 *
 * Reading: SUPER_ADMIN and the four manager roles, each inside the scope the
 * service derives for them (branch, and specialization for the three
 * specialization managers). Reviewing / returning: SUPER_ADMIN and PEDAGOGIES.
 * Integrations: SUPER_ADMIN. A plain TEACHER and an ADMIN reach none of it.
 */
@ApiTags('Weekly reports — follow-up')
@ApiBearerAuth('access-token')
@Roles(UserRole.SUPER_ADMIN, ...MANAGER_ROLES)
@Controller('weekly-reports')
export class WeeklyReportsController {
  constructor(
    private readonly reports: WeeklyReportsService,
    private readonly integrations: WeeklyReportIntegrationsService,
    private readonly pdf: RecordsPdfService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Submitted reports in my scope (paginated, filterable)',
    description:
      'Drafts are never listed. Filters only narrow the caller’s scope: a manager cannot widen it with ' +
      'branchId or specialization.',
  })
  list(
    @CurrentUser() user: AuthUser,
    @Query() query: ListWeeklyReportsQueryDto,
  ) {
    return this.reports.list(user, query);
  }

  @Get('summary')
  @ApiOperation({
    summary:
      'Counts for one week: expected, submitted, missing, late, awaiting review',
  })
  summary(@CurrentUser() user: AuthUser, @Query() query: WeekQueryDto) {
    return this.reports.summary(user, query);
  }

  @Get('missing')
  @ApiOperation({
    summary:
      'Teaching assignments in my scope with no submitted report for the week',
  })
  missing(@CurrentUser() user: AuthUser, @Query() query: WeekQueryDto) {
    return this.reports.missing(user, query);
  }

  @Get('export/pdf')
  @ApiOperation({
    summary: 'The selected reports as one A4 PDF',
    description:
      '`?ids=` one or more report ids, comma-separated (at most 50); each report starts on a new page. ' +
      "Every id must be a submitted report inside the caller's scope, or the whole request is a 404. " +
      '`?lang=en` for English labels.',
  })
  async pdfSelection(
    @CurrentUser() user: AuthUser,
    @Query('ids') ids: string | undefined,
    @Query('lang') lang: string | undefined,
    @Res() res: Response,
  ) {
    const selected = parseIds(ids);
    const reports = await this.reports.printForReview(user, selected);
    const pdf = await this.pdf.weeklyReports(reports, pdfLanguage(lang));
    sendPdf(
      res,
      pdf,
      reports.length === 1
        ? `weekly-report-${reports[0].weekStart}-${reports[0].id.slice(0, 8)}`
        : `weekly-reports-${reports.length}`,
    );
  }

  // ------------------------------------------------------------ integrations

  @Get('integrations/status')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Email delivery status and the reporting calendar',
    description:
      'SUPER_ADMIN only. Says whether email is configured and why not, with queue counts and recent ' +
      'failures. Never returns an API key or any other secret.',
  })
  integrationStatus() {
    return this.integrations.status();
  }

  @Post('integrations/email/test')
  @HttpCode(200)
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Send one test email to an address of your choice',
    description:
      'SUPER_ADMIN only. Sends immediately through the configured provider and answers with the ' +
      "provider's message id, or 502 with the provider's own error. Emails no teacher.",
  })
  @ApiBody({ type: SendTestEmailDto })
  sendTestEmail(@Body() dto: SendTestEmailDto) {
    return this.integrations.sendTestEmail(dto.to);
  }

  @Post('integrations/notifications/retry')
  @HttpCode(200)
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Requeue every email that failed for good' })
  retryNotifications() {
    return this.integrations.retryNotifications();
  }

  // ------------------------------------------------------------ one report

  @Get(':id')
  @ApiOperation({
    summary: 'One report with its full history (404 outside my scope)',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  findOne(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.reports.getForReview(user, id);
  }

  @Post(':id/review')
  @HttpCode(200)
  @Roles(UserRole.SUPER_ADMIN, UserRole.PEDAGOGIES)
  @ApiOperation({ summary: 'Mark a submitted report as reviewed' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: ReviewWeeklyReportDto })
  review(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewWeeklyReportDto,
  ) {
    return this.reports.review(user, id, dto.note);
  }

  @Post(':id/return')
  @HttpCode(200)
  @Roles(UserRole.SUPER_ADMIN, UserRole.PEDAGOGIES)
  @ApiOperation({
    summary:
      'Return a submitted report to the teacher for correction (note required)',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: ReturnWeeklyReportDto })
  returnForCorrection(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReturnWeeklyReportDto,
  ) {
    return this.reports.returnForCorrection(user, id, dto.note);
  }
}
