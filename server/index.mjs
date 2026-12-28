import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDb, query, publicUser, getPool } from './db.mjs';
import { hashPassword, verifyPassword, signToken, verifyToken, genInviteCode } from './security.mjs';
import { sendMail, mailInfo } from './mailer.mjs';
import { fetchModels, chatStream, LlmError } from './llm.mjs';
import {
  HttpError, createRoom, joinRoom, getMyRoom, setReady, updateConfig, leaveRoom,
  attachEvents, getRoomForUser, publicRoom,
} from './rooms.mjs';
import * as uc from './undercover.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

const PORT = Number(process.env.PORT || 8787);
const presence = new Map(); // userId -> lastSeen ms

function touchPresence(uid) {
  presence.set(uid, Date.now());
}

/* ------------------------------ 基础设施 ------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 300 * 1024) {
        reject(new HttpError(413, '请求体太大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, '请求格式不对（不是 JSON）'));
      }
    });
    req.on('error', reject);
  });
}

function getToken(req, allowQuery = false) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7).trim();
  if (allowQuery) {
    const u = new URL(req.url, 'http://x');
    return u.searchParams.get('token') || '';
  }
  return '';
}

async function userFromReq(req, { allowQuery = false, optional = false } = {}) {
  const token = getToken(req, allowQuery);
  const data = token ? verifyToken(token) : null;
  let user = null;
  if (data) {
    const r = await query('SELECT * FROM users WHERE id = $1', [data.uid]);
    user = r.rows[0] || null;
  }
  if (user && user.status !== 'active') {
    throw new HttpError(403, '账号已被禁用，请联系管理员（ADMINHXC）');
  }
  if (user) touchPresence(user.id);
  if (!user && !optional) throw new HttpError(401, '请先登录');
  return user;
}

/* ------------------------------ 校验工具 ------------------------------ */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function normEmail(e) {
  return String(e || '').trim().toLowerCase();
}

const ACCOUNT_RE = /^[A-Za-z0-9_.\-@]{3,40}$/;

function normAccount(a) {
  return String(a || '').trim().toLowerCase();
}

/* ------------------------------ 邀请码（管理员生成，注册必填） ------------------------------ */

function inviteOut(row) {
  return {
    id: row.id,
    code: row.code,
    createdAt: row.created_at,
    usedAt: row.used_at,
    usedBy: row.used_by ? (row.used_nick || row.used_username || `#${row.used_by}`) : null,
    revoked: !!row.revoked,
  };
}

async function handleAdminInvitesList(req, res) {
  const admin = await userFromReq(req);
  requireAdmin(admin);
  const r = await query(
    `SELECT i.*, u.nickname AS used_nick, u.username AS used_username
     FROM invite_codes i LEFT JOIN users u ON u.id = i.used_by
     ORDER BY i.id DESC LIMIT 200`
  );
  sendJson(res, 200, { ok: true, invites: r.rows.map(inviteOut) });
}

async function handleAdminInvitesCreate(req, res) {
  const admin = await userFromReq(req);
  requireAdmin(admin);
  const body = await readBody(req);
  let count = Number(body.count ?? 1);
  if (!Number.isFinite(count)) count = 1;
  count = Math.max(1, Math.min(50, Math.floor(count)));
  const out = [];
  for (let i = 0; i < count; i += 1) {
    for (let t = 0; t < 10; t += 1) {
      const code = genInviteCode(8);
      try {
        const r = await query('INSERT INTO invite_codes (code, created_by) VALUES ($1, $2) RETURNING *', [code, admin.id]);
        out.push(r.rows[0]);
        break;
      } catch (e) {
        if (e.code !== '23505') throw e;
      }
    }
  }
  sendJson(res, 200, { ok: true, invites: out.map(inviteOut) });
}

async function handleAdminInviteRevoke(req, res, id) {
  const admin = await userFromReq(req);
  requireAdmin(admin);
  const r = await query(
    'UPDATE invite_codes SET revoked = TRUE WHERE id = $1 AND used_by IS NULL AND revoked = FALSE RETURNING *',
    [Number(id)]
  );
  if (!r.rows.length) throw new HttpError(400, '邀请码不存在、已作废或已被使用');
  sendJson(res, 200, { ok: true });
}

async function handleRegister(req, res) {
  const body = await readBody(req);
  const account = normAccount(body.account ?? body.email);
  const password = String(body.password || '');
  const inviteCode = String(body.inviteCode ?? body.invite ?? body.code ?? '').trim().toUpperCase();
  const nickname = String(body.nickname || '').trim().slice(0, 20) || account.split('@')[0].slice(0, 20);
  if (!ACCOUNT_RE.test(account)) throw new HttpError(400, '账号要 3–40 位，只能用字母、数字和 . _ - @');
  if (!inviteCode) throw new HttpError(400, '请填写邀请码（找管理员要）');
  if (password.length < 6 || password.length > 64) throw new HttpError(400, '密码长度要在 6–64 位之间');
  const email = EMAIL_RE.test(account) ? account : null;

  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const inv = await client.query('SELECT * FROM invite_codes WHERE code = $1 FOR UPDATE', [inviteCode]);
    const rec = inv.rows[0];
    if (!rec) throw new HttpError(400, '邀请码不对，请找管理员要一个');
    if (rec.revoked) throw new HttpError(400, '这个邀请码已被管理员作废');
    if (rec.used_by) throw new HttpError(409, '这个邀请码已经被用过了');
    const ex = await client.query('SELECT id FROM users WHERE LOWER(username) = $1', [account]);
    if (ex.rows.length) throw new HttpError(409, '这个账号已经注册过了，直接登录吧');
    const ins = await client.query(
      `INSERT INTO users (username, email, nickname, pass_hash, is_admin, status, allow_builtin, last_login_at)
       VALUES ($1,$2,$3,$4,FALSE,'active',FALSE,NOW()) RETURNING *`,
      [account, email, nickname, hashPassword(password)]
    );
    const user = ins.rows[0];
    await client.query('UPDATE invite_codes SET used_by = $1, used_at = NOW() WHERE id = $2', [user.id, rec.id]);
    await client.query('COMMIT');
    const token = signToken(user.id);
    sendJson(res, 200, { ok: true, token, user: publicUser(user) });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e?.code === '23505') throw new HttpError(409, '这个账号已经注册过了，直接登录吧');
    throw e;
  } finally {
    client.release();
  }
}

async function handleLogin(req, res) {
  const body = await readBody(req);
  const account = String(body.account || '').trim();
  const password = String(body.password || '');
  if (!account || !password) throw new HttpError(400, '请输入账号和密码');
  const r = await query(
    'SELECT * FROM users WHERE LOWER(username) = LOWER($1) OR LOWER(email) = LOWER($1)',
    [account]
  );
  const user = r.rows[0];
  if (!user || !verifyPassword(password, user.pass_hash)) throw new HttpError(401, '账号或密码不对');
  if (user.status !== 'active') throw new HttpError(403, '账号已被管理员禁用，请联系 ADMINHXC');
  await query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);
  touchPresence(user.id);
  const token = signToken(user.id);
  sendJson(res, 200, { ok: true, token, user: publicUser(user) });
}

async function handleMe(req, res) {
  const user = await userFromReq(req);
  const info = mailInfo();
  sendJson(res, 200, {
    ok: true,
    user: publicUser(user),
    builtinConfigured: !!process.env.BUILTIN_API_KEY,
    mailConfigured: info.configured,
  });
}

/* ------------------------------ 管理员接口 ------------------------------ */

function requireAdmin(user) {
  if (!user?.is_admin) throw new HttpError(403, '需要管理员权限');
}

async function handleAdminUsers(req, res) {
  const user = await userFromReq(req);
  requireAdmin(user);
  const r = await query('SELECT * FROM users ORDER BY id ASC');
  const now = Date.now();
  const list = r.rows.map((u) => ({
    ...publicUser(u),
    online: now - (presence.get(u.id) || 0) < 3 * 60 * 1000,
  }));
  sendJson(res, 200, { ok: true, users: list, serverNow: now });
}

async function handleAdminPatchUser(req, res, id) {
  const admin = await userFromReq(req);
  requireAdmin(admin);
  const targetId = Number(id);
  const body = await readBody(req);
  const cur = await query('SELECT * FROM users WHERE id = $1', [targetId]);
  const target = cur.rows[0];
  if (!target) throw new HttpError(404, '账号不存在');

  const sets = [];
  const vals = [];
  const add = (sql, val) => { vals.push(val); sets.push(`${sql} = $${vals.length}`); };

  if (typeof body.nickname === 'string') add('nickname', body.nickname.trim().slice(0, 20));
  if (body.status === 'active' || body.status === 'disabled') {
    if (targetId === admin.id && body.status === 'disabled') throw new HttpError(400, '不能禁用自己的管理员账号');
    add('status', body.status);
  }
  if (typeof body.allow_builtin === 'boolean') {
    add('allow_builtin', body.allow_builtin);
  }
  if (typeof body.is_admin === 'boolean') {
    if (targetId === admin.id && !body.is_admin) throw new HttpError(400, '不能取消自己的管理员身份');
    if (target.is_admin && !body.is_admin) {
      const other = await query('SELECT COUNT(*)::int AS n FROM users WHERE is_admin = TRUE AND id <> $1', [targetId]);
      if (other.rows[0].n === 0) throw new HttpError(400, '至少要保留一位管理员');
    }
    add('is_admin', body.is_admin);
  }
  if (typeof body.password === 'string' && body.password) {
    if (body.password.length < 6 || body.password.length > 64) throw new HttpError(400, '密码长度要在 6–64 位之间');
    add('pass_hash', hashPassword(body.password));
  }
  if (!sets.length) throw new HttpError(400, '没有要修改的内容');
  vals.push(targetId);
  const upd = await query(`UPDATE users SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING *`, vals);
  sendJson(res, 200, { ok: true, user: publicUser(upd.rows[0]) });
}

async function handleAdminMailTest(req, res) {
  const user = await userFromReq(req);
  requireAdmin(user);
  const body = await readBody(req);
  const to = normEmail(body.to || user.email || '');
  if (!EMAIL_RE.test(to)) throw new HttpError(400, '测试收件邮箱格式不对');
  try {
    await sendMail({ to, subject: '【言值擂台】邮件通道测试', text: '这是一封测试邮件：能收到说明邮件通道正常。', html: '<p>这是一封测试邮件：能收到说明邮件通道正常。</p>' });
  } catch (e) {
    throw new HttpError(502, `发送失败：${String(e?.message || e).slice(0, 300)}`);
  }
  sendJson(res, 200, { ok: true, message: `已发送到 ${to}` });
}

/* ------------------------------ 内置 API 代理（单机观战用，仅授权账号） ------------------------------ */

function builtinCfg() {
  return {
    baseUrl: String(process.env.BUILTIN_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(/\/+$/, ''),
    apiKey: String(process.env.BUILTIN_API_KEY || ''),
  };
}

function requireBuiltin(user) {
  if (!user.allow_builtin) {
    throw new HttpError(403, '你的账号没有内置 API 权限，请联系管理员（ADMINHXC）在后台开通');
  }
  const cfg = builtinCfg();
  if (!cfg.apiKey) throw new HttpError(500, '服务器没有配置内置 API Key');
  return cfg;
}

let builtinModelsCache = { at: 0, list: [] };
async function handleBuiltinModels(req, res) {
  const user = await userFromReq(req);
  const cfg = requireBuiltin(user);
  if (Date.now() - builtinModelsCache.at < 5 * 60 * 1000 && builtinModelsCache.list.length) {
    return sendJson(res, 200, { ok: true, models: builtinModelsCache.list, cached: true });
  }
  let models = [];
  try {
    models = await fetchModels({ baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, timeoutMs: 15000 });
  } catch (e) {
    throw new HttpError(502, e instanceof LlmError ? e.userMessage : '拉取内置模型列表失败');
  }
  builtinModelsCache = { at: Date.now(), list: models };
  sendJson(res, 200, { ok: true, models });
}

const builtinChatRate = new Map(); // userId -> [timestamps]
function checkBuiltinRate(uid) {
  const now = Date.now();
  const arr = (builtinChatRate.get(uid) || []).filter((t) => now - t < 60 * 1000);
  if (arr.length >= 50) throw new HttpError(429, '调用太频繁了，歇几秒再试');
  arr.push(now);
  builtinChatRate.set(uid, arr);
}

async function handleBuiltinChat(req, res) {
  const user = await userFromReq(req);
  const cfg = requireBuiltin(user);
  checkBuiltinRate(user.id);
  const body = await readBody(req);
  const model = String(body.model || '').trim().slice(0, 120);
  if (!model) throw new HttpError(400, '缺少模型名');
  const rawMsgs = Array.isArray(body.messages) ? body.messages : [];
  const messages = rawMsgs
    .filter((m) => m && typeof m === 'object' && typeof m.content === 'string')
    .slice(-40)
    .map((m) => ({ role: ['system', 'assistant', 'user'].includes(m.role) ? m.role : 'user', content: m.content.slice(0, 20000) }));
  if (!messages.length) throw new HttpError(400, '缺少对话内容');
  const depth = ['off', 'low', 'mid', 'high'].includes(body.depth) ? body.depth : 'off';
  const temperature = typeof body.temperature === 'number' && Number.isFinite(body.temperature)
    ? Math.min(2, Math.max(0, body.temperature)) : 0.9;

  const ctrl = new AbortController();
  res.on('close', () => { if (!res.writableEnded) { try { ctrl.abort(); } catch {} } });
  try {
    const out = await chatStream({
      baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model, messages, depth,
      timeoutMs: 60000, signal: ctrl.signal, temperature,
    });
    sendJson(res, 200, { ok: true, choices: [{ message: { role: 'assistant', content: out.content } }] });
  } catch (e) {
    if (res.writableEnded) return;
    if (e instanceof LlmError) {
      if (e.userMessage.includes('已取消') || e.message.includes('取消')) return;
      throw new HttpError(502, `内置模型调用失败：${e.userMessage}`);
    }
    throw e;
  }
}

/* ------------------------------ 房间接口 ------------------------------ */

async function handleApi(req, res, url) {
  const method = req.method || 'GET';
  const p = url.pathname;
  const seg = p.split('/').filter(Boolean); // ['api', ...]

  if (p === '/api/health') return sendJson(res, 200, { ok: true, time: new Date().toISOString() });

  if (method === 'POST' && p === '/api/auth/register') return handleRegister(req, res);
  if (method === 'POST' && p === '/api/auth/login') return handleLogin(req, res);
  if (method === 'GET' && p === '/api/me') return handleMe(req, res);
  if (p === '/api/builtin/models' && method === 'GET') return handleBuiltinModels(req, res);
  if (p === '/api/builtin/chat' && method === 'POST') return handleBuiltinChat(req, res);

  if (p === '/api/admin/users' && method === 'GET') return handleAdminUsers(req, res);
  if (seg[1] === 'admin' && seg[2] === 'users' && seg[3] && method === 'PATCH') return handleAdminPatchUser(req, res, seg[3]);
  if (seg[1] === 'admin' && seg[2] === 'mail-test' && method === 'POST') return handleAdminMailTest(req, res);
  if (p === '/api/admin/invites' && method === 'GET') return handleAdminInvitesList(req, res);
  if (p === '/api/admin/invites' && method === 'POST') return handleAdminInvitesCreate(req, res);
  if (seg[1] === 'admin' && seg[2] === 'invites' && seg[3] && seg[4] === 'revoke' && method === 'POST') return handleAdminInviteRevoke(req, res, seg[3]);

  // ---- 房间 ----
  if (p === '/api/rooms/mine' && method === 'GET') {
    const user = await userFromReq(req);
    return sendJson(res, 200, { ok: true, room: getMyRoom(user) });
  }
  if (p === '/api/rooms' && method === 'POST') {
    const user = await userFromReq(req);
    const body = await readBody(req);
    const room = await createRoom(user, body);
    return sendJson(res, 200, { ok: true, room });
  }
  if (p === '/api/rooms/join' && method === 'POST') {
    const user = await userFromReq(req);
    const body = await readBody(req);
    const room = joinRoom(user, body);
    return sendJson(res, 200, { ok: true, room });
  }
  if (seg[1] === 'rooms' && seg[2] && seg[3] === 'events' && method === 'GET') {
    const user = await userFromReq(req, { allowQuery: true });
    return attachEvents(seg[2], res, user.id);
  }
  if (seg[1] === 'rooms' && seg[2] && seg[3] === 'ready' && method === 'POST') {
    const user = await userFromReq(req);
    const body = await readBody(req);
    return sendJson(res, 200, { ok: true, room: setReady(user, seg[2], !!body.ready) });
  }
  if (seg[1] === 'rooms' && seg[2] && seg[3] === 'config' && method === 'POST') {
    const user = await userFromReq(req);
    const body = await readBody(req);
    return sendJson(res, 200, { ok: true, room: updateConfig(user, seg[2], body) });
  }
  if (seg[1] === 'rooms' && seg[2] && seg[3] === 'leave' && method === 'POST') {
    const user = await userFromReq(req);
    const out = await leaveRoom(user, seg[2]);
    return sendJson(res, 200, { ok: true, ...out });
  }
  if (seg[1] === 'rooms' && seg[2] && seg.length === 3 && method === 'GET') {
    const user = await userFromReq(req);
    const room = getRoomForUser(seg[2], user.id);
    return sendJson(res, 200, { ok: true, room: publicRoom(room, user.id) });
  }

  // ---- 谁是卧底房间 ----
  if (p === '/api/uc/mine' && method === 'GET') {
    const user = await userFromReq(req);
    return sendJson(res, 200, { ok: true, room: uc.getMyRoom(user) });
  }
  if (p === '/api/uc/rooms' && method === 'POST') {
    const user = await userFromReq(req);
    const body = await readBody(req);
    const room = await uc.createRoom(user, body);
    return sendJson(res, 200, { ok: true, room });
  }
  if (p === '/api/uc/rooms/join' && method === 'POST') {
    const user = await userFromReq(req);
    const body = await readBody(req);
    const room = uc.joinRoom(user, body);
    return sendJson(res, 200, { ok: true, room });
  }
  if (seg[1] === 'uc' && seg[2] === 'rooms' && seg[3] && seg.length === 4 && method === 'GET') {
    const user = await userFromReq(req);
    return sendJson(res, 200, { ok: true, room: uc.getRoomView(seg[3], user.id, !!user.is_admin) });
  }
  if (seg[1] === 'uc' && seg[2] === 'rooms' && seg[3] && seg[4] === 'events' && method === 'GET') {
    const user = await userFromReq(req, { allowQuery: true });
    return uc.attachEvents(seg[3], res, user.id, !!user.is_admin);
  }
  if (seg[1] === 'uc' && seg[2] === 'rooms' && seg[3] && seg[4] === 'settings' && method === 'PATCH') {
    const user = await userFromReq(req);
    const body = await readBody(req);
    return sendJson(res, 200, { ok: true, room: uc.updateSettings(user, seg[3], body) });
  }
  if (seg[1] === 'uc' && seg[2] === 'rooms' && seg[3] && seg[4] === 'ai' && seg.length === 5 && method === 'POST') {
    const user = await userFromReq(req);
    const body = await readBody(req);
    return sendJson(res, 200, { ok: true, room: uc.addAi(user, seg[3], body) });
  }
  if (seg[1] === 'uc' && seg[2] === 'rooms' && seg[3] && seg[4] === 'ai' && seg[5] && method === 'PATCH') {
    const user = await userFromReq(req);
    const body = await readBody(req);
    return sendJson(res, 200, { ok: true, room: uc.updateAi(user, seg[3], seg[5], body) });
  }
  if (seg[1] === 'uc' && seg[2] === 'rooms' && seg[3] && seg[4] === 'ai' && seg[5] && method === 'DELETE') {
    const user = await userFromReq(req);
    return sendJson(res, 200, { ok: true, room: uc.removeAi(user, seg[3], seg[5]) });
  }
  if (seg[1] === 'uc' && seg[2] === 'rooms' && seg[3] && seg[4] === 'start' && method === 'POST') {
    const user = await userFromReq(req);
    return sendJson(res, 200, { ok: true, room: uc.startGame(user, seg[3]) });
  }
  if (seg[1] === 'uc' && seg[2] === 'rooms' && seg[3] && seg[4] === 'speech' && method === 'POST') {
    const user = await userFromReq(req);
    const body = await readBody(req);
    return sendJson(res, 200, { ok: true, ...uc.submitSpeech(user, seg[3], body) });
  }
  if (seg[1] === 'uc' && seg[2] === 'rooms' && seg[3] && seg[4] === 'vote' && method === 'POST') {
    const user = await userFromReq(req);
    const body = await readBody(req);
    return sendJson(res, 200, { ok: true, ...uc.submitVote(user, seg[3], body) });
  }
  if (seg[1] === 'uc' && seg[2] === 'rooms' && seg[3] && seg[4] === 'force-kick' && method === 'POST') {
    const user = await userFromReq(req);
    const body = await readBody(req);
    return sendJson(res, 200, { ok: true, room: uc.forceKick(user, seg[3], body) });
  }
  if (seg[1] === 'uc' && seg[2] === 'rooms' && seg[3] && seg[4] === 'again' && method === 'POST') {
    const user = await userFromReq(req);
    return sendJson(res, 200, { ok: true, room: uc.again(user, seg[3]) });
  }
  if (seg[1] === 'uc' && seg[2] === 'rooms' && seg[3] && seg[4] === 'leave' && method === 'POST') {
    const user = await userFromReq(req);
    const out = await uc.leaveRoom(user, seg[3]);
    return sendJson(res, 200, { ok: true, ...out });
  }
  if (seg[1] === 'uc' && seg[2] === 'rooms' && seg[3] && seg.length === 4 && method === 'GET') {
    const user = await userFromReq(req);
    const room = uc.getRoomForUser(seg[3], user.id);
    return sendJson(res, 200, { ok: true, room: uc.publicRoom(room, user.id, !!user.is_admin) });
  }

  throw new HttpError(404, '接口不存在');
}

/* ------------------------------ 静态文件 ------------------------------ */

function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('method not allowed');
    return;
  }
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  if (rel === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }
  const target = path.resolve(PUBLIC_DIR, '.' + rel);
  if (!target.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  fs.stat(target, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    const ext = path.extname(target).toLowerCase();
    const isHtml = ext === '.html';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(target).pipe(res);
  });
}

/* ------------------------------ 启动 ------------------------------ */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }
    serveStatic(req, res, url);
  } catch (e) {
    if (res.headersSent) {
      try { res.end(); } catch {}
      return;
    }
    if (e instanceof HttpError) {
      sendJson(res, e.status, { ok: false, error: e.message });
    } else {
      console.error('[server] 未捕获错误:', e);
      sendJson(res, 500, { ok: false, error: '服务器开小差了：' + String(e?.message || e).slice(0, 200) });
    }
  }
});

async function main() {
  try {
    await initDb();
    console.log('[db] 数据库初始化完成');
  } catch (e) {
    console.error('[db] 初始化失败（服务继续启动，但账号/联机功能不可用）:', e.message);
  }
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[server] 斗蛐蛐大厅已启动: http://localhost:${PORT}`);
    console.log(`[server] 邮件通道: ${mailInfo().provider}${mailInfo().configured ? '' : '（未配置，仅打印到日志）'}`);
  });
}

main();