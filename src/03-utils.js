/* ============================================================
 * 言值擂台 · 通用小工具
 * ============================================================ */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function uid(prefix = 'id') {
  try {
    if (globalThis.crypto && crypto.randomUUID) return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  } catch (_) {}
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function abortError(message = '比赛已中止') {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

function isAbortError(error) {
  return !!error && (error.name === 'AbortError' || error.code === 'ABORT_ERR');
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) throw abortError();
}

function visibleCharCount(text) {
  return Array.from(String(text ?? '').replace(/\s+/g, '')).length;
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const total = Math.floor(ms / 1000);
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function formatMs(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)}s`;
}

function formatNumber(value) {
  if (!Number.isFinite(Number(value))) return '—';
  return new Intl.NumberFormat('zh-CN').format(Number(value));
}

function formatDateTime(iso, withSeconds = false) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: withSeconds ? '2-digit' : undefined,
      hour12: false,
    }).format(d).replace(/\//g, '.');
  } catch (_) {
    return d.toLocaleString();
  }
}

function formatShortDate(iso) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function motionPreview(text, max = 34) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  const a = Array.from(s);
  return a.length > max ? `${a.slice(0, max).join('')}…` : s;
}

function sanitizeFilename(text) {
  return String(text ?? '战报')
    .replace(/[\\/:*?"<>|\r\n\t]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-. ]+|[-. ]+$/g, '')
    .slice(0, 42) || '战报';
}

function fileStamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

async function copyText(text) {
  try {
    if (navigator.clipboard && globalThis.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (_) {
    return false;
  }
}

function normalizeBaseUrl(input) {
  let base = String(input ?? '').trim().replace(/\s+/g, '');
  if (!base) return '';
  base = base.replace(/\/+$/g, '');
  base = base.replace(/\/chat\/completions$/i, '');
  base = base.replace(/\/models$/i, '');
  base = base.replace(/\/+$/g, '');
  if (/\/compatible-mode$/i.test(base)) base += '/v1';
  else if (/^https?:\/\/[^/]+$/i.test(base)) base += '/compatible-mode/v1';
  return base;
}

function validateBaseUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(u.hostname))) {
      return 'Base URL 需要是 https 地址（或本机 localhost 代理地址）';
    }
    return '';
  } catch (_) {
    return 'Base URL 不是合法的网址';
  }
}

function parseSseDataLine(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data:')) return null;
  const data = trimmed.slice(5).trim();
  if (!data) return null;
  if (data === '[DONE]') return { done: true };
  try {
    return { json: JSON.parse(data) };
  } catch (_) {
    return { bad: data };
  }
}

function extractJsonObject(text) {
  if (typeof text !== 'string') return null;
  let source = text.trim();
  source = source.replace(/^```(?:json|JSON)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
  const first = source.indexOf('{');
  if (first < 0) return null;
  const candidates = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = first; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        candidates.push(source.slice(first, i + 1));
        break;
      }
    }
  }
  if (!candidates.length) return null;
  const raw = candidates[0];
  for (const c of [raw, raw.replace(/,\s*([}\]])/g, '$1')]) {
    try {
      const value = JSON.parse(c);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch (_) {}
  }
  return null;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/* 把模型发言整理成适合擂台的短句。超长时在完整句读处“掐麦”。 */
function normalizeSpeech(raw, limit) {
  let text = String(raw ?? '').replace(/\r\n?/g, '\n').trim();
  text = text.replace(/^```(?:text|markdown|md)?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();
  text = text.replace(/^(?:\*\*)?\s*(?:红方|蓝方|正方|反方|辩手[一二12]?)(?:\s*(?:发言|辩手|立场|观点))?\s*(?:\*\*)?\s*[:：]\s*/, '');
  text = text.replace(/^[【\[]\s*(?:红方|蓝方|正方|反方)(?:\s*(?:发言|辩手|立场|观点))?\s*[】\]]\s*[:：]?\s*/, '');
  text = text.replace(/^(?:\*\*)?\s*(?:红方|蓝方)(?:\s*[·｜|]\s*[^：:\n]{0,12})?\s*[:：]\s*/, '');
  text = text.replace(/\*\*/g, '').replace(/^#{1,6}\s*/gm, '');
  if (
    (text.startsWith('“') && text.endsWith('”')) ||
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith('「') && text.endsWith('」')) ||
    (text.startsWith('『') && text.endsWith('』'))
  ) {
    text = text.slice(1, -1).trim();
  }
  text = text.replace(/[ \t]+/g, ' ').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const rawCount = visibleCharCount(text);
  const chars = Array.from(text);
  let count = 0;
  let cutIndex = -1;
  for (let i = 0; i < chars.length; i++) {
    if (!/\s/.test(chars[i])) count++;
    if (count > limit) {
      cutIndex = i;
      break;
    }
  }
  if (cutIndex < 0) {
    return { text, capped: false, chars: rawCount, rawChars: rawCount };
  }
  let prefix = chars.slice(0, cutIndex);
  const minBoundary = Math.floor(prefix.length * 0.58);
  let boundary = -1;
  for (let i = prefix.length - 1; i >= minBoundary; i--) {
    if (/[。！？!?…；;”」』）)]/.test(prefix[i])) {
      boundary = i;
      break;
    }
  }
  if (boundary >= 0) prefix = prefix.slice(0, boundary + 1);
  let clipped = prefix.join('').replace(/\s+$/g, '');
  if (visibleCharCount(clipped) < limit) {
    clipped = clipped.replace(/[，,、；;：:\s]+$/g, '') + '…';
  }
  if (visibleCharCount(clipped) > limit) {
    clipped = Array.from(clipped).slice(0, limit).join('');
  }
  return { text: clipped, capped: true, chars: visibleCharCount(clipped), rawChars: rawCount };
}

function shortQuote(text, max = 72) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  const a = Array.from(s);
  return a.length > max ? `“${a.slice(0, max).join('')}…”` : `“${s}”`;
}

function sum(arr, fn = (x) => x) {
  return arr.reduce((total, item) => total + Number(fn(item) || 0), 0);
}

function scoreToText(value) {
  if (!Number.isFinite(Number(value))) return '—';
  const n = Math.round(Number(value) * 10) / 10;
  return Number.isInteger(n) ? n.toFixed(1) : n.toFixed(1);
}

function modeById(id) {
  return MODES[id] || MODES.reason;
}

function modelFamilyLabel(family) {
  return (FAMILY_META[family] || FAMILY_META.other).name;
}

function makeModelRecord(item, source = 'api') {
  let id = '';
  let ownedBy = '';
  if (typeof item === 'string') id = item;
  else if (item && typeof item === 'object') {
    id = String(item.id || item.model || item.model_id || item.name || '').trim();
    ownedBy = String(item.owned_by || item.ownedBy || item.provider || item.owner || '').trim();
  }
  if (!id) return null;
  const family = detectFamily(id, ownedBy);
  return { id, ownedBy, family, source };
}

function extractModelList(json) {
  if (!json) return [];
  let arr = null;
  if (Array.isArray(json)) arr = json;
  else if (Array.isArray(json.data)) arr = json.data;
  else if (Array.isArray(json.models)) arr = json.models;
  else if (json.data && Array.isArray(json.data.models)) arr = json.data.models;
  else if (json.output && Array.isArray(json.output.models)) arr = json.output.models;
  if (!arr) return [];
  return arr;
}

const NON_CHAT_MODEL_RE = /(embed|embedding|tts|asr|speech|audio|voice|realtime|rerank|ocr|image|video|wanx|wan2|wan-|cogview|flux|diffusion|sambert|cosyvoice|paraformer|blip|stable[-_]?diffusion|kandinsky|seedream|seededit|seedance|qwen[-_]?image|qwen[-_]?audio|qwen[-_]?tts)/i;

function isLikelyChatModel(id) {
  return !NON_CHAT_MODEL_RE.test(String(id || ''));
}

function sortModels(models) {
  const rank = new Map(FAMILY_ORDER.map((f, i) => [f, i]));
  return models.slice().sort((a, b) => {
    const ra = rank.get(a.family) ?? 99;
    const rb = rank.get(b.family) ?? 99;
    if (ra !== rb) return ra - rb;
    return a.id.localeCompare(b.id, 'en', { numeric: true, sensitivity: 'base' });
  });
}

function dedupeModels(models) {
  const seen = new Set();
  const result = [];
  for (const m of models) {
    if (!m || !m.id || seen.has(m.id)) continue;
    seen.add(m.id);
    result.push(m);
  }
  return result;
}

function stanceLabel(stance) {
  return stance === 'pro' ? '正方 · 支持' : '反方 · 反对';
}

function stanceShort(stance) {
  return stance === 'pro' ? '正方' : '反方';
}

function otherStance(stance) {
  return stance === 'pro' ? 'con' : 'pro';
}

function otherSide(side) {
  return side === 'red' ? 'blue' : 'red';
}

function sideName(side) {
  return side === 'red' ? '红方' : '蓝方';
}

/* ---------- 立场主张：把辩题改写成“正方/反方各自到底在主张什么” ---------- */
/* 例：「流浪猫该不该被捕杀」→ 正方：流浪猫该被捕杀 / 反方：流浪猫不该被捕杀 */
function stanceClaims(motion) {
  const src = String(motion ?? '').trim();
  const compact = src.replace(/\s+/g, '').replace(/[？?。.!！]+$/g, '');
  if (!compact) return { pro: '', con: '', derived: false };
  const rules = [
    [/(.*?)(该不该|应不应该|应该不应该|是否应该|是否应当)(.+)/, (a, c) => ({ pro: `${a}该${c}`, con: `${a}不该${c}` })],
    [/(.*?)(是不是)(.+)/, (a, c) => ({ pro: `${a}是${c}`, con: `${a}不是${c}` })],
    [/(.*?)(算不算)(.+)/, (a, c) => ({ pro: `${a}算${c}`, con: `${a}不算${c}` })],
    [/(.*?)(能不能|可不可以|能否)(.+)/, (a, c) => ({ pro: `${a}能${c}`, con: `${a}不能${c}` })],
    [/(.*?)(要不要|需不需要|需要不需要)(.+)/, (a, c) => ({ pro: `${a}要${c}`, con: `${a}不要${c}` })],
    [/(.*?)(会不会)(.+)/, (a, c) => ({ pro: `${a}会${c}`, con: `${a}不会${c}` })],
    [/(.*?)(有没有)(.+)/, (a, c) => ({ pro: `${a}有${c}`, con: `${a}没有${c}` })],
  ];
  for (const [re, build] of rules) {
    const m = compact.match(re);
    if (m && m[3]) {
      const out = build(m[1] || '', m[3]);
      if (out.pro && out.con) return { pro: out.pro, con: out.con, derived: true };
    }
  }
  return { pro: `支持「${compact}」`, con: `反对「${compact}」`, derived: false };
}

function stanceClaimText(motion, stance) {
  const claims = stanceClaims(motion);
  return stance === 'pro' ? claims.pro : claims.con;
}

function sideClaimText(side, redStance, motion) {
  return stanceClaimText(motion, sideStance(side, redStance));
}

/* ---------- 模型收费：点将时给每个模型一个参考价签 ---------- */
function modelPricing(modelOrId) {
  const id = String(typeof modelOrId === 'object' && modelOrId ? modelOrId.id : (modelOrId ?? '')).trim();
  const rule = MODEL_PRICING_RULES.find((r) => r.re.test(id));
  let tier = rule ? rule.tier : '';
  if (!tier) {
    if (/free/i.test(id)) tier = 'free';
    else if (/max|ultra|opus/i.test(id)) tier = 'high';
    else if (/flash|turbo|lite|mini|nano|small/i.test(id)) tier = 'low';
    else if (/plus|pro/i.test(id)) tier = 'mid';
    else tier = 'unknown';
  }
  const hasNumbers = !!(rule && Number.isFinite(rule.in) && Number.isFinite(rule.out));
  const fmt = (n) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2))));
  const detailParts = [];
  if (hasNumbers) detailParts.push(`输入 ¥${fmt(rule.in)} / 输出 ¥${fmt(rule.out)} 每百万 Token`);
  else detailParts.push('按量计费，单价见百炼价格页');
  if (rule && rule.freeQuota) detailParts.push('含 100 万免费额度');
  if (rule && rule.note) detailParts.push(rule.note);
  return {
    id,
    tier,
    tierLabel: PRICE_TIER_LABEL[tier] || PRICE_TIER_LABEL.unknown,
    hasNumbers,
    inPrice: hasNumbers ? rule.in : null,
    outPrice: hasNumbers ? rule.out : null,
    detail: detailParts.join(' · '),
    compact: hasNumbers ? `¥${fmt(rule.in)} / ¥${fmt(rule.out)} 百万Token` : '见百炼价格页',
  };
}
