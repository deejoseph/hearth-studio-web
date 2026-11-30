import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { getCoachUsers, resendCoachVerification } from "./coachAdmin.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("用户概览按角色、关键词和页码请求，并保留管理员会话", async () => {
  const controller = new AbortController();
  let request;
  globalThis.fetch = async (url, init) => {
    request = { url, init };
    return new Response(JSON.stringify({ success: true, users: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const reply = await getCoachUsers(
    { role: "student", query: "青瓷 & 家", page: 3 },
    { signal: controller.signal },
  );

  const parsed = new URL(request.url, "https://example.test");
  assert.equal(parsed.pathname, "/api/v1/coach_admin_users.php");
  assert.equal(parsed.searchParams.get("role"), "student");
  assert.equal(parsed.searchParams.get("q"), "青瓷 & 家");
  assert.equal(parsed.searchParams.get("page"), "3");
  assert.equal(parsed.searchParams.get("per_page"), "20");
  assert.equal(request.init.method, "GET");
  assert.equal(request.init.credentials, "same-origin");
  assert.equal(request.init.signal.aborted, false);
  assert.deepEqual(reply.users, []);
});

test("找教练偏好使用独立角色筛选", async () => {
  let url;
  globalThis.fetch = async (value) => {
    url = value;
    return new Response(JSON.stringify({ success: true, users: [] }), { status: 200 });
  };

  await getCoachUsers({ role: "pref" });

  assert.equal(url, "/api/v1/coach_admin_users.php?role=pref&page=1&per_page=20");
});

test("空关键词不放进查询串", async () => {
  let url;
  globalThis.fetch = async (value) => {
    url = value;
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  };

  await getCoachUsers();

  assert.equal(url, "/api/v1/coach_admin_users.php?role=all&page=1&per_page=20");
});

test("待验证账号使用独立角色筛选", async () => {
  let url;
  globalThis.fetch = async (value) => {
    url = value;
    return new Response(JSON.stringify({ success: true, users: [] }), { status: 200 });
  };

  await getCoachUsers({ role: "pending" });

  assert.equal(url, "/api/v1/coach_admin_users.php?role=pending&page=1&per_page=20");
});

test("管理员代发只提交用户编号和浏览器会话", async () => {
  let request;
  globalThis.fetch = async (url, init) => {
    request = { url, init };
    return new Response(JSON.stringify({ success: true, player_id: 7 }), { status: 200 });
  };

  const reply = await resendCoachVerification(7);

  assert.equal(request.url, "/api/v1/coach_admin_resend_verify.php");
  assert.equal(request.init.method, "POST");
  assert.equal(request.init.credentials, "same-origin");
  assert.equal(request.init.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(request.init.body), { player_id: 7 });
  assert.equal(reply.player_id, 7);
});
