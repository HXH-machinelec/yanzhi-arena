/* 五子棋页面：单机观战（浏览器内直连模型） + 联机对战（服务端房间 + SSE） */
(function () {
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const esc = DQ.escapeHtml;

  const S = {
    tab: 'solo',
    user: null,
    solo: null,
    soloAbort: null,
    soloTyped: 0,
    room: null,
    roomId: '',
    es: null,
    clockOffset: 0,
    roomTyped: 0,
    cfgSeeded: '',
    bubbleTimers: {},
    resumeRoom: null,
  };

  function sleep(ms, signal) {
    return new Promise((resolve) => {
      if (signal?.aborted) return resolve();
      const t = setTimeout(resolve, ms);
      signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
    });
  }

  const PACE_MS = 3600;        // 每步之间的停顿（放慢节奏）
  const BANTER_PAUSE_MS = 2600; // 赛后互喷每条之间的停顿
  const DEPTH_SHORT = { off: '不思考', low: '轻度思考', mid: '标准思考', high: '深度思考' };

  function depthPillsHtml(name, sel = 'off') {
    return G.DEPTHS.map((d) => `<label><input type="radio" name="${name}" value="${d.id}"${d.id === sel ? ' checked' : ''}>${DEPTH_SHORT[d.id] || esc(d.label)}</label>`).join('');
  }
  function getPill(name, fallback = 'off') {
    return document.querySelector(`input[name="${name}"]:checked`)?.value || fallback;
  }
  function setPill(name, val) {
    const all = document.querySelectorAll(`input[name="${name}"]`);
    let found = false;
    all.forEach((el) => { el.checked = el.value === val; if (el.checked) found = true; });
    if (!found && all[0]) all[0].checked = true;
  }
  function setPillDisabled(name, flag) {
    document.querySelectorAll(`input[name="${name}"]`).forEach((el) => { el.disabled = !!flag; });
  }

  /** 手机端：让对弈界面一屏装下（棋盘 + 侧栏不出滚动条），通过 --board-size 控制棋盘大小 */
  function fitArena() {
    const root = document.documentElement;
    if (window.innerWidth > 880) { root.style.removeProperty('--board-size'); return; }
    let arena = null;
    if (S.tab === 'solo' && S.solo) arena = $('#soloArena');
    else if (S.tab === 'online' && S.room && (S.room.status === 'playing' || S.room.status === 'finished')) arena = $('#rvArena');
    if (!arena || arena.classList.contains('hidden')) return;
    const rect = arena.getBoundingClientRect();
    const availH = window.innerHeight - rect.top - 8;
    // 侧栏（玩家卡 + 状态栏 + 聊天）至少留这么多高度
    const sideMin = Math.min(310, Math.max(220, window.innerHeight * 0.38));
    const size = Math.max(200, Math.min(rect.width, availH - sideMin - 8));
    root.style.setProperty('--board-size', Math.floor(size) + 'px');
  }
  window.addEventListener('resize', () => setTimeout(fitArena, 30));
  window.addEventListener('orientationchange', () => setTimeout(fitArena, 200));

  function setArenaClass(on) {
    const was = document.body.classList.contains('in-arena');
    document.body.classList.toggle('in-arena', !!on);
    if (on && !was) { try { window.scrollTo(0, 0); } catch {} }
    if (!on) document.documentElement.style.removeProperty('--board-size');
  }

  function fillDatalist(el, list) {
    el.innerHTML = (list || []).slice(0, 200).map((m) => `<option value="${esc(m)}"></option>`).join('');
  }

  function statusTextFor(st) {
    if (st.phase === 'banter') {
      if (st.thinking) return `赛后互喷环节 · ${G.sideName(st.thinking.side)}发言中…`;
      return '赛后互喷环节…';
    }
    if (st.result) {
      const w = st.result.winner;
      if (w === 'draw') return '和棋，棋盘下满了';
      if (w === 'none') return '对局中止';
      return `${G.sideName(w)}获胜！${st.result.reason === 'five' ? '五子连珠' : ''}`;
    }
    const nextNo = st.moves.length + 1;
    if (st.thinking) return `第 ${nextNo} 手 · ${G.sideName(st.thinking.side)}思考中…`;
    return `第 ${nextNo} 手 · 轮到 ${G.sideName(st.turn)}`;
  }

  /* ---------------------------- 棋盘 / 侧栏渲染 ---------------------------- */

  function renderBoard(el, board, { last = null, winLine = null } = {}) {
    const winSet = new Set((winLine || []).map((p) => p.r * G.SIZE + p.c));
    let html = '<div class="corner"></div>';
    for (let c = 0; c < G.SIZE; c += 1) html += `<div class="clabel">${G.COLS[c]}</div>`;
    for (let r = 0; r < G.SIZE; r += 1) {
      html += `<div class="rlabel">${G.SIZE - r}</div>`;
      for (let c = 0; c < G.SIZE; c += 1) {
        const v = board[r * G.SIZE + c];
        const idx = r * G.SIZE + c;
        const cls = ['cell'];
        if (v === 1) cls.push('black');
        else if (v === 2) cls.push('white');
        if (last && last.r === r && last.c === c) cls.push('last');
        if (winSet.has(idx)) cls.push('win');
        html += `<div class="${cls.join(' ')}">${v ? `<span class="stone ${v === 1 ? 'black' : 'white'}"></span>` : ''}</div>`;
      }
    }
    el.innerHTML = html;
  }

  function renderCards(container, st, players) {
    const lastBy = {};
    for (const m of st.moves) lastBy[m.by] = m;
    container.innerHTML = players.map((p) => {
      const last = lastBy[p.side];
      const thinkingMe = st.thinking && st.thinking.side === p.side;
      const active = thinkingMe || (!st.result && !st.thinking && st.turn === p.side);
      let status = '';
      if (thinkingMe) status = `<span class="pc-status thinking" data-think="${p.side}">思考中… 0s</span>`;
      else if (st.result && st.result.winner === p.side) status = '<span class="pc-status">获胜 🏆</span>';
      else if (last) status = `<span class="pc-status">落子 ${esc(last.coord)}${last.fallback ? ' · 兜底' : ''}</span>`;
      else status = '<span class="pc-status">等待</span>';
      const say = last && last.say ? esc(last.say) : '<span class="q">还没说话</span>';
      return `<div class="player-card${active ? ' active' : ''}" data-side="${p.side}">
        <div class="pc-head">
          ${DQ.avatarHtml(p.model, p.side)}
          <div>
            <div class="pc-name">${p.side === 'black' ? '⚫' : '⚪'} ${esc(p.name)} <span class="pill">${esc(p.model)}</span></div>
            <div class="pc-meta">${esc(p.sublabel || '')}思考深度：${esc(G.depthInfo(p.depth).label)}</div>
          </div>
          ${status}
        </div>
        <div class="bubble" data-bubble="${p.side}">${say}</div>
      </div>`;
    }).join('');
  }

  function renderChat(el, moves, banter = []) {
    if (!moves.length) {
      el.innerHTML = '<div class="empty">还没有人说话，落子时会互相聊一句…</div>';
      return;
    }
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    const moveHtml = moves.map((m, i) => `<div class="msg ${m.by}"><b>${m.by === 'black' ? '⚫ 黑方' : '⚪ 白方'}</b> 第${i + 1}手
      <span class="mv">${esc(m.coord)}</span>：${esc(m.say || '（没说话）')}</div>`).join('');
    const banterHtml = (banter || []).map((b) => `<div class="msg banter ${b.by}"><b>${b.by === 'black' ? '⚫ 黑方' : '⚪ 白方'}</b> <span class="mv">赛后互喷</span>：${esc(b.text || '')}</div>`).join('');
    el.innerHTML = moveHtml + banterHtml;
    if (atBottom) el.scrollTop = el.scrollHeight;
  }

  function renderResult(el, st, { solo, players }) {
    if (!st.result || st.phase === 'banter') { el.innerHTML = ''; return; }
    const r = st.result;
    let title = r.winner === 'draw' ? '和棋' : r.winner === 'none' ? '对局中止' : `${G.sideName(r.winner)}获胜 🏆`;
    let sub = '';
    if (r.reason === 'five') sub = `五子连珠 · 共 ${st.moves.length} 手`;
    else if (r.reason === 'full') sub = `棋盘下满 · 共 ${st.moves.length} 手`;
    else if (r.reason === 'error') sub = r.message || '对局出错';
    const info = `黑方 ${esc(players[0].model)}（${esc(players[0].name)}） VS 白方 ${esc(players[1].model)}（${esc(players[1].name)}）`;
    el.innerHTML = `<div class="result-banner">
      <h3>${esc(title)}</h3>
      <div class="rb-meta">${esc(sub)}<br>${info}</div>
      <div class="rb-actions">${solo
        ? '<button class="btn btn-primary btn-small" data-action="solo-again">再来一局</button>'
        : '<button class="btn btn-primary btn-small" data-action="leave-room">离开房间</button>'}</div>
    </div>`;
  }

  function typewriteIn(container, side, text, key) {
    const el = container.querySelector(`[data-bubble="${side}"]`);
    if (!el) return;
    clearInterval(S.bubbleTimers[key + side]);
    el.classList.add('caret');
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.textContent = text;
      el.classList.remove('caret');
      return;
    }
    el.textContent = '';
    let i = 0;
    S.bubbleTimers[key + side] = setInterval(() => {
      i += 1;
      el.textContent = text.slice(0, i);
      if (i >= text.length) {
        clearInterval(S.bubbleTimers[key + side]);
        el.classList.remove('caret');
      }
    }, 75);
  }

  function maybeTypewrite(container, moves, key) {
    const typed = key === 'solo' ? S.soloTyped : S.roomTyped;
    if (moves.length > typed) {
      const newest = moves[moves.length - 1];
      if (newest && newest.say) typewriteIn(container, newest.by, newest.say, key);
    }
    if (key === 'solo') S.soloTyped = moves.length;
    else S.roomTyped = moves.length;
  }

  /* ============================== 单机 ============================== */

  function loadSoloSettings() {
    const defUrl = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
    $('#soloBaseUrl').value = DQ.store.get('solo_base', '') || defUrl;
    const savedKey = DQ.store.get('solo_key', '');
    if (savedKey) {
      $('#soloApiKey').value = savedKey;
      $('#soloRemember').checked = true;
    }
    $('#soloBlackModel').value = DQ.store.get('solo_bm', '') || 'qwen-plus';
    $('#soloWhiteModel').value = DQ.store.get('solo_wm', '') || 'qwen-plus';
    setPill('solo_bd', DQ.store.get('solo_bd', 'off'));
    setPill('solo_wd', DQ.store.get('solo_wd', 'off'));
    $('#soloBlackPrompt').value = DQ.store.get('solo_bp', '');
    $('#soloWhitePrompt').value = DQ.store.get('solo_wp', '');
    const mode = DQ.store.get('solo_api_mode', 'own') === 'builtin' ? 'builtin' : 'own';
    const radio = document.querySelector(`input[name="soloApiMode"][value="${mode}"]`);
    if (radio) radio.checked = true;
  }

  function soloApiMode() {
    return document.querySelector('input[name="soloApiMode"]:checked')?.value || 'own';
  }

  function soloUseBuiltin() {
    return soloApiMode() === 'builtin' && !!(S.user && S.user.allowBuiltin);
  }

  let soloBuiltinModels = [];
  async function loadSoloBuiltinModels(force = false) {
    if (soloBuiltinModels.length && !force) return soloBuiltinModels;
    try {
      const d = await DQ.api('/api/builtin/models');
      soloBuiltinModels = d.models || [];
      fillDatalist($('#soloModelList'), soloBuiltinModels);
      const cur = [$('#soloBlackModel').value.trim(), $('#soloWhiteModel').value.trim()];
      // 之前填的模型不在内置列表里时，换成列表里的默认模型
      if (soloBuiltinModels.length && !soloBuiltinModels.includes(cur[0])) $('#soloBlackModel').value = soloBuiltinModels[0];
      if (soloBuiltinModels.length && !soloBuiltinModels.includes(cur[1])) $('#soloWhiteModel').value = soloBuiltinModels[Math.min(1, soloBuiltinModels.length - 1)];
    } catch (e) {
      DQ.toast(e.message || '拉取内置模型列表失败', 3500);
    }
    return soloBuiltinModels;
  }

  function renderSoloApiMode() {
    const allow = !!(S.user && S.user.allowBuiltin);
    const radio = $('#soloBuiltinRadio');
    const pill = $('#soloBuiltinPill');
    const hint = $('#soloBuiltinHint');
    if (!radio || !pill || !hint) return;
    radio.disabled = !allow;
    pill.style.opacity = allow ? '' : '.5';
    if (!S.user) hint.innerHTML = '内置 API 只有登录且被管理员开通「内置 API 权限」的账号才能用。<a href="/">去大厅登录</a>';
    else if (!allow) hint.textContent = '你的账号还没开通内置 API 权限（找管理员 ADMINHXC 在后台开通），现在只能用自己的 API Key。';
    else hint.textContent = '你的账号已开通内置 API：不用填 Key，模型随便挑（费用走内置 Key）。';
    if (!allow && soloApiMode() === 'builtin') {
      const own = document.querySelector('input[name="soloApiMode"][value="own"]');
      if (own) own.checked = true;
    }
    const useBuiltin = soloUseBuiltin();
    $('#soloOwnApiFields').classList.toggle('hidden', useBuiltin);
    if (useBuiltin) loadSoloBuiltinModels();
  }

  function saveSoloSettings() {
    DQ.store.set('solo_api_mode', soloApiMode());
    DQ.store.set('solo_base', $('#soloBaseUrl').value.trim());
    if ($('#soloRemember').checked) DQ.store.set('solo_key', $('#soloApiKey').value.trim());
    else DQ.store.set('solo_key', '');
    DQ.store.set('solo_bm', $('#soloBlackModel').value.trim());
    DQ.store.set('solo_wm', $('#soloWhiteModel').value.trim());
    DQ.store.set('solo_bd', getPill('solo_bd'));
    DQ.store.set('solo_wd', getPill('solo_wd'));
    DQ.store.set('solo_bp', $('#soloBlackPrompt').value);
    DQ.store.set('solo_wp', $('#soloWhitePrompt').value);
  }

  let soloModelsTimer = null;
  function maybeFetchSoloModels() {
    clearTimeout(soloModelsTimer);
    if (soloUseBuiltin()) { loadSoloBuiltinModels(); return; }
    soloModelsTimer = setTimeout(async () => {
      const baseUrl = G.normalizeBaseUrl($('#soloBaseUrl').value);
      const apiKey = $('#soloApiKey').value.trim();
      if (!baseUrl || apiKey.length < 8) return;
      try {
        const list = await G.fetchModels({ baseUrl, apiKey, timeoutMs: 10000 });
        if (list.length) fillDatalist($('#soloModelList'), list);
      } catch {}
    }, 700);
  }

  function soloStart() {
    if (S.solo && S.solo.running) return;
    const useBuiltin = soloUseBuiltin();
    if (soloApiMode() === 'builtin' && !useBuiltin) {
      return DQ.toast(S.user ? '你的账号没有内置 API 权限，请联系管理员开通' : '内置 API 需要先登录，且管理员已开通权限', 3200);
    }
    const baseUrl = G.normalizeBaseUrl($('#soloBaseUrl').value);
    const apiKey = $('#soloApiKey').value.trim();
    const bm = $('#soloBlackModel').value.trim();
    const wm = $('#soloWhiteModel').value.trim();
    if (!useBuiltin) {
      if (!baseUrl) return DQ.toast('请填写 API Base URL');
      if (!apiKey) return DQ.toast('请填写自己的 API Key');
    }
    if (!bm || !wm) return DQ.toast('请给黑方、白方各填一个模型名');
    saveSoloSettings();
    const cfg = {
      black: { model: bm, depth: getPill('solo_bd'), prompt: $('#soloBlackPrompt').value.trim() },
      white: { model: wm, depth: getPill('solo_wd'), prompt: $('#soloWhitePrompt').value.trim() },
    };
    S.solo = {
      running: true,
      api: { useBuiltin, baseUrl, apiKey },
      cfg,
      board: G.emptyBoard(),
      moves: [],
      turn: 'black',
      thinking: null,
      result: null,
      phase: 'moves',
      banter: [],
      history: {
        black: [{ role: 'system', content: G.buildSystemPrompt('black', cfg.black.prompt) }],
        white: [{ role: 'system', content: G.buildSystemPrompt('white', cfg.white.prompt) }],
      },
      startedAt: Date.now(),
    };
    S.soloTyped = 0;
    S.soloAbort = new AbortController();
    if (useBuiltin) loadSoloBuiltinModels();
    else G.fetchModels({ baseUrl, apiKey, timeoutMs: 10000 }).then((list) => { if (list.length) fillDatalist($('#soloModelList'), list); }).catch(() => {});
    $('#soloSetup').classList.add('hidden');
    $('#soloArenaWrap').classList.remove('hidden');
    setArenaClass(true);
    renderSolo();
    fitArena();
    runSolo();
  }

  function soloStop() {
    if (S.solo) S.solo.running = false;
    try { S.soloAbort?.abort(); } catch {}
    S.solo = null;
    S.soloAbort = null;
    $('#soloArenaWrap').classList.add('hidden');
    $('#soloSetup').classList.remove('hidden');
    setArenaClass(false);
  }

  function soloPlayers() {
    const s = S.solo;
    return [
      { side: 'black', name: '黑方', sublabel: '先手 · ', model: s.cfg.black.model, depth: s.cfg.black.depth },
      { side: 'white', name: '白方', sublabel: '后手 · ', model: s.cfg.white.model, depth: s.cfg.white.depth },
    ];
  }

  function renderSolo() {
    const s = S.solo;
    if (!s) return;
    const players = soloPlayers();
    renderBoard($('#soloBoard'), s.board, { last: s.moves[s.moves.length - 1], winLine: s.result?.line });
    renderCards($('#soloSideCards'), s, players);
    $('#soloStatusText').textContent = statusTextFor(s);
    renderChat($('#soloChat'), s.moves, s.banter);
    renderResult($('#soloResult'), s, { solo: true, players });
    maybeTypewrite($('#soloSideCards'), s.moves, 'solo');
  }

  async function runSolo() {
    const s = S.solo;
    const signal = S.soloAbort.signal;
    while (s.running && !s.result) {
      const side = s.turn;
      await soloMove(side);
      if (!s.running) break;
      if (s.result) break;
      await sleep(PACE_MS, signal);
      if (!s.running) break;
      s.turn = side === 'black' ? 'white' : 'black';
      renderSolo();
    }
    if (s.running && s.result) await runSoloBanter(s);
    if (S.solo === s) {
      s.running = false;
      renderSolo();
    }
  }

  /** 赛后互喷：胜方挑衅 → 败方回应 → 胜方补刀 → 败方嘴硬（和棋则黑白轮流） */
  async function runSoloBanter(s) {
    const signal = S.soloAbort?.signal;
    const result = s.result;
    let order;
    if (result.winner === 'black' || result.winner === 'white') {
      const w = result.winner;
      const l = w === 'black' ? 'white' : 'black';
      order = [w, l, w, l];
    } else {
      order = ['black', 'white', 'black', 'white'];
    }
    s.phase = 'banter';
    s.banter = [];
    renderSolo();
    for (let i = 0; i < order.length; i += 1) {
      if (!s.running || S.solo !== s) return;
      const side = order[i];
      const round = Math.floor(i / 2) + 1;
      const cfg = s.cfg[side];
      const hist = s.history[side];
      const oppLast = s.banter.length ? s.banter[s.banter.length - 1].text : '';
      const q = G.buildBanterMessage({ side, result, round, totalRounds: 2, oppLast });
      s.thinking = { side, startedAt: Date.now(), deadline: Date.now() + 30000, banter: true };
      renderSolo();
      let text = '';
      try {
        const msgs = G.trimHistory([...hist, { role: 'user', content: q }]);
        const content = s.api.useBuiltin
          ? await G.chatBuiltin({ model: cfg.model, messages: msgs, depth: cfg.depth, timeoutMs: 25000, signal })
          : await G.chatClient({ baseUrl: s.api.baseUrl, apiKey: s.api.apiKey, model: cfg.model, messages: msgs, depth: cfg.depth, timeoutMs: 25000, signal });
        const p = G.parseReply(content);
        text = p.say || String(content).replace(/```(?:json)?/gi, ' ').replace(/["{}]/g, ' ').replace(/^\s*say\s*[:：]\s*/i, '').replace(/\s+/g, ' ').trim().slice(0, 40);
        hist.push({ role: 'user', content: q });
        hist.push({ role: 'assistant', content: content || '(空)' });
      } catch (e) {
        if (!s.running || S.solo !== s) return;
      }
      if (!text) text = G.buildBanterFallback({ side, result, round });
      s.banter.push({ by: side, text: text.slice(0, 40), round });
      s.thinking = null;
      renderSolo();
      if (i < order.length - 1) await sleep(BANTER_PAUSE_MS, signal);
    }
    if (!s.running || S.solo !== s) return;
    s.phase = 'done';
    renderSolo();
  }

  async function soloMove(side) {
    const s = S.solo;
    const signal = S.soloAbort.signal;
    const cfg = s.cfg[side];
    const color = G.sideColor(side);
    const moveNo = s.moves.length + 1;
    const last = s.moves[s.moves.length - 1] || null;
    const hist = s.history[side];
    const userMsg = G.buildTurnMessage({
      board: s.board, side,
      lastMove: last ? { r: last.r, c: last.c } : null,
      oppSay: last?.say || '',
      moveNo,
    });
    s.thinking = { side, startedAt: Date.now(), deadline: Date.now() + 30000 };
    renderSolo();

    let parsed = null;
    let replyRaw = '';
    let note = '';
    let hadError = false;
    const msgs = [...hist, { role: 'user', content: userMsg }];

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      let content = '';
      try {
        content = s.api.useBuiltin
          ? await G.chatBuiltin({
              model: cfg.model, messages: G.trimHistory(msgs), depth: cfg.depth, timeoutMs: 30000, signal,
            })
          : await G.chatClient({
              baseUrl: s.api.baseUrl, apiKey: s.api.apiKey, model: cfg.model,
              messages: G.trimHistory(msgs), depth: cfg.depth, timeoutMs: 30000, signal,
            });
      } catch (e) {
        if (!s.running) return;
        note = e?.message || '调用失败';
        hadError = true;
        content = '';
      }
      replyRaw = content;
      parsed = G.parseReply(content);
      let reason = '';
      if (!content) reason = note || '没有输出内容';
      else if (!parsed.move) reason = `"${parsed.moveRaw || '(空)'}" 不是合法坐标`;
      else if (s.board[parsed.move.r * G.SIZE + parsed.move.c] !== 0) reason = `${G.coordOf(parsed.move.r, parsed.move.c)} 已经有棋子了`;
      if (!reason) break;
      parsed = null;
      if (hadError) break;
      if (attempt < 2) {
        msgs.push({ role: 'assistant', content });
        msgs.push({ role: 'user', content: G.buildRetryMessage(reason, content) });
      }
    }
    if (!s.running) return;

    let mv = parsed?.move || null;
    let say = parsed?.say || '';
    let fallback = false;
    if (!mv || s.board[mv.r * G.SIZE + mv.c] !== 0) {
      mv = G.heuristicMove(s.board, side);
      fallback = true;
      if (hadError) say = `（卡了一下：${note.slice(0, 26)}，先下最稳的一手）`;
      else if (!say) say = '这一手不错。';
    }
    // 强制手校验：成五 / 堵对手成五 / 做活四 / 堵对手活四 —— 模型下错位置时由程序纠正
    let corrected = false;
    const scan = G.tacticalScan(s.board, side);
    if (scan.forced && (scan.forced.r !== mv.r || scan.forced.c !== mv.c)) {
      mv = scan.forced;
      corrected = true;
      if (!say) say = '这一手必须下这里。';
    }

    s.board[mv.r * G.SIZE + mv.c] = color;
    s.moves.push({ r: mv.r, c: mv.c, coord: G.coordOf(mv.r, mv.c), color, by: side, say, fallback, corrected });
    hist.push({ role: 'user', content: userMsg });
    hist.push({ role: 'assistant', content: replyRaw || '(空)' });

    const line = G.checkWin(s.board, mv.r, mv.c, color);
    if (line) s.result = { winner: side, reason: 'five', line };
    else if (G.isBoardFull(s.board)) s.result = { winner: 'draw', reason: 'full' };
    s.thinking = null;
    if (s.result) { s.phase = 'banter'; s.banter = []; }
    renderSolo();
  }

  /* ============================== 联机 ============================== */

  function showOnly(panel) {
    ['#onlineNeedLogin', '#onlineHome', '#roomView'].forEach((id) => $(id).classList.toggle('hidden', id !== panel));
  }

  async function onlineInit() {
    if (!S.user) { showOnly('#onlineNeedLogin'); return; }
    showOnly('#onlineHome');
    const allow = !!S.user.allowBuiltin;
    const pill = $('#builtinPill');
    pill.style.opacity = allow ? '' : '.5';
    const bin = pill.querySelector('input');
    bin.disabled = !allow;
    if (!allow && bin.checked) {
      bin.checked = false;
      document.querySelector('input[name="roomApiMode"][value="own"]').checked = true;
    }
    $('#builtinHint').textContent = allow
      ? '你的账号已开通内置 API：开房时可以选「内置 API」，模型随便挑，费用走内置 Key。'
      : '你的账号还没开通内置 API（需要管理员在后台开通），现在只能用自己的 API Key。';
    toggleOwnApiFields();
    try {
      const d = await DQ.api('/api/rooms/mine');
      if (d.room) {
        S.resumeRoom = d.room;
        $('#resumeBox').classList.remove('hidden');
        $('#resumeCode').textContent = d.room.code;
      } else {
        S.resumeRoom = null;
        $('#resumeBox').classList.add('hidden');
      }
    } catch {}
  }

  function toggleOwnApiFields() {
    const mode = document.querySelector('input[name="roomApiMode"]:checked')?.value || 'own';
    $('#ownApiFields').classList.toggle('hidden', mode !== 'own');
  }

  async function createRoom() {
    if (!S.user) return;
    const mode = document.querySelector('input[name="roomMode"]:checked').value;
    const apiMode = document.querySelector('input[name="roomApiMode"]:checked')?.value || 'own';
    const api = apiMode === 'builtin'
      ? { useBuiltin: true }
      : { useBuiltin: false, baseUrl: $('#roomBaseUrl').value.trim(), apiKey: $('#roomApiKey').value.trim() };
    if (!api.useBuiltin && (!api.baseUrl || !api.apiKey)) return DQ.toast('请填写自己的 API Base URL 和 API Key');
    const btn = $('#createRoomBtn');
    btn.disabled = true;
    btn.textContent = '创建中…（正在校验 API）';
    try {
      const d = await DQ.api('/api/rooms', { method: 'POST', body: { mode, api } });
      enterRoom(d.room);
      DQ.toast('房间已创建，把邀请码发给朋友吧');
    } catch (e) {
      DQ.toast(e.message, 4200);
    } finally {
      btn.disabled = false;
      btn.textContent = '创建房间，生成邀请码';
    }
  }

  async function joinRoom() {
    if (!S.user) return;
    const code = $('#joinCodeInput').value.trim().toUpperCase();
    if (!code) return DQ.toast('请输入邀请码');
    const btn = $('#joinRoomBtn');
    btn.disabled = true;
    try {
      const d = await DQ.api('/api/rooms/join', { method: 'POST', body: { code } });
      enterRoom(d.room);
      $('#joinCodeInput').value = '';
      DQ.toast('已加入房间');
    } catch (e) {
      DQ.toast(e.message, 4000);
    } finally {
      btn.disabled = false;
    }
  }

  function enterRoom(room) {
    S.room = room;
    S.roomId = room.id;
    S.clockOffset = (room.serverNow || Date.now()) - Date.now();
    S.cfgSeeded = '';
    S.roomTyped = 0;
    clearInterval(S.bubbleTimers.roomblack);
    clearInterval(S.bubbleTimers.roomwhite);
    showOnly('#roomView');
    connectSSE();
    renderRoom(room);
  }

  function connectSSE() {
    if (S.es) { try { S.es.close(); } catch {} S.es = null; }
    const es = new EventSource(`/api/rooms/${encodeURIComponent(S.roomId)}/events?token=${encodeURIComponent(DQ.token())}`);
    S.es = es;
    es.addEventListener('snapshot', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data && data.room) onSnapshot(data.room);
      } catch {}
    });
    es.onerror = () => { /* 浏览器会自动重连 */ };
  }

  function onSnapshot(room) {
    if (!S.room || room.id !== S.roomId) return;
    S.room = room;
    S.clockOffset = (room.serverNow || Date.now()) - Date.now();
    renderRoom(room);
  }

  function exitRoom() {
    if (S.es) { try { S.es.close(); } catch {} S.es = null; }
    S.room = null;
    S.roomId = '';
    S.cfgSeeded = '';
    setArenaClass(false);
    onlineInit();
  }

  async function doLeave() {
    const id = S.roomId;
    try { if (id) await DQ.api(`/api/rooms/${id}/leave`, { method: 'POST' }); } catch {}
    exitRoom();
    DQ.toast('已离开房间');
  }

  function renderSeats(room) {
    const seat = (role, label, player) => {
      if (!player) {
        return `<div class="seat-card"><div class="sc-name">${label} · 等待加入…</div><div class="sc-tag">把邀请码发给朋友</div></div>`;
      }
      const you = player.isYou ? '（你）' : '';
      let state = '';
      if (room.status === 'waiting') state = player.ready ? '<span class="sc-ready">已准备 ✓</span>' : '<span class="sc-ready no">未准备</span>';
      else if (room.status === 'configuring') state = room.cfg[role].confirmed ? '<span class="sc-ready">已确认 ✓</span>' : '<span class="sc-ready no">配置中…</span>';
      else if (room.status === 'playing') state = '<span class="sc-ready no">对弈中</span>';
      else if (room.status === 'finished') state = '<span class="sc-ready">已结束</span>';
      return `<div class="seat-card"><div class="sc-name">${label} · ${esc(player.name)}${you}</div><div class="sc-tag">${state}</div></div>`;
    };
    $('#rvSeats').innerHTML = seat('host', '⚫ 黑方（房主）', room.host) + '<div class="vs">VS</div>' + seat('guest', '⚪ 白方', room.guest);
  }

  function setRoomPanel(status) {
    $('#rvWaitPanel').classList.toggle('hidden', status !== 'waiting');
    $('#rvConfigPanel').classList.toggle('hidden', status !== 'configuring');
    $('#rvArena').classList.toggle('hidden', !(status === 'playing' || status === 'finished'));
    $('#rvClosedPanel').classList.toggle('hidden', status !== 'closed');
    $('#rvTimer').classList.toggle('hidden', status !== 'configuring');
  }

  function renderRoom(room) {
    $('#rvMode').textContent = room.mode === 'prompt-war' ? '提示词大战' : '诸神黄昏';
    $('#rvCode').textContent = room.code;
    $('#rvApiMeta').textContent = room.api.useBuiltin ? 'API：内置 API' : `API：房主自备（${room.api.baseUrl}）`;
    renderSeats(room);
    setRoomPanel(room.status);

    if (room.status === 'waiting') {
      const me = room.you;
      const myReady = !!(room[me] && room[me].ready);
      $('#rvWaitText').textContent = room.guest
        ? '双方都点「准备」后进入配置阶段：90 秒内选模型、写提示词，都确认可以提前开始。'
        : '把上面的邀请码发给朋友，等 TA 加入。加入后双方点「准备」。';
      $('#rvReadyBtn').textContent = myReady ? '取消准备' : '准备';
    }

    if (room.status === 'configuring') updateConfigPanel(room);

    if (room.status === 'playing' || room.status === 'finished') {
      if (room.status === 'playing' && room.game && room.game.phase === 'banter') setArenaClass(true);
      else setArenaClass(S.tab === 'online');
      renderRoomArena(room);
    } else {
      setArenaClass(false);
    }

    if (room.status === 'closed') {
      $('#rvClosedReason').textContent = room.closeReason || '房间已关闭';
      if (S.es) { try { S.es.close(); } catch {} S.es = null; }
    }
  }

  function updateConfigPanel(room) {
    const role = room.you;
    const my = room.cfg[role];
    const host = room.cfg.host;
    const promptWar = room.mode === 'prompt-war';

    fillDatalist($('#cfgModels'), room.api.models || []);

    if (S.cfgSeeded !== room.id) {
      S.cfgSeeded = room.id;
      $('#cfgModel').value = my.model || '';
      setPill('cfg_depth', my.depth || 'off');
      $('#cfgPrompt').value = my.prompt || '';
    }

    const lockedByMode = promptWar && role === 'guest';
    $('#cfgModel').disabled = lockedByMode || !!my.confirmed;
    setPillDisabled('cfg_depth', lockedByMode || !!my.confirmed);
    $('#cfgPrompt').disabled = !!my.confirmed;
    $('#cfgLockedNote').classList.toggle('hidden', !lockedByMode);
    if (lockedByMode || (promptWar && role === 'host' && my.confirmed)) {
      $('#cfgModel').value = host.model;
      setPill('cfg_depth', host.depth);
    }

    $('#rvConfirmBtn').disabled = !!my.confirmed;
    $('#rvConfirmBtn').textContent = my.confirmed ? '已确认 ✓' : '确认配置';
    const other = role === 'host' ? 'guest' : 'host';
    const otherName = other === 'host' ? '房主' : '对手';
    $('#rvConfirmState').textContent = my.confirmed
      ? (room.cfg[other].confirmed ? '双方都已确认，马上开始…' : `已确认，等待${otherName}确认（90 秒到了会自动开始）`)
      : (room.cfg[other].confirmed ? `${otherName}已确认，就等你了` : '');
    $('#rvConfigTip').textContent = promptWar
      ? '提示词大战：模型和思考深度由房主统一指定（双方完全一样），你们各自写自己的提示词，比谁的提示词更能让模型赢。'
      : '诸神黄昏：模型、思考深度、提示词各自随便选，怎么强怎么来。';
  }

  async function confirmConfig() {
    const room = S.room;
    if (!room) return;
    const role = room.you;
    const body = { prompt: $('#cfgPrompt').value.slice(0, 2000), confirmed: true };
    if (!(room.mode === 'prompt-war' && role === 'guest')) {
      const m = $('#cfgModel').value.trim();
      if (m) body.model = m;
      body.depth = getPill('cfg_depth');
    }
    const btn = $('#rvConfirmBtn');
    btn.disabled = true;
    try {
      const d = await DQ.api(`/api/rooms/${room.id}/config`, { method: 'POST', body });
      onSnapshot(d.room);
    } catch (e) {
      btn.disabled = false;
      DQ.toast(e.message, 3600);
    }
  }

  function roomPlayers(room) {
    return [
      { side: 'black', name: (room.host && room.host.name) || '房主', model: room.cfg.host.model, depth: room.cfg.host.depth },
      { side: 'white', name: (room.guest && room.guest.name) || '对手', model: room.cfg.guest.model, depth: room.cfg.guest.depth },
    ];
  }

  function renderRoomArena(room) {
    const g = room.game;
    if (!g) return;
    const players = roomPlayers(room);
    renderBoard($('#rvBoard'), g.board, { last: g.moves[g.moves.length - 1], winLine: g.result?.line });
    renderCards($('#rvSideCards'), g, players);
    $('#rvStatusText').textContent = statusTextFor(g);
    renderChat($('#rvChat'), g.moves, g.banter || []);
    renderResult($('#rvResult'), g, { solo: false, players });
    maybeTypewrite($('#rvSideCards'), g.moves, 'room');
    fitArena();
  }

  async function toggleReady() {
    const room = S.room;
    if (!room) return;
    const me = room.you;
    const myReady = !!(room[me] && room[me].ready);
    const btn = $('#rvReadyBtn');
    btn.disabled = true;
    try {
      const d = await DQ.api(`/api/rooms/${room.id}/ready`, { method: 'POST', body: { ready: !myReady } });
      onSnapshot(d.room);
    } catch (e) {
      DQ.toast(e.message, 3000);
    } finally {
      btn.disabled = false;
    }
  }

  function copyInvite() {
    const code = S.room?.code || '';
    if (!code) return;
    const done = () => DQ.toast('邀请码已复制：' + code);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(done).catch(() => DQ.toast('复制失败，手动记一下：' + code));
    } else {
      DQ.toast('手动记一下邀请码：' + code);
    }
  }

  /* ============================== 定时刷新 ============================== */

  function tick() {
    if (S.tab === 'online' && S.room && S.room.status === 'configuring') {
      const left = S.room.configDeadline - (Date.now() + S.clockOffset);
      const el = $('#rvTimer');
      const secs = Math.max(0, Math.ceil(left / 1000));
      el.textContent = left <= 0 ? '时间到，开始…' : `${secs}s`;
      el.classList.toggle('low', secs <= 10);
    }
    if (S.tab === 'solo' && S.solo && S.solo.running && S.solo.thinking) {
      const t = S.solo.thinking;
      const el = $(`#soloSideCards [data-think="${t.side}"]`);
      if (el) el.textContent = `思考中… ${Math.min(30, Math.floor((Date.now() - t.startedAt) / 1000))}s`;
      const left = Math.max(0, Math.ceil((t.deadline - Date.now()) / 1000));
      $('#soloStatusText').textContent = `${statusTextFor(S.solo)}（${left} 秒内必须落子）`;
    }
    if (S.tab === 'online' && S.room && S.room.status === 'playing' && S.room.game && S.room.game.thinking) {
      const t = S.room.game.thinking;
      const now = Date.now() + S.clockOffset;
      const el = $(`#rvSideCards [data-think="${t.side}"]`);
      if (el) el.textContent = `思考中… ${Math.min(30, Math.floor((now - t.startedAt) / 1000))}s`;
      const left = Math.max(0, Math.ceil((t.deadline - now) / 1000));
      $('#rvStatusText').textContent = `${statusTextFor(S.room.game)}（${left} 秒内必须落子）`;
    }
  }

  /* ============================== 初始化 ============================== */

  function switchTab(tab) {
    S.tab = tab === 'online' ? 'online' : 'solo';
    $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === S.tab));
    $('#soloPanel').classList.toggle('hidden', S.tab !== 'solo');
    $('#onlinePanel').classList.toggle('hidden', S.tab !== 'online');
    setArenaClass(S.tab === 'solo' ? !!(S.solo && S.solo.running) : !!(S.room && (S.room.status === 'playing' || S.room.status === 'finished')));
    if (S.tab === 'online') onlineInit();
    setTimeout(fitArena, 50);
    try { history.replaceState(null, '', S.tab === 'online' ? '?tab=online' : location.pathname); } catch {}
  }

  function renderUserChip() {
    const el = $('#gmUserChip');
    if (!el) return;
    if (!S.user) { el.innerHTML = '<a class="btn btn-ghost btn-small" href="/">登录 / 注册</a>'; return; }
    el.innerHTML = `<span class="user-chip"><span class="dot">${esc((S.user.nickname || S.user.username || '?').trim()[0].toUpperCase())}</span><span>${esc(S.user.nickname || S.user.username)}</span></span>`;
  }

  function bind() {
    $$('.tabs button').forEach((b) => { b.onclick = () => switchTab(b.dataset.tab); });
    $('#soloBlackDepth').innerHTML = depthPillsHtml('solo_bd');
    $('#soloWhiteDepth').innerHTML = depthPillsHtml('solo_wd');
    $('#cfgDepth').innerHTML = depthPillsHtml('cfg_depth');
    loadSoloSettings();
    $('#soloStartBtn').onclick = soloStart;
    $('#soloBackBtn').onclick = soloStop;
    $('#soloApiKey').addEventListener('change', maybeFetchSoloModels);
    $('#soloBaseUrl').addEventListener('change', maybeFetchSoloModels);
    $$('input[name="soloApiMode"]').forEach((r) => r.addEventListener('change', () => {
      renderSoloApiMode();
      if (soloApiMode() === 'own') maybeFetchSoloModels();
    }));
    $('#createRoomBtn').onclick = createRoom;
    $('#joinRoomBtn').onclick = joinRoom;
    $('#joinCodeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom(); });
    $('#resumeBtn').onclick = () => { if (S.resumeRoom) enterRoom(S.resumeRoom); };
    $$('input[name="roomApiMode"]').forEach((r) => r.addEventListener('change', toggleOwnApiFields));
    $('#rvReadyBtn').onclick = toggleReady;
    $('#rvConfirmBtn').onclick = confirmConfig;
    $('#rvCopy').onclick = copyInvite;
    $('#rvLeave').onclick = doLeave;
    $('#rvBackHome').onclick = () => { exitRoom(); };
    document.addEventListener('click', (e) => {
      const act = e.target.closest('[data-action]')?.dataset.action;
      if (act === 'solo-again') soloStop();
      if (act === 'leave-room') doLeave();
    });
  }

  async function init() {
    bind();
    renderUserChip();
    setInterval(tick, 250);
    renderSoloApiMode();
    try {
      S.user = await DQ.refreshMe();
    } catch { S.user = null; }
    renderUserChip();
    renderSoloApiMode();
    const tab = new URLSearchParams(location.search).get('tab');
    switchTab(tab === 'online' ? 'online' : 'solo');
  }

  init();
})();