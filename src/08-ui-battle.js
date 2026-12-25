/* ============================================================
 * 言值擂台 · 擂台界面与回放
 * ============================================================ */

let battleAutoFollow = true;
let battleFollowRaf = 0;
let battleUserScrollUntil = 0;
let battleClockTimer = null;
let battleClockCtx = null;
let battleClockStart = 0;
let battleAnimationSeq = 0;

const PHASE_LABEL = { opening: '立论', round: '交锋', closing: '结辩', judge: '宣判', done: '定局' };
const PHASE_TRACK = [
  { key: 'opening', label: '立论', en: 'OPENING' },
  { key: 'round', label: '交锋', en: 'CROSSFIRE' },
  { key: 'closing', label: '结辩', en: 'CLOSING' },
  { key: 'judge', label: '宣判', en: 'VERDICT' },
];

function getActiveCtx() {
  return state.liveCtx || state.replayCtx;
}

function stopBattleClock() {
  if (battleClockTimer) clearInterval(battleClockTimer);
  battleClockTimer = null;
  battleClockCtx = null;
}

function startBattleClock(ctx) {
  stopBattleClock();
  battleClockCtx = ctx;
  battleClockStart = Date.now();
  ctx._uiStartedAt = battleClockStart;
  const timeEl = $('#statTime');
  if (timeEl) timeEl.textContent = '00:00';
  battleClockTimer = setInterval(() => {
    if (state.view !== 'battle' || getActiveCtx() !== ctx) return;
    if (timeEl) timeEl.textContent = formatDuration(Date.now() - battleClockStart);
  }, 1000);
}

function updateFollowButton() {
  const btn = $('#followLiveBtn');
  if (!btn) return;
  btn.hidden = !(state.view === 'battle' && !battleAutoFollow && !!getActiveCtx());
}

function requestBattleFollow(force = false) {
  if (!force && !battleAutoFollow) return;
  if (force) battleAutoFollow = true;
  if (battleFollowRaf) return;
  battleFollowRaf = requestAnimationFrame(() => {
    battleFollowRaf = 0;
    if (state.view !== 'battle' || !battleAutoFollow) return;
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' });
  });
}

function jumpToLive(immediate = false) {
  battleAutoFollow = true;
  battleUserScrollUntil = 0;
  updateFollowButton();
  const behavior = immediate || prefersReducedMotion() ? 'auto' : 'smooth';
  window.scrollTo({ top: document.documentElement.scrollHeight, behavior });
}

function refreshBattleStats(ctx) {
  if (!ctx) return;
  const speeches = ctx.timeline.filter((x) => x.type === 'speech');
  const chars = sum(speeches, (x) => x.chars || 0);
  const calls = ctx.stats ? ctx.stats.apiCalls : 0;
  const callsEl = $('#statCalls');
  const charsEl = $('#statChars');
  if (callsEl) callsEl.textContent = String(calls);
  if (charsEl) charsEl.textContent = formatNumber(chars);
  const sub = $('#liveSub');
  if (sub) {
    sub.textContent = speeches.length ? `实录 · ${speeches.length} 段 · ${chars} 字` : '等待开场';
  }
}

function renderPhaseTrack(ctx, phase) {
  const track = $('#phaseTrack');
  if (!track) return;
  const order = ['opening', 'round', 'closing', 'judge'];
  const activeIndex = phase === 'done' ? order.length : order.indexOf(phase);
  track.innerHTML = PHASE_TRACK.map((item, i) => {
    const done = phase === 'done' || i < activeIndex;
    const active = phase !== 'done' && i === activeIndex;
    return `<div class="phase-step${done ? ' done' : ''}${active ? ' active' : ''}"><span>${item.label}</span><small>${item.en}</small></div>`;
  }).join('');
}

function renderPips(ctx, phase, round) {
  const wrap = $('#stagePips');
  if (!wrap) return;
  const total = ctx._pipsTotal || getMaxRoundsForConfig(ctx.config) || 3;
  const played = phase === 'opening' ? 0 : Math.min(ctx.config.roundsPlayed || 0, total);
  let html = '';
  for (let i = 1; i <= total; i++) {
    let cls = 'pip';
    if (phase === 'opening') cls += '';
    else if (phase === 'round') cls += i < round ? ' done' : i === round ? ' active' : '';
    else if (phase === 'closing' || phase === 'judge' || phase === 'done') cls += i <= played ? ' done' : '';
    html += `<span class="${cls}"></span>`;
  }
  wrap.innerHTML = html;
  wrap.setAttribute('aria-label', total ? `共 ${total} 回合，已进行 ${played} 回合` : '回合进度');
}

function battleSetStage(ctx, info) {
  const phase = info.phase;
  const total = info.totalRounds || getMaxRoundsForConfig(ctx.config);
  ctx._pipsTotal = total;
  ctx._stage = { phase, round: info.round || 0, totalRounds: total };
  const phaseEl = $('#stagePhase');
  const roundEl = $('#stageRound');
  const subEl = $('#stageSub');
  if (phaseEl) phaseEl.textContent = PHASE_LABEL[phase] || '立论';
  if (roundEl) {
    if (phase === 'opening') roundEl.textContent = 'OPENING · 开场';
    else if (phase === 'round') roundEl.textContent = `ROUND ${String(info.round).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
    else if (phase === 'closing') roundEl.textContent = 'CLOSING · 定音';
    else if (phase === 'judge') roundEl.textContent = 'VERDICT · 落槌';
    else roundEl.textContent = 'FINAL · 定局';
  }
  if (subEl) {
    subEl.textContent = phase === 'opening' ? '两造立论' : phase === 'round' ? `第 ${info.round} 回合` : phase === 'closing' ? '收束战场' : '主审评议';
  }
  renderPhaseTrack(ctx, phase);
  renderPips(ctx, phase, info.round || 0);
  renderPipsDoneCount(ctx, phase);
}

function renderPipsDoneCount(ctx, phase) {
  if (phase === 'opening' || phase === 'round') return;
  const wrap = $('#stagePips');
  if (!wrap) return;
  const total = ctx._pipsTotal || getMaxRoundsForConfig(ctx.config) || 3;
  const played = Math.min(ctx.config.roundsPlayed || 0, total);
  const pips = wrap.querySelectorAll('.pip');
  pips.forEach((pip, idx) => {
    pip.className = 'pip' + (idx < played ? ' done' : '');
  });
}

function buildDividerHtml(info) {
  if (info.phase === 'opening') {
    return `<span>开场 · OPENING</span><strong>立论${info.firstSide ? ` · ${sideName(info.firstSide)}先声` : ''}</strong>`;
  }
  if (info.phase === 'round') {
    return `<span>ROUND ${String(info.round).padStart(2, '0')} / ${String(info.totalRounds || 3).padStart(2, '0')}</span><strong>交锋${info.firstSide ? ` · ${sideName(info.firstSide)}先手` : ''}</strong>`;
  }
  if (info.phase === 'closing') {
    return `<span>结辩 · CLOSING</span><strong>收束定音</strong>`;
  }
  return `<span>${escapeHtml(info.label || '阶段')}</span><strong>${escapeHtml(info.title || '')}</strong>`;
}

function appendFeedDivider(info) {
  const feed = $('#liveFeed');
  if (!feed) return;
  const divider = document.createElement('div');
  divider.className = 'feed-divider';
  divider.innerHTML = buildDividerHtml(info);
  feed.appendChild(divider);
  if (feed.querySelector('.speech')) requestBattleFollow();
}

function battleShowDivider(ctx, info) {
  appendFeedDivider(info);
  const sub = $('#stageSub');
  if (sub) {
    if (info.phase === 'opening') sub.textContent = `${sideName(info.firstSide || ctx.config.openingFirst)}先声`;
    else if (info.phase === 'round') sub.textContent = `第 ${info.round} 回合 · ${sideName(info.firstSide || 'red')}先手`;
    else if (info.phase === 'closing') sub.textContent = '收束战场';
  }
  requestBattleFollow();
}

function speechPhaseTag(draft) {
  if (draft.phase === 'opening') return '立论';
  if (draft.phase === 'closing') return '结辩';
  return `第${draft.round}回合`;
}

/* 逐字机：按人眼舒适阅读速度吐字，标点处稍作停顿；直播与回放共用。 */
const TYPE_BASE_MS = 70;
const TYPE_PUNCT_PAUSE = {
  '。': 280, '！': 300, '？': 300, '!': 260, '?': 260, '…': 260,
  '；': 170, ';': 140, '，': 120, ',': 90, '、': 90, '：': 120, ':': 90, '—': 170, '\n': 220,
};

function typingDelayFor(ch) {
  if (/\s/.test(ch)) return 28;
  return TYPE_BASE_MS + (TYPE_PUNCT_PAUSE[ch] || 0);
}

function createSpeechView(ctx, draft) {
  const feed = $('#liveFeed');
  const model = ctx.config.contestants[draft.side];
  const stance = sideStance(draft.side, ctx.config.redStance);
  const claim = sideClaimText(draft.side, ctx.config.redStance, ctx.config.motion);
  const article = document.createElement('article');
  article.className = `speech ${draft.side} is-live`;
  article.dataset.side = draft.side;
  article.innerHTML = `
    <header class="speech-head">
      <span class="speech-avatar">${avatarMarkup(model.family, model.id)}</span>
      <span class="speech-who"><strong>${escapeHtml(sideName(draft.side))} · ${escapeHtml(stanceShort(stance))}</strong><span class="speech-model">${escapeHtml(model.id)}</span></span>
      <span class="speech-meta"><span class="speech-tag">${escapeHtml(speechPhaseTag(draft))}</span></span>
    </header>
    <div class="speech-claim ${draft.side}"><span class="claim-tag">${escapeHtml(stanceShort(stance))}主张</span><span class="claim-text">${escapeHtml(claim)}</span></div>
    <p class="speech-text"></p>
    <footer class="speech-foot"><span class="char-live">准备开口…</span><span class="cap-flag" hidden>导播掐麦 · 已截断</span></footer>`;
  feed.appendChild(article);
  const textEl = article.querySelector('.speech-text');
  const charLive = article.querySelector('.char-live');
  const capFlag = article.querySelector('.cap-flag');
  const avatar = article.querySelector('.speech-avatar .avatar');

  let targetChars = [];
  let shown = 0;
  let streamDone = false;
  let timer = null;
  let drainWaiters = [];
  let lastMeta = {};

  function setSpeaking(on) {
    if (avatar) avatar.classList.toggle('is-speaking', !!on);
  }

  function renderTyping() {
    const shownText = targetChars.slice(0, shown).join('');
    textEl.textContent = shownText;
    const count = visibleCharCount(shownText);
    if (lastMeta.capped) {
      capFlag.hidden = false;
      charLive.textContent = count ? `落笔中 · ${count} 字 · 已满，等待收笔` : '准备开口…';
    } else {
      capFlag.hidden = true;
      charLive.textContent = count ? `落笔中 · ${count} / ${visibleCharCount(targetChars.join(''))} 字` : '准备开口…';
    }
    requestBattleFollow();
  }

  function flushDrain() {
    const list = drainWaiters;
    drainWaiters = [];
    list.forEach((fn) => fn());
  }

  function pump(delay) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (shown >= targetChars.length) {
        if (streamDone) flushDrain();
        return;
      }
      const ch = targetChars[shown];
      shown += 1;
      renderTyping();
      if (shown < targetChars.length) pump(typingDelayFor(ch));
      else if (streamDone) flushDrain();
    }, Math.max(8, delay));
  }

  function drain() {
    return new Promise((resolve, reject) => {
      const signal = ctx.abortController.signal;
      if (signal.aborted) { reject(abortError()); return; }
      if (streamDone && shown >= targetChars.length) { resolve(); return; }
      const onAbort = () => {
        if (timer) { clearTimeout(timer); timer = null; }
        reject(abortError());
      };
      signal.addEventListener('abort', onAbort, { once: true });
      drainWaiters.push(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      });
    });
  }

  const view = {
    article,
    reset() {
      if (timer) { clearTimeout(timer); timer = null; }
      drainWaiters = [];
      targetChars = [];
      shown = 0;
      streamDone = false;
      lastMeta = {};
      article.classList.remove('is-done', 'is-failed');
      article.classList.add('is-live');
      textEl.textContent = '';
      capFlag.hidden = true;
      charLive.textContent = '准备开口…';
      setSpeaking(true);
      requestBattleFollow();
    },
    update(text, meta = {}) {
      lastMeta = meta;
      targetChars = Array.from(text || '');
      if (shown > targetChars.length) shown = targetChars.length;
      if (shown < targetChars.length) {
        if (timer === null) pump(shown === 0 ? 300 : 16);
      } else {
        renderTyping();
        if (streamDone) flushDrain();
      }
    },
    setRetry(waitMs, attempt) {
      charLive.textContent = `第 ${attempt} 次重连中 · ${Math.ceil(waitMs / 1000)} 秒`;
    },
    clearRetry() {
      if (!timer) renderTyping();
    },
    async complete(entry) {
      targetChars = Array.from(entry.content || '');
      if (shown > targetChars.length) shown = targetChars.length;
      streamDone = true;
      if (shown < targetChars.length) {
        if (timer === null) pump(10);
      } else {
        flushDrain();
      }
      await drain();
      article.classList.remove('is-live', 'is-failed');
      article.classList.add('is-done');
      textEl.textContent = entry.content;
      const time = Number.isFinite(entry.durationMs) ? ` · ${formatMs(entry.durationMs)}` : '';
      charLive.textContent = `${entry.chars} 字${time}`;
      capFlag.hidden = !entry.capped;
      setSpeaking(false);
      ctx._activeSpeechView = null;
      requestBattleFollow();
    },
    fail() {
      if (timer) { clearTimeout(timer); timer = null; }
      drainWaiters = [];
      article.classList.remove('is-live');
      article.classList.add('is-failed');
      setSpeaking(false);
      charLive.textContent = '这一句没有说成';
      ctx._activeSpeechView = null;
    },
  };
  ctx._activeSpeechView = view;
  requestBattleFollow();
  return view;
}

/* 回合过场：全屏幕布提示“现在轮到谁、代表哪一方、主张什么”。 */
function showTurnBanner(ctx, info) {
  const el = $('#turnCurtain');
  if (!el) return Promise.resolve();
  const signal = ctx.abortController.signal;
  if (signal.aborted) return Promise.reject(abortError());
  const side = info.side;
  const stance = info.stance || sideStance(side, ctx.config.redStance);
  const claim = info.claim || sideClaimText(side, ctx.config.redStance, ctx.config.motion);
  const model = ctx.config.contestants[side];
  const phaseTag = info.phase === 'opening' ? '立论 · OPENING'
    : info.phase === 'closing' ? '结辩 · CLOSING'
      : `第 ${info.round} 回合 · 交锋 ROUND ${String(info.round).padStart(2, '0')}`;
  const reduced = prefersReducedMotion();
  const holdMs = info.holdMs !== undefined ? info.holdMs : 1150;
  el.className = `turn-curtain ${side}`;
  el.innerHTML = `<div class="turn-card ${side}">
      <div class="turn-kicker">${escapeHtml(phaseTag)}</div>
      <div class="turn-main">
        <span class="turn-avatar">${avatarMarkup(model.family, model.id)}</span>
        <div class="turn-copy">
          <strong class="turn-side">轮到 ${escapeHtml(sideName(side))} · ${escapeHtml(stanceShort(stance))}</strong>
          <span class="turn-model">${escapeHtml(model.id)}</span>
        </div>
      </div>
      <div class="turn-claim">${escapeHtml(stanceShort(stance))}主张 · ${escapeHtml(claim)}</div>
      <div class="turn-bar" aria-hidden="true"><i style="animation-duration:${Math.max(300, holdMs)}ms"></i></div>
    </div>`;
  el.hidden = false;
  el.setAttribute('aria-hidden', 'true');
  announce(`现在轮到${sideName(side)}，${stanceShort(stance)}，主张：${claim}`);
  void el.offsetWidth;
  el.classList.add('is-show');
  return new Promise((resolve, reject) => {
    let settled = false;
    const leave = () => {
      if (settled) return;
      settled = true;
      clearTimeout(t1);
      signal.removeEventListener('abort', onAbort);
      el.classList.remove('is-show');
      el.classList.add('is-leaving');
      const cleanup = () => {
        if (el.classList.contains('is-leaving')) {
          el.hidden = true;
          el.innerHTML = '';
          el.className = 'turn-curtain';
        }
        resolve();
      };
      if (reduced) cleanup();
      else setTimeout(cleanup, 300);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(t1);
      el.hidden = true;
      el.innerHTML = '';
      el.className = 'turn-curtain';
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    const t1 = setTimeout(leave, reduced ? 420 : holdMs);
  });
}

function battleSetActive(ctx, side) {
  const cards = { red: $('#redCard'), blue: $('#blueCard') };
  let target = side;
  if (!target && ctx._lastActiveSide) {
    // 收麦后保留上一席的“已收麦”状态，镜头不急着移开。
  }
  for (const s of ['red', 'blue']) {
    const active = target === s;
    cards[s].classList.toggle('is-active', active);
    const stateEl = $(`#${s}State`);
    if (stateEl) {
      if (active) stateEl.textContent = '发言中';
      else if (ctx._lastActiveSide === s) stateEl.textContent = '已收麦';
      else stateEl.textContent = '候场';
    }
    const av = cards[s].querySelector('.player-avatar .avatar');
    if (av) av.classList.toggle('is-speaking', active);
  }
  if (side) ctx._lastActiveSide = side;
}

function battleSetJudgeStatus(ctx, tone, label, detail) {
  const row = $('#judgeStatusTitle') ? $('#judgeStatusTitle').closest('.judge-status-row') : null;
  if (row) row.dataset.tone = tone || 'idle';
  const title = $('#judgeStatusTitle');
  const detailEl = $('#judgeStatusDetail');
  if (title) title.textContent = label || '候场';
  if (detailEl) detailEl.textContent = detail || '';
}

function paceEventTitle(entry) {
  return entry.action === 'end' ? '主审收束' : '主审示意 · 继续交锋';
}

function paceEventDetail(entry) {
  const parts = [];
  if (entry.reason) parts.push(entry.reason);
  if (entry.action === 'continue' && entry.nextFocus) parts.push(`下一轮焦点：${entry.nextFocus}`);
  if (entry.fallback) parts.push('（裁判未给出明确格式，按赛制自动继续）');
  return parts.join(' · ');
}

function appendPaceEvent(entry) {
  const feed = $('#liveFeed');
  if (!feed) return;
  const el = document.createElement('div');
  el.className = 'feed-event';
  el.innerHTML = `<span class="fe-icon" aria-hidden="true">${entry.action === 'end' ? '止' : '续'}</span><div><strong>${escapeHtml(paceEventTitle(entry))}</strong><small>${escapeHtml(paceEventDetail(entry))}</small></div>`;
  feed.appendChild(el);
  requestBattleFollow();
}

function appendReplayBanner(ctx) {
  const feed = $('#liveFeed');
  if (!feed) return;
  const text = ctx.isDemo
    ? '演示赛 · 内置虚构剧本，不调用 API，也不是任何模型的真实输出。'
    : '回放 · 以下为已保存战况，按当时实录顺序重演，不会调用模型。';
  const el = document.createElement('div');
  el.className = 'feed-event';
  el.innerHTML = `<span class="fe-icon" aria-hidden="true">${ctx.isDemo ? '演' : '回'}</span><div><strong>${ctx.isDemo ? '这是一场演示赛' : '回放开始'}</strong><small>${escapeHtml(text)}</small></div>`;
  feed.appendChild(el);
}

function friendlyErrorTitle(error) {
  if (!error) return '这一步没有说成。';
  if (error.name === 'ArenaApiError') {
    if (error.status === 401) return 'Key 没有通过验牒。';
    if (error.status === 403) return '这道门暂时没有开。';
    if (error.status === 404) return '没有找到这个模型。';
    if (error.status === 429) return '擂台边上人太多了。';
    if (error.status >= 500) return '百炼打了个趔趄。';
    if (error.status === 400) return '模型拒绝了这次出招。';
    if (error.code === 'TIMEOUT') return '这一句等了太久。';
    if (error.code === 'NETWORK') return '连接突然沉默了。';
    if (error.message && error.message.includes('评分')) return '裁判交回了一张看不太懂的评分表。';
  }
  return '这一步没有说成。';
}

function showErrorDock(info) {
  const error = info.error || {};
  const dock = $('#errorDock');
  if (!dock) return;
  $('#errorLabel').textContent = `${info.label || '比赛中断'} · 中断`;
  $('#errorTitle').textContent = friendlyErrorTitle(error);
  $('#errorText').textContent = error.friendly || error.message || '发生了未知错误。';
  const details = [];
  if (error.status) details.push(`HTTP ${error.status}`);
  if (error.code) details.push(`code: ${error.code}`);
  if (error.requestId) details.push(`request_id: ${error.requestId}`);
  if (error.detail) details.push(`detail: ${error.detail}`);
  if (error.stack) details.push(String(error.stack).split('\n').slice(0, 4).join('\n'));
  const wrap = $('#errorDetailsWrap');
  if (details.length) {
    wrap.hidden = false;
    wrap.open = false;
    $('#errorDetails').textContent = details.join('\n');
  } else {
    wrap.hidden = true;
    $('#errorDetails').textContent = '';
  }
  dock.hidden = false;
  try { $('#errorRetryBtn').focus({ preventScroll: true }); } catch (_) {}
}

function hideErrorDock() {
  const dock = $('#errorDock');
  if (dock) dock.hidden = true;
}

function resolveErrorChoice(choice) {
  const ctx = state.liveCtx;
  if (!ctx) {
    hideErrorDock();
    return;
  }
  const resolve = ctx._errorResolve;
  ctx._errorResolve = null;
  hideErrorDock();
  if (typeof resolve === 'function') resolve(choice);
}

function cancelPendingBattleUi(ctx) {
  hideErrorDock();
  if (ctx._errorResolve) {
    const r = ctx._errorResolve;
    ctx._errorResolve = null;
    r('abort');
  }
  if (ctx._predictionResolve) {
    const r = ctx._predictionResolve;
    ctx._predictionResolve = null;
    r(null);
  }
}

function waitForErrorChoiceUi(ctx, info) {
  return new Promise((resolve) => {
    ctx._errorResolve = resolve;
    showErrorDock(info);
  });
}

function predictionChoiceLabel(choice) {
  if (choice === 'red') return '红方胜';
  if (choice === 'blue') return '蓝方胜';
  if (choice === 'draw') return '平局';
  return '不押';
}

function requestPredictionUi(ctx) {
  return new Promise((resolve) => {
    ctx._predictionResolve = resolve;
    const feed = $('#liveFeed');
    if (!feed) { ctx._predictionResolve = null; resolve(null); return; }
    const tray = document.createElement('div');
    tray.className = 'prediction-tray';
    tray.innerHTML = `<h3>毒奶席 · 你押谁？</h3>
      <p>主审还没看到你的选择。押中或毒奶都不影响评分，只影响你此刻的心跳。</p>
      <div class="prediction-buttons">
        <button type="button" class="predict-btn red" data-pick="red">押红方胜<small>${escapeHtml(ctx.config.contestants.red.id)}</small></button>
        <button type="button" class="predict-btn draw" data-pick="draw">押平局<small>双方难分高下</small></button>
        <button type="button" class="predict-btn blue" data-pick="blue">押蓝方胜<small>${escapeHtml(ctx.config.contestants.blue.id)}</small></button>
      </div>
      <button type="button" class="link-button prediction-skip" data-pick="skip">不押，直接请主审落槌 →</button>`;
    feed.appendChild(tray);
    requestBattleFollow();
    tray.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-pick]');
      if (!btn) return;
      const pick = btn.dataset.pick;
      const choice = pick === 'skip' ? null : pick;
      const r = ctx._predictionResolve;
      ctx._predictionResolve = null;
      tray.innerHTML = `<div class="prediction-waiting"><span class="spinner" aria-hidden="true"></span><span>${choice ? `你押了「${escapeHtml(predictionChoiceLabel(choice))}」。` : '你不押，只看主审怎么落槌。'}主审正在翻阅实录，落槌后见分晓。</span></div>`;
      if (typeof r === 'function') r(choice);
    });
  });
}

function buildBattleUi(ctx) {
  return {
    setStage: (c, info) => battleSetStage(c, info),
    showDivider: (c, info) => battleShowDivider(c, info),
    showTurnBanner: (c, info) => showTurnBanner(c, info),
    beginSpeech: (c, draft) => createSpeechView(c, draft),
    setActive: (c, side) => battleSetActive(c, side),
    setJudgeStatus: (c, tone, label, detail) => battleSetJudgeStatus(c, tone, label, detail),
    refresh: (c) => refreshBattleStats(c),
    onSpeechCommitted: (c) => { refreshBattleStats(c); },
    onPaceCommitted: (c, entry) => { appendPaceEvent(entry); refreshBattleStats(c); },
    onStreamTick: () => {},
    onRetry: (c, info) => {
      battleSetJudgeStatus(c, 'thinking', '连接波动 · 自动重试', `第 ${info.attempt} 次重试，稍等片刻…`);
      if (c._activeSpeechView) c._activeSpeechView.setRetry(info.waitMs, info.attempt);
    },
    clearRetry: (c) => {
      if (c._activeSpeechView) c._activeSpeechView.clearRetry();
    },
    waitForErrorChoice: (c, info) => waitForErrorChoiceUi(c, info),
    requestPrediction: (c) => requestPredictionUi(c),
    cancelPending: (c) => cancelPendingBattleUi(c),
    onLiveComplete: async (report, c) => onLiveCompleted(report, c),
    onLiveAborted: async (report, c) => onLiveAborted(report, c),
  };
}

function resetBattleBoard(ctx) {
  const cfg = ctx.config;
  const mode = ctx.mode;
  const red = cfg.contestants.red;
  const blue = cfg.contestants.blue;
  const judge = cfg.contestants.judge;
  const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
  set('#battleModeChip', mode.name + '模式');
  set('#battlePacingChip', cfg.pacing === 'judge' ? '主审控场' : '固定三轮');
  set('#battleMotion', cfg.motion);
  set('#battleProgressText', cfg.pacing === 'judge' ? '主审控场 · 至少 2 回合、最多 4 回合' : '固定三轮 · 正赛约 11 次调用');
  const liveChip = $('#battleLiveChip');
  if (liveChip) {
    liveChip.classList.toggle('is-demo', !!ctx.isDemo);
    liveChip.classList.toggle('is-replay', !!ctx.isReplay && !ctx.isDemo);
    liveChip.querySelector('span').textContent = ctx.isDemo ? '演示' : ctx.isReplay ? '回放' : '现场';
  }
  set('#battleMiniSub', ctx.isDemo ? 'DEMO' : ctx.isReplay ? 'REPLAY' : 'LIVE');
  set('#redFamily', familyLabelOf(red));
  set('#blueFamily', familyLabelOf(blue));
  set('#redName', red.id);
  set('#blueName', blue.id);
  set('#redStanceBadge', stanceShort(cfg.redStance));
  set('#blueStanceBadge', stanceShort(otherStance(cfg.redStance)));
  const redClaim = sideClaimText('red', cfg.redStance, cfg.motion);
  const blueClaim = sideClaimText('blue', cfg.redStance, cfg.motion);
  set('#redClaim', `主张 · ${redClaim}`);
  set('#blueClaim', `主张 · ${blueClaim}`);
  const claimsEl = $('#battleClaims');
  if (claimsEl) {
    claimsEl.innerHTML = `<span class="bc-chip red"><b>红方 · ${escapeHtml(stanceShort(cfg.redStance))}</b>${escapeHtml(redClaim)}</span><span class="bc-chip blue"><b>蓝方 · ${escapeHtml(stanceShort(otherStance(cfg.redStance)))}</b>${escapeHtml(blueClaim)}</span>`;
  }
  set('#judgeName', judge.id);
  set('#judgeFamily', familyLabelOf(judge));
  set('#redScore', '—');
  set('#blueScore', '—');
  set('#redState', '候场');
  set('#blueState', '候场');
  const redAvatar = $('#redAvatar');
  const blueAvatar = $('#blueAvatar');
  const judgeAvatar = $('#judgeAvatar');
  if (redAvatar) { redAvatar.innerHTML = avatarMarkup(red.family, red.id); redAvatar.classList.remove('is-speaking'); }
  if (blueAvatar) { blueAvatar.innerHTML = avatarMarkup(blue.family, blue.id); blueAvatar.classList.remove('is-speaking'); }
  if (judgeAvatar) judgeAvatar.innerHTML = avatarMarkup(judge.family, judge.id);
  $('#redCard').classList.remove('is-active', 'winner-card');
  $('#blueCard').classList.remove('is-active', 'winner-card');
  $('#redCard').classList.add('red');
  $('#blueCard').classList.add('blue');
  $('#redScore').classList.remove('visible');
  $('#blueScore').classList.remove('visible');
  set('#stagePhase', '立论');
  set('#stageRound', 'ROUND 00 / ' + String(ctx._pipsTotal || getMaxRoundsForConfig(cfg)).padStart(2, '0'));
  set('#stageSub', '静候开战');
  set('#statCalls', '0');
  set('#statChars', '0');
  set('#statTime', '00:00');
  const sub = $('#liveSub');
  if (sub) sub.textContent = '等待开场';
  const feed = $('#liveFeed');
  if (feed) feed.innerHTML = '';
  const liveEnd = $('#liveEnd');
  if (liveEnd) { liveEnd.hidden = true; liveEnd.innerHTML = ''; }
  const pinned = $('#pinnedVerdictBtn');
  if (pinned) pinned.hidden = true;
  const judgeRow = $('#judgeStatusTitle') ? $('#judgeStatusTitle').closest('.judge-status-row') : null;
  if (judgeRow) judgeRow.dataset.tone = 'idle';
  set('#judgeStatusTitle', ctx.isDemo ? '演示主审 · 候场' : '候场');
  set('#judgeStatusDetail', ctx.isDemo ? '内置虚构剧本，不调用 API' : '静听两造');
  ctx._activeSpeechView = null;
  ctx._lastActiveSide = null;
  ctx._errorResolve = null;
  ctx._predictionResolve = null;
}

function setupBattleScreen(ctx) {
  resetBattleBoard(ctx);
  hideErrorDock();
  battleAutoFollow = true;
  updateFollowButton();
  startBattleClock(ctx);
  setBattleAbortLabel(ctx);
  const liveChip = $('#battleLiveChip');
  if (liveChip) liveChip.querySelector('span').textContent = ctx.isDemo ? '演示' : ctx.isReplay ? '回放' : '现场';
}

function setBattleAbortLabel(ctx) {
  const btn = $('#abortBtn');
  if (!btn) return;
  btn.textContent = ctx.isDemo ? '退出演示' : ctx.isReplay ? '退出回放' : '中止本场';
}

function setBattleEndActions(report, ctx) {
  const end = $('#liveEnd');
  if (!end) return;
  const reportLabel = report.status === 'aborted' ? '查看未完赛战报' : '查看完整战报';
  end.hidden = false;
  end.innerHTML = `<span>${report.isDemo ? '演示回放结束。' : report.status === 'aborted' ? '本场已中止，已写完的发言保留在战报里。' : '主审已落槌，战报已记入本机战报簿。'}</span>
    <span class="btn-row">
      <button type="button" class="button button-small button-ghost" data-end-action="verdict">重看判决</button>
      <button type="button" class="button button-small button-primary" data-end-action="report">${reportLabel}</button>
      <button type="button" class="button button-small button-ghost" data-end-action="again">再战一场</button>
    </span>`;
}

function applyVerdictToBoard(report, ctx) {
  const verdict = report.verdict;
  if (!verdict) return;
  if (ctx !== getActiveCtx()) {
    // 回放结束的同一时刻，ctx 仍是当前回放上下文。
  }
  const winner = verdict.winner;
  const redScore = $('#redScore');
  const blueScore = $('#blueScore');
  if (redScore) {
    redScore.textContent = Number(verdict.totals.red).toFixed(1);
    redScore.classList.add('visible');
  }
  if (blueScore) {
    blueScore.textContent = Number(verdict.totals.blue).toFixed(1);
    blueScore.classList.add('visible');
  }
  $('#redCard').classList.toggle('winner-card', winner === 'red');
  $('#blueCard').classList.toggle('winner-card', winner === 'blue');
  const phaseEl = $('#stagePhase');
  if (phaseEl) phaseEl.textContent = '定局';
  const roundEl = $('#stageRound');
  if (roundEl) roundEl.textContent = 'FINAL · 定局';
  const sub = $('#stageSub');
  if (sub) {
    if (winner === 'red') sub.textContent = `红方胜 · ${verdict.totals.red.toFixed(1)} : ${verdict.totals.blue.toFixed(1)}`;
    else if (winner === 'blue') sub.textContent = `蓝方胜 · ${verdict.totals.red.toFixed(1)} : ${verdict.totals.blue.toFixed(1)}`;
    else sub.textContent = `平局 · ${verdict.totals.red.toFixed(1)} : ${verdict.totals.blue.toFixed(1)}`;
  }
  renderPhaseTrack(ctx, 'done');
  ctx._pipsTotal = ctx._pipsTotal || getMaxRoundsForConfig(ctx.config);
  const pips = $('#stagePips');
  if (pips) {
    const total = ctx._pipsTotal;
    for (let i = 1; i <= total; i++) {
      // 已经打完的回合记成实心。胜负用上方记分牌与落槌弹窗呈现。
    }
  }
  refreshBattleStats(ctx);
}

function fireConfetti(winner) {
  if (prefersReducedMotion()) return;
  const layer = $('#confettiLayer');
  if (!layer) return;
  layer.innerHTML = '';
  const palette = winner === 'blue'
    ? ['#1b5378', '#547fa6', '#d7b171', '#f3e7d4', '#8d6123']
    : winner === 'red'
      ? ['#a13222', '#cb6542', '#d7b171', '#f3e7d4', '#8d6123']
      : ['#7b5824', '#d7b171', '#a13222', '#1b5378', '#f3e7d4'];
  const count = window.matchMedia('(max-width: 760px)').matches ? 34 : 64;
  for (let i = 0; i < count; i++) {
    const piece = document.createElement('i');
    piece.className = 'confetti-piece';
    const left = Math.random() * 100;
    const width = 5 + Math.random() * 7;
    const height = 8 + Math.random() * 12;
    const duration = 2.2 + Math.random() * 1.8;
    const delay = Math.random() * 0.7;
    piece.style.left = `${left}vw`;
    piece.style.width = `${width}px`;
    piece.style.height = `${height}px`;
    piece.style.background = palette[i % palette.length];
    piece.style.setProperty('--dur', `${duration}s`);
    piece.style.setProperty('--delay', `${delay}s`);
    piece.style.setProperty('--dx', `${(Math.random() - 0.5) * 220}px`);
    piece.style.setProperty('--rot', `${Math.random() * 900 - 450}deg`);
    if (i % 4 === 0) piece.style.borderRadius = '50%';
    layer.appendChild(piece);
  }
  setTimeout(() => {
    if (layer) layer.innerHTML = '';
  }, 5200);
}

async function onLiveCompleted(report, ctx) {
  stopBattleClock();
  ctx._finished = true;
  ctx._activeSpeechView = null;
  setBattleAbortLabel(ctx);
  $('#abortBtn').textContent = '返回布阵台';
  applyVerdictToBoard(report, ctx);
  ctx._lastActiveSide = null;
  battleSetActive(ctx, null);
  battleSetJudgeStatus(ctx, 'done', '落槌', `主审 ${report.contestants.judge.id} 已定胜负`);
  state.currentReport = report;
  state.reportOrigin = 'live';
  saveReportToHistory(report);
  setBattleEndActions(report, ctx);
  state.view = 'battle';
  document.body.dataset.view = 'battle';
  openVerdictDialog(report, { celebrate: true, origin: 'live' });
  updateFollowButton();
}

async function onLiveAborted(report, ctx) {
  stopBattleClock();
  ctx._activeSpeechView = null;
  hideErrorDock();
  state.currentReport = report;
  state.reportOrigin = 'live';
  saveReportToHistory(report);
  updateFollowButton();
  // 稍后离开擂台时释放 context。
  openReport(report, { origin: 'live' });
  showToast('本场已中止，已写完的发言已保存为未完赛战报。', 3200);
}

function teardownBattleState() {
  stopBattleClock();
  if (battleFollowRaf) {
    cancelAnimationFrame(battleFollowRaf);
    battleFollowRaf = 0;
  }
  hideErrorDock();
  const follow = $('#followLiveBtn');
  if (follow) follow.hidden = true;
  state.liveCtx = null;
  state.replayCtx = null;
  state._replayExit = null;
}

async function handleBattleAbortClick() {
  const ctx = getActiveCtx();
  if (!ctx) return;
  if (ctx._finished) {
    if (ctx.isReplay && state.replayCtx === ctx) {
      if (ctx._replayFrom === 'report' && state.currentReport) openReport(state.currentReport, { origin: state.reportOrigin });
      else goSetup();
      return;
    }
    if (ctx._finished && !ctx.isReplay) {
      goSetup();
      return;
    }
  }
  if (ctx.isReplay || ctx.isDemo) {
    const ok = await askConfirm({
      eyebrow: 'LEAVE THE REPLAY',
      title: ctx.isDemo ? '退出演示赛？' : '退出本场回放？',
      text: '回放进度不会保留。战报仍可稍后再次回放。',
      confirmLabel: '退出',
      cancelLabel: '再看一会儿',
      danger: true,
    });
    if (!ok) return;
    cancelBattleContext(ctx);
    return;
  }
  const ok = await askConfirm({
    eyebrow: 'HOLD THE DRUM',
    title: '中止本场辩论？',
    text: '已写完的发言会保存为一份“未完赛”战报；正在生成的那一句不会计入，也不会再继续消耗调用。',
    confirmLabel: '确认中止',
    cancelLabel: '继续比赛',
    danger: true,
  });
  if (!ok) return;
  cancelBattleContext(ctx);
}

function initBattleUI() {
  const abortBtn = $('#abortBtn');
  if (abortBtn) abortBtn.addEventListener('click', handleBattleAbortClick);
  const followBtn = $('#followLiveBtn');
  if (followBtn) followBtn.addEventListener('click', () => jumpToLive(false));
  const retry = $('#errorRetryBtn');
  if (retry) retry.addEventListener('click', () => resolveErrorChoice('retry'));
  const errorAbort = $('#errorAbortBtn');
  if (errorAbort) errorAbort.addEventListener('click', () => resolveErrorChoice('abort'));
  const pinned = $('#pinnedVerdictBtn');
  if (pinned) pinned.addEventListener('click', () => {
    if (state.currentReport) openVerdictDialog(state.currentReport, { celebrate: false });
  });
  const end = $('#liveEnd');
  if (end) {
    end.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-end-action]');
      if (!btn) return;
      const action = btn.dataset.endAction;
      const report = state.currentReport;
      if (action === 'report' && report) openReport(report, { origin: state.reportOrigin });
      else if (action === 'again') goSetup();
      else if (action === 'verdict' && report) openVerdictDialog(report, { celebrate: false });
    });
  }
  const markUserScroll = () => {
    if (state.view === 'battle') battleUserScrollUntil = Date.now() + 900;
  };
  window.addEventListener('wheel', markUserScroll, { passive: true });
  window.addEventListener('touchmove', markUserScroll, { passive: true });
  window.addEventListener('pointerdown', (event) => {
    if (event.target && event.target.closest && event.target.closest('button, a, input, select, textarea, label, summary')) return;
    markUserScroll();
  }, { passive: true });
  window.addEventListener('keydown', (event) => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) markUserScroll();
  }, { passive: true });
  window.addEventListener('scroll', () => {
    if (state.view !== 'battle' || !getActiveCtx()) {
      if (followBtn) followBtn.hidden = true;
      return;
    }
    if (Date.now() > battleUserScrollUntil) return;
    const gap = document.documentElement.scrollHeight - (window.scrollY + window.innerHeight);
    battleAutoFollow = gap < 120;
    updateFollowButton();
  }, { passive: true });
}

/* ---------- 开战 / 演示 / 回放入口 ---------- */

function startLiveBattle(config, auth) {
  teardownBattleState();
  const ctx = createBattleContext({ config, auth, isDemo: false, isReplay: false });
  ctx.ui = buildBattleUi(ctx);
  state.liveCtx = ctx;
  state.replayCtx = null;
  state.currentReport = null;
  state.reportOrigin = 'live';
  showView('battle');
  setupBattleScreen(ctx);
  runLiveBattle(ctx).catch((error) => {
    if (isAbortError(error) || ctx.cancelled) return;
    console.error('[言值擂台] 意外错误', error);
    hideErrorDock();
    showToast('比赛意外中断：' + (error && error.message ? error.message : String(error)), 5200);
  });
}

function startDemoBattle() {
  if (state.busy.start) {
    showToast('先等这一轮点验结束。');
    return;
  }
  const report = buildDemoReport();
  state.reportOrigin = 'demo';
  startReplayBattle(report, { from: 'setup', withPrediction: true });
}

function startReplayBattle(report, options = {}) {
  teardownBattleState();
  const from = options.from || 'report';
  const config = getCtxConfigFromReport(report);
  const ctx = createBattleContext({
    config, auth: null, isDemo: !!report.isDemo, isReplay: true,
  });
  ctx.ui = buildBattleUi(ctx);
  ctx.report = report;
  ctx._replayFrom = from;
  state.replayCtx = ctx;
  state.liveCtx = null;
  state.currentReport = report;
  if (report.isDemo) state.reportOrigin = 'demo';
  else if (from === 'report') {
    // 保留当前战报来源（历史 / 直播）
  } else if (from === 'setup') {
    state.reportOrigin = 'history';
  }
  if (report.isDemo && state.reportOrigin !== 'demo') state.reportOrigin = 'demo';
  showView('battle');
  setupBattleScreen(ctx);
  setBattleAbortLabel(ctx);
  setBattleJudgeForReplay(report, ctx);
  playReportBattle(ctx, report, { withPrediction: !!options.withPrediction || !!report.isDemo })
    .catch((error) => handleReplayEnd(ctx, report, error))
    .finally(() => { /* 状态清理由 exit 或正常结束承担 */ });
}

function setBattleJudgeForReplay(report, ctx) {
  const mode = modeById(report.modeId);
  $('#battleProgressText').textContent = report.isDemo
    ? '演示赛 · 内置虚构剧本 · 不调用 API'
    : `历史回放 · ${report.roundsPlayed || 0} 回合 · ${report.status === 'aborted' ? '未完赛' : '已完赛'}`;
  const liveChip = $('#battleLiveChip');
  if (liveChip) liveChip.querySelector('span').textContent = report.isDemo ? '演示' : '回放';
  if (report.isDemo) {
    battleSetJudgeStatus(ctx, 'idle', '演示主审 · 候场', '本场不会调用任何模型');
  } else {
    battleSetJudgeStatus(ctx, 'idle', '回放中', '重演已保存的实录');
  }
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(abortError()); return; }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => { clearTimeout(timer); reject(abortError()); };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function replaySpeechEntry(ctx, entry, options = {}) {
  const draft = { type: 'speech', side: entry.side, phase: entry.phase, round: entry.round, speechNo: entry.speechNo, limit: entry.limit || SPEECH_LIMITS[entry.phase] };
  return (async () => {
    battleSetActive(ctx, entry.side);
    const stance = sideStance(entry.side, ctx.config.redStance);
    await showTurnBanner(ctx, {
      side: entry.side,
      phase: entry.phase,
      round: entry.round,
      stance,
      claim: sideClaimText(entry.side, ctx.config.redStance, ctx.config.motion),
      holdMs: 1000,
    });
    if (ctx.cancelled) throw abortError();
    const view = createSpeechView(ctx, draft);
    view.reset();
    view.update(entry.content, { live: true, capped: entry.capped });
    await view.complete(entry);
    if (ctx.cancelled) throw abortError();
    battleSetActive(ctx, null);
    ctx.timeline.push(entry);
    refreshBattleStats(ctx);
    await wait(options.pauseMs !== undefined ? options.pauseMs : 620, ctx.abortController.signal);
  })();
}

async function playReportBattle(ctx, report, options = {}) {
  const signal = ctx.abortController.signal;
  const withPrediction = !!options.withPrediction;
  appendReplayBanner(ctx);
  await wait(420, signal);
  let lastSectionKey = '';
  let lastPhase = '';
  let lastRound = -1;
  for (const entry of report.timeline) {
    if (entry.type === 'speech') {
      const sectionKey = `${entry.phase}:${entry.phase === 'round' ? entry.round : ''}`;
      if (sectionKey !== lastSectionKey) {
        const totalRounds = report.maxRounds || 3;
        if (entry.phase === 'opening') {
          battleSetStage(ctx, { phase: 'opening', round: 0, totalRounds });
          battleShowDivider(ctx, { phase: 'opening', round: 0, totalRounds, firstSide: report.config ? report.config.openingFirst : report.openingFirst });
        } else if (entry.phase === 'round') {
          battleSetStage(ctx, { phase: 'round', round: entry.round, totalRounds });
          const firstSide = ((report.openingFirst === 'red') === (entry.round % 2 === 1)) ? report.openingFirst : otherSide(report.openingFirst);
          battleShowDivider(ctx, { phase: 'round', round: entry.round, totalRounds, firstSide });
        } else if (entry.phase === 'closing') {
          battleSetStage(ctx, { phase: 'closing', round: entry.round, totalRounds });
          battleShowDivider(ctx, { phase: 'closing', round: entry.round, totalRounds, firstSide: otherSide(report.openingFirst) });
        }
        lastSectionKey = sectionKey;
      }
      battleSetJudgeStatus(ctx, 'listening', '听审中', `${sideName(entry.side)}正在发言`);
      await replaySpeechEntry(ctx, entry, { pauseMs: report.isDemo ? 620 : 580 });
      battleSetJudgeStatus(ctx, 'listening', '听审中', '静候下一句');
      lastPhase = entry.phase;
      lastRound = entry.round;
    } else if (entry.type === 'pace') {
      await wait(350, signal);
      battleSetActive(ctx, null);
      battleSetStage(ctx, { phase: 'round', round: entry.round, totalRounds: report.maxRounds || 4 });
      battleSetJudgeStatus(ctx, 'thinking', '主审控场', `第 ${entry.round} 回合后，是否再战？`);
      await wait(650, signal);
      ctx.timeline.push(entry);
      appendPaceEvent(entry);
      refreshBattleStats(ctx);
      battleSetJudgeStatus(ctx, 'listening', entry.action === 'end' ? '主审收束' : '主审续场', entry.reason || '');
      await wait(450, signal);
    }
  }
  await wait(250, signal);
  battleSetActive(ctx, null);
  battleSetStage(ctx, { phase: 'judge', round: report.roundsPlayed || 0, totalRounds: report.maxRounds || 3 });
  battleSetJudgeStatus(ctx, 'thinking', '退堂评议', '主审正在逐条核对实录…');
  let prediction = null;
  if (withPrediction && report.verdict) {
    prediction = await requestPredictionUi(ctx);
    if (ctx.cancelled) throw abortError();
    if (prediction) {
      report.prediction = { choice: prediction, hit: prediction === report.verdict.winner };
    }
    await wait(650, signal);
  } else {
    await wait(1100, signal);
  }
  if (report.status === 'aborted' || !report.verdict) {
    ctx._finished = true;
    stopBattleClock();
    setBattleEndActions(report, ctx);
    $('#abortBtn').textContent = ctx._replayFrom === 'report' ? '返回战报' : '返回布阵台';
    return;
  }
  const verdict = report.verdict;
  const winnerText = verdict.winner === 'red' ? '红方胜' : verdict.winner === 'blue' ? '蓝方胜' : '平局';
  battleSetJudgeStatus(ctx, 'verdict', '即将落槌', '静候主审定音');
  await wait(260, signal);
  applyVerdictToBoard(report, ctx);
  stopBattleClock();
  ctx._finished = true;
  battleSetJudgeStatus(ctx, 'done', '落槌', `主审落槌 · ${winnerText}`);
  setBattleEndActions(report, ctx);
  $('#abortBtn').textContent = ctx._replayFrom === 'report' ? '返回战报' : '返回布阵台';
  openVerdictDialog(report, { celebrate: report.isDemo || !ctx.isReplay, origin: state.reportOrigin, fromReplay: true });
  updateFollowButton();
}

function handleReplayEnd(ctx, report, error) {
  if (!isAbortError(error) && !ctx.cancelled) {
    console.error('[言值擂台] 回放出错', error);
    showToast('回放中断了：' + (error && error.message ? error.message : String(error)), 4000);
  }
  if (state.replayCtx === ctx) {
    const from = ctx._replayFrom;
    stopBattleClock();
    if (isAbortError(error) || ctx.cancelled) {
      if (from === 'report' && report) openReport(report, { origin: state.reportOrigin });
      else goSetup();
    }
  }
}

/* 供战报侧调用：从战报重开回放。 */
function replayReport(report) {
  if (!report) return;
  startReplayBattle(report, { from: 'report', withPrediction: !!report.isDemo });
}
