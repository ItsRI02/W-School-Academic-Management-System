import { ApiProperty } from '@nestjs/swagger';

import { PaginationMetaDto } from '../../common/dto/pagination-meta.dto';
import { GuardianResponseDto } from './guardian-response.dto';

export class GuardianListResponseDto {
  @ApiProperty({ type: [GuardianResponseDto] })
  data!: GuardianResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
