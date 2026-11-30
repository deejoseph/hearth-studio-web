/**
 * Classroom multiplayer client.
 *
 * A teacher creates a class (4-digit code), students join to spectate.
 * The teacher controls the board and annotation tools; students can raise
 * hands to request a one-move turn. All state syncs via short polling,
 * same transport as the 1v1 room system.
 *
 * Events are typed: 'move', 'annotation', 'hand', 'approve', 'branch', 'undo',
 * 'reset', plus the classroom Q&A pair 'ask' and 'promote'. A student's answer
 * comes back as a named top-level 'branch' — the shared board does not move.
 * The poll payload carries the full class state + new events since cursor.
 */

import { call } from './auth.js';

export const CLASS_POLL_MS = 2000;

export function normalizeClassCode(raw) {
  const text = String(raw ?? '').trim().replace(/\s+/g, '');
  return /^\d{4}$/.test(text) ? text : '';
}

export function makeClassApi({ fetchImpl } = {}) {
  return {
    create: () => call('chess_class_create.php', { body: {}, fetchImpl }),
    join: (code) => call('chess_class_join.php', { body: { code }, fetchImpl }),
    leave: (code) => call('chess_class_leave.php', { body: { code }, fetchImpl }),
    move: (code, san) => call('chess_class_move.php', { body: { code, san }, fetchImpl }),
    annotate: (code, annotations) =>
      call('chess_class_annotate.php', { body: { code, annotations }, fetchImpl }),
    hand: (code, action) =>
      call('chess_class_hand.php', { body: { code, action }, fetchImpl }),
    approve: (code, playerId, approve) =>
      call('chess_class_approve.php', { body: { code, player_id: playerId, approve }, fetchImpl }),
    control: (code, action, data = {}) =>
      call('chess_class_control.php', {
        body: { code, action, data }, fetchImpl, timeoutMs: 15000,
      }),
    poll: (code, since) =>
      call(
        `chess_class_poll.php?code=${encodeURIComponent(code)}&since=${encodeURIComponent(since)}`,
        { method: 'GET', fetchImpl },
      ),
    attendance: (code) =>
      call(`chess_class_attendance.php?code=${encodeURIComponent(code)}`, { method: 'GET', fetchImpl }),
  };
}

/**
 * 支线上署的名字，清洗口径和 chess_class_branch_label 一样（控制字符换成空格、空白
 * 并成一格、超过 24 字算没有）。交答案的那一端会先在本地画一条署名支线，名字得按
 * 同一套规则洗过，否则服务端回来那一份和已经写在棋谱上的对不上。
 */
export function classBranchLabel(raw) {
  const squeezed = String(raw ?? '')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return [...squeezed].length > 24 ? '' : squeezed;
}

/**
 * 当前生效的提问：老师最后一次的 ask，且从那次之后主线没被动过。
 * 走子 / 悔棋 / 采纳 / 新局让问题失效，分支（含学生的实名答案）、标注、举手不让。
 * 和 chess_class_ask_state 同一套口径 —— 两边都从事件表里读，服务端不再单发一份状态。
 */
export function classAskState(events) {
  let ask = null;
  for (const event of events ?? []) {
    if (event.type === 'ask') {
      const fen = String(event.data?.fen ?? '');
      const ply = event.data?.ply;
      ask = Number.isInteger(ply) && ply >= 0 && fen !== '' ? { ply, fen } : null;
    } else if (['move', 'undo', 'reset', 'promote'].includes(event.type)) {
      ask = null;
    }
  }
  return ask;
}

/**
 * 采纳上主线的署名：ply -> {san, label}，同一位置以最后一次采纳为准。
 * 空名字（把原来那一截采纳回去）等于把这个位置的名字撤掉。
 * 显示前还要拿 `san` 和主线那一手比一次，对不上就不写 —— 主线可能已经被改走了。
 */
export function classAdoptions(events) {
  const byPly = new Map();
  for (const event of events ?? []) {
    if (event.type !== 'promote') continue;
    const ply = event.data?.ply;
    const san = String(event.data?.san ?? '');
    if (!Number.isInteger(ply) || ply < 0 || !san) continue;
    const label = String(event.data?.label ?? '').trim();
    if (label === '') byPly.delete(ply);
    else byPly.set(ply, { san, label });
  }
  return byPly;
}

export class ClassSession {
  constructor({ api = makeClassApi(), onSnapshot = () => {}, onError = () => {} } = {}) {
    this.api = api;
    this.onSnapshot = onSnapshot;
    this.onError = onError;
    this.code = null;
    this.cls = null;
    this.events = [];
    this.epoch = 0;
  }

  get you() {
    return this.cls?.you ?? null;
  }

  get isTeacher() {
    return this.you?.role === 'teacher';
  }

  get isStudent() {
    return this.you?.role === 'student';
  }

  get canMove() {
    return this.you?.can_move ?? false;
  }

  get handStatus() {
    return this.you?.hand ?? 'none';
  }

  get members() {
    return this.cls?.members ?? [];
  }

  get studentCount() {
    return this.members.filter((member) => member.role === 'student').length;
  }

  get handRequired() {
    return this.studentCount > 1;
  }

  get raisedHands() {
    return this.members.filter((m) => m.hand === 'raised');
  }

  /** 现在生效的提问（服务端不单独下发，两边都从事件表里读同一条规则）。 */
  get ask() {
    return classAskState(this.events);
  }

  /** 主线各位置上"谁被采纳"的署名，ply -> {san, label}。 */
  get adoptions() {
    return classAdoptions(this.events);
  }

  get open() {
    return this.cls?.status === 'open';
  }

  reset() {
    this.epoch++;
    this.code = null;
    this.cls = null;
    this.events = [];
  }

  async create() {
    this.reset();
    return this._ask(() => this.api.create());
  }

  async join(code) {
    this.reset();
    return this._ask(() => this.api.join(code));
  }

  async leave() {
    if (!this.code) return null;
    const reply = await this.api.leave(this.code);
    this.reset();
    return reply;
  }

  async move(san) {
    return this._ask(() => this.api.move(this.code, san));
  }

  async annotate(annotations) {
    return this._ask(() => this.api.annotate(this.code, annotations));
  }

  async raiseHand() {
    return this._ask(() => this.api.hand(this.code, 'raise'));
  }

  async lowerHand() {
    return this._ask(() => this.api.hand(this.code, 'lower'));
  }

  async approveMove(playerId, approve) {
    return this._ask(() => this.api.approve(this.code, playerId, approve));
  }

  async control(action, data = {}) {
    return this._ask(() => this.api.control(this.code, action, data));
  }

  async poll(since = this.seqSeen()) {
    if (!this.code) return null;
    const epoch = this.epoch;
    const reply = await this.api.poll(this.code, since);
    if (epoch !== this.epoch) return reply;
    if (!reply?.ok) {
      this.onError(reply);
      return reply;
    }
    this._adopt(reply);
    return reply;
  }

  seqSeen() {
    return this.events.length ? this.events[this.events.length - 1].seq : 0;
  }

  async _ask(what) {
    const epoch = this.epoch;
    const reply = await what();
    if (epoch !== this.epoch) return reply;
    this._adopt(reply);
    if (!reply?.ok) this.onError(reply);
    return reply;
  }

  _adopt(reply) {
    if (!reply?.class) return reply;
    this.cls = reply.class;
    this.code = reply.class.code;
    const fresh = [];
    for (const event of reply.events ?? (reply.event ? [reply.event] : [])) {
      if (!this.events.some((seen) => seen.seq === event.seq)) fresh.push(event);
    }
    for (const event of fresh.sort((a, b) => a.seq - b.seq)) this.events.push(event);
    this.onSnapshot(this.cls, fresh);
    return reply;
  }
}
