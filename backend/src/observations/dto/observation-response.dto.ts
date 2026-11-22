import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { PaginationMetaDto } from '../../common/dto/pagination-meta.dto';

class ObservationTeacherDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  firstName!: string;

  @ApiProperty()
  lastName!: string;
}

class ObservationGroupDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;
}

export class ObservationResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'date', example: '2026-09-28' })
  date!: string;

  @ApiProperty()
  goals!: string;

  @ApiProperty()
  content!: string;

  @ApiPropertyOptional({ nullable: true })
  problems!: string | null;

  @ApiProperty({ minimum: 0, maximum: 100 })
  progress!: number;

  @ApiPropertyOptional({
    description: 'Linked course session, when one could be resolved.',
    format: 'uuid',
    nullable: true,
  })
  courseSessionId!: string | null;

  @ApiProperty({ type: ObservationTeacherDto })
  teacher!: ObservationTeacherDto;

  @ApiProperty({ type: ObservationGroupDto })
  group!: ObservationGroupDto;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: Date;
}

export class ObservationListResponseDto {
  @ApiProperty({ type: [ObservationResponseDto] })
  data!: ObservationResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export class ObservationStatsResponseDto {
  @ApiProperty({ description: "Active teachers within the caller's scope." })
  activeTeacherCount!: number;

  @ApiProperty({
    description: 'Observations dated in the current calendar month.',
  })
  observationsThisMonth!: number;

  @ApiPropertyOptional({
    description:
      'Average progress over every observation in scope; null when there are none.',
    nullable: true,
  })
  averageProgress!: number | null;
}
