import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { buildSummaryMarkdown, run, STICKY_MARKER } from './post-pr-gate-summary.mjs';

const tempDirs = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('buildSummaryMarkdown', () => {
  it('renders test results and coverage tables without Checks or Web Bundle Budget sections', () => {
    const artifactsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oh-my-kno-summary-'));
    tempDirs.push(artifactsDir);

    fs.mkdirSync(path.join(artifactsDir, 'coverage-api'), { recursive: true });
    fs.writeFileSync(
      path.join(artifactsDir, 'coverage-api', 'test-results.json'),
      JSON.stringify({
        numTotalTests: 9,
        numPassedTests: 7,
        numPendingTests: 1,
        numTodoTests: 1,
        numFailedTests: 0,
      }),
    );
    fs.writeFileSync(
      path.join(artifactsDir, 'coverage-api', 'coverage-summary.json'),
      JSON.stringify({
        total: {
          lines: { pct: 85.5 },
          statements: { pct: 86.0 },
          functions: { pct: 100 },
          branches: { pct: 84.2 },
        },
      }),
    );

    const result = buildSummaryMarkdown({
      needs: {
        changes: { result: 'success' },
        quality: { result: 'success' },
        'openapi-sync': { result: 'skipped' },
        'api-db-and-tests': { result: 'success' },
        'web-build-and-budget': { result: 'skipped' },
        gitleaks: { result: 'success' },
        semgrep: { result: 'success' },
        'sca-and-trivy': { result: 'success' },
      },
      artifactsDir,
      runUrl: 'https://github.com/NzaHuy/oh-my-kno/actions/runs/123',
      commitSha: 'abcdef1234567890',
    });

    assert.equal(result.hasFailures, false);
    assert.ok(result.body.includes(STICKY_MARKER));
    assert.ok(result.body.includes('## Tier 1 PR Gate — PASSED'));
    assert.ok(result.body.includes('### Test Results'));
    assert.ok(result.body.includes('| `@oh-my-kno/api` | 7 | 2 | 0 | 9 | PASS |'));
    assert.ok(result.body.includes('| `@oh-my-kno/web` | — | — | — | — | SKIPPED |'));
    assert.ok(result.body.includes('85.50%'));
    assert.ok(!result.body.includes('### Checks'));
    assert.ok(!result.body.includes('### Web Bundle Budget'));
  });
});

describe('run (sticky comment upsert)', () => {
  it('updates existing sticky comment instead of creating a new one', async () => {
    const updatedCalls = [];
    const createdCalls = [];

    process.env.JOB_RESULTS_JSON = JSON.stringify({
      changes: { result: 'success' },
      quality: { result: 'success' },
    });
    process.env.ARTIFACTS_DIR = path.join(os.tmpdir(), 'nonexistent-dir-oh-my-kno');
    delete process.env.GITHUB_STEP_SUMMARY;

    await run({
      github: {
        paginate: async () => [{ id: 99, body: `${STICKY_MARKER}\nold body` }],
        rest: {
          issues: {
            listComments: () => {},
            updateComment: async (params) => {
              updatedCalls.push(params);
            },
            createComment: async (params) => {
              createdCalls.push(params);
              return { data: { id: 100 } };
            },
          },
        },
      },
      context: {
        repo: { owner: 'NzaHuy', repo: 'oh-my-kno' },
        runId: 123,
        sha: 'abcdef1234567890',
        payload: { pull_request: { number: 42, head: { sha: 'abcdef1234567890' } } },
      },
      core: {
        info: () => {},
        setFailed: (msg) => {
          throw new Error(`Unexpected failure: ${msg}`);
        },
      },
    });

    assert.equal(updatedCalls.length, 1);
    assert.equal(updatedCalls[0]?.comment_id, 99);
    assert.equal(createdCalls.length, 0);
  });
});
