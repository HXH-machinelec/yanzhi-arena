/* ============================================================
 * 言值擂台 · 赛制引擎
 * 从立论到宣判，所有状态都在这里推进；UI 只负责演出。
 * ============================================================ */

const ARENA_VERSION = '1.0.0';

function createEmptyStats() {
  return {
    apiCalls: 0,
    judgeCalls: 0,
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, reported: 0, notReported: 0 },
  };
}

function accountCall(ctx, kind, usage) {
  ctx.stats.apiCalls += 1;
  if (kind === 'judge' || kind === 'pace') ctx.stats.judgeCalls += 1;
  if (usage) {
    ctx.stats.usage.promptTokens += Number(usage.promptTokens || 0);
    ctx.stats.usage.completionTokens += Number(usage.completionTokens || 0);
    ctx.stats.usage.totalTokens += Number(usage.totalTokens || (Number(usage.promptTokens || 0) + Number(usage.completionTokens || 0)));
    ctx.stats.usage.reported += 1;
  } else {
    ctx.stats.usage.notReported += 1;
  }
  if (ctx.ui && typeof ctx.ui.refresh === 'function') ctx.ui.refresh(ctx);
}

function getMaxRoundsForConfig(config) {
  return config.pacing === 'judge' ? (config.maxRounds || APP.judgeMaxRounds) : (config.scheduledRounds || APP.fixedRounds);
}

function estimateLiveCalls(config) {
  if (config.pacing === 'judge') return { min: 10, max: 15 };
  const rounds = config.scheduledRounds || APP.fixedRounds;
  return { min: 5 + 2 * rounds, max: 5 + 2 * rounds };
}

function createBattleContext({ config, auth = null, isDemo = false, isReplay = false }) {
  const cfg = JSON.parse(JSON.stringify(config));
  cfg.roundsPlayed = cfg.roundsPlayed || 0;
  if (!cfg.openingFirst) cfg.openingFirst = Math.random() < 0.5 ? 'red' : 'blue';
  if (!cfg.redStance) cfg.redStance = 'pro';
  if (cfg.pacing === 'judge') {
    cfg.maxRounds = cfg.maxRounds || APP.judgeMaxRounds;
    cfg.scheduledRounds = cfg.scheduledRounds || APP.fixedRounds;
  } else {
    cfg.scheduledRounds = cfg.scheduledRounds || APP.fixedRounds;
    cfg.maxRounds = cfg.scheduledRounds;
  }
  const stamp = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const reportId = `YJ-${stamp.getFullYear()}${p(stamp.getMonth() + 1)}${p(stamp.getDate())}-${uid('').slice(-5).toUpperCase()}`;
  return {
    reportId,
    config: cfg,
    mode: modeById(cfg.modeId),
    auth,
    isDemo: !!isDemo,
    isReplay: !!isReplay,
    isLive: !isDemo && !isReplay,
    timeline: [],
    stats: createEmptyStats(),
    verdict: null,
    prediction: null,
    startedAt: Date.now(),
    finishedAt: 0,
    cancelled: false,
    abortController: new AbortController(),
    report: null,
    ui: {},
  };
}

function cancelBattleContext(ctx) {
  if (!ctx || ctx.cancelled) return;
  ctx.cancelled = true;
  try { ctx.abortController.abort(); } catch (_) {}
  if (ctx.ui && typeof ctx.ui.cancelPending === 'function') {
    try { ctx.ui.cancelPending(ctx); } catch (_) {}
  }
}

async function runWithErrorGate(ctx, label, fn, options = {}) {
  const autoRetries = options.autoRetries === undefined ? 2 : options.autoRetries;
  let autoUsed = 0;
  while (true) {
    if (ctx.cancelled || ctx.abortController.signal.aborted) throw abortError();
    try {
      const result = await fn();
      if (ctx.ui && typeof ctx.ui.clearRetry === 'function') ctx.ui.clearRetry(ctx);
      return result;
    } catch (error) {
      if (isAbortError(error) || ctx.cancelled) throw abortError();
      const retryable = !!(error && error.retryable);
      if (retryable && autoUsed < autoRetries) {
        autoUsed += 1;
        const waitMs = Math.min(20000, error.retryAfterMs || (650 * Math.pow(2, autoUsed - 1) + Math.floor(Math.random() * 350)));
        if (ctx.ui && typeof ctx.ui.onRetry === 'function') ctx.ui.onRetry(ctx, { label, error, waitMs, attempt: autoUsed });
        await sleep(waitMs, ctx.abortController.signal);
        continue;
      }
      if (ctx.ui && typeof ctx.ui.clearRetry === 'function') ctx.ui.clearRetry(ctx);
      if (ctx.cancelled) throw abortError();
      const choice = await ctx.ui.waitForErrorChoice(ctx, { label, error });
      if (ctx.cancelled || choice !== 'retry') {
        cancelBattleContext(ctx);
        throw abortError();
      }
      autoUsed = 0;
    }
  }
}

function countCompletedRounds(timeline) {
  let completed = 0;
  for (let r = 1; r <= 12; r++) {
    const hasRed = timeline.some((x) => x.type === 'speech' && x.phase === 'round' && x.round === r && x.side === 'red');
    const hasBlue = timeline.some((x) => x.type === 'speech' && x.phase === 'round' && x.round === r && x.side === 'blue');
    if (hasRed && hasBlue) completed = r;
    else if (!hasRed && !hasBlue) break;
  }
  return completed;
}

function countSideSpeeches(timeline, side) {
  return timeline.filter((x) => x.type === 'speech' && x.side === side).length;
}

async function liveSpeak(ctx, side, phase, round, limit, focus) {
  const cfg = ctx.config;
  const mode = ctx.mode;
  const other = otherSide(side);
  const stance = sideStance(side, cfg.redStance);
  const firstOfOpening = !ctx.timeline.some((x) => x.type === 'speech');
  const label = `${sideName(side)} · ${phase === 'opening' ? '立论' : phase === 'closing' ? '结辩' : `第${round}回合`}`;
  const speechNo = countSideSpeeches(ctx.timeline, side) + 1;
  const draft = { type: 'speech', side, phase, round, speechNo, limit };

  ctx.ui.setActive(ctx, side);
  if (ctx.ui.showTurnBanner) {
    await ctx.ui.showTurnBanner(ctx, {
      side, phase, round, stance,
      claim: stanceClaimText(cfg.motion, stance),
      holdMs: 1100,
    });
  }
  if (ctx.cancelled) throw abortError();
  ctx.ui.setJudgeStatus(ctx, 'listening', '听审中', `${sideName(side)}正在发言`);
  const view = ctx.ui.beginSpeech(ctx, draft);
  let startedAt = performance.now();
  let firstTokenAt = null;
  let raw = '';

  const result = await runWithErrorGate(ctx, label, async () => {
    view.reset();
    raw = '';
    firstTokenAt = null;
    startedAt = performance.now();
    const messages = buildDebaterMessages({
      mode, side, phase, round,
      motion: cfg.motion,
      redStance: cfg.redStance,
      timeline: ctx.timeline,
      focus: phase === 'round' ? (focus || '') : '',
      maxRounds: getMaxRoundsForConfig(cfg),
    });
    const response = await streamChatAttempt(ctx.auth, {
      model: cfg.contestants[side].id,
      messages,
      maxTokens: 1400,
      enableThinking: false,
      signal: ctx.abortController.signal,
      timeoutMs: 210000,
      onContent: (delta) => {
        if (firstTokenAt === null) firstTokenAt = performance.now() - startedAt;
        raw += delta;
        const preview = normalizeSpeech(raw, limit);
        view.update(preview.text, { live: true, capped: preview.capped, rawChars: preview.rawChars });
        ctx.ui.onStreamTick && ctx.ui.onStreamTick(ctx);
      },
    });
    if (!raw && response.content) {
      raw = response.content;
      if (firstTokenAt === null) firstTokenAt = performance.now() - startedAt;
      const preview = normalizeSpeech(raw, limit);
      view.update(preview.text, { live: true, capped: preview.capped, rawChars: preview.rawChars });
    }
    if (!raw.trim()) {
      throw new ArenaApiError('模型没有返回可用正文。', {
        friendly: '模型没有返回可用正文。点“重试本步”再试一次，或中止后换一个模型。',
        detail: `finish_reason=${response.finishReason || '未知'}；reasoning=${response.sawReasoning ? '有' : '无'}`,
        retryable: true,
      });
    }
    return {
      response,
      raw,
      firstTokenAt,
      durationMs: Math.round(performance.now() - startedAt),
    };
  }, { autoRetries: 2 });

  if (ctx.cancelled) throw abortError();
  const normalized = normalizeSpeech(result.raw, limit);
  if (!normalized.text) {
    throw new ArenaApiError('模型返回了无法使用的空白发言。', {
      friendly: '模型返回了无法使用的空白发言，请重试本步。', retryable: false,
    });
  }
  const usage = result.response.usage || null;
  const entry = {
    type: 'speech',
    side,
    phase,
    round,
    speechNo,
    stance,
    content: normalized.text,
    capped: normalized.capped,
    chars: normalized.chars,
    rawChars: normalized.rawChars,
    durationMs: result.durationMs,
    firstTokenMs: result.firstTokenAt === null ? null : Math.round(result.firstTokenAt),
    usage,
  };
  accountCall(ctx, 'speech', usage);
  ctx.timeline.push(entry);
  await view.complete(entry);
  ctx.ui.setActive(ctx, null);
  ctx.ui.onSpeechCommitted && ctx.ui.onSpeechCommitted(ctx, entry);
  ctx.ui.setJudgeStatus(ctx, 'listening', '听审中', '静候下一句');
  ctx.ui.refresh(ctx);
  await sleep(620, ctx.abortController.signal);
  return entry;
}

async function livePace(ctx, round) {
  const cfg = ctx.config;
  const maxRounds = getMaxRoundsForConfig(cfg);
  const base = buildPaceMessages({
    mode: ctx.mode, motion: cfg.motion, redStance: cfg.redStance,
    timeline: ctx.timeline, round, maxRounds,
  });
  ctx.ui.setActive(ctx, null);
  ctx.ui.setJudgeStatus(ctx, 'thinking', '主审控场', `第 ${round} 回合后，是否再战？`);
  const result = await runWithErrorGate(ctx, `主审控场 · 第${round}回合后`, async () => {
    let messages = base;
    let last = null;
    for (let pass = 0; pass < 2; pass++) {
      const startedAt = performance.now();
      const response = await chatCompletionNonStream(ctx.auth, {
        model: cfg.contestants.judge.id,
        messages,
        maxTokens: 1200,
        jsonMode: true,
        enableThinking: false,
        signal: ctx.abortController.signal,
        timeoutMs: 150000,
      });
      accountCall(ctx, 'pace', response.usage);
      const parsed = extractJsonObject(response.content);
      if (!parsed) {
        last = { issues: ['没有返回可解析的 JSON 对象。'], value: null };
        messages = buildPaceRepairMessages(base, response.content, last.issues);
        continue;
      }
      const validation = validatePacePayload(parsed);
      last = validation;
      if (!validation.issues.length) {
        return { value: validation.value, usage: response.usage || null, durationMs: Math.round(performance.now() - startedAt) };
      }
      messages = buildPaceRepairMessages(base, response.content, validation.issues);
    }
    return {
      value: { action: 'continue', reason: '裁判未给出明确指示，按赛制继续一回合。', nextFocus: '', fallback: true },
      usage: null,
      durationMs: null,
    };
  }, { autoRetries: 2 });

  const value = result.value;
  const entry = {
    type: 'pace',
    round,
    action: value.action,
    reason: value.reason,
    nextFocus: value.nextFocus || '',
    fallback: !!value.fallback,
    usage: result.usage || null,
    durationMs: result.durationMs || null,
  };
  ctx.timeline.push(entry);
  ctx.ui.onPaceCommitted && ctx.ui.onPaceCommitted(ctx, entry);
  if (value.action === 'end') {
    ctx.ui.setJudgeStatus(ctx, 'listening', '主审收束', value.reason || '核心争点已经交锋充分');
  } else {
    ctx.ui.setJudgeStatus(ctx, 'listening', '主审续场', value.reason || '再战一回合');
  }
  ctx.ui.refresh(ctx);
  return entry;
}

async function liveFinalJudge(ctx) {
  const cfg = ctx.config;
  const base = buildJudgeMessages({
    mode: ctx.mode,
    motion: cfg.motion,
    redStance: cfg.redStance,
    timeline: ctx.timeline,
  });
  ctx.ui.setActive(ctx, null);
  ctx.ui.setJudgeStatus(ctx, 'verdict', '退堂评议', '主审正在逐条核对实录…');
  const validation = await runWithErrorGate(ctx, '主审裁判 · 最终宣判', async () => {
    let messages = base;
    let lastValidation = null;
    for (let pass = 0; pass < 2; pass++) {
      const response = await chatCompletionNonStream(ctx.auth, {
        model: cfg.contestants.judge.id,
        messages,
        maxTokens: 5000,
        jsonMode: true,
        enableThinking: false,
        signal: ctx.abortController.signal,
        timeoutMs: 240000,
      });
      accountCall(ctx, 'judge', response.usage);
      const parsed = extractJsonObject(response.content);
      if (!parsed) {
        lastValidation = { issues: ['没有返回可解析的 JSON 对象。'] };
        messages = buildJudgeRepairMessages(base, response.content, lastValidation.issues);
        continue;
      }
      const candidate = validateJudgePayload(parsed, ctx.mode);
      lastValidation = candidate;
      if (!candidate.issues.length) return candidate;
      messages = buildJudgeRepairMessages(base, response.content, candidate.issues);
    }
    const error = new ArenaApiError('主审两次都没有交出合规评分表。', {
      friendly: '主审两次都没有交出合规评分表。点“重试本步”让裁判重新评议，不会重打比赛。',
      detail: (lastValidation && lastValidation.issues) ? lastValidation.issues.join(' | ') : '未知格式问题',
      retryable: false,
    });
    throw error;
  }, { autoRetries: 2 });
  return verdictFromJudgeValidation(validation, ctx.mode);
}

async function executeLiveFlow(ctx) {
  const cfg = ctx.config;
  const mode = ctx.mode;
  const openingFirst = cfg.openingFirst;
  const second = otherSide(openingFirst);
  const maxRounds = getMaxRoundsForConfig(cfg);
  const totalRoundsForUi = maxRounds;

  ctx.ui.setStage(ctx, { phase: 'opening', round: 0, totalRounds: totalRoundsForUi });
  ctx.ui.showDivider(ctx, { phase: 'opening', round: 0, totalRounds: totalRoundsForUi, firstSide: openingFirst });
  for (const side of [openingFirst, second]) {
    await liveSpeak(ctx, side, 'opening', 0, SPEECH_LIMITS.opening, '');
  }

  let completedRounds = 0;
  let focus = '';
  let round = 1;
  for (; round <= maxRounds; round++) {
    const first = round % 2 === 1 ? openingFirst : second;
    const secondInRound = otherSide(first);
    ctx.ui.setStage(ctx, { phase: 'round', round, totalRounds: totalRoundsForUi });
    ctx.ui.showDivider(ctx, {
      phase: 'round', round, totalRounds: totalRoundsForUi, firstSide: first,
      focus: focus || '',
    });
    for (const side of [first, secondInRound]) {
      await liveSpeak(ctx, side, 'round', round, SPEECH_LIMITS.round, focus);
    }
    completedRounds = round;
    if (cfg.pacing === 'judge' && round >= 2 && round < maxRounds) {
      const pace = await livePace(ctx, round);
      if (pace.action === 'end') break;
      focus = pace.nextFocus || '';
    } else {
      focus = '';
    }
  }
  cfg.roundsPlayed = completedRounds;

  const closingFirst = otherSide(openingFirst);
  const closingSecond = openingFirst;
  ctx.ui.setStage(ctx, { phase: 'closing', round: completedRounds + 1, totalRounds: totalRoundsForUi });
  ctx.ui.showDivider(ctx, { phase: 'closing', round: completedRounds + 1, totalRounds: totalRoundsForUi, firstSide: closingFirst });
  for (const side of [closingFirst, closingSecond]) {
    await liveSpeak(ctx, side, 'closing', completedRounds + 1, SPEECH_LIMITS.closing, '');
  }

  ctx.ui.setActive(ctx, null);
  ctx.ui.setStage(ctx, { phase: 'judge', round: completedRounds, totalRounds: totalRoundsForUi });
  const prediction = await ctx.ui.requestPrediction(ctx);
  if (ctx.cancelled) throw abortError();
  ctx.prediction = prediction || null;
  const verdict = await liveFinalJudge(ctx);
  ctx.verdict = verdict;
  ctx.predictionHit = ctx.prediction ? (ctx.prediction === verdict.winner) : null;
  cfg.roundsPlayed = completedRounds;
}

async function runLiveBattle(ctx) {
  try {
    await executeLiveFlow(ctx);
  } catch (error) {
    if (isAbortError(error) || ctx.cancelled) {
      ctx.finishedAt = Date.now();
      ctx.config.roundsPlayed = countCompletedRounds(ctx.timeline);
      const report = buildReportFromCtx(ctx, 'aborted');
      ctx.report = report;
      if (ctx.ui && typeof ctx.ui.onLiveAborted === 'function') await ctx.ui.onLiveAborted(report, ctx);
      return;
    }
    throw error;
  }
  ctx.finishedAt = Date.now();
  const report = buildReportFromCtx(ctx, 'completed');
  ctx.report = report;
  if (ctx.ui && typeof ctx.ui.onLiveComplete === 'function') await ctx.ui.onLiveComplete(report, ctx);
}

function summarizeSideUsage(timeline, side) {
  const speeches = timeline.filter((x) => x.type === 'speech' && x.side === side);
  const withFirst = speeches.filter((x) => Number.isFinite(x.firstTokenMs));
  const durations = speeches.map((x) => Number(x.durationMs)).filter(Number.isFinite);
  const withUsage = speeches.filter((x) => x.usage);
  return {
    speeches: speeches.length,
    chars: sum(speeches, (x) => x.chars || 0),
    durationMs: Math.round(sum(durations, (x) => x)),
    avgDurationMs: durations.length ? Math.round(sum(durations, (x) => x) / durations.length) : null,
    avgFirstTokenMs: withFirst.length ? Math.round(sum(withFirst, (x) => x.firstTokenMs) / withFirst.length) : null,
    promptTokens: sum(withUsage, (x) => (x.usage && x.usage.promptTokens) || 0),
    completionTokens: sum(withUsage, (x) => (x.usage && x.usage.completionTokens) || 0),
    totalTokens: sum(withUsage, (x) => (x.usage && x.usage.totalTokens) || 0),
    usageReported: withUsage.length,
    usageMissing: speeches.length - withUsage.length,
  };
}

function buildReportStats(ctx, status) {
  const end = ctx.finishedAt || Date.now();
  return {
    durationMs: Math.max(0, end - ctx.startedAt),
    apiCalls: ctx.stats.apiCalls,
    judgeCalls: ctx.stats.judgeCalls,
    usage: JSON.parse(JSON.stringify(ctx.stats.usage)),
    bySide: {
      red: summarizeSideUsage(ctx.timeline, 'red'),
      blue: summarizeSideUsage(ctx.timeline, 'blue'),
    },
    status,
  };
}

function buildReportFromCtx(ctx, status) {
  const cfg = ctx.config;
  const roundsPlayed = status === 'completed' ? cfg.roundsPlayed : countCompletedRounds(ctx.timeline);
  const redStance = cfg.redStance;
  const contestants = {
    red: { ...cfg.contestants.red, stance: redStance },
    blue: { ...cfg.contestants.blue, stance: otherStance(redStance) },
    judge: { ...cfg.contestants.judge },
  };
  let prediction = null;
  if (ctx.prediction) {
    prediction = {
      choice: ctx.prediction,
      hit: ctx.verdict ? ctx.prediction === ctx.verdict.winner : null,
    };
  }
  return {
    schemaVersion: 1,
    id: ctx.reportId,
    appVersion: ARENA_VERSION,
    createdAt: new Date().toISOString(),
    startedAt: new Date(ctx.startedAt).toISOString(),
    status,
    isDemo: !!ctx.isDemo,
    motion: cfg.motion,
    modeId: cfg.modeId,
    modeName: ctx.mode.name,
    modeGlyph: ctx.mode.glyph,
    modeEn: ctx.mode.en,
    pacing: cfg.pacing,
    scheduledRounds: cfg.scheduledRounds,
    maxRounds: cfg.maxRounds,
    roundsPlayed,
    openingFirst: cfg.openingFirst,
    redStance,
    contestants,
    timeline: JSON.parse(JSON.stringify(ctx.timeline)),
    verdict: ctx.verdict ? JSON.parse(JSON.stringify(ctx.verdict)) : null,
    prediction,
    stats: buildReportStats(ctx, status),
  };
}

function buildDemoReport() {
  const cfg = JSON.parse(JSON.stringify(DEMO_CONFIG));
  const mode = modeById(cfg.modeId);
  const counts = { red: 0, blue: 0 };
  const timeline = DEMO_SPEECHES.map((s) => {
    counts[s.side] += 1;
    const norm = normalizeSpeech(s.content, SPEECH_LIMITS[s.phase]);
    return {
      type: 'speech', side: s.side, phase: s.phase, round: s.round,
      speechNo: counts[s.side], stance: sideStance(s.side, cfg.redStance),
      content: norm.text, capped: norm.capped, chars: norm.chars, rawChars: norm.rawChars,
      durationMs: null, firstTokenMs: null, usage: null,
    };
  });
  const validation = validateJudgePayload(JSON.parse(JSON.stringify(DEMO_JUDGE_RAW)), mode);
  if (validation.issues.length) throw new Error('演示裁判数据非法：' + validation.issues.join(' | '));
  const verdict = verdictFromJudgeValidation(validation, mode);
  const now = new Date().toISOString();
  const contestants = {
    red: { ...cfg.contestants.red, stance: cfg.redStance },
    blue: { ...cfg.contestants.blue, stance: otherStance(cfg.redStance) },
    judge: { ...cfg.contestants.judge },
  };
  return {
    schemaVersion: 1,
    id: `DEMO-${Date.now().toString(36).toUpperCase()}`,
    appVersion: ARENA_VERSION,
    createdAt: now,
    startedAt: now,
    status: 'completed',
    isDemo: true,
    motion: cfg.motion,
    modeId: cfg.modeId,
    modeName: mode.name,
    modeGlyph: mode.glyph,
    modeEn: mode.en,
    pacing: cfg.pacing,
    scheduledRounds: cfg.scheduledRounds,
    maxRounds: cfg.maxRounds,
    roundsPlayed: cfg.roundsPlayed,
    openingFirst: cfg.openingFirst,
    redStance: cfg.redStance,
    contestants,
    timeline,
    verdict,
    prediction: null,
    stats: {
      durationMs: 0,
      apiCalls: 0,
      judgeCalls: 0,
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, reported: 0, notReported: 0 },
      bySide: {
        red: summarizeSideUsage(timeline, 'red'),
        blue: summarizeSideUsage(timeline, 'blue'),
      },
      status: 'demo',
    },
  };
}

function getCtxConfigFromReport(report) {
  return {
    motion: report.motion,
    modeId: report.modeId,
    pacing: report.pacing,
    scheduledRounds: report.scheduledRounds,
    maxRounds: report.maxRounds,
    roundsPlayed: report.roundsPlayed,
    openingFirst: report.openingFirst,
    redStance: report.redStance,
    contestants: {
      red: { id: report.contestants.red.id, family: report.contestants.red.family },
      blue: { id: report.contestants.blue.id, family: report.contestants.blue.family },
      judge: { id: report.contestants.judge.id, family: report.contestants.judge.family },
    },
  };
}

function cloneReport(report) {
  return JSON.parse(JSON.stringify(report));
}
