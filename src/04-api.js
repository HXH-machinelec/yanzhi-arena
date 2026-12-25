/* ============================================================
 * 言值擂台 · 百炼接口
 * 只做三件事：取模型、流式发言、非流式裁定。
 * 所有请求都直接从浏览器发往你在界面中填写的接入点。
 * ============================================================ */

class ArenaApiError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'ArenaApiError';
    this.status = options.status || 0;
    this.code = options.code || '';
    this.requestId = options.requestId || '';
    this.detail = options.detail || '';
    this.friendly = options.friendly || message;
    this.retryable = !!options.retryable;
    this.retryAfterMs = options.retryAfterMs || 0;
  }
}

function makeFriendlyApiError(status, serverMessage, code, requestId) {
  let friendly = '请求没有成功，请稍后再试。';
  let retryable = false;
  if (status === 401) {
    friendly = 'Key 无效，或与所选地域 / 接入点不匹配。请检查百炼 API Key 和 Base URL。';
  } else if (status === 403) {
    friendly = '该 Key 没有调用此模型或接口的权限。请检查模型开通状态、账户额度或业务空间权限。';
  } else if (status === 404) {
    friendly = '没有找到这个模型或接口地址。请检查模型 ID 和 Base URL。';
  } else if (status === 429) {
    friendly = '请求太频繁或额度受限（HTTP 429）。稍等片刻再试，或换一个模型。';
    retryable = true;
  } else if (status === 408 || status === 504) {
    friendly = '百炼响应超时，稍后重试看看。';
    retryable = true;
  } else if (status >= 500) {
    friendly = `百炼服务暂时不稳定（HTTP ${status}），稍后重试看看。`;
    retryable = true;
  } else if (status === 400) {
    friendly = '百炼拒绝了这次请求。可能是模型不支持当前参数，或输入内容触发了限制。';
  }
  const extra = serverMessage ? `\n上游信息：${String(serverMessage).slice(0, 500)}` : '';
  return new ArenaApiError(friendly + extra, {
    status, code: code || '', requestId: requestId || '', detail: serverMessage || '',
    friendly, retryable,
  });
}

function makeNetworkApiError(error) {
  const msg = String(error && error.message ? error.message : error || '网络错误');
  return new ArenaApiError('无法连接到百炼接口。请检查网络、跨域策略或请求地址。', {
    friendly: '无法连接到百炼接口。请检查网络、跨域策略或请求地址。',
    detail: msg,
    retryable: true,
    code: 'NETWORK',
  });
}

function apiHeaders(auth, extra = {}) {
  return {
    Authorization: `Bearer ${auth.key}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

function extractApiErrorMessage(json, fallbackText = '') {
  let message = '';
  let code = '';
  let requestId = '';
  if (json && typeof json === 'object') {
    message = json.error && typeof json.error === 'object' ? json.error.message : (typeof json.error === 'string' ? json.error : '');
    if (!message) message = json.message || json.msg || '';
    code = (json.error && typeof json.error === 'object' && (json.error.code || json.error.type)) || json.code || '';
    requestId = json.request_id || (json.error && json.error.request_id) || '';
  }
  if (!message) message = String(fallbackText || '').trim();
  return { message, code: String(code || ''), requestId: String(requestId || '') };
}

async function readErrorFromResponse(response) {
  let text = '';
  try { text = await response.text(); } catch (_) {}
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  const parsed = extractApiErrorMessage(json, text);
  const error = makeFriendlyApiError(response.status, parsed.message, parsed.code, parsed.requestId);
  const retryAfter = response.headers.get('retry-after');
  if (retryAfter) {
    const sec = Number(retryAfter);
    if (Number.isFinite(sec)) error.retryAfterMs = Math.min(30000, sec * 1000);
  }
  return error;
}

async function fetchWithUiSignal(url, init, { timeoutMs = 90000, signal: externalSignal } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try { controller.abort(); } catch (_) {}
  }, timeoutMs);
  const onAbort = () => {
    try { controller.abort(); } catch (_) {}
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw abortError();
    }
    externalSignal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (externalSignal && externalSignal.aborted) throw abortError();
    if (timedOut) {
      throw new ArenaApiError(`请求超过 ${Math.round(timeoutMs / 1000)} 秒没有完成。`, {
        friendly: `请求超过 ${Math.round(timeoutMs / 1000)} 秒没有完成，稍后重试或换一个更快的模型。`,
        detail: String(error && error.message ? error.message : error),
        code: 'TIMEOUT', retryable: true,
      });
    }
    throw makeNetworkApiError(error);
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
  }
}

async function fetchModelList(auth, { signal, timeoutMs = 30000 } = {}) {
  const url = `${auth.baseUrl}/models`;
  const response = await fetchWithUiSignal(url, {
    method: 'GET',
    headers: apiHeaders(auth),
  }, { signal, timeoutMs });
  if (!response.ok) throw await readErrorFromResponse(response);
  let json;
  try {
    json = await response.json();
  } catch (_) {
    throw new ArenaApiError('模型列表返回的不是可读的 JSON。', {
      friendly: '模型列表格式异常，已改为内置候选目录。', status: 200,
    });
  }
  const list = extractModelList(json).map((item) => makeModelRecord(item, 'api')).filter(Boolean);
  return dedupeModels(list);
}

/* 流式请求的控制器必须活到 reader 读完；否则 AbortSignal 只能中断响应头。 */
async function fetchForStream(url, init, { timeoutMs = 180000, signal: externalSignal } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try { controller.abort(); } catch (_) {}
  }, timeoutMs);
  const onAbort = () => {
    try { controller.abort(); } catch (_) {}
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw abortError();
    }
    externalSignal.addEventListener('abort', onAbort, { once: true });
  }
  const cleanup = () => {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
  };
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    return { response, cleanup, isTimedOut: () => timedOut };
  } catch (error) {
    cleanup();
    if (externalSignal && externalSignal.aborted) throw abortError();
    if (timedOut) {
      throw new ArenaApiError(`请求超过 ${Math.round(timeoutMs / 1000)} 秒没有完成。`, {
        friendly: `请求超过 ${Math.round(timeoutMs / 1000)} 秒没有完成，稍后重试或换一个更快的模型。`,
        detail: String(error && error.message ? error.message : error),
        code: 'TIMEOUT', retryable: true,
      });
    }
    throw makeNetworkApiError(error);
  }
}

function parseUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const prompt = Number(usage.prompt_tokens ?? usage.input_tokens ?? usage.promptTokens);
  const completion = Number(usage.completion_tokens ?? usage.output_tokens ?? usage.completionTokens);
  const total = Number(usage.total_tokens ?? usage.totalTokens ?? (Number.isFinite(prompt) && Number.isFinite(completion) ? prompt + completion : NaN));
  if (![prompt, completion, total].some(Number.isFinite)) return null;
  return {
    promptTokens: Number.isFinite(prompt) ? prompt : null,
    completionTokens: Number.isFinite(completion) ? completion : null,
    totalTokens: Number.isFinite(total) ? total : null,
  };
}

function extractMessageContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object') return part.text || part.content || '';
      return '';
    }).join('');
  }
  if (content && typeof content === 'object') return content.text || content.content || '';
  return '';
}

function parseNonStreamResponse(json) {
  if (!json || typeof json !== 'object') return { content: '', usage: null, finishReason: '', reasoningChars: 0 };
  if (json.error) {
    const parsed = extractApiErrorMessage(json);
    throw new ArenaApiError(parsed.message || '模型返回了错误。', {
      friendly: '模型返回了错误：' + (parsed.message || '未知错误'),
      detail: parsed.message || '', code: parsed.code || '', requestId: parsed.requestId || '',
    });
  }
  const choice = Array.isArray(json.choices) ? json.choices[0] : null;
  const message = choice && choice.message ? choice.message : {};
  const content = extractMessageContent(message.content);
  const reasoning = message.reasoning_content || message.reasoning || '';
  return {
    content,
    usage: parseUsage(json.usage),
    finishReason: choice ? (choice.finish_reason || '') : (json.finish_reason || ''),
    reasoningChars: typeof reasoning === 'string' ? reasoning.length : 0,
  };
}

/* 非流式调用，用于赛前体检、裁判评分、裁判控场。 */
async function chatCompletionNonStream(auth, { model, messages, maxTokens = 2000, jsonMode = false, enableThinking = undefined, signal, timeoutMs = 150000 }) {
  const url = `${auth.baseUrl}/chat/completions`;
  let useJsonMode = !!jsonMode;
  let thinking = enableThinking;
  let lastError = null;

  for (let attempt = 0; attempt < 4; attempt++) {
    const body = {
      model,
      messages,
      stream: false,
      max_tokens: maxTokens,
    };
    if (thinking === false) body.enable_thinking = false;
    if (useJsonMode) body.response_format = { type: 'json_object' };

    let response;
    try {
      response = await fetchWithUiSignal(url, {
        method: 'POST',
        headers: apiHeaders(auth),
        body: JSON.stringify(body),
      }, { signal, timeoutMs });
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw error;
    }

    if (!response.ok) {
      lastError = await readErrorFromResponse(response);
      const message = `${lastError.detail || ''} ${lastError.message || ''}`.toLowerCase();
      if (lastError.status === 400 && thinking === false && /enable_thinking|thinking|思考/.test(message)) {
        thinking = undefined;
        continue;
      }
      if (lastError.status === 400 && useJsonMode && /response_format|json_object|json mode|结构化/.test(message)) {
        useJsonMode = false;
        continue;
      }
      throw lastError;
    }

    let json;
    try {
      json = await response.json();
    } catch (error) {
      throw new ArenaApiError('模型响应不是合法 JSON。', {
        friendly: '模型响应格式异常，请稍后重试。', status: 200, detail: String(error), retryable: true,
      });
    }
    const parsed = parseNonStreamResponse(json);
    return {
      ...parsed,
      raw: json,
      requestId: json.request_id || json.id || '',
      attemptedJsonMode: jsonMode,
      thinkingWasDisabled: thinking === false,
    };
  }
  throw lastError || new ArenaApiError('请求参数无法被模型接受。', { friendly: '请求参数无法被模型接受，请换一个模型。' });
}

function extractStreamDelta(choice) {
  const delta = choice && choice.delta ? choice.delta : {};
  const content = extractMessageContent(delta.content);
  const reasoning = delta.reasoning_content || delta.reasoning || '';
  return {
    content: typeof content === 'string' ? content : '',
    reasoning: typeof reasoning === 'string' ? reasoning : '',
    finishReason: choice ? (choice.finish_reason || '') : '',
  };
}

/* 单次流式尝试：参数兼容回退（enable_thinking / stream_options）在这里完成。 */
async function streamChatAttempt(auth, { model, messages, maxTokens = 1000, enableThinking = undefined, signal, timeoutMs = 180000, onContent, onReasoning }) {
  const url = `${auth.baseUrl}/chat/completions`;
  let thinking = enableThinking;
  let includeUsage = true;
  let lastError = null;
  let delivered = false;

  for (let attempt = 0; attempt < 4; attempt++) {
    let response;
    let streamHandle = null;
    try {
      const body = {
        model,
        messages,
        stream: true,
        max_tokens: maxTokens,
      };
      if (thinking === false) body.enable_thinking = false;
      if (includeUsage) body.stream_options = { include_usage: true };
      streamHandle = await fetchForStream(url, {
        method: 'POST',
        headers: apiHeaders(auth),
        body: JSON.stringify(body),
      }, { signal, timeoutMs });
      response = streamHandle.response;
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw error;
    }

    if (!response.ok) {
      lastError = await readErrorFromResponse(response);
      if (streamHandle) streamHandle.cleanup();
      const message = `${lastError.detail || ''} ${lastError.message || ''}`.toLowerCase();
      if (lastError.status === 400 && includeUsage && /stream_options|include_usage/.test(message)) {
        includeUsage = false;
        continue;
      }
      if (lastError.status === 400 && thinking === false && /enable_thinking|thinking|思考/.test(message)) {
        thinking = undefined;
        continue;
      }
      throw lastError;
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    let content = '';
    let reasoning = '';
    let usage = null;
    let finishReason = '';

    if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
      let json;
      try {
        json = await response.json();
      } catch (error) {
        if (streamHandle) streamHandle.cleanup();
        throw new ArenaApiError('模型返回了无法解析的数据。', {
          friendly: '模型返回了无法解析的数据，请稍后重试。', retryable: true, detail: String(error),
        });
      }
      const parsed = parseNonStreamResponse(json);
      content = parsed.content;
      usage = parsed.usage;
      finishReason = parsed.finishReason;
      if (content) {
        delivered = true;
        if (onContent) onContent(content);
      }
      if (streamHandle) streamHandle.cleanup();
      return { content, usage, finishReason, sawReasoning: parsed.reasoningChars > 0, delivered };
    }

    let reader = null;
    try {
      reader = response.body && response.body.getReader ? response.body.getReader() : null;
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let streamDone = false;

      const handleLine = (line) => {
        const parsedLine = parseSseDataLine(line);
        if (!parsedLine) return;
        if (parsedLine.done) {
          streamDone = true;
          return;
        }
        if (parsedLine.bad) return;
        const json = parsedLine.json;
        if (!json) return;
        if (json.error) {
          const parsedErr = extractApiErrorMessage(json);
          throw new ArenaApiError(parsedErr.message || '模型在生成过程中返回了错误。', {
            friendly: '模型生成中断：' + (parsedErr.message || '上游返回错误'),
            detail: parsedErr.message || '', code: parsedErr.code || '',
            requestId: parsedErr.requestId || json.request_id || '',
          });
        }
        const u = parseUsage(json.usage);
        if (u) usage = u;
        const choices = Array.isArray(json.choices) ? json.choices : [];
        if (choices.length) {
          const delta = extractStreamDelta(choices[0]);
          if (delta.finishReason) finishReason = delta.finishReason;
          if (delta.reasoning) {
            reasoning += delta.reasoning;
            if (onReasoning) onReasoning(delta.reasoning);
          }
          if (delta.content) {
            delivered = true;
            content += delta.content;
            if (onContent) onContent(delta.content);
          }
        }
      };

      if (reader) {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newlineIndex;
          while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, newlineIndex).replace(/\r$/, '');
            buffer = buffer.slice(newlineIndex + 1);
            if (line.trim()) handleLine(line);
            if (streamDone) break;
          }
          if (streamDone) break;
        }
      } else {
        const text = await response.text();
        for (const line of text.split(/\r?\n/)) {
          if (line.trim()) handleLine(line);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim() && !streamDone) {
        for (const line of buffer.split(/\r?\n/)) {
          if (line.trim()) handleLine(line);
        }
      }
      if (streamHandle) streamHandle.cleanup();
    } catch (error) {
      if (streamHandle) streamHandle.cleanup();
      if (isAbortError(error)) throw error;
      if (reader) {
        try { await reader.cancel(); } catch (_) {}
      }
      if (signal && signal.aborted) throw abortError();
      if (streamHandle && streamHandle.isTimedOut()) {
        throw new ArenaApiError(`请求超过 ${Math.round(timeoutMs / 1000)} 秒没有完成。`, {
          friendly: `请求超过 ${Math.round(timeoutMs / 1000)} 秒没有完成，稍后重试或换一个更快的模型。`,
          code: 'TIMEOUT', retryable: true, detail: String(error && error.message ? error.message : error),
        });
      }
      if (error instanceof ArenaApiError) throw error;
      throw makeNetworkApiError(error);
    }

    return { content, usage, finishReason, sawReasoning: reasoning.length > 0, delivered };
  }

  throw lastError || new ArenaApiError('模型无法接受流式请求参数。', { friendly: '该模型无法接受流式请求，请换一个模型。' });
}

/* 赛前体检：一条极小请求，确认模型能被当前 Key 调用。 */
async function preflightModel(auth, modelId, { signal } = {}) {
  const started = performance.now();
  try {
    const result = await chatCompletionNonStream(auth, {
      model: modelId,
      messages: [{ role: 'user', content: '只回复一个字：可' }],
      maxTokens: 48,
      signal,
      timeoutMs: 25000,
    });
    return {
      ok: true,
      durationMs: Math.round(performance.now() - started),
      fine: true,
      warning: result.content ? '' : '接口返回成功，但没有返回正文（可能是思考型模型或额度刚好用尽）。',
    };
  } catch (error) {
    if (isAbortError(error)) throw error;
    return {
      ok: false,
      durationMs: Math.round(performance.now() - started),
      error,
      friendly: error instanceof ArenaApiError ? error.friendly : String(error && error.message ? error.message : error),
      detail: error instanceof ArenaApiError ? error.detail : '',
      status: error instanceof ArenaApiError ? error.status : 0,
      requestId: error instanceof ArenaApiError ? error.requestId : '',
      code: error instanceof ArenaApiError ? error.code : '',
    };
  }
}
