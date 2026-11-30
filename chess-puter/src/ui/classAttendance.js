import { makeClassApi } from '../net/classroom.js';
import { problemText } from '../net/auth.js';
import { translateText, userText } from '../i18n.js';

export function formatAttendanceDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours) return translateText(`${hours} 小时 ${minutes} 分钟`);
  if (minutes) return translateText(`${minutes} 分钟 ${total % 60} 秒`);
  return translateText(`${total} 秒`);
}

function formatAttendanceTime(value) {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(at);
}

export function mountClassAttendance({
  roots, dialog, getCode, ask = (work) => work(), api = makeClassApi(), showToast = () => {},
}) {
  const list = dialog.querySelector('[data-attendance-list]');
  const note = dialog.querySelector('[data-attendance-note]');
  const refreshBtn = dialog.querySelector('[data-attendance-refresh]');
  const closeBtn = dialog.querySelector('[data-attendance-close]');
  const buttons = roots.map((root) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-ghost btn-block class-attendance-open';
    button.textContent = translateText('出勤记录');
    button.hidden = true;
    button.addEventListener('click', () => void openDialog());
    root.appendChild(button);
    return button;
  });

  let open = false;
  let busy = false;
  let version = 0;
  let rows = [];
  let statusSource = '';

  function field(label, value) {
    const row = document.createElement('div');
    row.className = 'class-attendance-field';
    const term = document.createElement('dt');
    term.textContent = translateText(label);
    const detail = document.createElement('dd');
    detail.textContent = value;
    row.append(term, detail);
    return row;
  }

  function render() {
    list.replaceChildren();
    if (rows.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'online-note';
      empty.textContent = translateText('还没有出勤记录。学生进入课堂后，这里会显示加入和离开时间。');
      list.appendChild(empty);
    }
    for (const row of rows) {
      const card = document.createElement('article');
      card.className = 'class-attendance-row';
      const head = document.createElement('div');
      head.className = 'class-attendance-head';
      head.appendChild(userText(row.nickname || `#${row.player_id}`));
      const badge = document.createElement('span');
      badge.className = `class-hand-badge ${row.online ? 'attendance-online' : ''}`;
      badge.textContent = translateText(row.online ? '在线' : '已离线');
      head.appendChild(badge);
      const details = document.createElement('dl');
      details.className = 'class-attendance-details';
      details.append(
        field('进场次数', row.sessions),
        field('累计停留', formatAttendanceDuration(row.total_seconds)),
        field('首次加入', formatAttendanceTime(row.first_join_at * 1000)),
        field('最近加入', formatAttendanceTime(row.last_join_at * 1000)),
        field('最近离开', row.last_left_at ? formatAttendanceTime(row.last_left_at * 1000) : '—'),
      );
      if (row.online) {
        details.append(field('本次加入', formatAttendanceTime(row.current_session_started_at * 1000)));
      }
      card.append(head, details);
      list.appendChild(card);
    }
    note.textContent = translateText(statusSource);
    refreshBtn.disabled = busy;
    refreshBtn.textContent = translateText(busy ? '正在刷新…' : '刷新出勤');
  }

  async function load({ silent = false } = {}) {
    const code = getCode();
    if (!open || !code || busy) return;
    const requestVersion = version;
    busy = true;
    statusSource = silent ? statusSource : '正在读取出勤记录…';
    render();
    let reply;
    try {
      reply = await ask(() => api.attendance(code));
    } catch {
      reply = null;
    }
    if (requestVersion !== version || getCode() !== code) {
      busy = false;
      return;
    }
    busy = false;
    if (!reply?.ok) {
      statusSource = problemText(reply ?? { code: 'network' });
      if (!silent) showToast(statusSource);
    } else {
      rows = Array.isArray(reply.attendance) ? reply.attendance : [];
      statusSource = '时长按实际进出记录累计；旧课堂没有的历史不会补造。';
    }
    render();
  }

  async function openDialog() {
    if (!getCode()) return;
    open = true;
    render();
    if (!dialog.open) dialog.showModal();
    await load();
  }

  function closeDialog() {
    open = false;
    version++;
    busy = false;
    if (dialog.open) dialog.close();
  }

  function handleLanguageChange() {
    for (const button of buttons) button.textContent = translateText('出勤记录');
    render();
  }

  window.addEventListener('chess-language-change', handleLanguageChange);
  refreshBtn.addEventListener('click', () => void load());
  closeBtn.addEventListener('click', closeDialog);
  dialog.addEventListener('close', () => {
    open = false;
    version++;
    busy = false;
  });

  return {
    refresh: () => load({ silent: true }),
    refreshCard() {
      for (const button of buttons) button.hidden = !getCode();
    },
    reset: closeDialog,
    destroy() {
      window.removeEventListener('chess-language-change', handleLanguageChange);
      closeDialog();
      for (const button of buttons) button.remove();
    },
  };
}
