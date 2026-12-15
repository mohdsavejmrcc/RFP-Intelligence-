import { z } from 'zod';
import { ROLE_NAMES } from '../constants/roles';

const passwordField = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .regex(/[A-Z]/, 'Password must include an uppercase letter')
  .regex(/[a-z]/, 'Password must include a lowercase letter')
  .regex(/[0-9]/, 'Password must include a number');

export const createUserSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  name: z.string().min(2, 'Name must be at least 2 characters').max(120),
  /** Omitted for Tenneo SSO invites — server provisions with random credential. */
  password: passwordField.optional(),
  role: z.enum(ROLE_NAMES, {
    errorMap: () => ({ message: 'Select a valid role' }),
  }),
  workspaceIds: z.array(z.string()).optional(),
});

export const updateUserSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  role: z.enum(ROLE_NAMES).optional(),
  isActive: z.boolean().optional(),
  workspaceIds: z.array(z.string()).optional(),
  /** Admin-only: sets a new temporary password (forces change on next login). */
  password: passwordField.optional(),
});

export const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  search: z.string().optional(),
  role: z.string().optional(),
  isActive: z.enum(['true', 'false']).optional(),
});
