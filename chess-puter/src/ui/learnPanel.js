/**
 * 自学教程的界面：左边那张卡上的七个按钮 + 一个读正文的对话框。
 *
 * 教程对所有人开放 —— 这里不查登录、不查教练资格，也不发任何请求。
 * 正文在 game/learnContent.js 里，这一层只管摆出来和翻页。
 */

import { LEARN_TOPICS, learnTopicProgress } from '../game/learnContent.js';
import { getAllProgress, getReadTopics, markTopicRead, recordAttempt } from '../game/tacticsStore.js';
import { SETUP_QUIZ_ID, mountSetupQuiz } from './setupQuiz.js';
import { COORDINATE_QUIZ_ID, mountCoordinateQuiz } from './coordinateQuiz.js';
import { PIECE_RANGE_QUIZ_ID, mountPieceRangeQuiz } from './pieceRangeQuiz.js';

const $ = (id) => document.getElementById(id);
const FOLD_KEY = 'chess-learn-folded';
const QUIZ_MOUNTS = {
  [SETUP_QUIZ_ID]: mountSetupQuiz,
  [COORDINATE_QUIZ_ID]: mountCoordinateQuiz,
  [PIECE_RANGE_QUIZ_ID]: mountPieceRangeQuiz,
};

function loadFold() {
  try {
    return localStorage.getItem(FOLD_KEY) === '1';
  } catch {
    return false;
  }
}

function saveFold(folded) {
  try {
    localStorage.setItem(FOLD_KEY, folded ? '1' : '0');
  } catch {
    // 存储不可用时折叠只在本次页面里生效
  }
}

function progressLabel(progress) {
  if (progress.complete) return '已完成';
  if (progress.total === 0) return '阅读课';
  return `练习 ${progress.solved}/${progress.total}`;
}

function practiceEntry(button, ids) {
  const entry = document.createElement('div');
  entry.className = 'learn-practice-entry';
  const status = document.createElement('p');
  status.className = 'learn-practice-state';
  entry.append(button, status);
  const update = () => {
    const progress = getAllProgress();
    const solved = ids.filter((id) => progress[id]?.solved).length;
    const complete = solved === ids.length;
    status.classList.toggle('is-complete', complete);
    status.textContent = `${complete ? '已完成' : '未完成'} · ${solved}/${ids.length}`;
  };
  update();
  return { entry, update };
}

export function mountLearnPanel({ onPractice, canAccessCoach = () => false, onCoachBlocked = () => {} } = {}) {
  const card = $('learn-card');
  const dialog = $('learn-dialog');
  const el = {
    step: $('learn-dialog-step'),
    title: $('learn-dialog-title'),
    body: $('learn-dialog-body'),
    prev: $('learn-prev-btn'),
    next: $('learn-next-btn'),
    close: $('learn-close-btn'),
  };

  let current = 0;
  let practiceStatus = null;
  let practiceButton = null;
  let practiceEntries = [];
  let quizButtons = new Map();

  const tabs = [$('learn-tab'), $('promo-tab'), $('coach-course-tab')];
  const panels = [$('learn-panel'), $('platform-promo-panel'), $('coach-course-panel')];
  const panes = $('learn-panes');
  const foldButton = $('learn-fold-btn');
  let activeTab = tabs[1];
  let coachAllowed = false;
  let folded = loadFold();

  // 折叠只收起正文，标签行本身常驻 —— 自学入口一直都在，用户看过就可以把它收小，
  // 把整列高度让给走法区（宽屏教学时要同时看到棋盘和完整棋谱）。
  function paintFold() {
    panes.classList.toggle('is-folded', folded);
    foldButton.setAttribute('aria-expanded', String(!folded));
    foldButton.title = folded ? '展开学习卡片' : '折叠学习卡片';
    foldButton.setAttribute('aria-label', foldButton.title);
  }

  function setFold(next) {
    folded = Boolean(next);
    saveFold(folded);
    paintFold();
  }

  function selectTab(active) {
    if (!active || active.hidden) return false;
    if (active === tabs[2] && !canAccessCoach()) {
      onCoachBlocked();
      return false;
    }
    activeTab = active;
    for (let index = 0; index < tabs.length; index += 1) {
      const selected = tabs[index] === active;
      tabs[index].classList.toggle('is-active', selected);
      tabs[index].setAttribute('aria-selected', String(selected));
      tabs[index].tabIndex = selected ? 0 : -1;
      panels[index].hidden = !selected;
    }
    return true;
  }

  function syncCoachAccess(allowed) {
    coachAllowed = Boolean(allowed);
    tabs[2].hidden = false;
    if (!coachAllowed && activeTab === tabs[2]) selectTab(tabs[1]);
    panels[2].hidden = !coachAllowed || activeTab !== tabs[2];
    return coachAllowed;
  }

  for (let index = 0; index < tabs.length; index += 1) {
    tabs[index].addEventListener('click', () => {
      // 折叠状态下点页签（包括当前页签）就是"我要看内容"，顺手展开。
      if (selectTab(tabs[index]) && folded) setFold(false);
    });
    tabs[index].addEventListener('keydown', (event) => {
      const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!delta) return;
      event.preventDefault();
      const visible = tabs.filter((tab) => !tab.hidden);
      const current = visible.indexOf(tabs[index]);
      if (current < 0) return;
      const next = visible[(current + delta + visible.length) % visible.length];
      if (selectTab(next)) {
        if (folded) setFold(false);
        next.focus();
      }
    });
  }
  foldButton.addEventListener('click', () => setFold(!folded));
  selectTab(tabs[1]);
  syncCoachAccess(canAccessCoach());
  paintFold();

  function paintCard() {
    const progress = getAllProgress();
    const readTopics = getReadTopics();
    for (const button of card.querySelectorAll('[data-learn-topic]')) {
      const topic = LEARN_TOPICS.find((item) => item.id === button.dataset.learnTopic);
      if (!topic) continue;
      const state = learnTopicProgress(topic, progress, readTopics);
      const label = document.createElement('span');
      label.textContent = topic.label;
      const badge = document.createElement('span');
      badge.className = 'learn-topic-progress';
      badge.textContent = progressLabel(state);
      button.replaceChildren(label, badge);
      button.classList.toggle('is-complete', state.complete);
      button.setAttribute('aria-label', `${topic.label}，${progressLabel(state)}`);
    }
  }

  function updatePractice(topic) {
    const progress = getAllProgress();
    const state = learnTopicProgress(topic, progress, getReadTopics());
    practiceStatus.textContent = state.total > 0 ? `本节 ${state.solved}/${state.total} 已完成` : '本节阅读课';
    practiceStatus.classList.toggle('is-complete', state.complete);
    if (practiceButton) {
      const practiceState = learnTopicProgress({ practiceIds: topic.practiceIds }, progress);
      practiceButton.textContent = `${practiceState.complete ? '再练一次' : '练一练'}：${topic.label}`;
    }
    for (const quiz of topic.quizzes ?? []) {
      const button = quizButtons.get(quiz.id);
      if (button) button.textContent = progress[quiz.id]?.solved ? `再测一次：${quiz.label}` : `开始${quiz.label}：${topic.label}`;
    }
    for (const update of practiceEntries) update();
  }

  function paint() {
    dialog.classList.remove('quiz-open');
    const topic = LEARN_TOPICS[current];
    el.prev.classList.remove('hidden');
    el.next.classList.remove('hidden');
    el.title.textContent = topic.title;
    el.step.textContent = `第 ${current + 1} / ${LEARN_TOPICS.length} 节`;

    el.body.replaceChildren();
    const lead = document.createElement('p');
    lead.className = 'learn-lead';
    lead.textContent = topic.lead;
    el.body.appendChild(lead);

    if (topic.mnemonic) {
      const mnemonic = document.createElement('div');
      mnemonic.className = 'learn-mnemonic';
      const heading = document.createElement('strong');
      heading.textContent = topic.mnemonicTitle ?? '口诀';
      const list = document.createElement('ul');
      for (const item of topic.mnemonic) {
        const line = document.createElement('li');
        line.textContent = item;
        list.appendChild(line);
      }
      mnemonic.append(heading, list);
      el.body.appendChild(mnemonic);
    }

    practiceStatus = document.createElement('p');
    practiceStatus.className = 'learn-practice-status';
    el.body.appendChild(practiceStatus);

    for (const section of topic.sections) {
      const heading = document.createElement('h3');
      heading.textContent = section.heading;
      el.body.appendChild(heading);

      const list = document.createElement('ul');
      for (const item of section.items) {
        const line = document.createElement('li');
        line.textContent = item;
        list.appendChild(line);
      }
      el.body.appendChild(list);
    }

    practiceButton = null;
    practiceEntries = [];
    quizButtons = new Map();
    for (const quiz of topic.quizzes ?? []) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-primary learn-practice';
      button.dataset.quizId = quiz.id;
      button.addEventListener('click', () => openQuiz(topic, quiz));
      quizButtons.set(quiz.id, button);
      const practice = practiceEntry(button, [quiz.id]);
      practiceEntries.push(practice.update);
      el.body.appendChild(practice.entry);
    }
    if (onPractice && topic.practiceIds?.length) {
      practiceButton = document.createElement('button');
      practiceButton.type = 'button';
      practiceButton.className = `btn ${topic.quizzes?.length ? 'btn-ghost' : 'btn-primary'} learn-practice`;
      practiceButton.addEventListener('click', () => onPractice(topic.id));
      const practice = practiceEntry(practiceButton, topic.practiceIds);
      practiceEntries.push(practice.update);
      el.body.appendChild(practice.entry);
    }
    if (!topic.practiceIds?.length && !topic.quizzes?.length) {
      const readButton = document.createElement('button');
      readButton.type = 'button';
      readButton.className = 'btn btn-ghost learn-practice learn-read-complete';
      const complete = learnTopicProgress(topic, getAllProgress(), getReadTopics()).complete;
      readButton.textContent = complete ? '已完成' : '我已读完，标记完成';
      readButton.disabled = complete;
      readButton.addEventListener('click', () => {
        markTopicRead(topic.id);
        paintCard();
        paint();
      });
      el.body.appendChild(readButton);
    }
    updatePractice(topic);

    el.body.scrollTop = 0;
  }

  function openQuiz(topic, quizConfig) {
    dialog.classList.add('quiz-open');
    el.title.textContent = `${quizConfig.label}：${topic.label}`;
    el.prev.classList.add('hidden');
    el.next.classList.add('hidden');
    el.body.replaceChildren();

    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'btn btn-ghost btn-sm learn-quiz-back';
    back.textContent = '← 返回教程';
    back.addEventListener('click', () => paint());

    const quiz = QUIZ_MOUNTS[quizConfig.id]({
      onComplete: () => {
        recordAttempt(quizConfig.id, true);
        paintCard();
      },
    });
    el.body.append(back, quiz);
    el.body.scrollTop = 0;
  }

  function open(id) {
    const index = LEARN_TOPICS.findIndex((topic) => topic.id === id);
    current = index >= 0 ? index : 0;
    paint();
    if (!dialog.open) dialog.showModal();
  }

  function step(delta) {
    current = (current + delta + LEARN_TOPICS.length) % LEARN_TOPICS.length;
    paint();
  }

  for (const button of card.querySelectorAll('[data-learn-topic]')) {
    button.addEventListener('click', () => open(button.dataset.learnTopic));
  }
  el.prev.addEventListener('click', () => step(-1));
  el.next.addEventListener('click', () => step(1));
  el.close.addEventListener('click', () => dialog.close());

  paintCard();

  return {
    open,
    syncCoachAccess,
    refresh() {
      paintCard();
      if (dialog.open) updatePractice(LEARN_TOPICS[current]);
    },
  };
}