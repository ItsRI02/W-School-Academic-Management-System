import { ApiProperty } from '@nestjs/swagger';

export class BranchSummaryResponseDto {
  @ApiProperty({
    description: 'Branch unique identifier.',
    format: 'uuid',
    example: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
  })
  id!: string;

  @ApiProperty({
    description: 'Branch display name.',
    example: 'Warsaw Branch',
  })
  name!: string;
}
