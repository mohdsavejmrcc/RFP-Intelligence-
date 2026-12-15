import path from 'path';
import { Types } from 'mongoose';
import { ActionItem } from '../models';
import { ApiError } from '../utils/ApiError';
import { AuthUser } from '../types/express';
import { saveUploadedFile } from './storage.service';
import { reassessRequirement } from './rfp.service';

function requireWorkspace(user: AuthUser): string {
  const workspaceId = user.activeWorkspaceId || user.workspaceIds[0];
  if (!workspaceId) throw ApiError.badRequest('No active workspace assigned');
  return workspaceId;
}

function toPublic(item: InstanceType<typeof ActionItem>) {
  return {
    id: item._id.toString(),
    title: item.title,
    description: item.description,
    rfpId: item.rfpId?.toString(),
    requirementId: item.requirementId?.toString(),
    assignedTo: item.assignedTo?.toString(),
    priority: item.priority,
    dueDate: item.dueDate,
    status: item.status,
    comments: item.comments.map((c) => ({
      userId: c.userId.toString(),
      text: c.text,
      createdAt: c.createdAt,
    })),
    attachments: item.attachments.map((a) => ({
      name: a.name,
      uploadedBy: a.uploadedBy.toString(),
      uploadedAt: a.uploadedAt,
    })),
    createdBy: item.createdBy.toString(),
    completedAt: item.completedAt,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

export async function listActionItems(
  user: AuthUser,
  query: { status?: string; rfpId?: string; page?: number; limit?: number }
) {
  const workspaceId = requireWorkspace(user);
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 50));
  const filter: Record<string, unknown> = { workspaceId };
  if (query.status) filter.status = query.status;
  if (query.rfpId) filter.rfpId = query.rfpId;

  const [items, total] = await Promise.all([
    ActionItem.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    ActionItem.countDocuments(filter),
  ]);

  return { items: items.map(toPublic), page, limit, total };
}

export async function createActionItem(
  user: AuthUser,
  input: {
    title: string;
    description: string;
    rfpId?: string;
    requirementId?: string;
    assignedTo?: string;
    priority?: 'critical' | 'high' | 'medium' | 'low';
    dueDate?: string;
  }
) {
  const workspaceId = requireWorkspace(user);
  const item = await ActionItem.create({
    workspaceId,
    title: input.title,
    description: input.description,
    rfpId: input.rfpId ? new Types.ObjectId(input.rfpId) : undefined,
    requirementId: input.requirementId
      ? new Types.ObjectId(input.requirementId)
      : undefined,
    assignedTo: input.assignedTo
      ? new Types.ObjectId(input.assignedTo)
      : undefined,
    priority: input.priority || 'medium',
    dueDate: input.dueDate ? new Date(input.dueDate) : undefined,
    createdBy: new Types.ObjectId(user.id),
  });
  return toPublic(item);
}

export async function updateActionItem(
  user: AuthUser,
  id: string,
  input: {
    title?: string;
    description?: string;
    assignedTo?: string | null;
    priority?: 'critical' | 'high' | 'medium' | 'low';
    dueDate?: string | null;
    status?: 'Open' | 'In Progress' | 'Under Review' | 'Completed' | 'Closed';
    comment?: string;
  }
) {
  const workspaceId = requireWorkspace(user);
  const item = await ActionItem.findOne({ _id: id, workspaceId });
  if (!item) throw ApiError.notFound('Action item not found');

  if (input.title !== undefined) item.title = input.title;
  if (input.description !== undefined) item.description = input.description;
  if (input.priority !== undefined) item.priority = input.priority;
  if (input.dueDate !== undefined) {
    item.dueDate = input.dueDate ? new Date(input.dueDate) : undefined;
  }
  if (input.assignedTo !== undefined) {
    item.assignedTo = input.assignedTo
      ? new Types.ObjectId(input.assignedTo)
      : undefined;
  }
  if (input.status !== undefined) {
    item.status = input.status;
    if (input.status === 'Completed' || input.status === 'Closed') {
      item.completedAt = new Date();
    }
  }
  if (input.comment?.trim()) {
    item.comments.push({
      userId: new Types.ObjectId(user.id),
      text: input.comment.trim(),
      createdAt: new Date(),
    });
  }

  await item.save();
  return toPublic(item);
}

export async function addEvidenceAndReassess(
  user: AuthUser,
  id: string,
  file: Express.Multer.File
) {
  const workspaceId = requireWorkspace(user);
  const item = await ActionItem.findOne({ _id: id, workspaceId });
  if (!item) throw ApiError.notFound('Action item not found');

  const saved = await saveUploadedFile({
    workspaceId,
    documentId: `action-evidence/${item._id.toString()}`,
    version: item.attachments.length + 1,
    originalName: file.originalname,
    buffer: file.buffer,
  });

  item.attachments.push({
    name: path.basename(file.originalname),
    storagePath: saved.storagePath,
    uploadedBy: new Types.ObjectId(user.id),
    uploadedAt: new Date(),
  });
  item.status = 'Under Review';
  await item.save();

  if (item.requirementId) {
    await reassessRequirement(user, item.requirementId.toString());
  }

  return toPublic(item);
}
