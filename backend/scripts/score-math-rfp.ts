import { connectDatabase } from '../src/config/database';
import { Rfp, RfpRequirement } from '../src/models';

async function main() {
  await connectDatabase();
  const rfp = await Rfp.findById('6b1fb36cae5421a9f03bf59b');
  if (!rfp) throw new Error('rfp missing');
  const reqs = await RfpRequirement.find({ rfpId: rfp._id });
  let g = 0,
    o = 0,
    r = 0,
    grey = 0;
  for (const x of reqs) {
    if (x.complianceStatus === 'GREEN') g++;
    else if (x.complianceStatus === 'ORANGE') o++;
    else if (x.complianceStatus === 'RED') r++;
    else grey++;
  }
  const assessed = g + o + r;
  const uiPct = Math.round(((g * 100 + o * 50 + r * 0) / assessed) * 100) / 100;
  const linked = g + o + grey; // has any related cap (grey often has weak match)
  console.log({ total: reqs.length, green: g, orange: o, red: r, grey, assessed, uiPct });
  console.log(
    'Rows with a related capability (green+orange+grey):',
    linked,
    '=',
    Math.round((linked / reqs.length) * 100),
    '%'
  );
  console.log(
    'If orange counted as full (optimistic):',
    Math.round(((g * 100 + o * 100) / assessed) * 100) / 100,
    '% on assessed only'
  );
  const red = reqs.filter((x) => x.complianceStatus === 'RED');
  for (const x of red) {
    console.log('RED', x.requirementKey, x.title);
    console.log('  gap:', x.identifiedGap || x.aiAnalysis?.split('\n')[0]);
  }
  process.exit(0);
}

main();