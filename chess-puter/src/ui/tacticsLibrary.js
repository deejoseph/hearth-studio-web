/**
 * 战术资料库：棋盘上的【存战术】按钮 + 【AI军师】里的那一块列表。
 *
 * 它和棋谱库是两本账：棋谱库存真打过的对局，喂给统计；这里收的是「想练成
 * 什么样」—— 从导入的局面或一盘棋里试出来的主线加支线，是目标，不是成绩。
 * 所以这里的任何一条都不会出现在战绩、准确率那些数字里。
 *
 * 接口全在 v1/chess_tactics_*.php，全部要登录；条数上限由服务端判，这里只
 * 把原因说给人听（code → 句子见 net/auth.js 的 problemText）。
 */

import { problemText } from '../net/auth.js';
import { deleteTactic, getTactic, listTactics, saveTactic } from '../net/tacticsLibrary.js';
import { setUserText } from '../i18n.js';

const $ = (id) => document.getElementById(id);

// 服务端是这两把尺子的主人（chess_tactics_core.php）；这里只为在发出请求前
// 就能说清楚哪里不对，不靠服务器绕一圈才报错。
const TITLE_MAX = 80;
const NOTE_MAX = 1000;

const pad = (n) => String(n).padStart(2, '0');

/** `12-07 21:04`。跨设备的列表，年份写在标题之外也没人需要。 */
export function tacticStamp(at) {
  const date = new Date(at);
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 存盘对话框顶上那一行：这次要存的是什么。 */
export function tacticDraftSummary(draft) {
  const parts = [];
  if (draft.kind === 'position') {
    parts.push('一个局面，没有主线走法');
  } else {
    parts.push(`主线 ${draft.sans.length} 手`);
    const branches = draft.variations?.length ? countBranches(draft.variations) : 0;
    if (branches) parts.push(`支线 ${branches} 条`);
  }
  if (draft.opening?.name) parts.push(draft.opening.name);
  return parts.join(' · ');
}

/** 列表一行里的那串说明。数字都是服务端数好的。 */
export function tacticRowMeta(item) {
  const parts = [];
  if (item.opening?.name) {
    parts.push(item.opening.eco ? `${item.opening.eco} ${item.opening.name}` : item.opening.name);
  }
  parts.push(item.kind === 'position' ? '单个局面' : `主线 ${item.plyCount} 手`);
  if (item.branchCount > 0) parts.push(`支线 ${item.branchCount} 条`);
  parts.push(tacticStamp(item.addedAt));
  return parts.join(' · ');
}

function countBranches(branches) {
  let total = 0;
  for (const branch of branches) {
    total += 1 + countBranches(branch.children ?? []);
  }
  return total;
}

/**
 * @param {{
 *   showToast(text: string): void,
 *   askConfirm(
 *     details: {title: string, sub: string, confirmLabel: string},
 *     onConfirm: () => void,
 *   ): void,
 *   snapshot?(): object|null,  // 棋盘上可存的东西；null = 现在没什么可存
 *   canSave?(): boolean,       // 账号门禁，拦下时它自己会说话
 *   onOpen?(item: object): boolean|void, // 打开一条资料回到棋盘
 *   player?(): object|null,
 *   fetchImpl?: typeof fetch,
 * }} deps
 */
export function mountTacticsLibrary({
  showToast,
  askConfirm,
  snapshot = () => null,
  canSave = () => true,
  onOpen = () => {},
  player = () => null,
  fetchImpl,
} = {}) {
  const el = {
    saveBtn: $('tactic-save-btn'),
    dialog: $('tactic-save-dialog'),
    summary: $('tactic-save-summary'),
    name: $('tactic-save-name'),
    note: $('tactic-save-note'),
    error: $('tactic-save-error'),
    confirm: $('tactic-save-confirm'),
    cancel: $('tactic-save-cancel'),
    statsDialog: $('stats-dialog'),
    block: $('tactics-lib'),
    status: $('tactics-lib-status'),
    list: $('tactics-lib-list'),
    empty: $('tactics-lib-empty'),
  };

  /** 服务端给的列表；null = 还没取过（或者刚换了身份）。 */
  let summaries = null;
  /** 对话框里正在命名的这一份。 */
  let draft = null;
  let saving = false;
  /** 每次取列表记一号：换身份/重开面板的旧回复不能盖掉新的。 */
  let epoch = 0;

  const signedIn = () => Boolean(player());

  function say(text) {
    el.status.textContent = text;
    el.status.hidden = !text;
  }

  function fail(text) {
    el.error.textContent = text;
    el.error.hidden = false;
  }

  function clearError() {
    el.error.textContent = '';
    el.error.hidden = true;
  }

  function actionButton(item, action, label) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-ghost btn-sm tactics-lib-action';
    button.dataset.id = item.id;
    button.dataset.action = action;
    button.textContent = label;
    return button;
  }

  function row(item) {
    const li = document.createElement('li');
    li.className = 'tactics-lib-row';

    const text = document.createElement('div');
    text.className = 'tactics-lib-text';
    const name = document.createElement('p');
    name.className = 'tactics-lib-name';
    setUserText(name, item.title);
    const meta = document.createElement('p');
    meta.className = 'tactics-lib-meta';
    meta.textContent = tacticRowMeta(item);
    text.append(name, meta);
    if (item.note) {
      const note = document.createElement('p');
      note.className = 'tactics-lib-note-text';
      setUserText(note, item.note);
      text.append(note);
    }

    const actions = document.createElement('div');
    actions.className = 'tactics-lib-actions';
    actions.append(
      actionButton(item, 'open', '打开'),
      actionButton(item, 'delete', '删除'),
    );
    li.append(text, actions);
    return li;
  }

  function paintList() {
    const items = summaries ?? [];
    el.list.replaceChildren(...items.map(row));
    el.list.classList.toggle('hidden', items.length === 0);
    el.empty.classList.toggle('hidden', items.length !== 0);
  }

  async function loadList() {
    if (!signedIn()) {
      el.block.classList.add('hidden');
      return;
    }
    el.block.classList.remove('hidden');
    const myEpoch = ++epoch;
    if (summaries === null) {
      el.list.classList.add('hidden');
      el.empty.classList.add('hidden');
      say('正在取战术资料…');
    }
    const reply = await listTactics({ fetchImpl });
    if (myEpoch !== epoch) return;
    if (!reply?.ok) {
      say(problemText(reply));
      paintList();
      return;
    }
    // 会话过期时后端回 signedIn:false：把这一块收起来，让上面那行「先登录」说话，
    // 别把空列表演成「还没存过东西」。
    if (reply.signedIn === false) {
      summaries = null;
      el.list.replaceChildren();
      el.block.classList.add('hidden');
      say('');
      return;
    }
    say('');
    summaries = Array.isArray(reply.items) ? reply.items : [];
    paintList();
  }

  function openSave() {
    if (!canSave() || el.dialog.open) return;
    const snap = snapshot();
    if (!snap) {
      showToast('棋盘上还没有能存的走法或局面。');
      return;
    }
    draft = snap;
    el.summary.textContent = tacticDraftSummary(snap);
    el.name.value = snap.opening?.name ?? '';
    el.note.value = '';
    clearError();
    el.confirm.disabled = false;
    el.dialog.showModal();
    el.name.focus?.();
  }

  async function confirmSave() {
    if (!draft || saving) return;
    const title = el.name.value.trim();
    if (!title) {
      fail('给这条战术起个名字。');
      el.name.focus?.();
      return;
    }
    if ([...title].length > TITLE_MAX) {
      fail('名字太长了，缩到 80 个字以内。');
      return;
    }
    const note = el.note.value.trim();
    if ([...note].length > NOTE_MAX) {
      fail('说明太长了，缩到 1000 个字以内。');
      return;
    }
    const payload = {
      id: draft.id,
      title,
      note: note || null,
      kind: draft.kind,
      startFen: draft.startFen,
      sans: draft.sans,
      variations: draft.variations,
      opening: draft.opening,
      addedAt: draft.addedAt,
    };
    saving = true;
    el.confirm.disabled = true;
    let reply = await saveTactic(payload, { fetchImpl });
    if (reply?.code === 'timeout') {
      // 到点把请求掐了，可服务端常常已经写进去：按同一个 id 回去问一句，
      // 查得到就算存成功 —— 否则对话框留着，人会对着一条已经存好的资料重存一遍。
      const written = await getTactic(payload.id, { fetchImpl });
      if (written?.ok) reply = written;
    }
    saving = false;
    el.confirm.disabled = false;
    if (!reply?.ok) {
      fail(problemText(reply));
      return;
    }
    el.dialog.close();
    showToast('已存进战术资料库。');
    // 下一面面板打开时重新取；面板恰好开着就直接换上新的一行。
    summaries = null;
    if (el.statsDialog?.open) void loadList();
  }

  async function openItem(item, button) {
    button.disabled = true;
    const reply = await getTactic(item.id, { fetchImpl });
    if (!reply?.ok) {
      button.disabled = false;
      say(problemText(reply));
      if (reply?.code === 'no_such_tactic') {
        summaries = (summaries ?? []).filter((entry) => entry.id !== item.id);
        paintList();
      }
      return;
    }
    if (onOpen(reply.item) === false) {
      button.disabled = false;
      return;
    }
    if (el.statsDialog?.open) el.statsDialog.close();
  }

  function askDelete(item, button) {
    askConfirm(
      {
        title: '删除这条战术资料？',
        sub: '从账号里删掉，别的设备上也看不到了；棋谱库里的对局不受影响。',
        confirmLabel: '删除',
      },
      async () => {
        button.disabled = true;
        const reply = await deleteTactic(item.id, { fetchImpl });
        if (!reply?.ok) {
          button.disabled = false;
          say(problemText(reply));
          return;
        }
        summaries = (summaries ?? []).filter((entry) => entry.id !== item.id);
        say('');
        paintList();
        showToast('战术资料已删除。');
      },
    );
  }

  el.saveBtn?.addEventListener('click', openSave);
  el.confirm?.addEventListener('click', () => void confirmSave());
  el.cancel?.addEventListener('click', () => el.dialog.close());
  el.dialog?.addEventListener('close', () => {
    draft = null;
  });

  el.list?.addEventListener('click', (event) => {
    const button = event.target;
    const id = button?.dataset?.id;
    const action = button?.dataset?.action;
    const item = (summaries ?? []).find((entry) => entry.id === id);
    if (!item || !action) return;
    if (action === 'delete') askDelete(item, button);
    else void openItem(item, button);
  });
  return {
    /**
     * 面板开合或换身份时调：旧列表先清掉，开着且登录着就重新取。
     * 列表只在需要看的时候取，别在棋盘启动时就多发一条请求。
     */
    sync() {
      epoch += 1;
      summaries = null;
      say('');
      clearError();
      el.list.replaceChildren();
      el.empty.classList.add('hidden');
      if (!signedIn() || !el.statsDialog?.open) {
        el.block.classList.add('hidden');
        return;
      }
      void loadList();
    },
  };
}
