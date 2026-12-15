import { Types } from 'mongoose';
import { RoleName } from '../constants/roles';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: RoleName;
  permissions: string[];
  workspaceIds: string[];
  activeWorkspaceId?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      requestId?: string;
    }
  }
}

export {};
