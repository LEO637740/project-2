import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = resolve(root, '../phase2-fusion-main/backend/src');
const destination = resolve(root, 'harness');
const files = new Map();
const check = process.argv.includes('--check');
function synchronize(path, content) {
  if (check) {
    if (!readFileSync(path).equals(Buffer.from(content))) throw Error('Harness 同步校验失败 ' + relative(destination,path));
  } else {
    mkdirSync(dirname(path), {recursive:true});
    writeFileSync(path, content);
  }
}
function visit(name) {
  const filename = resolve(source, name);
  if (relative(source, filename).startsWith('..') || !filename.endsWith('.js')) throw new Error('Only backend JavaScript dependencies may be copied');
  const key = relative(source, filename);
  if (files.has(key)) return;
  const text = readFileSync(filename, 'utf8');
  files.set(key, { source: `phase2-fusion-main/backend/src/${key}`, sha256: createHash('sha256').update(text).digest('hex') });
  for (const match of text.matchAll(/\b(?:import|export)\s+(?:[^'";]*?\sfrom\s*)?['"]([^'"]+)['"]/g)) {
    const dependency = match[1];
    if (dependency.startsWith('.')) visit(relative(source, resolve(dirname(filename), dependency)));
    else if (dependency !== 'node:crypto') throw new Error(`Unsupported backend dependency: ${dependency} in ${key}`);
  }
  const output = resolve(destination, key);
  synchronize(output, text);
}
visit('crop-worker.js');
visit('field-monitor.js');
synchronize(resolve(destination, 'SOURCE_MANIFEST.json'), JSON.stringify({ engine: 'HarnessRuntime', files: Object.fromEntries([...files].sort(([a],[b]) => a.localeCompare(b))) }, null, 2) + '\n');
console.log(`${check ? 'Verified' : 'Copied'} ${files.size} dependency-checked Harness source modules; no data, environment files or Node server.`);
