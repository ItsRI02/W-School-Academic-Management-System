import { Body, Controller, Get, Header, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { AuthService, REFRESH_TTL_MS } from './auth.service';
import { LoginDto } from './dto/dto.login';
import { LoginResponseDto } from './dto/login-response.dto';
import { SuccessResponseDto } from './dto/success-response.dto';
import { AuthUserResponseDto } from './dto/auth-user-response.dto';
import { Public } from './decorators/public.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import { Roles } from './decorators/roles.decorator';
import { ALL_ROLES } from './roles.constants';
import { AuthUser } from './types/auth-user.type';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

const REFRESH_COOKIE = 'rt';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private meta(req: Request) {
    return { ip: req.ip, userAgent: req.get('user-agent') ?? undefined };
  }

  private setRefreshCookie(res: Response, token: string) {
    const isProd = process.env.NODE_ENV === 'production';
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true, // غير مقروء من JavaScript — يحيّد XSS
      secure: isProd,
      sameSite: isProd ? 'strict' : 'lax',
      path: '/auth', // لا يُرسل مع كل طلب API
      maxAge: REFRESH_TTL_MS,
    });
  }

  private clearRefreshCookie(res: Response) {
    res.clearCookie(REFRESH_COOKIE, { path: '/auth' });
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Post('login')
  @ApiOperation({
    summary: 'Authenticate with email and password',
    description:
      'Public endpoint — no access token required. Verifies the given credentials with a constant-time ' +
      'bcrypt comparison (a dummy hash is always compared even when the account does not exist, so that ' +
      'response timing cannot be used to enumerate registered emails). On success, issues a 15-minute JWT ' +
      'access token in the response body and starts a new refresh-token rotation family, delivered only as ' +
      'an httpOnly cookie — the refresh token is never present in the JSON body. For ADMIN accounts, the ' +
      'assigned branch must also be active and not soft-deleted; if the credentials are correct but the ' +
      'branch is inactive/soft-deleted, the request fails with 403 (not the generic 401 credentials error), ' +
      'so the caller can tell "wrong password" apart from "your branch was disabled" without ever revealing ' +
      'branch status to someone who does not already know the correct password. Rate-limited to 5 requests ' +
      'per minute per client.',
  })
  @ApiCreatedResponse({
    description:
      'Login succeeded. Returns the access token and the public user profile; the refresh token is set as ' +
      'an httpOnly "rt" cookie (path=/auth, 30-day lifetime) and never appears in the response body.',
    type: LoginResponseDto,
    headers: {
      'Set-Cookie': {
        description:
          'httpOnly refresh-token cookie: rt=<token>; Path=/auth; Max-Age=2592000; HttpOnly; SameSite=Lax ' +
          '(SameSite=Strict and Secure in production).',
        schema: { type: 'string' },
      },
    },
  })
  @ApiBadRequestResponse({
    description:
      'Request body failed validation (invalid email format or password shorter than 6 characters).',
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Invalid credentials, or an unknown/deleted/inactive account.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description:
      "Credentials were correct but the ADMIN account's assigned branch is inactive or soft-deleted.",
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'More than 5 login attempts from the same client within 60 seconds.',
    type: ErrorResponseDto,
  })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { accessToken, refreshToken, user } = await this.authService.login(
      dto,
      this.meta(req),
    );
    this.setRefreshCookie(res, refreshToken);
    return { accessToken, user }; // الـ refresh لا يخرج في الـ body أبداً
  }

  @Public() // يعمل بالكوكي، لا بالـ access token
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Post('refresh')
  @ApiCookieAuth('refresh-token')
  @ApiOperation({
    summary: 'Rotate the refresh-token cookie for a new access token',
    description:
      'Authenticates purely via the httpOnly "rt" cookie set by POST /auth/login — no Authorization header ' +
      'is required or used. Each call atomically revokes the presented refresh token and issues a new one ' +
      'from the same rotation family (single-use rotation). If a token is replayed after it has already been ' +
      'rotated, the entire family is revoked, forcing every device sharing that family to log in again — ' +
      'this is the theft-detection mechanism. The refresh-token cookie is cleared whenever this endpoint ' +
      'fails for any reason. Rate-limited to 30 requests per minute per client.',
  })
  @ApiCreatedResponse({
    description: 'A new access token and refresh-token cookie were issued.',
    type: LoginResponseDto,
    headers: {
      'Set-Cookie': {
        description:
          'New httpOnly refresh-token cookie, replacing the one just consumed.',
        schema: { type: 'string' },
      },
    },
  })
  @ApiUnauthorizedResponse({
    description:
      'Missing, unknown, expired, already-used (replayed), or revoked refresh token, or the owning account ' +
      'is deleted/inactive. The rt cookie is cleared in every case.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'More than 30 refresh attempts from the same client within 60 seconds.',
    type: ErrorResponseDto,
  })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const raw = req.cookies?.[REFRESH_COOKIE];
    try {
      const { accessToken, refreshToken, user } =
        await this.authService.refresh(raw, this.meta(req));
      this.setRefreshCookie(res, refreshToken);
      return { accessToken, user };
    } catch (e) {
      this.clearRefreshCookie(res);
      throw e;
    }
  }

  @Public()
  @Header('Cache-Control', 'no-store')
  @Post('logout')
  @ApiCookieAuth('refresh-token')
  @ApiOperation({
    summary: 'Revoke the current refresh-token family and clear the cookie',
    description:
      'Authenticates via the optional "rt" cookie rather than a bearer token. If a valid refresh token is ' +
      'present, its entire rotation family is revoked so it — and any token already rotated from it — can no ' +
      'longer be used. The refresh-token cookie is always cleared, and this endpoint never fails even if the ' +
      'cookie is missing or the token is already invalid — it is intentionally idempotent. It does not ' +
      'invalidate already-issued access tokens; those simply expire naturally within 15 minutes (use ' +
      'POST /auth/logout-all to revoke access immediately).',
  })
  @ApiCreatedResponse({
    description:
      'Cookie cleared and the refresh-token family, if any was presented, revoked.',
    type: SuccessResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'Default global rate limit exceeded (100 requests/minute per client).',
    type: ErrorResponseDto,
  })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.authService.logout(req.cookies?.[REFRESH_COOKIE]);
    this.clearRefreshCookie(res);
    return { success: true };
  }

  @Header('Cache-Control', 'no-store')
  @Post('logout-all')
  @Roles(...ALL_ROLES)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Sign the current user out of every device',
    description:
      "Requires a valid access token. Increments the user's tokenVersion, which immediately invalidates " +
      'every access token already issued to that user (each JWT embeds the tokenVersion it was signed with; ' +
      'JwtStrategy rejects a token whose "tv" claim no longer matches). Also revokes every non-revoked ' +
      "refresh token belonging to the user, and clears the caller's own refresh-token cookie.",
  })
  @ApiCreatedResponse({
    description: 'All sessions for the current user were revoked.',
    type: SuccessResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'Default global rate limit exceeded (100 requests/minute per client).',
    type: ErrorResponseDto,
  })
  async logoutAll(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.logoutAll(user.userId);
    this.clearRefreshCookie(res);
    return { success: true };
  }

  @Header('Cache-Control', 'no-store')
  @Get('me')
  @Roles(...ALL_ROLES)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get the identity encoded in the current access token',
    description:
      'Requires a valid access token. Returns the JWT payload as resolved by JwtStrategy (user id, email, ' +
      'role, branch id) — the same shape returned by GET /users/me. Accessible to every role, ' +
      'including teacher accounts.',
  })
  @ApiOkResponse({
    description: 'Identity of the authenticated user.',
    type: AuthUserResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'Default global rate limit exceeded (100 requests/minute per client).',
    type: ErrorResponseDto,
  })
  me(@CurrentUser() user: AuthUser) {
    return user;
  }
}
