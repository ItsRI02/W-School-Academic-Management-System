import { Request } from 'express';
import {
  registrationConfig,
  verifyCaptcha,
  RegistrationConfig,
} from './registration.config';
const local = {
  socket: { remoteAddress: '127.0.0.1' },
  headers: {},
} as unknown as Request;
const cfg: RegistrationConfig = {
  siteKey: 'site',
  secret: 'secret',
  test: false,
  preview: false,
  url: 'https://school.example.com',
  hostname: 'school.example.com',
};
describe('Registration security configuration', () => {
  const original = process.env;
  beforeEach(() => {
    process.env = {
      ...original,
      NODE_ENV: 'test',
      EMAIL_PROVIDER: 'none',
      APP_PUBLIC_URL: 'http://localhost:3000',
      REGISTRATION_EMAIL_MODE: 'local-preview',
      TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    };
  });
  afterEach(() => {
    process.env = original;
    jest.restoreAllMocks();
  });
  it('allows explicit local test setup', () => {
    expect(registrationConfig(local)).toMatchObject({
      test: true,
      preview: true,
    });
  });
  it('disallows test keys in production', () => {
    process.env.NODE_ENV = 'production';
    expect(() => registrationConfig(local)).toThrow();
  });
  it('disallows forwarded/nonlocal preview requests', () => {
    expect(() =>
      registrationConfig({
        socket: { remoteAddress: '192.168.1.1' },
        headers: {},
      } as unknown as Request),
    ).toThrow();
    expect(() =>
      registrationConfig({
        ...local,
        headers: { 'x-forwarded-for': '192.168.1.1' },
      } as unknown as Request),
    ).toThrow();
  });
  it('disallows unconfigured registration', () => {
    delete process.env.TURNSTILE_SECRET_KEY;
    expect(() => registrationConfig(local)).toThrow();
  });
  function liveConfig() {
    Object.assign(process.env, {
      NODE_ENV: 'production',
      REGISTRATION_EMAIL_MODE: 'gmail',
      APP_PUBLIC_URL: 'https://school.example.com',
      TURNSTILE_SITE_KEY: 'real-site-key',
      TURNSTILE_SECRET_KEY: 'real-secret-key',
      EMAIL_PROVIDER: 'gmail',
      GOOGLE_CLIENT_ID: 'test-client',
      GOOGLE_CLIENT_SECRET: 'test-secret',
      GMAIL_REFRESH_TOKEN: 'test-refresh',
      GMAIL_SENDER_EMAIL: 'school@example.com',
      EMAIL_REDIRECT_ALL_TO: '',
    });
  }
  it('accepts live configuration with real keys and automatic Gmail mode', () => {
    liveConfig();
    expect(registrationConfig(local)).toMatchObject({
      test: false,
      preview: false,
      hostname: 'school.example.com',
    });
  });
  it('rejects a misspelled email mode instead of silently enabling delivery', () => {
    liveConfig();
    process.env.REGISTRATION_EMAIL_MODE = 'local-preveiw';
    expect(() => registrationConfig(local)).toThrow();
  });
  it('rejects a production loopback URL even with HTTPS', () => {
    liveConfig();
    process.env.APP_PUBLIC_URL = 'https://localhost:3000';
    expect(() => registrationConfig(local)).toThrow();
  });
  it('rejects recipient redirection for registration credentials', () => {
    liveConfig();
    process.env.EMAIL_REDIRECT_ALL_TO = 'test@example.com';
    expect(() => registrationConfig(local)).toThrow();
  });
  it('accepts only validated hostname and action with real keys', async () => {
    const mock = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          hostname: 'school.example.com',
          action: 'registration',
        }),
      ),
    );
    await expect(verifyCaptcha('captcha', cfg)).resolves.toBeUndefined();
    expect(mock).toHaveBeenCalledWith(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      expect.objectContaining({ method: 'POST' }),
    );
  });
  it.each([
    { success: false },
    { success: true, hostname: 'wrong.com', action: 'registration' },
    { success: true, hostname: 'school.example.com', action: 'login' },
  ])('rejects failed or mismatched response %j', async (response) => {
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(response)));
    await expect(verifyCaptcha('captcha', cfg)).rejects.toThrow(
      'CAPTCHA verification failed',
    );
  });
  it('fails closed on network error', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('network'));
    await expect(verifyCaptcha('captcha', cfg)).rejects.toThrow(
      'temporarily unavailable',
    );
  });
  it('accepts official test response without action', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        new Response(
          JSON.stringify({ success: true, hostname: 'example.com' }),
        ),
      );
    await expect(
      verifyCaptcha('captcha', { ...cfg, test: true }),
    ).resolves.toBeUndefined();
  });
});
