import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ErrorResponseDto {
  @ApiProperty({
    description: 'HTTP status code of the error.',
    example: 400,
  })
  statusCode!: number;

  @ApiProperty({
    description:
      'Human-readable error message. A single string for most errors; an array of strings when several class-validator rules fail on the same request body at once.',
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    example: 'Invalid credentials',
  })
  message!: string | string[];

  @ApiPropertyOptional({
    description:
      'Short machine-readable error name, derived from the HTTP status.',
    example: 'Unauthorized',
  })
  error?: string;
}
