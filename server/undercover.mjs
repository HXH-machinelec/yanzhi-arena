/**
 * 谁是卧底房间：内存态 + SSE 推送。
 * 状态机：waiting → playing（generating → speaking → voting → … → done）→ finished / closed
 *
 * 规则要点：
 * - 4~8 名玩家（人类 + AI 自由组合，房主可设「观战模式」= 全 AI，无人类玩家）；
 * - 房主选卧底数量；只有自己一个人类玩家时可以把房主自己设为卧底（2 名以上人类时不允许）；
 * - 开局调用大模型生成一对相近名词（平民词 / 卧底词），每人只知道自己的词，AI 也不知道自己是不是卧底；
 * - 每轮按编号顺序发言 → 全员投票「投谁 / 弃票」→ 最高票出局并公开身份；管理员在游戏中可直接强制指定一人出局（不公示）；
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
const DEFAULT_MODELS = ['deepseek-v4.1-flash-1214', 'qwen-plus', 'qwen-max', 'qwen-turbo', 'qwen3.5-plus', 'deepseek-v3.1'];
const AI_NAMES = ['小机灵', '阿呆', '老六', '大聪明', '土豆', '汤圆', '阿飞', '小满', '老狐狸', '馒头', '橘子', '七月', '小胖', '阿正', '麻薯', '汤包', '二狗', '豆芽'];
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

// 每个 AI 随机带一个“说话小习惯”，避免全场一个腔调（有房主人设提示词的 AI 不叠加）
const SPEECH_STYLES = [
  '说话很短，常常只有半句：“嗯，差不多吧。”“应该吧。”',
  '爱先反问一句再表态：“这还用问吗，肯定……”“不然呢？”',
  '有点犹豫，常带“好像、可能、应该是、我猜”。',
  '有点爱吐槽，听到离谱的说法会笑一下：“哈？这也行。”',
  '慢半拍，爱拖一下再开口：“嗯……让我想想。”',
  '说话直，不绕弯，但别用书面语。',
  '喜欢先顺着别人的话接一句，再补半句自己的。',
  '比较谨慎，说话留余地：“不一定对”“我也说不准”。',
  '偶尔开个小玩笑逗别人，但不刻薄。',
  '话不多，偶尔冒一句挺损的点评。',
  '语气轻松，爱用“哈哈、嘿嘿”带过。',
  '像打字聊天一样省主语：“感觉还行”“挺正常的吧”。',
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
  if (!models || !models.length) return 'deepseek-v4.1-flash-1214';
  const prefer = ['deepseek-v4.1-flash-1214', 'qwen-plus', 'qwen3.5-plus', 'qwen-max', 'qwen-flash', 'qwen-turbo'];
  for (const p of prefer) if (models.includes(p)) return p;
  return models[0];
}

function nextAiName(room) {
  const used = new Set(room.ais.map((a) => a.name));
  for (let i = 0; i < AI_NAMES.length; i += 1) {
    const n = AI_NAMES[(room.ais.length + i) % AI_NAMES.length];
    if (!used.has(n)) return n;
  }
  return `AI-${room.ais.length + 1}`;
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

function publicRoom(room, userId, isAdmin = false) {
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
      mustVote: g.round >= 3 || (g.noOutStreak || 0) >= 1,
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
    isAdmin: !!isAdmin,
    nextAi: { name: nextAiName(room), model: pickDefaultModel(room.api.models || []), depth: 'off' },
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
      const payload = JSON.stringify({ type: 'snapshot', room: publicRoom(room, client.userId, client.isAdmin) });
      client.res.write(`event: snapshot\ndata: ${payload}\n\n`);
    } catch {}
  }
}

export function attachEvents(roomId, res, userId, isAdmin = false) {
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
  room.clients.set(key, { res, userId, isAdmin: !!isAdmin });
  const first = JSON.stringify({ type: 'snapshot', room: publicRoom(room, userId, isAdmin) });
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

export function getRoomView(roomId, userId, isAdmin = false) {
  const room = getRoomForUser(roomId, userId);
  return publicRoom(room, userId, isAdmin);
}

export function getMyRoom(user) {
  let latest = null;
  for (const r of rooms.values()) {
    if (r.status === 'closed') continue;
    if (roleOf(r, user.id) && (!latest || r.updatedAt > latest.updatedAt)) latest = r;
  }
  return latest ? publicRoom(latest, user.id, !!user.is_admin) : null;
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
  return publicRoom(room, user.id, !!user.is_admin);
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
  if (room.humans.some((h) => h.userId === user.id)) return publicRoom(room, user.id, !!user.is_admin);
  if (room.status !== 'waiting') throw new HttpError(409, '这个房间已经开始了，等下一局开始前再加入吧');
  if (room.humans.length + room.ais.length >= room.totalPlayers) throw new HttpError(409, '房间已经满了');
  room.humans.push({ userId: user.id, name: displayName(user), isHost: false });
  // 有 2 名以上人类玩家时，不允许房主把自己设为卧底
  if (room.humans.length >= 2) room.hostUndercover = false;
  touch(room);
  emit(room);
  return publicRoom(room, user.id, !!user.is_admin);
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
  return publicRoom(room, user.id, !!user.is_admin);
}

export function addAi(user, roomId, body) {
  const room = getRoomForUser(roomId, user.id);
  requireHost(room, user);
  if (room.status !== 'waiting') throw new HttpError(400, '游戏已经开始，不能再添加 AI 玩家');
  if (room.humans.length + room.ais.length >= room.totalPlayers) throw new HttpError(400, '房间已经满员，先把人数上限调大或移除别的 AI 玩家');
  const model = String(body?.model || '').trim().slice(0, 80) || pickDefaultModel(room.api.models);
  const depth = normDepth(body?.depth);
  const prompt = String(body?.prompt || '').trim().slice(0, 1000);
  const name = (String(body?.name || '').trim().slice(0, 16)) || nextAiName(room);
  room.ais.push({ id: randomId(4), name, model, depth, prompt });
  touch(room);
  emit(room);
  return publicRoom(room, user.id, !!user.is_admin);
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
  return publicRoom(room, user.id, !!user.is_admin);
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
  return publicRoom(room, user.id, !!user.is_admin);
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
    p.style = (p.kind === 'ai' && !p.prompt) ? SPEECH_STYLES[Math.floor(Math.random() * SPEECH_STYLES.length)] : '';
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
    votes: { who: {} },
    eliminated: null,
    result: null,
    startedAt: Date.now(),
    kickCtrl: new AbortController(),
    forceKick: null,
    noOutStreak: 0,
    tieStreak: 0,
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
  return publicRoom(room, user.id, !!user.is_admin);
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
    '卧底拿到的词和大家略有不同。重点：没人知道自己的身份——卧底本人也以为自己是平民，所有人都只能靠听别人说话来判断。',
    `你是 ${p.num}号「${p.name}」。你的词是：「${p.word}」。`,
    '规则：每轮按顺序说一句话描述自己的词（不能说出词本身，也不能带出词里的字）；一轮说完所有人直接投票：投给最像卧底的人或弃票，得票最多的人出局并公开身份（不公开词）；卧底全部出局平民赢，卧底人数不少于平民则卧底赢。',
    '',
    '【真人是怎么玩这个游戏的（照着做）】',
    '1. 开局别把话说细。第一轮大家都谨慎：拿到「地铁」可能只说“一种很方便的交通工具，出门常坐”，拿到「西瓜」可能只说“夏天常吃的水果”。先给一个模糊的大方向，具体的留到后面几轮再补。',
    '2. 边听边猜“大家拿到的到底是什么词”。听完别人的描述，先把自己的词和别人的话放一起比：合起来更像哪个词？和我的差在哪？——先怀疑自己，再怀疑别人。',
    '3. 一旦发现自己可能对不上，绝不能点破别人。如果你越听越觉得“他们说的怎么跟我的不一样”，那很可能你的词才是少数那边。这时：',
    '   · 不要纠正别人，不说“你说的不对”“这东西没那个功能”“我的词不会这样”——这种话一说出口，等于当场承认自己词和大家不同。',
    '   · 轮到你时，把别人已经说过的方向用更笼统的话接下去（别人说“能制冷”，你就说“夏天用着挺舒服”；别人说“要买票”，你就说“出门少不了”），少提自己词独有的特点。',
    '   · 别慌、别过度解释、别自曝，也别突然沉默，像没事人一样正常接话；有机会就轻轻把话题带向别人，比如问一句“3号你说的那个我有点没听明白”。',
    '   · 发言和投票理由里都绝对不要说“我的词没有这个”“我的不会这样”“跟我拿的对不上”——拿自己的词当标准去否定别人，是卧底最容易露馅的一句话；心里觉得对不上就憋着，换个理由说。',
    '4. 怀疑别人也用问句，不下判决书。真人不常说“3号肯定在瞎说”，更常说“3号说的我怎么没太听懂”“3号你家那个真能这样啊？”，让对方多说、自己多听。',
    '5. 真正可疑的人：一直含糊其辞给不出信息的、只会“我也觉得”“我也是”跟风的、前后说法打架的、说出来的方向和大家明显不搭的。别因为一句细节怪就咬死谁，也别因为别人说得细就认定他是卧底。',
    '6. 第一轮通常没人有把握，拿不准就弃票再听一轮；第二轮开始才是真交锋：补新角度、追问、对质。别因为别人说得具体、知道细节就怀疑他——那多半是平民。',
    '7. 别当“答题选手”：不用每轮都说得又准又全，有时随口半句、有时跟着别人补一句就够了。',
    '',
    '【说话不能有 AI 味】',
    '- 一条 8~45 字，口语，长短随意，可以只有半句，比如“嗯……我家好像也有一个。”“啊？还能这样。”',
    '- 口头禅别多用：整局偶尔来一个“嗯、诶、好像、感觉、有点、吧”就够了；不要每句都“说实话/讲真/其实/笑死”开头，更不要每句结尾都挂“笑死”或“啊”。',
    '- 不写小作文，不“因为…所以…”，不总结陈词、不排比、不列点，不用“逻辑矛盾/不合常理/存在漏洞”这类书面词。',
    '- 不用每句都点评别人：一半的发言只讲自己；提到别人就直接说“3号…”，口语化。',
    '- 别复读别人，别每轮开头都一个模子。',
  ];
  if (p.style) lines.push(`【你平时说话的小习惯（自然带出来就行，别刻意表演，每句都别硬套）】${p.style}`);
  if (p.prompt) lines.push(`【房主为你设定的人格/风格提示（必须遵守）】${p.prompt}`);
  return lines.join('\n');
}

function feedTranscript(g, { limit = 60 } = {}) {
  const items = g.feed.slice(-limit).map((f) => {
    if (f.type === 'speech') return `第${f.round}轮 ${f.num}号：${f.text}`;
    // 投票只给看“谁投了谁/投了什么”，不把别人的理由喂给模型，免得后手照抄
    if (f.type === 'vote') return `[投票] ${String(f.text || '').split(' —— ')[0]}`;
    return `[系统] ${f.text}`;
  });
  return items.join('\n') || '（暂无）';
}

/* 口语撞车检测：同一轮里说得跟别人几乎一样就重说一次 */
function textBigrams(str) {
  const t = String(str || '').replace(/[\s，。！？、,.!?：:;；"'“”‘’（）()~～…—-]/g, '');
  const out = new Set();
  for (let i = 0; i < t.length - 1; i += 1) out.add(t.slice(i, i + 2));
  if (!out.size && t) out.add(t);
  return out;
}
function textSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = textBigrams(a); const B = textBigrams(b);
  let inter = 0;
  for (const x of A) if (B.has(x)) inter += 1;
  const uni = A.size + B.size - inter;
  return uni ? inter / uni : 0;
}
function bestMatch(text, samples) {
  let hit = null; let score = 0;
  for (const sm of samples) {
    const sc = textSimilarity(text, sm.text || '');
    if (sc > score) { score = sc; hit = sm; }
  }
  return { hit, score };
}

// “我那没这功能”“我咋没这感觉”这种拿自己词当标准否定别人的话，是卧底最容易露馅的句子：出现就重说
const NONCLUE_RE = /(先听听大家|听听大家怎么说|我这词.{0,4}挺?日常|不太好描述.{0,4}反正|说多了容易暴露|大家自己体会|挺常见的，先)/;
const SELF_REVEAL_RE = /(我|俺)[那这](里|边|个)?的?(可)?(从来)?没|我(咋|怎|怎么|怎么都|咋就|真是|真|也|还|确实|其实|倒|倒是)?(都)?没(听|见|有|说|这|那|啥|感觉|注意|留意|看到|闻到|察觉|发现|遇见|见过)|我的(词)?(里|身上)?没|我这不|没这(功能|感觉|说法|事|声音|习惯|玩意儿)|没这么(省|快|响|大)|没见过这/;
const BAD_SUSPICION_RE = /(太具体|说得太细|说的太细|太细了|细节太多|太详细|知道得太细|知道得太多|太准了|太准确|太刻意|太清楚了|太精确|太详细了)/;
const SAFE_WHO_REASONS = ['{t}号说的跟大伙不太一样', '{t}号讲得有点空，没听出啥', '{t}号前后说的有点对不上', '{t}号一直在跟着别人说', '{t}号说得太含糊，像在躲'];
function pickFrom(arr, seed) { return arr[Math.abs(Number(seed) || 0) % arr.length]; }
function leaksWord(text, word) { return !!(word && text && String(text).includes(word)); }
function sharedNgrams(a, b, n = 4) {
  const norm = (x) => String(x || '').replace(/[\s，。！？、,.!?：:;；"'“”‘’（）()~～…—-]/g, '');
  const A = norm(a); const B = norm(b);
  if (A.length < n || B.length < n) return 0;
  const set = new Set();
  for (let i = 0; i <= B.length - n; i += 1) set.add(B.slice(i, i + n));
  const seen = new Set();
  for (let i = 0; i <= A.length - n; i += 1) {
    const g = A.slice(i, i + n);
    if (set.has(g)) seen.add(g);
  }
  return seen.size;
}

function exitSignal(room) {
  const g = room.game;
  const sigs = [];
  if (room.abort?.signal) sigs.push(room.abort.signal);
  if (g?.kickCtrl?.signal) sigs.push(g.kickCtrl.signal);
  if (!sigs.length) return undefined;
  if (sigs.length === 1) return sigs[0];
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(sigs);
  return sigs[0];
}

async function callAi(room, p, userContent, timeoutMs = 25000) {
  const g = room.game;
  const messages = [
    { role: 'system', content: systemPromptFor(room, p) },
    { role: 'user', content: userContent },
  ];
  const out = await chatStream({
    baseUrl: room.api.baseUrl, apiKey: room.api.apiKey, model: p.model, messages,
    depth: normDepth(p.depth), timeoutMs, signal: exitSignal(room), temperature: 0.95,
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
  if (mine.length) lines.push(`你自己之前说过的（别重复同样的角度，也别比之前更具体）：\n${mine.join('\n')}`);
  if (cur.length) {
    lines.push(`本轮已经发言的玩家：\n${cur.join('\n')}`);
    if (g.round === 1) {
      lines.push('这是第一轮，前面的人已经开口了。先在脑子里比一下：他们说的合起来更像什么？跟你的词是一回事吗？');
      lines.push('· 如果差不多：就顺着补一句轻的，给点方向但别把独有的细节说透。');
      lines.push('· 如果感觉对不上：千万别纠正他们，也别提你词里才有的东西，挑一句他们听了也能点头的模糊话接上。');
      lines.push('· 也可以顺口问前面某个人一句（“3号你说的那个是……？”），让对方多说点。');
    } else {
      lines.push(`这是第 ${g.round} 轮，你是第 ${cur.length + 1} 个发言的：可以补一个之前没人提过的新角度，或者轻轻追问/回应前面某个人；但同样别把词里独有的细节说透。`);
    }
  } else if (g.round === 1) {
    lines.push('这是第一轮，你是第一个开场。只给一个大方向就行（属于哪一类、什么时候会用到、大概什么感觉），比如“一种出门常坐、要买票的交通工具”“夏天常吃的、切开甜甜的水果”，先别把具体细节说出来。');
  } else {
    lines.push(`这是第 ${g.round} 轮，本轮你先说：给一个比上一轮稍具体一点、但还没到报答案程度的线索，也别跟之前谁的说法重复。`);
  }
  lines.push('可选的角度（挑一个这轮还没人用过的）：用来干什么、什么时候用、在哪能见到、长什么样/什么做的、手感和声音、贵不贵、你自己对它什么感觉。');
  if (cur.length) {
    lines.push('看看上面本轮已经说过的话：别用他们用过的开头词、句式和角度（比如别人已经说“骑着……能装东西”，你就换个完全不同的角度），别和他们说成一个意思、一个模子。');
  }
  lines.push('永远记住：如果前面说的和你的词有出入，先说一句模糊、往大家方向靠的话，绝不能直接说“你们说的不对/没这个功能”。');
  lines.push('硬性要求：不能说出你的词，也不能出现词里的任何一个字；别用“挺常见的/我很喜欢/日常用品”这种谁都能套的纯空话，也别和别人的句子一个模子。');
  lines.push('句式也要换着来：别人这轮或上一轮用过的开头和模板（比如大家都说“XX用久了……”“我那个还能……”），你就别再用，换个说法。');
  lines.push('请说一句像真人的口语，只输出 JSON：{"say":"你的发言，8~45字"}');
  return lines.join('\n\n');
}

function votePrompt(room, p) {
  const g = room.game;
  const others = aliveNums(g).filter((n) => n !== p.num);
  const names = others.map((n) => {
    const q = playerByNum(g, n);
    return `${n}号「${q.name}」`;
  }).join('、');
  const mustVote = g.round >= 3 || (g.noOutStreak || 0) >= 1;
  const lines = [
    `第 ${g.round} 轮发言结束，现在投票：把你觉得最像卧底的人投出去，或者弃票（target 填 0）。`,
    `你可以投的对象（不能投自己）：${names}。`,
    `全部发言记录：\n${feedTranscript(g)}`,
  ];
  if (g.eliminated) lines.push(`上一轮出局的是 ${g.eliminated.num}号（${g.eliminated.role === 'undercover' ? '卧底' : '平民'}）。`);
  lines.push('怎么判断（重点看）：');
  lines.push('① 先别急着抓人：把大家这轮的描述拼起来，看合起来像什么。如果每个人说的都能对上同一个东西（哪怕细节有点出入），那就没有可疑的人——没把握就弃票（target:0），别为了投票硬挑一个人。');
  lines.push('② 说得具体、知道细节不是疑点！比如聊蜜蜂，有人说“住在一间间小格子的房子里”“里面有甜甜的东西”，这完全是正常描述、对得上，绝不能因为“甜甜的”“太具体”去投他。谁说得越像那么回事，越不像卧底。');
  lines.push('③ 真正值得投的：说的方向跟大家明显不是同一个东西（别人都在说 A，他像在说 B）、前后自相矛盾、一直空泛跟风啥信息都没给的人。');
  lines.push('④ 如果你越听越觉得自己的词跟别人对不上（你才可能是卧底）：别自曝，别投那个说得最清楚的人；可以挑一个话说得最含糊、最跟风的人投，没把握就弃票。');
  lines.push('⑤ 别随大流：前面的人投了谁你看不到理由，按你自己的判断来。');
  lines.push(`⑥ ${mustVote ? '这一轮必须投一个还在场的人，不能弃票（target 不能是 0）。' : '实在没有怀疑的人就弃票（target 填 0），不要瞎投。'}`);
  lines.push('理由要口语、不超过 20 字，点名他具体说过的某句话或某种表现（例：“3号说的跟大伙对不上”“4号前后矛盾”“5号一直跟着别人说”）；不能拿“太具体/说得太细/太准了”当理由；别写“我那没这功能/我的不会这样”，别评价自己，别用书面词。');
  lines.push('只输出 JSON：{"target":玩家编号数字（弃票填0）,"say":"不超过20字的理由"}');
  return lines.join('\n\n');
}

const SPEECH_FALLBACKS = [
  '就一平时能见着的东西，具体的我嘴笨说不清。',
  '挺常见的一样东西吧，你们应该也熟。',
  '嗯……反正平时挺常用的，我先说这么多。',
  '跟生活有关的一样东西，一时说不上来。',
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
  if (!room.wait || room.wait.kind !== 'who' || room.wait.num !== p.num) throw new HttpError(409, '还没轮到你投票');
  const target = Number(body?.value);
  if (!Number.isInteger(target) || target < 0) throw new HttpError(400, '请选择要投的玩家，或者弃票');
  const mustVote = g.round >= 3 || (g.noOutStreak || 0) >= 1;
  if (target === 0) {
    if (mustVote) throw new HttpError(400, '这一轮必须投一个还在场的玩家，不能弃票');
    room.wait.resolve({ target: 0, say: cleanText(body?.say, 30) || '' });
    return { ok: true };
  }
  if (target === p.num) throw new HttpError(400, '不能投自己');
  const q = playerByNum(g, target);
  if (!q || !q.alive) throw new HttpError(400, '这个玩家已经出局或不存在');
  room.wait.resolve({ target, say: cleanText(body?.say, 30) || '' });
  return { ok: true };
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
  g.votes = { who: {} };
  g.thinking = null;
  g.kickCtrl = new AbortController();
  pushFeed(room, { type: 'system', round: g.round, text: `—— 第 ${g.round} 轮 发言开始（顺序：${g.order.map((n) => n + '号').join(' → ')}）——` });
  setPhase(room, 'speaking');
}

async function runSpeakingRound(room) {
  const g = room.game;
  const signal = exitSignal(room);
  while (room.status === 'playing' && !g.forceKick && g.speakIdx < g.order.length) {
    const num = g.order[g.speakIdx];
    const p = playerByNum(g, num);
    if (!p || !p.alive) { g.speakIdx += 1; continue; }

    g.thinking = { num, kind: 'speak', startedAt: Date.now(), deadline: Date.now() + SPEAK_HUMAN_MS };
    touch(room);
    emit(room);

    let text = '';
    if (p.kind === 'ai') {
      // 跟所有人（包括自己前几轮）说过的话比，撞车或说漏嘴就重说一次
      const said = g.feed
        .filter((f) => f.type === 'speech' && !(f.round === g.round && f.num === p.num))
        .map((f) => ({ num: f.num, round: f.round, text: f.text }));
      let lastIssue = ''; let best = ''; let bestScore = 2;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        let content = '';
        try {
          const extra = attempt === 0 ? '' : `\n\n【重说】${lastIssue}，只输出 JSON：{"say":"..."}`;
          content = await callAi(room, p, speechPrompt(room, p) + extra, 25000);
        } catch (e) {
          if (room.status !== 'playing' || g.forceKick) return;
          console.warn('[uc] AI 发言失败:', e?.userMessage || e?.message || e);
          break;
        }
        const j = extractJson(content);
        const cand = cleanText(j?.say, 120) || cleanText(content, 120);
        if (!cand) { lastIssue = '上次没按格式回答'; continue; }
        const reveal = SELF_REVEAL_RE.test(cand);
        const wordLeak = leaksWord(cand, p.word);
        const nonClue = NONCLUE_RE.test(cand);
        const m = bestMatch(cand, said);
        const gramHit = m.score < 0.42 ? said.find((x) => x.round === g.round && sharedNgrams(cand, x.text, 4) >= 1) : null;
        if (!reveal && !wordLeak && !nonClue && m.score < 0.42 && !gramHit) { text = cand; best = ''; break; }
        const parts = [];
        if (wordLeak) parts.push(`你刚才说的“${cand}”里直接出现了你的词本身，违规，绝对不能说这个词，换个说法`);
        if (nonClue) parts.push(`你刚才说的“${cand}”等于啥信息都没给，别讲“先听听大家怎么说/挺常见的”这种套话，要给一个模糊的大方向线索（例：一种出门用的东西 / 下雨后天上能看到的）`);
        if (reveal) parts.push(`你刚才说的“${cand}”里带了“我这没这功能”这类拿自己词当标准的说法，容易露馅，换个说法，别提自己词有没有什么`);
        if (m.score >= 0.42) parts.push(`你刚才说的“${cand}”跟 ${m.hit ? `${m.hit.num}号` : '别人'}说过的太像了（简直一个模子），换一个完全不同的角度和说法，别用他们用过的词和句式`);
        else if (gramHit) parts.push(`你刚才说的“${cand}”跟 ${gramHit.num}号 这轮说的撞了词（有整段一样的说法），换个开头、换个角度，别说成同一句`);
        lastIssue = parts.join('；');
        if (!reveal && !wordLeak && !nonClue && m.score < 0.42 && !best) { best = cand; }
      }
      if (!text) text = best || fallbackSpeech(p);
    } else {
      const out = await waitHuman(room, num, 'speak', SPEAK_HUMAN_MS);
      if (room.status !== 'playing' || g.forceKick) return;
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

async function runVote(room) {
  const g = room.game;
  const signal = exitSignal(room);
  g.votes.who = {};
  setPhase(room, 'voting');
  pushFeed(room, { type: 'system', round: g.round, text: `—— 第 ${g.round} 轮发言结束，全员投票：投出你怀疑的卧底，或者弃票 ——` });
  emit(room);

  const voters = rotate(aliveNums(g), g.round - 1);
  const mustVote = g.round >= 3 || (g.noOutStreak || 0) >= 1;
  for (const num of voters) {
    if (room.status !== 'playing' || g.forceKick) return;
    const p = playerByNum(g, num);
    if (!p || !p.alive) continue;
    const others = aliveNums(g).filter((n) => n !== p.num);
    if (!others.length) continue;
    g.thinking = { num, kind: 'who', startedAt: Date.now(), deadline: Date.now() + VOTE_HUMAN_MS };
    touch(room);
    emit(room);

    let target = mustVote ? fallbackWho(g, p) : 0;
    let say = '';
    if (p.kind === 'ai') {
      const prevSays = g.feed
        .filter((f) => f.type === 'vote' && String(f.text || '').includes('投票：'))
        .map((f) => ({ num: f.num, text: String(f.text || '').split(' —— ')[1] || '' }))
        .filter((x) => x.text);
      let lastIssue = ''; let best = ''; let bestScore = 2;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (g.forceKick) return;
        let content = '';
        try {
          const extra = attempt === 0 ? '' : `\n\n【重说】${lastIssue}，只输出 JSON：{"target":数字,"say":"..."}`;
          content = await callAi(room, p, votePrompt(room, p) + extra, 20000);
        } catch (e) {
          if (room.status !== 'playing' || g.forceKick) return;
          break;
        }
        if (g.forceKick) return;
        const j = extractJson(content);
        const rawT = Number(j?.target);
        const t = (Number.isInteger(rawT) && (rawT === 0 || others.includes(rawT))) ? rawT : -1;
        const cs = cleanText(j?.say, 30);
        if (t < 0) { lastIssue = `target 只能填 0（弃票）或者还在场的玩家编号（${others.join('、')}），不能投自己或出局的人`; continue; }
        if (t === 0 && mustVote) { lastIssue = '这一轮必须投一个还在场的人，不能弃票（target 不能是 0）'; continue; }
        if (!cs) { lastIssue = '上次没按格式回答'; continue; }
        const reveal = SELF_REVEAL_RE.test(cs);
        const wordLeak = leaksWord(cs, p.word);
        const selfRef = new RegExp(`(^|[^0-9])${p.num}号`).test(cs);
        const mentionNums = [...cs.matchAll(/(\d+)\s*号/g)].map((x) => Number(x[1]));
        const wrongRef = t === 0 ? mentionNums.length > 0 : mentionNums.some((n) => n !== t);
        const badBasis = BAD_SUSPICION_RE.test(cs);
        const m = bestMatch(cs, prevSays);
        if (!reveal && !wordLeak && !selfRef && !wrongRef && !badBasis && m.score < 0.5) {
          target = t; say = cs; best = ''; break;
        }
        const parts = [];
        if (t === 0) parts.push('你选了弃票（target 0），理由就别提某个玩家几号了，说一句“没太怀疑谁/再听听”就行');
        else if (wrongRef) parts.push(`你投的是 ${t}号，但理由里说的是 ${mentionNums.join('、')}号（别人、自己或已出局的人），理由必须说的是 ${t}号，或者别提编号`);
        if (badBasis) parts.push('“说得太细/太具体/太准了”不是可疑的理由，那反而说明他大概率是平民；要投就投说的跟大伙明显对不上、自相矛盾或只会跟风的人；没把握就弃票（这一轮允许的话 target 填 0）');
        if (wordLeak) parts.push(`你刚才的理由“${cs}”里把自己的词说出来了，绝对不能说，换个说法`);
        if (selfRef) parts.push(`你刚才的理由“${cs}”说的是你自己（${p.num}号），不能评价自己，理由要针对你投的那个人`);
        if (reveal) parts.push(`你刚才的理由“${cs}”里说了自己词没这没那，等于告诉别人你和大家不一样（卧底这样会当场露馅），换个说法，别提自己有没有`);
        if (m.score >= 0.5) parts.push(`你刚才的理由“${cs}”跟 ${m.hit ? `${m.hit.num}号` : '前面的人'}说的几乎一样，换个角度和说法`);
        lastIssue = parts.join('；');
        if (!reveal && !wordLeak && !selfRef && !wrongRef && !badBasis && m.score < bestScore) { bestScore = m.score; best = cs; }
      }
      if (g.forceKick) return;
      if (!say) {
        if (target > 0) say = best || pickFrom(SAFE_WHO_REASONS, num * 5 + target * 3 + g.round * 7).replace('{t}', String(target));
        else say = '没太怀疑谁，再听听';
      }
    } else {
      const out = await waitHuman(room, num, 'who', VOTE_HUMAN_MS);
      if (room.status !== 'playing' || g.forceKick) return;
      if (out.auto) { target = mustVote ? fallbackWho(g, p) : 0; say = '（超时未投，算弃票）'; }
      else {
        const t = Number(out.value?.target);
        target = (t === 0 && !mustVote) ? 0 : (others.includes(t) ? t : (mustVote ? fallbackWho(g, p) : 0));
        say = out.value?.say || '';
      }
    }
    g.thinking = null;
    g.votes.who[num] = { target, say };
    const label = target > 0 ? `投票：${target}号` : '弃票';
    pushFeed(room, { type: 'vote', round: g.round, num, text: `${num}号 ${label}${say ? ` —— ${say}` : ''}` });
    touch(room);
    emit(room);
    await sleep(SAFE_GAP_MS, signal);
  }
  if (room.status !== 'playing' || g.forceKick) return;

  // 计票（弃票不计入）
  const allVotes = Object.values(g.votes.who);
  const abstains = allVotes.filter((v) => !v.target).length;
  const tally = {};
  for (const v of allVotes) if (v.target) tally[v.target] = (tally[v.target] || 0) + 1;
  let max = 0; let top = [];
  for (const [k, c] of Object.entries(tally)) {
    const n = Number(k);
    if (c > max) { max = c; top = [n]; } else if (c === max) top.push(n);
  }
  if (!top.length) {
    g.noOutStreak = (g.noOutStreak || 0) + 1;
    if (g.noOutStreak >= 3) {
      const alive = aliveNums(g);
      const pick = alive[Math.floor(Math.random() * alive.length)];
      pushFeed(room, { type: 'system', round: g.round, text: `全员弃票（${abstains} 票弃票），连续几轮没人出局，主持人随机决定：${pick}号 出局。` });
      await eliminateAndCheck(room, pick, 0);
      return;
    }
    pushFeed(room, { type: 'system', round: g.round, text: `全员弃票（${abstains} 票弃票），本轮无人出局。` });
    touch(room); emit(room);
    await sleep(SAFE_GAP_MS, signal);
    return;
  }
  if (top.length > 1) {
    g.noOutStreak = (g.noOutStreak || 0) + 1;
    g.tieStreak = (g.tieStreak || 0) + 1;
    if (g.tieStreak < 2) {
      pushFeed(room, { type: 'system', round: g.round, text: `平票（${top.map((n) => n + '号').join('、')} 各 ${max} 票${abstains ? `，${abstains} 票弃票` : ''}），本轮无人出局。` });
      touch(room); emit(room);
      await sleep(SAFE_GAP_MS, signal);
      return;
    }
    const pick = top[Math.floor(Math.random() * top.length)];
    pushFeed(room, { type: 'system', round: g.round, text: `又平票了（${top.map((n) => n + '号').join('、')} 各 ${max} 票），僵持不下，主持人随机决定：${pick}号 被投票出局。` });
    top = [pick];
  }
  g.tieStreak = 0;
  g.noOutStreak = 0;
  const outNum = top[0];
  pushFeed(room, { type: 'system', round: g.round, text: `${outNum}号（${max} 票${abstains ? `，${abstains} 票弃票` : ''}）得票最多。` });
  await eliminateAndCheck(room, outNum, max);
}

async function eliminateAndCheck(room, outNum, votes) {
  const g = room.game;
  const signal = exitSignal(room);
  const outP = playerByNum(g, outNum);
  if (!outP || !outP.alive) return;
  outP.alive = false;
  g.eliminated = { round: g.round, num: outNum, role: outP.role, votes };
  g.thinking = null;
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

/** 管理员特权：直接指定一名在场玩家出局（不公示是管理员操作，走普通“被投票出局”的提示） */
export function forceKick(user, roomId, body) {
  if (!user?.is_admin) throw new HttpError(403, '只有管理员能用强制出局');
  const room = rooms.get(roomId);
  if (!room) throw new HttpError(404, '房间不存在或已关闭');
  if (room.status !== 'playing' || !room.game) throw new HttpError(400, '游戏不在进行中');
  const g = room.game;
  if (g.result) throw new HttpError(400, '游戏已经结束');
  const num = Number(body?.num);
  const p = playerByNum(g, num);
  if (!p || !p.alive) throw new HttpError(400, '只能强制让还在场的玩家出局');
  if (g.forceKick) throw new HttpError(409, '上一次强制出局还在生效中');
  g.forceKick = { num };
  try { g.kickCtrl?.abort(); } catch {}
  if (room.wait) {
    const w = room.wait; room.wait = null;
    try { w.resolve({ auto: true, value: null }); } catch {}
  }
  return publicRoom(room, user.id, true);
}

async function applyForceKick(room) {
  const g = room.game;
  const fx = g.forceKick;
  g.forceKick = null;
  if (!fx) return;
  const p = playerByNum(g, fx.num);
  if (!p || !p.alive) return;
  g.thinking = null;
  p.alive = false;
  g.eliminated = { round: g.round, num: p.num, role: p.role };
  pushFeed(room, {
    type: 'system', round: g.round,
    text: `${p.num}号「${p.name}」被投票出局！TA 的身份是【${p.role === 'undercover' ? '卧底' : '平民'}】（词先保密，游戏结束后公布）。`,
  });
  const alive = g.players.filter((x) => x.alive);
  const u = alive.filter((x) => x.role === 'undercover').length;
  const c = alive.length - u;
  if (u === 0) g.result = { winner: 'civilian', reason: 'all-undercovers-out' };
  else if (u >= c) g.result = { winner: 'undercover', reason: 'undercovers-not-less' };
  touch(room);
  emit(room);
  await sleep(SAFE_GAP_MS, exitSignal(room));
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
    if (g.forceKick) { await applyForceKick(room); if (g.result) break; beginRound(room); continue; }
    await runVote(room);
    if (room.status !== 'playing') return;
    if (g.forceKick) { await applyForceKick(room); if (g.result) break; beginRound(room); continue; }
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
  if (room.status === 'waiting') return publicRoom(room, user.id, !!user.is_admin);
  if (room.timer) { clearTimeout(room.timer); room.timer = null; }
  room.status = 'waiting';
  room.game = null;
  room.abort = null;
  room.wait = null;
  touch(room);
  emit(room);
  return publicRoom(room, user.id, !!user.is_admin);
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