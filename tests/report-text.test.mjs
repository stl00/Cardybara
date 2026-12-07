import test from 'node:test';
import assert from 'node:assert/strict';
import {reportText} from './helpers/report-text.mjs';

test('report text hides only the report timestamps from the leak check',()=>{
 const at='2026-12-07T15:11:27.301Z';
 assert.ok(!reportText({createdAt:at,structure:{cards:[{capturedAt:at}]}}).includes('27.30'));
 for(const leak of [{rows:['27.30']},{createdAt:'$27.30'},{capturedAt:at+' 27.30'},{note:at}])assert.ok(reportText(leak).includes('27.30'),JSON.stringify(leak));
});
