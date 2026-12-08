import { ApiProperty } from '@nestjs/swagger';

export class CourseBranchResponseDto {
  @ApiProperty({ description: 'Branch unique identifier.', format: 'uuid' })
  branchId!: string;

  @ApiProperty({ description: 'Branch display name.', example: 'Warsaw Branch' })
  branchName!: string;

  @ApiProperty({
    description:
      'Number of active, non-deleted Groups this branch currently runs for the course.',
    example: 2,
  })
  activeGroupCount!: number;
}
