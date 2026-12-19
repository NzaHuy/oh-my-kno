import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(__dirname, '..');
const migrationsDir = path.join(apiDir, 'src', 'database', 'migrations');

function listFilesRecursive(dir) {
  if (!fs.existsSync(dir)) {
    return [];
  }
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFilesRecursive(fullPath));
    } else {
      files.push(path.relative(migrationsDir, fullPath));
    }
  }
  return files.sort();
}

function readSnapshotMap(files) {
  const map = new Map();
  for (const rel of files) {
    map.set(rel, fs.readFileSync(path.join(migrationsDir, rel), 'utf8'));
  }
  return map;
}

function runPnpmExec(args) {
  execFileSync('pnpm', ['exec', ...args], {
    cwd: apiDir,
    stdio: 'inherit',
  });
}

console.log('1/2 Checking Drizzle migration journal and snapshots...');
runPnpmExec(['drizzle-kit', 'check']);

console.log('2/2 Checking for ungenerated Drizzle schema drift...');
const beforeFiles = listFilesRecursive(migrationsDir);
const beforeContents = readSnapshotMap(beforeFiles);

runPnpmExec(['drizzle-kit', 'generate', '--name=__ci_drift_check']);

const afterFiles = listFilesRecursive(migrationsDir);
const afterContents = readSnapshotMap(afterFiles);

const addedFiles = afterFiles.filter((file) => !beforeContents.has(file));
const modifiedFiles = afterFiles.filter(
  (file) => beforeContents.has(file) && beforeContents.get(file) !== afterContents.get(file),
);

if (addedFiles.length > 0 || modifiedFiles.length > 0) {
  // Clean up temporary drift-check artifacts so local working trees stay tidy.
  for (const rel of addedFiles) {
    fs.rmSync(path.join(migrationsDir, rel), { force: true });
  }
  for (const rel of modifiedFiles) {
    const original = beforeContents.get(rel);
    if (original !== undefined) {
      fs.writeFileSync(path.join(migrationsDir, rel), original, 'utf8');
    }
  }

  console.error('\nDrizzle schema drift detected!');
  if (addedFiles.length > 0) {
    console.error('Generated migration files not committed:', addedFiles.join(', '));
  }
  if (modifiedFiles.length > 0) {
    console.error('Modified migration metadata files:', modifiedFiles.join(', '));
  }
  console.error('Run `pnpm db:generate` and commit the resulting migration before pushing.');
  process.exit(1);
}

console.log('Drizzle migrations are consistent with zero schema drift.');
