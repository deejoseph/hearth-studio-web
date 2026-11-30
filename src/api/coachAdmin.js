import { apiGet, apiPost } from "./client.js";

const AUTH_URL = "/api/v1/guestbook_admin_auth.php";
const APPS_URL = "/api/v1/coach_admin_apps.php";
const USERS_URL = "/api/v1/coach_admin_users.php";
const APP_DECIDE_URL = "/api/v1/coach_admin_decide.php";
const COMPLAINTS_URL = "/api/v1/coach_admin_complaints.php";
const COMPLAINT_DECIDE_URL = "/api/v1/coach_admin_complaint_decide.php";
const RESTORE_URL = "/api/v1/coach_admin_restore.php";
const RESEND_VERIFY_URL = "/api/v1/coach_admin_resend_verify.php";

export function getCoachAdminSession(options) {
  return apiGet(AUTH_URL, options);
}

export function loginCoachAdmin(email, password) {
  return apiPost(AUTH_URL, { action: "login", email, password });
}

export function logoutCoachAdmin() {
  return apiPost(AUTH_URL, { action: "logout" });
}

export function getCoachApplications(status, options) {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiGet(`${APPS_URL}${query}`, options);
}

export function getCoachUsers({ role = "all", query = "", page = 1, perPage = 20 } = {}, options) {
  const params = new URLSearchParams({
    role,
    page: String(page),
    per_page: String(perPage),
  });
  if (query) params.set("q", query);
  return apiGet(`${USERS_URL}?${params}`, options);
}

export async function getAllCoachUsers({ role = "all", query = "" } = {}, options) {
  const users = [];
  let page = 1;
  let pages = 1;
  while (page <= pages) {
    const reply = await getCoachUsers({ role, query, page, perPage: 50 }, options);
    users.push(...reply.users);
    pages = Number(reply.pagination?.pages || 0);
    if (reply.users.length === 0) break;
    page += 1;
  }
  return users;
}

function csvCell(value) {
  const text = String(value ?? "").split("\u0000").join("");
  const safe = /^\s*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildCoachUsersCsv(rows) {
  const body = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  return `\uFEFF${body}\r\n`;
}

export function decideCoachApplication(playerId, decision) {
  return apiPost(APP_DECIDE_URL, { player_id: playerId, decision });
}

export function getCoachComplaints(options) {
  return apiGet(COMPLAINTS_URL, options);
}

export function decideCoachComplaint({ complaintId, action, publicText, severity, revoke }) {
  const payload = { complaint_id: complaintId, action };
  if (publicText !== undefined) payload.public_text = publicText;
  if (severity !== undefined) payload.severity = severity;
  if (revoke !== undefined) payload.revoke = revoke;
  return apiPost(COMPLAINT_DECIDE_URL, payload);
}

export function restoreCoachQualification({ coachId, reason }) {
  return apiPost(RESTORE_URL, { coach_id: coachId, reason });
}

export function resendCoachVerification(playerId) {
  return apiPost(RESEND_VERIFY_URL, { player_id: playerId });
}
