/*
 * AETHER — deterministic build validator and dossier writer.
 *
 * Run with:  node main.ts
 *
 * The validator is intentionally strict and dependency free:
 *
 *   1. index.html may only reference `./src/*.js` modules (plus data: URIs)
 *      and every <script> must be `type="module"`.
 *   2. Every ES-module specifier in the reachable module graph must be a
 *      relative `./` or `../` path ending in `.js`, must resolve on disk and
 *      must stay inside src/. Bare or remote specifiers break offline use.
 *   3. Every file in src/ must be reachable from the entry point.
 *   4. The final file list (index.html plus src/*.js) is hashed with SHA-256
 *      and written to out/game/dossier.json.
 *
 * The output is byte-identical between runs: file order is sorted, hashes are
 * deterministic, and `generatedAt` is a fixed ISO timestamp taken from
 * SOURCE_DATE_EPOCH when it is set, otherwise from a constant epoch.
 */

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = join(ROOT, 'src');
const HTML_FILE = join(ROOT, 'index.html');
const OUT_FILE = join(ROOT, 'out', 'game', 'dossier.json');

/** 2026-01-01T00:00:00.000Z — the dossier's fixed default timestamp. */
const DEFAULT_EPOCH = 1767225600;

type FileDigest = {
  name: string;
  sha256: string;
};

type Dossier = {
  files: FileDigest[];
  bytes: number;
  generatedAt: string;
};

function die(message: string): never {
  console.error('aether build: ' + message);
  process.exit(1);
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function generatedAt(): string {
  const raw = process.env.SOURCE_DATE_EPOCH;
  if (raw === undefined || raw.trim() === '') {
    return new Date(DEFAULT_EPOCH * 1000).toISOString();
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    die('SOURCE_DATE_EPOCH must be a whole number of seconds, got "' + trimmed + '"');
  }
  const seconds = Number(trimmed);
  if (!Number.isFinite(seconds) || Math.abs(seconds) > 1e12) {
    die('SOURCE_DATE_EPOCH is out of range: ' + trimmed);
  }
  return new Date(seconds * 1000).toISOString();
}

/**
 * Extracts module specifiers from JavaScript source without being fooled by
 * strings or comments. Only literals that directly follow `from` or `import(`
 * are treated as specifiers.
 */
function moduleSpecifiers(source: string): string[] {
  const specs: string[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];

    if (ch === '/' && source[i + 1] === '/') {
      const newline = source.indexOf('\n', i + 2);
      if (newline === -1) break;
      i = newline + 1;
      continue;
    }

    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 2;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      let j = i + 1;
      let literal = '';
      while (j < source.length) {
        const c = source[j];
        if (c === '\\') {
          literal += source[j + 1] ?? '';
          j += 2;
          continue;
        }
        if (c === quote) break;
        literal += c;
        j += 1;
      }
      const before = source.slice(Math.max(0, i - 64), i);
      if (/\bfrom\s*$/.test(before) || /\bimport\s*\(?\s*$/.test(before)) {
        specs.push(literal);
      }
      i = j + 1;
      continue;
    }

    i += 1;
  }
  return specs;
}

if (!existsSync(HTML_FILE)) die('index.html is missing');
const html = readFileSync(HTML_FILE, 'utf8');

// --- 1. HTML references ----------------------------------------------------

const entries: string[] = [];
const referenceRe = /(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
let reference: RegExpExecArray | null;
while ((reference = referenceRe.exec(html)) !== null) {
  const value = reference[1] ?? reference[2] ?? '';
  if (value === '') continue;
  if (value.startsWith('data:')) continue;
  if (/^\.\/src\/[A-Za-z0-9_.-]+\.js$/.test(value)) {
    const name = value.slice(2);
    if (!entries.includes(name)) entries.push(name);
    continue;
  }
  die('index.html references "' + value + '" — only ./src/*.js and data: URIs are allowed');
}

const scriptRe = /<script\b([^>]*)>/gi;
let scriptTag: RegExpExecArray | null;
while ((scriptTag = scriptRe.exec(html)) !== null) {
  const attrs = scriptTag[1];
  if (!/type\s*=\s*["']module["']/i.test(attrs)) {
    die('every <script> must be type="module" (found: <script' + attrs + '>)');
  }
}

if (entries.length === 0) die('index.html has no ./src/*.js module entry point');

// --- 2. module graph -------------------------------------------------------

const visited = new Set<string>();
const queue: string[] = entries.slice();

while (queue.length > 0) {
  const name = queue.shift();
  if (name === undefined) break;
  if (visited.has(name)) continue;
  visited.add(name);

  const absolute = join(ROOT, name);
  if (!existsSync(absolute) || statSync(absolute).isDirectory()) {
    die('module not found on disk: ' + name);
  }

  const source = readFileSync(absolute, 'utf8');
  for (const spec of moduleSpecifiers(source)) {
    if (!spec.startsWith('./') && !spec.startsWith('../')) {
      die(name + ' imports "' + spec + '" — bare specifiers break offline use');
    }
    if (extname(spec) !== '.js') {
      die(name + ' imports "' + spec + '" — only .js specifiers are supported');
    }
    const target = resolve(dirname(absolute), spec);
    const rel = relative(ROOT, target);
    if (rel.startsWith('..') || rel.split(sep)[0] !== 'src') {
      die(name + ' imports outside src/: ' + spec);
    }
    if (!existsSync(target) || statSync(target).isDirectory()) {
      die(name + ' imports "' + spec + '" but the file does not exist');
    }
    queue.push(rel.split(sep).join('/'));
  }
}

// --- 3. no orphan modules --------------------------------------------------

const sourceFiles = readdirSync(SRC_DIR)
  .filter((file) => extname(file) === '.js' && statSync(join(SRC_DIR, file)).isFile())
  .sort();

for (const file of sourceFiles) {
  if (!visited.has('src/' + file)) {
    die('src/' + file + ' is not reachable from index.html');
  }
}

// --- 4. dossier ------------------------------------------------------------

const names = ['index.html', ...sourceFiles.map((file) => 'src/' + file)];
const files: FileDigest[] = [];
let bytes = 0;

for (const name of names) {
  const buffer = readFileSync(join(ROOT, name));
  files.push({ name, sha256: sha256(buffer) });
  bytes += buffer.byteLength;
}

const dossier: Dossier = { files, bytes, generatedAt: generatedAt() };
mkdirSync(dirname(OUT_FILE), { recursive: true });
writeFileSync(OUT_FILE, JSON.stringify(dossier, null, 2) + '\n', 'utf8');

console.log('aether build: ' + visited.size + ' modules validated, ' + files.length + ' files hashed');
console.log('aether build: wrote ' + relative(ROOT, OUT_FILE).split(sep).join('/'));
console.log('aether build: ' + bytes + ' bytes, generatedAt ' + dossier.generatedAt);
