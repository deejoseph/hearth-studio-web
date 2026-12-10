/**
 * PGN/FEN parser for importing games and positions.
 *
 * Handles the standard PGN format:
 * - Tag pairs: [Event "Name"]
 * - Movetext: 1. e4 e5 2. Nf3
 * - Comments: {comment}
 * - Variations: (variation)
 * - NAGs: $1
 * - Results: 1-0, 0-1, 1/2-1/2, *
 *
 * Also handles FEN strings for direct position import.
 */

export const RESULTS = ['1-0', '0-1', '1/2-1/2', '*'];

/**
 * Parse a PGN string into structured data.
 *
 * 宽松模式（默认，棋盘导入用）读不懂的 token 静静丢掉，返回形状只有四个键。
 * 严格模式（上传通道用）把每一个读不懂的 token 记进 `rejected`
 * （{ ply, token }），由调用方整份拒绝 —— 上传一局"少了半步"的棋，
 * 比明确说"第 23 步读不懂"糟糕得多。
 *
 * @param {string} pgn - the PGN text
 * @param {{ strict?: boolean }} [options]
 * @returns {{ tags: Object<string, string>, moves: string[], comments: string[], result: string,
 *            rejected?: Array<{ ply: number, token: string }> }}
 */
export function parsePgn(pgn, { strict = false } = {}) {
  const tags = {};
  const moves = [];
  const comments = [];
  const rejected = [];
  let result = '*';

  // Normalize line endings
  const text = pgn.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // Split into tag section and movetext section
  const sections = text.split(/\n\n+/);
  let tagSection = '';
  let moveSection = '';

  for (const section of sections) {
    if (section.trim().startsWith('[')) {
      tagSection += section + '\n';
    } else {
      moveSection += section + '\n';
    }
  }

  // Parse tags
  const tagRegex = /\[(\w+)\s+"([^"]*)"\]/g;
  let match;
  while ((match = tagRegex.exec(tagSection)) !== null) {
    tags[match[1]] = match[2];
  }

  // Parse movetext
  const tokens = tokenize(moveSection);
  let ply = 0;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];

    // Result marker
    if (RESULTS.includes(token)) {
      result = token;
      continue;
    }

    // Comment
    if (token.startsWith('{') && token.endsWith('}')) {
      if (ply > 0) {
        comments[ply - 1] = token.slice(1, -1).trim();
      }
      continue;
    }

    // NAG (Numeric Annotation Glyph)
    if (token.startsWith('$')) {
      // Store NAG with the previous move
      if (ply > 0) {
        comments[ply - 1] = (comments[ply - 1] || '') + ` ${token}`;
      }
      continue;
    }

    // Variation (nested parentheses): skipped, the main line goes on without it.
    // tokenize() 把配平的一整对括号合成**一个** token（`(1... c5 2. Nf3)`），所以
    // 得先看手上这个自己收没收口，再往外数 —— 只有嵌套时它才被拆成好几段。少了
    // 这一步，跳过会一路吃到下一个 ')' 为止，把主线后半段连同结果一起吞掉。
    if (token.startsWith('(')) {
      let depth = token.endsWith(')') ? 0 : 1;
      while (depth > 0 && i + 1 < tokens.length) {
        i++;
        if (tokens[i].startsWith('(')) depth++;
        if (tokens[i].endsWith(')')) depth--;
      }
      continue;
    }

    // 回合号 / 省略号 / 单独成词的评判标记：不是走法，也不算"读不懂"
    if (isSkippableToken(token)) continue;

    // Move (SAN notation)
    const san = normalizeSanToken(token);
    if (isValidSan(san)) {
      moves[ply] = san;
      ply++;
      continue;
    }
    // 宽松模式照旧丢掉；严格模式记下来交给调用方整份拒绝
    if (strict) rejected.push({ ply, token });
  }

  const parsed = { tags, moves, comments, result };
  if (strict) parsed.rejected = rejected;
  return parsed;
}

/**
 * 纯回合号、省略号、单独成词的 '!'/'?'、'e.p.' 和评价符号（+- 之类）。
 * 这些不是走法，但也不是"这局棋读不懂" —— 跳过它们不算丢棋。
 */
function isSkippableToken(token) {
  if (/^\d+\.+$/.test(token)) return true; // 1. / 1... / 23.
  if (/^\.+$/.test(token)) return true; // ...
  if (/^[!?]+$/.test(token)) return true; // !? 单独成词
  if (/^e\.?p\.?$/i.test(token)) return true; // e.p.
  return EVAL_MARKS.has(token); // += / +/- / =/+ / ∞ 之类
}

const EVAL_MARKS = new Set(['=', '+=', '=+', '+/-', '-/+', '+/=', '=/+', '+-', '-+', '∞', '⩲', '⩱']);

/**
 * 不同站点导出的"合法但写法不标准"的走法归一到一种写法：
 *   - 粘在走法上的回合号：`1.e4` / `1...c5` / `12.Nf3`
 *   - 粘在走法上的 NAG 与评判：`e4$1` / `Nf3!?` / `Qxd5??`
 *   - 吃过路兵的尾巴：`exd6e.p.`
 *   - 零和字母的易位：`0-0` / `o-o` → `O-O`
 *   - 不带等号的升变：`e8Q` / `exd8q+` → `e8=Q` / `exd8=Q+`
 * 已经是标准写法的原样返回（大小写和 +/# 都不动）。
 *
 * @param {string} token
 * @returns {string}
 */
export function normalizeSanToken(token) {
  let text = String(token ?? '').trim();
  text = text.replace(/^(?:\d+\.{1,3}|\.{3})/, '');
  text = text.replace(/\$[0-9]+$/, '').replace(/[!?]+$/, '');
  text = text.replace(/e\.?p\.?$/i, '');
  if (/^0-0(-0)?[+#]?$/.test(text)) text = text.replace(/0/g, 'O');
  else if (/^o-o(-o)?[+#]?$/i.test(text)) text = text.toUpperCase();
  const promotion = /^([a-h](?:x[a-h])?[18])([qrbnQRBN])([+#]?)$/.exec(text);
  if (promotion) {
    text = `${promotion[1]}=${promotion[2].toUpperCase()}${promotion[3]}`;
  }
  return text;
}

/**
 * Tokenize movetext into an array of strings.
 * Handles comments, variations, and whitespace.
 */
function tokenize(text) {
  const tokens = [];
  let current = '';
  let inComment = false;
  let inVariation = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (ch === '{') {
      if (current.trim()) tokens.push(current.trim());
      current = '{';
      inComment = true;
    } else if (ch === '}' && inComment) {
      current += '}';
      tokens.push(current);
      current = '';
      inComment = false;
    } else if (ch === '(') {
      if (current.trim()) tokens.push(current.trim());
      current = '(';
      inVariation++;
    } else if (ch === ')' && inVariation > 0) {
      current += ')';
      tokens.push(current);
      current = '';
      inVariation--;
    } else if (/\s/.test(ch) && !inComment && inVariation === 0) {
      if (current.trim()) tokens.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }

  if (current.trim()) tokens.push(current.trim());
  return tokens;
}

/**
 * Check if a token looks like valid SAN (Standard Algebraic Notation).
 * This is a simplified check — a full validator would verify against the position.
 */
function isValidSan(token) {
  // Basic SAN patterns:
  // - Pawn moves: e4, exd5, e8=Q
  // - Piece moves: Nf3, Bxe5, O-O, O-O-O
  // - With check/mate: e4+, Nf3#
  // - With disambiguation: Nbd2, R1e3
  const sanPattern = /^[PNBRQK]?[a-h]?[1-8]?x?[a-h][1-8](=[PNBRQK])?[+#]?$/;
  const castlingPattern = /^O-O(-O)?[+#]?$/;
  return sanPattern.test(token) || castlingPattern.test(token);
}

/**
 * Parse a FEN string and validate it.
 *
 * @param {string} fen - the FEN string
 * @returns {{ valid: boolean, fen: string }}
 */
export function parseFen(fen) {
  const trimmed = fen.trim();
  const parts = trimmed.split(/\s+/);

  // FEN has 6 fields: position, active color, castling, en passant, halfmove, fullmove
  if (parts.length !== 6) {
    return { valid: false, fen: '' };
  }

  // Basic validation of the position field
  const rows = parts[0].split('/');
  if (rows.length !== 8) {
    return { valid: false, fen: '' };
  }

  // Validate active color
  if (!['w', 'b'].includes(parts[1])) {
    return { valid: false, fen: '' };
  }

  return { valid: true, fen: trimmed };
}

/**
 * 这盘棋的开局位置：[FEN] 标签里那个，没有就用标准开局。
 *
 * 按 PGN 标准，带 [FEN] 就该带 [SetUp "1"]；现实里的导出常常漏掉 SetUp，
 * 而这时候忽略 FEN 会把整盘分析挪到错误的起点上 —— 所以只在明确的
 * [SetUp "0"] 面前才放弃它。
 *
 * @param {Object<string, string>} tags parsePgn 解析出的标签
 * @returns {string | null} 可用的 FEN，否则 null
 */
export function startFenFromTags(tags) {
  if (!tags || tags.SetUp === '0') return null;
  const fen = String(tags.FEN || '').trim();
  const parts = fen.split(/\s+/);
  if (parts.length < 4 || parts.length > 6) return null;
  if (!parts[0].includes('/') || !['w', 'b'].includes(parts[1])) return null;
  return fen;
}

/**
 * Detect whether a string is PGN or FEN.
 *
 * @param {string} text - the input text
 * @returns {'pgn' | 'fen' | 'unknown'}
 */
export function detectFormat(text) {
  const trimmed = text.trim();

  // FEN: 6 fields separated by whitespace, first field contains '/', second is 'w' or 'b'
  const parts = trimmed.split(/\s+/);
  if (parts.length === 6 && parts[0].includes('/') && (parts[1] === 'w' || parts[1] === 'b')) {
    return 'fen';
  }

  // PGN: starts with '[' (tag) or contains move numbers
  if (trimmed.startsWith('[') || /\d+\.\s+[PNBRQK]?[a-h]/.test(trimmed)) {
    return 'pgn';
  }

  return 'unknown';
}
