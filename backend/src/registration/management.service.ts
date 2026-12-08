import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { parseStudentEdit } from './management.validation';
import { withSerializableRetry } from '../common/transaction-retry.util';
import { AuthUser } from '../auth/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';

// Deliberate allowlist: never send password hashes, token versions or CV storage paths.
const accountSelect = {
  id: true,
  email: true,
  role: true,
  isActive: true,
  isDeleted: true,
  lastLoginAt: true,
  accountActivation: {
    select: {
      mustChangePassword: true,
      expiresAt: true,
      emailStatus: true,
      emailSentAt: true,
    },
  },
  approvedRegistration: {
    select: {
      id: true,
      applicantRole: true,
      cvOriginalName: true,
      cvSizeBytes: true,
    },
  },
} satisfies Prisma.UserSelect;

@Injectable()
export class ManagementService {
  constructor(private readonly db: PrismaService) {}
  private async scope(actor: AuthUser, db: Prisma.TransactionClient = this.db) {
    if (actor.role === UserRole.SUPER_ADMIN) return {};
    if (actor.role !== UserRole.ADMIN || !actor.branchId)
      throw new ForbiddenException();
    const branch = await db.branch.findFirst({
      where: { id: actor.branchId, isActive: true, isDeleted: false },
      select: { id: true },
    });
    if (!branch) throw new ForbiddenException('Your branch is inactive.');
    return { branchId: actor.branchId };
  }
  async student(actor: AuthUser, id: string) {
    const row = await this.db.student.findFirst({
      where: { id, isDeleted: false, ...(await this.scope(actor)) },
      select: {
        id: true,
        branchId: true,
        branch: { select: { name: true } },
        user: { select: accountSelect },
        enrollments: {
          where: {
            isDeleted: false,
            status: 'ACTIVE',
            group: { isDeleted: false },
          },
          orderBy: { enrolledAt: 'desc' },
          select: {
            id: true,
            status: true,
            group: { select: { id: true, name: true } },
            course: { select: { id: true, name: true } },
            courseTerm: { select: { name: true } },
          },
        },
      },
    });
    if (!row) throw new NotFoundException('Student not found.');
    return row;
  }
  async updateStudent(actor: AuthUser, id: string, body: unknown) {
    const { data, guardians } = parseStudentEdit(body);
    return withSerializableRetry(() =>
      this.db.$transaction(
        async (tx) => {
          const student = await tx.student.findFirst({
            where: { id, isDeleted: false, ...(await this.scope(actor, tx)) },
            select: { id: true },
          });
          if (!student) throw new NotFoundException('Student not found.');
          const links = await tx.studentGuardian.findMany({
            where: {
              studentId: id,
              isDeleted: false,
              guardian: { isDeleted: false },
            },
            select: { guardianId: true },
          });
          const existing = new Set(links.map((l) => l.guardianId));
          // A caller cannot inject an unrelated guardian ID into this edit.
          if (
            guardians.some((g) => g.guardianId && !existing.has(g.guardianId))
          )
            throw new BadRequestException(
              'Guardian links changed. Reopen the student profile.',
            );
          const kept: string[] = [];
          for (const g of guardians) {
            const details = {
              firstName: g.firstName,
              lastName: g.lastName,
              phone: g.phone,
              email: g.email,
            };
            let guardianId = g.guardianId;
            if (guardianId) {
              await tx.guardian.update({
                where: { id: guardianId },
                data: details,
              });
              await tx.studentGuardian.update({
                where: { studentId_guardianId: { studentId: id, guardianId } },
                data: { relationship: g.relationship, isPrimary: g.isPrimary },
              });
            } else {
              const guardian = await tx.guardian.create({
                data: details,
                select: { id: true },
              });
              guardianId = guardian.id;
              await tx.studentGuardian.create({
                data: {
                  studentId: id,
                  guardianId,
                  relationship: g.relationship,
                  isPrimary: g.isPrimary,
                },
              });
            }
            kept.push(guardianId);
          }
          const removed = [...existing].filter((g) => !kept.includes(g));
          if (removed.length)
            await tx.studentGuardian.updateMany({
              where: { studentId: id, guardianId: { in: removed } },
              data: { isDeleted: true },
            });
          await tx.student.update({ where: { id }, data });
          return { id, ...data };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  }
  async teacher(actor: AuthUser, id: string) {
    const row = await this.db.teacher.findFirst({
      where: { id, isDeleted: false, ...(await this.scope(actor)) },
      select: {
        id: true,
        branch: { select: { name: true } },
        dateOfBirth: true,
        address: true,
        phone: true,
        email: true,
        teachingExperience: true,
        isActive: true,
        user: { select: accountSelect },
      },
    });
    if (!row) throw new NotFoundException('Teacher not found.');
    return row;
  }
  async groups(actor: AuthUser, id: string, search?: string, page?: string) {
    if (search !== undefined && typeof search !== 'string')
      throw new BadRequestException('Invalid search.');
    if (page !== undefined && typeof page !== 'string')
      throw new BadRequestException('Invalid page.');
    const p = Number(page ?? '1');
    if (!Number.isSafeInteger(p) || p < 1 || p > 10000)
      throw new BadRequestException('Invalid page.');
    const student = await this.student(actor, id);
    const q = (search || '').trim().slice(0, 100);
    const where: Prisma.GroupWhereInput = {
      branchId: student.branchId,
      isDeleted: false,
      isActive: true,
      courseTerm: {
        isDeleted: false,
        isActive: true,
        course: { isDeleted: false, isActive: true },
      },
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              {
                courseTerm: {
                  course: { name: { contains: q, mode: 'insensitive' } },
                },
              },
            ],
          }
        : {}),
    };
    const [data, total] = await Promise.all([
      this.db.group.findMany({
        where,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (p - 1) * 25,
        take: 25,
        select: {
          id: true,
          name: true,
          capacity: true,
          courseTerm: {
            select: {
              name: true,
              course: { select: { id: true, name: true } },
            },
          },
          _count: {
            select: {
              enrollments: { where: { isDeleted: false, status: 'ACTIVE' } },
            },
          },
        },
      }),
      this.db.group.count({ where }),
    ]);
    return { data, total, page: p, limit: 25 };
  }
}
