import { ApiProperty } from '@nestjs/swagger';

import { PaginationMetaDto } from '../../common/dto/pagination-meta.dto';
import { AttendanceResponseDto } from './attendance-response.dto';

export class AttendanceListResponseDto {
  @ApiProperty({ type: [AttendanceResponseDto] })
  data!: AttendanceResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
