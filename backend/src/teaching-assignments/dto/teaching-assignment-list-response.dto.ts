import { ApiProperty } from '@nestjs/swagger';

import { PaginationMetaDto } from '../../common/dto/pagination-meta.dto';
import { TeachingAssignmentResponseDto } from './teaching-assignment-response.dto';

export class TeachingAssignmentListResponseDto {
  @ApiProperty({ type: [TeachingAssignmentResponseDto] })
  data!: TeachingAssignmentResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
