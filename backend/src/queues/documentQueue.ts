import { Types } from 'mongoose';
import { ProcessingJob } from '../models';

type JobHandler = (jobId: string) => Promise<void>;

let handler: JobHandler | null = null;
let running = false;
const MAX_CONCURRENT = Number(process.env.DOC_PROCESSING_CONCURRENCY || 1);
let active = 0;

export function registerDocumentJobHandler(fn: JobHandler) {
  handler = fn;
}

export async function enqueueDocumentJob(input: {
  workspaceId: string;
  documentId: string;
  type: 'document_ingest' | 'document_reprocess' | 'document_delete_vectors';
  createdBy?: string;
}) {
  const job = await ProcessingJob.create({
    workspaceId: new Types.ObjectId(input.workspaceId),
    documentId: new Types.ObjectId(input.documentId),
    type: input.type,
    status: 'queued',
    progress: 0,
    createdBy: input.createdBy
      ? new Types.ObjectId(input.createdBy)
      : undefined,
  });

  void pumpQueue();
  return job;
}

export async function pumpQueue() {
  if (!handler || running) return;
  running = true;

  try {
    while (active < MAX_CONCURRENT) {
      const job = await ProcessingJob.findOneAndUpdate(
        { status: 'queued' },
        {
          $set: { status: 'running', startedAt: new Date(), stage: 'starting' },
          $inc: { attempts: 1 },
        },
        { sort: { createdAt: 1 }, new: true }
      );

      if (!job) break;

      active += 1;
      const jobId = job._id.toString();
      void handler(jobId)
        .catch(async (err) => {
          await ProcessingJob.findByIdAndUpdate(jobId, {
            status: 'failed',
            error: (err as Error).message,
            finishedAt: new Date(),
            progress: 100,
          });
        })
        .finally(() => {
          active -= 1;
          void pumpQueue();
        });
    }
  } finally {
    running = false;
  }
}

export function getQueueStats() {
  return { active, maxConcurrent: MAX_CONCURRENT };
}
