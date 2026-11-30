import { call } from './auth.js';

export function getClassHomework(code, options = {}) {
  return call(`chess_class_homework.php?code=${encodeURIComponent(code)}`, {
    method: 'GET', fetchImpl: options.fetchImpl,
  });
}

export function assignClassHomework(code, title, problems, options = {}) {
  return call('chess_class_homework_assign.php', {
    body: { code, title, problems }, fetchImpl: options.fetchImpl, timeoutMs: 15000,
  });
}

export function attemptClassHomework(code, homeworkId, problemIndex, moveIndex, uci, options = {}) {
  return call('chess_class_homework_attempt.php', {
    body: {
      code, homework_id: homeworkId, problem_index: problemIndex, move_index: moveIndex, uci,
    },
    fetchImpl: options.fetchImpl,
    timeoutMs: 15000,
  });
}
