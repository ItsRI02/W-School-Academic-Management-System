import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException } from '@nestjs/common';

import { SchedulesService } from './schedules.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

const admin = (branchId: string): AuthUser => ({
  userId: 'u1',
  email: 'a@x.com',
  role: UserRole.ADMIN,
  branchId,
});

describe('SchedulesService', () => {
  let service: SchedulesService;
  let prisma: any;
  let tx: any;

  beforeEach(async () => {
    tx = {
      schedule: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
      },
    };
    prisma = {
      // Schedule creation now runs the same assignment preconditions as session
      // creation (P2-005), so the fixture carries the course term, the course and
      // the subject that the shared helper inspects.
      teachingAssignment: {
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
      },
      teacherSubject: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ teacherId: 't1', subjectId: 's1' }),
      },
      room: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'r1',
          branchId: 'b1',
          isDeleted: false,
          isActive: true,
        }),
      },
      schedule: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      $transaction: jest.fn((cb) => cb(tx)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SchedulesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<SchedulesService>(SchedulesService);
  });

  it('rejects endTime not after startTime', async () => {
    await expect(
      service.create(
        {
          teachingAssignmentId: 'ta1',
          roomId: 'r1',
          dayOfWeek: 1,
          startTime: '10:00',
          endTime: '09:00',
        } as any,
        admin('b1'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a room booking that overlaps an existing slot in the same room', async () => {
    tx.schedule.findMany
      .mockResolvedValueOnce([]) // group slots
      .mockResolvedValueOnce([{ startTime: '09:00', endTime: '10:30' }]) // room slots — overlaps
      .mockResolvedValueOnce([]); // teacher slots

    await expect(
      service.create(
        {
          teachingAssignmentId: 'ta1',
          roomId: 'r1',
          dayOfWeek: 1,
          startTime: '09:30',
          endTime: '11:00',
        } as any,
        admin('b1'),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.schedule.create).not.toHaveBeenCalled();
  });

  it('rejects a teacher double-booking across different groups/rooms', async () => {
    tx.schedule.findMany
      .mockResolvedValueOnce([]) // group slots
      .mockResolvedValueOnce([]) // room slots
      .mockResolvedValueOnce([{ startTime: '09:00', endTime: '10:30' }]); // teacher slots — overlaps

    await expect(
      service.create(
        {
          teachingAssignmentId: 'ta1',
          roomId: 'r1',
          dayOfWeek: 1,
          startTime: '10:00',
          endTime: '11:00',
        } as any,
        admin('b1'),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('allows a non-overlapping slot on the same day', async () => {
    tx.schedule.findMany.mockResolvedValue([
      { startTime: '09:00', endTime: '10:30' },
    ]);
    tx.schedule.create.mockResolvedValue({ id: 's1' });

    const result = await service.create(
      {
        teachingAssignmentId: 'ta1',
        roomId: 'r1',
        dayOfWeek: 1,
        startTime: '11:00',
        endTime: '12:00',
      },
      admin('b1'),
    );
    expect(result).toEqual({ id: 's1' });
  });

  it('rejects a room from a different branch than the group', async () => {
    prisma.room.findFirst.mockResolvedValue({
      id: 'r2',
      branchId: 'b2',
      isDeleted: false,
      isActive: true,
    });

    await expect(
      service.create(
        {
          teachingAssignmentId: 'ta1',
          roomId: 'r2',
          dayOfWeek: 1,
          startTime: '09:00',
          endTime: '10:00',
        } as any,
        admin('b1'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
