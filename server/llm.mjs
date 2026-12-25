/**
 * 服务端 LLM 调用：OpenAI 兼容的 /models 与 /chat/completions（流式）。
 * 只被服务端使用（内置 Key、房主 Key 都只在服务端出现，不发给浏览器）。
 */

export class LlmError extends Error {
  constructor(status, message, detail = '') {
    super(message);
    this.name = 'LlmError';
    this.status = status || 0;
    this.detail = detail || message;
    this.userMessage = LlmError.friendly(status, message);
  }
  static friendly(status, serverMsg) {
    const extra = serverMsg ? `（${String(serverMsg).slice(0, 160)}）` : '';
    if (status === 401) return `API Key 无效或没有调用权限${extra}`;
    if (status === 403) return `这个 Key 没有权限调用该模型${extra}`;
    if (status === 404) return `模型不存在，或 Base URL 不对${extra}`;
    if (status === 429) return `请求太频繁或账户额度不足${extra}`;
    if (status === 400) return `请求被拒绝：可能是模型名不对或不支持该参数${extra}`;
    if (status >= 500) return `模型服务暂时不稳定（HTTP ${status}）${extra}`;
    if (status === -1) return `请求超时${extra}`;
    return `调用失败${extra}`;
  }
}

export function normalizeBaseUrl(input) {
  let s = String(input || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  return s.replace(/\/+$/g, '');
}

export function isDashScope(baseUrl) {
  return /dashscope/i.test(String(baseUrl || ''));
}

async function readError(res) {
  let text = '';
  try {
    text = await res.text();
  } catch {}
  try {
    const j = JSON.parse(text);
    return j?.error?.message || j?.message || text;
  } catch {
    return text;
  }
}

/** 获取模型列表（OpenAI 兼容 /models） */
export async function fetchModels({ baseUrl, apiKey, timeoutMs = 15000 }) {
  const url = `${normalizeBaseUrl(baseUrl)}/models`;
  let res;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    if (e?.name === 'TimeoutError') throw new LlmError(-1, '连接模型服务超时');
    throw new LlmError(0, '无法连接这个 Base URL，请检查地址是否正确');
  }
  if (!res.ok) throw new LlmError(res.status, await readError(res));
  let data;
  try {
    data = await res.json();
  } catch {
    throw new LlmError(0, '这个 Base URL 返回的不是 OpenAI 兼容格式');
  }
  const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
  return list.map((m) => (typeof m === 'string' ? m : m?.id || m?.name)).filter(Boolean);
}

/**
 * 流式对话，返回完整文本内容。
 * depth: 'off' | 'low' | 'mid' | 'high'（仅 DashScope 会转换成 enable_thinking / thinking_budget）
 */
export async function chatStream({ baseUrl, apiKey, model, messages, depth = 'off', timeoutMs = 30000, signal, temperature = 0.9 }) {
  const url = `${normalizeBaseUrl(baseUrl)}/chat/completions`;
  const body = { model, messages, stream: true, temperature };
  if (isDashScope(baseUrl)) {
    if (depth === 'off' || !depth) {
      body.enable_thinking = false;
    } else {
      const budgets = { low: 1024, mid: 4096, high: 8192 };
      body.enable_thinking = true;
      body.thinking_budget = budgets[depth] || 4096;
    }
  }
  let timeout = AbortSignal.timeout(timeoutMs);
  const sig = signal ? AbortSignal.any([timeout, signal]) : timeout;

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(body),
      signal: sig,
    });
  } catch (e) {
    if (e?.name === 'TimeoutError') throw new LlmError(-1, '模型思考超时');
    if (e?.name === 'AbortError') throw new LlmError(0, '请求已取消');
    throw new LlmError(0, `无法连接模型服务：${String(e?.message || e).slice(0, 120)}`);
  }

  if (!res.ok) throw new LlmError(res.status, await readError(res));

  const ctype = res.headers.get('content-type') || '';

  // 某些网关忽略 stream:true，直接返回 JSON
  if (ctype.includes('application/json')) {
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content ?? '';
    return { content: String(content || ''), raw: JSON.stringify(data).slice(0, 200) };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let content = '';
  let raw = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const j = JSON.parse(payload);
          const delta = j?.choices?.[0]?.delta || j?.choices?.[0]?.message || {};
          if (typeof delta.content === 'string') content += delta.content;
          if (raw.length < 300) raw += payload.slice(0, 120);
        } catch {
          // 忽略解析不了的行
        }
      }
    }
  } catch (e) {
    if (e?.name === 'TimeoutError') throw new LlmError(-1, '模型思考超时');
    if (e?.name === 'AbortError') throw new LlmError(0, '请求已取消');
    throw new LlmError(0, `读取模型输出失败：${String(e?.message || e).slice(0, 120)}`);
  }
  return { content, raw };
}