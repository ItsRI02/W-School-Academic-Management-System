import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';

import { RoomsService } from './rooms.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

const admin = (branchId: string): AuthUser => ({
  userId: 'u1',
  email: 'a@x.com',
  role: UserRole.ADMIN,
  branchId,
});
const superAdmin: AuthUser = {
  userId: 'u2',
  email: 'sa@x.com',
  role: UserRole.SUPER_ADMIN,
  branchId: null,
};

describe('RoomsService', () => {
  let service: RoomsService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      room: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      branch: { findFirst: jest.fn() },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [RoomsService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<RoomsService>(RoomsService);
  });

  it("creates a room scoped to the ADMIN caller's own branch", async () => {
    prisma.branch.findFirst.mockResolvedValue({
      id: 'b1',
      isActive: true,
      isDeleted: false,
    });
    prisma.room.create.mockResolvedValue({ id: 'r1', branchId: 'b1' });

    await service.create({ name: 'Room 101' }, admin('b1'));

    expect(prisma.room.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ branchId: 'b1' }),
      }),
    );
  });

  it('rejects an ADMIN accessing a room from another branch', async () => {
    prisma.room.findFirst.mockResolvedValue({
      id: 'r1',
      branchId: 'b2',
      isDeleted: false,
    });

    await expect(service.findById('r1', admin('b1'))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('allows SUPER_ADMIN to access a room from any branch', async () => {
    prisma.room.findFirst.mockResolvedValue({
      id: 'r1',
      branchId: 'b2',
      isDeleted: false,
    });

    await expect(service.findById('r1', superAdmin)).resolves.toEqual(
      expect.objectContaining({ id: 'r1' }),
    );
  });

  it('excludes soft-deleted rooms', async () => {
    prisma.room.findFirst.mockResolvedValue(null);

    await expect(service.findById('r1', admin('b1'))).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.room.findFirst).toHaveBeenCalledWith({
      where: { id: 'r1', isDeleted: false },
    });
  });
});
