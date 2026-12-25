/**
 * 联机五子棋房间：内存态 + SSE 推送。
 * 状态机：waiting → configuring（90 秒配置倒计时）→ playing → finished / closed
 */
import { randomId, genInviteCode } from './security.mjs';
import { query } from './db.mjs';
import { fetchModels, chatStream, LlmError } from './llm.mjs';
import {
  SIZE, DEPTHS, depthInfo, coordOf, emptyBoard, sideColor, sideName,
  boardText, checkWin, isBoardFull, fallbackMove, buildSystemPrompt,
  buildTurnMessage, buildRetryMessage, parseReply, trimHistory,
  heuristicMove, tacticalScan, buildBanterMessage, buildBanterFallback,
} from './gomoku.mjs';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const CONFIG_MS = 90000;   // 配置阶段：一分半
export const TURN_MS = 30000;     // 每步思考限时：30 秒
const PAUSE_MS = 3600;            // 每步之间的停顿（节奏放缓）
const BANTER_PAUSE_MS = 2600;     // 赛后互喷每条之间的停顿
const BANTER_TURNS = 4;           // 赛后互喷：胜-负-胜-负 共两轮 4 条
const ROOM_IDLE_MS = 3 * 3600 * 1000;

const DEFAULT_MODELS = ['qwen-plus', 'qwen-max', 'qwen-turbo', 'qwen3.5-plus', 'deepseek-v3.1'];

const rooms = new Map(); // roomId -> room

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });
}

function builtinConfig() {
  return {
    baseUrl: (process.env.BUILTIN_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(/\/+$/, ''),
    apiKey: process.env.BUILTIN_API_KEY || '',
  };
}

function pickDefaultModel(models) {
  if (!models || !models.length) return 'qwen-plus';
  const prefer = ['qwen-plus', 'qwen3.5-plus', 'qwen-max', 'qwen-flash', 'qwen-turbo'];
  for (const p of prefer) if (models.includes(p)) return p;
  return models[0];
}

function roleOf(room, userId) {
  if (room.host && room.host.userId === userId) return 'host';
  if (room.guest && room.guest.userId === userId) return 'guest';
  return null;
}

export function publicRoom(room, userId) {
  const you = roleOf(room, userId);
  const g = room.game;
  return {
    id: room.id,
    code: room.code,
    mode: room.mode,
    status: room.status,
    closeReason: room.closeReason || '',
    you,
    host: room.host ? { userId: room.host.userId, name: room.host.name, ready: room.host.ready, isYou: room.host.userId === userId } : null,
    guest: room.guest ? { userId: room.guest.userId, name: room.guest.name, ready: room.guest.ready, isYou: room.guest.userId === userId } : null,
    api: {
      useBuiltin: !!room.api.useBuiltin,
      baseUrl: room.api.useBuiltin ? '' : room.api.baseUrl,
      models: room.api.models || [],
      providerLabel: room.api.useBuiltin ? '内置 API' : '房主自备 API',
    },
    cfg: {
      host: { ...room.cfg.host },
      guest: { ...room.cfg.guest },
    },
    configDeadline: room.configDeadline || 0,
    serverNow: Date.now(),
    game: g ? {
      board: g.board,
      moves: g.moves,
      turn: g.turn,
      thinking: g.thinking,
      result: g.result,
      phase: g.phase || 'moves',
      banter: g.banter || [],
      startedAt: g.startedAt,
    } : null,
  };
}

function emit(room) {
  if (!room.clients || room.clients.size === 0) return;
  for (const client of [...room.clients.values()]) {
    try {
      const payload = JSON.stringify({ type: 'snapshot', room: publicRoom(room, client.userId) });
      client.res.write(`event: snapshot\ndata: ${payload}\n\n`);
    } catch {
      // 连接可能已断，忽略
    }
  }
}

export function attachEvents(roomId, res, userId) {
  const room = rooms.get(roomId);
  if (!room) throw new HttpError(404, '房间不存在或已关闭');
  if (!roleOf(room, userId)) throw new HttpError(403, '你不在这个房间里');
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 2000\n\n');
  const key = randomId(6);
  room.clients.set(key, { res, userId });
  const first = JSON.stringify({ type: 'snapshot', room: publicRoom(room, userId) });
  res.write(`event: snapshot\ndata: ${first}\n\n`);
  const ping = setInterval(() => {
    try { res.write(': ping\n\n'); } catch {}
  }, 20000);
  res.on('close', () => {
    clearInterval(ping);
    room.clients.delete(key);
  });
}

export function getRoomForUser(roomId, userId) {
  const room = rooms.get(roomId);
  if (!room) throw new HttpError(404, '房间不存在或已关闭');
  if (!roleOf(room, userId)) throw new HttpError(403, '你不在这个房间里');
  return room;
}

function touch(room) {
  room.updatedAt = Date.now();
}

function newRoomId() {
  return randomId(5);
}

function newInviteCode() {
  for (let i = 0; i < 50; i += 1) {
    const code = genInviteCode(6);
    let used = false;
    for (const r of rooms.values()) {
      if (r.code === code && r.status !== 'closed') { used = true; break; }
    }
    if (!used) return code;
  }
  return genInviteCode(8);
}

/* ------------------------------ 创建 / 加入 ------------------------------ */

export async function createRoom(user, body) {
  const mode = body?.mode === 'ragnarok' ? 'ragnarok' : body?.mode === 'prompt-war' ? 'prompt-war' : null;
  if (!mode) throw new HttpError(400, '请选择联机模式：提示词大战 或 诸神黄昏');

  // 如果已有未关闭的房间，先自动退出/关闭
  for (const r of rooms.values()) {
    const role = roleOf(r, user.id);
    if (role && r.status !== 'closed') {
      await leaveRoom(user, r.id);
    }
  }

  const wantBuiltin = !!body?.api?.useBuiltin;
  let baseUrl = '';
  let apiKey = '';
  let models = [];

  if (wantBuiltin) {
    if (!user.allow_builtin) {
      throw new HttpError(403, '你的账号没有使用内置 API 的权限：请改用自己的 API Key，或联系管理员（ADMINHXC）开通。');
    }
    const cfg = builtinConfig();
    if (!cfg.apiKey) throw new HttpError(500, '服务器没有配置内置 API Key（BUILTIN_API_KEY），请先使用自己的 API Key。');
    baseUrl = cfg.baseUrl;
    apiKey = cfg.apiKey;
    try {
      models = await fetchModels({ baseUrl, apiKey, timeoutMs: 12000 });
    } catch (e) {
      console.warn('[rooms] 内置 API 取模型列表失败，使用默认列表:', e.userMessage || e.message);
      models = DEFAULT_MODELS.slice();
    }
    if (!models.length) models = DEFAULT_MODELS.slice();
  } else {
    baseUrl = String(body?.api?.baseUrl || '').trim().replace(/\/+$/, '');
    apiKey = String(body?.api?.apiKey || '').trim();
    if (!baseUrl || !apiKey) throw new HttpError(400, '请填写自己的 API Base URL 和 API Key，或改用内置 API（需管理员授权）。');
    try {
      models = await fetchModels({ baseUrl, apiKey, timeoutMs: 15000 });
    } catch (e) {
      throw new HttpError(400, e instanceof LlmError ? `校验 API 失败：${e.userMessage}` : '校验 API 失败，请检查 Base URL 和 Key');
    }
    if (!models.length) models = [];
  }

  const defaultModel = pickDefaultModel(models);
  const id = newRoomId();
  const room = {
    id,
    code: newInviteCode(),
    mode,
    status: 'waiting',
    closeReason: '',
    host: { userId: user.id, name: user.nickname || (user.email ? user.email.split('@')[0] : user.username), ready: false },
    guest: null,
    api: { useBuiltin: wantBuiltin, baseUrl, apiKey, models },
    cfg: {
      host: { model: defaultModel, depth: 'off', prompt: '', confirmed: false },
      guest: { model: defaultModel, depth: 'off', prompt: '', confirmed: false },
    },
    configDeadline: 0,
    game: null,
    clients: new Map(),
    abort: null,
    timer: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  rooms.set(id, room);
  emit(room);
  return publicRoom(room, user.id);
}

export function joinRoom(user, body) {
  const code = String(body?.code || '').trim().toUpperCase();
  if (!code) throw new HttpError(400, '请输入邀请码');
  let room = null;
  for (const r of rooms.values()) {
    if (r.code === code && r.status !== 'closed') { room = r; break; }
  }
  if (!room) throw new HttpError(404, '邀请码不存在，检查一下是不是输错了');
  if (room.host.userId === user.id) throw new HttpError(400, '这是你自己创建的房间，把邀请码发给朋友来加入吧');
  if (room.status !== 'waiting') throw new HttpError(409, '这个房间已经开始了或已结束，请让房主重新开一个');
  if (room.guest) throw new HttpError(409, '房间已经满了（2 人）');
  room.guest = { userId: user.id, name: user.nickname || (user.email ? user.email.split('@')[0] : user.username), ready: false };
  touch(room);
  emit(room);
  return publicRoom(room, user.id);
}

export function getMyRoom(user) {
  let latest = null;
  for (const r of rooms.values()) {
    if (r.status === 'closed') continue;
    if (roleOf(r, user.id) && (!latest || r.updatedAt > latest.updatedAt)) latest = r;
  }
  return latest ? publicRoom(latest, user.id) : null;
}

/* ------------------------------ 准备 / 配置 ------------------------------ */

export function setReady(user, roomId, ready) {
  const room = getRoomForUser(roomId, user.id);
  const role = roleOf(room, user.id);
  if (room.status !== 'waiting') throw new HttpError(400, '现在已经不是准备阶段了');
  if (role === 'guest' && !room.guest) throw new HttpError(400, '状态异常');
  room[role].ready = !!ready;
  if (room.host.ready && room.guest && room.guest.ready) {
    beginConfig(room);
  }
  touch(room);
  emit(room);
  return publicRoom(room, user.id);
}

function beginConfig(room) {
  room.status = 'configuring';
  room.configDeadline = Date.now() + CONFIG_MS;
  room.cfg.host.confirmed = false;
  room.cfg.guest.confirmed = false;
  // 提示词大战：模型、深度由房主定，双方一致
  if (room.mode === 'prompt-war') {
    room.cfg.guest.model = room.cfg.host.model;
    room.cfg.guest.depth = room.cfg.host.depth;
  }
  if (room.timer) clearTimeout(room.timer);
  room.timer = setTimeout(() => onConfigTimeout(room), CONFIG_MS + 500);
  touch(room);
  emit(room);
}

function onConfigTimeout(room) {
  if (room.status !== 'configuring') return;
  const host = room.cfg.host;
  const guest = room.cfg.guest;
  if (!host.confirmed) host.confirmed = true;
  if (!guest.confirmed) guest.confirmed = true;
  if (room.mode === 'prompt-war') {
    guest.model = host.model;
    guest.depth = host.depth;
  }
  startGame(room);
}

export function updateConfig(user, roomId, body) {
  const room = getRoomForUser(roomId, user.id);
  const role = roleOf(room, user.id);
  if (room.status !== 'configuring') throw new HttpError(400, '配置阶段已经结束');
  const cfg = room.cfg[role];
  if (cfg.confirmed) throw new HttpError(400, '你已经确认了，不能再改');

  if (typeof body?.prompt === 'string') {
    cfg.prompt = body.prompt.slice(0, 2000);
  }
  if (typeof body?.model === 'string' && body.model.trim()) {
    const m = body.model.trim().slice(0, 80);
    if (room.mode === 'prompt-war') {
      if (role !== 'host') throw new HttpError(400, '提示词大战模式由房主统一选择模型和思考深度');
      room.cfg.host.model = m;
      room.cfg.guest.model = m;
    } else {
      cfg.model = m;
    }
  }
  if (typeof body?.depth === 'string' && DEPTHS.some((d) => d.id === body.depth)) {
    if (room.mode === 'prompt-war') {
      if (role !== 'host') throw new HttpError(400, '提示词大战模式由房主统一选择模型和思考深度');
      room.cfg.host.depth = body.depth;
      room.cfg.guest.depth = body.depth;
    } else {
      cfg.depth = body.depth;
    }
  }
  if (body?.confirmed === true) cfg.confirmed = true;

  touch(room);
  if (room.cfg.host.confirmed && room.cfg.guest.confirmed) {
    startGame(room);
  } else {
    emit(room);
  }
  return publicRoom(room, user.id);
}

function effectiveCfg(room, side) {
  const role = side === 'black' ? 'host' : 'guest';
  if (room.mode === 'prompt-war') {
    return {
      model: room.cfg.host.model,
      depth: room.cfg.host.depth,
      prompt: room.cfg[role].prompt,
    };
  }
  const c = room.cfg[role];
  return { model: c.model, depth: c.depth, prompt: c.prompt };
}

/* ------------------------------ 对局 ------------------------------ */

function startGame(room) {
  if (room.timer) { clearTimeout(room.timer); room.timer = null; }
  room.status = 'playing';
  room.abort = new AbortController();
  const blackCfg = effectiveCfg(room, 'black');
  const whiteCfg = effectiveCfg(room, 'white');
  room.game = {
    board: emptyBoard(),
    moves: [],
    turn: 'black',
    history: {
      black: [{ role: 'system', content: buildSystemPrompt('black', blackCfg.prompt) }],
      white: [{ role: 'system', content: buildSystemPrompt('white', whiteCfg.prompt) }],
    },
    thinking: null,
    result: null,
    phase: 'moves',
    banter: [],
    startedAt: Date.now(),
  };
  touch(room);
  emit(room);
  runGame(room).catch((err) => {
    console.error('[rooms] runGame 异常:', err);
    if (room.status === 'playing') {
      room.game.result = { winner: 'none', reason: 'error', message: '对局运行出错：' + String(err?.message || err) };
      room.status = 'finished';
      room.game.thinking = null;
      touch(room);
      emit(room);
      saveMatch(room);
    }
  });
}

async function runGame(room) {
  const signal = room.abort.signal;
  while (room.status === 'playing' && !room.game.result) {
    const side = room.game.turn;
    await playMove(room, side);
    if (room.status !== 'playing') break;
    if (room.game.result) break;
    await sleep(PAUSE_MS, signal);
    if (room.status !== 'playing') break;
    room.game.turn = side === 'black' ? 'white' : 'black';
    touch(room);
    emit(room);
  }
  if (room.status === 'playing' && room.game.result) {
    await runBanter(room);
  }
}

/** 赛后互喷：胜方挑衅 → 败方回应 → 胜方再补刀 → 败方最后嘴硬（和棋则黑白轮流），说完才算真正结束 */
async function runBanter(room) {
  const g = room.game;
  const signal = room.abort.signal;
  const result = g.result;
  let order;
  if (result.winner === 'black' || result.winner === 'white') {
    const w = result.winner;
    const l = w === 'black' ? 'white' : 'black';
    order = [w, l, w, l];
  } else {
    order = ['black', 'white', 'black', 'white'];
  }
  g.phase = 'banter';
  g.banter = [];
  touch(room);
  emit(room);

  for (let i = 0; i < BANTER_TURNS; i += 1) {
    if (room.status !== 'playing') return;
    const side = order[i];
    const round = Math.floor(i / 2) + 1;
    const cfg = effectiveCfg(room, side);
    const hist = g.history[side];
    const oppLast = g.banter.length ? g.banter[g.banter.length - 1].text : '';
    const q = buildBanterMessage({ side, result, round, totalRounds: 2, oppLast });

    g.thinking = { side, startedAt: Date.now(), deadline: Date.now() + TURN_MS, banter: true };
    touch(room);
    emit(room);

    let text = '';
    try {
      const out = await chatStream({
        baseUrl: room.api.baseUrl,
        apiKey: room.api.apiKey,
        model: cfg.model,
        messages: trimHistory([...hist, { role: 'user', content: q }]),
        depth: cfg.depth,
        timeoutMs: 25000,
        signal: room.abort?.signal,
      });
      const content = out.content || '';
      const p = parseReply(content);
      text = p.say || String(content).replace(/```(?:json)?/gi, ' ').replace(/["{}]/g, ' ').replace(/^\s*say\s*[:：]\s*/i, '').replace(/\s+/g, ' ').trim().slice(0, 40);
      hist.push({ role: 'user', content: q });
      hist.push({ role: 'assistant', content: content || '(空)' });
    } catch (e) {
      if (room.status !== 'playing') return;
    }
    if (!text) text = buildBanterFallback({ side, result, round });

    g.banter.push({ by: side, text: text.slice(0, 40), round, ts: Date.now() });
    g.thinking = null;
    touch(room);
    emit(room);
    if (i < BANTER_TURNS - 1) await sleep(BANTER_PAUSE_MS, signal);
  }

  if (room.status !== 'playing') return;
  g.phase = 'done';
  room.status = 'finished';
  touch(room);
  emit(room);
  saveMatch(room);
}

async function playMove(room, side) {
  const g = room.game;
  const cfg = effectiveCfg(room, side);
  const color = sideColor(side);
  const moveNo = g.moves.length + 1;
  const last = g.moves[g.moves.length - 1] || null;
  const hist = g.history[side];
  const userMsg = buildTurnMessage({
    board: g.board, side,
    lastMove: last ? { r: last.r, c: last.c } : null,
    oppSay: last?.say || '',
    moveNo,
  });

  g.thinking = { side, startedAt: Date.now(), deadline: Date.now() + TURN_MS };
  touch(room);
  emit(room);

  let parsed = null;
  let replyRaw = '';
  let note = '';
  let hadError = false;
  const msgs = [...hist, { role: 'user', content: userMsg }];
  const MAX_TRIES = 2;

  for (let attempt = 1; attempt <= MAX_TRIES; attempt += 1) {
    let content = '';
    try {
      const out = await chatStream({
        baseUrl: room.api.baseUrl,
        apiKey: room.api.apiKey,
        model: cfg.model,
        messages: trimHistory(msgs),
        depth: cfg.depth,
        timeoutMs: TURN_MS,
        signal: room.abort?.signal,
      });
      content = out.content || '';
    } catch (e) {
      if (room.status !== 'playing') return; // 房间被关闭
      note = e instanceof LlmError ? e.userMessage : String(e?.message || e);
      console.warn('[rooms] 模型调用失败:', e?.name, e?.message, e?.stack ? '' : '');
      hadError = true;
      content = '';
    }
    replyRaw = content;
    parsed = parseReply(content);

    let reason = '';
    if (!content) reason = note || '没有输出内容';
    else if (!parsed.move) reason = `"${parsed.moveRaw || '(空)'}" 不是合法坐标`;
    else if (g.board[parsed.move.r * SIZE + parsed.move.c] !== 0) reason = `${coordOf(parsed.move.r, parsed.move.c)} 已经有棋子了`;

    if (!reason) break; // 合法，跳出
    parsed = null;
    if (hadError) break; // 网络/超时错误不重试，直接兜底
    if (attempt < MAX_TRIES) {
      msgs.push({ role: 'assistant', content });
      msgs.push({ role: 'user', content: buildRetryMessage(reason, content) });
    }
  }

  let mv = parsed?.move || null;
  let say = parsed?.say || '';
  let fallback = false;
  if (!mv || g.board[mv.r * SIZE + mv.c] !== 0) {
    mv = heuristicMove(g.board, side);
    fallback = true;
    if (hadError) say = '（我这边卡了一下，先随手一子）';
    else if (!say) say = '随手一子。';
  }
  // 强制手校验：成五 / 堵对手成五 / 做活四 / 堵对手活四 —— 模型下错位置时由程序纠正
  let corrected = false;
  const scan = tacticalScan(g.board, side);
  if (scan.forced && (scan.forced.r !== mv.r || scan.forced.c !== mv.c)) {
    mv = scan.forced;
    corrected = true;
    if (!say) say = '这一手必须下这里。';
  }

  // 写入棋盘与历史
  g.board[mv.r * SIZE + mv.c] = color;
  const coord = coordOf(mv.r, mv.c);
  g.moves.push({ r: mv.r, c: mv.c, coord, color, by: side, say, fallback, corrected, model: cfg.model, ts: Date.now() });
  hist.push({ role: 'user', content: userMsg });
  hist.push({ role: 'assistant', content: replyRaw || '(空)' });

  // 胜负判定（结束后先进入赛后互喷环节，互喷完才真正 finished）
  const line = checkWin(g.board, mv.r, mv.c, color);
  if (line) {
    g.result = { winner: side, reason: 'five', line, winCoord: coord };
  } else if (isBoardFull(g.board)) {
    g.result = { winner: 'draw', reason: 'full' };
  }
  g.thinking = null;
  if (g.result) {
    g.phase = 'banter';
    g.banter = [];
  }
  touch(room);
  emit(room);
}

function saveMatch(room) {
  const g = room.game;
  if (!g || !g.result) return;
  const black = effectiveCfg(room, 'black');
  const white = effectiveCfg(room, 'white');
  const moves = g.moves.map((m) => ({ r: m.r, c: m.c, color: m.color, say: m.say }));
  query(
    `INSERT INTO matches (mode, room_code, black_model, white_model, black_name, white_name, winner, reason, moves_count, moves)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [room.mode, room.code, black.model, white.model, room.host?.name || '', room.guest?.name || '',
      g.result.winner, g.result.reason || '', g.moves.length, JSON.stringify(moves)]
  ).catch((e) => console.warn('[rooms] 保存对局记录失败:', e.message));
}

/* ------------------------------ 离开 / 关闭 ------------------------------ */

export function closeRoom(room, reason) {
  if (room.status === 'closed') return;
  room.status = 'closed';
  room.closeReason = reason || '房间已关闭';
  if (room.timer) { clearTimeout(room.timer); room.timer = null; }
  try { room.abort?.abort(); } catch {}
  room.game && (room.game.thinking = null);
  room.updatedAt = Date.now();
  emit(room);
  setTimeout(() => {
    for (const c of room.clients.values()) {
      try { c.res.end(); } catch {}
    }
    room.clients.clear();
  }, 300);
}

export async function leaveRoom(user, roomId) {
  const room = rooms.get(roomId);
  if (!room) return { left: true };
  const role = roleOf(room, user.id);
  if (!role) return { left: true };
  if (role === 'host') {
    closeRoom(room, '房主已离开，房间关闭');
  } else if (room.status === 'waiting') {
    room.guest = null;
    room.host.ready = false;
    touch(room);
    emit(room);
  } else {
    closeRoom(room, '对手离开了，房间关闭');
  }
  return { left: true };
}

// 定期清理过期房间
setInterval(() => {
  const now = Date.now();
  for (const [id, room] of rooms) {
    const stale = now - (room.updatedAt || room.createdAt) > ROOM_IDLE_MS;
    if (!stale) continue;
    if (room.status === 'closed' || room.status === 'finished') {
      rooms.delete(id);
    } else if (room.status === 'waiting') {
      closeRoom(room, '房间闲置太久，已自动关闭');
      rooms.delete(id);
    }
  }
}, 10 * 60 * 1000).unref?.();