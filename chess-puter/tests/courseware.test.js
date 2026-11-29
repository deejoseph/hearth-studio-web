import { describe, expect, it, vi } from 'vitest';
import {
  coursewareLink,
  coursewareProblem,
  getCourseware,
  parseCoursewareLink,
  publishCourseware,
} from '../src/net/courseware.js';

const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ';

function response(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('题单分享链接', () => {
  it('只接受正整数 owner 和完整 URL-safe token', () => {
    expect(parseCoursewareLink(`?courseware=7.${TOKEN}`)).toEqual({ ownerId: 7, token: TOKEN });
    expect(parseCoursewareLink(`?other=1&courseware=${TOKEN}.7`)).toBeNull();
    for (const value of [
      '', `0.${TOKEN}`, `-1.${TOKEN}`, `01.${TOKEN}`, `1234567890.${TOKEN}`,
      `7.${TOKEN.slice(1)}`, `7.${TOKEN}a`, `7.${TOKEN}=`, `7.${TOKEN} extra`,
    ]) {
      expect(parseCoursewareLink(`?courseware=${value}`)).toBeNull();
    }
  });

  it('生成当前棋盘地址的链接，保留其他参数并去掉 fragment', () => {
    expect(coursewareLink(7, TOKEN, 'https://example.com/chess/?mode=learn#board'))
      .toBe(`https://example.com/chess/?mode=learn&courseware=7.${TOKEN}`);
    expect(coursewareLink(0, TOKEN, 'https://example.com/chess/')).toBeNull();
    expect(coursewareLink(7, `${TOKEN}=`, 'https://example.com/chess/')).toBeNull();
    expect(coursewareLink(7, TOKEN, '')).toBeNull();
  });

  it('公开读取只发送 owner 和 token，不附带凭据或进度', async () => {
    const courseware = {
      ownerId: 7,
      name: '基础训练',
      problemSet: { name: '基础训练', count: 0, savedAt: 1, problems: [] },
    };
    const fetchImpl = vi.fn(async () => response({ ok: true, courseware }));
    expect(await getCourseware({ ownerId: 7, token: TOKEN }, { fetchImpl })).toEqual({ ok: true, courseware });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`/api/v1/chess_courseware_get.php?owner=7&token=${TOKEN}`);
    expect(init).toMatchObject({ method: 'GET', credentials: 'same-origin' });
    expect(init.body).toBeUndefined();
  });

  it.each(['publish', 'rotate', 'revoke'])('%s 使用 POST 和当前版本号', async (action) => {
    const fetchImpl = vi.fn(async () => response({ ok: true, progress: {} }));
    await publishCourseware('基础训练', action, 123, { fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('/api/v1/chess_courseware_publish.php');
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin' });
    expect(JSON.parse(init.body)).toEqual({ name: '基础训练', action, revision: 123 });
  });

  it('失效链接与网络失败都有稳定文案', () => {
    expect(coursewareProblem({ code: 'no_such_courseware' })).toContain('撤销或更换链接');
    expect(coursewareProblem({ code: 'teacher_only' })).toBe('发布题单要先通过教练资格审核。');
    expect(coursewareProblem({ code: 'network' })).toBe('连不上服务器。请检查网络后再试。');
    expect(coursewareProblem({ code: 'unknown' })).toBe('出了点问题，请再试一次。');
  });
});
