#!/usr/bin/env node
// npm run check:knowledge: the benefit knowledge validator plus the campaign data validator (#1361).
import {readFileSync} from 'node:fs';
import {validateKnowledge} from '../src/knowledge.js';
import {validateCampaigns} from '../src/campaigns.js';
import {cardProducts} from '../src/productCatalog.js';

const read = name => JSON.parse(readFileSync(new URL(`../src/data/campaigns/${name}.json`, import.meta.url), 'utf8'));
export function checkCampaigns() {
  const data = read('hk'), sources = read('sources');
  const productIds = new Set(cardProducts.map(p => p.id));
  const result = validateCampaigns(data, {productIds, sourceIssuers: new Set(sources.sources.map(s => s.issuer))});
  for (const s of sources.sources) {
    const recorded = new Set(data.campaigns.filter(c => c.issuer === s.issuer).map(c => c.sourceUrl)).size;
    const l = s.lastRead;
    if (!l) continue; // register-only issuer (index recorded, nothing extracted yet) or no public index (#1362)
    if (recorded + l.leftOut.length !== l.indexCount) result.errors.push({id: s.issuer, message: `index ${l.indexCount} != recorded pages ${recorded} + left out ${l.leftOut.length}`});
  }
  return {valid: !result.errors.length, errors: result.errors};
}
if (process.argv[1] === new URL(import.meta.url).pathname) {
  const knowledge = validateKnowledge(), campaigns = checkCampaigns();
  if (!knowledge.valid) console.error(JSON.stringify(knowledge, null, 2));
  for (const e of campaigns.errors) console.error(`campaign ${e.id}: ${e.message}`);
  console.log(`knowledge ${knowledge.valid ? 'ok' : 'FAILED'}; campaigns ${campaigns.valid ? 'ok' : 'FAILED'}`);
  process.exit(knowledge.valid && campaigns.valid ? 0 : 1);
}
