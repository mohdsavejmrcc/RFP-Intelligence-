import { NextFunction, Request, Response } from 'express';
import { User } from '../models';
import { ROLE_PERMISSIONS } from '../constants/roles';
import { ApiError } from '../utils/ApiError';
import { verifyAccessToken } from '../utils/tokens';
import { asyncHandler } from '../utils/asyncHandler';
import { ensurePrivateWorkspaceForEndUser } from '../services/workspace-provision.service';

export const authenticate = asyncHandler(
  async (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    const cookieToken = req.cookies?.accessToken as string | undefined;
    const token = bearer || cookieToken;

    if (!token) {
      throw ApiError.unauthorized('Authentication required');
    }

    let payload;
    try {
      payload = verifyAccessToken(token);
    } catch {
      throw ApiError.unauthorized('Invalid or expired access token');
    }

    const user = await User.findById(payload.sub);
    if (!user || !user.isActive) {
      throw ApiError.unauthorized('User account is inactive or not found');
    }

    if (await ensurePrivateWorkspaceForEndUser(user)) {
      await user.save();
    }

    req.user = {
      id: user._id.toString(),
      email: user.email,
      name: user.name,
      role: user.role,
      permissions: ROLE_PERMISSIONS[user.role],
      workspaceIds: user.workspaceIds.map((id) => id.toString()),
      activeWorkspaceId: user.activeWorkspaceId?.toString(),
    };

    next();
  }
);
