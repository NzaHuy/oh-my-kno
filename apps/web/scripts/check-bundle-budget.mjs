import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import zlib from 'node:zlib';

export const JS_ERROR_KB = 180;
export const JS_WARN_KB = 150;
export const CSS_ERROR_KB = 30;

export const HEAVY_LIBRARIES = ['pdfjs-dist', 'mermaid', 'katex', 'highlight.js'];

const FOCUS_ROUTE_PATTERNS = [/^\/documents(\/|$)/, /^\/quiz-sessions(\/|$)/];
const INTERNAL_ROUTE_PATTERNS = [/^\/_not-found$/, /^\/_global-error$/];

function gzipSizeBytes(filePath) {
  const content = fs.readFileSync(filePath);
  return zlib.gzipSync(content, { level: 9 }).byteLength;
}

function bytesToKb(bytes) {
  return Number((bytes / 1024).toFixed(2));
}

function normalizeChunkPath(chunk) {
  return chunk.replace(/^\/?_next\//, '');
}

function isCoreRoute(routePath) {
  if (INTERNAL_ROUTE_PATTERNS.some((pattern) => pattern.test(routePath))) {
    return false;
  }
  if (FOCUS_ROUTE_PATTERNS.some((pattern) => pattern.test(routePath))) {
    return false;
  }
  return true;
}

function loadClientReferenceManifest(manifestPath, routeKey) {
  if (!fs.existsSync(manifestPath)) {
    return null;
  }
  const source = fs.readFileSync(manifestPath, 'utf8');
  const context = { globalThis: {} };
  vm.runInNewContext(source, context, { timeout: 2000 });
  const manifests = context.globalThis.__RSC_MANIFEST;
  if (!manifests || typeof manifests !== 'object') {
    return null;
  }
  return manifests[routeKey] ?? null;
}

function findHeavyLibraryInString(value) {
  for (const lib of HEAVY_LIBRARIES) {
    const escaped = lib.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(^|[/\\\\"'\\s@+])${escaped}([/\\\\"'@\\s]|$)`);
    if (pattern.test(value)) {
      return lib;
    }
  }
  return null;
}

function scanStaticCoreImports(webDir) {
  const leaks = [];
  const srcDir = path.join(webDir, 'src');
  if (!fs.existsSync(srcDir)) {
    return leaks;
  }

  const staticImportPattern =
    /(?:^|\n)\s*(?:import\s+(?:[^'"]*from\s+)?|export\s+[^'"]*from\s+|@import\s+)['"]([^'"]+)['"]/g;

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      const relPath = path.relative(webDir, fullPath).replaceAll(path.sep, '/');
      if (entry.isDirectory()) {
        // Focus routes are allowed to lazy-load heavy reader libraries.
        if (relPath.includes('/(focus)')) {
          continue;
        }
        walk(fullPath);
        continue;
      }
      if (!/\.(ts|tsx|js|jsx|mjs|cjs|css)$/.test(entry.name)) {
        continue;
      }
      if (/\.(spec|test)\.(ts|tsx|js|jsx)$/.test(entry.name)) {
        continue;
      }

      const content = fs.readFileSync(fullPath, 'utf8');
      for (const match of content.matchAll(staticImportPattern)) {
        const specifier = match[1];
        if (!specifier) {
          continue;
        }
        for (const lib of HEAVY_LIBRARIES) {
          if (specifier === lib || specifier.startsWith(`${lib}/`)) {
            leaks.push({
              library: lib,
              source: relPath,
              reason: `Static import "${specifier}" in core source file`,
            });
          }
        }
      }
    }
  }

  walk(srcDir);
  return leaks;
}

export function evaluateBundleBudget({ webDir }) {
  const nextDir = path.join(webDir, '.next');
  const buildManifestPath = path.join(nextDir, 'build-manifest.json');
  const appPathRoutesManifestPath = path.join(nextDir, 'app-path-routes-manifest.json');
  const appPathsManifestPath = path.join(nextDir, 'server', 'app-paths-manifest.json');

  if (!fs.existsSync(buildManifestPath) || !fs.existsSync(appPathRoutesManifestPath)) {
    throw new Error(
      `Next.js build manifests not found in ${nextDir}. Run "pnpm --filter @oh-my-kno/web build" first.`,
    );
  }

  const buildManifest = JSON.parse(fs.readFileSync(buildManifestPath, 'utf8'));
  const appPathRoutesManifest = JSON.parse(fs.readFileSync(appPathRoutesManifestPath, 'utf8'));
  const appPathsManifest = fs.existsSync(appPathsManifestPath)
    ? JSON.parse(fs.readFileSync(appPathsManifestPath, 'utf8'))
    : {};

  const rootMainFiles = (buildManifest.rootMainFiles ?? []).map(normalizeChunkPath);
  const sharedJsChunks = new Set(rootMainFiles.filter((file) => file.endsWith('.js')));
  const sharedCssChunks = new Set(rootMainFiles.filter((file) => file.endsWith('.css')));

  const routes = [];
  const errors = [];
  const warnings = [];
  const leaks = scanStaticCoreImports(webDir);

  // Check root CSS chunks for KaTeX leak signatures
  for (const cssChunk of sharedCssChunks) {
    const fullCssPath = path.join(nextDir, cssChunk);
    if (fs.existsSync(fullCssPath)) {
      const cssContent = fs.readFileSync(fullCssPath, 'utf8');
      if (cssContent.includes('.katex')) {
        leaks.push({
          library: 'katex',
          source: cssChunk,
          reason: 'KaTeX CSS rules leaked into shared root CSS chunk',
        });
      }
    }
  }

  for (const [routeKey, routePath] of Object.entries(appPathRoutesManifest)) {
    if (!routeKey.endsWith('/page')) {
      continue;
    }
    if (!isCoreRoute(routePath)) {
      continue;
    }

    const serverEntry = appPathsManifest[routeKey];
    const manifestRelPath = serverEntry
      ? serverEntry.replace(/\.js$/, '_client-reference-manifest.js')
      : path.join('app', `${routeKey.replace(/^\//, '')}_client-reference-manifest.js`);
    const manifestPath = path.join(nextDir, 'server', manifestRelPath);
    const clientRefManifest = loadClientReferenceManifest(manifestPath, routeKey);

    const jsChunks = new Set(sharedJsChunks);
    const cssChunks = new Set(sharedCssChunks);

    const bootstrapParams = buildManifest.pagesChunkGroupBootstrapParams?.[routeKey];
    for (const chunk of bootstrapParams?.otherChunks ?? []) {
      const normalized = normalizeChunkPath(chunk);
      if (normalized.endsWith('.js')) {
        jsChunks.add(normalized);
      } else if (normalized.endsWith('.css')) {
        cssChunks.add(normalized);
      }
    }

    if (clientRefManifest) {
      for (const files of Object.values(clientRefManifest.entryJSFiles ?? {})) {
        for (const chunk of files) {
          const normalized = normalizeChunkPath(chunk);
          if (normalized.endsWith('.js')) {
            jsChunks.add(normalized);
          }
        }
      }
      for (const files of Object.values(clientRefManifest.entryCSSFiles ?? {})) {
        for (const chunk of files) {
          const rawPath = typeof chunk === 'string' ? chunk : chunk?.path;
          if (!rawPath) {
            continue;
          }
          const normalized = normalizeChunkPath(rawPath);
          if (normalized.endsWith('.css')) {
            cssChunks.add(normalized);
          }
        }
      }

      // Inspect non-async client modules for heavy library leaks
      for (const [modulePath, modEntry] of Object.entries(clientRefManifest.clientModules ?? {})) {
        const isAsync =
          typeof modEntry === 'object' &&
          modEntry !== null &&
          'async' in modEntry &&
          Boolean(modEntry.async);
        if (isAsync) {
          continue;
        }
        const matchedLib = findHeavyLibraryInString(modulePath);
        if (matchedLib) {
          leaks.push({
            library: matchedLib,
            source: routePath,
            reason: `Heavy library "${matchedLib}" found in initial client module "${modulePath}"`,
          });
        }
      }
    }

    let jsBytes = 0;
    for (const chunk of jsChunks) {
      const fullPath = path.join(nextDir, chunk);
      if (fs.existsSync(fullPath)) {
        jsBytes += gzipSizeBytes(fullPath);
      }
    }

    let cssBytes = 0;
    for (const chunk of cssChunks) {
      const fullPath = path.join(nextDir, chunk);
      if (fs.existsSync(fullPath)) {
        cssBytes += gzipSizeBytes(fullPath);
        if (!sharedCssChunks.has(chunk)) {
          const cssContent = fs.readFileSync(fullPath, 'utf8');
          if (cssContent.includes('.katex')) {
            leaks.push({
              library: 'katex',
              source: routePath,
              reason: `KaTeX CSS rules leaked into core route CSS chunk "${chunk}"`,
            });
          }
        }
      }
    }

    const firstLoadJsKb = bytesToKb(jsBytes);
    const initialCssKb = bytesToKb(cssBytes);

    let status = 'pass';
    if (firstLoadJsKb > JS_ERROR_KB) {
      status = 'fail';
      errors.push(
        `Route "${routePath}" First Load JS is ${firstLoadJsKb} KB gzipped (limit: <= ${JS_ERROR_KB} KB)`,
      );
    } else if (firstLoadJsKb > JS_WARN_KB) {
      status = 'warn';
      warnings.push(
        `Route "${routePath}" First Load JS is ${firstLoadJsKb} KB gzipped (warn threshold: > ${JS_WARN_KB} KB)`,
      );
    }

    if (initialCssKb > CSS_ERROR_KB) {
      status = 'fail';
      errors.push(
        `Route "${routePath}" Initial CSS is ${initialCssKb} KB gzipped (limit: <= ${CSS_ERROR_KB} KB)`,
      );
    }

    routes.push({
      route: routePath,
      firstLoadJsKb,
      initialCssKb,
      jsChunkCount: jsChunks.size,
      cssChunkCount: cssChunks.size,
      status,
    });
  }

  for (const leak of leaks) {
    errors.push(`Heavy library leak (${leak.library}) in ${leak.source}: ${leak.reason}`);
  }

  routes.sort((a, b) => a.route.localeCompare(b.route));

  return {
    passed: errors.length === 0,
    budgets: {
      firstLoadJsErrorKb: JS_ERROR_KB,
      firstLoadJsWarnKb: JS_WARN_KB,
      initialCssErrorKb: CSS_ERROR_KB,
      forbiddenHeavyLibraries: HEAVY_LIBRARIES,
    },
    routes,
    warnings,
    leaks,
    errors,
  };
}

function formatMarkdownTable(report) {
  const lines = [
    '### Web Bundle Budget (Gzipped)',
    '',
    '| Route | First Load JS (KB) | Initial CSS (KB) | Status |',
    '| :--- | ---: | ---: | :--- |',
  ];

  for (const route of report.routes) {
    const badge = route.status === 'fail' ? 'FAIL' : route.status === 'warn' ? 'WARN' : 'PASS';
    lines.push(
      `| \`${route.route}\` | ${route.firstLoadJsKb.toFixed(2)} / ${report.budgets.firstLoadJsErrorKb} | ${route.initialCssKb.toFixed(2)} / ${report.budgets.initialCssErrorKb} | ${badge} |`,
    );
  }

  lines.push('');
  lines.push(
    `Heavy-library root/core leak check (\`${report.budgets.forbiddenHeavyLibraries.join('`, `')}\`): ${report.leaks.length === 0 ? 'CLEAN' : `FAIL (${report.leaks.length} leak(s))`}`,
  );

  if (report.warnings.length > 0) {
    lines.push('', '**Warnings:**');
    for (const warning of report.warnings) {
      lines.push(`- [WARN] ${warning}`);
    }
  }
  if (report.errors.length > 0) {
    lines.push('', '**Errors:**');
    for (const error of report.errors) {
      lines.push(`- [ERROR] ${error}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function main() {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const webDir = path.resolve(__dirname, '..');
  const report = evaluateBundleBudget({ webDir });

  const markdown = formatMarkdownTable(report);
  console.log(markdown);

  const reportPath = process.env.BUNDLE_REPORT_PATH;
  if (reportPath) {
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, `${JSON.stringify({ ...report, markdown }, null, 2)}\n`, 'utf8');
  }

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    fs.appendFileSync(summaryPath, `\n${markdown}\n`, 'utf8');
  }

  if (!report.passed) {
    process.exit(1);
  }
}

const isMainModule =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  main();
}
