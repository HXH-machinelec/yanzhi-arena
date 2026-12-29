import pg from 'pg';
import { hashPassword, setSecret } from './security.mjs';

const { Pool } = pg;
let pool = null;

export function getPool() {
  if (pool) return pool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('缺少环境变量 DATABASE_URL（Neon 数据库连接串）');
  const needsSsl = /sslmode=require|neon\.tech/i.test(connectionString);
  pool = new Pool({
    connectionString,
    max: 6,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
    idleTimeoutMillis: 20000,
    connectionTimeoutMillis: 15000,
    ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
  pool.on('error', (err) => {
    console.error('[db] pool error:', err.message);
  });
  return pool;
}

function isConnError(e) {
  const msg = String(e?.message || '');
  const code = String(e?.code || '');
  return /Connection terminated|ECONNRESET|EPIPE|Client has encountered a connection error|Connection ended|terminating connection/i.test(msg)
    || ['ECONNRESET', 'EPIPE', '57P01', '08006', '08003', '08001'].includes(code);
}

/** 查询（遇到 Neon 偶发断链自动重试一次） */
export async function query(text, params = []) {
  const p = getPool();
  try {
    return await p.query(text, params);
  } catch (e) {
    if (!isConnError(e)) throw e;
    await new Promise((r) => setTimeout(r, 250));
    return p.query(text, params);
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  email TEXT UNIQUE,
  nickname TEXT NOT NULL DEFAULT '',
  pass_hash TEXT NOT NULL,
  is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'active',
  allow_builtin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS email_codes (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL,
  code TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used BOOLEAN NOT NULL DEFAULT FALSE,
  tries INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_codes_lookup ON email_codes (email, purpose, created_at DESC);
CREATE TABLE IF NOT EXISTS invite_codes (
  id SERIAL PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  created_by INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  used_by INT,
  used_at TIMESTAMPTZ,
  revoked BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE IF NOT EXISTS matches (
  id SERIAL PRIMARY KEY,
  mode TEXT NOT NULL,
  room_code TEXT,
  black_model TEXT,
  white_model TEXT,
  black_name TEXT,
  white_name TEXT,
  winner TEXT,
  reason TEXT,
  moves_count INT,
  moves JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS uc_matches (
  id SERIAL PRIMARY KEY,
  room_code TEXT,
  players_count INT,
  undercover_count INT,
  winner TEXT,
  rounds INT,
  word_civilian TEXT,
  word_undercover TEXT,
  players JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

export async function initDb() {
  const p = getPool();
  await p.query(SCHEMA);

  // 初始管理员账号：只在用户表里还没有 ADMINHXC 时创建。
  // 初始密码从环境变量 ADMIN_INIT_PASSWORD 读取（不少于 10 位）；没配置就随机生成一个强密码，
  // 只在这一刻打印到启动日志，请立刻登录后台改掉。代码里不写死任何默认密码。
  const adminName = 'ADMINHXC';
  const admin = await p.query("SELECT id FROM users WHERE username = $1", [adminName]);
  if (admin.rows.length === 0) {
    const { randomBytes } = await import('node:crypto');
    let initPwd = String(process.env.ADMIN_INIT_PASSWORD || '').trim();
    let generated = false;
    if (initPwd.length < 10) {
      initPwd = randomBytes(15).toString('base64url');
      generated = true;
    }
    await p.query(
      `INSERT INTO users (username, email, nickname, pass_hash, is_admin, status, allow_builtin)
       VALUES ($1, NULL, $2, $3, TRUE, 'active', TRUE)`,
      [adminName, '管理员', hashPassword(initPwd)]
    );
    if (generated) {
      console.warn(`[db] 已创建初始管理员 ${adminName}（未配置 ADMIN_INIT_PASSWORD，随机密码只打印这一次）：${initPwd}`);
    } else {
      console.log(`[db] 已创建初始管理员 ${adminName}（初始密码来自环境变量 ADMIN_INIT_PASSWORD）`);
    }
  }

  // 令牌签名密钥：优先用环境变量 AUTH_SECRET，没有就生成一个存到 settings 表
  if (!process.env.AUTH_SECRET) {
    const row = await p.query("SELECT value FROM settings WHERE key = 'auth_secret'");
    if (row.rows.length) {
      setSecret(row.rows[0].value);
    } else {
      const secret = (await import('node:crypto')).randomBytes(32).toString('hex');
      await p.query("INSERT INTO settings (key, value) VALUES ('auth_secret', $1) ON CONFLICT (key) DO NOTHING", [secret]);
      const again = await p.query("SELECT value FROM settings WHERE key = 'auth_secret'");
      setSecret(again.rows[0].value);
    }
  }
}

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    email: u.email || null,
    nickname: u.nickname || '',
    isAdmin: !!u.is_admin,
    status: u.status,
    allowBuiltin: !!u.allow_builtin,
    createdAt: u.created_at,
    lastLoginAt: u.last_login_at || null,
  };
}