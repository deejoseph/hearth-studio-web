import { Chess } from '../engine/chess.js';
import { getProblemSetNames, loadProblemSet } from '../game/tacticsStore.js';
import { problemText } from '../net/auth.js';
import { attemptClassHomework, assignClassHomework, getClassHomework } from '../net/classHomework.js';
import { setUserText, translateText, userText } from '../i18n.js';
import { BoardView } from './boardView.js';

const PROMOTIONS = [['q', '后'], ['r', '车'], ['b', '象'], ['n', '马']];

export function homeworkProgressMap(homework) {
  return new Map((homework?.progress ?? []).map((row) => [Number(row.problem_index), row]));
}

export function homeworkSolvedCount(homework) {
  const progress = homeworkProgressMap(homework);
  return (homework?.problems ?? []).filter((problem, index) => progress.get(index)?.solved).length;
}

export function homeworkStatsMap(homework) {
  return new Map((homework?.question_stats ?? []).map((row) => [Number(row.problem_index), row]));
}

export function homeworkUci(move) {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

export function homeworkSolutionLength(problem) {
  return Number(problem?.solution_length ?? problem?.solution?.length ?? 0);
}

export function homeworkCurrentFen(problem, moveIndex = 0) {
  if (!problem || moveIndex <= 0) return problem?.fen ?? null;
  if (!Array.isArray(problem.solution)) return null;
  const chess = new Chess(problem.fen);
  for (const uci of problem.solution.slice(0, moveIndex)) {
    if (!chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined })) return null;
  }
  return chess.fen();
}

export function homeworkProblemsForAssignment(problems) {
  const fields = ['id', 'title', 'prompt', 'tags', 'difficulty', 'fen', 'solution'];
  return (Array.isArray(problems) ? problems : []).slice(0, 20).map((problem) => {
    const clean = {};
    for (const field of fields) {
      if (Object.hasOwn(problem, field)) clean[field] = problem[field];
    }
    return clean;
  });
}

export function mountClassHomework({
  roots, dialog, getCode, getIsTeacher, getCurrentProblems, showToast, fetchImpl,
}) {
  const boardHost = dialog.querySelector('[data-homework-board]');
  const teacherControls = dialog.querySelector('[data-homework-teacher]');
  const summary = dialog.querySelector('[data-homework-summary]');
  const problemList = dialog.querySelector('[data-homework-problems]');
  const students = dialog.querySelector('[data-homework-students]');
  const workspace = dialog.querySelector('[data-homework-workspace]');
  const prompt = dialog.querySelector('[data-homework-prompt]');
  const feedback = dialog.querySelector('[data-homework-feedback]');
  const answer = dialog.querySelector('[data-homework-answer]');
  const promotion = dialog.querySelector('[data-homework-promotion]');
  const refreshBtn = dialog.querySelector('[data-homework-refresh]');
  const closeBtn = dialog.querySelector('[data-homework-close]');
  const source = teacherControls.querySelector('[data-homework-source]');
  const titleInput = teacherControls.querySelector('[data-homework-title-input]');
  const assignBtn = teacherControls.querySelector('[data-homework-assign]');
  const report = dialog.querySelector('[data-homework-report]');
  const reportTitle = dialog.querySelector('[data-homework-report-title]');
  const reportCompleted = dialog.querySelector('[data-homework-completed]');
  const reportAccuracy = dialog.querySelector('[data-homework-accuracy]');
  const reportAttempted = dialog.querySelector('[data-homework-attempted]');
  const reportLegacy = dialog.querySelector('[data-homework-legacy]');
  const reportWrong = dialog.querySelector('[data-homework-wrong]');
  const reportWrongList = dialog.querySelector('[data-homework-wrong-list]');

  let homework = null;
  let problemIndex = 0;
  let moveIndex = 0;
  let selected = null;
  let busy = false;
  let completedNow = false;
  let requestVersion = 0;
  let actionVersion = 0;
  let chess = new Chess();
  let view = null;
  let open = false;
  let feedbackSource = '';

  function setFeedback(source, tone = '') {
    feedbackSource = source;
    feedback.textContent = translateText(source);
    feedback.className = `class-homework-feedback${tone ? ` is-${tone}` : ''}`;
  }

  function makeButton(label, className = 'btn btn-ghost btn-sm') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = translateText(label);
    return button;
  }

  function cardButton(root) {
    if (!root) return;
    const button = makeButton('课堂作业', 'btn btn-primary btn-block class-homework-open');
    button.type = 'button';
    button.hidden = true;
    button.addEventListener('click', () => void openDialog());
    root.appendChild(button);
    return button;
  }

  const cardButtons = roots.map(cardButton);

  view = new BoardView(boardHost, {
    onSquarePress(square, event) {
      if (busy || completedNow || !currentProblem()) return;
      if (selected && selected !== square && legalTargets(selected).has(square)) {
        void tryMove(selected, square);
      } else if (isOwnPiece(square)) {
        selected = square;
        view.startDrag(square, event);
        renderBoard();
      } else {
        selected = null;
        renderBoard();
      }
    },
    onDrop(from, to, moved) {
      if (busy || completedNow || !currentProblem() || !moved || from === to) return;
      void tryMove(from, to);
    },
    onSquareActivate(square) {
      if (busy || completedNow || !currentProblem()) return;
      if (selected && selected !== square && legalTargets(selected).has(square)) {
        void tryMove(selected, square);
      } else if (isOwnPiece(square)) {
        selected = square;
        renderBoard();
      } else {
        selected = null;
        renderBoard();
      }
    },
  });
  view.setOrientation(chess.turn());

  function currentProblem() {
    return homework?.problems?.[problemIndex] ?? null;
  }

  function isOwnPiece(square) {
    const piece = chess.get(square);
    return Boolean(piece) && (piece === piece.toUpperCase() ? 'w' : 'b') === chess.turn();
  }

  function legalTargets(square) {
    const targets = new Map();
    for (const move of chess.moves({ square })) targets.set(move.to, Boolean(move.captured));
    return targets;
  }

  function renderBoard() {
    const targets = selected ? legalTargets(selected) : new Map();
    view.render({
      board: chess.board(), selected, targets,
      lastMove: chess.history().at(-1) ?? null,
      checkSquare: null,
    });
  }

  function renderProblemList() {
    problemList.replaceChildren();
    const progress = homeworkProgressMap(homework);
    (homework?.problems ?? []).forEach((problem, index) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'class-homework-problem';
      row.classList.toggle('selected', index === problemIndex);
      const name = document.createElement('span');
      if (problem.title) setUserText(name, problem.title);
      else name.textContent = translateText(`第 ${index + 1} 题`);
      const state = document.createElement('small');
      const solved = Boolean(progress.get(index)?.solved);
      state.textContent = translateText(solved ? '已完成' : '未完成');
      state.className = solved ? 'is-complete' : '';
      row.append(name, state);
      row.addEventListener('click', () => selectProblem(index));
      problemList.appendChild(row);
    });
  }

  function studentRow(student) {
    const row = document.createElement('div');
    row.className = 'class-homework-student';
    const name = document.createElement('span');
    setUserText(name, student.nickname || translateText('学生'));
    const count = document.createElement('strong');
    count.textContent = translateText(`${student.solved} / ${student.total} 题`);
    row.append(name, count);
    return row;
  }

  function renderStudents() {
    students.replaceChildren();
    if (!getIsTeacher()) return;
    const rows = homework?.students ?? [];
    const incomplete = rows.filter((student) => Number(student.solved) < Number(student.total));
    const heading = document.createElement('h3');
    heading.textContent = translateText(`未完成学生（${incomplete.length}）`);
    students.appendChild(heading);
    if (incomplete.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'online-note';
      empty.textContent = translateText(rows.length === 0 ? '还没有学生加入课堂。' : '全部学生都完成了。');
      students.appendChild(empty);
    } else {
      for (const student of incomplete) students.appendChild(studentRow(student));
    }
    if (rows.length > 0) {
      const details = document.createElement('details');
      details.className = 'class-homework-all-students';
      const legend = document.createElement('summary');
      legend.textContent = translateText(`全部学生（${rows.length}）`);
      details.appendChild(legend);
      for (const student of rows) details.appendChild(studentRow(student));
      students.appendChild(details);
    }
  }

  function renderReport() {
    const teacher = getIsTeacher();
    const problem = currentProblem();
    report.hidden = !teacher || !problem;
    if (report.hidden) return;
    const stat = homeworkStatsMap(homework).get(problemIndex);
    const totalStudents = homework?.students?.length ?? 0;
    reportTitle.textContent = translateText(`完成情况 · 第 ${problemIndex + 1} 题`);
    reportCompleted.textContent = translateText(`${stat?.completed ?? 0} / ${totalStudents} 人`);
    reportAccuracy.textContent = stat?.first_attempt_accuracy == null
      ? translateText('暂无记录')
      : `${stat.first_attempt_accuracy}%`;
    reportAttempted.textContent = translateText(`${stat?.attempted ?? 0} / ${totalStudents} 人`);
    reportLegacy.hidden = Number(stat?.recorded_attempts ?? 0) > 0;
    reportWrongList.replaceChildren();
    reportWrong.hidden = !Array.isArray(stat?.common_wrong_moves) || stat.common_wrong_moves.length === 0;
    for (const wrong of stat?.common_wrong_moves ?? []) {
      const item = document.createElement('li');
      const move = document.createElement('code');
      move.textContent = wrong.uci;
      const label = document.createElement('span');
      label.textContent = translateText(`第 ${Number(wrong.move_index) + 1} 步 · ${wrong.count} 次`);
      item.append(move, label);
      reportWrongList.appendChild(item);
    }
  }

  function renderSummary() {
    if (!homework) {
      summary.textContent = translateText('老师还没有布置作业。');
      return;
    }
    const total = homework.problems.length;
    summary.textContent = getIsTeacher()
      ? translateText(`本次作业 ${total} 题 · 重新布置会开始一份新记录`)
      : translateText(`本次作业 ${total} 题 · 你已完成 ${homeworkSolvedCount(homework)} 题`);
  }

  function renderTeacherControls() {
    const teacher = getIsTeacher();
    teacherControls.hidden = !teacher;
    students.hidden = !teacher;
    if (!teacher) return;
    const previous = source.value;
    const options = [
      ['current', translateText('当前题库面板')],
      ...getProblemSetNames().map((name) => [`set:${name}`, name]),
    ];
    source.replaceChildren();
    for (const [value, label] of options) {
      const option = document.createElement('option');
      option.value = value;
      if (value === 'current') option.textContent = label;
      else setUserText(option, label);
      source.appendChild(option);
    }
    source.value = options.some(([value]) => value === previous) ? previous : 'current';
  }

  function render() {
    renderSummary();
    renderProblemList();
    renderStudents();
    renderReport();
    renderTeacherControls();
    const problem = currentProblem();
    workspace.hidden = !problem;
    if (!problem) {
      setFeedback('');
      answer.textContent = '';
      return;
    }
    prompt.replaceChildren();
    if (problem.prompt) prompt.appendChild(userText(problem.prompt));
    else prompt.textContent = translateText('在练习棋盘上走出正确走法。');
    answer.textContent = getIsTeacher()
      ? translateText(`答案：${problem.solution.join(' → ')}`)
      : '';
    renderBoard();
  }

  function restoreProblemPosition(index) {
    if (!homework?.problems?.[index]) return;
    problemIndex = index;
    selected = null;
    completedNow = false;
    promotion.hidden = true;
    const row = homeworkProgressMap(homework).get(index);
    const problem = currentProblem();
    const solutionLength = homeworkSolutionLength(problem);
    moveIndex = row?.solved ? 0 : Math.max(0, Math.min(solutionLength, Number(row?.move_index ?? 0)));
    const fen = moveIndex > 0 && typeof row?.current_fen === 'string'
      ? row.current_fen
      : homeworkCurrentFen(problem, moveIndex);
    if (!fen) return;
    chess = new Chess(fen);
    view.setOrientation(chess.turn());
  }

  function selectProblem(index) {
    if (!homework?.problems?.[index]) return;
    requestVersion += 1;
    actionVersion += 1;
    restoreProblemPosition(index);
    busy = false;
    assignBtn.disabled = false;
    setFeedback('');
    render();
  }

  async function loadHomework() {
    const code = getCode();
    if (!code) return;
    const version = ++requestVersion;
    actionVersion += 1;
    busy = false;
    assignBtn.disabled = false;
    const reply = await getClassHomework(code, { fetchImpl });
    if (version !== requestVersion || getCode() !== code) return;
    if (!reply.ok) {
      showToast(problemText(reply));
      return;
    }
    homework = reply.homework;
    if (!currentProblem()) render();
    else {
      restoreProblemPosition(problemIndex);
      render();
    }
  }

  async function openDialog() {
    if (!getCode()) return;
    open = true;
    renderTeacherControls();
    if (!dialog.open) dialog.showModal();
    await loadHomework();
  }

  function closeDialog() {
    open = false;
    requestVersion += 1;
    actionVersion += 1;
    busy = false;
    assignBtn.disabled = false;
    if (dialog.open) dialog.close();
  }

  async function assign() {
    if (busy || !getIsTeacher()) return;
    const selectedSource = source.value;
    const problems = selectedSource === 'current'
      ? getCurrentProblems()
      : loadProblemSet(selectedSource.slice(4));
    const title = titleInput.value.trim();
    if (!Array.isArray(problems) || problems.length === 0) {
      showToast(translateText('先导入或选择一组题目。'));
      return;
    }
    if (!title) {
      showToast(translateText('给这次作业起个名字。'));
      titleInput.focus();
      return;
    }
    const code = getCode();
    const version = actionVersion;
    busy = true;
    assignBtn.disabled = true;
    try {
      const reply = await assignClassHomework(
        code, title, homeworkProblemsForAssignment(problems), { fetchImpl },
      );
      if (version !== actionVersion || getCode() !== code) return;
      if (!reply.ok) {
        showToast(problemText(reply));
        return;
      }
      homework = reply.homework;
      titleInput.value = '';
      selectProblem(0);
      showToast(translateText('作业已布置，学生打开课堂作业就能看到。'));
    } finally {
      if (version === actionVersion) {
        busy = false;
        assignBtn.disabled = false;
      }
    }
  }

  function choosePromotion(from, to) {
    const choices = chess.moves({ square: from }).filter((move) => move.to === to && move.promotion);
    if (choices.length === 0) {
      void tryMove(from, to);
      return;
    }
    promotion.replaceChildren();
    for (const [piece, label] of PROMOTIONS) {
      if (!choices.some((move) => move.promotion === piece)) continue;
      const button = makeButton(label, 'btn btn-ghost btn-sm');
      button.dataset.piece = piece;
      button.addEventListener('click', () => {
        promotion.hidden = true;
        void tryMove(from, to, piece);
      });
      promotion.appendChild(button);
    }
    promotion.hidden = false;
  }

  async function tryMove(from, to, promotionPiece = null) {
    if (busy || completedNow || !currentProblem()) return;
    if (!promotionPiece) {
      const needsPromotion = chess.moves({ square: from }).some((move) => move.to === to && move.promotion);
      if (needsPromotion) {
        choosePromotion(from, to);
        return;
      }
    }
    const move = chess.move({
      from, to, promotion: promotionPiece || undefined,
    });
    if (!move) return;
    const code = getCode();
    const homeworkId = homework.id;
    const version = actionVersion;
    selected = null;
    promotion.hidden = true;
    busy = true;
    renderBoard();
    const uci = homeworkUci(move);
    try {
      const reply = await attemptClassHomework(
        code, homeworkId, problemIndex, moveIndex, uci, { fetchImpl },
      );
      if (version !== actionVersion || getCode() !== code) {
        if (currentProblem()) restoreProblemPosition(problemIndex);
        return;
      }
      if (!reply.ok) {
        restoreProblemPosition(problemIndex);
        setFeedback(problemText(reply), 'error');
        if (reply.code === 'stale_homework_attempt') await loadHomework();
        return;
      }
      if (reply.homework) homework = reply.homework;
      if (reply.correct) {
        moveIndex += 1;
        if (moveIndex >= homeworkSolutionLength(currentProblem())) {
          completedNow = true;
          setFeedback('正确！这道题完成了。', 'correct');
        } else {
          setFeedback('正确！继续走下一步。', 'correct');
        }
      } else {
        restoreProblemPosition(problemIndex);
        setFeedback('不对，再想想。', 'error');
      }
      render();
    } finally {
      if (version === actionVersion) {
        busy = false;
        renderBoard();
      }
    }
  }

  function handleLanguageChange() {
    for (const button of cardButtons) button.textContent = translateText('课堂作业');
    if (!open) return;
    for (const button of promotion.querySelectorAll('button')) {
      const choice = PROMOTIONS.find(([piece]) => piece === button.dataset.piece);
      if (choice) button.textContent = translateText(choice[1]);
    }
    if (feedbackSource) feedback.textContent = translateText(feedbackSource);
    render();
  }

  window.addEventListener('chess-language-change', handleLanguageChange);
  refreshBtn.addEventListener('click', () => void loadHomework());
  closeBtn.addEventListener('click', closeDialog);
  dialog.addEventListener('close', () => {
    open = false;
    requestVersion += 1;
    actionVersion += 1;
  });
  source.addEventListener('change', () => {
    titleInput.value = source.value.startsWith('set:') ? source.value.slice(4) : '';
  });
  assignBtn.addEventListener('click', () => void assign());

  renderTeacherControls();

  return {
    refreshCard() {
      for (const button of cardButtons) button.hidden = !getCode();
    },
    reset() {
      homework = null;
      closeDialog();
      this.refreshCard();
    },
    destroy() {
      window.removeEventListener('chess-language-change', handleLanguageChange);
      closeDialog();
      for (const button of cardButtons) button.remove();
    },
    isOpen: () => open,
  };
}
