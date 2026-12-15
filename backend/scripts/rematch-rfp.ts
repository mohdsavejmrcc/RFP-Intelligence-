/**
 * Re-run Product 9.0 matching for an existing RFP (no re-extract).
 * Usage:
 *   npx tsx scripts/rematch-rfp.ts [rfpId]
 *   npx tsx scripts/rematch-rfp.ts [rfpId] --gaps-only
 *   npx tsx scripts/rematch-rfp.ts [rfpId] --gaps-only --all-non-green
 */
import { connectDatabase } from '../src/config/database';
import { Rfp } from '../src/models';
import {
  refreshRfpTotals,
  rematchGapPointers,
} from '../src/services/rfp.service';
import {
  runPointerMatchingBatch,
  summarizeRfpAssessment,
} from '../src/services/rfp-match.service';
import { RfpRequirement } from '../src/models';
import type { AuthUser } from '../src/types/express';

async function main() {
  const args = process.argv.slice(2);
  const gapsOnly = args.includes('--gaps-only');
  const allNonGreen = args.includes('--all-non-green');
  const rfpId = args.find((a) => !a.startsWith('--')) || '6b1fb36cae5421a9f03bf59b';
  const t0 = Date.now();
  await connectDatabase();

  const rfp = await Rfp.findById(rfpId);
  if (!rfp) throw new Error(`RFP not found: ${rfpId}`);

  const workspaceId = rfp.workspaceId.toString();
  const userId = rfp.uploadedBy.toString();
  const user: AuthUser = {
    id: userId,
    name: 'Rematch script',
    workspaceIds: [workspaceId],
    activeWorkspaceId: workspaceId,
    role: 'admin',
    email: 'script@local',
    permissions: [],
  };

  if (gapsOnly) {
    await rematchGapPointers(user, rfpId, undefined, {
      scope: allNonGreen ? 'all_non_green' : 'edited',
    });
  } else {
    const reqs = await RfpRequirement.find({ rfpId }).sort({ requirementKey: 1 });
    if (!reqs.length) throw new Error('No requirements');
    const emit = () => {};
    await runPointerMatchingBatch({
      workspaceId,
      rfpId,
      userId,
      reqDocs: reqs,
      emit,
    });
    await refreshRfpTotals(rfpId);
    await summarizeRfpAssessment(rfpId);
  }

  const updated = await Rfp.findById(rfpId);
  console.log('Done:', {
    gapsOnly,
    scope: gapsOnly ? (allNonGreen ? 'all_non_green' : 'edited') : 'full',
    totalMs: Date.now() - t0,
    overall: updated?.overallCompliance,
    pointerLink: updated?.pointerLinkCoverage,
    green: updated?.fullyCompliant,
    orange: updated?.partiallyCompliant,
    red: updated?.notCompliant,
    grey: updated?.needsClarification,
  });
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});