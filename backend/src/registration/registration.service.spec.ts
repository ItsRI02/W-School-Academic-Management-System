import { createHash } from 'crypto';
import { RegistrationService } from './registration.service';
import { RegistrationConfig } from './registration.config';
import { PrismaService } from '../prisma/prisma.service';
import { EmailTransport } from '../notifications/email.transport';
const cfg: RegistrationConfig = {
  siteKey: 'site',
  secret: 'secret',
  test: false,
  preview: false,
  url: 'https://school.example.com',
  hostname: 'school.example.com',
};
const student = {
  firstName: 'Alex',
  lastName: 'Smith',
  email: 'Alex@example.com',
  dateOfBirth: '2000-01-01',
  address: 'Warsaw',
  phone: '+48123456789',
  branchId: 'b1',
  educationLevel: 'BACHELOR',
  captchaToken: 'captcha',
};
describe('Registration request lifecycle', () => {
  const db = {
    branch: { findFirst: jest.fn() },
    subject: { count: jest.fn() },
    user: { findFirst: jest.fn() },
    teacher: { findFirst: jest.fn() },
    registrationRequest: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const mail = { send: jest.fn() };
  let service: RegistrationService;
  beforeEach(() => {
    jest.resetAllMocks();
    db.branch.findFirst.mockResolvedValue({ id: 'b1' });
    db.subject.count.mockResolvedValue(0);
    db.user.findFirst.mockResolvedValue(null);
    db.teacher.findFirst.mockResolvedValue(null);
    db.registrationRequest.findFirst.mockResolvedValue(null);
    db.registrationRequest.create.mockResolvedValue({ id: 'r1' });
    db.registrationRequest.updateMany.mockResolvedValue({ count: 1 });
    mail.send.mockResolvedValue('sent');
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            success: true,
            hostname: cfg.hostname,
            action: 'registration',
          }),
        ),
      );
    service = new RegistrationService(
      db as unknown as PrismaService,
      mail as unknown as EmailTransport,
    );
  });
  afterEach(() => jest.restoreAllMocks());
  it('creates a pending-verification request without user or password, stores a hash and emails the token', async () => {
    await service.submit('STUDENT', student, cfg);
    const data = db.registrationRequest.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      applicantRole: 'STUDENT',
      email: 'alex@example.com',
    });
    expect(data).not.toHaveProperty('password');
    expect(data).not.toHaveProperty('captchaToken');
    const token = mail.send.mock.calls[0][0].text.match(/#token=([\w-]+)/)[1];
    expect(data.emailVerificationTokenHash).toBe(
      createHash('sha256').update(token).digest('hex'),
    );
    expect(db.registrationRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { verificationEmailStatus: 'SENT' } }),
    );
  });
  it('returns the same response for duplicate applications without sending another email', async () => {
    db.registrationRequest.findFirst.mockResolvedValue({ id: 'duplicate' });
    const res = await service.submit('STUDENT', student, cfg);
    expect(res.message).toContain('If this email is eligible');
    expect(db.registrationRequest.create).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });
  it('rejects inactive branches', async () => {
    db.branch.findFirst.mockResolvedValue(null);
    await expect(service.submit('STUDENT', student, cfg)).rejects.toThrow(
      'active branch',
    );
    expect(db.registrationRequest.create).not.toHaveBeenCalled();
  });
  it('records delivery failure without leaking provider details', async () => {
    mail.send.mockRejectedValue(new Error('private provider error'));
    await expect(
      service.submit('STUDENT', student, cfg),
    ).resolves.toHaveProperty('message');
    expect(db.registrationRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { verificationEmailStatus: 'FAILED' } }),
    );
  });
  it('verifies a token with atomic one-time transition', async () => {
    const token = 'a'.repeat(43);
    db.registrationRequest.findUnique.mockResolvedValue({
      id: 'r1',
      email: 'alex@example.com',
    });
    await service.verify({ token }, cfg);
    expect(db.registrationRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'AWAITING_EMAIL_VERIFICATION',
          emailVerificationExpiresAt: { gt: expect.any(Date) },
        }),
        data: expect.objectContaining({
          status: 'PENDING',
          emailVerificationTokenHash: null,
          emailVerificationExpiresAt: null,
        }),
      }),
    );
    expect(mail.send).toHaveBeenCalledTimes(1);
  });
  it('rejects expired or already consumed tokens', async () => {
    db.registrationRequest.findUnique.mockResolvedValue({
      id: 'r1',
      email: 'alex@example.com',
    });
    db.registrationRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.verify({ token: 'a'.repeat(43) }, cfg),
    ).rejects.toThrow('Invalid or expired');
    expect(mail.send).not.toHaveBeenCalled();
  });
  it('does not resend too soon', async () => {
    await service.resend(
      { email: 'alex@example.com', captchaToken: 'captcha' },
      cfg,
    );
    expect(db.registrationRequest.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          updatedAt: { lt: expect.any(Date) },
          status: 'AWAITING_EMAIL_VERIFICATION',
        }),
      }),
    );
    expect(mail.send).not.toHaveBeenCalled();
  });
  it('rotates token on resend only when the row still matches', async () => {
    const updatedAt = new Date('2020-01-01');
    db.registrationRequest.findFirst.mockResolvedValue({ id: 'r1', updatedAt });
    await service.resend(
      { email: 'alex@example.com', captchaToken: 'captcha' },
      cfg,
    );
    expect(
      db.registrationRequest.updateMany.mock.calls[0][0].where,
    ).toMatchObject({
      id: 'r1',
      updatedAt,
      status: 'AWAITING_EMAIL_VERIFICATION',
    });
    expect(mail.send).toHaveBeenCalledTimes(1);
  });
});
