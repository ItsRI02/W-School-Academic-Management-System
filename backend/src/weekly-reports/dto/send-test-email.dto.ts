import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, MaxLength } from 'class-validator';

export class SendTestEmailDto {
  @ApiProperty({
    description: 'Where to send the test message.',
    format: 'email',
  })
  @IsEmail()
  @MaxLength(254)
  to!: string;
}
