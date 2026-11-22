import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { CoursesService } from './courses.service';
import { PrismaService } from '../prisma/prisma.service';

describe('CoursesService', () => {
  let service: CoursesService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      course: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      subject: { findFirst: jest.fn() },
      courseSubject: {
        findMany: jest.fn(),
        create: jest.fn(),
        findUnique: jest.fn(),
        delete: jest.fn(),
      },
      courseTeacher: { findMany: jest.fn() },
      group: { groupBy: jest.fn() },
      branch: { findMany: jest.fn() },
      courseTerm: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      // The transaction client is the same mock: what matters is which calls are made.
      $transaction: jest.fn((work: any) => work(prisma)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [CoursesService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<CoursesService>(CoursesService);
  });

  describe('creating a course', () => {
    it('creates the course with the given fields, active and without a specialization by default', async () => {
      prisma.course.findFirst.mockResolvedValue(null);
      prisma.course.create.mockResolvedValue({ id: 'c1', name: 'Python' });

      await expect(service.create({ name: 'Python' })).resolves.toEqual({
        id: 'c1',
        name: 'Python',
      });
      expect(prisma.course.create).toHaveBeenCalledWith({
        data: {
          name: 'Python',
          description: undefined,
          isActive: true,
          specializations: [],
        },
      });
      // No deleted course held the name, so nothing else was written.
      expect(prisma.course.update).not.toHaveBeenCalled();
    });

    it('a name held only by a deleted course is handed over instead of answering "already exists"', async () => {
      prisma.course.findFirst.mockResolvedValue({
        id: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
      });
      prisma.course.create.mockResolvedValue({ id: 'c2', name: 'English A1' });

      await service.create({ name: 'English A1' });

      // Only deleted rows are ever looked for…
      expect(prisma.course.findFirst).toHaveBeenCalledWith({
        where: { name: 'English A1', isDeleted: true },
        select: { id: true },
      });
      // …and the deleted one keeps its row, recognisable, under a freed name.
      expect(prisma.course.update).toHaveBeenCalledWith({
        where: { id: '3fa85f64-5717-4562-b3fc-2c963f66afa6' },
        data: { name: 'English A1 (deleted 3fa85f64)' },
      });
      expect(prisma.course.create).toHaveBeenCalledTimes(1);
    });

    it('keeps the archived name within the 150-character limit', async () => {
      const long = 'x'.repeat(150);
      prisma.course.findFirst.mockResolvedValue({ id: 'abcdef12-0000' });
      prisma.course.create.mockResolvedValue({});

      await service.create({ name: long });

      const archived = prisma.course.update.mock.calls[0][0].data.name;
      expect(archived).toHaveLength(150);
      expect(archived.endsWith(' (deleted abcdef12)')).toBe(true);
    });

    it('a name held by a live course is still a conflict', async () => {
      prisma.course.findFirst.mockResolvedValue(null);
      prisma.course.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      await expect(service.create({ name: 'Python' })).rejects.toThrow(
        ConflictException,
      );
    });

    it('any other database failure is not disguised as a conflict', async () => {
      prisma.course.findFirst.mockResolvedValue(null);
      // What an unmigrated database answers when a column is missing.
      const missingColumn = new Prisma.PrismaClientKnownRequestError(
        'The column `specialization` does not exist in the current database.',
        { code: 'P2022', clientVersion: 'test' },
      );
      prisma.course.create.mockRejectedValue(missingColumn);

      await expect(service.create({ name: 'Python' })).rejects.toBe(
        missingColumn,
      );
    });

    it("renaming a course onto a deleted course's name works the same way", async () => {
      prisma.course.findFirst
        .mockResolvedValueOnce({ id: 'c1', isDeleted: false }) // findById
        .mockResolvedValueOnce({ id: 'deadbeef-1111' }); // the deleted holder
      prisma.course.update.mockResolvedValue({ id: 'c1', name: 'Arduino' });

      await service.update('c1', { name: 'Arduino' });

      expect(prisma.course.update).toHaveBeenNthCalledWith(1, {
        where: { id: 'deadbeef-1111' },
        data: { name: 'Arduino (deleted deadbeef)' },
      });
      expect(prisma.course.update).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ where: { id: 'c1' } }),
      );
    });

    it('creates a course with several specializations, and leaves them alone on an unrelated update', async () => {
      prisma.course.findFirst.mockResolvedValue(null);
      prisma.course.create.mockResolvedValue({ id: 'c9' });
      await service.create({
        name: 'Robotics with Python',
        specializations: ['ROBOTICS', 'CODING'],
      });
      expect(
        prisma.course.create.mock.calls[0][0].data.specializations,
      ).toEqual(['CODING', 'ROBOTICS']);

      prisma.course.findFirst.mockResolvedValueOnce({ id: 'c9' });
      prisma.course.update.mockResolvedValue({ id: 'c9' });
      await service.update('c9', { description: 'new text' });
      // undefined = "do not touch": Prisma leaves the stored list as it is.
      expect(
        prisma.course.update.mock.calls[0][0].data.specializations,
      ).toBeUndefined();

      prisma.course.findFirst.mockResolvedValueOnce({ id: 'c9' });
      await service.update('c9', { specializations: [] });
      expect(
        prisma.course.update.mock.calls[1][0].data.specializations,
      ).toEqual([]);
    });

    it('an update that does not touch the name never looks at deleted courses', async () => {
      prisma.course.findFirst.mockResolvedValueOnce({ id: 'c1' });
      prisma.course.update.mockResolvedValue({ id: 'c1' });

      // Sent twice and out of order: stored once each, in the enum's order.
      await service.update('c1', {
        specializations: ['ROBOTICS', 'CODING', 'ROBOTICS'],
      });

      expect(prisma.course.findFirst).toHaveBeenCalledTimes(1);
      expect(prisma.course.update).toHaveBeenCalledTimes(1);
      expect(
        prisma.course.update.mock.calls[0][0].data.specializations,
      ).toEqual(['CODING', 'ROBOTICS']);
    });
  });

  it('reports every branch running an active group for the course (multi-branch availability)', async () => {
    prisma.course.findFirst.mockResolvedValue({ id: 'c1', isDeleted: false });
    prisma.group.groupBy.mockResolvedValue([
      { branchId: 'b1', _count: { _all: 2 } },
      { branchId: 'b2', _count: { _all: 1 } },
    ]);
    prisma.branch.findMany.mockResolvedValue([
      { id: 'b1', name: 'Chlef' },
      { id: 'b2', name: 'Oran' },
    ]);

    const result = await service.listBranches('c1');

    expect(result).toEqual([
      { branchId: 'b1', branchName: 'Chlef', activeGroupCount: 2 },
      { branchId: 'b2', branchName: 'Oran', activeGroupCount: 1 },
    ]);
  });

  it('lists multiple subjects attached to a course', async () => {
    prisma.course.findFirst.mockResolvedValue({ id: 'c1', isDeleted: false });
    prisma.courseSubject.findMany.mockResolvedValue([
      { subject: { id: 's1', name: 'Grammar' }, createdAt: new Date() },
      { subject: { id: 's2', name: 'Speaking' }, createdAt: new Date() },
    ]);

    const result = await service.listSubjects('c1');
    expect(result).toHaveLength(2);
    expect(result.map((r) => r.name)).toEqual(['Grammar', 'Speaking']);
  });

  it('lists multiple teachers rostered on a course', async () => {
    prisma.course.findFirst.mockResolvedValue({ id: 'c1', isDeleted: false });
    prisma.courseTeacher.findMany.mockResolvedValue([
      {
        teacher: { id: 't1', firstName: 'A', lastName: 'B', branchId: 'b1' },
        createdAt: new Date(),
      },
      {
        teacher: { id: 't2', firstName: 'C', lastName: 'D', branchId: 'b2' },
        createdAt: new Date(),
      },
    ]);

    const result = await service.listTeachers('c1');
    expect(result).toHaveLength(2);
  });

  it('rejects a term whose endDate is not after startDate', async () => {
    prisma.course.findFirst.mockResolvedValue({
      id: 'c1',
      isDeleted: false,
      isActive: true,
    });

    await expect(
      service.createTerm('c1', {
        name: 'Bad Term',
        startDate: '2026-09-10',
        endDate: '2026-09-01',
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.courseTerm.create).not.toHaveBeenCalled();
  });

  it('rejects attaching a subject to a soft-deleted/missing course', async () => {
    prisma.course.findFirst.mockResolvedValue(null);

    await expect(service.addSubject('missing', 's1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
