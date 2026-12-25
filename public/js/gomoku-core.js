/* 五子棋前端核心：规则 / 棋盘文本 / 提示词 / 回复解析 / 直连模型（单机用） */
(function () {
  const SIZE = 15;
  const COLS = 'ABCDEFGHIJKLMNO';
  const DEPTHS = [
    { id: 'off', label: '不思考', budget: 0 },
    { id: 'low', label: '轻度思考（约1k）', budget: 1024 },
    { id: 'mid', label: '标准思考（约4k）', budget: 4096 },
    { id: 'high', label: '深度思考（约8k）', budget: 8192 },
  ];

  function depthInfo(id) {
    return DEPTHS.find((d) => d.id === id) || DEPTHS[0];
  }
  function emptyBoard() {
    return new Array(SIZE * SIZE).fill(0);
  }
  function coordOf(r, c) {
    return `${COLS[c]}${SIZE - r}`;
  }
  function parseCoord(str) {
    const m = String(str || '').trim().match(/^([A-Oa-o])\s*([1-9]|1[0-5])$/);
    if (!m) return null;
    const c = COLS.indexOf(m[1].toUpperCase());
    const r = SIZE - Number(m[2]);
    if (c < 0 || r < 0 || r >= SIZE) return null;
    return { r, c };
  }
  function sideColor(side) { return side === 'black' ? 1 : 2; }
  function sideName(side) { return side === 'black' ? '黑方' : '白方'; }

  function boardText(board) {
    const lines = [];
    lines.push(`     ${COLS.split('').join(' ')}`);
    for (let r = 0; r < SIZE; r += 1) {
      const rowLabel = String(SIZE - r).padStart(2, ' ');
      const cells = [];
      for (let c = 0; c < SIZE; c += 1) {
        const v = board[r * SIZE + c];
        cells.push(v === 1 ? '●' : v === 2 ? '○' : '·');
      }
      lines.push(`${rowLabel}   ${cells.join(' ')}`);
    }
    return lines.join('\n');
  }

  function checkWin(board, r, c, color) {
    const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
    for (const [dr, dc] of dirs) {
      const line = [{ r, c }];
      for (const sign of [1, -1]) {
        let rr = r + dr * sign;
        let cc = c + dc * sign;
        while (rr >= 0 && rr < SIZE && cc >= 0 && cc < SIZE && board[rr * SIZE + cc] === color) {
          line.push({ r: rr, c: cc });
          rr += dr * sign;
          cc += dc * sign;
        }
      }
      if (line.length >= 5) return line;
    }
    return null;
  }
  function isBoardFull(board) {
    return board.every((v) => v !== 0);
  }
  function fallbackMove(board) {
    const center = Math.floor(SIZE / 2);
    if (board[center * SIZE + center] === 0) return { r: center, c: center };
    let best = null;
    let bestD = Infinity;
    for (let r = 0; r < SIZE; r += 1) {
      for (let c = 0; c < SIZE; c += 1) {
        if (board[r * SIZE + c] !== 0) continue;
        const d = Math.abs(r - center) + Math.abs(c - center);
        if (d < bestD) { bestD = d; best = { r, c }; }
      }
    }
    return best || { r: center, c: center };
  }

  function buildSystemPrompt(side, prompt) {
    const me = side === 'black' ? '黑方（执黑 ●，先手）' : '白方（执白 ○，后手）';
    const extra = String(prompt || '').trim();
    return [
      '你正在参加一场 AI 五子棋对决：15×15 棋盘，横、竖、斜任意方向先连成 5 子（及以上）者获胜。',
      `你是${me}，对手是另一位 AI 棋手。你们会一边下棋一边互相说话。`,
      '',
      '【回复格式 · 必须严格遵守】',
      '每一手只输出一条 JSON，不要输出任何解释、不要用代码块包裹：',
      '{"say":"你对对手说的一句话（不超过40字，可以聊天、点评、挑衅、嘴炮）","move":"落子坐标"}',
      '',
      '【规则与坐标】',
      '- 坐标：列用字母 A–O（从左到右），行用数字 1–15（从下到上），例如正中间是 H8，左上角是 A15，右下角是 O1。',
      '- 只能下在空位上。下在已有棋子处、越界、格式不对都算无效。',
      '- 每回合思考时间 30 秒，超时会被随机落子。',
      '',
      '【下棋要求】',
      '- 仔细看当前棋盘和对手上一手：既要发展自己的进攻（活三、冲四、双三、双四），也要堵住对手的活三、冲四、连五。',
      '- 先算清对手下一步有没有直接成五的点，有就必须堵。',
      '- 落子前在心里检查一遍坐标对应的行列是否为空位。',
      extra ? `【本方的策略提示词】\n${extra}` : null,
    ].filter((x) => x !== null).join('\n');
  }

  function buildTurnMessage({ board, side, lastMove, oppSay, moveNo }) {
    const me = side === 'black' ? '黑方 ●' : '白方 ○';
    if (!lastMove) {
      return [
        `第 ${moveNo} 手，轮到你（${me}）。棋盘为空，请先落子。`,
        `当前棋盘：\n${boardText(board)}`,
        '请只输出 JSON：{"say":"...","move":"..."}',
      ].join('\n\n');
    }
    const coord = coordOf(lastMove.r, lastMove.c);
    const opp = side === 'black' ? '白方' : '黑方';
    const said = oppSay ? `，对手说：「${oppSay}」` : '';
    return [
      `第 ${moveNo} 手，轮到你（${me}）。`,
      `当前棋盘（● 黑方 / ○ 白方 / · 空位）：\n${boardText(board)}`,
      `对手（${opp}）上一手落在 ${coord}${said}。`,
      '请只输出 JSON：{"say":"...","move":"..."}',
    ].join('\n\n');
  }

  function buildRetryMessage(reason, lastReply) {
    return [
      `你刚才的输出无效：${reason}。`,
      lastReply ? `你刚才输出的是：${String(lastReply).slice(0, 200)}` : '',
      '请重新只输出一条 JSON：{"say":"...","move":"..."}，落子必须在空位上。',
    ].filter(Boolean).join('\n');
  }

  function cleanSay(s) {
    let t = String(s || '').replace(/\s+/g, ' ').trim();
    t = t.replace(/^["“”'‘’]+|["“”'‘’]+$/g, '');
    if (t.length > 40) t = t.slice(0, 40);
    return t;
  }

  function parseReply(text) {
    const raw = String(text || '').trim();
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    let obj = null;
    try { obj = JSON.parse(cleaned); } catch {}
    if (!obj) {
      const m = cleaned.match(/\{[\s\S]*\}/);
      if (m) { try { obj = JSON.parse(m[0]); } catch {} }
    }
    let say = '';
    let moveRaw = '';
    if (obj && typeof obj === 'object') {
      say = String(obj.say ?? obj.chat ?? obj.msg ?? obj.message ?? obj.talk ?? '').trim();
      moveRaw = String(obj.move ?? obj.place ?? obj.pos ?? obj.next ?? obj.step ?? '').trim();
    }
    if (!moveRaw) {
      const m = cleaned.match(/([A-Oa-o])\s*(1[0-5]|[1-9])\b/);
      if (m) moveRaw = `${m[1]}${m[2]}`.toUpperCase();
    }
    if (!say) {
      const plain = cleaned.replace(/\{[\s\S]*\}/g, '').replace(/["{}[\]]/g, ' ').trim();
      if (plain) say = plain;
    }
    return { say: cleanSay(say), moveRaw: moveRaw.toUpperCase().replace(/\s+/g, ''), move: parseCoord(moveRaw) };
  }

  function trimHistory(messages, keepPairs = 14) {
    if (messages.length <= keepPairs * 2 + 1) return messages;
    const sys = messages[0];
    const rest = messages.slice(1);
    return [sys, ...rest.slice(-(keepPairs * 2))];
  }

  function normalizeBaseUrl(input) {
    let s = String(input || '').trim();
    if (!s) return '';
    if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
    return s.replace(/\/+$/g, '');
  }
  function isDashScope(baseUrl) {
    return /dashscope/i.test(String(baseUrl || ''));
  }

  async function fetchModels({ baseUrl, apiKey, timeoutMs = 15000 }) {
    const url = `${normalizeBaseUrl(baseUrl)}/models`;
    let res;
    try {
      res = await fetch(url, {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new Error(e?.name === 'TimeoutError' ? '连接模型服务超时' : '无法连接这个 Base URL（也可能是该接口不允许浏览器跨域访问）');
    }
    if (!res.ok) {
      let msg = '';
      try { const t = await res.text(); try { msg = JSON.parse(t)?.error?.message || t; } catch { msg = t; } } catch {}
      throw new Error(`HTTP ${res.status}${msg ? '：' + String(msg).slice(0, 120) : ''}`);
    }
    const data = await res.json();
    const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
    return list.map((m) => (typeof m === 'string' ? m : m?.id || m?.name)).filter(Boolean);
  }

  /** 直连模型（浏览器）：流式读取，返回完整文本 */
  async function chatClient({ baseUrl, apiKey, model, messages, depth = 'off', timeoutMs = 30000, signal, temperature = 0.9 }) {
    const url = `${normalizeBaseUrl(baseUrl)}/chat/completions`;
    const body = { model, messages, stream: true, temperature };
    if (isDashScope(baseUrl)) {
      if (!depth || depth === 'off') body.enable_thinking = false;
      else {
        const b = { low: 1024, mid: 4096, high: 8192 };
        body.enable_thinking = true;
        body.thinking_budget = b[depth] || 4096;
      }
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new DOMException('timeout', 'TimeoutError')), timeoutMs);
    const onOuterAbort = () => ctrl.abort(new DOMException('aborted', 'AbortError'));
    if (signal) {
      if (signal.aborted) onOuterAbort();
      else signal.addEventListener('abort', onOuterAbort, { once: true });
    }
    try {
      let res;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
      } catch (e) {
        if (ctrl.signal.reason?.name === 'TimeoutError') throw new Error(`模型思考超时（${Math.round(timeoutMs / 1000)} 秒）`);
        if (e?.name === 'AbortError') throw new Error('已取消');
        throw new Error('无法连接模型服务（也可能是该接口不允许浏览器跨域访问）');
      }
      if (!res.ok) {
        let msg = '';
        try { const t = await res.text(); try { msg = JSON.parse(t)?.error?.message || t; } catch { msg = t; } } catch {}
        if (res.status === 401) throw new Error('API Key 无效或无权限');
        if (res.status === 404) throw new Error('模型不存在或 Base URL 不对');
        if (res.status === 429) throw new Error('请求太频繁或额度不足');
        throw new Error(`HTTP ${res.status}${msg ? '：' + String(msg).slice(0, 120) : ''}`);
      }
      const ctype = res.headers.get('content-type') || '';
      if (ctype.includes('application/json')) {
        const d = await res.json();
        return String(d?.choices?.[0]?.message?.content || '');
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let content = '';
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
              const delta = j?.choices?.[0]?.delta || {};
              if (typeof delta.content === 'string') content += delta.content;
            } catch {}
          }
        }
      } catch (e) {
        if (ctrl.signal.reason?.name === 'TimeoutError') throw new Error('模型思考超时');
        throw new Error('读取模型输出失败或被中断');
      }
      return content;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onOuterAbort);
    }
  }

  /** 走服务端内置 API（仅授权账号）：服务端返回 OpenAI 风格 JSON */
  async function chatBuiltin({ model, messages, depth = 'off', timeoutMs = 30000, signal, temperature = 0.9 }) {
    const token = window.DQ && DQ.token ? DQ.token() : '';
    if (!token) throw new Error('请先回大厅登录，并用已开通内置 API 权限的账号');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new DOMException('timeout', 'TimeoutError')), timeoutMs);
    const onOuterAbort = () => ctrl.abort(new DOMException('aborted', 'AbortError'));
    if (signal) {
      if (signal.aborted) onOuterAbort();
      else signal.addEventListener('abort', onOuterAbort, { once: true });
    }
    try {
      let res;
      try {
        res = await fetch('/api/builtin/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, Accept: 'application/json' },
          body: JSON.stringify({ model, messages, depth, temperature }),
          signal: ctrl.signal,
        });
      } catch (e) {
        if (ctrl.signal.reason?.name === 'TimeoutError') throw new Error(`模型思考超时（${Math.round(timeoutMs / 1000)} 秒）`);
        if (e?.name === 'AbortError') throw new Error('已取消');
        throw new Error('连不上服务器，检查一下网络');
      }
      if (!res.ok) {
        let msg = '';
        try { const t = await res.text(); try { msg = JSON.parse(t)?.error?.message || t; } catch { msg = t; } } catch {}
        if (res.status === 401) throw new Error('登录已过期，请回大厅重新登录');
        if (res.status === 403) throw new Error(msg || '你的账号没有内置 API 权限');
        if (res.status === 429) throw new Error(msg || '调用太频繁了，歇几秒再试');
        throw new Error(msg || `HTTP ${res.status}`);
      }
      const d = await res.json();
      return String(d?.choices?.[0]?.message?.content || '');
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onOuterAbort);
    }
  }

  window.G = {
    SIZE, COLS, DEPTHS, depthInfo, emptyBoard, coordOf, parseCoord, sideColor, sideName,
    boardText, checkWin, isBoardFull, fallbackMove, buildSystemPrompt, buildTurnMessage,
    buildRetryMessage, cleanSay, parseReply, trimHistory, normalizeBaseUrl, isDashScope,
    fetchModels, chatClient, chatBuiltin,
  };
})();