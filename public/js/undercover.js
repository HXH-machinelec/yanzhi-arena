/* 谁是卧底：房间大厅 + 房主配置 AI 玩家 + 实时对局（SSE） */
(function () {
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const esc = DQ.escapeHtml;

  const DEPTHS = [
    { id: 'off', short: '不思考', label: '不思考' },
    { id: 'low', short: '轻度思考', label: '轻度思考' },
    { id: 'mid', short: '标准思考', label: '标准思考' },
    { id: 'high', short: '深度思考', label: '深度思考' },
  ];
  const DEPTH_SHORT = { off: '不思考', low: '轻度思考', mid: '标准思考', high: '深度思考' };

  const S = {
    user: null,
    room: null,
    roomId: '',
    es: null,
    clockOffset: 0,
    home: { total: 4, spy: 1 },
    editingAi: null,
    aiDefName: '',
    aiDefModel: '',
    resumeRoom: null,
    feedSig: '',
    feedDone: 0,
    typeQueue: [],
    typeTimer: null,
    resultSig: '',
    lastActKey: '',
    busy: false,
  };

  function maxSpies(total) {
    return Math.max(1, Math.floor((total - 1) / 2));
  }

  function depthPillsHtml(name, sel = 'off') {
    return DEPTHS.map((d) => `<label><input type="radio" name="${name}" value="${d.id}"${d.id === sel ? ' checked' : ''}>${d.short}</label>`).join('');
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

  function chipListHtml(items, { name = 'uc_total', sel = 4 } = {}) {
    return items.map((it) => {
      const val = it.value ?? it;
      const label = it.label ?? it;
      return `<label><input type="radio" name="${name}" value="${val}"${String(val) === String(sel) ? ' checked' : ''}>${label}</label>`;
    }).join('');
  }

  /* ============================== 登录 / 首页 ============================== */

  function showOnly(which) {
    $('#ucGate').classList.toggle('hidden', which !== 'gate');
    $('#ucHome').classList.toggle('hidden', which !== 'home');
    $('#ucRoom').classList.toggle('hidden', which !== 'room');
  }

  function renderUserChip() {
    const el = $('#ucUserChip');
    if (!el) return;
    if (!S.user) { el.innerHTML = '<a class="btn btn-ghost btn-small" href="/">登录 / 注册</a>'; return; }
    el.innerHTML = `<span class="user-chip"><span class="dot">${esc((S.user.nickname || S.user.username || '?').trim()[0].toUpperCase())}</span><span>${esc(S.user.nickname || S.user.username)}</span></span>`;
  }

  function apiMode() {
    return document.querySelector('input[name="ucApiMode"]:checked')?.value || 'own';
  }

  function renderApiMode() {
    const allow = !!(S.user && S.user.allowBuiltin);
    const pill = $('#ucBuiltinPill');
    const radio = pill.querySelector('input');
    const hint = $('#ucBuiltinHint');
    radio.disabled = !allow;
    pill.style.opacity = allow ? '' : '.5';
    if (!S.user) hint.textContent = '';
    else if (!allow) hint.textContent = '你的账号还没开通内置 API 权限（找管理员在后台开通），只能用自己填的 API Key。';
    else hint.textContent = '已开通内置 API：不用填 Key，AI 玩家统一走内置 API。';
    if (!allow && apiMode() === 'builtin') {
      const own = document.querySelector('input[name="ucApiMode"][value="own"]');
      if (own) own.checked = true;
    }
    $('#ucOwnApiFields').classList.toggle('hidden', apiMode() === 'builtin');
  }

  function loadHomeSettings() {
    const total = Number(DQ.store.get('uc_total', '4')) || 4;
    S.home.total = Math.min(8, Math.max(4, total));
    let spy = Number(DQ.store.get('uc_spy', '1')) || 1;
    S.home.spy = Math.min(maxSpies(S.home.total), Math.max(1, spy));
    $('#ucBaseUrl').value = DQ.store.get('uc_base', '');
    const remembered = DQ.store.get('uc_key', '');
    if (remembered) $('#ucApiKey').value = remembered;
    $('#ucRemember').checked = !!remembered;
  }

  function renderHomePills() {
    const total = S.home.total;
    $('#ucTotalPills').innerHTML = chipListHtml([4, 5, 6, 7, 8], { name: 'uc_total', sel: total });
    const spyMax = maxSpies(total);
    S.home.spy = Math.min(Math.max(1, S.home.spy), spyMax);
    const spyOpts = [];
    for (let i = 1; i <= spyMax; i += 1) spyOpts.push(i);
    $('#ucSpyPills').innerHTML = chipListHtml(spyOpts, { name: 'uc_spy', sel: S.home.spy });
    $('#ucSpyHint').textContent = `${total} 人局最多 ${spyMax} 个卧底（卧底必须比平民少）。`;
    $$('#ucTotalPills input').forEach((el) => el.addEventListener('change', () => {
      S.home.total = Number(el.value);
      DQ.store.set('uc_total', String(S.home.total));
      renderHomePills();
    }));
    $$('#ucSpyPills input').forEach((el) => el.addEventListener('change', () => {
      S.home.spy = Number(el.value);
      DQ.store.set('uc_spy', String(S.home.spy));
      renderHomePills();
    }));
  }

  async function createRoom() {
    const btn = $('#ucCreateBtn');
    const useBuiltin = apiMode() === 'builtin';
    const api = { useBuiltin };
    if (!useBuiltin) {
      api.baseUrl = $('#ucBaseUrl').value.trim();
      api.apiKey = $('#ucApiKey').value.trim();
      if (!api.baseUrl) return DQ.toast('请填写 API Base URL');
      if (!api.apiKey) return DQ.toast('请填写自己的 API Key');
      DQ.store.set('uc_base', api.baseUrl);
      if ($('#ucRemember').checked) DQ.store.set('uc_key', api.apiKey);
      else DQ.store.set('uc_key', '');
    } else {
      DQ.store.set('uc_base', $('#ucBaseUrl').value.trim());
      if ($('#ucRemember').checked) DQ.store.set('uc_key', $('#ucApiKey').value.trim());
      else DQ.store.set('uc_key', '');
    }
    btn.disabled = true;
    try {
      const d = await DQ.api('/api/uc/rooms', {
        method: 'POST',
        body: {
          totalPlayers: S.home.total,
          undercoverCount: S.home.spy,
          spectate: $('#ucSpectate').checked,
          api,
        },
      });
      enterRoom(d.room);
      DQ.toast('房间已创建，把邀请码发给朋友吧');
    } catch (e) {
      DQ.toast(e.message, 4200);
    } finally {
      btn.disabled = false;
    }
  }

  async function joinRoom() {
    const code = $('#ucJoinCode').value.trim().toUpperCase();
    if (!code) return DQ.toast('请输入邀请码');
    const btn = $('#ucJoinBtn');
    btn.disabled = true;
    try {
      const d = await DQ.api('/api/uc/rooms/join', { method: 'POST', body: { code } });
      enterRoom(d.room);
      $('#ucJoinCode').value = '';
      DQ.toast('已加入房间');
    } catch (e) {
      DQ.toast(e.message, 4200);
    } finally {
      btn.disabled = false;
    }
  }

  /* ============================== 房间连接 ============================== */

  function enterRoom(room) {
    S.room = room;
    S.roomId = room.id;
    S.clockOffset = (room.serverNow || Date.now()) - Date.now();
    S.editingAi = null;
    S.feedSig = '';
    S.feedDone = 0;
    S.resultSig = '';
    resetAiForm();
    clearFeed();
    showOnly('room');
    connectSSE();
    renderRoom(room);
  }

  function connectSSE() {
    if (S.es) { try { S.es.close(); } catch {} S.es = null; }
    const es = new EventSource(`/api/uc/rooms/${encodeURIComponent(S.roomId)}/events?token=${encodeURIComponent(DQ.token())}`);
    S.es = es;
    es.addEventListener('snapshot', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data && data.room) onRoom(data.room);
      } catch {}
    });
    es.onerror = () => { /* 浏览器自动重连 */ };
  }

  function onRoom(room) {
    if (!S.room || room.id !== S.roomId) return;
    S.clockOffset = (room.serverNow || Date.now()) - Date.now();
    S.room = room;
    renderRoom(room);
  }

  function exitRoom() {
    if (S.es) { try { S.es.close(); } catch {} S.es = null; }
    S.room = null;
    S.roomId = '';
    S.editingAi = null;
    clearFeed();
    showOnly('home');
    refreshMine();
  }

  async function doLeave() {
    const id = S.roomId;
    try { if (id) await DQ.api(`/api/uc/rooms/${id}/leave`, { method: 'POST' }); } catch {}
    exitRoom();
    DQ.toast('已离开房间');
  }

  async function refreshMine() {
    try {
      const d = await DQ.api('/api/uc/mine');
      S.resumeRoom = d.room || null;
      $('#resumeBox').classList.toggle('hidden', !S.resumeRoom);
      if (S.resumeRoom) $('#resumeCode').textContent = S.resumeRoom.code;
    } catch {
      S.resumeRoom = null;
      $('#resumeBox').classList.add('hidden');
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

  /* ============================== 房间渲染 ============================== */

  function renderRoom(room) {
    $('#ucCode').textContent = room.code;
    $('#ucApiMeta').textContent = room.api.useBuiltin ? 'API：内置 API' : 'API：房主自备';
    $('#ucInviteBox').classList.toggle('hidden', room.status !== 'waiting');
    $('#ucClosedPanel').classList.toggle('hidden', room.status !== 'closed');
    if (room.status === 'closed') {
      $('#ucWaiting').classList.add('hidden');
      $('#ucGame').classList.add('hidden');
      $('#ucClosedReason').textContent = room.closeReason || '房间已关闭';
      return;
    }
    if (room.status === 'waiting') {
      $('#ucWaiting').classList.remove('hidden');
      $('#ucGame').classList.add('hidden');
      clearFeed();
      renderWaiting(room);
    } else {
      $('#ucWaiting').classList.add('hidden');
      $('#ucGame').classList.remove('hidden');
      renderGame(room);
    }
  }

  /* ---------------- 等待阶段 ---------------- */

  function renderWaiting(room) {
    const total = room.totalPlayers;
    const seats = room.seats || [];
    const isHost = room.isHost;
    $('#ucSeatCount').textContent = `（${seats.length} / ${total} 人）`;
    if (room.spectate) {
      $('#ucWaitTip').textContent = '观战模式：你不参与游戏，全部席位由 AI 玩家补齐后点开始，AI 们自己发言、自己投票。';
    } else if (isHost) {
      $('#ucWaitTip').textContent = '你是 1 号玩家。把邀请码发给朋友加入，缺的席位可以自己添加 AI 玩家补齐；席位满员后点开始。';
    } else {
      $('#ucWaitTip').textContent = '等房主把 AI 玩家补齐后开始游戏。你可以先把想好的发言风格告诉房主。';
    }

    const parts = [];
    seats.forEach((p) => {
      const kindTag = p.kind === 'ai' ? '<span class="uc-tag ai">AI</span>' : '<span class="uc-tag human">真人</span>';
      const hostTag = p.isHost ? '<span class="uc-tag host">房主</span>' : '';
      const youTag = p.isYou ? '<span class="uc-tag you">你</span>' : '';
      const sub = p.kind === 'ai'
        ? `${esc(p.model || '')} · ${DEPTH_SHORT[p.depth] || '不思考'}${p.prompt ? ' · 已设人设' : ''}`
        : (p.isHost ? '房主' : '人类玩家');
      const ops = (isHost && p.kind === 'ai')
        ? `<div class="uc-seat-ops"><button class="btn btn-ghost btn-small" data-ai-edit="${p.id}">编辑</button><button class="btn btn-danger btn-small" data-ai-del="${p.id}">移除</button></div>`
        : '';
      parts.push(`<div class="uc-seat">
        <span class="uc-avatar" style="background:${p.color}">${p.num}</span>
        <div class="uc-seat-info">
          <div class="uc-seat-name">${esc(p.name)} ${kindTag}${hostTag}${youTag}</div>
          <div class="uc-seat-sub">${sub}</div>
        </div>
        ${ops}
      </div>`);
    });
    for (let n = seats.length + 1; n <= total; n += 1) {
      parts.push(`<div class="uc-seat empty">
        <span class="uc-avatar" style="background:#c9bda8">${n}</span>
        <div class="uc-seat-info"><div class="uc-seat-name muted">${n}号 · 空位</div><div class="uc-seat-sub">等真人加入，或由房主添加 AI</div></div>
      </div>`);
    }
    $('#ucSeats').innerHTML = parts.join('');

    // 房主设置面板
    $('#ucHostPanel').classList.toggle('hidden', !isHost);
    if (isHost) renderHostPanel(room);
    // 添加 AI 面板
    const canAddAi = isHost && seats.length < total;
    $('#ucAiPanel').classList.toggle('hidden', !canAddAi);
    if (canAddAi) {
      const models = room.api.models || [];
      $('#ucModels').innerHTML = models.slice(0, 400).map((m) => `<option value="${esc(m)}"></option>`).join('');
      prefillAiForm(room);
      const hint = $('#ucAiFormHint');
      hint.textContent = `还可以加 ${total - seats.length} 个 AI 玩家`;
    }

    // 开始按钮
    const startBtn = $('#ucStartBtn');
    const startHint = $('#ucStartHint');
    if (isHost) {
      startBtn.classList.remove('hidden');
      startBtn.disabled = !room.canStart;
      if (room.canStart) {
        startHint.textContent = '席位已满，点开始：系统会让大模型现场出一对相近的词。';
      } else {
        startHint.textContent = `还差 ${total - seats.length} 名玩家：等真人加入，或在下面添加 AI 玩家补齐。`;
      }
    } else {
      startBtn.classList.add('hidden');
      startHint.textContent = room.canStart ? '席位已满，等房主点开始…' : `等房主补满席位（还差 ${total - seats.length} 人）…`;
    }
  }

  function renderHostPanel(room) {
    const cur = room.current;
    const totalBox = $('#ucRoomTotalPills');
    const sig = `${room.totalPlayers}:${cur}:${room.undercoverCount}`;
    if (totalBox.dataset.sig !== sig) {
      totalBox.dataset.sig = sig;
      totalBox.innerHTML = chipListHtml([4, 5, 6, 7, 8], { name: 'uc_rtotal', sel: room.totalPlayers });
      $$('input', totalBox).forEach((el) => {
        el.disabled = Number(el.value) < cur;
        el.addEventListener('change', () => patchSettings({ totalPlayers: Number(el.value) }));
      });
      const spyMax = maxSpies(room.totalPlayers);
      const spyBox = $('#ucRoomSpyPills');
      spyBox.innerHTML = chipListHtml(Array.from({ length: spyMax }, (_, i) => i + 1), { name: 'uc_rspy', sel: room.undercoverCount });
      $$('input', spyBox).forEach((el) => el.addEventListener('change', () => patchSettings({ undercoverCount: Number(el.value) })));
    }
    const hc = $('#ucHostUndercover');
    const can = !!room.canHostUndercover;
    hc.disabled = !can;
    hc.checked = !!room.hostUndercover;
    $('#ucHostUndercoverRow').style.opacity = can ? '' : '.55';
    $('#ucHostHint').textContent = can
      ? '现在只有你 1 个真人玩家，可以把自己设为卧底（你会知道自己是卧底）；一旦有第 2 个真人加入，这个选项会自动失效。'
      : (room.spectate ? '观战模式下你不参与游戏，不能当卧底。' : '房间里有 2 个以上真人玩家，不能指定房主当卧底，卧底由系统随机分配。');
  }

  async function patchSettings(body) {
    try {
      const d = await DQ.api(`/api/uc/rooms/${S.roomId}/settings`, { method: 'PATCH', body });
      onRoom(d.room);
    } catch (e) {
      DQ.toast(e.message, 3600);
      renderRoom(S.room);
    }
  }

  /* ---------------- AI 表单 ---------------- */

  function resetAiForm() {
    S.editingAi = null;
    const def = S.room?.nextAi || {};
    S.aiDefName = def.name || '';
    S.aiDefModel = def.model || '';
    $('#ucAiName').value = S.aiDefName;
    $('#ucAiModel').value = S.aiDefModel;
    $('#ucAiPrompt').value = '';
    setPill('uc_ai_depth', 'off');
    $('#ucAiFormTitle').textContent = '加入 AI 玩家';
    $('#ucAiSaveBtn').textContent = '加入 AI 玩家';
    $('#ucAiCancelBtn').classList.add('hidden');
  }

  function prefillAiForm(room) {
    if (S.editingAi) return;
    const def = room.nextAi || {};
    const nameEl = $('#ucAiName');
    const modelEl = $('#ucAiModel');
    if (!nameEl.value || nameEl.value === S.aiDefName) { nameEl.value = def.name || ''; S.aiDefName = def.name || ''; }
    if (!modelEl.value || modelEl.value === S.aiDefModel) { modelEl.value = def.model || ''; S.aiDefModel = def.model || ''; }
  }

  function editAi(aiId) {
    const ai = (S.room?.ais || []).find((a) => a.id === aiId);
    if (!ai) return;
    S.editingAi = aiId;
    $('#ucAiName').value = ai.name || '';
    $('#ucAiModel').value = ai.model || '';
    $('#ucAiPrompt').value = ai.prompt || '';
    setPill('uc_ai_depth', ai.depth || 'off');
    $('#ucAiFormTitle').textContent = `编辑 AI 玩家：${ai.name}`;
    $('#ucAiSaveBtn').textContent = '保存修改';
    $('#ucAiCancelBtn').classList.remove('hidden');
    $('#ucAiPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function saveAi() {
    const btn = $('#ucAiSaveBtn');
    const payload = {
      name: $('#ucAiName').value.trim(),
      model: $('#ucAiModel').value.trim(),
      depth: getPill('uc_ai_depth', 'off'),
      prompt: $('#ucAiPrompt').value.trim(),
    };
    if (!payload.model) return DQ.toast('请填一个模型名（比如 qwen-plus）');
    btn.disabled = true;
    try {
      let d;
      if (S.editingAi) {
        d = await DQ.api(`/api/uc/rooms/${S.roomId}/ai/${S.editingAi}`, { method: 'PATCH', body: payload });
        DQ.toast('AI 玩家已更新');
      } else {
        d = await DQ.api(`/api/uc/rooms/${S.roomId}/ai`, { method: 'POST', body: payload });
        DQ.toast('已添加 AI 玩家');
      }
      resetAiForm();
      onRoom(d.room);
    } catch (e) {
      DQ.toast(e.message, 3800);
    } finally {
      btn.disabled = false;
    }
  }

  async function deleteAi(aiId) {
    try {
      const d = await DQ.api(`/api/uc/rooms/${S.roomId}/ai/${aiId}`, { method: 'DELETE' });
      if (S.editingAi === aiId) resetAiForm();
      onRoom(d.room);
    } catch (e) {
      DQ.toast(e.message, 3600);
    }
  }

  async function startGame() {
    const btn = $('#ucStartBtn');
    btn.disabled = true;
    try {
      const d = await DQ.api(`/api/uc/rooms/${S.roomId}/start`, { method: 'POST' });
      onRoom(d.room);
    } catch (e) {
      DQ.toast(e.message, 3800);
      btn.disabled = false;
    }
  }

  /* ---------------- 对局阶段 ---------------- */

  function clearFeed() {
    S.feedSig = '';
    S.feedDone = 0;
    S.typeQueue = [];
    if (S.typeTimer) { clearInterval(S.typeTimer); S.typeTimer = null; }
    const feed = $('#ucFeed');
    if (feed) feed.innerHTML = '';
  }

  function nameOf(g, n) {
    const p = (g.players || []).find((x) => x.num === n);
    return p ? `${n}号「${p.name}」` : `${n}号`;
  }

  function statusTextFor(g) {
    if (g.phase === 'generating') return '系统正在让大模型现场出一对相近的词…';
    if (g.phase === 'speaking') {
      return g.thinking ? `第 ${g.round} 轮发言 · ${nameOf(g, g.thinking.num)} 正在组织语言…` : `第 ${g.round} 轮发言`;
    }
    if (g.phase === 'voting' || g.phase === 'voting-who') return g.thinking ? `投票中 · ${nameOf(g, g.thinking.num)} 正在投票…` : '全员投票中…';
    if (g.phase === 'done' || g.result) {
      if (!g.result) return '游戏结束';
      return g.result.winner === 'civilian' ? '平民获胜 🎉' : g.result.winner === 'undercover' ? '卧底获胜 🕵️' : '游戏结束';
    }
    return '';
  }

  function phaseLabel(kind) {
    if (kind === 'speak') return '发言';
    if (kind === 'who') return '投票';
    return '';
  }

  function renderGame(room) {
    const g = room.game;
    if (!g) return;
    const myNum = g.youNum;
    const myPlayer = myNum ? g.players.find((p) => p.num === myNum) : null;

    // 1. 词卡
    const wc = $('#ucWordCard');
    if (g.youWord && myNum) {
      wc.classList.remove('hidden');
      $('#ucWord').textContent = g.youWord;
      if (g.youRole === 'undercover') $('#ucWordNote').textContent = '房主已把你设为卧底，小心别露馅！';
      else if (g.youRole === 'civilian') $('#ucWordNote').textContent = '你的身份是平民，找出藏在人群里的卧底。';
      else $('#ucWordNote').textContent = '每个人只知道自己拿到的词；卧底拿到的词和大家略有不同，没人知道自己是不是卧底。';
    } else {
      wc.classList.add('hidden');
    }

    // 2. 状态栏
    $('#ucStatusText').textContent = statusTextFor(g);

    // 3. 玩家筹码
    const activeNum = g.thinking?.num || null;
    $('#ucGamePlayers').innerHTML = g.players.map((p) => {
      const cls = ['uc-chip'];
      if (!p.alive) cls.push('out');
      if (p.num === activeNum) cls.push('active');
      if (p.isYou) cls.push('you');
      let roleTag = '';
      if (p.role) roleTag = `<span class="uc-mini role ${p.role}">${p.role === 'undercover' ? '卧底' : '平民'}</span>`;
      else if (!p.alive) roleTag = '<span class="uc-mini">已出局</span>';
      return `<span class="${cls.join(' ')}">
        <span class="uc-dot" style="background:${p.color}">${p.num}</span>
        <span class="uc-chip-name">${esc(p.name)}</span>
        ${p.kind === 'ai' ? '<span class="uc-mini ai">AI</span>' : '<span class="uc-mini human">真人</span>'}
        ${p.isYou ? '<span class="uc-mini you">你</span>' : ''}
        ${p.isHost ? '<span class="uc-mini host">房主</span>' : ''}
        ${roleTag}
      </span>`;
    }).join('');

    // 3.5 管理员强制出局面板
    const ap = $('#ucAdminPanel');
    if (ap) {
      const showAdmin = !!room.isAdmin && !g.result && room.status === 'playing';
      ap.classList.toggle('hidden', !showAdmin);
      if (showAdmin) {
        const alive = g.players.filter((p) => p.alive);
        const sig = alive.map((p) => p.num).join(',');
        if (ap.dataset.sig !== sig) {
          ap.dataset.sig = sig;
          $('#ucAdminBtns').innerHTML = alive.map((p) => `<button class="btn btn-danger btn-small uc-vote-btn" data-force="${p.num}"><span class="uc-dot" style="background:${p.color}">${p.num}</span> ${esc(p.name)}</button>`).join('');
        }
      }
    }

    // 4. 发言 / 事件流（增量 + 打字机）
    appendFeed(room, g);

    // 5. 操作区
    renderAction(room, g, myNum, myPlayer);

    // 6. 结算
    renderResult(room, g);
  }

  function appendFeed(room, g) {
    const feed = $('#ucFeed');
    const sig = `${room.id}:${g.startedAt || 0}`;
    if (S.feedSig !== sig) {
      S.lastActKey = '';
      S.feedSig = sig;
      S.feedDone = 0;
      S.typeQueue = [];
      if (S.typeTimer) { clearInterval(S.typeTimer); S.typeTimer = null; }
      feed.innerHTML = '';
    }
    const items = g.feed || [];
    if (S.feedDone >= items.length) return;
    const colorOf = (n) => {
      const p = (g.players || []).find((x) => x.num === n);
      return p ? p.color : '#9c8a6c';
    };
    const nameOfNum = (n) => {
      const p = (g.players || []).find((x) => x.num === n);
      return p ? p.name : '';
    };
    for (let i = S.feedDone; i < items.length; i += 1) {
      const f = items[i];
      const el = document.createElement('div');
      if (f.type === 'speech') {
        el.className = 'uc-feed-msg';
        el.innerHTML = `<span class="uc-dot" style="background:${colorOf(f.num)}">${f.num}</span>
          <div class="uc-msg-main"><div class="uc-msg-head"><b>${f.num}号 ${esc(nameOfNum(f.num))}</b><span class="uc-msg-round">第${f.round}轮</span></div>
          <div class="uc-msg-text"></div></div>`;
        const textEl = el.querySelector('.uc-msg-text');
        S.typeQueue.push({ el: textEl, full: String(f.text || '') });
      } else if (f.type === 'vote') {
        el.className = 'uc-feed-vote';
        el.textContent = `🗳 ${f.text || ''}`;
      } else {
        el.className = 'uc-feed-sys';
        el.textContent = f.text || '';
      }
      feed.appendChild(el);
    }
    S.feedDone = items.length;
    startTypewriter();
    feed.scrollTop = feed.scrollHeight;
  }

  function startTypewriter() {
    if (S.typeTimer) return;
    const step = () => {
      if (!S.typeQueue.length) { clearInterval(S.typeTimer); S.typeTimer = null; return; }
      const job = S.typeQueue[0];
      const el = job.el;
      if (!el || !el.isConnected) { S.typeQueue.shift(); return; }
      job.shown = Math.min(job.full.length, (job.shown || 0) + 1);
      el.textContent = job.full.slice(0, job.shown) + (job.shown < job.full.length ? '▍' : '');
      if (job.shown >= job.full.length) S.typeQueue.shift();
      const feed = $('#ucFeed');
      if (feed && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 90) feed.scrollTop = feed.scrollHeight;
    };
    // 队列里已显示完的空文本
    while (S.typeQueue.length && !S.typeQueue[0].full) {
      const j = S.typeQueue.shift();
      if (j.el) j.el.textContent = '';
    }
    if (!S.typeQueue.length) return;
    S.typeTimer = setInterval(step, 38);
  }

  function renderAction(room, g, myNum, myPlayer) {
    const action = $('#ucAction');
    const speakBox = $('#ucSpeakBox');
    const whoBox = $('#ucWhoBox');
    const waitNote = $('#ucWaitNote');
    const finished = !!g.result || g.phase === 'done' || room.status === 'finished';

    if (finished) {
      action.classList.add('hidden');
      S.busy = false;
      return;
    }
    const think = g.thinking;
    if (!think) {
      action.classList.add('hidden');
      S.busy = false;
      return;
    }
    action.classList.remove('hidden');
    const mine = myNum && think.num === myNum && myPlayer && myPlayer.alive && !S.busy;
    const actKey = mine ? `${g.round}:${think.kind}:${think.num}:${think.startedAt || 0}:${g.votes?.who ? Object.keys(g.votes.who || {}).length : 0}` : '';
    if (mine && S.lastActKey !== actKey) {
      S.lastActKey = actKey;
      setTimeout(() => { const el = $('#ucAction'); if (el && !el.classList.contains('hidden')) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 40);
    }
    if (!mine) S.lastActKey = '';
    speakBox.classList.toggle('hidden', !(mine && think.kind === 'speak'));
    whoBox.classList.toggle('hidden', !(mine && think.kind === 'who'));
    waitNote.classList.toggle('hidden', mine);

    if (mine && think.kind === 'who') {
      const others = g.players.filter((p) => p.alive && p.num !== myNum);
      $('#ucWhoTip').textContent = g.mustVote
        ? '这一轮必须投一个还在场的人（不能投自己）：'
        : '投出你怀疑的卧底；没把握就点弃票（不能投自己）：';
      $('#ucWhoBtns').innerHTML = others.map((p) => `<button class="btn btn-ghost btn-small uc-vote-btn" data-who="${p.num}"><span class="uc-dot" style="background:${p.color}">${p.num}</span> ${esc(p.name)}</button>`).join('');
      $('#ucAbstainBtn').classList.toggle('hidden', !!g.mustVote);
    }
    if (!mine) {
      if (!myNum) {
        waitNote.textContent = `你在观战：${nameOf(g, think.num)} ${phaseLabel(think.kind)}中…`;
      } else if (myPlayer && !myPlayer.alive) {
        waitNote.textContent = `你已出局，正在旁观：${nameOf(g, think.num)} ${phaseLabel(think.kind)}中…`;
      } else if (think.kind === 'speak') {
        waitNote.textContent = `等待 ${nameOf(g, think.num)} 发言…`;
      } else {
        waitNote.textContent = `等待 ${nameOf(g, think.num)} 投票…`;
      }
    } else {
      // 轮到自己时清空上一次输入残留的 busy 标志
      S.busy = false;
    }
  }

  function sendSpeech() {
    if (S.busy) return;
    const text = $('#ucSpeakInput').value.trim();
    if (!text) return DQ.toast('说点什么再发送');
    S.busy = true;
    DQ.api(`/api/uc/rooms/${S.roomId}/speech`, { method: 'POST', body: { text } }).then(() => {
      $('#ucSpeakInput').value = '';
      $('#ucAction').classList.add('hidden');
    }).catch((e) => {
      S.busy = false;
      DQ.toast(e.message, 3000);
    });
  }

  function sendVote(stage, value) {
    if (S.busy) return;
    S.busy = true;
    DQ.api(`/api/uc/rooms/${S.roomId}/vote`, { method: 'POST', body: { stage, value } }).then(() => {
      $('#ucAction').classList.add('hidden');
    }).catch((e) => {
      S.busy = false;
      DQ.toast(e.message, 3000);
    });
  }

  function renderResult(room, g) {
    const box = $('#ucResult');
    if (!g.result) {
      box.classList.add('hidden');
      box.innerHTML = '';
      S.resultSig = '';
      return;
    }
    const sig = `${room.id}:${g.startedAt}:${g.result.winner}`;
    if (S.resultSig === sig) return;
    S.resultSig = sig;
    box.classList.remove('hidden');
    const win = g.result.winner;
    const title = win === 'civilian' ? '平民获胜 🎉' : win === 'undercover' ? '卧底获胜 🕵️' : '游戏结束';
    const pair = g.wordPair || {};
    const rows = (g.players || []).map((p) => `<div class="uc-result-row">
        <span class="uc-dot" style="background:${p.color}">${p.num}</span>
        <b>${p.num}号 ${esc(p.name)}</b>
        <span class="uc-mini ${p.kind === 'ai' ? 'ai' : 'human'}">${p.kind === 'ai' ? 'AI' : '真人'}</span>
        ${p.isYou ? '<span class="uc-mini you">你</span>' : ''}
        <span class="uc-role ${p.role}">${p.role === 'undercover' ? '卧底' : '平民'}</span>
        <span class="uc-word-small">词「${esc(p.word || '')}」</span>
        ${p.alive ? '' : '<span class="uc-mini">已出局</span>'}
      </div>`).join('');
    setTimeout(() => { try { box.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch {} }, 80);
    box.innerHTML = `<div class="result-banner">
      <h3>${title}</h3>
      <div class="rb-meta">平民词「${esc(pair.civilian || '')}」 · 卧底词「${esc(pair.undercover || '')}」 · 共 ${g.round} 轮</div>
      <div class="uc-result-list">${rows}</div>
      <div class="rb-actions">
        ${room.isHost ? '<button class="btn btn-primary btn-small" data-uc-action="again">再来一局</button>' : '<span class="muted" style="color:#d8c5a2">等房主点「再来一局」</span>'}
        <button class="btn btn-ghost btn-small" data-uc-action="leave">离开房间</button>
      </div>
    </div>`;
  }

  async function playAgain() {
    try {
      const d = await DQ.api(`/api/uc/rooms/${S.roomId}/again`, { method: 'POST' });
      clearFeed();
      S.resultSig = '';
      resetAiForm();
      onRoom(d.room);
      DQ.toast('已回到房间，可以再来一局');
    } catch (e) {
      DQ.toast(e.message, 3600);
    }
  }

  /* ============================== 定时刷新（倒计时） ============================== */

  function tick() {
    const room = S.room;
    if (!room || !room.game) return;
    const g = room.game;
    const think = g.thinking;
    const now = Date.now() + S.clockOffset;
    if (think && think.deadline) {
      const left = Math.max(0, Math.ceil((think.deadline - now) / 1000));
      const suffix = left > 0 ? `（${left} 秒）` : '（时间到…）';
      if (!g.result) $('#ucStatusText').textContent = statusTextFor(g) + (think.kind === 'speak' && left > 0 ? '' : '') + ' ' + suffix;
      if (!$('#ucSpeakBox').classList.contains('hidden')) $('#ucSpeakTimer').textContent = String(left);
      if (!$('#ucWhoBox').classList.contains('hidden')) $('#ucWhoTimer').textContent = String(left);
    }
  }

  /* ============================== 事件绑定 / 初始化 ============================== */

  function bind() {
    $('#ucCreateBtn').onclick = createRoom;
    $('#ucJoinBtn').onclick = joinRoom;
    $('#ucJoinCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom(); });
    $('#resumeBtn').onclick = () => { if (S.resumeRoom) enterRoom(S.resumeRoom); };
    $$('input[name="ucApiMode"]').forEach((r) => r.addEventListener('change', renderApiMode));
    $('#ucCopy').onclick = copyInvite;
    $('#ucLeave').onclick = doLeave;
    $('#ucBackHome').onclick = () => exitRoom();
    $('#ucAiSaveBtn').onclick = saveAi;
    $('#ucAiCancelBtn').onclick = resetAiForm;
    $('#ucStartBtn').onclick = startGame;
    $('#ucSpeakSend').onclick = sendSpeech;
    $('#ucSpeakInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) sendSpeech();
    });
    $('#ucAbstainBtn').onclick = () => { DQ.toast('你选择了弃票'); sendVote('who', 0); };
    $('#ucHostUndercover').addEventListener('change', (e) => patchSettings({ hostUndercover: e.target.checked }));

    $('#ucAdminBtns').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-force]');
      if (!btn) return;
      const n = Number(btn.dataset.force);
      const p = S.room?.game?.players?.find((x) => x.num === n);
      if (!p) return;
      if (!window.confirm(`确定强制让 ${n}号「${p.name}」出局？\n系统会按普通“被投票出局”显示，不公示是管理员操作。`)) return;
      try {
        const d = await DQ.api(`/api/uc/rooms/${S.roomId}/force-kick`, { method: 'POST', body: { num: n } });
        onRoom(d.room);
        DQ.toast(`已强制 ${n}号「${p.name}」出局`);
      } catch (err) {
        DQ.toast(err.message, 3600);
      }
    });

    $('#ucWhoBtns').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-who]');
      if (!btn) return;
      const n = Number(btn.dataset.who);
      const p = S.room?.game?.players?.find((x) => x.num === n);
      DQ.toast(`你投给了 ${n}号「${p ? p.name : ''}」`);
      sendVote('who', n);
    });

    $('#ucSeats').addEventListener('click', (e) => {
      const edit = e.target.closest('[data-ai-edit]');
      if (edit) { editAi(edit.dataset.aiEdit); return; }
      const del = e.target.closest('[data-ai-del]');
      if (del) { deleteAi(del.dataset.aiDel); }
    });

    $('#ucResult').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-uc-action]');
      if (!btn) return;
      if (btn.dataset.ucAction === 'again') playAgain();
      if (btn.dataset.ucAction === 'leave') doLeave();
    });

    $('#ucAiDepth').innerHTML = depthPillsHtml('uc_ai_depth', 'off');
  }

  async function init() {
    bind();
    renderUserChip();
    loadHomeSettings();
    renderHomePills();
    setInterval(tick, 250);
    try {
      S.user = await DQ.refreshMe();
    } catch { S.user = null; }
    renderUserChip();
    renderApiMode();
    if (!S.user) {
      showOnly('gate');
      return;
    }
    const params = new URLSearchParams(location.search);
    const code = params.get('code');
    if (code) $('#ucJoinCode').value = code.toUpperCase();
    showOnly('home');
    await refreshMine();
    // 如果 URL 带了 code 且当前没有房间，直接把 code 留在输入框里等人点加入
  }

  init();
})();