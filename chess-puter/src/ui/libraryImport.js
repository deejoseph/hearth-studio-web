/**
 * 上传棋谱的界面（入口在棋谱库弹窗的按钮行）。
 *
 * 一条铁律：绝不悄悄丢棋。整份文件要么全进、要么不进；额度不够时，
 * 哪些旧局会被挤掉、哪几局放不进去，都点名列出来让人点头才写库。
 * 写进去的整批记一个批次号，传错文件能一键撤销（见 game/library.js 的
 * 存档同步之外的分账：上传棋谱不混进"这台设备打的对局"）。
 */
import { buildImportGames, importBlockers } from '../game/importLibrary.js';
import { parseUploadGames } from '../game/pgnUpload.js';
import { problemText } from '../net/auth.js';
import { commitImport, planImport, undoImport } from '../net/libraryImport.js';
import { getLanguage, translateText } from '../i18n.js';

const LAST_KEY = 'chess-library-import:last';
const MAX_UPLOAD = 60; // 与服务端 CHESS_LIBRARY_IMPORT_MAX 一致（一次请求的局数上限）

const $ = (id) => document.getElementById(id);

const pad = (n) => String(n).padStart(2, '0');
const dayText = (at) => {
  const date = new Date(at);
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

function lastKey(player) {
  return `${LAST_KEY}:${player?.id ?? 'guest'}`;
}

function readLast(player) {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(lastKey(player)) ?? 'null');
    if (
      raw && typeof raw.batch === 'string' &&
      /^[a-z0-9]{8,24}$/.test(raw.batch) &&
      Number.isInteger(raw.count) && raw.count > 0
    ) {
      return raw;
    }
  } catch {
    // 存储被拦下就当没有 —— 撤销按钮不出现而已。
  }
  return null;
}

function saveLast(player, record) {
  try {
    globalThis.localStorage?.setItem(lastKey(player), JSON.stringify(record));
  } catch {
    // 同上：记不住批次号只是撤销按钮没了，导入本身不受影响。
  }
}

function clearLast(player) {
  try {
    globalThis.localStorage?.removeItem(lastKey(player));
  } catch {
    // 忽略。
  }
}

/** 一行名单：默认整行跳过 i18n，里面是上传文件里的名字，不是界面文案。 */
function listRow(text) {
  const li = document.createElement('li');
  li.setAttribute('data-i18n-skip', '');
  li.textContent = text;
  return li;
}

/** 这局带不带等级分标签 —— 整批都没有的话那条勾选项不出现（勾了也无从可写）。 */
function hasElo(game) {
  return Number.isInteger(game?.whiteElo) || Number.isInteger(game?.blackElo);
}

/**
 * @param {{
 *   showToast(text: string): void,
 *   askConfirm(details: {title: string, sub: string, confirmLabel: string}, onConfirm: () => void): void,
 *   player?(): object|null,
 *   canOpen?(): boolean,
 *   onChanged?(): void, // 导入/撤销之后：刷新棋谱库并同步
 * }} deps
 */
export function mountLibraryImport({ showToast, askConfirm, player = () => null, canOpen = () => true, onChanged = () => {} }) {
  const el = {
    trigger: $('library-import-btn'),
    undo: $('library-undo-import-btn'),
    dialog: $('library-import-dialog'),
    status: $('library-import-status'),
    blockers: $('library-import-blockers'),
    plan: $('library-import-plan'),
    quota: $('library-import-quota'),
    evict: $('library-import-evict'),
    drop: $('library-import-drop'),
    ack: $('library-import-ack'),
    ackBox: $('library-import-ack-box'),
    ackText: $('library-import-ack-text'),
    ratings: $('library-import-ratings'),
    ratingsBox: $('library-import-ratings-box'),
    file: $('library-import-file'),
    pick: $('library-import-pick'),
    confirm: $('library-import-confirm'),
    choices: $('library-import-choices'),
    deleteFirst: $('library-import-delete-first'),
    smaller: $('library-import-smaller'),
    close: $('library-import-close'),
  };
  if (!el.trigger || !el.dialog) return { refresh() {} };

  /** idle | working | blocked | plan | commit —— 按钮跟着它变。 */
  let phase = 'idle';
  /** 当前验收中的这一批：{ batch, games, plan }。 */
  let pending = null;
  /** 每次换文件/关弹窗 +1；回来的响应对不上号就丢掉。 */
  let run = 0;

  function setStatus(text) {
    el.status.textContent = text ?? '';
    el.status.classList.toggle('hidden', !text);
  }

  function clearLists() {
    el.blockers.replaceChildren();
    el.evict.replaceChildren();
    el.drop.replaceChildren();
  }

  function paint() {
    const plan = pending?.plan ?? null;
    const fresh = plan ? Math.max(0, plan.incoming - plan.already) : 0;
    const confirmable = phase === 'plan' && plan && fresh > 0;
    el.pick.classList.toggle('hidden', phase !== 'idle');
    el.confirm.classList.toggle('hidden', !confirmable);
    el.confirm.disabled = !confirmable || (plan.drop?.length > 0 && !el.ackBox.checked);
    el.plan.classList.toggle('hidden', phase !== 'plan' || !plan);
    el.blockers.classList.toggle('hidden', phase !== 'blocked');
    el.file.disabled = phase === 'working' || phase === 'commit';
    el.pick.disabled = phase === 'working' || phase === 'commit';
    el.ack.classList.toggle('hidden', !(plan && plan.drop?.length > 0));
    el.choices.classList.toggle('hidden', !(plan && (plan.evict.length > 0 || plan.drop.length > 0)));
  }

  function paintUndo() {
    const last = readLast(player());
    el.undo.classList.toggle('hidden', !last);
    el.undo.disabled = !last;
  }

  function fail(text) {
    phase = 'idle';
    pending = null;
    el.plan.classList.add('hidden');
    el.blockers.classList.add('hidden');
    setStatus(text);
    paint();
  }

  /** replay / result_mismatch 这类错误要说出哪一局、哪一步 —— 服务端带了号。 */
  function planErrorText(reply) {
    if (reply.code === 'verify_required') {
      return '上传棋谱要先确认邮箱 —— 在账号面板点「重发邮件」，点开邮件里的链接，再回来导入。';
    }
    if (reply.code === 'replay') {
      const game = reply.game ? `第 ${reply.game} 局` : '其中一局';
      // 起始局面都不过的局，说"走到第几步"是假话：它一步都没走。
      if (reply.detail === 'start_fen') {
        return `整份文件没有导入：${game}的起始局面（FEN）服务端认不出。`;
      }
      const where = Number.isInteger(reply.ply) ? `第 ${reply.ply + 1} 步附近` : '中段';
      const san = reply.san ? `“${reply.san}”` : '一步棋';
      return `整份文件没有导入：${game}走到${where}的${san}重放不下去 —— 可能文件缺了几步，或者那种写法我们还不认。`;
    }
    if (reply.code === 'result_mismatch') {
      const game = reply.game ? `第 ${reply.game} 局` : '其中一局';
      return `整份文件没有导入：${game}的 Result 标签和走法末尾的结果对不上。`;
    }
    if (reply.code === 'bad_body' && reply.game) {
      return `第 ${reply.game} 局的数据服务端认不出，整份文件没有导入。`;
    }
    return problemText(reply);
  }

  function renderPlan(plan, built, note) {
    pending = { batch: built.batch, games: built.games, plan };
    phase = 'plan';
    el.blockers.replaceChildren();
    el.evict.replaceChildren();
    el.drop.replaceChildren();
    el.ackBox.checked = false;
    // 等级分只有用户点头才写：每批新账都从「不勾」开始，文件里压根没有等级分
    // 标签时这一条干脆不出现（勾了也无从可写）。
    el.ratingsBox.checked = false;
    el.ratings.classList.toggle('hidden', !built.games.some(hasElo));

    const fresh = Math.max(0, plan.incoming - plan.already);
    const fitFresh = Math.max(0, fresh - plan.drop.length);
    // 逐行翻译再拼：整段一起交给 i18n 会因换行被压成一句，模式匹配不上。
    const lines = [];
    lines.push(
      `棋谱库现在 ${plan.used}/${plan.max} 局；这批 ${plan.incoming} 局` +
      (plan.already ? `（其中 ${plan.already} 局已经在库里）` : '') + '。',
    );
    if (plan.evict.length === 0 && plan.drop.length === 0) {
      lines.push('全部放得下，不会挤掉现有的棋谱。');
    } else if (fresh === 0) {
      lines.push('这批棋谱都已经在库里了，不用再导。');
    } else {
      lines.push(`这次会进库 ${fitFresh} 局。`);
    }
    if (plan.evict.length > 0) {
      lines.push(`会挤掉最旧的 ${plan.evict.length} 局（它们的复盘和分析也一起删）：`);
    }
    if (plan.drop.length > 0) {
      lines.push(`还有 ${plan.drop.length} 局放不进去 —— 库满了，这次不会传：`);
    }
    if (note) lines.push(note);
    el.quota.textContent = lines.map((line) => translateText(line)).join('\n');

    el.evict.replaceChildren(...plan.evict.map((row) => listRow(
      `${row.white} 对 ${row.black} · ${dayText(row.at)}${row.origin === 'imported' ? ' · 上传' : ''}`,
    )));
    el.drop.replaceChildren(...plan.drop.map((row) => listRow(
      `第 ${row.index} 局：${row.white} 对 ${row.black} · ${dayText(row.at)}`,
    )));

    el.ackBox.checked = false;
    el.ackText.textContent = translateText(
      `我知道这次有 ${plan.drop.length} 局不会进库，仍然导入其余 ${fitFresh} 局。`,
    );
    el.confirm.textContent = translateText(`导入 ${fitFresh} 局`);
    paint();
  }

  async function loadFile(file) {
    const token = ++run;
    phase = 'working';
    pending = null;
    clearLists();
    el.plan.classList.add('hidden');
    el.blockers.classList.add('hidden');
    setStatus(`正在读取「${file.name}」…`);
    paint();

    let text;
    try {
      text = await file.text();
    } catch {
      if (token === run) fail('读不了这个文件，换一个再试。');
      return;
    }
    if (token !== run) return;

    const games = parseUploadGames(text);
    if (games.length === 0) {
      fail('这个文件里没读到对局 —— 选 lichess、chess.com 导出的 PGN 文件试试。');
      return;
    }
    if (games.length > MAX_UPLOAD) {
      fail(`文件里有 ${games.length} 局；一次最多传 ${MAX_UPLOAD} 局，请先把文件拆小。`);
      return;
    }

    const blockers = importBlockers(games);
    if (blockers.length > 0) {
      phase = 'blocked';
      pending = null;
      setStatus(`整份文件没有导入 —— 有 ${blockers.length} 处读不通，缺了走法的棋不能存：`);
      el.blockers.replaceChildren(...blockers.map((blocker) => listRow(
        blocker.kind === 'rejected'
          ? `第 ${blocker.index} 局：第 ${blocker.ply + 1} 步附近读不懂 “${blocker.token}”` +
            (blocker.count > 1 ? `（共 ${blocker.count} 处）` : '')
          : `第 ${blocker.index} 局：一步走法都没有。`,
      )));
      paint();
      return;
    }

    const built = buildImportGames(games, {});
    if (!built) {
      fail('这批棋谱的登记信息拼不出来，请重新选文件。');
      return;
    }

    setStatus(`正在验收 ${games.length} 局 —— 服务端要逐局重放走法，几十局可能要快一分钟。`);
    const reply = await planImport(built.games);
    if (token !== run) return;
    if (!reply.ok) {
      fail(planErrorText(reply));
      return;
    }
    if (!reply.plan) {
      fail('服务端没有返回额度账，请稍后再试。');
      return;
    }
    setStatus('');
    renderPlan(reply.plan, built);
  }

  async function confirmPlan() {
    if (phase !== 'plan' || !pending) return;
    const { batch, games, plan } = pending;
    if (plan.drop.length > 0 && !el.ackBox.checked) {
      setStatus('先把下面那句“我知道…”勾上，再继续。');
      return;
    }
    const token = run;
    phase = 'commit';
    setStatus('正在写进棋谱库…');
    paint();
    const reply = await commitImport({
      games,
      batch,
      evict: plan.evict.map((row) => row.gameId),
      dropOld: plan.drop.length > 0 ? el.ackBox.checked : false,
      // 不勾就不写：服务端只在 true 时才落等级分点，平台那条曲线因此一点不动。
      recordRatings: el.ratingsBox.checked === true,
    });
    if (token !== run) return;
    if (!reply.ok) {
      if ((reply.code === 'plan_stale' || reply.code === 'quota') && reply.plan) {
        renderPlan(reply.plan, { batch, games }, '这期间棋谱库有变化，额度账重新算了 —— 请再确认一次。');
        setStatus('');
        return;
      }
      phase = 'plan';
      setStatus(planErrorText(reply));
      paint();
      return;
    }

    // imported + already 才是这个批次最终在库里的行数 —— 重试已写过的一批时，
    // imported 是 0，撤销要撤的是整批，不是 0 局。
    const count = (Number(reply.imported) || 0) + (Number(reply.already) || 0);
    if (count > 0) {
      saveLast(player(), { batch: reply.batch ?? batch, count, at: Date.now() });
      paintUndo();
    }
    el.dialog.close();
    // 先逐条翻成界面语言再拼：整句一起交给 i18n 只会认出个别短语。
    const bits = [];
    if (reply.imported) bits.push(`写入 ${reply.imported} 局`);
    if (reply.already) bits.push(`${reply.already} 局本来就在`);
    if (Array.isArray(reply.evicted) && reply.evicted.length) bits.push(`挤掉 ${reply.evicted.length} 局旧棋谱`);
    if (reply.skipped) bits.push(`${reply.skipped} 局没放进去`);
    const english = getLanguage() === 'en';
    const summary = (bits.length ? bits : ['没有新增']).map((bit) => translateText(bit));
    showToast(
      `${translateText('导入完成')}${english ? ': ' : '：'}${summary.join(english ? ', ' : '，')}${english ? '.' : '。'}`,
    );
    onChanged();
  }

  el.trigger.addEventListener('click', () => {
    if (!canOpen()) return;
    run += 1;
    phase = 'idle';
    pending = null;
    clearLists();
    setStatus('');
    el.file.value = '';
    paint();
    paintUndo();
    el.dialog.showModal();
    el.pick.focus();
  });

  el.pick.addEventListener('click', () => el.file.click());
  el.file.addEventListener('change', () => {
    const file = el.file.files?.[0];
    el.file.value = '';
    if (file) void loadFile(file);
  });
  el.confirm.addEventListener('click', () => void confirmPlan());
  el.ackBox.addEventListener('change', paint);
  el.close.addEventListener('click', () => el.dialog.close());
  // 关窗就作废在途的验收/提交：回来的响应不该再改一个已经收起来的窗口。
  el.dialog.addEventListener('close', () => {
    run += 1;
    phase = 'idle';
    pending = null;
  });

  el.deleteFirst.addEventListener('click', () => {
    el.dialog.close();
    showToast('在棋谱库里删掉几局，再点【导入棋谱】重新选文件。');
  });
  el.smaller.addEventListener('click', () => {
    el.dialog.close();
    showToast('先把文件拆小（只留想先传的局），再重新导入。');
  });

  el.undo.addEventListener('click', () => {
    const last = readLast(player());
    if (!last) return;
    askConfirm(
      {
        title: '撤销上次导入？',
        sub: `上次导入的 ${last.count} 局会从这台设备和服务器删掉；本机自己下的棋不受影响。`,
        // 不写单字“撤销”：那个词在战术分享里是 Revoke，这里要的是 Undo。
        confirmLabel: translateText('撤销这次导入'),
      },
      async () => {
        el.undo.disabled = true;
        const reply = await undoImport(last.batch);
        el.undo.disabled = false;
        if (!reply.ok) {
          showToast(problemText(reply));
          return;
        }
        clearLast(player());
        paintUndo();
        onChanged();
        showToast(reply.removed ? `已撤销，删掉 ${reply.removed} 局。` : '这批棋谱已经不在库里了，已经撤干净。');
      },
    );
  });

  paintUndo();

  return {
    /** 换账号之后撤销按钮要跟着换人：批次记录是按账号存的。 */
    refresh() {
      paintUndo();
    },
  };
}
