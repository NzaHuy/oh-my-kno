import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function formatSemgrepSummary(reportPath) {
  const lines = ['### Semgrep CE SAST'];
  if (!fs.existsSync(reportPath)) {
    lines.push('', '_No Semgrep report generated._');
    return `${lines.join('\n')}\n`;
  }

  const data = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  const results = data.results ?? [];
  lines.push('', `Findings: **${results.length}**`);
  for (const item of results.slice(0, 20)) {
    const lineNum = item.start?.line ?? '?';
    const loc = `${item.path ?? 'unknown'}:${lineNum}`;
    const msg = item.extra?.message ?? '';
    lines.push(`- \`${item.check_id ?? 'unknown'}\` at \`${loc}\`: ${msg}`);
  }
  return `${lines.join('\n')}\n`;
}

export function formatOsvSummary(reportPath) {
  const lines = ['### Google OSV-Scanner (Production Dependencies)'];
  if (!fs.existsSync(reportPath)) {
    lines.push('', '_No OSV-Scanner report generated._');
    return `${lines.join('\n')}\n`;
  }

  const data = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  const vulns = (data.results ?? []).flatMap((result) =>
    (result.packages ?? []).flatMap((pkg) =>
      (pkg.vulnerabilities ?? []).map((vuln) => ({
        pkg: pkg.package?.name ?? 'unknown',
        id: vuln.id ?? 'unknown',
        summary: vuln.summary ?? '',
      })),
    ),
  );

  lines.push('', `Findings: **${vulns.length}**`);
  for (const vuln of vulns.slice(0, 20)) {
    lines.push(`- \`${vuln.id}\` (\`${vuln.pkg}\`): ${vuln.summary}`);
  }
  return `${lines.join('\n')}\n`;
}

export function formatTrivySummary(reportPath) {
  const lines = ['### Trivy Filesystem & IaC Scan'];
  if (!fs.existsSync(reportPath)) {
    lines.push('', '_No Trivy report generated._');
    return `${lines.join('\n')}\n`;
  }

  const data = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  const results = data.Results ?? [];
  const vulns = results.flatMap((result) =>
    (result.Vulnerabilities ?? []).map((vuln) => ({
      target: result.Target ?? 'unknown',
      id: vuln.VulnerabilityID ?? 'unknown',
      pkg: vuln.PkgName ?? 'unknown',
      severity: vuln.Severity ?? 'UNKNOWN',
    })),
  );
  const misconfigs = results.flatMap((result) =>
    (result.Misconfigurations ?? [])
      .filter((item) => item.Status === 'FAIL')
      .map((item) => ({
        target: result.Target ?? 'unknown',
        id: item.ID ?? 'unknown',
        title: item.Title ?? '',
        severity: item.Severity ?? 'UNKNOWN',
      })),
  );

  lines.push(
    '',
    `Vulnerabilities: **${vulns.length}** | Misconfigurations: **${misconfigs.length}**`,
  );
  for (const vuln of vulns.slice(0, 15)) {
    lines.push(`- [${vuln.severity}] \`${vuln.id}\` in \`${vuln.pkg}\` (${vuln.target})`);
  }
  for (const item of misconfigs.slice(0, 15)) {
    lines.push(`- [${item.severity}] \`${item.id}\` in \`${item.target}\`: ${item.title}`);
  }
  return `${lines.join('\n')}\n`;
}

function main() {
  const [tool, reportPath] = process.argv.slice(2);
  if (!tool || !reportPath) {
    console.error('Usage: node write-security-summary.mjs <semgrep|osv|trivy> <report-path>');
    process.exit(1);
  }

  const formatters = {
    semgrep: formatSemgrepSummary,
    osv: formatOsvSummary,
    trivy: formatTrivySummary,
  };
  const formatter = formatters[tool];

  if (!formatter) {
    console.error(`Unsupported security report tool: ${tool}`);
    process.exit(1);
  }

  const markdown = formatter(reportPath);

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    fs.appendFileSync(summaryPath, `\n${markdown}\n`, 'utf8');
  } else {
    console.log(markdown);
  }
}

const isMainModule =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  main();
}
