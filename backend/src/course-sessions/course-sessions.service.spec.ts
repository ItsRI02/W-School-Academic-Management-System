import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException } from '@nestjs/common';

import { CourseSessionsService } from './course-sessions.service';
import { PrismaService } from '../prisma/prisma.service';
import { TeachingAssignmentsService } from '../teaching-assignments/teaching-assignments.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

const admin = (branchId: string): AuthUser => ({
  userId: 'u1',
  email: 'a@x.com',
  role: UserRole.ADMIN,
  branchId,
});

describe('CourseSessionsService', () => {
  let service: CourseSessionsService;
  let prisma: any;
  let tx: any;

  beforeEach(async () => {
    // create() now resolves the assignment and the room *inside* the transaction so
    // a failure rolls back any assignment it had to provision (P2-003), so those
    // lookups run on the tx client. The stubs are shared with `prisma` so existing
    // tests that override prisma.teachingAssignment.findFirst still drive them.
    const teachingAssignment = {
      findFirst: jest.fn().mockResolvedValue({
        id: 'ta1',
        groupId: 'g1',
        teacherId: 't1',
        subjectId: 's1',
        isDeleted: false,
        group: {
          id: 'g1',
          branchId: 'b1',
          isDeleted: false,
          isActive: true,
          courseTerm: {
            isDeleted: false,
            course: { isDeleted: false, isActive: true },
          },
        },
        teacher: { id: 't1', isDeleted: false, isActive: true },
        subject: { id: 's1', isDeleted: false, isActive: true },
      }),
    };
    const teacherSubject = {
      findUnique: jest
        .fn()
        .mockResolvedValue({ teacherId: 't1', subjectId: 's1' }),
    };
    const room = {
      findFirst: jest.fn().mockResolvedValue({
        id: 'r1',
        branchId: 'b1',
        isDeleted: false,
        isActive: true,
      }),
    };

    tx = {
      courseSession: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
      },
      teachingAssignment,
      teacherSubject,
      room,
    };
    prisma = {
      teachingAssignment,
      teacherSubject,
      room,
      courseSession: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      $transaction: jest.fn((cb) => cb(tx)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CourseSessionsService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: TeachingAssignmentsService,
          useValue: { resolveForSessionWithin: jest.fn() },
        },
      ],
    }).compile();

    service = module.get<CourseSessionsService>(CourseSessionsService);
  });

  it('rejects invalid time ranges', async () => {
    await expect(
      service.create(
        {
          teachingAssignmentId: 'ta1',
          roomId: 'r1',
          date: '2026-09-10',
          startTime: '10:00',
          endTime: '09:00',
        } as any,
        admin('b1'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects scheduling under a soft-deleted course', async () => {
    prisma.teachingAssignment.findFirst.mockResolvedValue({
      id: 'ta1',
      groupId: 'g1',
      teacherId: 't1',
      isDeleted: false,
      group: {
        id: 'g1',
        branchId: 'b1',
        isDeleted: false,
        courseTerm: {
          isDeleted: false,
          course: { isDeleted: true, isActive: true },
        },
      },
      teacher: { id: 't1', isDeleted: false, isActive: true },
    });

    await expect(
      service.create(
        {
          teachingAssignmentId: 'ta1',
          roomId: 'r1',
          date: '2026-09-10',
          startTime: '09:00',
          endTime: '10:00',
        } as any,
        admin('b1'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a room conflict on the same date', async () => {
    tx.courseSession.findMany
      .mockResolvedValueOnce([]) // group
      .mockResolvedValueOnce([{ startTime: '09:00', endTime: '10:30' }]) // room — overlaps
      .mockResolvedValueOnce([]); // teacher

    await expect(
      service.create(
        {
          teachingAssignmentId: 'ta1',
          roomId: 'r1',
          date: '2026-09-10',
          startTime: '09:30',
          endTime: '11:00',
        } as any,
        admin('b1'),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.courseSession.create).not.toHaveBeenCalled();
  });

  it('rejects a group conflict on the same date', async () => {
    tx.courseSession.findMany
      .mockResolvedValueOnce([{ startTime: '09:00', endTime: '10:30' }]) // group — overlaps
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    await expect(
      service.create(
        {
          teachingAssignmentId: 'ta1',
          roomId: 'r1',
          date: '2026-09-10',
          startTime: '10:00',
          endTime: '11:00',
        } as any,
        admin('b1'),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('cancel preserves the record and only flips status', async () => {
    prisma.courseSession.findFirst.mockResolvedValue({
      id: 'cs1',
      status: 'SCHEDULED',
      group: { branchId: 'b1' },
    });
    prisma.courseSession.update.mockResolvedValue({
      id: 'cs1',
      status: 'CANCELLED',
    });

    const result = await service.cancel('cs1', admin('b1'));

    expect(prisma.courseSession.update).toHaveBeenCalledWith({
      where: { id: 'cs1' },
      data: { status: 'CANCELLED' },
    });
    expect(result.status).toBe('CANCELLED');
  });
});
