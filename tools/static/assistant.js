(() => {
  'use strict';

  const KEY_STORAGE = 'kshr-deepseek-key';
  const HISTORY_STORAGE = 'kshr-assistant-history';
  const API_URL = 'https://api.deepseek.com/chat/completions';
  const INDEX_URL = 'assets/ai-index.json';
  const MODEL = 'deepseek-flash';
  const MAX_STORED_MESSAGES = 30;
  const MAX_API_MESSAGES = 12;
  const MAX_CONTEXT_CHARS = 7000;

  const SYSTEM_PROMPT = `Ты — AI-помощник по текстовым файлам репозитория DeepSeek.
Отвечай на русском языке, по делу, без лишних вступлений. Если ниже приведены фрагменты текстовых файлов, опирайся прежде всего на них. Если в них нет ответа, скажи об этом прямо; можно дать общий ответ, но пометь, что он не из файлов. Не выдумывай цитаты и имена файлов. Не используй HTML и LaTeX; можно использовать Markdown: **жирный**, списки, заголовки. При вопросах о здоровье не ставь диагнозы и не назначай лечение — рекомендуй обратиться к врачу.`;

  const STOP_WORDS = new Set((
    'и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по только ее мне было вот от меня еще нет о из ему теперь когда даже ну вдруг ли если уже или ни быть был него до вас нибудь опять уж вам ведь там потом себя ничего ей может они тут где есть надо ней для мы тебя их чем была сам чтоб без будто чего раз тоже себе под будет ж тогда кто этот того потому этого какой совсем ним здесь этом один почти мой тем чтобы нее сейчас были куда зачем всех никогда можно при наконец два об другой хоть после над больше тот через эти нас про всего них какая много разве сказал три эту моя впрочем хорошо свою этой перед иногда лучше чуть том нельзя такой им более всегда конечно всю между это такое такая такие каждый каждая каждое каждые любой любая любое любые другой другая другое другие сам сама само сами самый самая самое самые сколько почему зачем откуда куда когда где кто чем кого кому чего чему чём этот эта эти этого этой этом эту этих тот та те того той том ту тех '
    + 'the and or of to in on for with from by at as is are was were be been being this that these those it its an if then than there here what which who whom whose when where why how can could should would will may might must do does did done have has had having not no nor but so too very just more most some any each other such only also into about over under again further once'
  ).split(/\s+/).filter(Boolean));

  const els = {
    keyStatus: document.getElementById('assistantKeyStatus'),
    keyForm: document.getElementById('assistantKeyForm'),
    keyInput: document.getElementById('assistantKeyInput'),
    keySave: document.getElementById('assistantKeySave'),
    keyReplace: document.getElementById('assistantKeyReplace'),
    keyForget: document.getElementById('assistantKeyForget'),
    keyNote: document.getElementById('assistantKeyNote'),
    messages: document.getElementById('assistantMessages'),
    suggestions: document.getElementById('assistantSuggestions'),
    form: document.getElementById('assistantForm'),
    input: document.getElementById('assistantInput'),
    send: document.getElementById('assistantSend'),
    clear: document.getElementById('assistantClear'),
  };

  if (!els.messages || !els.form) return;

  let history = [];
  let busy = false;
  let editingKey = false;
  let indexPromise = null;
  let typingElement = null;

  const isTouch = (() => {
    try {
      return !!(window.matchMedia && window.matchMedia('(hover: none)').matches);
    } catch (error) {
      return false;
    }
  })();

  /* ------------------------------------------------------------ storage */
  function getStored(key) {
    try {
      return localStorage.getItem(key);
    } catch (error) {
      return null;
    }
  }

  function setStored(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (error) {
      /* ignore */
    }
  }

  function removeStored(key) {
    try {
      localStorage.removeItem(key);
    } catch (error) {
      /* ignore */
    }
  }

  function getKey() {
    return (getStored(KEY_STORAGE) || '').trim();
  }

  function saveKey(value) {
    setStored(KEY_STORAGE, value);
  }

  function forgetKey() {
    removeStored(KEY_STORAGE);
  }

  function loadHistory() {
    try {
      const raw = getStored(HISTORY_STORAGE);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((message) => message && (message.role === 'user' || message.role === 'assistant') && typeof message.content === 'string')
        .map((message) => ({
          role: message.role,
          content: message.content,
          sources: Array.isArray(message.sources)
            ? message.sources
              .filter((source) => source && typeof source.title === 'string' && typeof source.url === 'string' && (/^https?:\/\//i.test(source.url) || /^[a-z0-9_-]+\.html$/i.test(source.url)))
              .map((source) => ({ title: source.title, url: source.url }))
            : undefined,
        }))
        .slice(-MAX_STORED_MESSAGES);
    } catch (error) {
      return [];
    }
  }

  function saveHistory() {
    try {
      setStored(HISTORY_STORAGE, JSON.stringify(history.slice(-MAX_STORED_MESSAGES)));
    } catch (error) {
      /* ignore */
    }
  }

  /* ------------------------------------------------------------ key UI */
  function updateComposer() {
    const key = getKey();
    const disabled = busy || !key;
    els.input.disabled = disabled;
    els.send.disabled = disabled;
    els.input.placeholder = key ? 'Спросите о книге...' : 'Сначала подключите ключ DeepSeek';
    if (els.clear) els.clear.disabled = busy;
  }

  function renderKeyState() {
    const key = getKey();
    const hasKey = !!key;
    els.keyStatus.textContent = hasKey ? 'Ключ подключён' : 'Ключ не подключён';
    els.keyStatus.classList.toggle('ok', hasKey);

    const showInput = !hasKey || editingKey;
    els.keyInput.hidden = !showInput;
    els.keySave.hidden = !showInput;
    els.keyReplace.hidden = !hasKey || editingKey;
    els.keyForget.hidden = !hasKey;
    els.keyInput.placeholder = hasKey ? 'Новый ключ sk-...' : 'sk-...';
    if (!showInput) els.keyInput.value = '';

    updateComposer();
  }

  function setBusy(value) {
    busy = value;
    updateComposer();
  }

  function applyHashKey() {
    try {
      const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const key = params.get('key');
      if (key && key.trim()) {
        saveKey(key.trim());
        els.keyNote.textContent = 'Ключ подключён. Он сохранён только в этом браузере.';
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } catch (error) {
      /* ignore */
    }
  }

  /* ------------------------------------------------------------ book RAG */
  function loadIndex() {
    if (!indexPromise) {
      indexPromise = fetch(INDEX_URL)
        .then((response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return response.json();
        })
        .catch((error) => {
          indexPromise = null;
          throw error;
        });
    }
    return indexPromise;
  }

  function tokenize(question) {
    const matches = String(question || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    const terms = [];
    for (const raw of matches) {
      const term = raw.trim();
      if (term.length < 2) continue;
      if (STOP_WORDS.has(term)) continue;
      if (!terms.includes(term)) terms.push(term);
    }
    return terms.slice(0, 12);
  }

  function searchKey(term) {
    return term.length > 5 ? term.slice(0, 5) : term;
  }

  function hasDefinitionCue(question) {
    return /что такое|что значит|что означает|определени|расшифруй|глоссари|термин|what is|define|definition/i.test(question);
  }

  function countOccurrences(text, term) {
    let count = 0;
    let index = 0;
    while (count < 20) {
      const found = text.indexOf(term, index);
      if (found === -1) break;
      count += 1;
      index = found + term.length;
    }
    return count;
  }

  function makeExcerpt(text, keys, maxLength = 1100) {
    const lower = text.toLowerCase();
    let first = -1;
    for (const term of keys) {
      const index = lower.indexOf(term);
      if (index >= 0 && (first === -1 || index < first)) first = index;
    }
    if (first === -1) return '';
    const start = Math.max(0, first - Math.floor(maxLength * 0.3));
    const end = Math.min(text.length, start + maxLength);
    return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
  }

  function searchBook(index, question) {
    const terms = tokenize(question);
    const files = (index.pages || []).map((page) => page.path || page.title || '').filter(Boolean);
    if (!terms.length) return { context: '', sources: [], files };
    const keys = terms.map(searchKey);
    const definitionCue = hasDefinitionCue(question);

    const scored = [];
    for (const page of index.pages || []) {
      const text = page.text || '';
      const lowerText = text.toLowerCase();
      const lowerTitle = (page.title || '').toLowerCase();
      const headings = (page.headings || []).map((heading) => (heading.text || '').toLowerCase());
      let score = 0;
      for (const term of keys) {
        if (lowerTitle.includes(term)) score += 25;
        if (headings.some((heading) => heading.includes(term))) score += 8;
        score += Math.min(countOccurrences(lowerText, term), 12);
      }
      if (definitionCue && /глоссари|glossary|словар|термин/i.test(`${page.title || ''} ${page.path || ''}`)) score += 60;
      if (score > 0) scored.push({ page, score });
    }

    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, 4);
    const parts = [];
    const sources = [];
    let total = 0;

    for (const { page } of top) {
      const excerpt = makeExcerpt(page.text || '', keys);
      if (!excerpt) continue;
      const url = page.url || `${page.slug}.html`;
      const part = `[${page.title}](${url})\n${excerpt}`;
      if (parts.length && total + part.length > MAX_CONTEXT_CHARS) break;
      parts.push(part);
      total += part.length;
      sources.push({ title: page.title, url });
    }

    return { context: parts.join('\n\n---\n\n'), sources, files };
  }

  function buildSystemPrompt(context, files) {
    const fileList = Array.isArray(files) && files.length
      ? `\n\nФайлы в репозитории:\n${files.slice(0, 100).map((file) => `- ${file}`).join('\n')}${files.length > 100 ? '\n…' : ''}`
      : '';
    const fragments = context ? `\n\nФрагменты из текстовых файлов:\n\n${context}` : '';
    return `${SYSTEM_PROMPT}${fileList}${fragments}`;
  }

  /* ------------------------------------------------------------ DeepSeek */
  function describeError(error) {
    if (!error) return 'Не удалось получить ответ.';
    if (error.status === 401) return 'DeepSeek не принял ключ. Проверьте или замените его в настройках выше.';
    if (error.status === 402) return 'На балансе DeepSeek недостаточно средств.';
    if (error.status === 429) return 'Слишком много запросов. Попробуйте немного позже.';
    if (error.status === 400) return `DeepSeek отклонил запрос: ${error.message}`;
    if (error.name === 'TypeError') return 'Не удалось связаться с DeepSeek. Проверьте интернет.';
    if (error.message) return `Ошибка: ${error.message}`;
    return 'Не удалось получить ответ.';
  }

  async function askDeepSeek(key, messages) {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: MODEL,
        messages,
        temperature: 0.25,
        max_tokens: 2000,
        reasoning_effort: 'low',
        stream: false,
      }),
    });

    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      /* keep data as null */
    }

    if (!response.ok) {
      const message = data && data.error && data.error.message ? data.error.message : `HTTP ${response.status}`;
      const error = new Error(message);
      error.status = response.status;
      throw error;
    }

    const choice = data && data.choices && data.choices[0];
    const content = choice && choice.message && choice.message.content;
    if (!content || !content.trim()) {
      if (choice && choice.finish_reason === 'length') {
        throw new Error('Ответ получился слишком длинным. Попробуйте сформулировать вопрос короче.');
      }
      throw new Error('DeepSeek вернул пустой ответ.');
    }

    const answer = content.trim();
    if (choice.finish_reason === 'length') {
      return `${answer}\n\n…Ответ обрезан по лимиту длины.`;
    }
    return answer;
  }

  function buildApiMessages() {
    let recent = history.slice(-MAX_API_MESSAGES);
    while (recent.length && recent[0].role !== 'user') recent.shift();
    return [
      { role: 'system', content: buildSystemPrompt(pendingContext, pendingFiles) },
      ...recent.map((message) => ({ role: message.role, content: message.content })),
    ];
  }

  /* ------------------------------------------------------------ rendering */
  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderMarkdown(text) {
    if (window.marked && typeof window.marked.parse === 'function') {
      try {
        const html = window.marked.parse(text, { gfm: true, breaks: true });
        if (window.DOMPurify && typeof window.DOMPurify.sanitize === 'function') {
          return window.DOMPurify.sanitize(html, {
            FORBID_TAGS: ['img', 'video', 'audio', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'style', 'link', 'meta', 'script', 'svg', 'math'],
            FORBID_ATTR: ['style'],
          });
        }
      } catch (error) {
        /* fall through */
      }
    }
    return escapeHtml(text).replace(/\n/g, '<br>');
  }

  function createMessageElement(message) {
    const article = document.createElement('div');
    article.className = `message ${message.role}`;
    if (message.error) article.classList.add('error');
    if (message.typing) article.classList.add('typing');

    const content = document.createElement('div');
    content.className = 'message-content';
    if (message.role === 'assistant' && !message.error && !message.typing) {
      content.innerHTML = renderMarkdown(message.content || '');
    } else {
      content.textContent = message.content || '';
    }
    article.appendChild(content);

    if (Array.isArray(message.sources) && message.sources.length) {
      const sources = document.createElement('div');
      sources.className = 'message-sources';
      const label = document.createElement('span');
        label.textContent = 'Релевантные файлы: ';
      sources.appendChild(label);
      message.sources.forEach((source, index) => {
        if (index) sources.appendChild(document.createTextNode(' · '));
        const link = document.createElement('a');
        link.href = source.url;
        link.textContent = source.title;
        sources.appendChild(link);
      });
      article.appendChild(sources);
    }

    return article;
  }

  function scrollToBottom() {
    els.messages.scrollTop = els.messages.scrollHeight;
  }

  function renderConversation() {
    els.messages.innerHTML = '';
    if (!history.length) {
      els.messages.appendChild(createMessageElement({
        role: 'assistant',
        content: 'Здравствуйте! Я AI-помощник по текстам репозитория DeepSeek. Спросите меня о содержимом текстовых файлов — я найду нужные фрагменты и отвечу.',
      }));
      return;
    }
    for (const message of history) els.messages.appendChild(createMessageElement(message));
    scrollToBottom();
  }

  function appendMessage(message) {
    els.messages.appendChild(createMessageElement(message));
    scrollToBottom();
  }

  function showTyping() {
    typingElement = createMessageElement({ role: 'assistant', content: 'Думаю…', typing: true });
    els.messages.appendChild(typingElement);
    scrollToBottom();
  }

  function hideTyping() {
    if (typingElement && typingElement.parentNode) typingElement.parentNode.removeChild(typingElement);
    typingElement = null;
  }

  function autoResizeInput() {
    if (!els.input) return;
    els.input.style.height = 'auto';
    els.input.style.height = `${Math.min(180, Math.max(46, els.input.scrollHeight))}px`;
  }

  /* ------------------------------------------------------------ chat */
  let pendingContext = '';
  let pendingFiles = [];

  async function sendQuestion(rawQuestion) {
    const question = String(rawQuestion || '').trim();
    if (!question || busy) return;

    const key = getKey();
    if (!key) {
      els.keyNote.textContent = 'Сначала подключите ключ DeepSeek.';
      renderKeyState();
      els.keyInput.focus();
      return;
    }

    history.push({ role: 'user', content: question });
    if (history.length > MAX_STORED_MESSAGES) history = history.slice(-MAX_STORED_MESSAGES);
    saveHistory();
    appendMessage({ role: 'user', content: question });
    els.input.value = '';
    autoResizeInput();
    setBusy(true);
    showTyping();

    let sources = [];
    pendingContext = '';
    pendingFiles = [];
    try {
      const index = await loadIndex();
      const result = searchBook(index, question);
      pendingContext = result.context;
      sources = result.sources;
      pendingFiles = result.files || [];
    } catch (error) {
      pendingContext = '';
      pendingFiles = [];
    }

    try {
      const answer = await askDeepSeek(key, buildApiMessages());
      hideTyping();
      const assistantMessage = { role: 'assistant', content: answer, sources };
      history.push(assistantMessage);
      if (history.length > MAX_STORED_MESSAGES) history = history.slice(-MAX_STORED_MESSAGES);
      saveHistory();
      appendMessage(assistantMessage);
    } catch (error) {
      hideTyping();
      appendMessage({ role: 'assistant', content: describeError(error), error: true });
      if (error && error.status === 401) {
        editingKey = true;
        els.keyNote.textContent = 'Ключ не принят. Проверьте его или замените.';
        renderKeyState();
      }
    } finally {
      pendingContext = '';
      pendingFiles = [];
      setBusy(false);
      els.input.focus();
    }
  }

  /* ------------------------------------------------------------ events */
  els.keyForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const raw = els.keyInput.value.trim();
    if (!raw) {
      els.keyNote.textContent = 'Вставьте ключ DeepSeek.';
      els.keyInput.focus();
      return;
    }
    if (!raw.startsWith('sk-') || raw.length < 12) {
      els.keyNote.textContent = 'Похоже, это не ключ DeepSeek. Ключ начинается с sk-.';
      els.keyInput.focus();
      return;
    }
    saveKey(raw);
    els.keyInput.value = '';
    editingKey = false;
    els.keyNote.textContent = 'Ключ сохранён только в этом браузере.';
    renderKeyState();
    els.input.focus();
  });

  els.keyReplace.addEventListener('click', () => {
    editingKey = true;
    els.keyNote.textContent = 'Вставьте новый ключ DeepSeek.';
    renderKeyState();
    els.keyInput.focus();
  });

  els.keyForget.addEventListener('click', () => {
    forgetKey();
    editingKey = false;
    els.keyInput.value = '';
    els.keyNote.textContent = 'Ключ удалён из этого браузера.';
    renderKeyState();
  });

  els.form.addEventListener('submit', (event) => {
    event.preventDefault();
    sendQuestion(els.input.value);
  });

  els.input.addEventListener('input', autoResizeInput);

  els.input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !isTouch) {
      event.preventDefault();
      sendQuestion(els.input.value);
    }
  });

  els.suggestions.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-question]');
    if (!button) return;
    if (!getKey()) {
      els.keyNote.textContent = 'Сначала подключите ключ DeepSeek.';
      renderKeyState();
      els.keyInput.focus();
      return;
    }
    els.input.value = button.dataset.question || '';
    autoResizeInput();
    els.input.focus();
  });

  els.clear.addEventListener('click', () => {
    if (busy) return;
    history = [];
    saveHistory();
    renderConversation();
    els.input.value = '';
    autoResizeInput();
    els.input.focus();
  });

  /* ------------------------------------------------------------ init */
  history = loadHistory();
  applyHashKey();
  renderKeyState();
  renderConversation();
  autoResizeInput();
})();
