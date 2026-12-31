(() => {
  'use strict';

  const root = document.documentElement;
  const storage = {
    get(key) {
      try {
        return localStorage.getItem(key);
      } catch (error) {
        return null;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, value);
      } catch (error) {
        /* ignore */
      }
    },
  };

  /* -------------------------------------------------------------- theme */
  const themeButton = document.getElementById('themeButton');

  function currentTheme() {
    return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }

  function updateThemeLabel() {
    if (!themeButton) return;
    const next = currentTheme() === 'dark' ? 'светлую' : 'тёмную';
    themeButton.setAttribute('aria-label', `Включить ${next} тему`);
    themeButton.setAttribute('title', `Включить ${next} тему`);
  }

  if (themeButton) {
    updateThemeLabel();
    themeButton.addEventListener('click', () => {
      const next = currentTheme() === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      storage.set('kshr-theme', next);
      updateThemeLabel();
    });
  }

  /* -------------------------------------------------------------- font size */
  const MIN_FONT = 16;
  const MAX_FONT = 24;
  const DEFAULT_FONT = 18;

  function currentFontSize() {
    const parsed = parseInt(getComputedStyle(root).getPropertyValue('--reading-size'), 10);
    return Number.isFinite(parsed) ? parsed : DEFAULT_FONT;
  }

  function setFontSize(size) {
    const value = Math.min(MAX_FONT, Math.max(MIN_FONT, size));
    root.style.setProperty('--reading-size', `${value}px`);
    storage.set('kshr-font', String(value));
  }

  const fontDecrease = document.getElementById('fontDecrease');
  const fontIncrease = document.getElementById('fontIncrease');
  if (fontDecrease) fontDecrease.addEventListener('click', () => setFontSize(currentFontSize() - 1));
  if (fontIncrease) fontIncrease.addEventListener('click', () => setFontSize(currentFontSize() + 1));

  /* -------------------------------------------------------------- sidebar */
  const sidebar = document.getElementById('sidebar');
  const sidebarOverlay = document.getElementById('sidebarOverlay');
  const menuButton = document.getElementById('menuButton');
  const sidebarClose = document.getElementById('sidebarClose');

  function openSidebar() {
    if (!sidebar) return;
    sidebar.classList.add('open');
    if (sidebarOverlay) sidebarOverlay.classList.add('visible');
    if (menuButton) menuButton.setAttribute('aria-expanded', 'true');
    document.body.classList.add('sidebar-open');
  }

  function closeSidebar() {
    if (!sidebar) return;
    sidebar.classList.remove('open');
    if (sidebarOverlay) sidebarOverlay.classList.remove('visible');
    if (menuButton) menuButton.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('sidebar-open');
  }

  if (menuButton) menuButton.addEventListener('click', openSidebar);
  if (sidebarClose) sidebarClose.addEventListener('click', closeSidebar);
  if (sidebarOverlay) sidebarOverlay.addEventListener('click', closeSidebar);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeSidebar();
  });

  const desktopQuery = window.matchMedia('(min-width: 1001px)');
  if (desktopQuery.addEventListener) {
    desktopQuery.addEventListener('change', (event) => {
      if (event.matches) closeSidebar();
    });
  }

  /* -------------------------------------------------------------- reading progress */
  const progressBar = document.getElementById('progressBar');
  if (progressBar) {
    let ticking = false;
    const updateProgress = () => {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      const progress = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
      progressBar.style.width = `${(progress * 100).toFixed(2)}%`;
      ticking = false;
    };
    window.addEventListener('scroll', () => {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(updateProgress);
      }
    }, { passive: true });
    window.addEventListener('resize', updateProgress);
    updateProgress();
  }

  /* -------------------------------------------------------------- search */
  const searchForm = document.getElementById('searchForm');
  if (searchForm) initSearch(searchForm);

  function initSearch(form) {
    const input = document.getElementById('searchInput');
    const resultsElement = document.getElementById('searchResults');
    const hintElement = document.getElementById('searchHint');
    if (!input || !resultsElement) return;

    let index = null;
    let indexPromise = null;
    let debounceTimer = null;
    let requestToken = 0;

    function loadIndex() {
      if (index) return Promise.resolve(index);
      if (!indexPromise) {
        indexPromise = fetch('assets/search-index.json')
          .then((response) => {
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return response.json();
          })
          .then((data) => {
            index = data;
            return data;
          })
          .catch((error) => {
            indexPromise = null;
            throw error;
          });
      }
      return indexPromise;
    }

    function escapeHtml(value) {
      return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function escapeRegExp(value) {
      return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function highlight(text, terms) {
      if (!terms.length) return escapeHtml(text);
      const pattern = new RegExp(
        `(${terms.slice().sort((a, b) => b.length - a.length).map(escapeRegExp).join('|')})`,
        'gi',
      );
      let result = '';
      let lastIndex = 0;
      let match;
      while ((match = pattern.exec(text)) !== null) {
        result += escapeHtml(text.slice(lastIndex, match.index));
        result += `<mark>${escapeHtml(match[0])}</mark>`;
        lastIndex = match.index + match[0].length;
        if (match[0].length === 0) pattern.lastIndex += 1;
      }
      result += escapeHtml(text.slice(lastIndex));
      return result;
    }

    function makeExcerpt(text, terms, radius = 140) {
      const source = String(text || '');
      const lower = source.toLowerCase();
      let first = -1;
      for (const term of terms) {
        const index = lower.indexOf(term);
        if (index >= 0 && (first === -1 || index < first)) first = index;
      }
      if (first === -1) return source.slice(0, radius * 2);
      const start = Math.max(0, first - radius);
      const end = Math.min(source.length, first + radius * 2);
      return `${start > 0 ? '…' : ''}${source.slice(start, end)}${end < source.length ? '…' : ''}`;
    }

    async function runSearch(query) {
      const token = (requestToken += 1);
      const clean = query.trim();
      const params = new URLSearchParams(window.location.search);
      if (clean) params.set('q', clean);
      else params.delete('q');
      const nextUrl = window.location.pathname + (params.toString() ? `?${params.toString()}` : '');
      window.history.replaceState(null, '', nextUrl);

      if (clean.length < 2) {
        resultsElement.innerHTML = '';
        if (hintElement) hintElement.textContent = 'Введите хотя бы два символа. Поиск идёт по названиям глав, подзаголовкам и полному тексту книги.';
        return;
      }

      const terms = clean.toLowerCase().split(/\s+/).filter(Boolean);
      if (hintElement) hintElement.textContent = 'Ищем…';
      resultsElement.innerHTML = '';

      let data;
      try {
        data = await loadIndex();
      } catch (error) {
        if (hintElement) hintElement.textContent = 'Не удалось загрузить поисковый индекс.';
        resultsElement.innerHTML = '<p class="search-empty">Попробуйте обновить страницу.</p>';
        return;
      }

      if (token !== requestToken) return;

      const found = [];
      for (const page of data.pages) {
        const allHeadings = page.headings || [];
        const pageText = page.text || '';
        const titleLower = page.title.toLowerCase();
        const haystack = `${titleLower} ${page.snippet || ''} ${pageText} ${allHeadings.map((heading) => heading.text).join(' ')}`.toLowerCase();
        if (!terms.every((term) => haystack.includes(term))) continue;

        const strictHeadings = allHeadings.filter((heading) => (
          terms.every((term) => heading.text.toLowerCase().includes(term))
        ));
        const headings = strictHeadings.length
          ? strictHeadings
          : allHeadings.filter((heading) => terms.some((term) => heading.text.toLowerCase().includes(term)));
        const textMatch = terms.every((term) => pageText.toLowerCase().includes(term));
        const excerpt = textMatch ? makeExcerpt(pageText, terms) : (page.snippet || '');

        let score = 0;
        if (terms.every((term) => titleLower.includes(term))) score += 100;
        score += Math.min(strictHeadings.length, 8) * 6;
        if (textMatch) score += 4;
        if (terms.every((term) => (page.snippet || '').toLowerCase().includes(term))) score += 2;

        found.push({ page, headings, excerpt, score });
      }

      found.sort((a, b) => b.score - a.score || (a.page.order || 0) - (b.page.order || 0));
      const limited = found.slice(0, 80);

      if (hintElement) {
        hintElement.textContent = found.length
          ? `Найдено страниц: ${found.length}${found.length > 80 ? ' (показаны первые 80)' : ''}`
          : 'Ничего не найдено.';
      }

      if (!limited.length) {
        resultsElement.innerHTML = '<p class="search-empty">Попробуйте другое слово или проверьте написание.</p>';
        return;
      }

      resultsElement.innerHTML = limited.map(({ page, headings, excerpt }) => {
        const headingItems = headings.slice(0, 8).map((heading) => (
          `<li><a href="${page.slug}.html#${heading.id}">${highlight(heading.text, terms)}</a></li>`
        )).join('');
        const more = headings.length > 8
          ? `<li class="search-more">…и ещё ${headings.length - 8}</li>`
          : '';
        return `<article class="search-result">
          <h2><a href="${page.slug}.html">${highlight(page.title, terms)}</a></h2>
          <p class="search-group">${escapeHtml(page.groupTitle || '')}</p>
          <p class="search-snippet">${highlight(excerpt, terms)}</p>
          ${headingItems ? `<ul class="search-headings">${headingItems}${more}</ul>` : ''}
        </article>`;
      }).join('');
    }

    const initialQuery = new URLSearchParams(window.location.search).get('q') || '';
    if (initialQuery) input.value = initialQuery;

    input.addEventListener('input', () => {
      window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => runSearch(input.value), 180);
    });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      window.clearTimeout(debounceTimer);
      runSearch(input.value);
    });

    document.addEventListener('keydown', (event) => {
      const tag = document.activeElement && document.activeElement.tagName;
      if (event.key === '/' && document.activeElement !== input && !/^(INPUT|TEXTAREA|SELECT)$/.test(tag || '')) {
        event.preventDefault();
        input.focus();
      }
    });

    if (initialQuery) runSearch(initialQuery);
  }
})();
