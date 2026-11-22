import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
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

import { pdfLanguage, sendPdf } from '../pdf/pdf-response';
import { RecordsPdfService } from '../pdf/records-pdf.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { TEACHER_ROLES } from '../auth/roles.constants';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateWeeklyReportDto } from './dto/create-weekly-report.dto';
import {
  ListMyWeeklyReportsQueryDto,
  WeekQueryDto,
} from './dto/list-weekly-reports-query.dto';
import { SaveWeeklyReportDto } from './dto/save-weekly-report.dto';
import { WeeklyReportsService } from './weekly-reports.service';

/**
 * A teacher's own weekly reports. No route here takes a teacher id: the teacher is
 * the one behind the access token, and every report id is checked against them.
 * Manager roles are teacher accounts too, so they write their own reports here.
 */
@ApiTags('Weekly reports — teacher')
@ApiBearerAuth('access-token')
@Roles(...TEACHER_ROLES)
@Controller('teachers/me/weekly-reports')
export class TeacherWeeklyReportsController {
  constructor(
    private readonly reports: WeeklyReportsService,
    private readonly pdf: RecordsPdfService,
  ) {}

  @Get('current')
  @ApiOperation({
    summary: 'This week at a glance',
    description:
      "The week's dates and deadline, and one entry per teaching assignment that owes a report — with " +
      'the report if it exists, and the last / next real session as suggested dates.',
  })
  current(@CurrentUser() user: AuthUser, @Query() query: WeekQueryDto) {
    return this.reports.currentForTeacher(user, query);
  }

  @Get()
  @ApiOperation({ summary: 'My report history (paginated)' })
  list(
    @CurrentUser() user: AuthUser,
    @Query() query: ListMyWeeklyReportsQueryDto,
  ) {
    return this.reports.listMine(user, query);
  }

  @Post()
  @ApiOperation({
    summary: 'Start a weekly report (draft, or submitted at once)',
    description:
      'One report per group + subject + week. The group and subject must be one of the caller’s own ' +
      'teaching assignments (403 otherwise); a second report for the same assignment and week is a 409.',
  })
  @ApiBody({ type: CreateWeeklyReportDto })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateWeeklyReportDto) {
    return this.reports.create(user, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One of my reports, with its history' })
  @ApiParam({ name: 'id', format: 'uuid' })
  findOne(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.reports.getMine(user, id);
  }

  @Get(':id/pdf')
  @ApiOperation({
    summary: 'One of my reports as an A4 PDF',
    description:
      "The caller's own report only (404 otherwise). `?lang=en` for English labels; Arabic by default.",
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  async pdfOne(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('lang') lang: string | undefined,
    @Res() res: Response,
  ) {
    const report = await this.reports.printMine(user, id);
    const pdf = await this.pdf.weeklyReports([report], pdfLanguage(lang));
    sendPdf(res, pdf, `weekly-report-${report.weekStart}-${id.slice(0, 8)}`);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Edit a draft, or a report returned for correction',
    description:
      'A submitted or reviewed report cannot be edited (409): its content only changes through the ' +
      'return → correct → resubmit workflow, and every submitted version is kept in the history.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: SaveWeeklyReportDto })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveWeeklyReportDto,
  ) {
    return this.reports.update(user, id, dto);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Submit a draft, or resubmit a returned report',
    description:
      'Requires the previous-session date, content, goals and progress and the next-session plan and ' +
      'objectives (400 otherwise). A first submission at or after the deadline is flagged late. Emails ' +
      'follow in the background and can never fail this request.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  submit(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.reports.submit(user, id);
  }
}
