import 'reflect-metadata';
import { ArgumentMetadata, BadRequestException, ParseUUIDPipe } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import * as fs from 'fs';
import * as path from 'path';

import { CreateEnrollmentDto } from '../enrollments/dto/create-enrollment.dto';
import { CreateCourseSessionDto } from '../course-sessions/dto/create-course-session.dto';
import { CreateScheduleDto } from '../schedules/dto/create-schedule.dto';
import { MarkAttendanceDto } from '../attendance/dto/mark-attendance.dto';
import { CreateTeachingAssignmentDto } from '../teaching-assignments/dto/create-teaching-assignment.dto';
import { CreateGroupDto } from '../groups/dto/create-group.dto';
import { ListStudentsQueryDto } from '../students/dto/list-students-query.dto';

/**
 * BUG-010 regression suite.
 *
 * No route validated that an id was a UUID, so a malformed one reached Postgres,
 * which rejected it with "invalid input syntax for type uuid"; Prisma surfaced
 * P2023 and nothing caught it, so the API answered 500. 500s are indistinguishable
 * from a real outage, and the admin UI maps status >= 500 to "a server error
 * occurred" — telling the user the system is broken when they followed a stale link.
 */

const VALID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe('UUID validation (BUG-010)', () => {
  describe('path parameters', () => {
    const pipe = new ParseUUIDPipe();
    const meta: ArgumentMetadata = { type: 'param', data: 'id' };

    it('accepts a well-formed uuid', async () => {
      await expect(pipe.transform(VALID, meta)).resolves.toBe(VALID);
    });

    it.each([
      ['a bare word', 'abc'],
      ['a numeric id', '123'],
      ['a truncated uuid', '3f2504e0-4f89-41d3-9a0c'],
      ['a uuid with a bad character', '3f2504e0-4f89-41d3-9a0c-0305e82c330z'],
      ['an empty string', ''],
      ['a SQL-ish payload', "1' OR '1'='1"],
      ['a path traversal attempt', '../../etc/passwd'],
    ])('rejects %s with 400 rather than letting it reach Prisma', async (_label, value) => {
      await expect(pipe.transform(value, meta)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    /**
     * Reads the pipe metadata Nest itself stores for each handler, so this proves
     * the decorators are actually wired rather than that a pipe exists somewhere.
     */
    const paramPipesAreUuidValidated = (controller: any) => {
      const missing: string[] = [];
      const proto = controller.prototype as Record<string, unknown>;
      for (const method of Object.getOwnPropertyNames(proto)) {
        if (method === 'constructor' || typeof proto[method] !== 'function') continue;
        const args =
          Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, method) ?? {};
        for (const [key, arg] of Object.entries<any>(args)) {
          // Route arg keys look like "<paramtype>:<index>"; 5 is RouteParamtypes.PARAM.
          if (!key.startsWith(`${RouteParamtypes.PARAM}:`)) continue;
          const hasUuidPipe = (arg.pipes ?? []).some(
            (p: any) => p === ParseUUIDPipe || p instanceof ParseUUIDPipe,
          );
          if (!hasUuidPipe) missing.push(`${controller.name}.${method}(${arg.data})`);
        }
      }
      return missing;
    };

    it('every @Param on every controller is UUID-validated', async () => {
      // Loaded dynamically so a newly added controller is covered automatically.
      const dir = path.join(__dirname, '..');
      const files: string[] = [];
      (function walk(d: string) {
        for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, entry.name);
          if (entry.isDirectory()) walk(p);
          else if (entry.name.endsWith('.controller.ts') && !entry.name.includes('.spec.'))
            files.push(p);
        }
      })(dir);

      expect(files.length).toBeGreaterThan(10);

      const missing: string[] = [];
      for (const file of files) {
        const mod = await import(file.replace(/\.ts$/, ''));
        for (const exported of Object.values<any>(mod)) {
          if (typeof exported === 'function' && exported.name.endsWith('Controller')) {
            missing.push(...paramPipesAreUuidValidated(exported));
          }
        }
      }

      expect(missing).toEqual([]);
    });
  });

  describe('body and query id fields', () => {
    const rejects = (cls: any, obj: any, field: string) => {
      const errors = validateSync(plainToInstance(cls, obj), {
        whitelist: true,
        forbidNonWhitelisted: true,
      });
      expect(errors.map((e) => e.property)).toContain(field);
    };
    const accepts = (cls: any, obj: any, field: string) => {
      const errors = validateSync(plainToInstance(cls, obj), {
        whitelist: true,
        forbidNonWhitelisted: true,
      });
      expect(errors.map((e) => e.property)).not.toContain(field);
    };

    it('CreateEnrollmentDto rejects non-uuid ids', () => {
      rejects(CreateEnrollmentDto, { studentId: 'nope', groupId: VALID }, 'studentId');
      rejects(CreateEnrollmentDto, { studentId: VALID, groupId: 'nope' }, 'groupId');
      accepts(CreateEnrollmentDto, { studentId: VALID, groupId: VALID }, 'studentId');
    });

    it('CreateCourseSessionDto rejects non-uuid ids on both selectors', () => {
      const base = { date: '2026-09-10', startTime: '09:00', endTime: '10:30' };
      rejects(CreateCourseSessionDto, { ...base, teachingAssignmentId: 'x', roomId: VALID }, 'teachingAssignmentId');
      rejects(CreateCourseSessionDto, { ...base, teachingAssignmentId: VALID, roomId: 'x' }, 'roomId');
      rejects(CreateCourseSessionDto, { ...base, teacherId: 'x', subjectId: VALID, groupId: VALID, roomId: VALID }, 'teacherId');
      rejects(CreateCourseSessionDto, { ...base, teacherId: VALID, subjectId: 'x', groupId: VALID, roomId: VALID }, 'subjectId');
      rejects(CreateCourseSessionDto, { ...base, teacherId: VALID, subjectId: VALID, groupId: 'x', roomId: VALID }, 'groupId');
      accepts(CreateCourseSessionDto, { ...base, teacherId: VALID, subjectId: VALID, groupId: VALID, roomId: VALID }, 'teacherId');
    });

    it('CreateScheduleDto rejects non-uuid ids', () => {
      const base = { dayOfWeek: 1, startTime: '09:00', endTime: '10:30' };
      rejects(CreateScheduleDto, { ...base, teachingAssignmentId: 'x', roomId: VALID }, 'teachingAssignmentId');
      rejects(CreateScheduleDto, { ...base, teachingAssignmentId: VALID, roomId: 'x' }, 'roomId');
    });

    it('MarkAttendanceDto rejects non-uuid ids', () => {
      rejects(MarkAttendanceDto, { courseSessionId: 'x', studentId: VALID, status: 'PRESENT' }, 'courseSessionId');
      rejects(MarkAttendanceDto, { courseSessionId: VALID, studentId: 'x', status: 'PRESENT' }, 'studentId');
    });

    it('CreateTeachingAssignmentDto rejects non-uuid ids', () => {
      rejects(CreateTeachingAssignmentDto, { teacherId: 'x', subjectId: VALID, groupId: VALID }, 'teacherId');
      rejects(CreateTeachingAssignmentDto, { teacherId: VALID, subjectId: 'x', groupId: VALID }, 'subjectId');
      rejects(CreateTeachingAssignmentDto, { teacherId: VALID, subjectId: VALID, groupId: 'x' }, 'groupId');
    });

    it('CreateGroupDto rejects non-uuid ids, including inside teacherIds', () => {
      const base = { name: 'Group A', capacity: 20 };
      rejects(CreateGroupDto, { ...base, courseTermId: 'x', teacherIds: [VALID] }, 'courseTermId');
      rejects(CreateGroupDto, { ...base, courseTermId: VALID, teacherIds: ['x'] }, 'teacherIds');
      rejects(CreateGroupDto, { ...base, courseTermId: VALID, teacherIds: [VALID], branchId: 'x' }, 'branchId');
      accepts(CreateGroupDto, { ...base, courseTermId: VALID, teacherIds: [VALID] }, 'courseTermId');
    });

    it('ListStudentsQueryDto rejects a non-uuid branch filter instead of silently returning nothing', () => {
      rejects(ListStudentsQueryDto, { branchId: 'not-a-uuid' }, 'branchId');
      accepts(ListStudentsQueryDto, { branchId: VALID }, 'branchId');
    });
  });
});
