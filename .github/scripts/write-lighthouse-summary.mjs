import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TARGET_AUDITS = [
  { id: 'first-contentful-paint', label: 'FCP', maxValue: 1500, unit: 'ms' },
  { id: 'largest-contentful-paint', label: 'LCP', maxValue: 2500, unit: 'ms' },
  { id: 'cumulative-layout-shift', label: 'CLS', maxValue: 0.1, unit: '' },
  { id: 'total-blocking-time', label: 'TBT', maxValue: 200, unit: 'ms' },
];

export function formatMetricValue(value, unit) {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return 'N/A';
  }
  return unit === 'ms' ? `${Math.round(value)} ms` : value.toFixed(3);
}

export function buildLighthouseSummaryMarkdown(manifestEntries) {
  const representative =
    manifestEntries.find((entry) => entry.isRepresentativeRun) ?? manifestEntries[0];
  if (!representative || !representative.summary) {
    return '### Lighthouse CI (Mobile Slow 4G)\n\nNo Lighthouse representative run found.\n';
  }

  let lhr = null;
  if (representative.jsonPath && fs.existsSync(representative.jsonPath)) {
    lhr = JSON.parse(fs.readFileSync(representative.jsonPath, 'utf8'));
  }

  const lines = [
    '### Lighthouse CI (Mobile Slow 4G)',
    '',
    `Target URL: \`${representative.url ?? 'unknown'}\``,
    '',
    '| Metric | Value | Budget | Status |',
    '| :--- | :--- | :--- | :--- |',
  ];

  for (const audit of TARGET_AUDITS) {
    const value = lhr?.audits?.[audit.id]?.numericValue;
    const formatted = formatMetricValue(value, audit.unit);
    const budget = audit.unit === 'ms' ? `<= ${audit.maxValue} ms` : `<= ${audit.maxValue}`;
    const passed = typeof value === 'number' && value <= audit.maxValue;
    lines.push(`| ${audit.label} | ${formatted} | ${budget} | ${passed ? 'PASS' : 'FAIL'} |`);
  }

  lines.push('');
  return lines.join('\n');
}

function main() {
  const lhciDir = process.argv[2] ?? '.lighthouseci';
  const manifestPath = path.join(lhciDir, 'manifest.json');
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;

  if (!fs.existsSync(manifestPath)) {
    const msg = '### Lighthouse CI (Mobile Slow 4G)\n\n`manifest.json` was not generated.\n';
    if (summaryPath) {
      fs.appendFileSync(summaryPath, msg, 'utf8');
    }
    return;
  }

  const manifestEntries = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const markdown = buildLighthouseSummaryMarkdown(manifestEntries);
  if (summaryPath) {
    fs.appendFileSync(summaryPath, markdown, 'utf8');
  } else {
    process.stdout.write(markdown);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
