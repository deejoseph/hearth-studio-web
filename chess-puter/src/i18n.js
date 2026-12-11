import core from './i18n/dict-core.json';
import learnTactics from './i18n/dict-learn-tactics.json';
import accountReview from './i18n/dict-account-review.json';
import coach from './i18n/dict-coach.json';
import misc from './i18n/dict-misc.json';
import stats from './i18n/dict-stats.json';

const STORAGE_KEY = 'chess-language';
const CHINESE = /[\u2018-\u201d\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/;
const DICTIONARY = { ...learnTactics, ...coach, ...misc, ...stats, ...accountReview, ...core };
const NORMALIZED_DICTIONARY = Object.fromEntries(
  Object.entries(DICTIONARY)
    .filter(([source]) => source === source.trim())
    .map(([source, target]) => [normalizeSpaces(source), target]),
);
const PHRASES = Object.entries(DICTIONARY)
  .filter(([source, target]) => CHINESE.test(source) && typeof target === 'string' && target && target !== source)
  .sort((a, b) => b[0].length - a[0].length);
const TEXT_ATTRIBUTES = ['title', 'placeholder', 'aria-label', 'aria-valuetext', 'alt'];
const META_CONTENT = 'meta[name="description"], meta[property^="og:"], meta[name^="twitter:"]';
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE']);
const originalText = new WeakMap();
const originalAttributes = new WeakMap();
let language = detectLanguage();

export function detectLanguage() {
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch {
    // Storage can be disabled; the browser language is still a useful default.
  }
  const browserLanguage = globalThis.navigator?.language ?? globalThis.navigator?.languages?.[0] ?? '';
  return /^en\b/i.test(browserLanguage) ? 'en' : 'zh';
}

export function getLanguage() {
  return language;
}

export function setUserText(element, value) {
  element.setAttribute('data-i18n-skip', '');
  element.textContent = value ?? '';
  return element;
}

export function userText(value) {
  const span = document.createElement('span');
  return setUserText(span, value);
}

export function fillText(element, value) {
  if (typeof Node !== 'undefined' && value instanceof Node) element.replaceChildren(value);
  else element.textContent = value ?? '';
  return element;
}

export function translateUserText(template, values = []) {
  const protectedValues = values.filter((value) => String(value ?? '').length > 0);
  const tokens = protectedValues.map((value, index) => `\uE000${index}\uE001`);
  let masked = String(template ?? '');
  protectedValues.forEach((value, index) => {
    masked = masked.split(String(value)).join(tokens[index]);
  });
  let translated = translateText(masked);
  protectedValues.forEach((value, index) => {
    translated = translated.split(tokens[index]).join(String(value));
  });
  return translated;
}

function normalizeSpaces(value) {
  return value.replace(/\s+/g, ' ').replace(/([\u3400-\u9fff]) +(?=[\u3400-\u9fff])/g, '$1');
}

function countLabel(count, singular, plural = `${singular}s`) {
  const total = Number(count);
  return `${count} ${total === 1 ? singular : plural}`;
}

export function translateText(value) {
  const source = String(value ?? '');
  if (language !== 'en' || !CHINESE.test(source)) return source;
  const exact = DICTIONARY[source];
  if (exact) return exact;

  const leading = source.match(/^\s*/)?.[0] ?? '';
  const trailing = source.match(/\s*$/)?.[0] ?? '';
  const body = source.slice(leading.length, source.length - trailing.length);
  const exactBody = DICTIONARY[body];
  if (exactBody) return leading + exactBody + trailing;

  const normalized = normalizeSpaces(body);
  const exactNormalized = NORMALIZED_DICTIONARY[normalized];
  if (exactNormalized) return leading + exactNormalized + trailing;

  const rendered = renderPattern(normalized);
  if (rendered !== null) return leading + rendered + trailing;

  let output = normalized;
  for (const [chinese, english] of PHRASES) {
    if (output.includes(chinese)) output = output.split(chinese).join(english);
  }
  return leading + output + trailing;
}

function renderPattern(source) {
  let match = source.match(/^(\d+)\s*小时\s*(\d+)\s*分钟$/);
  if (match) return `${match[1]} h ${match[2]} min`;

  match = source.match(/^(\d+)\s*分钟\s*(\d+)\s*秒$/);
  if (match) return `${match[1]} min ${match[2]} s`;

  match = source.match(/^(\d+)\s*秒$/);
  if (match) return `${match[1]} s`;

  match = source.match(/^已选\s*(\d+)\s*局$/);
  if (match) return countLabel(match[1], 'game') + ' selected';

  match = source.match(/^已导出\s*(\d+)\s*局棋谱。$/);
  if (match) return `Exported ${countLabel(match[1], 'game score')}.`;

  match = source.match(/^有\s*(\d+)\s*条存档版本冲突/);
  if (match) return `${countLabel(match[1], 'game version conflict')}. Local changes are preserved and the server has not been overwritten.`;

  match = source.match(/^有\s*(\d+)\s*条改动等待同步。$/);
  if (match) return `${countLabel(match[1], 'pending change')} waiting to sync.`;

  match = source.match(/^这\s*(\d+)\s*局会从这台设备和服务器删掉。/);
  if (match) return `${countLabel(match[1], 'game')} will be deleted from this device and the server. Export any games you want to keep first.`;

  // 上传棋谱（见 ui/libraryImport.js）：额度账逐行翻译，所以这里都按单行匹配。
  match = source.match(/^正在读取「(.+)」…$/);
  if (match) return `Reading “${match[1]}”…`;

  match = source.match(/^正在验收\s*(\d+)\s*局\s*——\s*服务端要逐局重放走法，几十局可能要快一分钟。$/);
  if (match) return `Checking ${countLabel(match[1], 'game')} — the server replays every move, so a big file can take up to a minute.`;

  match = source.match(/^整份文件没有导入\s*——\s*有\s*(\d+)\s*处读不通，缺了走法的棋不能存：$/);
  if (match) return `Nothing was imported — ${countLabel(match[1], 'spot')} could not be read; a game with missing moves cannot be stored:`;

  match = source.match(/^文件里有\s*(\d+)\s*局；一次最多传\s*(\d+)\s*局，请先把文件拆小。$/);
  if (match) return `The file has ${countLabel(match[1], 'game')}; at most ${match[2]} can be imported at once. Split the file first.`;

  match = source.match(/^棋谱库现在\s*(\d+)\s*\/\s*(\d+)\s*局；这批\s*(\d+)\s*局(?:（其中\s*(\d+)\s*局已经在库里）)?。$/);
  if (match) {
    const already = match[4] ? ` (${match[4]} already in the library)` : '';
    return `The library holds ${match[1]}/${match[2]} games; this file has ${match[3]}${already}.`;
  }

  match = source.match(/^这次会进库\s*(\d+)\s*局。$/);
  if (match) return `${countLabel(match[1], 'game')} will be added.`;

  match = source.match(/^会挤掉最旧的\s*(\d+)\s*局（它们的复盘和分析也一起删）：$/);
  if (match) return `The oldest ${countLabel(match[1], 'game')} will be pushed out (their reviews and analyses go too):`;

  match = source.match(/^还有\s*(\d+)\s*局放不进去\s*——\s*库满了，这次不会传：$/);
  if (match) return `${countLabel(match[1], 'game')} do not fit — the library is full, so they will not be imported this time:`;

  match = source.match(/^我知道这次有\s*(\d+)\s*局不会进库，仍然导入其余\s*(\d+)\s*局。$/);
  if (match) return `I understand ${countLabel(match[1], 'game')} will not be added; import the other ${match[2]}.`;

  match = source.match(/^导入\s*(\d+)\s*局$/);
  if (match) return `Import ${countLabel(match[1], 'game')}`;

  match = source.match(/^上次导入的\s*(\d+)\s*局会从这台设备和服务器删掉；本机自己下的棋不受影响。$/);
  if (match) return `The ${countLabel(match[1], 'game')} from the last import will be deleted from this device and the server; games played here are unaffected.`;

  match = source.match(/^已撤销，删掉\s*(\d+)\s*局。$/);
  if (match) return `Undone — removed ${countLabel(match[1], 'game')}.`;

  match = source.match(/^写入\s*(\d+)\s*局$/);
  if (match) return `added ${match[1]}`;

  match = source.match(/^(\d+)\s*局本来就在$/);
  if (match) return `${match[1]} already in the library`;

  match = source.match(/^挤掉\s*(\d+)\s*局旧棋谱$/);
  if (match) return `pushed out ${match[1]} old ${match[1] === '1' ? 'game' : 'games'}`;

  match = source.match(/^(\d+)\s*局没放进去$/);
  if (match) return `${match[1]} left out`;

  // 【AI军师】里带数字的话（见 ui/statsPanel.js）。
  match = source.match(/^每条开局线要满\s*(\d+)\s*盘才列出来。$/);
  if (match) return `Each opening line needs ${countLabel(match[1], 'game')} before it is listed.`;

  // 时限切片里折出去的尾巴：其他 N 种。
  match = source.match(/^其他\s*(\d+)\s*种$/);
  if (match) return countLabel(match[1], 'other time control');

  // 对手等级分那三行行尾的盘数：N 盘（见 ui/statsPanel.js）。
  match = source.match(/^(\d+)\s*盘$/);
  if (match) return countLabel(match[1], 'game');

  // 上传棋谱的批量分析（见 ui/statsPanel.js）：交底、按钮和逐局进度。
  match = source.match(/^棋谱库里还有\s*(\d+)\s*局上传的棋谱没分析过，整批算完大约要\s*(\d+)\s*分钟。$/);
  if (match) {
    return `The library still has ${countLabel(match[1], 'imported game')} without analysis; the whole batch takes about ${match[2]} min.`;
  }

  match = source.match(/^批量分析这\s*(\d+)\s*局$/);
  if (match) return match[1] === '1' ? 'Analyze this game' : `Analyze these ${match[1]} games`;

  match = source.match(/^正在分析第\s*(\d+)\s*\/\s*(\d+)\s*局：$/);
  if (match) return `Analyzing game ${match[1]} of ${match[2]}:`;

  match = source.match(/^第\s*(\d+)\s*\/\s*(\d+)\s*手\s*·\s*已用\s*(\d+)\s*分钟$/);
  if (match) return `Move ${match[1]} of ${match[2]} · ${match[3]} min elapsed`;

  match = source.match(/^第\s*(\d+)\s*\/\s*(\d+)\s*手$/);
  if (match) return `Move ${match[1]} of ${match[2]}`;

  // 批量分析的收尾话（见 main.js 的 runBatchAnalysis）。
  match = source.match(/^已停下：算完\s*(\d+)\s*局，剩下的再点一次接着算。$/);
  if (match) return `Stopped: ${countLabel(match[1], 'game')} completed; click again to continue with the rest.`;

  match = source.match(/^批量分析结束：(\d+)\s*局算完，(\d+)\s*局没算成，已跳过。$/);
  if (match) {
    return `Batch analysis finished: ${countLabel(match[1], 'game')} completed, ${countLabel(match[2], 'game')} failed and skipped.`;
  }

  match = source.match(/^批量分析结束：(\d+)\s*局算完。$/);
  if (match) return `Batch analysis finished: ${countLabel(match[1], 'game')} completed.`;

  // 战术资料库的两行说明（见 ui/tacticsLibrary.js）：存盘摘要与列表行。
  // 开局名可能在开头（列表行，后面还跟着时间）也可能在结尾（存盘摘要），
  // 中间是「主线 N 手 [· 支线 M 条]」或一整块没有主线的局面。
  match = source.match(/^(?:(.+?)\s*·\s*)?(主线\s*(\d+)\s*手(?:\s*·\s*支线\s*(\d+)\s*条)?|一个局面，没有主线走法|单个局面)(?:\s*·\s*(.+))?$/);
  if (match) {
    let core;
    if (match[2] === '一个局面，没有主线走法') {
      core = 'A single position with no main-line moves';
    } else if (match[2] === '单个局面') {
      core = 'Single position';
    } else {
      core = `Main line ${countLabel(match[3], 'move')}`;
      if (match[4]) core += ` · ${countLabel(match[4], 'variation')}`;
    }
    const head = match[1] ? `${translateText(match[1])} · ` : '';
    const tail = match[5] ? ` · ${translateText(match[5])}` : '';
    return head + core + tail;
  }

  match = source.match(/^第\s*(\d+)\s*\/\s*(\d+)\s*节$/);
  if (match) return `Lesson ${match[1]} / ${match[2]}`;

  match = source.match(/^练习\s*(\d+)\s*\/\s*(\d+)$/);
  if (match) return `Practice ${match[1]} / ${match[2]}`;

  match = source.match(/^第\s*(\d+)\s*回合$/);
  if (match) return `Move ${match[1]}`;

  match = source.match(/^第\s*(\d+)\s*题$/);
  if (match) return `Puzzle ${match[1]}`;

  match = source.match(/^第\s*(\d+)\s*\/\s*(\d+)\s*题$/);
  if (match) return `Puzzle ${match[1]} / ${match[2]}`;

  match = source.match(/^完成情况\s*·\s*第\s*(\d+)\s*题$/);
  if (match) return `Progress · Puzzle ${match[1]}`;

  match = source.match(/^未完成学生\s*[（(](\d+)[）)]$/);
  if (match) return `Incomplete students (${match[1]})`;

  match = source.match(/^全部学生\s*[（(](\d+)[）)]$/);
  if (match) return `All students (${match[1]})`;

  match = source.match(/^第\s*(\d+)\s*步\s*·\s*(\d+)\s*次$/);
  if (match) return `Step ${match[1]} · ${countLabel(match[2], 'time')}`;

  match = source.match(/^(\d+)\s*\/\s*(\d+)\s*人$/);
  if (match) return `${match[1]} / ${match[2]} students`;

  match = source.match(/^(\d+)\s*\/\s*(\d+)\s*题$/);
  if (match) return `${match[1]} / ${match[2]} problems`;

  match = source.match(/^本次作业\s*(\d+)\s*题\s*·\s*重新布置会开始一份新记录$/);
  if (match) return `${countLabel(match[1], 'problem')} in this assignment · assigning again starts a new record`;

  match = source.match(/^本次作业\s*(\d+)\s*题\s*·\s*你已完成\s*(\d+)\s*题$/);
  if (match) return `${countLabel(match[1], 'problem')} in this assignment · you completed ${match[2]}`;

  match = source.match(/^答案：(.+)$/);
  if (match) return `Solution: ${match[1]}`;

  match = source.match(/^(\d+)\s*\/\s*(\d+)\s*道$/);
  if (match) return `${match[1]} / ${match[2]}`;

  match = source.match(/^复习完成\s*·\s*共\s*(\d+)\s*题$/);
  if (match) return `Review complete · ${countLabel(match[1], 'problem')}`;

  match = source.match(/^复习\s*(\d+)\s*\/\s*(\d+)\s*·\s*剩\s*(\d+)\s*题$/);
  if (match) return `Review ${match[1]} / ${match[2]} · ${countLabel(match[3], 'problem')} remaining`;

  match = source.match(/^当前\s*(\d+)\s*题\s*·\s*已解决\s*(\d+)\s*·\s*错题\s*(\d+)\s*·\s*收藏\s*(\d+)\s*·\s*评级\s*(\d+)$/);
  if (match) {
    return `Current: ${countLabel(match[1], 'problem')} · solved ${match[2]} · mistakes ${match[3]} · favorites ${match[4]} · rating ${match[5]}`;
  }

  match = source.match(/^成功导入\s*(\d+)\s*道题，打开练习即可开始解题。$/);
  if (match) return `Successfully imported ${countLabel(match[1], 'problem')}. Open Practice to start solving.`;

  match = source.match(/^新增\s*(\d+)\s*道\s*·\s*重复\s*(\d+)\s*道\s*·\s*坏题\s*(\d+)\s*道(?:。([\s\S]*))?$/);
  if (match) {
    return `Added ${countLabel(match[1], 'problem')} · ${countLabel(match[2], 'duplicate')} · ${countLabel(match[3], 'invalid problem')}${match[4] ? `. ${translateText(match[4])}` : ''}`;
  }

  match = source.match(/^已读取\s*(\d+)\s*个残局，请为每个局面补上\s*solution\s*正确走法。(?:；([\s\S]*))?$/);
  if (match) {
    return `Read ${countLabel(match[1], 'endgame position')}. Add the correct solution moves for each position.${match[2] ? `; ${translateText(match[2])}` : ''}`;
  }

  match = source.match(/^第\s*(\d+)\s*(段|行)：([\s\S]*)$/);
  if (match) return `${match[2] === '段' ? 'Block' : 'Row'} ${match[1]}: ${translateText(match[3])}`;

  match = source.match(/^第\s*(\d+)\s*局(?:第\s*(\d+)\s*条线)?：([\s\S]*)$/);
  if (match) return `Game ${match[1]}${match[2] ? `, line ${match[2]}` : ''}: ${translateText(match[3])}`;

  match = source.match(/^共\s*(\d+)\s*条记录。$/);
  if (match) return `Total ${countLabel(match[1], 'record')}.`;

  match = source.match(/^剩\s*(\d+)\s*道$/);
  if (match) return `${match[1]} remaining`;

  match = source.match(/^已换成(.+)视角。$/);
  if (match) return `Switched to the ${translateText(match[1])} view.`;

  match = source.match(/^执(.+)$/);
  if (match) return `Playing ${translateText(match[1])}`;

  match = source.match(/^(.+)的时间快用完了\s*——\s*还剩(.+)。$/);
  if (match) return `${translateText(match[1])} is almost out of time — ${match[2]} remaining.`;

  match = source.match(/^回看中\s*——\s*(.+)走了\s*(.+)。$/);
  if (match) return `Reviewing — ${translateText(match[1])} played ${match[2]}.`;

  match = source.match(/^已算到第\s*(.+?)\s*层$/);
  if (match) return `Searched to depth ${match[1]}`;

  match = source.match(/^正在下载引擎\s*(\d+)%$/);
  if (match) return `Downloading engine ${match[1]}%`;

  match = source.match(/^本节\s*(\d+)\s*题/);
  if (match) return `Practice ${match[1]} puzzles`;

  match = source.match(/^确定删除题目集「(.+)」？$/);
  if (match) return `Delete the puzzle set “${match[1]}”?`;

  match = source.match(/^已另存为「(.+)」$/);
  if (match) return `Saved a copy as “${match[1]}”`;

  match = source.match(/^分享题单\s*·\s*(\d+)\s*题\s*·\s*含答案$/);
  if (match) return `Shared problem set · ${countLabel(match[1], 'problem')} · solutions included`;

  match = source.match(/^练习这些错着\s*\((\d+)\)$/);
  if (match) return `Practice these mistakes (${match[1]})`;

  match = source.match(/^复盘错题(?:\s*·\s*(.+))?$/);
  if (match) return match[1] ? `Review mistake · ${match[1]}` : 'Review mistake';

  match = source.match(/^(错着|漏着|不精确)\s*·\s*(.+)$/);
  if (match) return `${translateText(match[1])} · ${match[2]}`;

  match = source.match(/^你走了\s*(.+)，找到更好的走法。$/);
  if (match) return `You played ${match[1]}. Find a better move.`;

  match = source.match(/^本次\s*(\d+)\s*题\s*·\s*找到比原走法更好的走法$/);
  if (match) return `${match[1]} problems from this review · find a better move than the one played`;

  match = source.match(/^(.*?)（(\d{4}-\d{2}-\d{2}) 填的）$/);
  if (match) return `${translateText(match[1])} (${match[2]} filled in)`;

  return null;
}

function setTextNode(node) {
  const current = node.nodeValue ?? '';
  let entry = originalText.get(node);
  if (!entry) {
    entry = { source: current, rendered: current };
    originalText.set(node, entry);
  } else if (current !== entry.source && current !== entry.rendered) {
    entry = { source: current, rendered: current };
    originalText.set(node, entry);
  }
  const translated = translateText(entry.source);
  entry.rendered = translated;
  if (current !== translated) node.nodeValue = translated;
}

function setAttribute(element, name) {
  if (SKIP_TAGS.has(element.tagName) || element.hasAttribute('data-i18n-skip')) return;
  const current = element.getAttribute(name);
  if (current === null) return;
  let saved = originalAttributes.get(element);
  if (!saved) {
    saved = new Map();
    originalAttributes.set(element, saved);
  }
  let entry = saved.get(name);
  if (!entry) {
    entry = { source: current, rendered: current };
    saved.set(name, entry);
  } else if (current !== entry.source && current !== entry.rendered) {
    entry = { source: current, rendered: current };
    saved.set(name, entry);
  }
  const translated = translateText(entry.source);
  entry.rendered = translated;
  if (current !== translated) element.setAttribute(name, translated);
}

function isSkippedText(node) {
  const parent = node.parentElement;
  return Boolean(parent && (SKIP_TAGS.has(parent.tagName) || parent.closest('[data-i18n-skip]')));
}

function translateElement(element) {
  if (element.nodeType === Node.TEXT_NODE) {
    if (!isSkippedText(element)) setTextNode(element);
    return;
  }
  if (element.nodeType !== Node.ELEMENT_NODE) return;
  if (SKIP_TAGS.has(element.tagName) || element.hasAttribute('data-i18n-skip')) return;
  for (const attribute of TEXT_ATTRIBUTES) setAttribute(element, attribute);
  if (element.matches(META_CONTENT)) setAttribute(element, 'content');
  for (const child of element.childNodes) translateElement(child);
}

function paintLanguageButton() {
  const button = document.getElementById('language-toggle');
  if (!button) return;
  const english = language === 'zh';
  button.textContent = english ? 'English' : '中文';
  button.setAttribute('aria-label', english ? 'Switch to English' : '切换到中文');
  button.setAttribute('title', english ? 'Switch to English' : '切换到中文');
}

export function setLanguage(next, { persist = true } = {}) {
  language = next === 'en' ? 'en' : 'zh';
  if (persist) {
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, language);
    } catch {
      // The selection still works for this page when storage is unavailable.
    }
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
    translateElement(document.documentElement);
    paintLanguageButton();
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('chess-language-change', { detail: { language } }));
  }
  return language;
}

export function toggleLanguage() {
  return setLanguage(language === 'zh' ? 'en' : 'zh');
}

export function initI18n() {
  setLanguage(language, { persist: false });
  const button = document.getElementById('language-toggle');
  button?.addEventListener('click', toggleLanguage);
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'characterData') {
        if (!isSkippedText(record.target)) setTextNode(record.target);
      } else if (record.type === 'attributes') {
        setAttribute(record.target, record.attributeName);
      } else {
        for (const node of record.addedNodes) translateElement(node);
      }
    }
  });
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...TEXT_ATTRIBUTES, 'content'],
  });
  return { observer, setLanguage, toggleLanguage };
}
