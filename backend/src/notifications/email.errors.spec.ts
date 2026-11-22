import {
  classifyGmailError,
  EmailDeliveryError,
  retryAfterMinutes,
} from './email.errors';

/** The shape of an error thrown by Google's client library (a GaxiosError). */
const http = (
  status: number,
  data: unknown,
  message = `Request failed with status ${status}`,
) => Object.assign(new Error(message), { response: { status, data } });
const apiError = (status: number, reason: string, message = 'denied') =>
  http(
    status,
    { error: { code: status, message, errors: [{ reason, message }] } },
    message,
  );

describe('classifying Gmail API failures', () => {
  it.each([
    [
      'a revoked or expired refresh token',
      http(400, {
        error: 'invalid_grant',
        error_description: 'Token has been expired or revoked.',
      }),
      true,
      /invalid_grant.*gmail:authorize/,
    ],
    [
      'a wrong client secret',
      http(401, { error: 'invalid_client' }),
      true,
      /GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET/,
    ],
    [
      'a token without the gmail.send scope',
      apiError(403, 'insufficientPermissions'),
      true,
      /gmail\.send permission/,
    ],
    [
      'the Gmail API not enabled in the project',
      apiError(
        403,
        'accessNotConfigured',
        'Gmail API has not been used in project 123',
      ),
      true,
      /not enabled/,
    ],
    [
      'an invalid recipient',
      apiError(400, 'invalidArgument', 'Invalid To header'),
      true,
      /invalid recipient/,
    ],
    [
      'a rejected access token',
      http(401, { error: { code: 401, message: 'Invalid Credentials' } }),
      true,
      /401/,
    ],
    [
      'a per-user rate limit',
      apiError(429, 'rateLimitExceeded', 'User-rate limit exceeded'),
      false,
      /rate limit/,
    ],
    [
      'a 403 user rate limit',
      apiError(403, 'userRateLimitExceeded'),
      false,
      /rate limit/,
    ],
    [
      'a Google server error',
      http(503, { error: { code: 503, message: 'Backend Error' } }),
      false,
      /temporarily unavailable/,
    ],
    [
      'a dropped connection',
      Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
      false,
      /Could not reach Gmail/,
    ],
    [
      'a timeout',
      Object.assign(new Error('timeout of 20000ms exceeded'), {
        code: 'ETIMEDOUT',
      }),
      false,
      /Could not reach Gmail/,
    ],
    ['something unexpected', new Error('boom'), false, /boom/],
  ])('%s → permanent: %s', (_label, error, permanent, message) => {
    const classified = classifyGmailError(error);
    expect(classified).toBeInstanceOf(EmailDeliveryError);
    expect(classified.permanent).toBe(permanent);
    expect(classified.message).toMatch(message);
  });

  it('waits hours, not minutes, after the daily sending limit', () => {
    const classified = classifyGmailError(
      apiError(403, 'dailyLimitExceeded', 'Daily user sending limit exceeded'),
    );
    expect(classified).toMatchObject({
      permanent: false,
      retryAfterMinutes: 120,
    });
  });

  it('a daily limit sent as a 429 still waits hours — it is checked before the generic rate limit', () => {
    expect(
      classifyGmailError(
        apiError(429, 'rateLimitExceeded', 'Daily user sending limit exceeded'),
      ),
    ).toMatchObject({ permanent: false, retryAfterMinutes: 120 });
  });

  it('honours the "Retry after" instant Gmail gives with its sending limit', () => {
    const at = new Date(Date.now() + 3 * 60 * 60_000).toISOString();
    const classified = classifyGmailError(
      apiError(
        429,
        'rateLimitExceeded',
        `User-rate limit exceeded.  Retry after ${at}`,
      ),
    );
    expect(classified.permanent).toBe(false);
    // ~180 minutes (rounded up), never the 1-minute first step of the backoff.
    expect(classified.retryAfterMinutes).toBeGreaterThanOrEqual(180);
    expect(classified.retryAfterMinutes).toBeLessThanOrEqual(181);
  });

  it('bounds the "Retry after" wait to between a minute and a day', () => {
    const now = Date.parse('2026-10-15T10:00:00.000Z');
    expect(retryAfterMinutes('Retry after 2026-10-15T09:00:00.000Z', now)).toBe(
      1,
    );
    expect(retryAfterMinutes('Retry after 2026-10-20T10:00:00.000Z', now)).toBe(
      24 * 60,
    );
    expect(retryAfterMinutes('User-rate limit exceeded', now)).toBeUndefined();
    expect(retryAfterMinutes('Retry after soon', now)).toBeUndefined();
  });

  it('a rate-limited or failing token endpoint is temporary, not permanent', () => {
    expect(
      classifyGmailError(http(429, { error: 'rate_limit_exceeded' })).permanent,
    ).toBe(false);
    expect(
      classifyGmailError(http(503, { error: 'internal_failure' })).permanent,
    ).toBe(false);
  });

  it('passes an already classified error through unchanged', () => {
    const original = new EmailDeliveryError('x', true);
    expect(classifyGmailError(original)).toBe(original);
  });

  it('never repeats anything from the request in its message', () => {
    const error = Object.assign(http(400, { error: 'invalid_grant' }), {
      config: {
        headers: { Authorization: 'Bearer ya29.SECRET-ACCESS-TOKEN' },
        data: 'refresh_token=1//SECRET',
      },
    });
    const message = classifyGmailError(error).message;
    expect(message).not.toContain('SECRET');
    expect(message).not.toContain('ya29');
  });
});
