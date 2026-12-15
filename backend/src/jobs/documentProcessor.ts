import { Server } from 'socket.io';
import {
  DocumentChunk,
  DocumentModel,
  DocumentVersion,
  ProcessingJob,
} from '../models';
import { env } from '../config/env';
import {
  deleteDocumentVectors,
  processDocument,
} from '../services/aiClient.service';
import { getAiConfig } from '../services/admin.service';
import {
  getQueueStats,
  pumpQueue,
  registerDocumentJobHandler,
} from '../queues/documentQueue';

let io: Server | null = null;

function emitProgress(
  workspaceId: string,
  payload: Record<string, unknown>
) {
  io?.to(`workspace:${workspaceId}`).emit('document:status', payload);
}

async function updateDocStage(
  documentId: string,
  workspaceId: string,
  status: string,
  progress: number,
  stage: string,
  extra?: Record<string, unknown>
) {
  await DocumentModel.findByIdAndUpdate(documentId, {
    processingStatus: status,
    ...(extra || {}),
  });
  emitProgress(workspaceId, {
    documentId,
    status,
    progress,
    stage,
    ...extra,
  });
}

async function handleJob(jobId: string) {
  const job = await ProcessingJob.findById(jobId);
  if (!job || !job.documentId) return;

  const documentId = job.documentId.toString();
  const workspaceId = job.workspaceId.toString();
  const doc = await DocumentModel.findById(documentId);

  if (!doc || doc.isDeleted) {
    await ProcessingJob.findByIdAndUpdate(jobId, {
      status: 'cancelled',
      finishedAt: new Date(),
      error: 'Document missing or deleted',
    });
    return;
  }

  try {
    if (job.type === 'document_delete_vectors') {
      await deleteDocumentVectors({
        document_id: documentId,
        qdrant_url: env.qdrantUrl,
        qdrant_collection: env.qdrantCollection,
      });
      await DocumentChunk.deleteMany({ documentId: doc._id });
      await ProcessingJob.findByIdAndUpdate(jobId, {
        status: 'completed',
        progress: 100,
        stage: 'done',
        finishedAt: new Date(),
      });
      return;
    }

    await ProcessingJob.findByIdAndUpdate(jobId, {
      progress: 5,
      stage: 'extracting',
    });
    await updateDocStage(documentId, workspaceId, 'Extracting', 10, 'extracting');

    // Ensure stale vectors are removed before re-index
    try {
      await deleteDocumentVectors({
        document_id: documentId,
        qdrant_url: env.qdrantUrl,
        qdrant_collection: env.qdrantCollection,
      });
      await DocumentChunk.deleteMany({ documentId: doc._id });
    } catch {
      // continue; process endpoint also upserts after delete attempt
    }

    await ProcessingJob.findByIdAndUpdate(jobId, {
      progress: 25,
      stage: 'chunking',
    });
    await updateDocStage(documentId, workspaceId, 'Chunking', 35, 'chunking');

    const config = await getAiConfig();

    await ProcessingJob.findByIdAndUpdate(jobId, {
      progress: 45,
      stage: 'embedding',
    });
    await updateDocStage(documentId, workspaceId, 'Embedding', 55, 'embedding');

    const result = await processDocument({
      document_id: documentId,
      document_name: doc.name,
      document_version: doc.version,
      workspace_id: workspaceId,
      category: doc.category,
      uploaded_by: doc.uploadedBy.toString(),
      file_path: doc.storagePath,
      file_type: doc.fileType,
      chunk_size: config.chunkSize,
      chunk_overlap: config.chunkOverlap,
      ollama_base_url: config.ollamaBaseUrl,
      embedding_model: config.embeddingModel,
      qdrant_url: env.qdrantUrl,
      qdrant_collection: env.qdrantCollection,
    });

    await DocumentChunk.insertMany(
      result.chunks.map((chunk) => ({
        documentId: doc._id,
        workspaceId: doc.workspaceId,
        chunkId: chunk.chunk_id,
        documentVersion: doc.version,
        pageNumber: chunk.page_number,
        sectionTitle: chunk.section_title,
        category: doc.category,
        text: chunk.text,
        tokenEstimate: chunk.token_estimate,
        vectorPointId: chunk.vector_point_id,
        uploadedBy: doc.uploadedBy,
      }))
    );

    doc.pageCount = result.page_count;
    doc.chunkCount = result.chunk_count;
    doc.processingStatus = 'Indexed';
    doc.embeddingStatus = 'complete';
    doc.lastProcessedAt = new Date();
    doc.processingError = undefined;
    await doc.save();

    if (doc.currentVersionId) {
      await DocumentVersion.findByIdAndUpdate(doc.currentVersionId, {
        pageCount: result.page_count,
        chunkCount: result.chunk_count,
      });
    }

    await ProcessingJob.findByIdAndUpdate(jobId, {
      status: 'completed',
      progress: 100,
      stage: 'indexed',
      finishedAt: new Date(),
      result: {
        page_count: result.page_count,
        chunk_count: result.chunk_count,
        vector_count: result.vector_count,
      },
    });

    emitProgress(workspaceId, {
      documentId,
      status: 'Indexed',
      progress: 100,
      stage: 'indexed',
      pageCount: result.page_count,
      chunkCount: result.chunk_count,
    });
  } catch (err) {
    const message = (err as Error).message || 'Processing failed';
    doc.processingStatus = 'Failed';
    doc.embeddingStatus = 'failed';
    doc.processingError = message;
    await doc.save();

    await ProcessingJob.findByIdAndUpdate(jobId, {
      status: 'failed',
      error: message,
      finishedAt: new Date(),
      progress: 100,
      stage: 'failed',
    });

    emitProgress(workspaceId, {
      documentId,
      status: 'Failed',
      progress: 100,
      stage: 'failed',
      error: message,
    });

    // Retry if attempts remain
    if (job.attempts < job.maxAttempts) {
      await ProcessingJob.create({
        workspaceId: job.workspaceId,
        documentId: job.documentId,
        type: job.type,
        status: 'queued',
        progress: 0,
        createdBy: job.createdBy,
        attempts: 0,
        maxAttempts: job.maxAttempts,
      });
      void pumpQueue();
    }
  }
}

export function initDocumentProcessor(socketServer: Server) {
  io = socketServer;
  registerDocumentJobHandler(handleJob);
  void pumpQueue();
  console.log(
    `[jobs] Document processor ready (concurrency=${getQueueStats().maxConcurrent})`
  );
}
