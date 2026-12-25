/**
 * 谁是卧底房间：内存态 + SSE 推送。
 * 状态机：waiting → playing（generating → speaking → voting-kick → voting-who → … → done）→ finished / closed
 *
 * 规则要点：
 * - 4~8 名玩家（人类 + AI 自由组合，房主可设「观战模式」= 全 AI，无人类玩家）；
 * - 房主选卧底数量；只有自己一个人类玩家时可以把房主自己设为卧底（2 名以上人类时不允许）；
 * - 开局调用大模型生成一对相近名词（平民词 / 卧底词），每人只知道自己的词，AI 也不知道自己是不是卧底；
 * - 每轮按编号顺序发言 → 全员投票「是否踢人」→ 多数同意则全员投票「踢出谁」→ 最高票出局并公开身份；
 * - 卧底全部出局平民胜；卧底人数 ≥ 平民人数卧底胜。
 */
import { randomId, genInviteCode } from './security.mjs';
import { query } from './db.mjs';
import { fetchModels, chatStream, LlmError } from './llm.mjs';
import { HttpError } from './rooms.mjs';

export const DEPTHS = [
  { id: 'off', label: '不思考' },
  { id: 'low', label: '轻度思考' },
  { id: 'mid', label: '标准思考' },
  { id: 'high', label: '深度思考' },
];

const COLORS = ['#c0392b', '#2e6da4', '#2f855a', '#c97a12', '#7d3c98', '#0f8a8a', '#c2185b', '#6d4c41'];
const DEFAULT_MODELS = ['qwen-plus', 'qwen-max', 'qwen-turbo', 'qwen3.5-plus', 'deepseek-v3.1'];
const ROOM_IDLE_MS = 3 * 3600 * 1000;
const SAFE_GAP_MS = 1400;        // 两位玩家发言/投票之间的停顿
const THINK_GRACE_MS = 500;      // 思考计时缓冲
const SPEAK_HUMAN_MS = 60000;    // 人类玩家发言限时 60 秒
const VOTE_HUMAN_MS = 45000;     // 人类玩家投票限时 45 秒

const WORD_PAIRS = [
  ['可乐', '雪碧'], ['牛奶', '豆浆'], ['牙膏', '洗面奶'], ['电风扇', '空调'],
  ['微信', 'QQ'], ['火锅', '麻辣烫'], ['蜘蛛', '蚂蚁'], ['蜡烛', '台灯'],
  ['洗衣机', '洗碗机'], ['沙发', '床'], ['啤酒', '香槟'], ['蛋糕', '面包'],
  ['警察', '保安'], ['医生', '护士'], ['西瓜', '哈密瓜'], ['篮球', '足球'],
  ['火车', '地铁'], ['铅笔', '钢笔'], ['雨伞', '帐篷'], ['筷子', '叉子'],
  ['奶茶', '咖啡'], ['乒乓球', '羽毛球'], ['键盘', '钢琴'], ['草莓', '樱桃'],
  ['电饭锅', '高压锅'], ['日出', '日落'], ['主持人', '播音员'], ['跑步', '散步'],
  ['纸巾', '毛巾'], ['月饼', '粽子'], ['老虎', '狮子'], ['蝴蝶', '蜻蜓'],
  ['地铁', '高铁'], ['电影', '电视剧'], ['蛋糕', '饼干'], ['拖鞋', '凉鞋'],
];

const TOPICS = [
  '日常饮食', '水果零食', '家用电器', '交通工具', '运动健身', '校园生活', '网络社交',
  '职业身份', '自然现象', '厨房用品', '办公文具', '动物昆虫', '节日习俗', '娱乐方式',
];

const rooms = new Map(); // roomId -> room

/* ------------------------------ 小工具 ------------------------------ */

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

function rotate(arr, k) {
  if (!arr.length) return [];
  const n = ((k % arr.length) + arr.length) % arr.length;
  return arr.slice(n).concat(arr.slice(0, n));
}

function maxUndercovers(total) {
  return Math.max(1, Math.floor((total - 1) / 2));
}

function touch(room) {
  room.updatedAt = Date.now();
}

function displayName(user) {
  return user.nickname || (user.email ? user.email.split('@')[0] : user.username);
}

function normDepth(d) {
  return DEPTHS.some((x) => x.id === d) ? d : 'off';
}

function extractJson(text) {
  const s = String(text || '').replace(/```(?:json)?/gi, '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

function cleanText(s, max = 180) {
  return String(s == null ? '' : s)
    .replace(/```(?:json)?/gi, ' ')
    .replace(/["“”{}]/g, ' ')
    .replace(/^\s*(?:say|speech|发言|reason|理由|target)\s*[:：]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/* ------------------------------ 房间基础 ------------------------------ */

function newInviteCode() {
  for (let i = 0; i < 60; i += 1) {
    const code = 'UC' + genInviteCode(5);
    let used = false;
    for (const r of rooms.values()) if (r.code === code && r.status !== 'closed') { used = true; break; }
    if (!used) return code;
  }
  return 'UC' + genInviteCode(7);
}

function roleOf(room, userId) {
  if (room.host.userId === userId) return 'host';
  if (room.humans.some((h) => h.userId === userId)) return 'player';
  return null;
}

function playerOfUser(room, userId) {
  return (room.game?.players || []).find((p) => p.kind === 'human' && p.userId === userId) || null;
}

/** 候补席位：等待阶段按「人类（房主在前）+ AI」顺序编号 1..N */
function seatList(room) {
  if (room.game && room.game.players) return room.game.players;
  const list = [];
  room.humans.forEach((h) => {
    list.push({ num: list.length + 1, kind: 'human', id: 'h' + h.userId, name: h.name, isHost: !!h.isHost, userId: h.userId });
  });
  room.ais.forEach((a) => {
    list.push({ num: list.length + 1, kind: 'ai', id: a.id, name: a.name, model: a.model, depth: a.depth, prompt: a.prompt });
  });
  return list.map((p, i) => ({ ...p, num: i + 1, color: COLORS[i % COLORS.length] }));
}

function publicRoom(room, userId) {
  const role = roleOf(room, userId);
  const g = room.game;
  const seats = seatList(room).map((p) => {
    const reveal = !!g?.result || (g ? !p.alive : false);
    const isYou = p.kind === 'human' && p.userId === userId;
    return {
      num: p.num,
      id: p.id,
      kind: p.kind,
      name: p.name,
      color: p.color,
      isHost: !!p.isHost,
      isYou,
      alive: g ? !!p.alive : true,
      model: p.kind === 'ai' ? p.model : undefined,
      depth: p.kind === 'ai' ? p.depth : undefined,
      prompt: p.kind === 'ai' ? p.prompt : undefined,
      role: reveal ? p.role : undefined,
      word: (g?.result || isYou) ? p.word : undefined,
    };
  });

  let game = null;
  if (g) {
    const me = playerOfUser(room, userId);
    const youAreHostUndercover = me && me.isHost && room.hostUndercover && !room.spectate && me.role === 'undercover';
    game = {
      round: g.round,
      phase: g.phase,
      order: g.order,
      speakIdx: g.speakIdx,
      feed: g.feed,
      thinking: g.thinking,
      votes: g.votes,
      eliminated: g.eliminated,
      result: g.result,
      players: seats,
      youNum: me ? me.num : null,
      youWord: me ? me.word : null,
      youRole: me ? ((g.result || !me.alive || youAreHostUndercover) ? me.role : null) : null,
      youHostUndercover: !!(me && youAreHostUndercover),
      wordPair: g.result ? g.wordPair : null,
      startedAt: g.startedAt,
    };
  }

  const current = room.humans.length + room.ais.length;
  return {
    id: room.id,
    code: room.code,
    status: room.status,
    closeReason: room.closeReason || '',
    you: role,
    isHost: role === 'host',
    host: { userId: room.host.userId, name: room.host.name },
    spectate: !!room.spectate,
    totalPlayers: room.totalPlayers,
    undercoverCount: room.undercoverCount,
    hostUndercover: !!room.hostUndercover,
    humans: room.humans.map((h) => ({ userId: h.userId, name: h.name, isHost: !!h.isHost, isYou: h.userId === userId })),
    ais: room.ais.map((a) => ({ id: a.id, name: a.name, model: a.model, depth: a.depth, prompt: a.prompt })),
    seats,
    api: {
      useBuiltin: !!room.api.useBuiltin,
      baseUrl: room.api.useBuiltin ? '' : room.api.baseUrl,
      models: room.api.models || [],
      providerLabel: room.api.useBuiltin ? '内置 API' : '房主自备 API',
    },
    serverNow: Date.now(),
    current,
    canHostUndercover: !room.spectate && room.humans.length === 1,
    canStart: room.status === 'waiting' && current === room.totalPlayers,
    game,
  };
}

function emit(room) {
  if (!room.clients || room.clients.size === 0) return;
  for (const client of [...room.clients.values()]) {
    try {
      const payload = JSON.stringify({ type: 'snapshot', room: publicRoom(room, client.userId) });
      client.res.write(`event: snapshot\ndata: ${payload}\n\n`);
    } catch {}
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

export function getRoomView(roomId, userId) {
  const room = getRoomForUser(roomId, userId);
  return publicRoom(room, userId);
}

export function getMyRoom(user) {
  let latest = null;
  for (const r of rooms.values()) {
    if (r.status === 'closed') continue;
    if (roleOf(r, user.id) && (!latest || r.updatedAt > latest.updatedAt)) latest = r;
  }
  return latest ? publicRoom(latest, user.id) : null;
}

/* ------------------------------ 创建 / 加入 ------------------------------ */

export async function createRoom(user, body) {
  const totalPlayers = Number(body?.totalPlayers);
  if (!Number.isInteger(totalPlayers) || totalPlayers < 4 || totalPlayers > 8) {
    throw new HttpError(400, '玩家人数只能是 4~8 人');
  }
  let undercoverCount = Number(body?.undercoverCount ?? 1);
  if (!Number.isInteger(undercoverCount)) undercoverCount = 1;
  undercoverCount = Math.max(1, Math.min(maxUndercovers(totalPlayers), undercoverCount));
  const spectate = !!body?.spectate;

  for (const r of rooms.values()) {
    if (roleOf(r, user.id) && r.status !== 'closed') await leaveRoom(user, r.id);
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
    if (!cfg.apiKey) throw new HttpError(500, '服务器没有配置内置 API Key，请先使用自己的 API Key。');
    baseUrl = cfg.baseUrl;
    apiKey = cfg.apiKey;
    try {
      models = await fetchModels({ baseUrl, apiKey, timeoutMs: 12000 });
    } catch (e) {
      console.warn('[uc] 内置 API 取模型列表失败，使用默认列表:', e.userMessage || e.message);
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
  }

  const id = randomId(5);
  const room = {
    id,
    code: newInviteCode(),
    status: 'waiting',
    closeReason: '',
    host: { userId: user.id, name: displayName(user) },
    spectate,
    totalPlayers,
    undercoverCount,
    hostUndercover: false,
    humans: spectate ? [] : [{ userId: user.id, name: displayName(user), isHost: true }],
    ais: [],
    api: { useBuiltin: wantBuiltin, baseUrl, apiKey, models },
    game: null,
    clients: new Map(),
    abort: null,
    wait: null,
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
  if (room.humans.some((h) => h.userId === user.id)) return publicRoom(room, user.id);
  if (room.status !== 'waiting') throw new HttpError(409, '这个房间已经开始了，等下一局开始前再加入吧');
  if (room.humans.length + room.ais.length >= room.totalPlayers) throw new HttpError(409, '房间已经满了');
  room.humans.push({ userId: user.id, name: displayName(user), isHost: false });
  // 有 2 名以上人类玩家时，不允许房主把自己设为卧底
  if (room.humans.length >= 2) room.hostUndercover = false;
  touch(room);
  emit(room);
  return publicRoom(room, user.id);
}

/* ------------------------------ 房主配置（等待阶段） ------------------------------ */

function requireHost(room, user) {
  if (room.host.userId !== user.id) throw new HttpError(403, '只有房主能操作');
}

export function updateSettings(user, roomId, body) {
  const room = getRoomForUser(roomId, user.id);
  requireHost(room, user);
  if (room.status !== 'waiting') throw new HttpError(400, '游戏已经开始，不能再改房间设置');

  const cur = room.humans.length + room.ais.length;
  if (body?.totalPlayers !== undefined) {
    const n = Number(body.totalPlayers);
    if (!Number.isInteger(n) || n < 4 || n > 8) throw new HttpError(400, '玩家人数只能是 4~8 人');
    if (n < cur) throw new HttpError(400, `当前已经有 ${cur} 名玩家了，先移除一些 AI 玩家再减少人数`);
    room.totalPlayers = n;
    room.undercoverCount = Math.min(room.undercoverCount, maxUndercovers(n));
  }
  if (body?.undercoverCount !== undefined) {
    let k = Number(body.undercoverCount);
    if (!Number.isInteger(k)) k = 1;
    room.undercoverCount = Math.max(1, Math.min(maxUndercovers(room.totalPlayers), k));
  }
  if (body?.hostUndercover !== undefined) {
    const want = !!body.hostUndercover;
    if (want) {
      if (room.spectate) throw new HttpError(400, '观战模式下房主不参与游戏，不能当卧底');
      if (room.humans.length !== 1) throw new HttpError(400, '房间里有 2 名以上人类玩家时，不能把房主设为卧底');
    }
    room.hostUndercover = want;
  }
  touch(room);
  emit(room);
  return publicRoom(room, user.id);
}

export function addAi(user, roomId, body) {
  const room = getRoomForUser(roomId, user.id);
  requireHost(room, user);
  if (room.status !== 'waiting') throw new HttpError(400, '游戏已经开始，不能再添加 AI 玩家');
  if (room.humans.length + room.ais.length >= room.totalPlayers) throw new HttpError(400, '房间已经满员，先把人数上限调大或移除别的 AI 玩家');
  const model = String(body?.model || '').trim().slice(0, 80) || pickDefaultModel(room.api.models);
  const depth = normDepth(body?.depth);
  const prompt = String(body?.prompt || '').trim().slice(0, 1000);
  const name = (String(body?.name || '').trim().slice(0, 16)) || `AI-${room.ais.length + 1}`;
  room.ais.push({ id: randomId(4), name, model, depth, prompt });
  touch(room);
  emit(room);
  return publicRoom(room, user.id);
}

export function updateAi(user, roomId, aiId, body) {
  const room = getRoomForUser(roomId, user.id);
  requireHost(room, user);
  if (room.status !== 'waiting') throw new HttpError(400, '游戏已经开始，不能再修改 AI 玩家');
  const ai = room.ais.find((a) => a.id === aiId);
  if (!ai) throw new HttpError(404, '这个 AI 玩家不存在');
  if (body?.model !== undefined) {
    const m = String(body.model || '').trim().slice(0, 80);
    if (m) ai.model = m;
  }
  if (body?.depth !== undefined) ai.depth = normDepth(body.depth);
  if (body?.prompt !== undefined) ai.prompt = String(body.prompt || '').trim().slice(0, 1000);
  if (body?.name !== undefined) {
    const n = String(body.name || '').trim().slice(0, 16);
    if (n) ai.name = n;
  }
  touch(room);
  emit(room);
  return publicRoom(room, user.id);
}

export function removeAi(user, roomId, aiId) {
  const room = getRoomForUser(roomId, user.id);
  requireHost(room, user);
  if (room.status !== 'waiting') throw new HttpError(400, '游戏已经开始，不能再移除 AI 玩家');
  const before = room.ais.length;
  room.ais = room.ais.filter((a) => a.id !== aiId);
  if (room.ais.length === before) throw new HttpError(404, '这个 AI 玩家不存在');
  touch(room);
  emit(room);
  return publicRoom(room, user.id);
}

/* ------------------------------ 开局 ------------------------------ */

export function startGame(user, roomId) {
  const room = getRoomForUser(roomId, user.id);
  requireHost(room, user);
  if (room.status !== 'waiting') throw new HttpError(400, '游戏已经开始了');
  const total = room.totalPlayers;
  const current = room.humans.length + room.ais.length;
  if (current < total) throw new HttpError(400, `还差 ${total - current} 名玩家，可以添加 AI 玩家补齐（或把人数上限调小）`);
  if (current > total) throw new HttpError(400, '玩家数量超过了人数上限，请先调整');

  const k = Math.max(1, Math.min(maxUndercovers(total), room.undercoverCount));
  room.undercoverCount = k;

  // 1. 组装玩家列表（编号 1..N，颜色按编号区分）
  const players = [];
  room.humans.forEach((h) => {
    players.push({ id: 'h' + h.userId, kind: 'human', userId: h.userId, name: h.name, isHost: !!h.isHost, model: '', depth: 'off', prompt: '' });
  });
  room.ais.forEach((a) => {
    players.push({ id: a.id, kind: 'ai', userId: null, name: a.name, isHost: false, model: a.model || pickDefaultModel(room.api.models), depth: a.depth, prompt: a.prompt || '' });
  });
  players.forEach((p, i) => {
    p.num = i + 1;
    p.color = COLORS[i % COLORS.length];
    p.alive = true;
    p.role = 'civilian';
    p.word = '';
  });

  // 2. 分配卧底
  const undercoverNums = new Set();
  if (room.hostUndercover && !room.spectate && room.humans.length === 1) {
    undercoverNums.add(1); // 房主固定为 1 号
  }
  const pool = players.map((p) => p.num).filter((n) => !undercoverNums.has(n));
  while (undercoverNums.size < k && pool.length) {
    const idx = Math.floor(Math.random() * pool.length);
    undercoverNums.add(pool.splice(idx, 1)[0]);
  }
  players.forEach((p) => { p.role = undercoverNums.has(p.num) ? 'undercover' : 'civilian'; });

  room.status = 'playing';
  room.abort = new AbortController();
  room.wait = null;
  room.game = {
    round: 0,
    phase: 'generating',
    players,
    wordPair: null,
    order: [],
    speakIdx: 0,
    feed: [],
    thinking: null,
    votes: { kick: {}, who: {} },
    eliminated: null,
    result: null,
    startedAt: Date.now(),
  };
  touch(room);
  emit(room);

  runGame(room).catch((err) => {
    console.error('[uc] runGame 异常:', err);
    if (room.status === 'playing' && room.game) {
      room.game.phase = 'done';
      room.game.result = room.game.result || { winner: 'none', reason: 'error', message: '游戏运行出错：' + String(err?.message || err) };
      room.game.thinking = null;
      room.status = 'finished';
      touch(room);
      emit(room);
      saveMatch(room);
    }
  });
  return publicRoom(room, user.id);
}

/* ------------------------------ 大模型出题 ------------------------------ */

function localizeWordPair() {
  const [civilian, undercover] = WORD_PAIRS[Math.floor(Math.random() * WORD_PAIRS.length)];
  return { civilian, undercover };
}

async function generateWords(room) {
  const g = room.game;
  const model = (g.players.find((p) => p.kind === 'ai' && p.model)?.model) || pickDefaultModel(room.api.models);
  const depth = 'off';
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const topic = TOPICS[Math.floor(Math.random() * TOPICS.length)];
    const messages = [
      {
        role: 'system',
        content: [
          '你是中文社交推理游戏「谁是卧底」的出题人。请出一对中文名词：一个「平民词」，一个「卧底词」。',
          '核心标准：属于同一个大类、听起来能互相混淆（卧底能混进去），但两个东西本身有【明显不同的特征】，别人一描述就能分得出来。',
          '绝对不行的：同一个东西的不同叫法、近义词、别称、简称、品牌与品类、一个东西包含另一个（比如 圆珠笔/签字笔、番茄/西红柿、土豆/马铃薯、眼镜/隐形眼镜、快餐/盒饭、水果/苹果、饮料/可乐——这些全都不行，因为两个词没区别或一个是另一个的子类）。',
          '区分度要够大：比如 可乐/雪碧（颜色不同）、医生/护士（工作不同）、洗衣机/洗碗机（洗的东西不同）、蜡烛/台灯（明火和用电）、篮球/足球（规则玩法不同）、西瓜/哈密瓜（个头口感不同）。',
          '其它要求：都是 2~5 个字的常见普通名词（不要人名、生僻词、英文、商标）；两个字词不能相同，不能一个包含另一个，不能互相包含对方的字。',
          '只输出一条 JSON，不要任何多余文字：{"civilian":"平民词","undercover":"卧底词"}',
        ].join('\n'),
      },
      { role: 'user', content: `主题方向：${topic}（只是参考，也可以换别的）。请给出这一组词。` },
    ];
    try {
      const out = await chatStream({
        baseUrl: room.api.baseUrl, apiKey: room.api.apiKey, model, messages, depth,
        timeoutMs: 25000, signal: room.abort?.signal, temperature: 1.0,
      });
      const j = extractJson(out.content);
      const civilian = cleanText(j?.civilian, 10);
      const undercover = cleanText(j?.undercover, 10);
      if (civilian && undercover && civilian !== undercover && civilian.length >= 2 && undercover.length >= 2
        && !civilian.includes(undercover) && !undercover.includes(civilian)) {
        return { civilian, undercover };
      }
    } catch (e) {
      if (room.status !== 'playing') return localizeWordPair();
      console.warn('[uc] 生成词语失败，重试/兜底:', e?.userMessage || e?.message || e);
    }
  }
  return localizeWordPair();
}

/* ------------------------------ 大模型发言 / 投票 ------------------------------ */

function systemPromptFor(room, p) {
  const g = room.game;
  const total = g.players.length;
  const k = room.undercoverCount;
  const lines = [
    `你正在玩中文桌游「谁是卧底」，场上共 ${total} 名玩家（编号 1号 ~ ${total}号），其中 ${k} 名卧底、${total - k} 名平民。`,
    '卧底拿到的词和大家略有不同，但没人知道自己的真实身份（卧底本人也以为自己是平民），大家只能靠听别人描述来判断。',
    `你是 ${p.num}号「${p.name}」。你的词是：「${p.word}」。`,
    '规则：每轮所有人按顺序说一句话描述自己的词（不能说出词本身，也不能带出词里的任何一个字）；一轮说完后全员先投票「是否踢人」，多数同意再投票踢出一人，只公布身份不公布词；卧底全部出局平民赢，卧底人数不少于平民则卧底赢。',
    '',
    '【玩得好的思路】',
    '1. 描述要“中间粒度”：只说一个你词成立的特征，别太空也别太直白。「日常用品」「我很喜欢」「挺常见的」这种谁都能说的空话等于没信息；把独有部件、用途全抖出来又等于报词，卧底照着学就能混过去。',
    '2. 挑一个别人这轮还没说过的角度：用途、使用场景、外形、手感、价格、什么时候会用到、你对它的感受。',
    '3. 看发言位置：本轮第一个说的人给一点能让人判断的特征但别太窄；后面说的人要接着前面的方向延伸、补充新信息，不要原话复读，也别突然换赛道。',
    '4. 认真听：谁说的特点你的词根本没有、谁一直含糊其辞只会附和或复读别人、谁前后说法对不上，这些是最值得怀疑的。别只因为一句细节怪就死咬别人；也别因为谁描述得具体就把他当卧底。',
    '5. 有可能你的词跟大家不一样（只是没人知道）。如果你越听越觉得自己词的特质对不上，千万别慌、别自曝、别过度解释：把发言往大家共同的方向靠，用更笼统的话说，适当反问或把话题引到别人身上。',
    '6. 投票别盲从：理由要落到某个人说过的具体话上（比如“3号说xxx”），而不是笼统说“他很可疑”。',
    '7. 别太完美也别太沉默：像真人一样会犹豫、吐槽、追问，偶尔带点小情绪。',
    '',
    '【说话要像真人】',
    '- 一句话 15~50 字，口语短句，可以带“啊、吧、嗯、其实、说实话、讲真、我觉得、笑死、不至于吧”这类口头禅。',
    '- 可以点名回应别人（“3号那说法我有点不同意”）、反问（“你们说的真的是这样吗”），每次换不同的开头。',
    '- 不要书面语，不要总结陈词、排比句、列点，不说“首先/其次/综上”。',
    '- 不要照抄其他玩家用过的句式或关键词。',
  ];
  if (p.prompt) lines.push(`【房主为你设定的人格/风格提示（必须遵守）】${p.prompt}`);
  return lines.join('\n');
}

function feedTranscript(g, { limit = 60 } = {}) {
  const items = g.feed.slice(-limit).map((f) => {
    if (f.type === 'speech') return `第${f.round}轮 ${f.num}号：${f.text}`;
    if (f.type === 'vote') return `[投票] ${f.text}`;
    return `[系统] ${f.text}`;
  });
  return items.join('\n') || '（暂无）';
}

async function callAi(room, p, userContent, timeoutMs = 25000) {
  const g = room.game;
  const messages = [
    { role: 'system', content: systemPromptFor(room, p) },
    { role: 'user', content: userContent },
  ];
  const out = await chatStream({
    baseUrl: room.api.baseUrl, apiKey: room.api.apiKey, model: p.model, messages,
    depth: normDepth(p.depth), timeoutMs, signal: room.abort?.signal, temperature: 0.95,
  });
  return out.content || '';
}

function aliveNums(g) {
  return g.players.filter((p) => p.alive).map((p) => p.num).sort((a, b) => a - b);
}

function playerByNum(g, n) {
  return g.players.find((p) => p.num === n);
}

function speechPrompt(room, p) {
  const g = room.game;
  const cur = g.feed.filter((f) => f.type === 'speech' && f.round === g.round).map((f) => `${f.num}号：${f.text}`);
  const earlier = g.feed.filter((f) => f.type === 'speech' && f.round < g.round).slice(-24).map((f) => `第${f.round}轮 ${f.num}号：${f.text}`);
  const mine = g.feed.filter((f) => f.type === 'speech' && f.num === p.num).slice(-4).map((f) => `第${f.round}轮：${f.text}`);
  const lines = [`现在是第 ${g.round} 轮发言，轮到你（${p.num}号，你的词：「${p.word}」）。`];
  if (earlier.length) lines.push(`之前几轮的发言：\n${earlier.join('\n')}`);
  if (mine.length) lines.push(`你自己之前说过的（别再用同样的角度，也别比之前说得更具体）：\n${mine.join('\n')}`);
  if (cur.length) {
    lines.push(`本轮已经发言的玩家：\n${cur.join('\n')}`);
    lines.push('你是本轮第 ' + (cur.length + 1) + ' 个发言的：顺着大家的方向延伸，补充一个本轮还没人提过的新角度，别复读别人的话。');
  } else {
    lines.push('本轮你是第一个发言的：给一个不太窄、也不太直白的特征，让后面的人好接。');
  }
  lines.push('硬性要求：不能直接说出你的词，也不能出现词里的任何一个字；不能说“日常用品/挺常见的/我很喜欢”这种谁都能套的空话。');
  lines.push('请说一句像真人的口语，只输出 JSON：{"say":"你的发言，15~50字"}');
  return lines.join('\n\n');
}

function kickPrompt(room, p) {
  const g = room.game;
  const lines = [
    `第 ${g.round} 轮发言结束，现在投票决定：这一轮要不要踢人出局？`,
    `仍在场的玩家：${aliveNums(g).map((n) => `${n}号`).join('、')}。`,
    `全部发言记录：\n${feedTranscript(g)}`,
  ];
  if (g.eliminated) lines.push(`上一轮出局的是 ${g.eliminated.num}号（${g.eliminated.role === 'undercover' ? '卧底' : '平民'}）。`);
  const recentVotes = g.feed.filter((f) => f.type === 'vote').slice(-4).map((f) => f.text);
  if (recentVotes.length) lines.push(`前面已经投过票的人是这样说的（你的理由别跟他们重复，换你自己的说法）：\n${recentVotes.join('\n')}`);
  lines.push('怎么判断（按重要程度）：');
  lines.push('① 谁的说法和大多数人对不上（他说的特点，你手里的词根本没有）→ 最可疑；');
  lines.push('② 谁一直含糊其辞、只附和或复读别人的话、给不出新信息 → 可疑；');
  lines.push('③ 别因为某个平民说得太具体就投他：说漏了细节不一定是卧底，说错了方向才更可能是卧底；');
  lines.push('④ 别盲从：如果这轮没人说出可信的理由、大家只是瞎起哄，就投 "no" 别硬踢。');
  lines.push('用你自己的话，点出具体是谁、说了哪句；不要评价自己，也不要照抄前面投票人的措辞。只输出 JSON：{"vote":"yes"或"no","say":"不超过20字的理由"}');
  return lines.join('\n\n');
}

function whoPrompt(room, p) {
  const g = room.game;
  const others = aliveNums(g).filter((n) => n !== p.num);
  const names = others.map((n) => {
    const q = playerByNum(g, n);
    return `${n}号「${q.name}」`;
  }).join('、');
  const lines = [
    `第 ${g.round} 轮投票结果：多数同意踢人，现在进入「踢出谁」的投票。`,
    `你可以投的对象（不能投自己）：${names}。`,
    `全部发言记录：\n${feedTranscript(g)}`,
  ];
  const recentWho = g.feed.filter((f) => f.type === 'vote' && /踢出/.test(f.text)).slice(-4).map((f) => f.text);
  if (recentWho.length) lines.push(`前面已经投过票的人是这样说的（你的理由别跟他们重复，换你自己的说法）：\n${recentWho.join('\n')}`);
  lines.push('结合你自己的词，回想每个人这几轮的描述，按这个顺序挑人：');
  lines.push('① 优先投“说的东西和你的词明显对不上”的人；');
  lines.push('② 其次投“一直跟风、复读别人、只给空话”的人；');
  lines.push('③ 别因为别人起哄就跟着投；也不能投自己。要是你隐隐觉得自己才像那个词不一样的人，就挑一个信息量最少、最像跟风的人投。');
  lines.push('用你自己的话，点出他具体说了哪句，不超过 20 字。只输出 JSON：{"target":玩家编号数字,"say":"不超过20字的理由"}');
  return lines.join('\n\n');
}

const SPEECH_FALLBACKS = [
  '我这词平时还挺常见的，大家自己体会。',
  '我觉得我这词挺日常的，先听听大家怎么说。',
  '嗯……我这词不太好描述，反正挺常见的。',
  '我这词跟生活有关，说多了容易暴露。',
];

function fallbackSpeech(p) {
  return SPEECH_FALLBACKS[p.num % SPEECH_FALLBACKS.length];
}

function fallbackWho(g, p) {
  const others = aliveNums(g).filter((n) => n !== p.num);
  if (!others.length) return p.num;
  return others[p.num % others.length];
}

/* ------------------------------ 人类玩家等待 ------------------------------ */

function waitHuman(room, num, kind, timeoutMs) {
  return new Promise((resolve) => {
    const token = randomId(4);
    const timer = setTimeout(() => {
      if (room.wait && room.wait.token === token) {
        room.wait = null;
        resolve({ auto: true, value: null });
      }
    }, timeoutMs);
    room.wait = {
      token, num, kind,
      resolve: (value) => {
        clearTimeout(timer);
        if (room.wait && room.wait.token === token) room.wait = null;
        resolve({ auto: false, value });
      },
    };
  });
}

export function submitSpeech(user, roomId, body) {
  const room = getRoomForUser(roomId, user.id);
  if (room.status !== 'playing' || !room.game) throw new HttpError(400, '游戏不在进行中');
  const p = playerOfUser(room, user.id);
  if (!p || !p.alive) throw new HttpError(400, '你已经出局了，只能旁观');
  if (!room.wait || room.wait.kind !== 'speak' || room.wait.num !== p.num) throw new HttpError(409, '还没轮到你发言');
  const text = String(body?.text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!text) throw new HttpError(400, '说点什么再发送');
  room.wait.resolve({ text });
  return { ok: true };
}

export function submitVote(user, roomId, body) {
  const room = getRoomForUser(roomId, user.id);
  if (room.status !== 'playing' || !room.game) throw new HttpError(400, '游戏不在进行中');
  const g = room.game;
  const p = playerOfUser(room, user.id);
  if (!p || !p.alive) throw new HttpError(400, '你已经出局了，只能旁观');
  const stage = body?.stage;
  if (!room.wait || room.wait.kind !== stage || room.wait.num !== p.num) throw new HttpError(409, '还没轮到你投票');

  if (stage === 'kick') {
    const v = body?.value === 'yes' ? 'yes' : body?.value === 'no' ? 'no' : null;
    if (!v) throw new HttpError(400, '请选择踢人或不踢人');
    room.wait.resolve({ v, say: cleanText(body?.say, 30) || '' });
    return { ok: true };
  }
  if (stage === 'who') {
    const target = Number(body?.value);
    if (!Number.isInteger(target)) throw new HttpError(400, '请选择要投出的玩家');
    if (target === p.num) throw new HttpError(400, '不能投自己');
    const q = playerByNum(g, target);
    if (!q || !q.alive) throw new HttpError(400, '这个玩家已经出局或不存在');
    room.wait.resolve({ target, say: cleanText(body?.say, 30) || '' });
    return { ok: true };
  }
  throw new HttpError(400, '未知的投票阶段');
}

/* ------------------------------ 游戏主流程 ------------------------------ */

function pushFeed(room, item) {
  const g = room.game;
  g.feed.push({ ts: Date.now(), ...item });
}

function setPhase(room, phase) {
  room.game.phase = phase;
  touch(room);
  emit(room);
}

function beginRound(room) {
  const g = room.game;
  g.round += 1;
  g.order = rotate(aliveNums(g), g.round - 1);
  g.speakIdx = 0;
  g.votes = { kick: {}, who: {} };
  g.thinking = null;
  pushFeed(room, { type: 'system', round: g.round, text: `—— 第 ${g.round} 轮 发言开始（顺序：${g.order.map((n) => n + '号').join(' → ')}）——` });
  setPhase(room, 'speaking');
}

async function runSpeakingRound(room) {
  const g = room.game;
  const signal = room.abort?.signal;
  while (room.status === 'playing' && g.speakIdx < g.order.length) {
    const num = g.order[g.speakIdx];
    const p = playerByNum(g, num);
    if (!p || !p.alive) { g.speakIdx += 1; continue; }

    g.thinking = { num, kind: 'speak', startedAt: Date.now(), deadline: Date.now() + SPEAK_HUMAN_MS };
    touch(room);
    emit(room);

    let text = '';
    if (p.kind === 'ai') {
      try {
        const content = await callAi(room, p, speechPrompt(room, p), 25000);
        const j = extractJson(content);
        text = cleanText(j?.say, 120) || cleanText(content, 120);
      } catch (e) {
        if (room.status !== 'playing') return;
        console.warn('[uc] AI 发言失败:', e?.userMessage || e?.message || e);
      }
      if (!text) text = fallbackSpeech(p);
    } else {
      const out = await waitHuman(room, num, 'speak', SPEAK_HUMAN_MS);
      if (room.status !== 'playing') return;
      text = out.auto ? '（思考太久，这轮先不说了，听你们的。）' : String(out.value?.text || '').slice(0, 200);
    }

    g.thinking = null;
    pushFeed(room, { type: 'speech', round: g.round, num, text });
    g.speakIdx += 1;
    touch(room);
    emit(room);
    await sleep(SAFE_GAP_MS, signal);
  }
}

async function runVoteKick(room) {
  const g = room.game;
  const signal = room.abort?.signal;
  g.votes.kick = {};
  setPhase(room, 'voting-kick');
  pushFeed(room, { type: 'system', round: g.round, text: `—— 第 ${g.round} 轮发言结束，全员投票：这一轮要不要踢人？——` });
  emit(room);

  const voters = rotate(aliveNums(g), g.round - 1);
  for (const num of voters) {
    if (room.status !== 'playing') return false;
    const p = playerByNum(g, num);
    if (!p || !p.alive) continue;
    g.thinking = { num, kind: 'kick', startedAt: Date.now(), deadline: Date.now() + VOTE_HUMAN_MS };
    touch(room);
    emit(room);

    let v = 'no';
    let say = '';
    if (p.kind === 'ai') {
      try {
        const content = await callAi(room, p, kickPrompt(room, p), 20000);
        const j = extractJson(content);
        v = j?.vote === 'yes' ? 'yes' : 'no';
        say = cleanText(j?.say, 30);
      } catch (e) {
        if (room.status !== 'playing') return false;
        v = g.round >= 2 ? 'yes' : 'yes';
      }
    } else {
      const out = await waitHuman(room, num, 'kick', VOTE_HUMAN_MS);
      if (room.status !== 'playing') return false;
      if (out.auto) { v = 'no'; say = '（超时未投，视为不踢人）'; }
      else { v = out.value?.v === 'yes' ? 'yes' : 'no'; say = out.value?.say || ''; }
    }
    g.thinking = null;
    g.votes.kick[num] = { v, say };
    pushFeed(room, { type: 'vote', round: g.round, num, text: `${num}号 投票：${v === 'yes' ? '踢人' : '不踢人'}${say ? ` —— ${say}` : ''}` });
    touch(room);
    emit(room);
    await sleep(SAFE_GAP_MS, signal);
  }

  const votes = Object.values(g.votes.kick);
  const yes = votes.filter((x) => x.v === 'yes').length;
  const no = votes.filter((x) => x.v === 'no').length;
  let go = yes > no;
  let forced = false;
  if (go) {
    g.noKickStreak = 0;
  } else {
    g.noKickStreak = (g.noKickStreak || 0) + 1;
    if (g.noKickStreak >= 2) { forced = true; go = true; g.noKickStreak = 0; }
  }
  const verdict = yes > no
    ? '同意踢人，进入「踢出谁」投票'
    : (forced ? '连续 2 轮都不踢人，僵持太久，主持人直接推进到「踢出谁」投票' : '本轮不踢人，继续下一轮发言');
  pushFeed(room, { type: 'system', round: g.round, text: `投票结果：${yes} 票踢人 / ${no} 票不踢人 → ${verdict}` });
  touch(room);
  emit(room);
  await sleep(SAFE_GAP_MS, signal);
  return go;
}

async function runVoteWho(room) {
  const g = room.game;
  const signal = room.abort?.signal;
  g.votes.who = {};
  setPhase(room, 'voting-who');
  pushFeed(room, { type: 'system', round: g.round, text: `—— 现在全员投票：你认为谁是卧底，要踢出谁？——` });
  emit(room);

  const voters = rotate(aliveNums(g), g.round - 1);
  for (const num of voters) {
    if (room.status !== 'playing') return;
    const p = playerByNum(g, num);
    if (!p || !p.alive) continue;
    const others = aliveNums(g).filter((n) => n !== p.num);
    if (!others.length) continue;
    g.thinking = { num, kind: 'who', startedAt: Date.now(), deadline: Date.now() + VOTE_HUMAN_MS };
    touch(room);
    emit(room);

    let target = fallbackWho(g, p);
    let say = '';
    if (p.kind === 'ai') {
      try {
        const content = await callAi(room, p, whoPrompt(room, p), 20000);
        const j = extractJson(content);
        const t = Number(j?.target);
        if (Number.isInteger(t) && others.includes(t)) target = t;
        say = cleanText(j?.say, 30);
      } catch (e) {
        if (room.status !== 'playing') return;
      }
    } else {
      const out = await waitHuman(room, num, 'who', VOTE_HUMAN_MS);
      if (room.status !== 'playing') return;
      if (out.auto) { target = fallbackWho(g, p); say = '（超时未投，系统随机）'; }
      else {
        const t = Number(out.value?.target);
        target = others.includes(t) ? t : fallbackWho(g, p);
        say = out.value?.say || '';
      }
    }
    g.thinking = null;
    g.votes.who[num] = { target, say };
    pushFeed(room, { type: 'vote', round: g.round, num, text: `${num}号 投票踢出：${target}号${say ? ` —— ${say}` : ''}` });
    touch(room);
    emit(room);
    await sleep(SAFE_GAP_MS, signal);
  }

  // 计票
  const tally = {};
  for (const v of Object.values(g.votes.who)) tally[v.target] = (tally[v.target] || 0) + 1;
  let max = 0;
  let top = [];
  for (const [k, c] of Object.entries(tally)) {
    const n = Number(k);
    if (c > max) { max = c; top = [n]; } else if (c === max) top.push(n);
  }
  if (!top.length) {
    pushFeed(room, { type: 'system', round: g.round, text: '没有人投票，本轮无人出局。' });
    touch(room);
    emit(room);
    await sleep(SAFE_GAP_MS, signal);
    return;
  }
  if (top.length > 1) {
    g.tieStreak = (g.tieStreak || 0) + 1;
    if (g.tieStreak < 2) {
      pushFeed(room, { type: 'system', round: g.round, text: `平票（${top.map((n) => n + '号').join('、')} 各 ${max} 票），本轮无人出局。` });
      touch(room);
      emit(room);
      await sleep(SAFE_GAP_MS, signal);
      return;
    }
    const pick = top[Math.floor(Math.random() * top.length)];
    pushFeed(room, { type: 'system', round: g.round, text: `又平票了（${top.map((n) => n + '号').join('、')} 各 ${max} 票），僵持不下，主持人随机决定：${pick}号 被投票出局。` });
    top.length = 0;
    top.push(pick);
  }
  g.tieStreak = 0;

  const outNum = top[0];
  const outP = playerByNum(g, outNum);
  outP.alive = false;
  g.eliminated = { round: g.round, num: outNum, role: outP.role, votes: max };
  pushFeed(room, {
    type: 'system', round: g.round,
    text: `${outNum}号「${outP.name}」被投票出局！TA 的身份是【${outP.role === 'undercover' ? '卧底' : '平民'}】（词先保密，游戏结束后公布）。`,
  });

  const alive = g.players.filter((p) => p.alive);
  const aliveUndercovers = alive.filter((p) => p.role === 'undercover').length;
  const aliveCivilians = alive.length - aliveUndercovers;
  if (aliveUndercovers === 0) {
    g.result = { winner: 'civilian', reason: 'all-undercovers-out' };
  } else if (aliveUndercovers >= aliveCivilians) {
    g.result = { winner: 'undercover', reason: 'undercovers-not-less' };
  }
  touch(room);
  emit(room);
  await sleep(SAFE_GAP_MS, signal);
}

async function runGame(room) {
  const g = room.game;
  // 1. 出题
  setPhase(room, 'generating');
  const pair = await generateWords(room);
  if (room.status !== 'playing') return;
  g.wordPair = pair;
  g.players.forEach((p) => { p.word = p.role === 'undercover' ? pair.undercover : pair.civilian; });
  pushFeed(room, { type: 'system', round: 0, text: `游戏开始！本局 ${g.players.length} 名玩家，其中卧底 ${room.undercoverCount} 名。每人已拿到自己的词，翻开你的词卡看看吧。` });

  // 2. 轮次循环
  beginRound(room);
  while (room.status === 'playing' && !g.result) {
    await runSpeakingRound(room);
    if (room.status !== 'playing') return;
    const go = await runVoteKick(room);
    if (room.status !== 'playing') return;
    if (!go) { beginRound(room); continue; }
    await runVoteWho(room);
    if (room.status !== 'playing') return;
    if (g.result) break;
    beginRound(room);
  }

  if (room.status !== 'playing') return;
  g.phase = 'done';
  g.thinking = null;
  const winner = g.result?.winner || 'none';
  pushFeed(room, {
    type: 'system', round: g.round,
    text: winner === 'civilian' ? '🎉 所有卧底均已出局，平民获胜！' : winner === 'undercover' ? '🕵️ 卧底人数已不少于平民，卧底获胜！' : '游戏结束。',
  });
  room.status = 'finished';
  touch(room);
  emit(room);
  saveMatch(room);
}

/* ------------------------------ 再来一局 / 离开 ------------------------------ */

export function again(user, roomId) {
  const room = getRoomForUser(roomId, user.id);
  requireHost(room, user);
  if (room.status === 'playing') throw new HttpError(400, '游戏还在进行中');
  if (room.status === 'waiting') return publicRoom(room, user.id);
  if (room.timer) { clearTimeout(room.timer); room.timer = null; }
  room.status = 'waiting';
  room.game = null;
  room.abort = null;
  room.wait = null;
  touch(room);
  emit(room);
  return publicRoom(room, user.id);
}

function saveMatch(room) {
  const g = room.game;
  if (!g || !g.result) return;
  const players = g.players.map((p) => ({ num: p.num, name: p.name, kind: p.kind, role: p.role, word: p.word, alive: p.alive }));
  query(
    `INSERT INTO uc_matches (room_code, players_count, undercover_count, winner, rounds, word_civilian, word_undercover, players)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [room.code, g.players.length, room.undercoverCount, g.result.winner || '', g.round,
      g.wordPair?.civilian || '', g.wordPair?.undercover || '', JSON.stringify(players)]
  ).catch((e) => console.warn('[uc] 保存对局记录失败:', e.message));
}

export function closeRoom(room, reason) {
  if (room.status === 'closed') return;
  room.status = 'closed';
  room.closeReason = reason || '房间已关闭';
  if (room.timer) { clearTimeout(room.timer); room.timer = null; }
  try { room.abort?.abort(); } catch {}
  if (room.game) room.game.thinking = null;
  if (room.wait) {
    try { room.wait.resolve(null); } catch {}
    room.wait = null;
  }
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
    room.humans = room.humans.filter((h) => h.userId !== user.id);
    if (room.humans.length > 1) room.hostUndercover = false;
    touch(room);
    emit(room);
  } else {
    closeRoom(room, '有玩家离开了，房间关闭');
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