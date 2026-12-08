import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Request } from 'express';
import { emailConfig } from '../notifications/email.config';
const testSite = '1x00000000000000000000AA';
const testSecret = '1x0000000000000000000000000000000AA';
export function registrationConfig(req: Request) {
  const siteKey = process.env.TURNSTILE_SITE_KEY?.trim() || '';
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim() || '';
  const mode = process.env.REGISTRATION_EMAIL_MODE?.trim() || 'gmail';
  const preview = mode === 'local-preview';
  let mail: ReturnType<typeof emailConfig>;
  try {
    mail = emailConfig();
  } catch {
    throw new ServiceUnavailableException(
      'Registration is not configured. Please contact the school.',
    );
  }
  let url: URL;
  try {
    url = new URL(mail.appUrl || '');
  } catch {
    throw new ServiceUnavailableException(
      'Registration is not configured. Please contact the school.',
    );
  }
  const test = siteKey === testSite && secret === testSecret;
  const anyTest = /^[123]x0{10}/.test(siteKey) || /^[123]x0{10}/.test(secret);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (test || preview) {
    if (
      process.env.NODE_ENV === 'production' ||
      !local ||
      !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(
        req.socket.remoteAddress || '',
      ) ||
      req.headers['x-forwarded-for'] ||
      req.headers['x-forwarded-host']
    )
      throw new ForbiddenException(
        'Local registration testing is available only on localhost.',
      );
  }
  if (
    !['gmail', 'local-preview'].includes(mode) ||
    (process.env.NODE_ENV === 'production' && local) ||
    !siteKey ||
    !secret ||
    (anyTest && !test) ||
    ((process.env.NODE_ENV === 'production' || !local) &&
      url.protocol !== 'https:') ||
    (!preview &&
      (!mail.configured || mail.provider !== 'gmail' || mail.redirectAllTo))
  )
    throw new ServiceUnavailableException(
      'Registration is not configured. Please contact the school.',
    );
  return {
    siteKey,
    secret,
    test,
    preview,
    url: mail.appUrl!,
    hostname: url.hostname,
  };
}
export type RegistrationConfig = ReturnType<typeof registrationConfig>;
export async function verifyCaptcha(token: string, cfg: RegistrationConfig) {
  let result: { success?: boolean; hostname?: string; action?: string };
  try {
    const res = await fetch(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      {
        method: 'POST',
        body: new URLSearchParams({ secret: cfg.secret, response: token }),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!res.ok) throw new Error('unavailable');
    result = (await res.json()) as typeof result;
    if (!result || typeof result !== 'object')
      throw new Error('invalid response');
  } catch {
    throw new ServiceUnavailableException(
      'CAPTCHA service is temporarily unavailable. Try again.',
    );
  }
  if (
    result.success !== true ||
    (!cfg.test &&
      (result.hostname !== cfg.hostname || result.action !== 'registration'))
  )
    throw new ForbiddenException(
      'CAPTCHA verification failed. Please try again.',
    );
}
