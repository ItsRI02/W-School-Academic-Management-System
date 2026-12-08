import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
  Header,
  HttpCode,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { registrationConfig } from './registration.config';
import { RegistrationService } from './registration.service';
import { CV_LIMIT, UploadedCv } from './registration.validation';
@ApiTags('Registration')
@Controller('registration')
export class RegistrationController {
  constructor(private readonly registration: RegistrationService) {}
  @Public()
  @Get('options')
  @Header('Cache-Control', 'no-store')
  options(@Req() req: Request) {
    return this.registration.options(registrationConfig(req));
  }
  @Public()
  @Post('student')
  @HttpCode(202)
  @Throttle({ default: { limit: 4, ttl: 600_000 } })
  student(@Body() body: unknown, @Req() req: Request) {
    return this.registration.submit('STUDENT', body, registrationConfig(req));
  }
  @Public()
  @Post('teacher')
  @HttpCode(202)
  @Throttle({ default: { limit: 4, ttl: 600_000 } })
  @UseInterceptors(
    FileInterceptor('cv', {
      limits: {
        fileSize: CV_LIMIT,
        files: 1,
        fields: 12,
        fieldSize: 8192,
        parts: 13,
      },
    }),
  )
  teacher(
    @Body() body: unknown,
    @UploadedFile() cv: UploadedCv,
    @Req() req: Request,
  ) {
    return this.registration.submit(
      'TEACHER',
      body,
      registrationConfig(req),
      cv,
    );
  }
  @Public()
  @Post('resend-verification')
  @HttpCode(202)
  @Throttle({ default: { limit: 3, ttl: 600_000 } })
  resend(@Body() body: unknown, @Req() req: Request) {
    return this.registration.resend(body, registrationConfig(req));
  }
  @Public()
  @Post('verify-email')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  verify(@Body() body: unknown, @Req() req: Request) {
    return this.registration.verify(body, registrationConfig(req));
  }
}
