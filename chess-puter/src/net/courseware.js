import { call, problemText } from './auth.js';

const SHARE_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export function parseCoursewareLink(search) {
  const value = new URLSearchParams(search ?? '').get('courseware');
  if (!value) return null;
  const match = value.match(/^([1-9]\d{0,8})\.([A-Za-z0-9_-]{43})$/);
  if (!match || !SHARE_TOKEN.test(match[2])) return null;
  return { ownerId: Number(match[1]), token: match[2] };
}

export function coursewareLink(ownerId, token, base = globalThis.location?.href) {
  if (!Number.isSafeInteger(ownerId) || ownerId < 1 || !SHARE_TOKEN.test(token ?? '') || !base) return null;
  const url = new URL(base);
  url.searchParams.set('courseware', `${ownerId}.${token}`);
  url.hash = '';
  return url.href;
}

export function getCourseware({ ownerId, token }, { fetchImpl, timeoutMs = 15000 } = {}) {
  const query = new URLSearchParams({ owner: String(ownerId), token });
  return call(`chess_courseware_get.php?${query}`, { method: 'GET', fetchImpl, timeoutMs });
}

export function publishCourseware(name, action, revision, { fetchImpl, timeoutMs = 15000 } = {}) {
  return call('chess_courseware_publish.php', {
    method: 'POST',
    body: { name, action, revision },
    fetchImpl,
    timeoutMs,
  });
}

export function coursewareProblem(reply) {
  if (reply?.code === 'teacher_only') return '发布题单要先通过教练资格审核。';
  return problemText(reply);
}
