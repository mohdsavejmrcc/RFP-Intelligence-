import type { Server as SocketServer } from 'socket.io';
import { ProcessingJob } from '../models';
import { pumpRfpQueue, registerRfpJobHandler } from '../queues/rfpQueue';
import { confirmAndMatchRfp, extractRfpPointers } from '../services/rfp.service';
import { purgeExpiredRfpEmbeddings } from '../services/rfp-embedding.service';

function jobUser(job: InstanceType<typeof ProcessingJob>) {
  const workspaceId = job.workspaceId.toString();
  return {
    id: job.createdBy?.toString() || workspaceId,
    email: 'system@rfp.local',
    name: 'RFP Processor',
    role: 'admin' as const,
    permissions: ['*'] as string[],
    workspaceIds: [workspaceId],
    activeWorkspaceId: workspaceId,
  };
}

export function initRfpProcessor(_io: SocketServer) {
  registerRfpJobHandler(async (jobId: string) => {
    const job = await ProcessingJob.findById(jobId);
    if (!job || !job.rfpId) return;

    const rfpId = job.rfpId.toString();
    const user = jobUser(job);

    if (job.type === 'rfp_extract') {
      await ProcessingJob.findByIdAndUpdate(jobId, {
        stage: 'extract_document',
        progress: 5,
      });
      const result = await extractRfpPointers(user, rfpId, undefined, { fromJob: true });
      if (!result) {
        throw new Error('RFP extract failed — see RFP processing error');
      }
      await ProcessingJob.findByIdAndUpdate(jobId, {
        status: 'completed',
        progress: 100,
        stage: 'review_pending',
        finishedAt: new Date(),
        result: { rfpId },
      });
      return;
    }

    if (job.type === 'rfp_match') {
      await ProcessingJob.findByIdAndUpdate(jobId, {
        stage: 'semantic_matching',
        progress: 10,
      });
      await confirmAndMatchRfp(user, rfpId);
      await ProcessingJob.findByIdAndUpdate(jobId, {
        status: 'completed',
        progress: 100,
        stage: 'analysed',
        finishedAt: new Date(),
        result: { rfpId },
      });
    }
  });

  void purgeExpiredRfpEmbeddings().catch(() => undefined);
  void pumpRfpQueue();
}