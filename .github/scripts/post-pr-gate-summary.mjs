import fs from 'node:fs';
import path from 'node:path';

export const STICKY_MARKER = '<!-- oh-my-kno-pr-gate -->';
const COVERAGE_THRESHOLD = 80;

const JOB_LABELS = [
  { id: 'changes', label: 'Detect Changed Scope' },
  { id: 'quality', label: 'Quality (lint, format, typecheck)' },
  { id: 'openapi-sync', label: 'OpenAPI Contract Sync' },
  { id: 'api-db-and-tests', label: 'API DB Drift, Migrations & Tests' },
  { id: 'web-build-and-budget', label: 'Web Build, Tests & Bundle Budget' },
  { id: 'gitleaks', label: 'Security: Gitleaks Secret Scan' },
  { id: 'semgrep', label: 'Security: Semgrep CE SAST' },
  { id: 'sca-and-trivy', label: 'Security: SCA (pnpm audit, OSV, Trivy)' },
];

function formatJobStatus(result) {
  switch (result) {
    case 'success':
      return 'PASSED';
    case 'failure':
      return 'FAILED';
    case 'cancelled':
      return 'CANCELLED';
    case 'skipped':
      return 'SKIPPED';
    default:
      return String(result ?? 'UNKNOWN').toUpperCase();
  }
}

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function formatCoverageRow(name, summary, jobResult) {
  if (!summary?.total) {
    const status =
      jobResult && jobResult !== 'skipped'
        ? `${formatJobStatus(jobResult)} (no report)`
        : 'SKIPPED';
    return `| \`${name}\` | — | — | — | — | ${status} |`;
  }
  const { lines, statements, functions, branches } = summary.total;
  const pcts = [lines?.pct, statements?.pct, functions?.pct, branches?.pct].map((v) =>
    typeof v === 'number' ? v : 0,
  );
  const passed = pcts.every((v) => v >= COVERAGE_THRESHOLD);
  const fmt = (v) => `${v.toFixed(2)}%`;
  return `| \`${name}\` | ${fmt(pcts[0])} | ${fmt(pcts[1])} | ${fmt(pcts[2])} | ${fmt(pcts[3])} | ${passed ? 'PASS' : 'FAIL'} |`;
}

export function buildSummaryMarkdown({ needs, artifactsDir, runUrl, commitSha }) {
  const shortSha = (commitSha ?? '').slice(0, 7) || 'unknown';
  const failedJobs = JOB_LABELS.filter((job) => {
    const result = needs[job.id]?.result;
    return result && result !== 'success' && result !== 'skipped';
  });
  const overallBadge = failedJobs.length === 0 ? 'PASSED' : 'FAILED';

  const lines = [
    STICKY_MARKER,
    `## Tier 1 PR Gate — ${overallBadge}`,
    '',
    `Commit: \`${shortSha}\` · [View workflow run](${runUrl})`,
    '',
    '### Checks',
    '',
    '| Gate | Status |',
    '| :--- | :--- |',
  ];

  for (const job of JOB_LABELS) {
    lines.push(`| ${job.label} | ${formatJobStatus(needs[job.id]?.result)} |`);
  }

  const apiCoverage = readJsonIfExists(
    path.join(artifactsDir, 'coverage-api', 'coverage-summary.json'),
  );
  const webCoverage = readJsonIfExists(
    path.join(artifactsDir, 'coverage-web', 'coverage-summary.json'),
  );

  lines.push(
    '',
    `### Test Coverage (Minimum ${COVERAGE_THRESHOLD}%)`,
    '',
    '| App | Lines | Statements | Functions | Branches | Status |',
    '| :--- | ---: | ---: | ---: | ---: | :--- |',
    formatCoverageRow('@oh-my-kno/api', apiCoverage, needs['api-db-and-tests']?.result),
    formatCoverageRow('@oh-my-kno/web', webCoverage, needs['web-build-and-budget']?.result),
  );

  const bundleReport = readJsonIfExists(
    path.join(artifactsDir, 'bundle-report', 'bundle-budget-report.json'),
  );
  const webJobResult = needs['web-build-and-budget']?.result;

  if (!bundleReport) {
    lines.push('', '### Web Bundle Budget (Gzipped)');
    if (webJobResult && webJobResult !== 'skipped') {
      lines.push(
        '',
        `_Bundle report unavailable (\`web-build-and-budget\` status: ${formatJobStatus(webJobResult)})._`,
      );
    } else {
      lines.push('', '_Skipped in this run (no `apps/web` or shared config changes)._');
    }
  } else if (typeof bundleReport.markdown === 'string' && bundleReport.markdown.trim().length > 0) {
    lines.push('', bundleReport.markdown.trim());
  } else {
    lines.push(
      '',
      '### Web Bundle Budget (Gzipped)',
      '',
      '| Route | First Load JS (KB) | Initial CSS (KB) | Status |',
      '| :--- | ---: | ---: | :--- |',
    );
    for (const route of bundleReport.routes ?? []) {
      const badge = route.status === 'fail' ? 'FAIL' : route.status === 'warn' ? 'WARN' : 'PASS';
      lines.push(
        `| \`${route.route}\` | ${Number(route.firstLoadJsKb).toFixed(2)} / ${bundleReport.budgets.firstLoadJsErrorKb} | ${Number(route.initialCssKb).toFixed(2)} / ${bundleReport.budgets.initialCssErrorKb} | ${badge} |`,
      );
    }
    const leakCount = (bundleReport.leaks ?? []).length;
    lines.push(
      '',
      `Heavy-library leak guard: ${leakCount === 0 ? 'CLEAN' : `FAIL (${leakCount} leak(s))`}`,
    );
  }

  lines.push(
    '',
    `_Updated automatically by Tier 1 PR Gate at ${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC._`,
  );

  return {
    body: `${lines.join('\n')}\n`,
    hasFailures: failedJobs.length > 0,
    failedJobIds: failedJobs.map((job) => job.id),
  };
}

export async function run({ github, context, core }) {
  const needs = JSON.parse(process.env.JOB_RESULTS_JSON ?? '{}');
  const artifactsDir = process.env.ARTIFACTS_DIR ?? 'pr-gate-artifacts';
  const serverUrl = process.env.GITHUB_SERVER_URL ?? 'https://github.com';
  const repoSlug = `${context.repo.owner}/${context.repo.repo}`;
  const runUrl = `${serverUrl}/${repoSlug}/actions/runs/${context.runId}`;
  const commitSha = context.payload.pull_request?.head?.sha ?? context.sha;

  const { body, hasFailures, failedJobIds } = buildSummaryMarkdown({
    needs,
    artifactsDir,
    runUrl,
    commitSha,
  });

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    fs.appendFileSync(summaryPath, `\n${body}\n`, 'utf8');
  }

  const prNumber = context.payload.pull_request?.number;
  if (prNumber) {
    const comments = await github.paginate(github.rest.issues.listComments, {
      owner: context.repo.owner,
      repo: context.repo.repo,
      issue_number: prNumber,
      per_page: 100,
    });

    const existing = comments.find(
      (comment) => typeof comment.body === 'string' && comment.body.includes(STICKY_MARKER),
    );

    if (existing) {
      await github.rest.issues.updateComment({
        owner: context.repo.owner,
        repo: context.repo.repo,
        comment_id: existing.id,
        body,
      });
      core.info(`Updated sticky PR Gate comment #${existing.id} on PR #${prNumber}.`);
    } else {
      const created = await github.rest.issues.createComment({
        owner: context.repo.owner,
        repo: context.repo.repo,
        issue_number: prNumber,
        body,
      });
      core.info(`Created sticky PR Gate comment #${created.data.id} on PR #${prNumber}.`);
    }
  }

  if (hasFailures) {
    core.setFailed(`Tier 1 PR Gate failed: ${failedJobIds.join(', ')}`);
  }
}
