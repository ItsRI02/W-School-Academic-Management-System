import { ApiProperty } from '@nestjs/swagger';

import { PaginationMetaDto } from '../../common/dto/pagination-meta.dto';
import { TeacherResponseDto } from './teacher-response.dto';

export class TeacherListResponseDto {
  @ApiProperty({ type: [TeacherResponseDto] })
  data!: TeacherResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
