/**
 * The game library: every game this device saw through to its end, ticked and
 * handed out as one PGN file.
 *
 * The rows come from storage (src/game/library.js) and nothing else, so what
 * gets exported here never depends on the board still holding that game — the
 * point of the panel is the games that are *not* on the board.
 *
 * Names, results and time controls are PGN notation and stay in the form
 * src/game/pgn.js wrote them; only the captions below are interface text.
 */

import { LEVELS } from '../engine/ai.js';
import {
  clearLibraryEverywhere,
  getLibrarySyncState,
  loadLibrary,
  pendingLibraryCount,
  removeEntry,
  syncFromServer,
} from '../game/library.js';
import { bundleFilename, bundlePgn } from '../game/pgn.js';
import { userText } from '../i18n.js';

const $ = (id) => document.getElementById(id);

/** The four results game/library.js will store, in the words a row uses. */
const RESULT = {
  '1-0': '白胜',
  '0-1': '黑胜',
  '1/2-1/2': '和棋',
  '*': '未分胜负',
};

const pad = (n) => String(n).padStart(2, '0');

/**
 * `11-23 19:40`. No year: these rows tell one game of a session apart from
 * another, and the file that gets written carries the full date.
 */
function finishedAt(at) {
  const date = new Date(at);
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * The clock as minutes plus increment — 5+3, the way the picker writes it,
 * rather than the 300+3 seconds the TimeControl tag inside the file carries.
 */
function controlText(control) {
  if (!control) return '不限时';
  return `${Math.round(control.initial / 60000)}+${Math.round(control.increment / 1000)}`;
}

/** Who the player was up against, as far as a row of six dozen can say it. */
function opponentText(entry) {
  if (entry.mode === 'computer') {
    const label = LEVELS[entry.level]?.label;
    return label ? `电脑（${label}）` : '电脑';
  }
  // 在线和课堂都没有"这台设备上的你"：那两格各有各的名字，存档时就记下了（见 pgnNames）。
  if (entry.mode === 'online' || entry.mode === 'class') return `${entry.white} 对 ${entry.black}`;
  return '讲解两人'; // 同屏那一盘：两个颜色共用一台设备，没有名字可说
}

function fillScore(score, entry) {
  score.append(document.createTextNode(RESULT[entry.result] ?? entry.result));
  score.append(document.createTextNode(' · '));
  if (entry.mode === 'online' || entry.mode === 'class') {
    score.append(userText(entry.white), document.createTextNode(' 对 '), userText(entry.black));
    return;
  }
  score.append(document.createTextNode(opponentText(entry)));
}

function metaLine(entry) {
  return `${finishedAt(entry.at)} · ${entry.sans.length} 步 · ${controlText(entry.control)}`;
}

/**
 * Wire the panel to the board's chrome. It binds its own trigger button, so
 * main.js only has to mount it.
 *
 * @param {{
 *   showToast(text: string): void,
 *   askConfirm(
 *     details: {title: string, sub: string, confirmLabel: string},
 *     onConfirm: () => void,
 *   ): void,
 *   download(name: string, text: string): void, // hands a file to the browser
 *   onOpen?(entry: object, action: 'open'|'review'|'analyze'): boolean|void,
 *   player?(): object|null,
 *   canOpen?(): boolean, // 打开面板前先过账号门禁，拦下时它自己会说话
 * }} deps
 */
export function mountLibrary({ showToast, askConfirm, download, onOpen = () => {}, player = () => null, canOpen = () => true }) {
  const el = {
    trigger: $('library-btn'),
    dialog: $('library-dialog'),
    bar: $('library-bar'),
    selectAll: $('library-select-all'),
    picked: $('library-picked'),
    list: $('library-list'),
    empty: $('library-empty'),
    sync: $('library-sync'),
    syncBtn: $('library-sync-btn'),
    exportBtn: $('library-export-btn'),
    clearBtn: $('library-clear-btn'),
    closeBtn: $('library-close-btn'),
  };

  /** What the list shows, newest first. */
  let entries = [];
  /** The games ticked since the panel last opened. */
  const picked = new Set();

  function paintPicked() {
    el.picked.textContent = picked.size ? `已选 ${picked.size} 局` : '还没勾选';
    el.exportBtn.disabled = picked.size === 0;
    el.selectAll.checked = entries.length > 0 && picked.size === entries.length;
  }

  function paintSync() {
    const pending = pendingLibraryCount();
    const state = getLibrarySyncState();
    if (!player()) el.sync.textContent = '未登录：存档只保存在这台设备。';
    else if (state.code === 'conflict') el.sync.textContent = `有 ${state.conflicts.length} 条存档版本冲突，本地改动已保留，未覆盖服务器。`;
    else if (state.code) el.sync.textContent = '同步未完成，本地改动已保留；可点“立即同步”重试。';
    else if (pending > 0) el.sync.textContent = `有 ${pending} 条改动等待同步。`;
    else el.sync.textContent = '已与服务器同步。';
  }

  function actionButton(entry, action, label) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-ghost library-row-action';
    button.dataset.id = entry.id;
    button.dataset.action = action;
    button.textContent = label;
    return button;
  }

  function row(entry) {
    const li = document.createElement('li');
    li.className = 'library-row';

    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    // The delegated listener needs the id, and the label's own text is what
    // this checkbox is named by.
    box.dataset.id = entry.id;
    box.checked = picked.has(entry.id);

    const text = document.createElement('span');
    text.className = 'library-row-text';
    const score = document.createElement('span');
    score.className = 'library-score';
    fillScore(score, entry);
    const meta = document.createElement('span');
    meta.className = 'library-meta';
    meta.textContent = metaLine(entry);

    text.append(score, meta);
    label.append(box, text);
    const actions = document.createElement('div');
    actions.className = 'library-row-actions';
    actions.append(
      actionButton(entry, 'open', '打开'),
      actionButton(entry, 'review', '重新复盘'),
      actionButton(entry, 'analyze', '重新分析'),
      actionButton(entry, 'delete', '删除'),
    );
    li.append(label, actions);
    return li;
  }

  function render() {
    entries = loadLibrary();
    // A 清空, or a game that fell off the end of the list, must not leave a
    // tick on a row that is no longer there.
    const kept = new Set(entries.map((entry) => entry.id));
    for (const id of picked) if (!kept.has(id)) picked.delete(id);

    el.list.replaceChildren(...entries.map(row));
    el.bar.classList.toggle('hidden', entries.length === 0);
    el.list.classList.toggle('hidden', entries.length === 0);
    el.empty.classList.toggle('hidden', entries.length !== 0);
    paintPicked();
    paintSync();
  }

  /** @returns {object[]} the ticked games, oldest first, as PGN wants them */
  function pickedGames() {
    // The list runs newest first, but a file of games reads the way the
    // session went, so the bundle is written in the order they were played.
    return entries
      .filter((entry) => picked.has(entry.id))
      .reverse()
      .map((entry) => ({
        sans: entry.sans,
        result: entry.result,
        white: entry.white,
        black: entry.black,
        date: new Date(entry.at),
        control: entry.control,
        termination: entry.termination,
        startFen: entry.startFen,
        variations: entry.variations,
        review: entry.review,
      }));
  }

  function exportPicked() {
    const games = pickedGames();
    if (games.length === 0) return;
    const now = new Date();
    download(bundleFilename(now, games.length), bundlePgn(games));
    showToast(`已导出 ${games.length} 局棋谱。`);
  }

  el.trigger.addEventListener('click', () => {
    // 棋谱库是账号的东西：拦下来那一步由调用方说清为什么、把人送去哪儿。
    if (!canOpen()) return;
    render();
    el.dialog.showModal();
    (entries.length ? el.selectAll : el.closeBtn).focus();
  });

  // One listener for the whole list: the rows are rebuilt every time the panel
  // opens, and a listener each would have to be added and thrown away with them.
  el.list.addEventListener('change', (e) => {
    const box = e.target;
    const id = box?.dataset?.id;
    if (!id) return;
    if (box.checked) picked.add(id);
    else picked.delete(id);
    paintPicked();
  });

  el.list.addEventListener('click', (e) => {
    const button = e.target;
    const id = button?.dataset?.id;
    const action = button?.dataset?.action;
    const entry = entries.find((item) => item.id === id);
    if (!entry || !action) return;
    if (action === 'delete') {
      askConfirm(
        { title: '删除这条棋谱？', sub: '删除后会同步到其他设备。想保留请先导出。', confirmLabel: '删除' },
        async () => {
          button.disabled = true;
          const ok = await removeEntry(id);
          picked.delete(id);
          render();
          showToast(ok ? '棋谱已删除。' : '本机已删除，服务器删除失败；会在下次同步时重试。');
        },
      );
      return;
    }
    if (onOpen(entry, action) !== false) el.dialog.close();
  });

  // Ticking 全选 rebuilds the rows rather than touching sixty checkboxes: the
  // rows come from the same render() a tick would have produced anyway.
  el.selectAll.addEventListener('change', () => {
    picked.clear();
    if (el.selectAll.checked) {
      for (const entry of entries) picked.add(entry.id);
    }
    render();
    el.selectAll.focus();
  });

  el.exportBtn.addEventListener('click', exportPicked);
  el.closeBtn.addEventListener('click', () => el.dialog.close());
  el.syncBtn.addEventListener('click', async () => {
    if (!player()) {
      showToast('登录后才能跨设备同步棋谱。');
      return;
    }
    el.syncBtn.disabled = true;
    el.sync.textContent = '正在同步…';
    await syncFromServer();
    el.syncBtn.disabled = false;
    render();
    const state = getLibrarySyncState();
    showToast(state.code === 'conflict'
      ? '同步完成，但有版本冲突；本地改动已保留。'
      : state.code
        ? '同步未完成，本地改动已保留。'
        : '棋谱库已同步。');
  });

  el.clearBtn.addEventListener('click', () => {
    askConfirm(
      {
        title: '清空棋谱库？',
        sub: `这 ${entries.length} 局会从这台设备和服务器删掉。想留着的棋谱先导出。`,
        confirmLabel: '清空',
      },
      () => {
        const task = clearLibraryEverywhere();
        picked.clear();
        render();
        showToast('正在清空棋谱库…');
        void task.then((ok) => {
          render();
          showToast(ok ? '棋谱库已清空。' : '本机已清空，服务器清空失败；会在下次同步时重试。');
        });
      },
    );
  });

  return {
    refresh() {
      entries = [];
      picked.clear();
      render();
    },
  };
}
