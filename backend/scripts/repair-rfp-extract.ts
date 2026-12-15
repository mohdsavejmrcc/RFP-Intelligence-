/**
 * Reset stuck RFP extracts and re-run extraction (uses fixed fromJob path).
 * Usage: npx tsx scripts/repair-rfp-extract.ts [rfpId]
 */
import { connectDatabase } from '../src/config/database';
import { initPostgres } from '../src/db/postgres';
import { Rfp, ProcessingJob } from '../src/models';
import { extractRfpPointers } from '../src/services/rfp.service';

async function main() {
  const targetId = process.argv[2];
  await connectDatabase();
  try {
    await initPostgres();
  } catch {
    // extract does not require Postgres
  }

  const filter = targetId
    ? { _id: targetId, isDeleted: false }
    : { isDeleted: false, status: { $in: ['Extracting', 'Failed'] } };

  const rfps = await Rfp.find(filter).sort({ updatedAt: -1 }).limit(5);
  if (!rfps.length) {
    console.log('No stuck/failed RFPs found.');
    process.exit(0);
  }

  for (const rfp of rfps) {
    const id = rfp._id.toString();
    const workspaceId = rfp.workspaceId.toString();
    console.log(`Repairing: ${id} | ${rfp.title} | status=${rfp.status}`);

    await ProcessingJob.updateMany(
      { rfpId: rfp._id, type: 'rfp_extract', status: { $in: ['queued', 'running'] } },
      { $set: { status: 'failed', error: 'repaired by script', finishedAt: new Date() } }
    );

    const user = {
      id: rfp.uploadedBy.toString(),
      email: 'repair@rfp.local',
      name: 'Repair Script',
      role: 'super_admin' as const,
      permissions: ['*'],
      workspaceIds: [workspaceId],
      activeWorkspaceId: workspaceId,
    };

    const result = await extractRfpPointers(user, id, undefined, { fromJob: true });
    if (result) {
      console.log(`OK → ReviewPending, requirements=${result.requirementCount}`);
    } else {
      const fresh = await Rfp.findById(id);
      console.error(`FAILED: ${fresh?.processingError || 'unknown'}`);
    }
  }

  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});