// Zips the extension folder to dist/vianney-content-blocker-<version>.zip.
//
// The extension's files sit at the root of the zip: manifest.json is an entry named exactly "manifest.json".
// Chrome's zip installer (dropping the zip on chrome://extensions) reads that entry first and fails with
// "Could not unzip extension for install." when the files are inside a wrapper folder.
// Finder and Windows Explorer still extract to one folder named after the zip; on Linux use `unzip -d <folder>`.
//
// Needs the `zip` and `unzip` commands (present on macOS and most Linux systems). Run: npm run pack
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

/** The names of the entries in a zip, as `unzip -Z1` lists them (directories end with a slash). */
export function zipEntries(zipPath) {
  return execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' }).split('\n').filter(Boolean);
}

/** Throws unless the zip has an entry named exactly "manifest.json" and is not wrapped in a folder (Chrome requires both). */
export function checkZipLayout(entries) {
  if (!entries.includes('manifest.json')) throw new Error('the zip has no entry named manifest.json at its root (Chrome would say "Could not unzip extension for install.")');
  const top = new Set(entries.map((e) => e.split('/')[0]));
  if (top.size === 1 && !top.has('manifest.json')) throw new Error(`everything is inside one folder (${[...top][0]}/)`);
}

export function pack() {
  const manifest = JSON.parse(readFileSync(resolve(root, 'extension/manifest.json'), 'utf8'));
  const name = `vianney-content-blocker-${manifest.version}`;
  const stage = resolve(root, 'dist/stage');
  const out = resolve(root, `dist/${name}.zip`);
  rmSync(stage, { recursive: true, force: true });
  rmSync(out, { force: true });
  mkdirSync(stage, { recursive: true });
  cpSync(resolve(root, 'extension'), stage, { recursive: true, filter: (p) => !p.endsWith('.DS_Store') });
  execFileSync('zip', ['-r', '-q', '-X', out, '.'], { cwd: stage, stdio: 'inherit' }); // zips the contents of the stage folder, not the folder itself
  rmSync(stage, { recursive: true, force: true });
  checkZipLayout(zipEntries(out));
  return { out, name, version: manifest.version };
}

if (import.meta.main) console.log('wrote', pack().out);
