import { NextFunction, Request, Response } from 'express';
import { Permission, RoleName } from '../constants/roles';
import { ApiError } from '../utils/ApiError';

export function requirePermissions(...required: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(ApiError.unauthorized());
    }

    const hasAll = required.every((permission) =>
      req.user!.permissions.includes(permission)
    );

    if (!hasAll) {
      return next(ApiError.forbidden('Insufficient permissions'));
    }

    return next();
  };
}

export function requireRoles(...roles: RoleName[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(ApiError.unauthorized());
    }

    if (!roles.includes(req.user.role)) {
      return next(ApiError.forbidden('Insufficient role'));
    }

    return next();
  };
}
