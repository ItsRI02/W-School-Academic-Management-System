import { ageOn, parseApplication, validateCv } from './registration.validation';
const base = {
  firstName: 'Alex',
  lastName: 'Smith',
  email: '  Alex@Example.com ',
  dateOfBirth: '2000-01-01',
  address: 'Warsaw, Poland',
  phone: '+48 123 456 789',
  branchId: 'branch1',
  captchaToken: 'token',
};
const student = { ...base, educationLevel: 'BACHELOR' };
const teacher = {
  ...base,
  teachingExperience: 'Two years',
  subjectIds: '["subject1"]',
};
describe('V3 registration validation', () => {
  it('normalizes email and supports Polish education options', () => {
    expect(parseApplication('STUDENT', student).data).toMatchObject({
      email: 'alex@example.com',
      educationLevel: 'BACHELOR',
    });
  });
  it('requires guardians for minors', () => {
    expect(() =>
      parseApplication('STUDENT', { ...student, dateOfBirth: '2020-01-01' }),
    ).toThrow('guardianFirstName');
  });
  it('accepts a minor with guardian details', () => {
    expect(
      parseApplication('STUDENT', {
        ...student,
        dateOfBirth: '2020-01-01',
        guardianFirstName: 'Anna',
        guardianLastName: 'Smith',
        guardianPhone: '+48123456789',
        guardianRelationship: 'MOTHER',
      }).data,
    ).toMatchObject({ guardianRelationship: 'MOTHER' });
  });
  it('allows adults without guardian information', () => {
    expect(parseApplication('STUDENT', student).data).toHaveProperty(
      'guardianPhone',
      undefined,
    );
  });
  it('does not allow incomplete optional guardian information', () => {
    expect(() =>
      parseApplication('STUDENT', { ...student, guardianFirstName: 'Anna' }),
    ).toThrow();
  });
  it('calculates the eighteenth birthday from the calendar date', () => {
    expect(ageOn('2008-12-05', '2026-12-04')).toBe(17);
    expect(ageOn('2008-12-05', '2026-12-05')).toBe(18);
  });
  it.each(['2000-02-31', '2999-01-01', 'not a date'])(
    'rejects invalid date %s',
    (dateOfBirth) => {
      expect(() =>
        parseApplication('STUDENT', { ...student, dateOfBirth }),
      ).toThrow();
    },
  );
  it('rejects injected role, status, password or legacy fields', () => {
    for (const key of ['role', 'status', 'password', 'hasKit', 'userId'])
      expect(() =>
        parseApplication('STUDENT', { ...student, [key]: 'bad' }),
      ).toThrow();
  });
  it('validates teacher subjects and deduplicates selections', () => {
    expect(
      parseApplication('TEACHER', {
        ...teacher,
        subjectIds: '["s1","s1","s2"]',
      }).subjectIds,
    ).toEqual(['s1', 's2']);
    expect(() =>
      parseApplication('TEACHER', { ...teacher, subjectIds: '[]' }),
    ).toThrow();
  });
  it('checks role-specific fields', () => {
    expect(() =>
      parseApplication('TEACHER', { ...teacher, educationLevel: 'BACHELOR' }),
    ).toThrow();
  });
  it('rejects legacy education option', () => {
    expect(() =>
      parseApplication('STUDENT', { ...student, educationLevel: 'MIDDLE_1' }),
    ).toThrow();
  });
  it('checks PDF signature, EOF, MIME, extension and size', () => {
    const buffer = Buffer.from('%PDF-1.7\n%%EOF\n');
    const file = {
      buffer,
      size: buffer.length,
      mimetype: 'application/pdf',
      originalname: 'cv.pdf',
    };
    expect(validateCv(file)).toEqual(file);
    expect(() => validateCv({ ...file, mimetype: 'text/plain' })).toThrow();
    expect(() => validateCv({ ...file, originalname: 'cv.exe' })).toThrow();
    expect(() =>
      validateCv({ ...file, buffer: Buffer.from('not pdf'), size: 7 }),
    ).toThrow();
    expect(() => validateCv({ ...file, size: 6 * 1024 * 1024 })).toThrow();
    expect(() => validateCv()).toThrow();
  });
});
