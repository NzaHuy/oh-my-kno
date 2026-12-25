import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildLighthouseSummaryMarkdown } from './write-lighthouse-summary.mjs';

test('buildLighthouseSummaryMarkdown formats passing metrics table', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lhci-summary-'));
  const reportPath = path.join(tmpDir, 'lhr.json');
  fs.writeFileSync(
    reportPath,
    JSON.stringify({
      audits: {
        'first-contentful-paint': { numericValue: 642.4 },
        'largest-contentful-paint': { numericValue: 910.2 },
        'cumulative-layout-shift': { numericValue: 0.004 },
        'total-blocking-time': { numericValue: 18.7 },
      },
    }),
  );

  const md = buildLighthouseSummaryMarkdown([
    {
      url: 'http://127.0.0.1:3000/',
      isRepresentativeRun: true,
      jsonPath: reportPath,
      summary: { performance: 0.99 },
    },
  ]);

  assert.match(md, /\| FCP \| 642 ms \| <= 1500 ms \| PASS \|/);
  assert.match(md, /\| LCP \| 910 ms \| <= 2500 ms \| PASS \|/);
  assert.match(md, /\| CLS \| 0\.004 \| <= 0\.1 \| PASS \|/);
  assert.match(md, /\| TBT \| 19 ms \| <= 200 ms \| PASS \|/);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('buildLighthouseSummaryMarkdown handles missing representative run', () => {
  const md = buildLighthouseSummaryMarkdown([]);
  assert.match(md, /No Lighthouse representative run found/);
});
