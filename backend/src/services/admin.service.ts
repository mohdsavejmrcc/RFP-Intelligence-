import { env } from '../config/env';
import {
  ActionItem,
  AiConfiguration,
  AuditLog,
  DocumentModel,
  DocumentChunk,
  ProcessingJob,
  Rfp,
  RfpRequirement,
  SystemSettings,
  User,
  Workspace,
} from '../models';
import mongoose from 'mongoose';
import { aiHealth } from './aiClient.service';

export async function getAdminDashboard() {
  const [
    totalUsers,
    activeUsers,
    usersByRole,
    totalWorkspaces,
    recentAudit,
    aiConfig,
    docsTotal,
    docsIndexed,
    docsPending,
    docsFailed,
    queueDepth,
    currentlyProcessing,
    recentDocuments,
    rfpsTotal,
    rfpsAnalysed,
    complianceAgg,
    gapsPending,
    recentRfps,
  ] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ isActive: true }),
    User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]),
    Workspace.countDocuments({ isActive: true }),
    AuditLog.find().sort({ createdAt: -1 }).limit(10).lean(),
    AiConfiguration.findOne({ isActive: true }).sort({ updatedAt: -1 }).lean(),
    DocumentModel.countDocuments({ isDeleted: false }),
    DocumentModel.countDocuments({ isDeleted: false, processingStatus: 'Indexed' }),
    DocumentModel.countDocuments({
      isDeleted: false,
      processingStatus: {
        $in: ['Uploaded', 'Extracting', 'Chunking', 'Embedding', 'Reprocessing'],
      },
    }),
    DocumentModel.countDocuments({ isDeleted: false, processingStatus: 'Failed' }),
    ProcessingJob.countDocuments({ status: 'queued' }),
    ProcessingJob.countDocuments({ status: 'running' }),
    DocumentModel.find({ isDeleted: false })
      .sort({ createdAt: -1 })
      .limit(5)
      .lean(),
    Rfp.countDocuments({ isDeleted: false }),
    Rfp.countDocuments({ isDeleted: false, status: 'Analysed' }),
    Rfp.aggregate([
      { $match: { isDeleted: false, overallCompliance: { $ne: null } } },
      { $group: { _id: null, avg: { $avg: '$overallCompliance' } } },
    ]),
    RfpRequirement.countDocuments({
      complianceStatus: { $in: ['RED', 'ORANGE'] },
    }),
    Rfp.find({ isDeleted: false }).sort({ createdAt: -1 }).limit(5).lean(),
  ]);

  return {
    users: {
      total: totalUsers,
      active: activeUsers,
      byRole: usersByRole.map((r) => ({ role: r._id, count: r.count })),
    },
    workspaces: { total: totalWorkspaces },
    documents: {
      total: docsTotal,
      indexed: docsIndexed,
      pending: docsPending,
      failed: docsFailed,
    },
    rfps: {
      total: rfpsTotal,
      analysed: rfpsAnalysed,
      overallCompliance:
        complianceAgg[0]?.avg != null ? Math.round(complianceAgg[0].avg) : null,
    },
    gaps: { pending: gapsPending },
    processing: {
      queueDepth,
      currentlyProcessing,
    },
    ai: {
      provider: aiConfig?.llmProvider ?? env.llmProvider,
      llmModel: aiConfig?.llmModel ?? env.llmModel,
      embeddingModel: aiConfig?.embeddingModel ?? env.embeddingModel,
      configured: Boolean(aiConfig),
    },
    recentDocuments: recentDocuments.map((doc) => ({
      id: doc._id.toString(),
      name: doc.name,
      processingStatus: doc.processingStatus,
      category: doc.category,
      createdAt: doc.createdAt,
    })),
    recentRfps: recentRfps.map((rfp) => ({
      id: rfp._id.toString(),
      title: rfp.title,
      status: rfp.status,
      overallCompliance: rfp.overallCompliance,
      createdAt: rfp.createdAt,
    })),
    recentActivity: recentAudit.map((log) => ({
      id: log._id.toString(),
      action: log.action,
      resourceType: log.resourceType,
      resourceId: log.resourceId,
      actorEmail: log.actorEmail,
      createdAt: log.createdAt,
    })),
    actionItemsOpen: await ActionItem.countDocuments({
      status: { $in: ['Open', 'In Progress', 'Under Review'] },
    }),
    totalVectors: await DocumentChunk.countDocuments(),
  };
}

export async function getSystemHealth() {
  const mongoState = mongoose.connection.readyState;
  const mongoOk = mongoState === 1;

  let pgvectorOk = false;
  let ollamaOk = false;

  try {
    const { getPostgresPool } = await import('../db/postgres');
    await getPostgresPool().query('SELECT 1');
    pgvectorOk = true;
  } catch {
    pgvectorOk = false;
  }

  try {
    const res = await fetch(`${env.ollamaBaseUrl}/api/tags`, {
      signal: AbortSignal.timeout(2000),
    });
    ollamaOk = res.ok;
  } catch {
    ollamaOk = false;
  }

  const ai = await aiHealth();

  return {
    status: mongoOk ? 'degraded_ok' : 'unhealthy',
    services: {
      api: { status: 'healthy' },
      mongodb: {
        status: mongoOk ? 'healthy' : 'unhealthy',
        readyState: mongoState,
      },
      pgvector: {
        status: pgvectorOk ? 'healthy' : 'unavailable',
        url: env.databaseUrl,
      },
      ollama: {
        status: ollamaOk ? 'healthy' : 'unavailable',
        url: env.ollamaBaseUrl,
      },
      aiService: {
        status: ai.status === 'ok' ? 'healthy' : ai.status,
        url: env.aiServiceUrl,
      },
    },
    timestamp: new Date().toISOString(),
  };
}

export async function listProcessingJobs(query: {
  page?: number;
  limit?: number;
  status?: string;
}) {
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 20));
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;

  const [items, total] = await Promise.all([
    ProcessingJob.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    ProcessingJob.countDocuments(filter),
  ]);

  return {
    items: items.map((job) => ({
      id: job._id.toString(),
      workspaceId: job.workspaceId.toString(),
      documentId: job.documentId?.toString(),
      type: job.type,
      status: job.status,
      progress: job.progress,
      stage: job.stage,
      attempts: job.attempts,
      error: job.error,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      createdAt: job.createdAt,
    })),
    page,
    limit,
    total,
  };
}

export async function listAuditLogs(query: {
  page?: number;
  limit?: number;
  action?: string;
}) {
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 20));
  const filter: Record<string, unknown> = {};
  if (query.action) filter.action = query.action;

  const [items, total] = await Promise.all([
    AuditLog.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    AuditLog.countDocuments(filter),
  ]);

  return {
    items: items.map((log) => ({
      id: log._id.toString(),
      action: log.action,
      resourceType: log.resourceType,
      resourceId: log.resourceId,
      actorId: log.actorId?.toString(),
      actorEmail: log.actorEmail,
      workspaceId: log.workspaceId?.toString(),
      metadata: log.metadata,
      ipAddress: log.ipAddress,
      createdAt: log.createdAt,
    })),
    page,
    limit,
    total,
  };
}

export async function getAiConfig() {
  let config = await AiConfiguration.findOne({ isActive: true }).sort({
    updatedAt: -1,
  });

  if (!config) {
    config = await AiConfiguration.create({
      llmProvider: env.llmProvider,
      ollamaBaseUrl: env.ollamaBaseUrl,
      llmModel: env.llmModel,
      embeddingModel: env.embeddingModel,
      rerankerModel: env.rerankerModel || undefined,
      chunkSize: env.chunkSize,
      chunkOverlap: env.chunkOverlap,
      topK: env.retrievalTopK,
      similarityThreshold: env.similarityThreshold,
      temperature: env.llmTemperature,
      maxTokens: env.llmMaxTokens,
      contextWindow: env.llmContextWindow,
      isActive: true,
    });
  }

  return {
    id: config._id.toString(),
    llmProvider: config.llmProvider,
    ollamaBaseUrl: config.ollamaBaseUrl,
    llmModel: config.llmModel,
    embeddingModel: config.embeddingModel,
    rerankerModel: config.rerankerModel,
    chunkSize: config.chunkSize,
    chunkOverlap: config.chunkOverlap,
    topK: config.topK,
    similarityThreshold: config.similarityThreshold,
    temperature: config.temperature,
    maxTokens: config.maxTokens,
    contextWindow: config.contextWindow,
    isActive: config.isActive,
    updatedAt: config.updatedAt,
  };
}

export async function updateAiConfig(
  userId: string,
  input: Partial<{
    llmProvider: string;
    ollamaBaseUrl: string;
    llmModel: string;
    embeddingModel: string;
    rerankerModel: string;
    chunkSize: number;
    chunkOverlap: number;
    topK: number;
    similarityThreshold: number;
    temperature: number;
    maxTokens: number;
    contextWindow: number;
  }>
) {
  const config = await getAiConfig();
  const doc = await AiConfiguration.findById(config.id);
  if (!doc) {
    throw new Error('AI configuration missing');
  }

  Object.assign(doc, input, { updatedBy: userId });
  await doc.save();

  await SystemSettings.findOneAndUpdate(
    { key: 'ai_config_snapshot' },
    { value: doc.toObject(), updatedBy: userId },
    { upsert: true }
  );

  return getAiConfig();
}
