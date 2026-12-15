import { Types } from 'mongoose';
import { ProcessingJob } from '../models';

type RfpJobHandler = (jobId: string) => Promise<void>;

let handler: RfpJobHandler | null = null;
let running = false;
const MAX_CONCURRENT = Number(process.env.RFP_PROCESSING_CONCURRENCY || 1);
let active = 0;

const RFP_JOB_TYPES = new Set(['rfp_extract', 'rfp_match']);

export function registerRfpJobHandler(fn: RfpJobHandler) {
  handler = fn;
}

export async function enqueueRfpJob(input: {
  workspaceId: string;
  rfpId: string;
  type: 'rfp_extract' | 'rfp_match';
  createdBy?: string;
}) {
  const existing = await ProcessingJob.findOne({
    rfpId: new Types.ObjectId(input.rfpId),
    type: input.type,
    status: { $in: ['queued', 'running'] },
  });
  if (existing) {
    return existing;
  }

  const job = await ProcessingJob.create({
    workspaceId: new Types.ObjectId(input.workspaceId),
    rfpId: new Types.ObjectId(input.rfpId),
    type: input.type,
    status: 'queued',
    progress: 0,
    stage: 'queued',
    createdBy: input.createdBy ? new Types.ObjectId(input.createdBy) : undefined,
  });

  void pumpRfpQueue();
  return job;
}

export async function pumpRfpQueue() {
  if (!handler || running) return;
  running = true;

  try {
    while (active < MAX_CONCURRENT) {
      const job = await ProcessingJob.findOneAndUpdate(
        { status: 'queued', type: { $in: [...RFP_JOB_TYPES] } },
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
          const failed = await ProcessingJob.findById(jobId);
          const attempts = failed?.attempts ?? 1;
          const maxAttempts = failed?.maxAttempts ?? 3;
          await ProcessingJob.findByIdAndUpdate(jobId, {
            status: attempts >= maxAttempts ? 'failed' : 'queued',
            error: (err as Error).message,
            finishedAt: attempts >= maxAttempts ? new Date() : undefined,
            progress: attempts >= maxAttempts ? 100 : failed?.progress ?? 0,
            stage: attempts >= maxAttempts ? 'failed' : 'retry',
          });
        })
        .finally(() => {
          active -= 1;
          void pumpRfpQueue();
        });
    }
  } finally {
    running = false;
  }
}