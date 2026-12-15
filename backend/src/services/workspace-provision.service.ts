import { Types } from 'mongoose';
import { env } from '../config/env';
import { RoleName } from '../constants/roles';
import { Workspace } from '../models';

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 48);
}

/** Shared org workspace — admin RFPs; never assign to clients. */
export async function getDefaultOrgWorkspaceId(): Promise<Types.ObjectId> {
  const slug = slugify(env.defaultWorkspaceName);
  let workspace = await Workspace.findOne({ slug });
  if (!workspace) {
    workspace = await Workspace.create({
      name: env.defaultWorkspaceName,
      slug,
      description: 'Default organizational workspace',
      isActive: true,
    });
  }
  return workspace._id;
}

export async function isDefaultOrgWorkspace(
  workspaceId: Types.ObjectId | string | undefined
): Promise<boolean> {
  if (!workspaceId) return false;
  const defaultId = await getDefaultOrgWorkspaceId();
  return defaultId.toString() === workspaceId.toString();
}

export async function createPersonalWorkspace(
  name: string,
  email: string,
  createdByUserId?: string
) {
  const base =
    slugify(`${name}-${email.split('@')[0]}`) ||
    `client-${Date.now().toString(36)}`;
  let slug = base;
  let n = 1;
  while (await Workspace.exists({ slug })) {
    slug = `${base}-${n++}`;
  }
  return Workspace.create({
    name: `${name}'s workspace`,
    slug,
    description: 'Private client workspace',
    isActive: true,
    ...(createdByUserId ? { createdBy: new Types.ObjectId(createdByUserId) } : {}),
  });
}

/** Clients/viewers always get an isolated workspace; staff use the org default. */
export async function provisionWorkspacesForNewUser(
  role: RoleName,
  name: string,
  email: string,
  createdByUserId?: string
): Promise<{
  workspaceIds: Types.ObjectId[];
  activeWorkspaceId: Types.ObjectId;
}> {
  if (role === 'client' || role === 'viewer') {
    const personal = await createPersonalWorkspace(name, email, createdByUserId);
    return { workspaceIds: [personal._id], activeWorkspaceId: personal._id };
  }
  const orgId = await getDefaultOrgWorkspaceId();
  return { workspaceIds: [orgId], activeWorkspaceId: orgId };
}

/**
 * Clients accidentally placed in the org default workspace (legacy SSO auto-provision)
 * get a private workspace on next login.
 */
export async function ensurePrivateWorkspaceForEndUser(user: {
  _id: Types.ObjectId;
  role: RoleName;
  name: string;
  email: string;
  workspaceIds: Types.ObjectId[];
  activeWorkspaceId?: Types.ObjectId;
}): Promise<boolean> {
  if (user.role !== 'client' && user.role !== 'viewer') {
    return false;
  }

  const currentId = user.activeWorkspaceId || user.workspaceIds[0];
  if (!currentId) {
    const provisioned = await provisionWorkspacesForNewUser(
      user.role,
      user.name,
      user.email,
      user._id.toString()
    );
    user.workspaceIds = provisioned.workspaceIds;
    user.activeWorkspaceId = provisioned.activeWorkspaceId;
    return true;
  }

  if (!(await isDefaultOrgWorkspace(currentId))) {
    return false;
  }

  const personal = await createPersonalWorkspace(
    user.name,
    user.email,
    user._id.toString()
  );
  user.workspaceIds = [personal._id];
  user.activeWorkspaceId = personal._id;
  return true;
}