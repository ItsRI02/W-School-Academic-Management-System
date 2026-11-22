import { ApiProperty } from '@nestjs/swagger';

import { PaginationMetaDto } from '../../common/dto/pagination-meta.dto';
import { CourseSessionResponseDto } from './course-session-response.dto';

export class CourseSessionListResponseDto {
  @ApiProperty({ type: [CourseSessionResponseDto] })
  data!: CourseSessionResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
