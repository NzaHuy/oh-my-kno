import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  formatOsvSummary,
  formatSemgrepSummary,
  formatTrivySummary,
} from './write-security-summary.mjs';

const tempDirs = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('write-security-summary', () => {
  it('formats Semgrep findings cleanly', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oh-my-kno-sec-'));
    tempDirs.push(dir);
    const reportPath = path.join(dir, 'semgrep.json');
    fs.writeFileSync(
      reportPath,
      JSON.stringify({
        results: [
          {
            check_id: 'typescript.example.rule',
            path: 'apps/api/src/app.ts',
            start: { line: 12 },
            extra: { message: 'Example finding' },
          },
        ],
      }),
    );

    const out = formatSemgrepSummary(reportPath);
    assert.ok(out.includes('Findings: **1**'));
    assert.ok(
      out.includes('`typescript.example.rule` at `apps/api/src/app.ts:12`: Example finding'),
    );
  });

  it('formats OSV-Scanner vulnerabilities cleanly', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oh-my-kno-sec-'));
    tempDirs.push(dir);
    const reportPath = path.join(dir, 'osv.json');
    fs.writeFileSync(
      reportPath,
      JSON.stringify({
        results: [
          {
            packages: [
              {
                package: { name: 'example-pkg' },
                vulnerabilities: [{ id: 'GHSA-1234', summary: 'Example issue' }],
              },
            ],
          },
        ],
      }),
    );

    const out = formatOsvSummary(reportPath);
    assert.ok(out.includes('Findings: **1**'));
    assert.ok(out.includes('`GHSA-1234` (`example-pkg`): Example issue'));
  });

  it('formats Trivy vulnerabilities and misconfigurations cleanly', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oh-my-kno-sec-'));
    tempDirs.push(dir);
    const reportPath = path.join(dir, 'trivy.json');
    fs.writeFileSync(
      reportPath,
      JSON.stringify({
        Results: [
          {
            Target: 'pnpm-lock.yaml',
            Vulnerabilities: [
              { VulnerabilityID: 'CVE-2026-0001', PkgName: 'foo', Severity: 'HIGH' },
            ],
            Misconfigurations: [
              { ID: 'DS001', Title: 'Root user', Severity: 'HIGH', Status: 'FAIL' },
              { ID: 'DS002', Title: 'Passed check', Severity: 'LOW', Status: 'PASS' },
            ],
          },
        ],
      }),
    );

    const out = formatTrivySummary(reportPath);
    assert.ok(out.includes('Vulnerabilities: **1** | Misconfigurations: **1**'));
    assert.ok(out.includes('[HIGH] `CVE-2026-0001` in `foo` (pnpm-lock.yaml)'));
    assert.ok(out.includes('[HIGH] `DS001` in `pnpm-lock.yaml`: Root user'));
    assert.ok(!out.includes('DS002'));
  });
});
