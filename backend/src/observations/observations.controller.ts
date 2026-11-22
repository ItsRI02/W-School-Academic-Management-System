import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { UserRole } from '../../generated/prisma/client';
import { ObservationsService } from './observations.service';
import { parseIds, pdfLanguage, sendPdf } from '../pdf/pdf-response';
import { RecordsPdfService } from '../pdf/records-pdf.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { MANAGER_ROLES } from '../auth/roles.constants';
import { AuthUser } from '../auth/types/auth-user.type';
import { ListObservationsQueryDto } from './dto/list-observations-query.dto';
import {
  ObservationListResponseDto,
  ObservationStatsResponseDto,
} from './dto/observation-response.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

// Pedagogical monitoring. A plain TEACHER, and a branch ADMIN, are refused here by
// RolesGuard — hiding the page in the frontend is not what protects this data.
@ApiTags('Observations')
@ApiBearerAuth('access-token')
@Roles(UserRole.SUPER_ADMIN, ...MANAGER_ROLES)
@Controller('observations')
export class ObservationsController {
  constructor(
    private readonly observationsService: ObservationsService,
    private readonly pdf: RecordsPdfService,
  ) {}

  @Get()
  @ApiOperation({
    summary: "List teachers' session observations (pedagogical monitoring)",
    description:
      'SUPER_ADMIN, PEDAGOGIES, ROBOTICS_MANAGER, CODING_MANAGER and LANGUAGES_MANAGER only. SUPER_ADMIN ' +
      'sees every branch, optionally narrowed by branchId. A manager role is always scoped to the branch ' +
      'of its own teacher record, regardless of the branchId query parameter. Paginated, newest first.',
  })
  @ApiOkResponse({ type: ObservationListResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Caller is a plain TEACHER or an ADMIN.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findAll(
    @Query() query: ListObservationsQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.observationsService.findAll(query, user);
  }

  @Get('stats')
  @ApiOperation({
    summary: 'Headline numbers for the pedagogical-monitoring page',
    description:
      'Same roles and the same branch scope as GET /observations: active teachers, observations dated in ' +
      'the current calendar month, and the average progress over every observation in scope.',
  })
  @ApiOkResponse({ type: ObservationStatsResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Caller is a plain TEACHER or an ADMIN.',
    type: ErrorResponseDto,
  })
  async stats(@CurrentUser() user: AuthUser) {
    return this.observationsService.stats(user);
  }

  @Get('export/pdf')
  @ApiOperation({
    summary: 'The selected observations as one A4 PDF',
    description:
      '`?ids=` one or more observation ids, comma-separated (at most 50); each starts on a new page. ' +
      "Same roles and scope as GET /observations: an id outside the caller's scope makes the whole " +
      'request a 404. `?lang=en` for English labels.',
  })
  async pdfSelection(
    @CurrentUser() user: AuthUser,
    @Query('ids') ids: string | undefined,
    @Query('lang') lang: string | undefined,
    @Res() res: Response,
  ) {
    const rows = await this.observationsService.printMonitored(
      parseIds(ids),
      user,
    );
    const pdf = await this.pdf.observations(rows, pdfLanguage(lang));
    sendPdf(
      res,
      pdf,
      rows.length === 1
        ? `observation-${rows[0].date}-${rows[0].id.slice(0, 8)}`
        : `observations-${rows.length}`,
    );
  }

  @Get('groups/:groupId/progress/pdf')
  @ApiOperation({
    summary: "A group's progress record as an A4 PDF",
    description:
      "The group's progress under the configured rule and every observation in the caller's scope it " +
      "comes from. 404 when the group is outside the caller's branch or specialization.",
  })
  @ApiParam({ name: 'groupId', format: 'uuid' })
  async pdfGroupProgress(
    @CurrentUser() user: AuthUser,
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Query('lang') lang: string | undefined,
    @Res() res: Response,
  ) {
    const data = await this.observationsService.printGroupProgressMonitored(
      groupId,
      user,
    );
    const pdf = await this.pdf.groupProgress(data, pdfLanguage(lang));
    sendPdf(res, pdf, `group-progress-${groupId.slice(0, 8)}`);
  }
}
