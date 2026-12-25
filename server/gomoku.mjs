/**
 * 五子棋规则、棋盘文本、提示词与回复解析（服务端）。
 * 浏览器端 public/js/gomoku-core.js 有同款实现，改这里记得同步改那边。
 */

export const SIZE = 15;
export const COLS = 'ABCDEFGHIJKLMNO';

export const DEPTHS = [
  { id: 'off', label: '不思考', short: '关', budget: 0 },
  { id: 'low', label: '轻度思考', short: '低', budget: 1024 },
  { id: 'mid', label: '标准思考', short: '中', budget: 4096 },
  { id: 'high', label: '深度思考', short: '高', budget: 8192 },
];

export function depthInfo(id) {
  return DEPTHS.find((d) => d.id === id) || DEPTHS[0];
}

export function emptyBoard() {
  return new Array(SIZE * SIZE).fill(0);
}

/** r: 0 为最上面一行，14 为最下面一行；显示行号 = SIZE - r（1 在最下，15 在最上） */
export function coordOf(r, c) {
  return `${COLS[c]}${SIZE - r}`;
}

export function parseCoord(str) {
  const m = String(str || '').trim().match(/^([A-Oa-o])\s*([1-9]|1[0-5])$/);
  if (!m) return null;
  const c = COLS.indexOf(m[1].toUpperCase());
  const r = SIZE - Number(m[2]);
  if (c < 0 || r < 0 || r >= SIZE) return null;
  return { r, c };
}

export function sideColor(side) {
  return side === 'black' ? 1 : 2;
}

export function sideName(side) {
  return side === 'black' ? '黑方' : '白方';
}

export function boardText(board) {
  const lines = [];
  lines.push(`     ${COLS.split('').join(' ')}`);
  for (let r = 0; r < SIZE; r += 1) {
    const rowLabel = String(SIZE - r).padStart(2, ' ');
    const cells = [];
    for (let c = 0; c < SIZE; c += 1) {
      const v = board[r * SIZE + c];
      cells.push(v === 1 ? '●' : v === 2 ? '○' : '·');
    }
    lines.push(`${rowLabel}   ${cells.join(' ')}`);
  }
  return lines.join('\n');
}

/** 检查 (r,c) 落子后是否连成五子；返回获胜连线坐标数组或 null */
export function checkWin(board, r, c, color) {
  const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
  for (const [dr, dc] of dirs) {
    const line = [{ r, c }];
    for (const sign of [1, -1]) {
      let rr = r + dr * sign;
      let cc = c + dc * sign;
      while (rr >= 0 && rr < SIZE && cc >= 0 && cc < SIZE && board[rr * SIZE + cc] === color) {
        line.push({ r: rr, c: cc });
        rr += dr * sign;
        cc += dc * sign;
      }
    }
    if (line.length >= 5) return line;
  }
  return null;
}

export function isBoardFull(board) {
  return board.every((v) => v !== 0);
}

/** 兜底落子：优先天元，其次离天元最近的空位 */
export function fallbackMove(board) {
  const center = Math.floor(SIZE / 2);
  if (board[center * SIZE + center] === 0) return { r: center, c: center };
  let best = null;
  let bestD = Infinity;
  for (let r = 0; r < SIZE; r += 1) {
    for (let c = 0; c < SIZE; c += 1) {
      if (board[r * SIZE + c] !== 0) continue;
      const d = Math.abs(r - center) + Math.abs(c - center);
      if (d < bestD) {
        bestD = d;
        best = { r, c };
      }
    }
  }
  return best || { r: center, c: center };
}

export function buildSystemPrompt(side, prompt) {
  const me = side === 'black' ? '黑方（执黑 ●，先手）' : '白方（执白 ○，后手）';
  const extra = String(prompt || '').trim();
  return [
    '你正在参加一场 AI 五子棋对决：15×15 棋盘，横、竖、斜任意方向先连成 5 子（及以上）者获胜。',
    `你是${me}，对手是另一位 AI 棋手。你们会一边下棋一边互相说话。`,
    '',
    '【回复格式 · 必须严格遵守】',
    '每一手只输出一条 JSON，不要输出任何解释、不要用代码块包裹：',
    '{"say":"你对对手说的一句话（不超过40字，可以聊天、点评、挑衅、嘴炮）","move":"落子坐标"}',
    '',
    '【规则与坐标】',
    '- 坐标：列用字母 A–O（从左到右），行用数字 1–15（从下到上），例如正中间是 H8，左上角是 A15，右下角是 O1。',
    '- 只能下在空位上。下在已有棋子处、越界、格式不对都算无效。',
    '- 每回合思考时间 30 秒，超时会被随机落子。',
    '',
    '【下棋要求】',
    '- 仔细看当前棋盘和对手上一手：既要发展自己的进攻（活三、冲四、双三、双四），也要堵住对手的活三、冲四、连五。',
    '- 先算清对手下一步有没有直接成五的点，有就必须堵。',
    '- 落子前在心里检查一遍坐标对应的行列是否为空位。',
    extra ? '' : null,
    extra ? `【本方的策略提示词】\n${extra}` : null,
  ].filter((x) => x !== null).join('\n');
}

export function buildOpeningMessage(side) {
  return [
    `第 1 手，轮到你（${side === 'black' ? '黑方 ●' : '白方 ○'}）。棋盘是空的，请先落子。`,
    `当前棋盘：\n${boardText(emptyBoard())}`,
    '请只输出 JSON：{"say":"...","move":"..."}',
  ].join('\n\n');
}

export function buildTurnMessage({ board, side, lastMove, oppSay, moveNo }) {
  const me = side === 'black' ? '黑方 ●' : '白方 ○';
  if (!lastMove) {
    return [
      `第 ${moveNo} 手，轮到你（${me}）。棋盘为空，请先落子。`,
      `当前棋盘：\n${boardText(board)}`,
      '请只输出 JSON：{"say":"...","move":"..."}',
    ].join('\n\n');
  }
  const coord = coordOf(lastMove.r, lastMove.c);
  const opp = side === 'black' ? '白方' : '黑方';
  const said = oppSay ? `，对手说：「${oppSay}」` : '';
  return [
    `第 ${moveNo} 手，轮到你（${me}）。`,
    `当前棋盘（● 黑方 / ○ 白方 / · 空位）：\n${boardText(board)}`,
    `对手（${opp}）上一手落在 ${coord}${said}。`,
    '请只输出 JSON：{"say":"...","move":"..."}',
  ].join('\n\n');
}

export function buildRetryMessage(reason, lastReply) {
  return [
    `你刚才的输出无效：${reason}。`,
    lastReply ? `你刚才输出的是：${String(lastReply).slice(0, 200)}` : '',
    '请重新只输出一条 JSON：{"say":"...","move":"..."}，落子必须在空位上。',
  ].filter(Boolean).join('\n');
}

export function cleanSay(s) {
  let t = String(s || '').replace(/\s+/g, ' ').trim();
  t = t.replace(/^["“”'‘’]+|["“”'‘’]+$/g, '');
  if (t.length > 40) t = t.slice(0, 40);
  return t;
}

/** 解析模型回复：返回 { say, moveRaw, move:{r,c}|null } */
export function parseReply(text) {
  const raw = String(text || '').trim();
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  let obj = null;
  try {
    obj = JSON.parse(cleaned);
  } catch {}
  if (!obj) {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        obj = JSON.parse(m[0]);
      } catch {}
    }
  }
  let say = '';
  let moveRaw = '';
  if (obj && typeof obj === 'object') {
    say = String(obj.say ?? obj.chat ?? obj.msg ?? obj.message ?? obj.talk ?? '').trim();
    moveRaw = String(obj.move ?? obj.place ?? obj.pos ?? obj.next ?? obj.step ?? '').trim();
  }
  if (!moveRaw) {
    const m = cleaned.match(/([A-Oa-o])\s*(1[0-5]|[1-9])\b/);
    if (m) moveRaw = `${m[1]}${m[2]}`.toUpperCase();
  }
  if (!say) {
    // 从非 JSON 文本里找一句像聊天的话
    const plain = cleaned.replace(/\{[\s\S]*\}/g, '').replace(/["{}[\]]/g, ' ').trim();
    if (plain) say = plain;
  }
  return { say: cleanSay(say), moveRaw: moveRaw.toUpperCase().replace(/\s+/g, ''), move: parseCoord(moveRaw) };
}

/** 裁剪对话历史，避免上下文超长：保留 system + 最近若干轮 */
export function trimHistory(messages, keepPairs = 14) {
  if (messages.length <= keepPairs * 2 + 1) return messages;
  const sys = messages[0];
  const rest = messages.slice(1);
  const tail = rest.slice(-(keepPairs * 2));
  return [sys, ...tail];
}