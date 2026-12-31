#!/usr/bin/env node
/**
 * Builds the static book website into ./docs.
 *
 * Source of truth: the Repomix-merged Markdown file in the repository root
 * (a file whose name starts with "10_" and contains <file path="..."> blocks),
 * plus an optional Дополнение.md next to it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(REPO_ROOT, 'docs');
const STATIC_DIR = path.join(__dirname, 'static');

const SITE = {
  title: 'DeepSeek',
  subtitle: 'AI-помощник по текстам',
  tagline: 'Ответы по текстовым файлам репозитория',
  author: 'Рафаэль Алиев',
  year: 2026,
  repoUrl: 'https://github.com/raliev866/DeepSeek',
  siteUrl: 'https://raliev866.github.io/DeepSeek/',
};

const SITE_BASE = new URL('.', SITE.siteUrl).pathname;

const ICONS = {
  menu: '<svg class="icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  assistant: '<svg class="icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3Z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"/><path d="M5 15l.8 2.2L8 18l-2.2.8L5 21l-.8-2.2L2 18l2.2-.8L5 15Z"/></svg>',
  sun: '<svg class="icon icon-sun" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>',
  moon: '<svg class="icon icon-moon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/></svg>',
  close: '<svg class="icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};

/* ---------------------------------------------------------------- helpers */

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripTags(html) {
  return String(html).replace(/<[^>]*>/g, '');
}

function decodeEntities(text) {
  return String(text)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function markdownToText(md) {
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

function truncate(text, max = 240) {
  const value = String(text).trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  const result = lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut;
  return result.replace(/[,.;:!?\s]+$/, '') + '…';
}

function trimBody(lines) {
  while (lines.length && (lines[0].trim() === '' || lines[0].trim() === '---')) lines.shift();
  while (lines.length && (lines[lines.length - 1].trim() === '' || lines[lines.length - 1].trim() === '---')) lines.pop();
  return lines;
}

/* ---------------------------------------------------------------- parsing */

function findMergedFile() {
  const candidates = fs.readdirSync(REPO_ROOT).filter((name) => name.startsWith('10_') && name.endsWith('.md'));
  for (const name of candidates) {
    const full = path.join(REPO_ROOT, name);
    const text = fs.readFileSync(full, 'utf8');
    if (text.includes('<file path="')) return { name, text };
  }
  return null;
}

function extractBlocks(text) {
  const blocks = [];
  const pattern = /<file path="([^"]+)">\n([\s\S]*?)\n<\/file>/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    blocks.push({ path: match[1], content: match[2] });
  }
  return blocks;
}

function classify(source) {
  const base = path.basename(source.path);
  if (base === 'Дополнение.md') return 'afterword';
  if (source.path.split('/').includes('ПРИЛОЖЕНИЯ')) return 'appendix';
  if (base.startsWith('Глава ')) return 'chapter';
  if (base === 'Введение.md' || base === 'Титульная страница.md' || base.startsWith('Полное оглавление')) return 'front';
  return 'unknown';
}

function parseChapter(source) {
  const lines = source.content.split(/\r?\n/);
  const fileName = path.basename(source.path, '.md');
  let headingIndex = -1;
  let title = fileName;

  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/^#{1,6}\s+\*\*(Глава\s+\d+[^*]*)\*\*\s*$/);
    if (match) {
      headingIndex = i;
      title = match[1].trim();
      break;
    }
  }

  const start = headingIndex >= 0 ? headingIndex : 0;
  let separatorIndex = -1;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '---') {
      separatorIndex = i;
      break;
    }
  }

  const metaLines = separatorIndex >= 0 ? lines.slice(start, separatorIndex) : [];
  let volumeTitle = '';
  let sectionTitle = '';
  for (const line of metaLines) {
    const trimmed = line.trim();
    const volume = trimmed.match(/^\*\*(ТОМ\s+\d+[^*]*)\*\*$/);
    if (volume) volumeTitle = volume[1].trim();
    const section = trimmed.match(/^\*\*(Раздел\s+\d+[^*]*)\*\*$/);
    if (section) sectionTitle = section[1].trim();
  }

  if (!volumeTitle || !sectionTitle) {
    const parts = source.path.split('/');
    if (!volumeTitle) volumeTitle = parts.find((part) => /^ТОМ\s/.test(part)) || 'Том';
    if (!sectionTitle) sectionTitle = parts.find((part) => /^Раздел\s/.test(part)) || '';
  }

  const bodyLines = separatorIndex >= 0 ? lines.slice(separatorIndex + 1) : lines.slice(start);
  let cut = -1;
  for (let i = 0; i < bodyLines.length; i += 1) {
    if (/^\*\*Глава\s+\d+\s+завершена/.test(bodyLines[i].trim())) {
      cut = i;
      break;
    }
  }
  const cleanedLines = trimBody(cut >= 0 ? bodyLines.slice(0, cut) : bodyLines);

  const chapterNumber = Number((fileName.match(/Глава\s+(\d+)/) || [])[1] || 0);
  return {
    kind: 'chapter',
    slug: `ch${String(chapterNumber).padStart(2, '0')}`,
    order: 1000 + chapterNumber,
    title,
    shortTitle: fileName,
    volumeTitle,
    sectionTitle,
    content: cleanedLines.join('\n').trim(),
  };
}

function stripLeadingTitle(lines, predicate) {
  while (lines.length && lines[0].trim() === '') lines.shift();
  if (!lines.length) return lines;
  const first = lines[0].trim();
  const heading = first.match(/^#{1,6}\s+\*\*(.*?)\*\*\s*$/);
  const bold = first.match(/^\*\*(.*?)\*\*$/);
  const headingText = heading ? heading[1].trim() : '';
  const boldText = bold ? bold[1].trim() : '';
  if (predicate(headingText) || predicate(boldText)) {
    lines.shift();
    while (lines.length && lines[0].trim() === '') lines.shift();
  }
  return lines;
}

function parseFront(source) {
  const fileName = path.basename(source.path, '.md');
  let slug;
  let title;
  let shortTitle;
  let order;
  let predicate;

  if (fileName === 'Титульная страница') {
    slug = 'title';
    title = 'Титульная страница';
    shortTitle = title;
    order = 0;
    predicate = (text) => text === 'Титульная страница';
  } else if (fileName === 'Введение') {
    slug = 'intro';
    title = 'Введение';
    shortTitle = title;
    order = 1;
    predicate = (text) => text === 'Введение';
  } else if (fileName.startsWith('Полное оглавление')) {
    slug = 'toc';
    title = 'Полное оглавление книги';
    shortTitle = 'Полное оглавление';
    order = 2;
    predicate = (text) => text.toUpperCase().startsWith('ПОЛНОЕ ОГЛАВЛЕНИЕ');
  } else {
    slug = `front-${Buffer.from(fileName).toString('hex').slice(0, 8)}`;
    title = fileName;
    shortTitle = fileName;
    order = 2.5;
    predicate = (text) => text === fileName;
  }

  const lines = stripLeadingTitle(source.content.split(/\r?\n/), predicate);
  return {
    kind: 'front',
    slug,
    order,
    title,
    shortTitle,
    volumeTitle: 'Начало книги',
    sectionTitle: '',
    content: trimBody(lines).join('\n').trim(),
  };
}

function parseAppendix(source) {
  const fileName = path.basename(source.path, '.md');
  const lines = source.content.split(/\r?\n/);
  while (lines.length && lines[0].trim() === '') lines.shift();

  let title = fileName;
  if (lines.length) {
    const match = lines[0].match(/^#{1,6}\s+\*\*(Приложение\s+\d+\.[^*]*)\*\*\s*$/);
    if (match) {
      title = match[1].trim();
      lines.shift();
      while (lines.length && lines[0].trim() === '') lines.shift();
    }
  }

  const number = Number((fileName.match(/Приложение\s+(\d+)/) || [])[1] || 0);
  return {
    kind: 'appendix',
    slug: `app${number}`,
    order: 10000 + number,
    title,
    shortTitle: fileName,
    volumeTitle: 'Приложения',
    sectionTitle: '',
    content: trimBody(lines).join('\n').trim(),
  };
}

function parseAfterword(source) {
  const lines = source.content.split(/\r?\n/);
  while (lines.length && lines[0].trim() === '') lines.shift();

  let title = 'Заключительное примечание';
  if (lines.length) {
    const match = lines[0].trim().match(/^\*\*(Заключительное примечание[^*]*)\*\*$/);
    if (match) {
      title = match[1].replace(/:\s*$/, '').trim();
      lines.shift();
      while (lines.length && lines[0].trim() === '') lines.shift();
    }
  }

  return {
    kind: 'afterword',
    slug: 'afterword',
    order: 20000,
    title,
    shortTitle: 'Дополнение',
    volumeTitle: 'Послесловие',
    sectionTitle: '',
    content: trimBody(lines).join('\n').trim(),
  };
}

/* ---------------------------------------------------------------- rendering */

marked.setOptions({ gfm: true, breaks: false });

function renderMarkdown(markdown) {
  let html = marked.parse(markdown);
  const headings = [];
  let counter = 0;

  html = html.replace(/<h([1-6])>([\s\S]*?)<\/h\1>/g, (match, level, inner) => {
    counter += 1;
    const id = `s${counter}`;
    const text = decodeEntities(stripTags(inner)).replace(/\s+/g, ' ').trim();
    headings.push({ id, text });
    return `<h${level} id="${id}">${inner}<a class="heading-anchor" href="#${id}" aria-label="Ссылка на раздел: ${escapeHtml(text)}" title="Ссылка на раздел">#</a></h${level}>`;
  });

  html = html
    .replace(/<table>/g, '<div class="table-wrap"><table>')
    .replace(/<\/table>/g, '</table></div>')
    .replace(/<li>(?=<input[^>]*type="checkbox")/g, '<li class="task-item">');

  return { html, headings };
}

function head({ title, description, canonical, type = 'website', base = '' }) {
  const baseTag = base ? `<base href="${escapeHtml(base)}">` : '';
  const canonicalTag = canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : '';
  const ogUrl = canonical ? `<meta property="og:url" content="${escapeHtml(canonical)}">` : '';
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
${baseTag}
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<meta name="author" content="${escapeHtml(SITE.author)}">
<meta property="og:type" content="${type}">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:site_name" content="${escapeHtml(SITE.title)}">
${ogUrl}
${canonicalTag}
<link rel="icon" href="assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="assets/style.css">
<script>
try {
  var savedTheme = localStorage.getItem('kshr-theme');
  if (!savedTheme) savedTheme = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', savedTheme);
  var savedFont = parseInt(localStorage.getItem('kshr-font') || '', 10);
  if (savedFont >= 16 && savedFont <= 24) document.documentElement.style.setProperty('--reading-size', savedFont + 'px');
} catch (error) {}
</script>
</head>`;
}

function documentStart({ title, description, canonical, type, bodyClass, pageId, base }) {
  return `${head({ title, description, canonical, type, base })}
<body class="${bodyClass}" data-page="${escapeHtml(pageId)}">
`;
}

function documentEnd(extraScripts = '') {
  return `<script src="assets/app.js" defer></script>
${extraScripts}
</body>
</html>
`;
}

function siteHeader({ simple = false, current = '' } = {}) {
  const progress = simple ? '' : '<div class="reading-progress" aria-hidden="true"><span id="progressBar"></span></div>';
  const menu = simple ? '' : `<button class="menu-button" id="menuButton" type="button" aria-label="Открыть содержание" aria-controls="sidebar" aria-expanded="false">${ICONS.menu}</button>`;
  const assistantCurrent = current === 'assistant' ? ' aria-current="page"' : '';
  return `${progress}
<header class="site-header">
  ${menu}
  <a class="brand" href="index.html" aria-label="${escapeHtml(SITE.title)} — на главную">
    <span class="brand-mark" aria-hidden="true">DS</span>
    <span class="brand-text">${escapeHtml(SITE.title)}</span>
  </a>
  <div class="header-actions">
    <a class="icon-button" href="assistant.html" aria-label="AI-помощник по текстам" title="AI-помощник по текстам"${assistantCurrent}>${ICONS.assistant}</a>
    <button class="icon-button" id="themeButton" type="button" aria-label="Переключить тему" title="Переключить тему">${ICONS.sun}${ICONS.moon}</button>
    <button class="icon-button text-button" id="fontDecrease" type="button" aria-label="Уменьшить шрифт" title="Уменьшить шрифт">A−</button>
    <button class="icon-button text-button" id="fontIncrease" type="button" aria-label="Увеличить шрифт" title="Увеличить шрифт">A+</button>
  </div>
</header>`;
}

function groupContains(group, slug) {
  if (group.sections) return group.sections.some((section) => section.items.some((page) => page.slug === slug));
  return group.items.some((page) => page.slug === slug);
}

function renderTocLink(page, currentSlug) {
  const active = page.slug === currentSlug;
  return `<li><a href="${page.slug}.html"${active ? ' class="active" aria-current="page"' : ''}>${escapeHtml(page.shortTitle)}</a></li>`;
}

function renderSidebar(groups, currentSlug) {
  const sections = groups.map((group) => {
    const open = groupContains(group, currentSlug);
    if (group.sections) {
      const body = group.sections.map((section) => `<div class="toc-section">
        <div class="toc-section-title">${escapeHtml(section.title)}</div>
        <ul class="toc-list">${section.items.map((page) => renderTocLink(page, currentSlug)).join('')}</ul>
      </div>`).join('');
      return `<details class="toc-group"${open ? ' open' : ''}><summary>${escapeHtml(group.title)}</summary><div class="toc-group-body">${body}</div></details>`;
    }
    return `<details class="toc-group"${open ? ' open' : ''}><summary>${escapeHtml(group.title)}</summary><ul class="toc-list">${group.items.map((page) => renderTocLink(page, currentSlug)).join('')}</ul></details>`;
  }).join('\n');

  return `<aside class="sidebar" id="sidebar" aria-label="Содержание книги">
  <div class="sidebar-top">
    <span class="sidebar-label">Содержание</span>
    <button class="sidebar-close" id="sidebarClose" type="button" aria-label="Закрыть содержание">${ICONS.close}</button>
  </div>
  <nav class="toc" aria-label="Оглавление книги">${sections}</nav>
</aside>
<div class="sidebar-overlay" id="sidebarOverlay"></div>`;
}

function renderBreadcrumbs(page) {
  const crumbs = ['<a href="index.html">Главная</a>'];
  if (page.kind === 'chapter') {
    crumbs.push(`<span>${escapeHtml(page.volumeTitle)}</span>`);
    crumbs.push(`<span>${escapeHtml(page.sectionTitle)}</span>`);
  } else {
    crumbs.push(`<span>${escapeHtml(page.volumeTitle)}</span>`);
  }
  crumbs.push(`<span class="current">${escapeHtml(page.shortTitle)}</span>`);
  const separator = '<span class="separator" aria-hidden="true">/</span>';
  return `<nav class="breadcrumbs" aria-label="Навигация по книге">${crumbs.join(separator)}</nav>`;
}

function renderPageMeta(page) {
  const parts = [page.volumeTitle];
  if (page.kind === 'chapter' && page.sectionTitle) parts.push(page.sectionTitle);
  if (page.words > 80) parts.push(`≈ ${page.readingMinutes} мин чтения`);
  return parts.filter(Boolean).join(' · ');
}

function renderPager(previous, next) {
  const previousLink = previous
    ? `<a class="pager-link prev" href="${previous.slug}.html"><span class="pager-label">← Предыдущая</span><span class="pager-title">${escapeHtml(previous.title)}</span></a>`
    : '<span class="pager-empty"></span>';
  const nextLink = next
    ? `<a class="pager-link next" href="${next.slug}.html"><span class="pager-label">Следующая →</span><span class="pager-title">${escapeHtml(next.title)}</span></a>`
    : '<span class="pager-empty"></span>';
  return `<nav class="pager" aria-label="Навигация по книге">
  ${previousLink}
  <a class="pager-home" href="index.html">Содержание</a>
  ${nextLink}
</nav>`;
}

function renderFooter() {
  return `<footer class="site-footer">
  <p>© ${SITE.year} ${escapeHtml(SITE.author)} · «${escapeHtml(SITE.title)}»</p>
  <p><a href="${SITE.repoUrl}" rel="noopener">Исходный текст на GitHub</a></p>
</footer>`;
}

function renderBookPage(page, context) {
  const { orderedPages, groups } = context;
  const index = orderedPages.findIndex((item) => item.slug === page.slug);
  const previous = index > 0 ? orderedPages[index - 1] : null;
  const next = index >= 0 && index < orderedPages.length - 1 ? orderedPages[index + 1] : null;

  return documentStart({
    title: `${page.title} — ${SITE.title}`,
    description: page.description,
    canonical: SITE.siteUrl + page.slug + '.html',
    type: 'article',
    bodyClass: 'book-page',
    pageId: page.slug,
  }) + siteHeader() + `
<div class="layout">
${renderSidebar(groups, page.slug)}
<main class="content" id="content">
  ${renderBreadcrumbs(page)}
  <article class="page">
    <header class="page-header">
      <h1 class="page-title">${escapeHtml(page.title)}</h1>
      <p class="page-meta">${escapeHtml(renderPageMeta(page))}</p>
    </header>
    <div class="book-content">
${page.html}
    </div>
  </article>
  ${renderPager(previous, next)}
  ${renderFooter()}
</main>
</div>
` + documentEnd();
}

function renderHome() {
  const extraScripts = `<script>
(async () => {
  const element = document.getElementById('indexedFiles');
  if (!element) return;
  try {
    const response = await fetch('assets/ai-index.json');
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await response.json();
    const pages = data.pages || [];
    if (!pages.length) {
      element.textContent = 'Пока нет текстовых файлов.';
      return;
    }
    const list = document.createElement('ul');
    list.className = 'chapter-list';
    for (const page of pages) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = page.url || '#';
      link.textContent = page.path || page.title || 'Файл';
      if (page.title) link.title = page.title;
      item.appendChild(link);
      list.appendChild(item);
    }
    element.innerHTML = '';
    element.appendChild(list);
  } catch (error) {
    element.textContent = 'Не удалось загрузить список файлов.';
  }
})();
</script>`;

  return documentStart({
    title: `${SITE.title} — ${SITE.subtitle}`,
    description: `AI-помощник по текстовым файлам репозитория ${SITE.title}: ответы на вопросы по содержимому файлов.`,
    canonical: SITE.siteUrl,
    type: 'website',
    bodyClass: 'simple-page home-page',
    pageId: 'home',
  }) + siteHeader({ simple: true }) + `
<main class="home" id="content">
  <section class="hero">
    <p class="eyebrow">${escapeHtml(SITE.subtitle)}</p>
    <h1>${escapeHtml(SITE.title)}</h1>
    <p class="hero-tagline">${escapeHtml(SITE.tagline)}</p>
    <p class="hero-author">${escapeHtml(SITE.author)}</p>
    <div class="hero-actions">
      <a class="button button-primary" href="assistant.html">Открыть AI-помощника</a>
    </div>
  </section>
  <section class="home-contents">
    <h2>В индексе</h2>
    <p class="page-meta">Текстовые файлы, которые сейчас доступны AI-помощнику.</p>
    <div id="indexedFiles">Загрузка…</div>
  </section>
  ${renderFooter()}
</main>
` + documentEnd(extraScripts);
}

function renderAssistantPage() {
  const extraScripts = `<script src="assets/marked.min.js" defer></script>
<script src="assets/purify.min.js" defer></script>
<script src="assets/assistant.js" defer></script>`;

  return documentStart({
    title: 'AI-помощник по текстам — DeepSeek',
    description: 'AI-помощник по текстовым файлам репозитория DeepSeek: ответы на вопросы по содержимому файлов.',
    canonical: SITE.siteUrl + 'assistant.html',
    type: 'website',
    bodyClass: 'simple-page assistant-shell',
    pageId: 'assistant',
  }) + siteHeader({ simple: true, current: 'assistant' }) + `
<main class="assistant-page" id="content">
  <header class="page-header">
    <p class="eyebrow">DeepSeek · тексты</p>
    <h1 class="page-title">AI-помощник по текстам</h1>
    <p class="page-meta">Отвечает на вопросы по текстовым файлам репозитория. Ключ DeepSeek хранится только в этом браузере.</p>
  </header>

  <section class="assistant-connect" id="assistantConnect" aria-label="Подключение DeepSeek">
    <div class="assistant-connect-head">
      <h2>DeepSeek API</h2>
      <span class="assistant-status" id="assistantKeyStatus">Ключ не подключён</span>
    </div>
    <p class="assistant-connect-text">Ключ отправляется напрямую в <code>api.deepseek.com</code> и не попадает на сайт. Он хранится в localStorage этого браузера.</p>
    <form class="assistant-key-form" id="assistantKeyForm">
      <label class="sr-only" for="assistantKeyInput">API-ключ DeepSeek</label>
      <input id="assistantKeyInput" type="password" placeholder="sk-..." autocomplete="off" spellcheck="false">
      <button class="button button-primary" type="submit" id="assistantKeySave">Сохранить</button>
      <button class="button" type="button" id="assistantKeyReplace" hidden>Заменить ключ</button>
      <button class="button" type="button" id="assistantKeyForget" hidden>Забыть</button>
    </form>
    <p class="assistant-key-note" id="assistantKeyNote"></p>
  </section>

  <section class="assistant-chat" aria-label="Чат с AI-помощником">
    <div class="assistant-messages" id="assistantMessages" aria-live="polite"></div>
    <div class="assistant-suggestions" id="assistantSuggestions">
      <button type="button" class="chip" data-question="Что есть в репозитории?">Что есть в репозитории?</button>
      <button type="button" class="chip" data-question="Кратко перескажи документы">Кратко перескажи документы</button>
      <button type="button" class="chip" data-question="Найди нужный фрагмент">Найди нужный фрагмент</button>
      <button type="button" class="chip" data-question="О чём этот текст?">О чём этот текст?</button>
    </div>
    <form class="assistant-form" id="assistantForm">
      <label class="sr-only" for="assistantInput">Вопрос по книге</label>
      <textarea id="assistantInput" rows="2" placeholder="Спросите о текстах репозитория..." disabled></textarea>
      <button class="button button-primary" type="submit" id="assistantSend" disabled>Отправить</button>
    </form>
    <p class="assistant-disclaimer">Ответы основаны на текстовых файлах репозитория и носят информационный характер; они не заменяют консультацию врача.</p>
    <div class="assistant-actions">
      <button class="link-button" type="button" id="assistantClear">Очистить чат</button>
    </div>
  </section>

  ${renderFooter()}
</main>
` + documentEnd(extraScripts);
}

function renderNotFoundPage() {
  return documentStart({
    title: `Страница не найдена — ${SITE.title}`,
    description: 'Страница не найдена.',
    type: 'website',
    bodyClass: 'simple-page error-page',
    pageId: '404',
    base: SITE_BASE,
  }) + siteHeader({ simple: true }) + `
<main class="error-page" id="content">
  <p class="eyebrow">404</p>
  <h1>Страница не найдена</h1>
  <p>Возможно, ссылка устарела или в адресе опечатка.</p>
  <p><a class="button button-primary" href="index.html">К содержанию</a></p>
  ${renderFooter()}
</main>
` + documentEnd();
}

/* ---------------------------------------------------------------- build */

function buildGroups(pages) {
  const groups = [];

  const front = pages.filter((page) => page.kind === 'front');
  if (front.length) groups.push({ title: 'Начало книги', items: front });

  const volumes = [];
  for (const page of pages.filter((item) => item.kind === 'chapter')) {
    let volume = volumes.find((item) => item.title === page.volumeTitle);
    if (!volume) {
      volume = { title: page.volumeTitle, sections: [] };
      volumes.push(volume);
    }
    let section = volume.sections.find((item) => item.title === page.sectionTitle);
    if (!section) {
      section = { title: page.sectionTitle, items: [] };
      volume.sections.push(section);
    }
    section.items.push(page);
  }
  groups.push(...volumes);

  const appendices = pages.filter((page) => page.kind === 'appendix');
  if (appendices.length) groups.push({ title: 'Приложения', items: appendices });

  const afterwords = pages.filter((page) => page.kind === 'afterword');
  if (afterwords.length) groups.push({ title: 'Послесловие', items: afterwords });

  return groups;
}

function main() {
  const merged = findMergedFile();
  let pages = [];
  let groups = [];

  if (merged) {
    const blocks = extractBlocks(merged.text);
    if (!blocks.length) throw new Error(`В файле ${merged.name} не найдено ни одного блока <file path="...">.`);

    const hasAfterword = blocks.some((block) => path.basename(block.path) === 'Дополнение.md');
    const afterwordPath = path.join(REPO_ROOT, 'Дополнение.md');
    if (!hasAfterword && fs.existsSync(afterwordPath)) {
      blocks.push({ path: 'Дополнение.md', content: fs.readFileSync(afterwordPath, 'utf8') });
    }

    const unknown = [];
    for (const block of blocks) {
      const kind = classify(block);
      if (kind === 'chapter') pages.push(parseChapter(block));
      else if (kind === 'front') pages.push(parseFront(block));
      else if (kind === 'appendix') pages.push(parseAppendix(block));
      else if (kind === 'afterword') pages.push(parseAfterword(block));
      else unknown.push(block.path);
    }
    if (unknown.length) console.warn('Пропущены неизвестные файлы:\n  ' + unknown.join('\n  '));

    pages.sort((a, b) => a.order - b.order);

    const duplicateSlugs = pages.map((page) => page.slug).filter((slug, index, all) => all.indexOf(slug) !== index);
    if (duplicateSlugs.length) throw new Error('Дублирующиеся адреса страниц: ' + [...new Set(duplicateSlugs)].join(', '));

    for (const page of pages) {
      const rendered = renderMarkdown(page.content);
      page.html = rendered.html;
      page.headings = rendered.headings;
      page.plainText = markdownToText(page.content);
      page.words = page.plainText ? page.plainText.split(/\s+/).filter(Boolean).length : 0;
      page.readingMinutes = Math.max(1, Math.round(page.words / 180));
      page.snippet = truncate(page.plainText, 260);
      page.description = truncate(`${page.title}. ${page.snippet}`, 180);
    }

    groups = buildGroups(pages);
  } else {
    console.log('Исходный Markdown книги не найден. Собираю AI-сайт без страниц книги.');
  }

  const aiIndexPath = path.join(OUT_DIR, 'assets', 'ai-index.json');
  const aiIndex = fs.existsSync(aiIndexPath) ? fs.readFileSync(aiIndexPath) : null;

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT_DIR, 'assets'), { recursive: true });

  for (const file of ['style.css', 'app.js', 'assistant.js', 'marked.min.js', 'purify.min.js', 'favicon.svg']) {
    fs.copyFileSync(path.join(STATIC_DIR, file), path.join(OUT_DIR, 'assets', file));
  }
  if (aiIndex) fs.writeFileSync(aiIndexPath, aiIndex);

  fs.writeFileSync(path.join(OUT_DIR, 'index.html'), renderHome(), 'utf8');
  for (const page of pages) {
    fs.writeFileSync(path.join(OUT_DIR, `${page.slug}.html`), renderBookPage(page, { orderedPages: pages, groups }), 'utf8');
  }
  fs.writeFileSync(path.join(OUT_DIR, 'assistant.html'), renderAssistantPage(), 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, '404.html'), renderNotFoundPage(), 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, '.nojekyll'), '', 'utf8');

  const urls = [SITE.siteUrl, `${SITE.siteUrl}assistant.html`];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((url) => `  <url><loc>${escapeHtml(url)}</loc></url>`).join('\n')}\n</urlset>\n`;
  fs.writeFileSync(path.join(OUT_DIR, 'sitemap.xml'), sitemap, 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE.siteUrl}sitemap.xml\n`, 'utf8');

  console.log(`Сайт собран в ${path.relative(REPO_ROOT, OUT_DIR)}/`);
  if (pages.length) console.log(`Страниц книги: ${pages.length}`);
  else console.log('Страниц книги нет — собран только AI-сайт.');
  console.log('AI-индекс: docs/assets/ai-index.json (сохраняется при сборке)');
}

main();
