import { ApiProperty } from '@nestjs/swagger';

import { PaginationMetaDto } from '../../common/dto/pagination-meta.dto';
import { GroupResponseDto } from './group-response.dto';

export class GroupListResponseDto {
  @ApiProperty({ type: [GroupResponseDto] })
  data!: GroupResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
