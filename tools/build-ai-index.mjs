#!/usr/bin/env node
/**
 * Builds the generic AI index from text files in the repository.
 *
 * Any .md / .markdown / .txt / .text / .rst / .org / .csv / .tsv / .html / .htm
 * file is included, except under docs/, .github/, .git/ and node_modules/.
 * The generated index powers both the website assistant and the DSH tool.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(REPO_ROOT, 'docs', 'assets', 'ai-index.json');
const REPO_BLOB_URL = 'https://github.com/raliev866/DeepSeek/blob/main/';

const TEXT_EXTENSIONS = new Set([
  '.md', '.markdown', '.txt', '.text', '.rst', '.org', '.csv', '.tsv', '.html', '.htm', '.docx',
]);
const EXCLUDED_DIRS = new Set(['.git', 'node_modules', 'docs', '.github']);

function stripMarkdown(md) {
  return String(md)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^#{1,6}\s+.*$/gm, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*>\s?/gm, ' ')
    .replace(/^\s*[-*+]\s+/gm, ' ')
    .replace(/^\s*\d+[.)]\s+/gm, ' ')
    .replace(/^\s*[-*_]{3,}\s*$/gm, ' ')
    .replace(/\*\*([^*]*)\*\*/g, '$1')
    .replace(/__([^_]*)__/g, '$1')
    .replace(/\*([^*\n]*)\*/g, '$1')
    .replace(/_([^_\n]*)_/g, '$1')
    .replace(/~~([^~]*)~~/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeXml(value) {
  return String(value)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

function readZipEntry(buffer, wantedName) {
  let eocd = -1;
  const min = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= min; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;

  const entryCount = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  for (let n = 0; n < entryCount; n += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);

    if (name === wantedName) {
      const localNameLength = buffer.readUInt16LE(localOffset + 26);
      const localExtraLength = buffer.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
      if (method === 0) return compressed;
      if (method === 8) return zlib.inflateRawSync(compressed);
      return null;
    }

    offset += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

function docxToText(buffer) {
  const xmlBuffer = readZipEntry(buffer, 'word/document.xml');
  if (!xmlBuffer) return '';
  const xml = xmlBuffer.toString('utf8');
  let text = '';
  const pattern = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>|<\/w:p>/g;
  let match;
  while ((match = pattern.exec(xml)) !== null) {
    if (match[1] !== undefined) text += decodeXml(match[1]);
    else text += ' ';
  }
  return text.replace(/\s+/g, ' ').trim();
}

function markdownHeadings(markdown) {
  const result = [];
  const lines = String(markdown).split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/^(#{1,6})\s+(.+?)\s*$/);
    if (match) {
      result.push({
        id: `L${i + 1}`,
        text: stripMarkdown(match[2]).replace(/\s+/g, ' ').trim(),
        line: i + 1,
      });
    }
  }
  return result;
}

function htmlHeadings(html) {
  const result = [];
  const pattern = /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi;
  let match;
  let index = 0;
  while ((match = pattern.exec(html)) !== null) {
    index += 1;
    const text = stripTags(match[2]);
    if (text) result.push({ id: `H${index}`, text, line: undefined });
  }
  return result;
}

function firstHeadingTitle(headings, fallback) {
  return headings.find((heading) => heading.text)?.text || fallback;
}

function titleFromHtml(html) {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (title) {
    const value = stripTags(title[1]);
    if (value) return value;
  }
  return '';
}

function encodePath(relative) {
  return relative.split('/').map((part) => encodeURIComponent(part)).join('/');
}

function slugFor(relative) {
  return `file-${crypto.createHash('sha1').update(relative).digest('hex').slice(0, 12)}`;
}

function walk(directory, callback) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) {
      // allow dot-files only if they are content; the known hidden dirs are excluded below
      if (EXCLUDED_DIRS.has(entry.name)) continue;
    }
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      walk(full, callback);
    } else if (entry.isFile()) {
      callback(full);
    }
  }
}

function build() {
  const pages = [];
  let skipped = 0;

  walk(REPO_ROOT, (full) => {
    const relative = path.relative(REPO_ROOT, full).split(path.sep).join('/');
    const extension = path.extname(relative).toLowerCase();
    if (!TEXT_EXTENSIONS.has(extension)) return;
    if (EXCLUDED_DIRS.has(relative.split('/')[0])) return;

    const isDocx = extension === '.docx';
    let raw;
    if (isDocx) {
      try {
        raw = docxToText(fs.readFileSync(full));
      } catch (error) {
        skipped += 1;
        return;
      }
    } else {
      try {
        raw = fs.readFileSync(full, 'utf8');
      } catch (error) {
        skipped += 1;
        return;
      }
      raw = raw.replace(/^\uFEFF/, '');
    }
    if (!raw.trim()) return;

    const isMarkdown = extension === '.md' || extension === '.markdown';
    const isHtml = extension === '.html' || extension === '.htm';
    const headings = isMarkdown
      ? markdownHeadings(raw)
      : isHtml
        ? htmlHeadings(raw)
        : [];
    const text = isMarkdown
      ? stripMarkdown(raw)
      : isHtml
        ? stripTags(raw)
        : raw.replace(/\s+/g, ' ').trim();
    if (!text) return;

    const fileName = path.basename(relative);
    const title = (isMarkdown
      ? firstHeadingTitle(headings, fileName)
      : isHtml
        ? (titleFromHtml(raw) || firstHeadingTitle(headings, fileName))
        : fileName).slice(0, 220);
    const directory = path.posix.dirname(relative);

    pages.push({
      slug: slugFor(relative),
      path: relative,
      title,
      groupTitle: directory === '.' ? 'Корень' : directory,
      url: REPO_BLOB_URL + encodePath(relative),
      snippet: text.slice(0, 260),
      text,
      headings,
    });
  });

  pages.sort((a, b) => a.path.localeCompare(b.path, 'ru'));

  const index = {
    scope: 'Все текстовые файлы репозитория (включая .docx), кроме docs/, .github/, .git/ и node_modules/.',
    pages,
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(index), 'utf8');

  const totalChars = pages.reduce((sum, page) => sum + page.text.length, 0);
  console.log(`AI-индекс: ${pages.length} файлов, ${totalChars.toLocaleString('ru-RU')} символов, ${Math.round(fs.statSync(OUT_FILE).size / 1024)} КБ`);
  for (const page of pages.slice(0, 20)) console.log(`  ${page.path} — ${page.title}`);
  if (pages.length > 20) console.log(`  … ещё ${pages.length - 20}`);
  if (skipped) console.log(`Не удалось прочитать файлов: ${skipped}`);
}

build();
