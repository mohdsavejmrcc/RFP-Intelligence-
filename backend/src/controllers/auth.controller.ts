import { Request, Response } from 'express';
import { env } from '../config/env';
import * as authService from '../services/auth.service';
import { ApiError } from '../utils/ApiError';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';
import * as tenneoAuthService from '../services/tenneo-auth.service';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  refreshSchema,
  resetPasswordSchema,
  tenneoSessionSchema,
} from '../validators/auth.validators';

const refreshCookieOptions = {
  httpOnly: true,
  secure: env.isProd,
  sameSite: 'lax' as const,
  maxAge: 7 * 24 * 60 * 60 * 1000,
  path: '/api/v1/auth',
};

export const login = asyncHandler(async (req: Request, res: Response) => {
  const body = loginSchema.parse(req.body);
  const result = await authService.login(body.email, body.password, req);

  res.cookie('refreshToken', result.refreshToken, refreshCookieOptions);

  return sendSuccess(
    res,
    {
      user: result.user,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    },
    'Login successful'
  );
});

/** Exchange Tenneo OAuth access token → local API session. */
export const tenneoSession = asyncHandler(async (req: Request, res: Response) => {
  const body = tenneoSessionSchema.parse(req.body ?? {});
  const header = req.headers.authorization;
  const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  const accessToken = body.accessToken || bearer;

  if (!accessToken) {
    throw ApiError.unauthorized('Tenneo access token required');
  }

  const result = await tenneoAuthService.loginWithTenneo(accessToken, req);
  res.cookie('refreshToken', result.refreshToken, refreshCookieOptions);

  return sendSuccess(
    res,
    {
      user: result.user,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    },
    'Tenneo session established'
  );
});

export const refresh = asyncHandler(async (req: Request, res: Response) => {
  const body = refreshSchema.parse(req.body ?? {});
  const token = body.refreshToken || (req.cookies?.refreshToken as string);

  if (!token) {
    throw ApiError.unauthorized('Refresh token required');
  }

  const result = await authService.refresh(token, req);
  res.cookie('refreshToken', result.refreshToken, refreshCookieOptions);

  return sendSuccess(
    res,
    {
      user: result.user,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    },
    'Token refreshed'
  );
});

export const logout = asyncHandler(async (req: Request, res: Response) => {
  if (req.user) {
    await authService.logout(req.user.id, req);
  }
  res.clearCookie('refreshToken', { path: '/api/v1/auth' });
  return sendSuccess(res, null, 'Logged out');
});

export const me = asyncHandler(async (req: Request, res: Response) => {
  const user = await authService.getMe(req.user!.id);
  return sendSuccess(res, { user });
});

export const forgotPassword = asyncHandler(async (req: Request, res: Response) => {
  const body = forgotPasswordSchema.parse(req.body);
  const result = await authService.forgotPassword(body.email, req);
  return sendSuccess(
    res,
    {
      message:
        'If an account exists for that email, password reset instructions were generated.',
      // Exposed only in non-production for local testing without email
      resetToken: result.resetToken,
    },
    'Password reset initiated'
  );
});

export const resetPassword = asyncHandler(async (req: Request, res: Response) => {
  const body = resetPasswordSchema.parse(req.body);
  await authService.resetPassword(body.token, body.newPassword, req);
  return sendSuccess(res, null, 'Password reset successful');
});

export const changePassword = asyncHandler(async (req: Request, res: Response) => {
  const body = changePasswordSchema.parse(req.body);
  await authService.changePassword(
    req.user!.id,
    body.currentPassword,
    body.newPassword,
    req
  );
  res.clearCookie('refreshToken', { path: '/api/v1/auth' });
  return sendSuccess(res, null, 'Password changed successfully');
});
