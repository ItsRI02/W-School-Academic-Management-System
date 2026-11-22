import { Test, TestingModule } from '@nestjs/testing';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';

import { GuardiansService } from './guardians.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

const admin = (branchId: string): AuthUser => ({
  userId: 'u1',
  email: 'a@x.com',
  role: UserRole.ADMIN,
  branchId,
});

describe('GuardiansService', () => {
  let service: GuardiansService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      guardian: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      student: { findFirst: jest.fn() },
      studentGuardian: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GuardiansService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<GuardiansService>(GuardiansService);
  });

  it('links a guardian to a student (many-to-many)', async () => {
    prisma.guardian.findFirst.mockResolvedValue({
      id: 'gd1',
      isDeleted: false,
    });
    prisma.student.findFirst.mockResolvedValue({
      id: 's1',
      branchId: 'b1',
      isDeleted: false,
    });
    prisma.studentGuardian.findUnique.mockResolvedValue(null);
    prisma.studentGuardian.findMany.mockResolvedValue([]);

    await service.link(
      'gd1',
      's1',
      { relationship: 'FATHER' } as any,
      admin('b1'),
    );

    expect(prisma.studentGuardian.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ studentId: 's1', guardianId: 'gd1' }),
      }),
    );
  });

  it('rejects a duplicate active link', async () => {
    prisma.guardian.findFirst.mockResolvedValue({
      id: 'gd1',
      isDeleted: false,
    });
    prisma.student.findFirst.mockResolvedValue({
      id: 's1',
      branchId: 'b1',
      isDeleted: false,
    });
    prisma.studentGuardian.findUnique.mockResolvedValue({
      studentId: 's1',
      guardianId: 'gd1',
      isDeleted: false,
    });

    await expect(
      service.link('gd1', 's1', { relationship: 'FATHER' } as any, admin('b1')),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.studentGuardian.create).not.toHaveBeenCalled();
  });

  it('reactivates a previously unlinked pair instead of erroring', async () => {
    prisma.guardian.findFirst.mockResolvedValue({
      id: 'gd1',
      isDeleted: false,
    });
    prisma.student.findFirst.mockResolvedValue({
      id: 's1',
      branchId: 'b1',
      isDeleted: false,
    });
    prisma.studentGuardian.findUnique.mockResolvedValue({
      studentId: 's1',
      guardianId: 'gd1',
      isDeleted: true,
    });
    prisma.studentGuardian.findMany.mockResolvedValue([]);

    await service.link(
      'gd1',
      's1',
      { relationship: 'MOTHER' } as any,
      admin('b1'),
    );

    expect(prisma.studentGuardian.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          isDeleted: false,
          relationship: 'MOTHER',
        }),
      }),
    );
    expect(prisma.studentGuardian.create).not.toHaveBeenCalled();
  });

  it('unlink is a soft-unlink — record preserved with isDeleted true', async () => {
    prisma.guardian.findFirst.mockResolvedValue({
      id: 'gd1',
      isDeleted: false,
    });
    prisma.student.findFirst.mockResolvedValue({
      id: 's1',
      branchId: 'b1',
      isDeleted: false,
    });
    prisma.studentGuardian.findUnique.mockResolvedValue({
      studentId: 's1',
      guardianId: 'gd1',
      isDeleted: false,
    });
    prisma.studentGuardian.findMany.mockResolvedValue([]);

    await service.unlink('gd1', 's1', admin('b1'));

    expect(prisma.studentGuardian.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { isDeleted: true } }),
    );
  });

  it('rejects linking a student from another branch', async () => {
    prisma.guardian.findFirst.mockResolvedValue({
      id: 'gd1',
      isDeleted: false,
    });
    prisma.student.findFirst.mockResolvedValue({
      id: 's1',
      branchId: 'b2',
      isDeleted: false,
    });

    await expect(
      service.link('gd1', 's1', { relationship: 'FATHER' } as any, admin('b1')),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('404s unlinking a pair that was never linked', async () => {
    prisma.guardian.findFirst.mockResolvedValue({
      id: 'gd1',
      isDeleted: false,
    });
    prisma.student.findFirst.mockResolvedValue({
      id: 's1',
      branchId: 'b1',
      isDeleted: false,
    });
    prisma.studentGuardian.findUnique.mockResolvedValue(null);

    await expect(
      service.unlink('gd1', 's1', admin('b1')),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
