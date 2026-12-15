import { Request, Response } from 'express';
import { z } from 'zod';
import * as chatService from '../services/chat.service';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/response';

export const listConversations = asyncHandler(async (req: Request, res: Response) => {
  const query = z
    .object({
      page: z.coerce.number().optional(),
      limit: z.coerce.number().optional(),
      archived: z.string().optional(),
      pinned: z.string().optional(),
      search: z.string().optional(),
      conversationType: z.string().optional(),
    })
    .parse(req.query);
  const result = await chatService.listConversations(req.user!, query);
  return sendPaginated(res, result.items, {
    page: result.page,
    limit: result.limit,
    total: result.total,
  });
});

export const searchConversations = asyncHandler(async (req: Request, res: Response) => {
  const query = z
    .object({
      q: z.string().min(1),
      page: z.coerce.number().optional(),
      limit: z.coerce.number().optional(),
    })
    .parse(req.query);
  const result = await chatService.searchConversations(
    req.user!,
    query.q,
    query.page,
    query.limit
  );
  return sendPaginated(res, result.items, {
    page: result.page,
    limit: result.limit,
    total: result.total,
  });
});

export const createConversation = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      title: z.string().optional(),
      selectedRfpId: z.string().optional(),
      selectedRequirementId: z.string().optional(),
      knowledgeScope: z
        .object({
          mode: z
            .enum(['all', 'documents', 'folder', 'category', 'rfp', 'requirement'])
            .optional(),
          documentIds: z.array(z.string()).optional(),
          folderId: z.string().optional(),
          category: z.string().optional(),
        })
        .optional(),
    })
    .parse(req.body ?? {});
  const conversation = await chatService.createConversation(req.user!, body);
  return sendSuccess(res, { conversation }, 'Conversation created', 201);
});

export const getConversation = asyncHandler(async (req: Request, res: Response) => {
  const data = await chatService.getConversation(req.user!, req.params.id);
  return sendSuccess(res, data);
});

export const renameConversation = asyncHandler(async (req: Request, res: Response) => {
  const body = z.object({ title: z.string().min(1).max(160) }).parse(req.body);
  const conversation = await chatService.renameConversation(
    req.user!,
    req.params.id,
    body.title
  );
  return sendSuccess(res, { conversation }, 'Conversation renamed');
});

export const updateConversation = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      title: z.string().optional(),
      isPinned: z.boolean().optional(),
      isArchived: z.boolean().optional(),
      selectedRfpId: z.string().nullable().optional(),
      selectedRequirementId: z.string().nullable().optional(),
      knowledgeScope: z
        .object({
          mode: z
            .enum(['all', 'documents', 'folder', 'category', 'rfp', 'requirement'])
            .optional(),
          documentIds: z.array(z.string()).optional(),
          folderId: z.string().optional(),
          category: z.string().optional(),
        })
        .optional(),
    })
    .parse(req.body);
  const conversation = await chatService.updateConversation(
    req.user!,
    req.params.id,
    body
  );
  return sendSuccess(res, { conversation }, 'Conversation updated');
});

export const pinConversation = asyncHandler(async (req: Request, res: Response) => {
  const conversation = await chatService.updateConversation(req.user!, req.params.id, {
    isPinned: true,
  });
  return sendSuccess(res, { conversation }, 'Conversation pinned');
});

export const archiveConversation = asyncHandler(async (req: Request, res: Response) => {
  const conversation = await chatService.updateConversation(req.user!, req.params.id, {
    isArchived: true,
  });
  return sendSuccess(res, { conversation }, 'Conversation archived');
});

export const restoreConversation = asyncHandler(async (req: Request, res: Response) => {
  const conversation = await chatService.updateConversation(req.user!, req.params.id, {
    isArchived: false,
  });
  return sendSuccess(res, { conversation }, 'Conversation restored');
});

export const deleteConversation = asyncHandler(async (req: Request, res: Response) => {
  await chatService.deleteConversation(req.user!, req.params.id);
  return sendSuccess(res, null, 'Conversation deleted');
});

export const ask = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      question: z.string().min(1),
      conversationId: z.string().optional(),
      selectedRfpId: z.string().optional(),
      selectedRequirementId: z.string().optional(),
      knowledgeScope: z
        .object({
          mode: z
            .enum(['all', 'documents', 'folder', 'category', 'rfp', 'requirement'])
            .optional(),
          documentIds: z.array(z.string()).optional(),
          category: z.string().optional(),
        })
        .optional(),
    })
    .parse(req.body);
  const result = await chatService.askQuestion(req.user!, body, req);
  return sendSuccess(res, result);
});

export const suggested = asyncHandler(async (_req: Request, res: Response) => {
  return sendSuccess(res, {
    suggestedQuestions: chatService.getSuggestedQuestions(),
  });
});

export const exportConversation = asyncHandler(async (req: Request, res: Response) => {
  const file = await chatService.exportConversation(req.user!, req.params.id);
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${file.filename}"`
  );
  return res.send(file.content);
});
