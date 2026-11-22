import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';

import { TeachersService } from './teachers.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

/**
 * P2-007 and BUG-008 regression suite for TeacherSubject.
 *
 * syncSubjects read the current set outside the transaction and then inserted the
 * diff with a plain createMany, so two concurrent saves of the same teacher both
 * computed the same "to add" list and collided on TeacherSubject's composite
 * primary key — handing the loser a raw P2002/500 on the qualification data every
 * session check depends on.
 *
 * TeacherSubject semantics are unchanged: it is still the set of modules a teacher
 * is qualified to teach, entirely separate from TeachingAssignment, and its key
 * structure is untouched.
 */

const admin = (branchId: string): AuthUser => ({
  userId: 'u1',
  email: 'a@x.com',
  role: UserRole.ADMIN,
  branchId,
});

describe('TeachersService.syncSubjects — concurrency and atomicity', () => {
  let service: TeachersService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      teacher: {
        create: jest.fn().mockResolvedValue({ id: 't1', branchId: 'b1' }),
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 't1', branchId: 'b1', isDeleted: false }),
        update: jest.fn().mockResolvedValue({ id: 't1' }),
        findMany: jest.fn(),
        count: jest.fn(),
      },
      branch: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'b1', isActive: true, isDeleted: false }),
      },
      subject: {
        findMany: jest.fn().mockResolvedValue([
          { id: 's1', name: 'Programming', isActive: true },
          { id: 's2', name: 'AI', isActive: true },
        ]),
      },
      teacherSubject: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn(),
        createMany: jest.fn(),
      },
      $transaction: jest.fn((arg: any) =>
        typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TeachersService,
        { provide: PrismaService, useValue: prisma },
        // Only reached for a teacher that has a login account (Teachers V2).
        { provide: UsersService, useValue: {} },
      ],
    }).compile();

    service = module.get<TeachersService>(TeachersService);
  });

  // ------------------------------------------------------------------ P2-007

  it('inserts with skipDuplicates so a concurrent identical save is a no-op', async () => {
    await service.update('t1', { subjectIds: ['s1', 's2'] }, admin('b1'));

    expect(prisma.teacherSubject.createMany).toHaveBeenCalledWith({
      skipDuplicates: true,
      data: [
        { teacherId: 't1', subjectId: 's1' },
        { teacherId: 't1', subjectId: 's2' },
      ],
    });
  });

  it('reads the current set inside the transaction, so the diff is a consistent snapshot', async () => {
    await service.update('t1', { subjectIds: ['s1'] }, admin('b1'));

    // Everything ran through one interactive transaction rather than a read
    // outside it followed by a separate write batch.
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(typeof prisma.$transaction.mock.calls[0][0]).toBe('function');
    expect(prisma.teacherSubject.findMany).toHaveBeenCalled();
  });

  it('saving the identical set twice writes nothing the second time', async () => {
    prisma.teacherSubject.findMany.mockResolvedValue([
      { subjectId: 's1' },
      { subjectId: 's2' },
    ]);

    await service.update('t1', { subjectIds: ['s1', 's2'] }, admin('b1'));

    expect(prisma.teacherSubject.createMany).not.toHaveBeenCalled();
    expect(prisma.teacherSubject.deleteMany).not.toHaveBeenCalled();
  });

  it('de-duplicates a repeated id in the request instead of inserting it twice', async () => {
    await service.update('t1', { subjectIds: ['s1', 's1', 's2'] }, admin('b1'));

    expect(prisma.teacherSubject.createMany).toHaveBeenCalledWith({
      skipDuplicates: true,
      data: [
        { teacherId: 't1', subjectId: 's1' },
        { teacherId: 't1', subjectId: 's2' },
      ],
    });
  });

  // ------------------------------------------------------------------ BUG-008

  it('creates the teacher row and its subjects in one transaction', async () => {
    await service.create(
      { firstName: 'Hussein', lastName: 'A', subjectIds: ['s1'] },
      admin('b1'),
    );

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.teacher.create).toHaveBeenCalled();
    expect(prisma.teacherSubject.createMany).toHaveBeenCalled();
  });

  it('an unknown subject aborts creation, so no half-created teacher survives', async () => {
    prisma.subject.findMany.mockResolvedValue([]);

    await expect(
      service.create(
        { firstName: 'A', lastName: 'B', subjectIds: ['missing'] },
        admin('b1'),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.teacherSubject.createMany).not.toHaveBeenCalled();
  });

  it('an inactive subject aborts creation the same way', async () => {
    prisma.subject.findMany.mockResolvedValue([
      { id: 's1', name: 'Programming', isActive: false },
    ]);

    await expect(
      service.create(
        { firstName: 'A', lastName: 'B', subjectIds: ['s1'] },
        admin('b1'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.teacherSubject.createMany).not.toHaveBeenCalled();
  });

  // -------------------------------------------- TeacherSubject semantics kept

  it('a teacher can hold several modules, and the set is replaced wholesale', async () => {
    prisma.teacherSubject.findMany.mockResolvedValue([{ subjectId: 's1' }]);

    await service.update('t1', { subjectIds: ['s2'] }, admin('b1'));

    expect(prisma.teacherSubject.deleteMany).toHaveBeenCalledWith({
      where: { teacherId: 't1', subjectId: { in: ['s1'] } },
    });
    expect(prisma.teacherSubject.createMany).toHaveBeenCalledWith({
      skipDuplicates: true,
      data: [{ teacherId: 't1', subjectId: 's2' }],
    });
  });

  it('clearing every module is allowed — a teacher with zero qualifications is valid', async () => {
    prisma.teacherSubject.findMany.mockResolvedValue([
      { subjectId: 's1' },
      { subjectId: 's2' },
    ]);

    await service.update('t1', { subjectIds: [] }, admin('b1'));

    expect(prisma.teacherSubject.deleteMany).toHaveBeenCalledWith({
      where: { teacherId: 't1', subjectId: { in: ['s1', 's2'] } },
    });
    expect(prisma.teacherSubject.createMany).not.toHaveBeenCalled();
  });

  it('omitting subjectIds leaves the qualification set completely untouched', async () => {
    await service.update('t1', { firstName: 'Renamed' }, admin('b1'));

    expect(prisma.subject.findMany).not.toHaveBeenCalled();
    expect(prisma.teacherSubject.findMany).not.toHaveBeenCalled();
    expect(prisma.teacherSubject.createMany).not.toHaveBeenCalled();
    expect(prisma.teacherSubject.deleteMany).not.toHaveBeenCalled();
  });
});
