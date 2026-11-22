import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { Prisma, UserRole } from '../../generated/prisma/client';
import {
  assertBranchAccess,
  assertBranchActive,
  resolveBranchId,
} from '../common/branch-scope.util';
import { rethrowAsConflict } from '../common/prisma-error.util';
import { CreateGroupDto } from './dto/create-group.dto';
import { UpdateGroupDto } from './dto/update-group.dto';
import { ListGroupsQueryDto } from './dto/list-groups-query.dto';

@Injectable()
export class GroupsService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertTermUsable(courseTermId: string) {
    const term = await this.prisma.courseTerm.findFirst({
      where: { id: courseTermId, isDeleted: false },
      include: { course: true },
    });
    if (!term) {
      throw new BadRequestException('Course term not found');
    }
    if (term.course.isDeleted) {
      throw new BadRequestException('Course is deleted');
    }
    if (!term.course.isActive) {
      throw new BadRequestException('Course is not active');
    }
    return term;
  }

  /**
   * A Group has no direct teacher relation in the schema — "this teacher
   * belongs to this group" is expressed by giving the teacher a
   * TeachingAssignment row for every subject they are currently registered
   * to teach (TeacherSubject), scoped to this group. This is what lets a
   * Session/Schedule later offer "this group's teachers" → "that teacher's
   * modules" as two independent, backend-verified pickers, without ever
   * asking for a teacher+subject pair while the Group itself is being
   * created. A teacher with zero registered subjects yet produces no rows
   * (and so is not selectable for a Session until they have at least one
   * subject) — there is no other schema-safe way to record bare membership.
   */
  private async syncTeachers(
    tx: Prisma.TransactionClient,
    groupId: string,
    branchId: string,
    teacherIds: string[],
    removeUnlisted: boolean,
  ) {
    const uniqueIds = Array.from(new Set(teacherIds));

    const teachers = await tx.teacher.findMany({
      where: { id: { in: uniqueIds }, isDeleted: false },
    });
    const foundIds = new Set(teachers.map((t) => t.id));
    const missing = uniqueIds.filter((id) => !foundIds.has(id));
    if (missing.length > 0) {
      throw new NotFoundException(`Teacher not found: ${missing.join(', ')}`);
    }
    const inactive = teachers.filter((t) => !t.isActive);
    if (inactive.length > 0) {
      throw new BadRequestException(
        `Teacher is not active: ${inactive.map((t) => `${t.firstName} ${t.lastName}`).join(', ')}`,
      );
    }
    const wrongBranch = teachers.filter((t) => t.branchId !== branchId);
    if (wrongBranch.length > 0) {
      throw new BadRequestException(
        `Teacher's branch does not match the group's branch: ${wrongBranch.map((t) => `${t.firstName} ${t.lastName}`).join(', ')}`,
      );
    }

    const subjectLinks = await tx.teacherSubject.findMany({
      where: { teacherId: { in: uniqueIds } },
    });

    // Read soft-deleted assignments too. Removing a teacher from a group only sets
    // isDeleted, and TeachingAssignment_teacherId_subjectId_groupId_key is a plain
    // unique index (not a partial one — Enrollment is the only partial index in the
    // schema), so a soft-deleted row still occupies the triple. Looking only at live
    // rows made a re-added teacher look brand new and the insert died on P2002 -> 500
    // (P2-001). Reactivating instead is also what TeachingAssignmentsService.create
    // already does for the same reason.
    const allAssignments = await tx.teachingAssignment.findMany({
      where: { groupId },
    });
    const byKey = new Map(
      allAssignments.map((a) => [`${a.teacherId}:${a.subjectId}`, a]),
    );

    const toCreate: { teacherId: string; subjectId: string; groupId: string }[] =
      [];
    const toReactivate: string[] = [];
    for (const link of subjectLinks) {
      const existing = byKey.get(`${link.teacherId}:${link.subjectId}`);
      if (!existing) {
        toCreate.push({
          teacherId: link.teacherId,
          subjectId: link.subjectId,
          groupId,
        });
      } else if (existing.isDeleted) {
        toReactivate.push(existing.id);
      }
    }

    const removedIds: string[] = [];
    if (removeUnlisted) {
      const nextIds = new Set(uniqueIds);
      for (const a of allAssignments) {
        if (!a.isDeleted && !nextIds.has(a.teacherId)) removedIds.push(a.id);
      }
    }

    if (toReactivate.length > 0) {
      await tx.teachingAssignment.updateMany({
        where: { id: { in: toReactivate } },
        data: { isDeleted: false },
      });
    }
    if (toCreate.length > 0) {
      // skipDuplicates makes a concurrent identical save a no-op instead of a P2002,
      // which the reactivate pass above cannot cover on its own: two admins adding
      // the same teacher at once both see no row and both insert.
      await tx.teachingAssignment.createMany({
        data: toCreate,
        skipDuplicates: true,
      });
    }
    if (removedIds.length > 0) {
      await tx.teachingAssignment.updateMany({
        where: { id: { in: removedIds } },
        data: { isDeleted: true },
      });
    }
  }

  async create(dto: CreateGroupDto, user: AuthUser) {
    const branchId = resolveBranchId(user, dto.branchId);
    await assertBranchActive(this.prisma, branchId);
    await this.assertTermUsable(dto.courseTermId);

    // One transaction: the group row and its teacher assignments commit together, so
    // a rejected teacher can no longer leave behind an invisible group that has
    // already consumed the name and blocks the retry with a 409 (BUG-008).
    return this.prisma.$transaction(async (tx) => {
      let group;
      try {
        group = await tx.group.create({
          data: {
            courseTermId: dto.courseTermId,
            branchId,
            name: dto.name,
            capacity: dto.capacity,
            isActive: dto.isActive ?? true,
          },
        });
      } catch (error) {
        rethrowAsConflict(
          error,
          'A group with this name already exists in this term for this branch',
        );
      }

      await this.syncTeachers(tx, group.id, branchId, dto.teacherIds, false);

      return group;
    });
  }

  async findAll(query: ListGroupsQueryDto, user: AuthUser) {
    const branchId =
      user.role === UserRole.ADMIN ? user.branchId : query.branchId;
    if (user.role === UserRole.ADMIN && !branchId) {
      return {
        data: [],
        meta: { page: 1, limit: query.limit ?? 20, total: 0, pageCount: 0 },
      };
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where = {
      isDeleted: false,
      ...(branchId ? { branchId } : {}),
      ...(query.courseTermId ? { courseTermId: query.courseTermId } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.group.findMany({
        where,
        // This list feeds the group cards and dashboard. Count from the
        // database, never from the frontend's separately paginated cache.
        include: {
          _count: {
            select: {
              enrollments: {
                where: {
                  status: 'ACTIVE',
                  isDeleted: false,
                  student: { isDeleted: false },
                },
              },
            },
          },
        },
        orderBy: { name: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.group.count({ where }),
    ]);

    const data = rows.map(({ _count, ...group }) => ({
      ...group,
      activeStudentCount: _count.enrollments,
    }));

    return {
      data,
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  async findById(id: string, user: AuthUser) {
    const group = await this.prisma.group.findFirst({
      where: { id, isDeleted: false },
    });
    if (!group) {
      throw new NotFoundException('Group not found');
    }
    assertBranchAccess(user, group.branchId);
    return group;
  }

  async update(id: string, dto: UpdateGroupDto, user: AuthUser) {
    const group = await this.findById(id, user);

    return this.prisma.$transaction(async (tx) => {
      let updated;
      try {
        updated = await tx.group.update({
          where: { id },
          data: {
            name: dto.name,
            capacity: dto.capacity,
            isActive: dto.isActive,
          },
        });
      } catch (error) {
        rethrowAsConflict(
          error,
          'A group with this name already exists in this term for this branch',
        );
      }

      if (dto.teacherIds) {
        await this.syncTeachers(tx, id, group.branchId, dto.teacherIds, true);
      }

      return updated;
    });
  }

  /** Distinct teachers currently assigned to this group (via TeachingAssignment). */
  async listTeachers(id: string, user: AuthUser) {
    await this.findById(id, user);

    const assignments = await this.prisma.teachingAssignment.findMany({
      where: { groupId: id, isDeleted: false },
      include: {
        teacher: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            isActive: true,
          },
        },
      },
    });

    const seen = new Map<string, (typeof assignments)[number]['teacher']>();
    for (const a of assignments) {
      if (!seen.has(a.teacher.id)) seen.set(a.teacher.id, a.teacher);
    }

    return Array.from(seen.values()).sort((a, b) =>
      `${a.lastName}${a.firstName}`.localeCompare(`${b.lastName}${b.firstName}`),
    );
  }

  async softDelete(id: string, user: AuthUser) {
    await this.findById(id, user);

    // Cancelling the group's ACTIVE enrollments in the same transaction stops
    // students from being left with a stale ACTIVE enrollment — one that is
    // invisible in the UI but still holds their single active slot for the
    // course, blocking any new enrollment. Nothing is deleted: the enrollment
    // rows (and their Attendance history) stay exactly where they are.
    const [, group] = await this.prisma.$transaction([
      this.prisma.enrollment.updateMany({
        where: { groupId: id, status: 'ACTIVE', isDeleted: false },
        data: { status: 'CANCELLED' },
      }),
      this.prisma.group.update({
        where: { id },
        data: { isDeleted: true, isActive: false },
      }),
    ]);

    return group;
  }

  async listStudents(id: string, user: AuthUser) {
    await this.findById(id, user);

    // A soft-deleted student keeps their ACTIVE enrollment (deleting a student does
    // not cancel it), so without this filter they stayed on the live roster while
    // being invisible in the students list (BUG-007). The enrollment row itself is
    // left untouched — this is a display/count correction, not a data change.
    const enrollments = await this.prisma.enrollment.findMany({
      where: {
        groupId: id,
        isDeleted: false,
        status: 'ACTIVE',
        student: { isDeleted: false },
      },
      include: {
        student: {
          select: {
            id: true,
            studentCode: true,
            firstName: true,
            lastName: true,
            branchId: true,
          },
        },
      },
      orderBy: { enrolledAt: 'asc' },
    });

    // branchId is the student's own (authoritative) branch: the group edit form
    // caches these rows and runs its cross-branch check on them, so a row without
    // it made an existing, same-branch student look like a CROSS_BRANCH violation.
    return enrollments.map((e) => ({
      enrollmentId: e.id,
      studentId: e.student.id,
      studentCode: e.student.studentCode,
      firstName: e.student.firstName,
      lastName: e.student.lastName,
      branchId: e.student.branchId,
      status: e.status,
      enrolledAt: e.enrolledAt,
    }));
  }
}
