import { BadRequestException } from '@nestjs/common';
import {
  DiscoverySource,
  EducationLevel,
  GuardianRelationship,
} from '../../generated/prisma/client';
import { academyNow } from '../common/academy-time.util';

export const LEVELS = [
  EducationLevel.PRIMARY_1,
  EducationLevel.PRIMARY_2,
  EducationLevel.PRIMARY_3,
  EducationLevel.PRIMARY_4,
  EducationLevel.PRIMARY_5,
  EducationLevel.PRIMARY_6,
  EducationLevel.PRIMARY_7,
  EducationLevel.PRIMARY_8,
  EducationLevel.GENERAL_SECONDARY,
  EducationLevel.TECHNICAL_SECONDARY,
  EducationLevel.VOCATIONAL_SCHOOL,
  EducationLevel.BACHELOR,
  EducationLevel.MASTER,
  EducationLevel.PHD,
  EducationLevel.ADULT_LEARNER,
  EducationLevel.EMPLOYEE,
];
export const CV_LIMIT = 5 * 1024 * 1024;
export type UploadedCv = {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
};
const common = [
  'firstName',
  'lastName',
  'email',
  'dateOfBirth',
  'address',
  'phone',
  'branchId',
  'captchaToken',
];
const guardian = [
  'guardianFirstName',
  'guardianLastName',
  'guardianPhone',
  'guardianEmail',
  'guardianRelationship',
];
const student = [...common, 'educationLevel', 'discoverySource', ...guardian];
const teacher = [...common, 'teachingExperience', 'subjectIds'];
export function objectBody(
  value: unknown,
  keys: string[],
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !keys.includes(k))
  )
    throw new BadRequestException('Invalid registration fields.');
  return value as Record<string, unknown>;
}
function text(
  b: Record<string, unknown>,
  key: string,
  max: number,
  required = true,
): string | undefined {
  const val = b[key];
  if (val === undefined || val === null || val === '') {
    if (!required) return undefined;
    throw new BadRequestException(`${key} is required.`);
  }
  if (
    typeof val !== 'string' ||
    val.trim().length === 0 ||
    val.trim().length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(val)
  )
    throw new BadRequestException(`Invalid ${key}.`);
  return val.trim();
}
export function emailValue(value: unknown): string {
  if (typeof value !== 'string')
    throw new BadRequestException('Enter a valid email address.');
  const e = value.trim().toLowerCase();
  if (
    e.length > 254 ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(
      e,
    )
  )
    throw new BadRequestException('Enter a valid email address.');
  return e;
}
function phone(b: Record<string, unknown>, key: string, required = true) {
  const p = text(b, key, 40, required);
  if (
    p &&
    (!/^\+?[\d ().-]+$/.test(p) ||
      p.replace(/\D/g, '').length < 7 ||
      p.replace(/\D/g, '').length > 15)
  )
    throw new BadRequestException(`Invalid ${key}.`);
  return p;
}
export function ageOn(dob: string, today: string): number {
  return (
    Number(today.slice(0, 4)) -
    Number(dob.slice(0, 4)) -
    (today.slice(5) < dob.slice(5) ? 1 : 0)
  );
}
function dateOfBirth(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new BadRequestException('Invalid date of birth.');
  const d = new Date(value + 'T00:00:00.000Z');
  const today = academyNow().date.toISOString().slice(0, 10);
  if (
    !Number.isFinite(d.getTime()) ||
    d.toISOString().slice(0, 10) !== value ||
    value > today ||
    ageOn(value, today) > 120
  )
    throw new BadRequestException('Invalid date of birth.');
  return { date: d, age: ageOn(value, today) };
}
function choice<T extends string>(
  b: Record<string, unknown>,
  key: string,
  values: readonly T[],
  required = true,
): T | undefined {
  const v = text(b, key, 80, required);
  if (v !== undefined && !values.includes(v as T))
    throw new BadRequestException(`Invalid ${key}.`);
  return v as T | undefined;
}
export function parseApplication(role: 'STUDENT' | 'TEACHER', body: unknown) {
  const b = objectBody(body, role === 'STUDENT' ? student : teacher);
  const dob = dateOfBirth(text(b, 'dateOfBirth', 10)!);
  const base = {
    firstName: text(b, 'firstName', 100)!,
    lastName: text(b, 'lastName', 100)!,
    email: emailValue(b.email),
    dateOfBirth: dob.date,
    address: text(b, 'address', 500)!,
    phone: phone(b, 'phone')!,
    branchId: text(b, 'branchId', 80)!,
  };
  const captchaToken = text(b, 'captchaToken', 2048)!;
  if (role === 'STUDENT') {
    const needed =
      dob.age < 18 ||
      guardian.some((k) => b[k] !== undefined && b[k] !== null && b[k] !== '');
    const guardianEmail = text(b, 'guardianEmail', 254, false);
    return {
      captchaToken,
      subjectIds: [] as string[],
      data: {
        ...base,
        educationLevel: choice(b, 'educationLevel', LEVELS)!,
        discoverySource: choice(
          b,
          'discoverySource',
          Object.values(DiscoverySource),
          false,
        ),
        guardianFirstName: text(b, 'guardianFirstName', 100, needed),
        guardianLastName: text(b, 'guardianLastName', 100, needed),
        guardianPhone: phone(b, 'guardianPhone', needed),
        guardianEmail: guardianEmail ? emailValue(guardianEmail) : undefined,
        guardianRelationship: choice(
          b,
          'guardianRelationship',
          Object.values(GuardianRelationship),
          needed,
        ),
      },
    };
  }
  let ids: unknown = b.subjectIds;
  if (typeof ids === 'string') {
    try {
      ids = JSON.parse(ids);
    } catch {
      throw new BadRequestException('Select teaching subjects.');
    }
  }
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 30 ||
    ids.some((id) => typeof id !== 'string' || !id.trim() || id.length > 80)
  )
    throw new BadRequestException('Select valid teaching subjects.');
  return {
    captchaToken,
    subjectIds: [...new Set(ids as string[])],
    data: { ...base, teachingExperience: text(b, 'teachingExperience', 4000)! },
  };
}
export function validateCv(file?: UploadedCv): UploadedCv {
  if (
    !file ||
    !Buffer.isBuffer(file.buffer) ||
    file.size !== file.buffer.length ||
    file.size < 12 ||
    file.size > CV_LIMIT ||
    file.mimetype !== 'application/pdf' ||
    !/\.pdf$/i.test(file.originalname) ||
    !/^%PDF-\d\.\d/.test(file.buffer.subarray(0, 12).toString('ascii')) ||
    !/%%EOF\s*$/.test(file.buffer.subarray(-1024).toString('latin1'))
  )
    throw new BadRequestException('Upload a PDF CV of at most 5 MB.');
  return file;
}
