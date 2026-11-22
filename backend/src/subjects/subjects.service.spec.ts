import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';

import { SubjectsService } from './subjects.service';
import { PrismaService } from '../prisma/prisma.service';

describe('SubjectsService', () => {
  let service: SubjectsService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      subject: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      courseSubject: { findMany: jest.fn() },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SubjectsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<SubjectsService>(SubjectsService);
  });

  it('excludes soft-deleted subjects from findAll', async () => {
    prisma.subject.findMany.mockResolvedValue([]);
    prisma.subject.count.mockResolvedValue(0);

    await service.findAll({ page: 1, limit: 20 });

    expect(prisma.subject.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { isDeleted: false } }),
    );
  });

  it('404s on a soft-deleted or missing subject', async () => {
    prisma.subject.findFirst.mockResolvedValue(null);

    await expect(service.findById('s1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('lists only non-deleted courses a subject belongs to', async () => {
    prisma.subject.findFirst.mockResolvedValue({ id: 's1', isDeleted: false });
    prisma.courseSubject.findMany.mockResolvedValue([
      {
        course: { id: 'c1', name: 'English A1' },
        createdAt: new Date('2026-01-01'),
      },
    ]);

    const result = await service.listCourses('s1');

    expect(prisma.courseSubject.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { subjectId: 's1', course: { isDeleted: false } },
      }),
    );
    expect(result).toEqual([
      { id: 'c1', name: 'English A1', assignedAt: new Date('2026-01-01') },
    ]);
  });
});
