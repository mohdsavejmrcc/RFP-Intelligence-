import { z } from 'zod';

export const updateAiConfigSchema = z.object({
  llmProvider: z.string().min(2).optional(),
  ollamaBaseUrl: z.string().url().optional(),
  llmModel: z.string().min(1).optional(),
  embeddingModel: z.string().min(1).optional(),
  rerankerModel: z.string().optional(),
  chunkSize: z.number().int().min(200).max(4000).optional(),
  chunkOverlap: z.number().int().min(0).max(1000).optional(),
  topK: z.number().int().min(1).max(50).optional(),
  similarityThreshold: z.number().min(0).max(1).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(64).max(16384).optional(),
  contextWindow: z.number().int().min(512).max(128000).optional(),
});

export const auditLogsQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  action: z.string().optional(),
});
