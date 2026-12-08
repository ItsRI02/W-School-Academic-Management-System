import { Controller, Get, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ApiOkResponse, DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { StudentDetailResponseDto } from '../students/dto/student-detail-response.dto';
import { EnrollmentResponseDto } from '../enrollments/dto/enrollment-response.dto';
import { StudentGuardianResponseDto } from '../guardians/dto/student-guardian-response.dto';
@Controller('schema-check')
class SchemaCheckController {
  @Get('student')
  @ApiOkResponse({ type: StudentDetailResponseDto })
  student() {}
  @Get('enrollment')
  @ApiOkResponse({ type: EnrollmentResponseDto })
  enrollment() {}
  @Get('guardian')
  @ApiOkResponse({ type: StudentGuardianResponseDto })
  guardian() {}
}
@Module({ controllers: [SchemaCheckController] })
class SchemaCheckModule {}
it('generates distinct guardian schemas and reuses the current enrollment schema', async () => {
  const mod = await Test.createTestingModule({
    imports: [SchemaCheckModule],
  }).compile();
  const app = mod.createNestApplication({ logger: false });
  try {
    await app.init();
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('W School').setVersion('3.0.0').build(),
    );
    const schemas = doc.components!.schemas!;
    expect(schemas.StudentGuardianResponseDto).toBeDefined();
    expect(schemas.StudentGuardianLinkResponseDto).toBeDefined();
    expect(schemas.EnrollmentResponseDto).toMatchObject({
      properties: {
        courseId: expect.anything(),
        courseTermId: expect.anything(),
        groupId: expect.anything(),
      },
    });
    expect(schemas.StudentDetailResponseDto).toMatchObject({
      properties: {
        enrollments: {
          items: { $ref: '#/components/schemas/EnrollmentResponseDto' },
        },
        guardians: {
          items: {
            $ref: '#/components/schemas/StudentGuardianLinkResponseDto',
          },
        },
      },
    });
  } finally {
    await app.close();
  }
});
