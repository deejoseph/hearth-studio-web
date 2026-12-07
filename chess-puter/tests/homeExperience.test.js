import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const html = read('../index.html');
const css = read('../src/style.css');
const main = read('../src/main.js');
const htaccess = read('../public/.htaccess');
const manifest = read('../public/site-v2.webmanifest');

describe('首页体验契约', () => {
  it('页面标题、分享标题和品牌标题统一', () => {
    expect(html).toMatch(/<title>免费国际象棋<\/title>/);
    expect(html).toMatch(/<meta property="og:title" content="免费国际象棋"/);
    expect(html).toMatch(/<meta name="twitter:title" content="免费国际象棋"/);
    expect(html).toContain('"name": "免费国际象棋"');
    expect(html).toContain('<h1 class="brand-name">免费国际象棋</h1>');
    expect(manifest).toContain('"name": "免费国际象棋"');
    expect(manifest).toContain('"short_name": "免费国际象棋"');
  });

  it('CSP 允许按 LF 归一后的主题内联脚本', () => {
    const scripts = html.match(/<script>([\s\S]*?)<\/script>/g) ?? [];
    expect(scripts.length).toBeGreaterThan(0);
    for (const tag of scripts) {
      const source = tag.slice('<script>'.length, -'</script>'.length).replace(/\r\n?/g, '\n');
      const hash = createHash('sha256').update(source, 'utf8').digest('base64');
      expect(htaccess).toContain(`sha256-${hash}`);
    }
  });

  it('品牌用整张 logo 图取代马头图标和域名小字', () => {
    expect(html).toContain('<span class="brand-mark"><img src="icon-128.png"');
    expect(html).not.toContain('brand-domain');
    expect(html).not.toContain('ichessgeek.com</span>');
    const mark = css.match(/^\.brand-mark img \{[\s\S]*?^\}/m)?.[0];
    expect(mark).toContain('border-radius');
  });

  it('平台亮点默认选中，教练课件默认隐藏且具备完整 ARIA 状态', () => {
    const learnTab = html.match(/<button[^>]*id="learn-tab"[^>]*>/)?.[0];
    const promoTab = html.match(/<button[^>]*id="promo-tab"[^>]*>/)?.[0];
    const coachTab = html.match(/<button[^>]*id="coach-course-tab"[^>]*>/)?.[0];
    const learnPanel = html.match(/<div[^>]*id="learn-panel"[^>]*>/)?.[0];
    const promoPanel = html.match(/<div[^>]*id="platform-promo-panel"[^>]*>/)?.[0];
    const coachPanel = html.match(/<div[^>]*id="coach-course-panel"[^>]*>/)?.[0];
    expect(learnTab).toContain('aria-selected="false"');
    expect(learnTab).toContain('tabindex="-1"');
    expect(promoTab).toContain('aria-selected="true"');
    expect(promoTab).toContain('tabindex="0"');
    expect(learnPanel).toContain('hidden');
    expect(promoPanel).not.toContain('hidden');
    expect(coachTab).toContain('aria-controls="coach-course-panel"');
    expect(coachTab).toContain('hidden');
    expect(coachPanel).toContain('aria-labelledby="coach-course-tab"');
    expect(coachPanel).toContain('hidden');
    expect(html).toContain('id="coach-import-container"');
  });

  it('平台亮点说明云课堂跨设备且无需安装', () => {
    expect(html).toContain('<strong>云课堂</strong>，不用安装任何软件，彻底消除软件成本，走到哪里都可以上课，电脑、平板、手机都支持，有网络就能上课。');
  });

  it('教程与亮点卡片使用金色渐变，并保留暗色主题样式', () => {
    const card = css.match(/^\.learn-panes \{[\s\S]*?^\}/m)?.[0];
    expect(card).toContain('border: 1px solid #e3bb57');
    expect(card).toContain('linear-gradient(135deg, #fff8e6');
    expect(css).toContain(":root[data-theme='dark'] .learn-panes");
  });

  it('人数标注为展示数据并接入定时更新', () => {
    expect(html).toContain('aria-label="社区人数（展示数据）"');
    expect(html).toContain('展示数据 · 自动更新');
    expect(main).toContain('mountCommunityPresence();');
  });

  it('画笔栏提供三套棋盘、四套棋子和音效开关', () => {
    const boardSelect = html.match(/<select id="board-style-select"[\s\S]*?<\/select>/)?.[0];
    const pieceSelect = html.match(/<select id="piece-style-select"[\s\S]*?<\/select>/)?.[0];
    expect(boardSelect?.match(/<option /g)).toHaveLength(3);
    expect(pieceSelect?.match(/<option /g)).toHaveLength(4);
    expect(html).toContain('id="sound-btn"');
    expect(html).toContain('aria-pressed="true"');
  });

  it('外观与音效设置持久化，控件事件已接线', () => {
    expect(main).toContain('boardStyle,');
    expect(main).toContain('pieceStyle,');
    expect(main).toContain('sound: soundEnabled,');
    expect(main).toContain("els.boardStyleSelect.addEventListener('change'");
    expect(main).toContain("els.pieceStyleSelect.addEventListener('change'");
    expect(main).toContain("els.soundBtn.addEventListener('click'");
    expect(main).toContain("window.addEventListener('pointerdown', unlockMoveAudio");
  });

  it('同一局面重复渲染不重复播音，导入棋谱不误播最后一手', () => {
    expect(main).toContain('if (plies === announcedPlies) return;');
    expect(main).toContain('playMoveSound(moveSoundKind(lastMove, end ? { ...status, over: true } : status));');
    expect(main).toContain('announcedPlies = 0;');
    expect(main).toContain('announcedPlies = game.history().length;');
  });

  it('开局识别同时报在分析区和走法区上面一行', () => {
    const panel = html.match(/<section class="analysis hidden" id="analysis-panel"[\s\S]*?<\/section>/)?.[0];
    expect(panel).toContain('id="opening-row"');
    expect(panel).toContain('id="opening-code"');
    expect(panel).toContain('id="opening-name"');

    // 他要的那一行：分析/复盘/题库三个按键下面、棋谱上面，走一步就报名字。
    const underModes = html.slice(html.indexOf('id="analysis-btn"'), html.indexOf('id="move-list"'));
    expect(underModes).toContain('id="moves-opening"');
    expect(underModes).toContain('id="moves-opening-name"');
    expect(underModes).toContain('id="moves-opening-code"');

    expect(main).toContain("import { identifyOpening } from './game/opening.js';");
    expect(main).toContain('renderOpening();');
    expect(main).toContain('paintMovesOpening(opening, label);');
    // 按棋盘上看到的那几手识别（翻回第 6 手报第 6 手的开局），不能只看完整主线。
    expect(main).toContain('identifyOpening(gameOrigin, game.history().slice(0, viewPlies()))');
    expect(css).toContain('.opening-row {');
    expect(css).toContain('.moves-opening {');
  });

  it('英文界面显示官方开局名，不靠词典逐条覆盖中文族名', () => {
    expect(main).toContain("import { fillText, getLanguage, initI18n");
    expect(main).toContain(': getLanguage() === \'en\' ? opening.officialName : opening.name;');
    expect(main).toContain("window.addEventListener('chess-language-change', renderOpening);");
  });
});
