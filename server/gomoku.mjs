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
    '【下棋要求 · 每手必须按顺序做以下检查，不许跳步】',
    '1. 先看自己：我有没有能一步连成五的点？有就立刻下在那里，赢下比赛。',
    '2. 再看对手：对手有没有能一步连成五的点？有就必须马上堵住（哪怕只有一个点）。',
    '3. 再看自己：我有没有能做出「活四」的点（落子后两头都能成四，对手挡不住）？有就下那里。',
    '4. 再看对手：对手有没有能做出「活四」的点？有就必须抢先堵掉。',
    '5. 以上都没有，再选最优的进攻点（做活三、双三、冲四）或堵对手的活三。',
    '6. 落子前检查：这个坐标是不是空位？有没有看错行列？',
    '提示词会大大影响你的棋力，但系统的「局势扫描」优先级最高：它给出的强制点必须照办，下在别处会被自动纠正。',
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
    buildTacticalHint(board, side),
    '请只输出 JSON：{"say":"...","move":"..."}',
  ].join('\n\n');
}

const DIR4 = [[0, 1], [1, 0], [1, 1], [1, -1]];

/** 假设在 (r,c) 落 color 后，四个方向里的最长连子长度 & 是否形成活四（两头都能成四） */
function lineInfoAfter(board, r, c, color) {
  let maxLen = 1;
  let openFour = false;
  for (const [dr, dc] of DIR4) {
    let len = 1;
    let open = 0;
    for (const sign of [1, -1]) {
      let rr = r + dr * sign;
      let cc = c + dc * sign;
      while (rr >= 0 && rr < SIZE && cc >= 0 && cc < SIZE && board[rr * SIZE + cc] === color) {
        len += 1; rr += dr * sign; cc += dc * sign;
      }
      if (rr >= 0 && rr < SIZE && cc >= 0 && cc < SIZE && board[rr * SIZE + cc] === 0) open += 1;
    }
    if (len > maxLen) maxLen = len;
    if (len === 4 && open === 2) openFour = true;
  }
  return { maxLen, openFour };
}

/** 所有能一步成五的空点 */
export function findWinPoints(board, color) {
  const out = [];
  for (let r = 0; r < SIZE; r += 1) {
    for (let c = 0; c < SIZE; c += 1) {
      if (board[r * SIZE + c] !== 0) continue;
      board[r * SIZE + c] = color;
      const win = checkWin(board, r, c, color);
      board[r * SIZE + c] = 0;
      if (win) out.push({ r, c });
    }
  }
  return out;
}

/** 所有能做出「活四」的空点（落子后 len=4 且两头都是空位）——不算已经成五的点 */
export function findOpenFourPoints(board, color) {
  const out = [];
  for (let r = 0; r < SIZE; r += 1) {
    for (let c = 0; c < SIZE; c += 1) {
      if (board[r * SIZE + c] !== 0) continue;
      const info = lineInfoAfter(board, r, c, color);
      if (info.maxLen >= 5) continue;
      if (info.openFour) out.push({ r, c });
    }
  }
  return out;
}

/** 单点启发式评分（给兜底/平手时选点用） */
function evalPoint(board, r, c, color) {
  let score = 0;
  for (const [dr, dc] of DIR4) {
    let len = 1;
    let open = 0;
    for (const sign of [1, -1]) {
      let rr = r + dr * sign;
      let cc = c + dc * sign;
      while (rr >= 0 && rr < SIZE && cc >= 0 && cc < SIZE && board[rr * SIZE + cc] === color) {
        len += 1; rr += dr * sign; cc += dc * sign;
      }
      if (rr >= 0 && rr < SIZE && cc >= 0 && cc < SIZE && board[rr * SIZE + cc] === 0) open += 1;
    }
    if (len >= 5) score += 100000;
    else if (len === 4) score += open === 2 ? 20000 : (open === 1 ? 1500 : 0);
    else if (len === 3) score += open === 2 ? 900 : (open === 1 ? 120 : 0);
    else if (len === 2) score += open === 2 ? 80 : (open === 1 ? 12 : 0);
    else score += open === 2 ? 8 : (open === 1 ? 2 : 0);
  }
  return score;
}

function hasNeighbor(board, r, c, dist = 2) {
  for (let rr = Math.max(0, r - dist); rr <= Math.min(SIZE - 1, r + dist); rr += 1) {
    for (let cc = Math.max(0, c - dist); cc <= Math.min(SIZE - 1, c + dist); cc += 1) {
      if (board[rr * SIZE + cc] !== 0) return true;
    }
  }
  return false;
}

/** 启发式落子：在自己/对手的潜力点里挑分最高的（比"离天元最近"聪明得多） */
export function heuristicMove(board, side) {
  const me = sideColor(side);
  const opp = me === 1 ? 2 : 1;
  let best = null;
  let bestScore = -Infinity;
  for (let r = 0; r < SIZE; r += 1) {
    for (let c = 0; c < SIZE; c += 1) {
      if (board[r * SIZE + c] !== 0) continue;
      if (!hasNeighbor(board, r, c, 2)) continue;
      const s = evalPoint(board, r, c, me) * 1.08 + evalPoint(board, r, c, opp);
      const total = s - (Math.abs(r - 7) + Math.abs(c - 7)) * 0.6;
      if (total > bestScore) { bestScore = total; best = { r, c }; }
    }
  }
  if (best) return best;
  return fallbackMove(board);
}

function pickCentral(arr) {
  let best = arr[0];
  let bd = Infinity;
  for (const p of arr) {
    const d = Math.abs(p.r - 7) + Math.abs(p.c - 7);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

function pickBestOf(board, arr, side) {
  const me = sideColor(side);
  const opp = me === 1 ? 2 : 1;
  let best = arr[0];
  let bs = -Infinity;
  for (const p of arr) {
    const s = evalPoint(board, p.r, p.c, me) * 1.08 + evalPoint(board, p.r, p.c, opp) - (Math.abs(p.r - 7) + Math.abs(p.c - 7)) * 0.4;
    if (s > bs) { bs = s; best = p; }
  }
  return best;
}

/**
 * 假设 color 在 (r,c) 落子后，他下一步的杀招等级：
 * 2 = 下一手有两个成五点（活四/双四，对手挡不住）
 * 1 = 下一手能冲四且还能做活四（四三组合）
 */
function threatLevelAfter(board, color, r, c) {
  board[r * SIZE + c] = color;
  const wins = findWinPoints(board, color).length;
  let level = 0;
  if (wins >= 2) level = 2;
  else if (wins === 1 && findOpenFourPoints(board, color).length) level = 1;
  board[r * SIZE + c] = 0;
  return level;
}

/** 找出「color 下在这里就能形成杀招」的点（minLevel 2=活四/双四，1=四三） */
export function findThreatPoints(board, color, minLevel = 2) {
  const out = [];
  for (let r = 0; r < SIZE; r += 1) {
    for (let c = 0; c < SIZE; c += 1) {
      if (board[r * SIZE + c] !== 0) continue;
      if (!hasNeighbor(board, r, c, 2)) continue;
      const lv = threatLevelAfter(board, color, r, c);
      if (lv >= minLevel) out.push({ r, c, level: lv });
    }
  }
  return out;
}

/**
 * 战术扫描：找出必争点，并给出「本手强制落子」（没有则为 null）。
 * 优先级：我方成五 > 堵对手成五 > 我方活四/双四 > 堵对手活四/双四 > 我方四三 > 堵对手四三
 */
export function tacticalScan(board, side) {
  const me = sideColor(side);
  const opp = me === 1 ? 2 : 1;
  const myWin = findWinPoints(board, me);
  const oppWin = findWinPoints(board, opp);
  const myOpen4 = findOpenFourPoints(board, me);
  const oppOpen4 = findOpenFourPoints(board, opp);
  let forced = null;
  let forcedType = '';
  if (myWin.length) { forced = pickCentral(myWin); forcedType = 'win'; }
  else if (oppWin.length) { forced = pickBestOf(board, oppWin, side); forcedType = 'block-win'; }
  else {
    const myKill = findThreatPoints(board, me, 2);
    const oppKill = myKill.length ? [] : findThreatPoints(board, opp, 2);
    const myCombo = (myKill.length || oppKill.length) ? [] : findThreatPoints(board, me, 1);
    const oppCombo = (myKill.length || oppKill.length || myCombo.length) ? [] : findThreatPoints(board, opp, 1);
    if (myKill.length) { forced = pickBestOf(board, myKill, side); forcedType = 'open4'; }
    else if (oppKill.length) { forced = pickBestOf(board, oppKill, side); forcedType = 'block-open4'; }
    else if (myCombo.length) { forced = pickBestOf(board, myCombo, side); forcedType = 'open4'; }
    else if (oppCombo.length) { forced = pickBestOf(board, oppCombo, side); forcedType = 'block-open4'; }
  }
  return { myWin, oppWin, myOpen4, oppOpen4, forced, forcedType };
}

/** 给模型的「局势扫描」文本：优先级最高，强制点必须照办 */
export function buildTacticalHint(board, side) {
  const scan = tacticalScan(board, side);
  const meName = sideName(side);
  const oppName = side === 'black' ? '白方' : '黑方';
  const fmt = (arr, n = 4) => (arr.length ? arr.slice(0, n).map((p) => coordOf(p.r, p.c)).join('、') + (arr.length > n ? ' 等' : '') : '无');
  const lines = ['【系统局势扫描（程序实时算出，优先级最高，必须照做）】'];
  lines.push(`- 我方（${meName}）一步成五点：${fmt(scan.myWin)}`);
  lines.push(`- 对手（${oppName}）一步成五点：${fmt(scan.oppWin)}`);
  lines.push(`- 我方下一步可做活四的点：${fmt(scan.myOpen4)}`);
  lines.push(`- 对手下一步可做活四的点：${fmt(scan.oppOpen4)}`);
  if (scan.forced) {
    const why = {
      win: '我方可以一步成五，直接赢下比赛',
      'block-win': '不堵对手下一步就成五',
      open4: '下这里形成活四/双四/四三（对手挡不住），基本直接赢',
      'block-open4': '对手下这里会形成活四/双四/四三，不抢先堵掉基本就输了',
    }[scan.forcedType] || '';
    const coord = coordOf(scan.forced.r, scan.forced.c);
    lines.push(`>>> 本手强制落子：${coord}（${why}）。move 必须填 ${coord}，下别处会被系统自动纠正。`);
  } else {
    lines.push('>>> 本手没有强制点：请自己选最优的一手（优先做自己的活三/双三/冲四，或堵对手的活三），并确认目标点是空位。');
  }
  return lines.join('\n');
}

/** 赛后互喷环节的提示词 */
export function buildBanterMessage({ side, result, round, totalRounds, oppLast }) {
  const me = sideName(side);
  const opp = side === 'black' ? '白方' : '黑方';
  const isDraw = result?.winner === 'draw' || result?.winner === 'none';
  const win = result?.winner === side;
  const state = isDraw ? '这局和棋' : (win ? `你（${me}）赢了，对手（${opp}）输了` : `你（${me}）输了，对手（${opp}）赢了`);
  const duty = isDraw
    ? '说一句不服气、约下一局的话。'
    : (win ? '你是胜利方：说一句挑衅/嘲讽对手的话（可以狂，但别骂人、别涉政涉黄）。' : '你是失败方：说一句回击/嘴硬的话（可以不服、可以约下一局，但别骂人、别涉政涉黄）。');
  const lines = [`对局结束，${state}。现在进入「赛后互喷」环节，共 ${totalRounds} 轮，当前第 ${round} 轮。`];
  if (oppLast) lines.push(`对手刚才说：「${oppLast}」。你要针对这句话回应。`);
  lines.push(duty);
  lines.push('只输出一条 JSON：{"say":"不超过40字的一句话"}');
  return lines.join('\n');
}

export function buildBanterFallback({ side, result, round }) {
  const win = result?.winner === side;
  const list = win
    ? ['承让承让，回去再练两年吧。', '这棋盘还是我更熟。']
    : ['别飘，下一局我让你先手。', '运气好而已，再来一局试试。'];
  return list[(round - 1) % list.length];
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