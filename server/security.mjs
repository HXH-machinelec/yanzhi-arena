import crypto from 'node:crypto';

/** scrypt 密码哈希：scrypt$salt$hash */
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pw), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(pw, stored) {
  try {
    const [scheme, salt, hash] = String(stored || '').split('$');
    if (scheme !== 'scrypt' || !salt || !hash) return false;
    const got = crypto.scryptSync(String(pw), salt, 64);
    const want = Buffer.from(hash, 'hex');
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  } catch {
    return false;
  }
}

let SECRET = process.env.AUTH_SECRET || '';

export function setSecret(value) {
  if (value) SECRET = value;
}

export function getSecret() {
  return SECRET;
}

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}

/** 登录令牌：payload(uid, exp).签名 */
export function signToken(uid, ttlDays = 30) {
  const payload = b64url(JSON.stringify({ uid, exp: Date.now() + ttlDays * 86400 * 1000 }));
  const sig = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyToken(token) {
  try {
    const [payload, sig] = String(token || '').split('.');
    if (!payload || !sig) return null;
    const want = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(want);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || !data.uid || !data.exp || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

export function genCode(n = 6) {
  let s = '';
  for (let i = 0; i < n; i += 1) s += crypto.randomInt(0, 10);
  return s;
}

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function genInviteCode(len = 6) {
  let s = '';
  for (let i = 0; i < len; i += 1) s += INVITE_ALPHABET[crypto.randomInt(0, INVITE_ALPHABET.length)];
  return s;
}

export function randomId(bytes = 8) {
  return crypto.randomBytes(bytes).toString('hex');
}