import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDb, query, publicUser } from './db.mjs';
import { hashPassword, verifyPassword, signToken, verifyToken, genCode } from './security.mjs';
import { sendVerifyCode, sendMail, mailInfo } from './mailer.mjs';
import {
  HttpError, createRoom, joinRoom, getMyRoom, setReady, updateConfig, leaveRoom,
  attachEvents, getRoomForUser, publicRoom,
} from './rooms.mjs';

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

const codeRate = new Map(); // email -> last sent at

/* ------------------------------ 鉴权接口 ------------------------------ */

async function handleSendCode(req, res) {
  const body = await readBody(req);
  const email = normEmail(body.email);
  const purpose = body.purpose === 'register' ? 'register' : 'register';
  if (!EMAIL_RE.test(email)) throw new HttpError(400, '邮箱格式不对，检查一下');
  if (purpose === 'register') {
    const exists = await query('SELECT id FROM users WHERE email = $1', [email]);
    if (exists.rows.length) throw new HttpError(409, '这个邮箱已经注册过了，直接登录吧');
  }
  const last = codeRate.get(email) || 0;
  if (Date.now() - last < 60000) {
    const wait = Math.ceil((60000 - (Date.now() - last)) / 1000);
    throw new HttpError(429, `发送太频繁了，${wait} 秒后再试`);
  }
  const code = genCode(6);
  await query(
    `INSERT INTO email_codes (email, purpose, code, expires_at) VALUES ($1, $2, $3, NOW() + INTERVAL '10 minutes')`,
    [email, purpose, code]
  );
  codeRate.set(email, Date.now());
  try {
    await sendVerifyCode(email, code);
  } catch (e) {
    codeRate.delete(email);
    throw new HttpError(502, `验证码邮件发送失败：${String(e?.message || e).slice(0, 200)}`);
  }
  const info = mailInfo();
  sendJson(res, 200, { ok: true, message: '验证码已发送，请查收邮箱（找不到就看下垃圾邮件）', mailConfigured: info.configured });
}

async function handleRegister(req, res) {
  const body = await readBody(req);
  const email = normEmail(body.email);
  const code = String(body.code || '').trim();
  const password = String(body.password || '');
  const nickname = String(body.nickname || '').trim().slice(0, 20) || email.split('@')[0].slice(0, 20);
  if (!EMAIL_RE.test(email)) throw new HttpError(400, '邮箱格式不对');
  if (!/^\d{6}$/.test(code)) throw new HttpError(400, '验证码是 6 位数字');
  if (password.length < 6 || password.length > 64) throw new HttpError(400, '密码长度要在 6–64 位之间');

  const exists = await query('SELECT id FROM users WHERE email = $1', [email]);
  if (exists.rows.length) throw new HttpError(409, '这个邮箱已经注册过了，直接登录吧');

  const row = await query(
    `SELECT * FROM email_codes WHERE email = $1 AND purpose = 'register' AND used = FALSE
     ORDER BY id DESC LIMIT 1`,
    [email]
  );
  const rec = row.rows[0];
  if (!rec) throw new HttpError(400, '请先点「发送验证码」');
  if (new Date(rec.expires_at).getTime() < Date.now()) throw new HttpError(400, '验证码已过期，请重新获取');
  if (rec.tries >= 5) throw new HttpError(429, '输错次数太多，请重新获取验证码');
  if (rec.code !== code) {
    await query('UPDATE email_codes SET tries = tries + 1 WHERE id = $1', [rec.id]);
    throw new HttpError(400, '验证码不对，再检查一下');
  }
  await query('UPDATE email_codes SET used = TRUE WHERE id = $1', [rec.id]);
  const ins = await query(
    `INSERT INTO users (username, email, nickname, pass_hash, is_admin, status, allow_builtin, last_login_at)
     VALUES ($1,$2,$3,$4,FALSE,'active',FALSE,NOW()) RETURNING *`,
    [email, email, nickname, hashPassword(password)]
  );
  const user = ins.rows[0];
  const token = signToken(user.id);
  sendJson(res, 200, { ok: true, token, user: publicUser(user) });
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

/* ------------------------------ 房间接口 ------------------------------ */

async function handleApi(req, res, url) {
  const method = req.method || 'GET';
  const p = url.pathname;
  const seg = p.split('/').filter(Boolean); // ['api', ...]

  if (p === '/api/health') return sendJson(res, 200, { ok: true, time: new Date().toISOString() });

  if (method === 'POST' && p === '/api/auth/send-code') return handleSendCode(req, res);
  if (method === 'POST' && p === '/api/auth/register') return handleRegister(req, res);
  if (method === 'POST' && p === '/api/auth/login') return handleLogin(req, res);
  if (method === 'GET' && p === '/api/me') return handleMe(req, res);

  if (p === '/api/admin/users' && method === 'GET') return handleAdminUsers(req, res);
  if (seg[1] === 'admin' && seg[2] === 'users' && seg[3] && method === 'PATCH') return handleAdminPatchUser(req, res, seg[3]);
  if (seg[1] === 'admin' && seg[2] === 'mail-test' && method === 'POST') return handleAdminMailTest(req, res);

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