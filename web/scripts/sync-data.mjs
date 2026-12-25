import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, '..');
const sourceDataDir = path.resolve(webRoot, '..', 'data');
const targetDataDir = path.resolve(webRoot, 'public', 'data');

const sourceLatest = path.join(sourceDataDir, 'latest.json');
if (!fs.existsSync(sourceLatest)) {
  console.log('[sync-data] ../data/latest.json not found; skipping sync.');
  process.exit(0);
}

fs.mkdirSync(targetDataDir, { recursive: true });
fs.copyFileSync(sourceLatest, path.join(targetDataDir, 'latest.json'));

const sourceArchive = path.join(sourceDataDir, 'archive.json');
if (fs.existsSync(sourceArchive)) {
  fs.copyFileSync(sourceArchive, path.join(targetDataDir, 'archive.json'));
}

const sourceHistory = path.join(sourceDataDir, 'history');
const targetHistory = path.join(targetDataDir, 'history');
if (fs.existsSync(sourceHistory)) {
  fs.rmSync(targetHistory, { recursive: true, force: true });
  fs.cpSync(sourceHistory, targetHistory, { recursive: true, force: true });
}

console.log(`[sync-data] Synced live data from ${sourceDataDir} -> ${targetDataDir}`);
