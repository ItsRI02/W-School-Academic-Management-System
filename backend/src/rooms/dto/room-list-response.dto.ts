import { ApiProperty } from '@nestjs/swagger';

import { PaginationMetaDto } from '../../common/dto/pagination-meta.dto';
import { RoomResponseDto } from './room-response.dto';

export class RoomListResponseDto {
  @ApiProperty({ type: [RoomResponseDto] })
  data!: RoomResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
