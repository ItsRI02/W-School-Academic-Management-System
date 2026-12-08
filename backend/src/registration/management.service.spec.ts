import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '../../generated/prisma/client';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { ManagementController } from './management.controller';
import { ManagementService } from './management.service';
import { parseStudentEdit } from './management.validation';
const admin: AuthUser = {
  userId: 'admin',
  email: 'a@example.com',
  role: UserRole.ADMIN,
  branchId: 'b1',
};
const superAdmin = { ...admin, role: UserRole.SUPER_ADMIN, branchId: null };
const base = {
  firstName: 'Alex',
  lastName: 'Smith',
  dateOfBirth: '2000-01-01',
  address: 'Warsaw',
  studentPhone: '+48123456789',
  guardianPhone: null,
  educationLevel: 'BACHELOR',
  discoverySource: 'GOOGLE',
  guardians: [],
};
const guardian = {
  guardianId: null,
  firstName: 'Jane',
  lastName: 'Smith',
  phone: '+48123456788',
  email: 'jane@example.com',
  relationship: 'MOTHER',
  isPrimary: false,
};
describe('V3 academic management', () => {
  let db: any, service: ManagementService;
  beforeEach(() => {
    db = {
      branch: { findFirst: jest.fn().mockResolvedValue({ id: 'b1' }) },
      student: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 's1', branchId: 'b1', enrollments: [] }),
        update: jest.fn(),
      },
      teacher: { findFirst: jest.fn().mockResolvedValue({ id: 't1' }) },
      group: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      studentGuardian: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      guardian: {
        create: jest.fn().mockResolvedValue({ id: 'new-g' }),
        update: jest.fn(),
      },
      $transaction: jest.fn((fn) => fn(db)),
    };
    service = new ManagementService(db);
  });
  it('requires guardian for minor but accepts an adult without guardian', () => {
    expect(parseStudentEdit(base).guardians).toEqual([]);
    expect(() =>
      parseStudentEdit({
        ...base,
        dateOfBirth: new Date().toISOString().slice(0, 10),
      }),
    ).toThrow(BadRequestException);
  });
  it('validates birth dates, rejects legacy-field injection and accepts Polish levels', () => {
    expect(() =>
      parseStudentEdit({ ...base, dateOfBirth: '2025-02-30' }),
    ).toThrow(BadRequestException);
    expect(() => parseStudentEdit({ ...base, hasKit: false })).toThrow(
      BadRequestException,
    );
    expect(
      parseStudentEdit({ ...base, educationLevel: 'PRIMARY_8' }).data
        .educationLevel,
    ).toBe('PRIMARY_8');
  });
  it('derives primary phone, rejects multiple primary guardians', () => {
    const parsed = parseStudentEdit({ ...base, guardians: [guardian] });
    expect(parsed.guardians[0].isPrimary).toBe(true);
    expect(parsed.data.guardianPhone).toBe(guardian.phone);
    expect(() =>
      parseStudentEdit({
        ...base,
        guardians: [
          { ...guardian, isPrimary: true },
          { ...guardian, isPrimary: true },
        ],
      }),
    ).toThrow(BadRequestException);
  });
  it('scopes student and teacher lookups to branch and explicitly selects safe account fields', async () => {
    await service.student(admin, 's1');
    await service.teacher(admin, 't1');
    for (const method of [db.student.findFirst, db.teacher.findFirst]) {
      const args = method.mock.calls[0][0];
      expect(args.where.branchId).toBe('b1');
      expect(args.select.user.select.passwordHash).toBeUndefined();
      expect(
        args.select.user.select.approvedRegistration.select.cvStorageKey,
      ).toBeUndefined();
    }
  });
  it('super admin can look up all branches; other roles rejected', async () => {
    await service.student(superAdmin, 's1');
    expect(
      db.student.findFirst.mock.calls[0][0].where.branchId,
    ).toBeUndefined();
    await expect(
      service.teacher({ ...admin, role: UserRole.STUDENT }, 't1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('inactive branch rejected and missing student not found', async () => {
    db.branch.findFirst.mockResolvedValueOnce(null);
    await expect(service.student(admin, 's1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    db.student.findFirst.mockResolvedValueOnce(null);
    await expect(service.groups(admin, 's1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.group.findMany).not.toHaveBeenCalled();
  });
  it('group picker is scoped, filters inactive groups and paginates', async () => {
    await service.groups(admin, 's1', 'Python', '2');
    const q = db.group.findMany.mock.calls[0][0];
    expect(q.where).toMatchObject({
      branchId: 'b1',
      isActive: true,
      isDeleted: false,
      courseTerm: {
        isActive: true,
        isDeleted: false,
        course: { isActive: true, isDeleted: false },
      },
    });
    expect(q.skip).toBe(25);
    expect(q.take).toBe(25);
    expect(q.where.OR).toHaveLength(2);
    await expect(service.groups(admin, 's1', '', '-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
  it('validates all data before writes and prevents arbitrary guardian IDs', async () => {
    await expect(
      service.updateStudent(admin, 's1', {
        ...base,
        guardians: [
          { ...guardian, guardianId: '00000000-0000-4000-8000-000000000001' },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.guardian.update).not.toHaveBeenCalled();
    expect(db.student.update).not.toHaveBeenCalled();
  });
  it('updates guardian and profile in a single transaction without touching legacy data', async () => {
    const r = await service.updateStudent(admin, 's1', {
      ...base,
      guardians: [guardian],
    });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.studentGuardian.create).toHaveBeenCalledWith({
      data: {
        studentId: 's1',
        guardianId: 'new-g',
        relationship: 'MOTHER',
        isPrimary: true,
      },
    });
    const data = db.student.update.mock.calls[0][0].data;
    expect(data.guardianPhone).toBe(guardian.phone);
    for (const field of [
      'hasKit',
      'testAnglais',
      'carte',
      'note',
      'medicalCondition',
      'frenchFirstName',
      'frenchLastName',
      'userId',
      'branchId',
    ])
      expect(data).not.toHaveProperty(field);
    expect(r.id).toBe('s1');
  });
  it('soft-unlinks removed guardian without deleting the guardian record', async () => {
    db.studentGuardian.findMany.mockResolvedValue([{ guardianId: 'old-g' }]);
    await service.updateStudent(admin, 's1', base);
    expect(db.studentGuardian.updateMany).toHaveBeenCalledWith({
      where: { studentId: 's1', guardianId: { in: ['old-g'] } },
      data: { isDeleted: true },
    });
  });
  it('real RolesGuard restricts all new routes to staff', () => {
    const guard = new RolesGuard(new Reflector());
    for (const method of ['student', 'teacher', 'groups', 'updateStudent']) {
      for (const role of Object.values(UserRole)) {
        const ctx: any = {
          getHandler: () =>
            ManagementController.prototype[
              method as keyof ManagementController
            ],
          getClass: () => ManagementController,
          switchToHttp: () => ({
            getRequest: () => ({ user: { ...admin, role } }),
          }),
        };
        expect(guard.canActivate(ctx)).toBe(
          role === UserRole.ADMIN || role === UserRole.SUPER_ADMIN,
        );
      }
    }
  });
});
