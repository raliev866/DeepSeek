/**
 * Model-facing tool: ask the AI assistant for the text files in the repository
 * from any DeepSeek Harness session.
 *
 * The tool retrieves relevant fragments from the repository's published AI index,
 * asks the configured DeepSeek provider for an answer, and returns the answer
 * together with the source files.
 */

const INDEX_URL = 'https://raliev866.github.io/DeepSeek/assets/ai-index.json';
const MAX_CONTEXT_CHARS = 7000;
const INDEX_TTL_MS = 10 * 60 * 1000;

const SYSTEM_PROMPT = `Ты — AI-помощник по текстовым файлам репозитория DeepSeek.
Отвечай на русском языке, по делу, без лишних вступлений. Если ниже приведены фрагменты текстовых файлов, опирайся прежде всего на них. Если в них нет ответа, скажи об этом прямо; можно дать общий ответ, но пометь, что он не из файлов. Не выдумывай цитаты и имена файлов. Не используй HTML и LaTeX; можно использовать Markdown. При вопросах о здоровье не ставь диагнозы и не назначай лечение — рекомендуй обратиться к врачу.`;

const STOP_WORDS = new Set((
  'и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по только ее мне было вот от меня еще нет о из ему теперь когда даже ну вдруг ли если уже или ни быть был него до вас нибудь опять уж вам ведь там потом себя ничего ей может они тут где есть надо ней для мы тебя их чем была сам чтоб без будто чего раз тоже себе под будет ж тогда кто этот того потому этого какой совсем ним здесь этом один почти мой тем чтобы нее сейчас были куда зачем всех никогда можно при наконец два об другой хоть после над больше тот через эти нас про всего них какая много разве сказал три эту моя впрочем хорошо свою этой перед иногда лучше чуть том нельзя такой им более всегда конечно всю между это такое такая такие каждый каждая каждое каждые любой любая любое любые другой другая другое другие сам сама само сами самый самая самое самые сколько почему зачем откуда куда когда где кто чем кого кому чего чему чём этот эта эти этого этой этом эту этих тот та те того той том ту тех '
  + 'the and or of to in on for with from by at as is are was were be been being this that these those it its an if then than there here what which who whom whose when where why how can could should would will may might must do does did done have has had having not no nor but so too very just more most some any each other such only also into about over under again further once'
).split(/\s+/).filter(Boolean));

let indexCache = null;
let indexCachedAt = 0;
let indexPromise = null;

export const name = 'book-ai';
export const inject = ['tools', 'llm'];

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

function loadIndex(signal) {
  if (indexCache && Date.now() - indexCachedAt < INDEX_TTL_MS) return Promise.resolve(indexCache);
  if (!indexPromise) {
    indexPromise = fetch(INDEX_URL, { signal })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then((data) => {
        indexCache = data;
        indexCachedAt = Date.now();
        return data;
      })
      .finally(() => {
        indexPromise = null;
      });
  }
  return indexPromise;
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

export function apply(ctx, config = {}) {
  const provider = (config && typeof config.provider === 'string' && config.provider.trim()) || 'deepseek-official';
  const model = (config && typeof config.model === 'string' && config.model.trim()) || 'deepseek-flash';

  ctx.tools.register({
    name: 'ask_book_ai',
    host: 'independent',
    timeoutMs: 120000,
    description: 'Ask the AI assistant for the text files in the repository DeepSeek a question. '
      + 'The assistant searches all text files in the repository, asks the configured DeepSeek model, and returns a Russian answer with the relevant files. '
      + 'Use it when the user asks about the contents of the repository\'s text files.',
    parameters: {
      type: 'object',
      properties: {
        question: {
          type: 'string',
          description: 'A question about the repository\'s text files, preferably in Russian.',
        },
      },
      required: ['question'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'AI-помощник по текстам',
      kind: 'search',
      rawInput: args,
    }),
    async execute(args, exec) {
      const question = args && typeof args === 'object' && typeof args.question === 'string'
        ? args.question.trim()
        : '';
      if (!question) throw new Error('question is required');

      let context = '';
      let sources = [];
      let files = [];
      try {
        const index = await loadIndex(exec.signal);
        const result = searchBook(index, question);
        context = result.context;
        sources = result.sources;
        files = result.files || [];
      } catch (error) {
        context = '';
        sources = [];
        files = [];
      }

      const system = buildSystemPrompt(context, files);
      const messages = [{ role: 'user', content: [{ type: 'text', text: question }] }];
      const options = {
        provider,
        model,
        system,
        messages,
        temperature: 0.2,
        maxTokens: 2000,
        ...(exec.signal ? { signal: exec.signal } : {}),
      };

      let text = '';
      let failure = null;
      for await (const chunk of ctx.llm.stream(options)) {
        if (chunk.type === 'text-delta') {
          text += chunk.text;
        } else if (chunk.type === 'finish') {
          if (chunk.reason.kind === 'error') failure = chunk.reason.failure;
          else if (chunk.reason.kind === 'aborted') throw new Error('Repository AI request was aborted');
        }
      }

      if (failure) throw new Error(failure.message || 'DeepSeek request failed');
      if (!text.trim()) throw new Error('Repository AI returned an empty answer');

      let answer = text.trim();
      if (sources.length) {
        answer += `\n\nИсточники: ${sources.map((source) => `[${source.title}](${source.url})`).join('; ')}`;
      }
      return answer;
    },
  });
}
