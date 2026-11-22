import { ApiProperty } from '@nestjs/swagger';

import { PaginationMetaDto } from '../../common/dto/pagination-meta.dto';
import { ScheduleResponseDto } from './schedule-response.dto';

export class ScheduleListResponseDto {
  @ApiProperty({ type: [ScheduleResponseDto] })
  data!: ScheduleResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
