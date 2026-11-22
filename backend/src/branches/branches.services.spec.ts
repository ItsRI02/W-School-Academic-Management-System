import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException } from '@nestjs/common';

import { BranchesService } from './branches.services';
import { PrismaService } from '../prisma/prisma.service';

describe('BranchesService', () => {
  let service: BranchesService;
  let prisma: {
    branch: {
      findMany: jest.Mock;
      findFirst: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    user: { count: jest.Mock };
    student: { count: jest.Mock };
    teacher: { count: jest.Mock };
    room: { count: jest.Mock };
    group: { count: jest.Mock };
  };

  beforeEach(async () => {
    prisma = {
      branch: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      user: { count: jest.fn().mockResolvedValue(0) },
      student: { count: jest.fn().mockResolvedValue(0) },
      teacher: { count: jest.fn().mockResolvedValue(0) },
      room: { count: jest.fn().mockResolvedValue(0) },
      group: { count: jest.fn().mockResolvedValue(0) },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BranchesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<BranchesService>(BranchesService);
  });

  it('excludes soft-deleted branches from findAll', async () => {
    await service.findAll();
    expect(prisma.branch.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { isDeleted: false } }),
    );
  });

  it('excludes soft-deleted branches from findById', async () => {
    prisma.branch.findFirst.mockResolvedValue(null);
    await service.findById('b1');
    expect(prisma.branch.findFirst).toHaveBeenCalledWith({
      where: { id: 'b1', isDeleted: false },
    });
  });

  it('rejects soft-delete when the branch still has active dependents', async () => {
    prisma.branch.findFirst.mockResolvedValue({ id: 'b1', isDeleted: false });
    prisma.student.count.mockResolvedValue(3);

    await expect(service.softDelete('b1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.branch.update).not.toHaveBeenCalled();
  });

  it('soft-deletes a branch with no active dependents', async () => {
    prisma.branch.findFirst.mockResolvedValue({ id: 'b1', isDeleted: false });
    prisma.branch.update.mockResolvedValue({
      id: 'b1',
      isDeleted: true,
      isActive: false,
    });

    await service.softDelete('b1');

    expect(prisma.branch.update).toHaveBeenCalledWith({
      where: { id: 'b1' },
      data: { isDeleted: true, isActive: false },
    });
  });
});
