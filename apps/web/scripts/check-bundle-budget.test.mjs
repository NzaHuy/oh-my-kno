import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { evaluateBundleBudget } from './check-bundle-budget.mjs';

const tempDirs = [];

function createFixtureWebDir({
  jsChunkContent = 'console.log("hello");',
  cssChunkContent = 'body { margin: 0; }',
  clientModules = {},
  coreSourceFile = null,
  focusSourceFile = null,
} = {}) {
  const webDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oh-my-kno-bundle-test-'));
  tempDirs.push(webDir);

  const nextDir = path.join(webDir, '.next');
  fs.mkdirSync(path.join(nextDir, 'static', 'chunks'), { recursive: true });
  fs.mkdirSync(path.join(nextDir, 'server', 'app'), { recursive: true });

  fs.writeFileSync(path.join(nextDir, 'static', 'chunks', 'root.js'), jsChunkContent);
  fs.writeFileSync(path.join(nextDir, 'static', 'chunks', 'root.css'), cssChunkContent);

  fs.writeFileSync(
    path.join(nextDir, 'build-manifest.json'),
    JSON.stringify({
      rootMainFiles: ['static/chunks/root.js'],
      pagesChunkGroupBootstrapParams: {
        '/page': { otherChunks: ['static/chunks/root.js'] },
      },
    }),
  );

  fs.writeFileSync(
    path.join(nextDir, 'app-path-routes-manifest.json'),
    JSON.stringify({
      '/page': '/',
      '/(focus)/documents/[id]/page': '/documents/[id]',
      '/_not-found/page': '/_not-found',
    }),
  );

  fs.writeFileSync(
    path.join(nextDir, 'server', 'app-paths-manifest.json'),
    JSON.stringify({
      '/page': 'app/page.js',
    }),
  );

  fs.writeFileSync(
    path.join(nextDir, 'server', 'app', 'page_client-reference-manifest.js'),
    `globalThis.__RSC_MANIFEST = {
      "/page": {
        entryJSFiles: { layout: ["static/chunks/root.js"] },
        entryCSSFiles: { layout: [{ path: "static/chunks/root.css", inlined: false }] },
        clientModules: ${JSON.stringify(clientModules)}
      }
    };`,
  );

  if (coreSourceFile) {
    const filePath = path.join(webDir, coreSourceFile.path);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, coreSourceFile.content);
  }

  if (focusSourceFile) {
    const filePath = path.join(webDir, focusSourceFile.path);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, focusSourceFile.content);
  }

  return webDir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('evaluateBundleBudget', () => {
  it('passes when core routes are within JS/CSS budgets and exclude focus/internal routes', () => {
    const webDir = createFixtureWebDir({
      focusSourceFile: {
        path: 'src/app/(focus)/documents/[id]/viewer.tsx',
        content: "import * as pdfjs from 'pdfjs-dist';\nexport const v = pdfjs;\n",
      },
    });

    const report = evaluateBundleBudget({ webDir });
    assert.equal(report.passed, true);
    assert.equal(report.routes.length, 1);
    assert.equal(report.routes[0]?.route, '/');
    assert.equal(report.leaks.length, 0);
  });

  it('fails when First Load JS exceeds 180 KB gzipped', () => {
    const incompressibleJs = crypto.randomBytes(190 * 1024);
    const webDir = createFixtureWebDir({ jsChunkContent: incompressibleJs });

    const report = evaluateBundleBudget({ webDir });
    assert.equal(report.passed, false);
    assert.equal(report.routes[0]?.status, 'fail');
    assert.ok(report.errors.some((err) => err.includes('First Load JS')));
  });

  it('warns without failing when First Load JS is between 150 KB and 180 KB gzipped', () => {
    const incompressibleJs = crypto.randomBytes(160 * 1024);
    const webDir = createFixtureWebDir({ jsChunkContent: incompressibleJs });

    const report = evaluateBundleBudget({ webDir });
    assert.equal(report.passed, true);
    assert.equal(report.routes[0]?.status, 'warn');
    assert.ok(report.warnings.some((warn) => warn.includes('warn threshold')));
  });

  it('fails when Initial CSS exceeds 30 KB gzipped', () => {
    const incompressibleCss = crypto.randomBytes(35 * 1024);
    const webDir = createFixtureWebDir({ cssChunkContent: incompressibleCss });

    const report = evaluateBundleBudget({ webDir });
    assert.equal(report.passed, false);
    assert.ok(report.errors.some((err) => err.includes('Initial CSS')));
  });

  it('fails when a heavy library leaks into core clientModules or core static imports', () => {
    const webDir = createFixtureWebDir({
      clientModules: {
        '[project]/node_modules/.pnpm/pdfjs-dist@5.0.0/node_modules/pdfjs-dist/build/pdf.mjs': {
          id: 1,
          name: '*',
          chunks: ['static/chunks/root.js'],
          async: false,
        },
      },
      coreSourceFile: {
        path: 'src/components/bad-diagram.tsx',
        content: "import mermaid from 'mermaid';\nexport const m = mermaid;\n",
      },
    });

    const report = evaluateBundleBudget({ webDir });
    assert.equal(report.passed, false);
    assert.equal(report.leaks.length, 2);
    assert.ok(report.leaks.some((leak) => leak.library === 'pdfjs-dist'));
    assert.ok(report.leaks.some((leak) => leak.library === 'mermaid'));
  });
});
