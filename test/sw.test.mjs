import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const assets = [...sw.match(/const ASSETS = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}

test('chaque fichier du précache existe', () => {
  for (const a of assets) {
    if (a === './') continue;
    assert.ok(fs.existsSync(path.join(root, a)), `manquant : ${a}`);
  }
});

test('tous les modules JS et icônes sont dans le précache', () => {
  const files = [...walk(path.join(root, 'js')), ...walk(path.join(root, 'icons'))]
    .map((f) => path.relative(root, f).split(path.sep).join('/'))
    .filter((f) => /\.(js|png)$/.test(f));
  for (const f of files) assert.ok(assets.includes(f), `absent du précache : ${f}`);
});

test('le manifest référence des icônes existantes', () => {
  const m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  for (const i of m.icons) assert.ok(fs.existsSync(path.join(root, i.src)), i.src);
});

test('le placeholder de version est présent pour le déploiement', () => {
  assert.match(sw, /const VERSION = '__BUILD__'/);
});
