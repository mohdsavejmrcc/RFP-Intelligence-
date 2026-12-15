import { Request } from 'express';
import { Types } from 'mongoose';
import { AuditLog } from '../models';

interface AuditInput {
  action: string;
  resourceType: string;
  resourceId?: string;
  workspaceId?: string;
  metadata?: Record<string, unknown>;
  actorId?: string;
  actorEmail?: string;
  req?: Request;
}

export async function writeAuditLog(input: AuditInput): Promise<void> {
  const actorId = input.actorId || input.req?.user?.id;
  const actorEmail = input.actorEmail || input.req?.user?.email;

  await AuditLog.create({
    actorId: actorId ? new Types.ObjectId(actorId) : undefined,
    actorEmail,
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    workspaceId: input.workspaceId
      ? new Types.ObjectId(input.workspaceId)
      : undefined,
    ipAddress: input.req?.ip,
    userAgent: input.req?.get('user-agent') || undefined,
    metadata: input.metadata,
  });
}
