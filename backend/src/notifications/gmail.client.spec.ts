/* Google's library is replaced entirely: these tests never reach a Google server. */
const send = jest.fn();
const getAccessToken = jest.fn();
const constructed: {
  clientId: string;
  clientSecret: string;
  transporterOptions?: { timeout?: number };
}[] = [];

jest.mock('@googleapis/gmail', () => ({
  auth: {
    OAuth2: jest
      .fn()
      .mockImplementation((options: (typeof constructed)[number]) => {
        constructed.push(options);
        const client: any = {
          credentials: {},
          setCredentials: jest.fn((c: object) =>
            Object.assign(client.credentials, c),
          ),
          getAccessToken: jest.fn(async () => {
            const extra = await getAccessToken();
            Object.assign(client.credentials, extra);
            return { token: 'ya29.access-token' };
          }),
        };
        return client;
      }),
  },
  gmail: jest.fn(() => ({ users: { messages: { send } } })),
}));

import { gmail } from '@googleapis/gmail';

import { emailFromIdToken, GmailClient } from './gmail.client';
import { EmailDeliveryError } from './email.errors';

const idToken = (payload: object) =>
  `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;
const credentials = {
  clientId: 'client.apps.googleusercontent.com',
  clientSecret: 'secret',
  refreshToken: '1//refresh',
};

describe('GmailClient', () => {
  beforeEach(() => {
    send.mockReset();
    getAccessToken.mockReset();
    constructed.length = 0;
    (gmail as jest.Mock).mockClear();
  });

  afterEach(() => jest.restoreAllMocks());

  it('reads the account from an ID token, and only a verified address', () => {
    expect(
      emailFromIdToken(
        idToken({ email: 'Academy@Gmail.com', email_verified: true }),
      ),
    ).toBe('academy@gmail.com');
    expect(
      emailFromIdToken(
        idToken({ email: 'x@gmail.com', email_verified: false }),
      ),
    ).toBeNull();
    expect(emailFromIdToken('not-a-token')).toBeNull();
  });

  it('sends as the authorized account, after checking it is GMAIL_SENDER_EMAIL — once', async () => {
    getAccessToken.mockResolvedValue({
      id_token: idToken({ email: 'academy@gmail.com', email_verified: true }),
    });
    send.mockResolvedValue({ data: { id: '18c2f0d1a2b3c4d5' } });
    const client = new GmailClient();

    await expect(
      client.send(credentials, 'academy@gmail.com', 'cmF3'),
    ).resolves.toBe('18c2f0d1a2b3c4d5');
    await client.send(credentials, 'academy@gmail.com', 'cmF3');

    // The token refresh is bounded too, not only the send.
    expect(constructed).toEqual([
      {
        clientId: credentials.clientId,
        clientSecret: 'secret',
        transporterOptions: { timeout: 20_000 },
      },
    ]);
    expect(send.mock.calls[0][1]).toMatchObject({ timeout: 20_000 });
    expect(getAccessToken).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][0]).toEqual({
      userId: 'me',
      requestBody: { raw: 'cmF3' },
    });
    // No automatic retries inside the library: the outbox decides when to try again.
    expect(send.mock.calls[0][1]).toMatchObject({ retry: false });
    expect((gmail as jest.Mock).mock.calls[0][0]).toMatchObject({
      version: 'v1',
    });
  });

  it('refuses to send when the token belongs to another account, naming both', async () => {
    getAccessToken.mockResolvedValue({
      id_token: idToken({
        email: 'someone.else@gmail.com',
        email_verified: true,
      }),
    });
    const error = await new GmailClient()
      .send(credentials, 'academy@gmail.com', 'cmF3')
      .catch((e: EmailDeliveryError) => e);

    expect(error).toBeInstanceOf(EmailDeliveryError);
    expect(error).toMatchObject({ permanent: true });
    expect((error as Error).message).toContain(
      'belongs to someone.else@gmail.com',
    );
    expect((error as Error).message).toContain(
      'GMAIL_SENDER_EMAIL is academy@gmail.com',
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses a token issued without the "openid email" permissions', async () => {
    getAccessToken.mockResolvedValue({});
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response('', { status: 403 }));
    await expect(
      new GmailClient().send(credentials, 'academy@gmail.com', 'cmF3'),
    ).rejects.toMatchObject({
      permanent: true,
      message: expect.stringContaining('gmail:authorize'),
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('verifies the authorized sender using UserInfo when refresh omits the ID token', async () => {
    getAccessToken.mockResolvedValue({});
    const lookup = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        new Response(
          JSON.stringify({ email: 'Academy@gmail.com', email_verified: true }),
        ),
      );
    send.mockResolvedValue({ data: { id: 'gmail-id' } });
    await expect(
      new GmailClient().send(credentials, 'academy@gmail.com', 'cmF3'),
    ).resolves.toBe('gmail-id');
    expect(lookup).toHaveBeenCalledWith(
      'https://openidconnect.googleapis.com/v1/userinfo',
      expect.objectContaining({
        headers: { Authorization: 'Bearer ya29.access-token' },
      }),
    );
  });
  it('rejects unverified or mismatched UserInfo addresses', async () => {
    getAccessToken.mockResolvedValue({});
    const lookup = jest.spyOn(global, 'fetch');
    lookup.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ email: 'academy@gmail.com', email_verified: false }),
      ),
    );
    await expect(
      new GmailClient().send(credentials, 'academy@gmail.com', 'cmF3'),
    ).rejects.toMatchObject({ permanent: true });
    lookup.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ email: 'another@gmail.com', email_verified: true }),
      ),
    );
    await expect(
      new GmailClient().send(credentials, 'academy@gmail.com', 'cmF3'),
    ).rejects.toMatchObject({ permanent: true });
    expect(send).not.toHaveBeenCalled();
  });
  it('turns a revoked authorization into a permanent, actionable error', async () => {
    getAccessToken.mockRejectedValue(
      Object.assign(new Error('invalid_grant'), {
        response: { status: 400, data: { error: 'invalid_grant' } },
      }),
    );
    await expect(
      new GmailClient().send(credentials, 'academy@gmail.com', 'cmF3'),
    ).rejects.toMatchObject({
      permanent: true,
      message: expect.stringMatching(/revoked or has expired/),
    });
  });

  it('classifies a failure of the send itself', async () => {
    getAccessToken.mockResolvedValue({
      id_token: idToken({ email: 'academy@gmail.com', email_verified: true }),
    });
    send.mockRejectedValue(
      Object.assign(new Error('rate'), {
        response: {
          status: 429,
          data: { error: { code: 429, message: 'rate' } },
        },
      }),
    );
    await expect(
      new GmailClient().send(credentials, 'academy@gmail.com', 'cmF3'),
    ).rejects.toMatchObject({
      permanent: false,
    });
  });

  it('starts a new session when the configuration changes', async () => {
    getAccessToken.mockResolvedValue({
      id_token: idToken({ email: 'academy@gmail.com', email_verified: true }),
    });
    send.mockResolvedValue({ data: { id: 'a' } });
    const client = new GmailClient();
    await client.send(credentials, 'academy@gmail.com', 'cmF3');
    await client.send(
      { ...credentials, refreshToken: '1//new' },
      'academy@gmail.com',
      'cmF3',
    );
    expect(constructed).toHaveLength(2);
    expect(getAccessToken).toHaveBeenCalledTimes(2);
  });
});
