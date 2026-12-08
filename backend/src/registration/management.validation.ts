import { BadRequestException } from '@nestjs/common';
import {
  DiscoverySource,
  EducationLevel,
  GuardianRelationship,
} from '../../generated/prisma/client';
import { academyNow } from '../common/academy-time.util';
import { ageOn, emailValue, objectBody } from './registration.validation';

function text(
  value: unknown,
  label: string,
  max: number,
  required = true,
): string | null {
  if ((value == null || value === '') && !required) return null;
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
  )
    throw new BadRequestException(`Invalid ${label}.`);
  return value.trim();
}
function phone(value: unknown, required = false) {
  const p = text(value, 'phone number', 40, required);
  if (
    p &&
    (!/^\+?[\d ().-]+$/.test(p) ||
      p.replace(/\D/g, '').length < 7 ||
      p.replace(/\D/g, '').length > 15)
  )
    throw new BadRequestException('Invalid phone number.');
  return p;
}
export function parseStudentEdit(body: unknown) {
  const b = objectBody(body, [
    'firstName',
    'lastName',
    'dateOfBirth',
    'address',
    'studentPhone',
    'guardianPhone',
    'educationLevel',
    'discoverySource',
    'guardians',
  ]);
  const dob = text(b.dateOfBirth, 'date of birth', 10)!;
  const birth = new Date(dob + 'T00:00:00.000Z');
  const today = academyNow().date.toISOString().slice(0, 10);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(dob) ||
    !Number.isFinite(birth.getTime()) ||
    birth.toISOString().slice(0, 10) !== dob ||
    dob > today ||
    ageOn(dob, today) > 120
  )
    throw new BadRequestException('Invalid date of birth.');
  if (
    !Object.values(EducationLevel).includes(b.educationLevel as EducationLevel)
  )
    throw new BadRequestException('Invalid education level.');
  const discoverySource =
    b.discoverySource == null || b.discoverySource === ''
      ? null
      : (b.discoverySource as DiscoverySource);
  if (
    discoverySource &&
    !Object.values(DiscoverySource).includes(discoverySource)
  )
    throw new BadRequestException('Invalid discovery source.');
  if (!Array.isArray(b.guardians) || b.guardians.length > 10)
    throw new BadRequestException('Provide up to 10 guardians.');
  const guardians = b.guardians.map((value) => {
    const g = objectBody(value, [
      'guardianId',
      'firstName',
      'lastName',
      'phone',
      'email',
      'relationship',
      'isPrimary',
    ]);
    const guardianId = text(g.guardianId, 'guardian ID', 36, false);
    if (
      guardianId &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        guardianId,
      )
    )
      throw new BadRequestException('Invalid guardian ID.');
    if (
      !Object.values(GuardianRelationship).includes(
        g.relationship as GuardianRelationship,
      ) ||
      typeof g.isPrimary !== 'boolean'
    )
      throw new BadRequestException(
        'Invalid guardian relationship or primary selection.',
      );
    return {
      guardianId,
      firstName: text(g.firstName, 'guardian first name', 100)!,
      lastName: text(g.lastName, 'guardian last name', 100)!,
      phone: phone(g.phone, true)!,
      email: g.email ? emailValue(g.email) : null,
      relationship: g.relationship as GuardianRelationship,
      isPrimary: g.isPrimary,
    };
  });
  if (ageOn(dob, today) < 18 && !guardians.length)
    throw new BadRequestException(
      'At least one guardian is required for students under 18.',
    );
  const ids = guardians.flatMap((g) => (g.guardianId ? [g.guardianId] : []));
  if (new Set(ids).size !== ids.length)
    throw new BadRequestException('Duplicate guardian.');
  const primary = guardians.filter((g) => g.isPrimary);
  if (primary.length > 1)
    throw new BadRequestException('Select only one primary guardian.');
  if (guardians.length && !primary.length) guardians[0].isPrimary = true;
  return {
    guardians,
    data: {
      firstName: text(b.firstName, 'first name', 100)!,
      lastName: text(b.lastName, 'last name', 100)!,
      dateOfBirth: birth,
      address: text(b.address, 'home address', 500)!,
      studentPhone: phone(b.studentPhone),
      guardianPhone:
        guardians.find((g) => g.isPrimary)?.phone ?? phone(b.guardianPhone),
      educationLevel: b.educationLevel as EducationLevel,
      discoverySource,
    },
  };
}
