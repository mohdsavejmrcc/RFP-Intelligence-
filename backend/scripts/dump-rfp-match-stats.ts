import mongoose from 'mongoose';

async function main() {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/rfp_intelligence');
  const Rfp = mongoose.connection.collection('rfps');
  const Req = mongoose.connection.collection('rfprequirements');
  const rfp = await Rfp.findOne(
    { title: /Learning Management/i, isDeleted: { $ne: true } },
    { sort: { updatedAt: -1 } }
  );
  if (!rfp) {
    console.log('no rfp');
    return;
  }
  console.log(
    'rfp',
    rfp._id.toString(),
    rfp.status,
    'overall',
    rfp.overallCompliance,
    'weighted',
    rfp.weightedCompliance,
    'counts',
    rfp.fullyCompliant,
    rfp.partiallyCompliant,
    rfp.notCompliant,
    rfp.needsClarification
  );
  const reqs = await Req.find({ rfpId: rfp._id }).toArray();
  const byStatus: Record<string, number> = {};
  const byRec: Record<string, number> = {};
  const byStrength: Record<string, number> = {};
  for (const r of reqs) {
    byStatus[r.complianceStatus as string] = (byStatus[r.complianceStatus as string] || 0) + 1;
    const rt = (r.recommendationType as string) || 'none';
    byRec[rt] = (byRec[rt] || 0) + 1;
    const ms = (r.matchStrength as string) || 'none';
    byStrength[ms] = (byStrength[ms] || 0) + 1;
  }
  console.log('byStatus', byStatus);
  console.log('byRec', byRec);
  console.log('byStrength', byStrength);
  const grey = reqs.filter((r) => r.complianceStatus === 'GREY').slice(0, 10);
  for (const g of grey) {
    console.log('---', g.requirementKey, g.title);
    console.log('match', g.matchedCapabilityName, 'strength', g.matchStrength, 'rec', g.recommendationType);
    const lines = String(g.aiAnalysis || '').split('\n').slice(0, 4);
    console.log(lines.join(' | '));
  }
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});