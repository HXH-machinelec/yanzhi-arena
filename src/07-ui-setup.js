/* ============================================================
 * 言值擂台 · 布阵台界面
 * ============================================================ */

const state = {
  view: 'setup',
  key: '',
  regionId: 'beijing',
  baseUrl: '',
  connected: false,
  models: [],
  modelSource: '',
  selections: { red: null, blue: null, judge: null },
  preflightFailures: {},
  preflightCache: new Set(),
  motion: '',
  redStance: 'pro',
  modeId: 'reason',
  pacing: 'fixed',
  busy: { connect: false, start: false },
  pickerSlot: null,
  pickerShowAll: false,
  history: [],
  currentReport: null,
  reportOrigin: 'live',
  liveCtx: null,
  replayCtx: null,
  toastTimer: null,
};

const SLOT_UI = {
  red: { role: '红方辩手', corner: 'RED CORNER', emptyGlyph: '红' },
  blue: { role: '蓝方辩手', corner: 'BLUE CORNER', emptyGlyph: '蓝' },
  judge: { role: '主审裁判', corner: 'THE JUDGE', emptyGlyph: '衡' },
};
const SLOT_ORDER = ['red', 'blue', 'judge'];

function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function showToast(message, duration = 2600) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('is-show');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.classList.remove('is-show'), duration);
}

function announce(text) {
  const el = $('#srAnnouncer');
  if (el) el.textContent = text;
}

function getRegion() {
  return REGIONS.find((r) => r.id === state.regionId) || REGIONS[0];
}

function getCurrentBaseUrl() {
  const region = getRegion();
  if (region.id === 'custom') return normalizeBaseUrl($('#baseUrlInput').value);
  return region.baseUrl;
}

function updateBaseDisplay() {
  const el = $('#baseUrlDisplay');
  if (!el) return;
  const region = getRegion();
  if (region.id === 'custom') {
    const typed = normalizeBaseUrl($('#baseUrlInput').value);
    el.textContent = typed || '等待填写自定义 Base URL';
  } else {
    el.textContent = region.baseUrl;
  }
}

function updateConnectButtonState() {
  const input = $('#keyInput');
  const btn = $('#connectBtn');
  if (!input || !btn) return;
  const hasKey = input.value.trim().length > 0;
  btn.disabled = state.busy.connect || !hasKey;
  btn.textContent = state.busy.connect ? '接入中…' : state.connected ? '重新接入' : '接入百炼';
}

function setConnState(type, text) {
  const el = $('#connState');
  if (!el) return;
  if (!type) {
    el.removeAttribute('data-state');
    el.textContent = '';
  } else {
    el.dataset.state = type;
    el.textContent = text || '';
  }
}

function clearPreflightUI() {
  const box = $('#preflightBox');
  if (!box) return;
  box.hidden = true;
  box.innerHTML = '';
}

function resetPreflightVisuals() {
  state.preflightFailures = {};
  clearPreflightUI();
  renderModelSlots();
  renderLaunchState();
}

function invalidateConnection(message = '') {
  const had = state.connected || state.models.length > 0;
  state.connected = false;
  state.models = [];
  state.modelSource = '';
  state.selections = { red: null, blue: null, judge: null };
  state.preflightFailures = {};
  clearPreflightUI();
  if (!had) {
    updateModelLockState();
    updateConnectButtonState();
    return;
  }
  setConnState(message ? 'error' : '', message);
  updateModelLockState();
  renderModelSlots();
  renderLaunchState();
  updateConnectButtonState();
}

function applyConnection(models, source) {
  state.connected = true;
  state.models = sortModels(dedupeModels(models));
  state.modelSource = source;
  state.selections = { red: null, blue: null, judge: null };
  state.preflightFailures = {};
  clearPreflightUI();
  updateModelLockState();
  renderModelSlots();
  renderLaunchState();
  updateConnectButtonState();
}

function updateModelLockState() {
  const section = $('#stepModels');
  if (!section) return;
  const locked = !state.connected;
  section.classList.toggle('is-locked', locked);
  section.setAttribute('aria-disabled', String(locked));
  const lockedVeil = $('#modelLocked');
  const body = $('#modelsBody');
  if (lockedVeil) lockedVeil.hidden = !locked;
  if (body) body.hidden = locked;
  const status = $('#modelStepStatus');
  if (status) {
    let text = '未接入';
    let cls = '';
    if (state.connected) {
      if (state.modelSource === 'catalog') {
        text = '候选目录';
        cls = 'warn';
      } else {
        text = `已接入 · ${state.models.length}`;
        cls = 'ok';
      }
    }
    status.textContent = text;
    status.classList.toggle('ok', cls === 'ok');
    status.classList.toggle('warn', cls === 'warn');
  }
  const summary = $('#modelsSummary');
  if (summary) {
    if (!state.connected) {
      summary.textContent = '';
    } else if (state.modelSource === 'catalog') {
      summary.textContent = `模型列表接口没有返回清单：现使用内置候选目录（${state.models.length} 个），可搜索、可手动输入模型 ID；开赛前仍会逐个点验。`;
    } else {
      summary.textContent = `已从当前账号读取 ${state.models.length} 个模型。可按模型 ID、系列或厂商搜索；点将窗里可切换是否显示非对话类模型。`;
    }
  }
}

/* ---------- 验牒 ---------- */

async function handleConnect() {
  if (state.busy.connect) return;
  const key = $('#keyInput').value.trim();
  const baseUrl = getCurrentBaseUrl();
  if (!key) {
    setConnState('error', '请先填写百炼 API Key。');
    return;
  }
  if (!baseUrl) {
    setConnState('error', '请填写业务空间专属 Base URL 后再接入。');
    return;
  }
  const urlProblem = validateBaseUrl(baseUrl);
  if (urlProblem) {
    setConnState('error', urlProblem + '。');
    return;
  }

  state.key = key;
  state.baseUrl = baseUrl;
  if (state.connected) invalidateConnection();
  state.busy.connect = true;
  updateConnectButtonState();
  setConnState('loading', '正在向百炼验牒，并读取你的模型清单…');
  let succeeded = false;
  try {
    let list = [];
    let listError = null;
    try {
      list = await fetchModelList({ key, baseUrl }, { timeoutMs: 30000 });
    } catch (error) {
      if (isAbortError(error)) return;
      listError = error;
    }
    if (key !== $('#keyInput').value.trim() || baseUrl !== getCurrentBaseUrl()) {
      setConnState('', '');
      return;
    }
    if (!listError && list.length > 0) {
      applyConnection(list, 'api');
      setConnState('ok', `已接上百炼，读取到 ${list.length} 个模型。\nKey 只留在本页内存；现在可以开始点将。`);
      succeeded = true;
    } else if ((!listError && list.length === 0) || (listError && [404, 405, 501].includes(listError.status))) {
      const catalog = MODEL_CATALOG.map((item) => makeModelRecord(item, 'catalog')).filter(Boolean);
      applyConnection(catalog, 'catalog');
      setConnState('ok', '接入点可用，但模型列表接口没有返回清单。已切换为内置候选目录；你仍可手动填写模型 ID，开赛前会逐个点验。');
      succeeded = true;
    } else {
      throw listError || new Error('模型列表为空');
    }
  } catch (error) {
    if (isAbortError(error)) return;
    const friendly = error instanceof ArenaApiError
      ? error.friendly
      : '接入失败：' + String(error && error.message ? error.message : error);
    setConnState('error', friendly);
    state.connected = false;
    updateModelLockState();
    renderModelSlots();
  } finally {
    state.busy.connect = false;
    updateConnectButtonState();
    renderLaunchState();
    if (succeeded) {
      if (window.matchMedia('(max-width: 760px)').matches) {
        setTimeout(() => {
          const section = $('#stepModels');
          if (section && state.view === 'setup') section.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
        }, 100);
      }
      announce('接入成功，可以开始点将。');
    }
  }
}

/* ---------- 模型与点将 ---------- */

function familyLabelOf(model) {
  return modelFamilyLabel(model && model.family);
}

function slotStance(slot) {
  if (slot === 'red') return stanceShort(state.redStance);
  if (slot === 'blue') return stanceShort(otherStance(state.redStance));
  return '匿名评审';
}

function renderModelSlots() {
  const wrap = $('#modelSlots');
  if (!wrap) return;
  wrap.innerHTML = SLOT_ORDER.map((slot) => {
    const ui = SLOT_UI[slot];
    const model = state.selections[slot];
    const failed = state.preflightFailures[slot];
    const stance = slotStance(slot);
    const familyText = model ? `${familyLabelOf(model)} · ${stance}` : (slot === 'judge' ? '独立 · 匿名评审' : `${stance} · 等待点将`);
    const price = model ? modelPricing(model) : null;
    const aria = model
      ? `${ui.role}：${model.id}，${stance}，${price.tierLabel}，${price.detail}，点击更换`
      : `选择${ui.role}，${slot === 'judge' ? '尚未选择' : stance}`;
    return `<button type="button" class="model-slot" data-slot="${slot}" aria-label="${escapeHtml(aria)}"${failed ? ' data-invalid="true"' : ''}>
      <span class="slot-role">${ui.corner}<strong>${ui.role}</strong></span>
      <span class="slot-avatar${model ? ' has-avatar' : ''}">${model ? avatarMarkup(model.family, model.id) : escapeHtml(ui.emptyGlyph)}</span>
      <span class="slot-name${model ? '' : ' is-empty'}">${model ? escapeHtml(model.id) : '等待点将'}</span>
      <span class="slot-family">${escapeHtml(familyText)}</span>
      ${price ? `<span class="slot-price tier-${price.tier}" title="${escapeHtml(price.detail)}">${escapeHtml(price.tierLabel)} · ${escapeHtml(price.compact)}</span>` : ''}
      ${failed ? '<span class="slot-warning">点验未过 · 点击更换</span>' : `<span class="slot-action">${model ? '更换 ⇄' : '＋ 点将'}</span>`}
    </button>`;
  }).join('');
}

function modelMatchesQuery(model, query) {
  if (!query) return true;
  const hay = `${model.id} ${familyLabelOf(model)} ${FAMILY_META[model.family] ? FAMILY_META[model.family].en : ''} ${model.ownedBy || ''}`.toLowerCase();
  return query.split(/\s+/).every((part) => hay.includes(part));
}

function openModelPicker(slot) {
  if (state.busy.start) {
    showToast('模型正在点验，稍等片刻。');
    return;
  }
  if (!state.connected) {
    showToast('先验牒，再点将。');
    return;
  }
  state.pickerSlot = slot;
  state.pickerShowAll = false;
  const dialog = $('#modelDialog');
  const search = $('#pickerSearch');
  const showAll = $('#pickerShowAll');
  const manual = $('#pickerManual');
  search.value = '';
  manual.value = '';
  $('#pickerManualError').textContent = '';
  showAll.setAttribute('aria-pressed', 'false');
  renderPickerResults();
  dialog.showModal();
  try { search.focus(); } catch (_) {}
}

function renderPickerResults() {
  const slot = state.pickerSlot;
  if (!slot) return;
  const ui = SLOT_UI[slot];
  const queryRaw = $('#pickerSearch').value.trim();
  const query = queryRaw.toLowerCase();
  const all = sortModels(state.models);
  const textModels = all.filter((m) => isLikelyChatModel(m.id));
  const baseList = state.pickerShowAll ? all : textModels;
  const matched = baseList.filter((m) => modelMatchesQuery(m, query));
  const usedBy = {};
  for (const otherSlot of SLOT_ORDER) {
    if (otherSlot !== slot && state.selections[otherSlot]) usedBy[state.selections[otherSlot].id] = otherSlot;
  }
  const current = state.selections[slot];
  const title = $('#pickerTitle');
  if (title) title.textContent = `点将 · ${ui.role}`;
  const roleExtra = slot === 'judge' ? '独立匿名主审，不看品牌' : `${slotStance(slot)} · 与另一方交锋`;
  $('#pickerCurrent').innerHTML = `正在为 <strong>${escapeHtml(ui.role)}</strong> 选将（${escapeHtml(roleExtra)}）。当前：${current ? `<code>${escapeHtml(current.id)}</code>` : '尚未选择'}。`;

  const hiddenCount = Math.max(0, all.length - textModels.length);
  const countParts = [`${matched.length} 个结果`];
  if (queryRaw) countParts.push(`搜索“${queryRaw}”`);
  if (!state.pickerShowAll && hiddenCount > 0) countParts.push(`已隐藏 ${hiddenCount} 个非对话类`);
  if (state.pickerShowAll && hiddenCount > 0) countParts.push('含非对话类，仅供手动点选');
  if (state.modelSource === 'catalog') countParts.push('候选目录 · 开赛前点验');
  $('#pickerCount').textContent = countParts.join(' · ');

  const results = $('#pickerResults');
  if (!matched.length) {
    const message = !all.length
      ? '模型清单是空的。可在下方手动填写模型 ID。'
      : !textModels.length && !state.pickerShowAll
        ? '清单中没有识别为文本对话的模型。点「显示全部」看看，或在下方手动填写 ID。'
        : '没有匹配的模型。换个关键词，或在下方手动填写模型 ID。';
    results.innerHTML = `<div class="picker-empty">${message}</div>`;
    return;
  }
  let html = '';
  let lastFamily = '';
  for (const m of matched) {
    if (m.family !== lastFamily) {
      lastFamily = m.family;
      const fm = FAMILY_META[m.family] || FAMILY_META.other;
      html += `<div class="picker-group-label">${escapeHtml(fm.name)} · ${escapeHtml(fm.en)}</div>`;
    }
    const usedSlot = usedBy[m.id];
    const selected = current && current.id === m.id;
    const disabled = !!usedSlot;
    const badge = selected ? '当前' : usedSlot ? `已任${SLOT_UI[usedSlot].role}` : '';
    const price = modelPricing(m);
    const sourceTag = m.source === 'catalog' ? ' · 候选' : m.source === 'manual' ? ' · 手动' : '';
    const sub = `${familyLabelOf(m)}${sourceTag} · ${price.detail}`;
    html += `<button type="button" class="model-row" data-model-id="${escapeHtml(m.id)}" aria-selected="${selected ? 'true' : 'false'}"${disabled ? ' disabled' : ''} aria-label="${escapeHtml(`${m.id}，${price.tierLabel}，${price.detail}`)}">
      ${avatarMarkup(m.family, m.id)}
      <span class="mr-info"><span class="mr-id">${escapeHtml(m.id)}</span><span class="mr-sub">${escapeHtml(sub)}</span></span>
      <span class="mr-side"><span class="mr-price tier-${price.tier}" title="${escapeHtml(price.detail)}">${escapeHtml(price.tierLabel)}</span>${badge ? `<span class="mr-badge">${escapeHtml(badge)}</span>` : ''}</span>
    </button>`;
  }
  results.innerHTML = html;
  results.scrollTop = 0;
}

function chooseModelForSlot(slot, model) {
  if (!slot || !model) return;
  for (const other of SLOT_ORDER) {
    if (other !== slot && state.selections[other] && state.selections[other].id === model.id) {
      $('#pickerManualError').textContent = `这个模型已经担任${SLOT_UI[other].role}，三席不能重复。`;
      return;
    }
  }
  state.selections[slot] = model;
  state.preflightFailures = {};
  clearPreflightUI();
  renderModelSlots();
  renderLaunchState();
  const dialog = $('#modelDialog');
  if (dialog.open) dialog.close();
  const slotEl = document.querySelector(`.model-slot[data-slot="${slot}"]`);
  if (slotEl) slotEl.focus();
  announce(`已为${SLOT_UI[slot].role}选择 ${model.id}`);
}

function chooseManualModel() {
  const input = $('#pickerManual');
  const errorEl = $('#pickerManualError');
  const id = input.value.trim();
  errorEl.textContent = '';
  if (!id) {
    errorEl.textContent = '请填写模型 ID。';
    input.focus();
    return;
  }
  if (/\s/.test(id)) {
    errorEl.textContent = '模型 ID 中不能包含空格。';
    input.focus();
    return;
  }
  if (id.length > 160) {
    errorEl.textContent = '模型 ID 太长了，请检查是否粘贴了多余内容。';
    input.focus();
    return;
  }
  const slot = state.pickerSlot;
  if (!slot) return;
  for (const other of SLOT_ORDER) {
    if (other !== slot && state.selections[other] && state.selections[other].id === id) {
      errorEl.textContent = `这个模型已经担任${SLOT_UI[other].role}，三席不能重复。`;
      return;
    }
  }
  let model = state.models.find((m) => m.id === id);
  if (!model) {
    model = makeModelRecord({ id }, 'manual');
    state.models.push(model);
  }
  chooseModelForSlot(slot, model);
}

function swapRedBlueModels() {
  if (state.busy.start) return;
  if (!state.selections.red && !state.selections.blue) {
    showToast('红方蓝方都还没有选将。');
    return;
  }
  const r = state.selections.red;
  state.selections.red = state.selections.blue;
  state.selections.blue = r;
  state.preflightFailures = {};
  clearPreflightUI();
  renderModelSlots();
  renderLaunchState();
  showToast('红方与蓝方已对调。');
}

/* ---------- 论题、模式、赛制 ---------- */

function updateMotionCount() {
  const input = $('#motionInput');
  const counter = $('#motionCount');
  if (!input || !counter) return;
  const count = visibleCharCount(input.value);
  counter.textContent = `${count} / ${APP.maxMotionChars}`;
  state.motion = input.value.trim();
  updateStanceUI();
}

function setMotionText(text) {
  const input = $('#motionInput');
  input.value = Array.from(String(text || '')).slice(0, APP.maxMotionChars).join('');
  updateMotionCount();
  input.focus({ preventScroll: true });
}

function pickRandomTopic() {
  const current = $('#motionInput').value.trim();
  const pool = TOPICS.filter((t) => t.text !== current);
  const pick = pool[Math.floor(Math.random() * pool.length)] || TOPICS[0];
  setMotionText(pick.text);
}

function renderTopics() {
  const wrap = $('#topicSamples');
  if (!wrap) return;
  wrap.innerHTML = SAMPLE_TOPICS.map((text) =>
    `<button type="button" class="topic-chip" data-topic="${escapeHtml(text)}">${escapeHtml(text)}</button>`
  ).join('');
}

function updateStanceUI() {
  const text = $('#stanceText');
  if (text) {
    const motionInput = $('#motionInput');
    const motion = motionInput ? motionInput.value.trim() : '';
    const redStance = state.redStance;
    const blueStance = otherStance(redStance);
    const redClaim = motion ? stanceClaimText(motion, redStance) : '等待填写论题';
    const blueClaim = motion ? stanceClaimText(motion, blueStance) : '等待填写论题';
    text.innerHTML = `<span class="stance-side red"><b>红方 · ${escapeHtml(stanceLabel(redStance))}</b><em>主张：${escapeHtml(redClaim)}</em></span><span class="stance-vs">VS</span><span class="stance-side blue"><b>蓝方 · ${escapeHtml(stanceLabel(blueStance))}</b><em>主张：${escapeHtml(blueClaim)}</em></span>`;
  }
  renderModelSlots();
  renderLaunchState();
}

function renderModeUI() {
  const grid = $('#modeGrid');
  if (!grid) return;
  grid.innerHTML = MODE_ORDER.map((id) => {
    const mode = MODES[id];
    const active = state.modeId === id;
    return `<button type="button" class="mode-card" data-mode="${id}" aria-pressed="${active ? 'true' : 'false'}" aria-label="${escapeHtml(mode.name)}模式：${escapeHtml(mode.tagline)}">
      <span class="mode-glyph" aria-hidden="true">${escapeHtml(mode.glyph)}</span>
      <span class="mode-text"><strong>${escapeHtml(mode.name)}</strong><small>${escapeHtml(mode.tagline)}</small></span>
    </button>`;
  }).join('');
  const mode = modeById(state.modeId);
  const detail = $('#modeDetail');
  if (detail) {
    detail.innerHTML = `<p><strong>${escapeHtml(mode.name)}模式：</strong>${escapeHtml(mode.desc)}<span class="mode-judge">裁判重点：${escapeHtml(mode.judgeFocus)}</span></p>`;
  }
  renderPacingUI();
  renderLaunchState();
}

function renderPacingUI() {
  const grid = $('#pacingGrid');
  if (!grid) return;
  grid.innerHTML = `<button type="button" class="pace-card" data-pacing="fixed" aria-pressed="${state.pacing === 'fixed' ? 'true' : 'false'}">
      <span class="pace-radio" aria-hidden="true"></span>
      <span><span class="pace-name">三鼓定音</span><span class="pace-desc">固定 3 回合 · 每回合双方各一席<br>正赛约 11 次调用</span></span>
    </button>
    <button type="button" class="pace-card" data-pacing="judge" aria-pressed="${state.pacing === 'judge' ? 'true' : 'false'}">
      <span class="pace-radio" aria-hidden="true"></span>
      <span><span class="pace-name">主审控场</span><span class="pace-desc">至少 2 回合、最多 4 回合<br>主审在回合间决定去留 · 正赛约 10–15 次</span></span>
    </button>`;
  const note = $('#pacingNote');
  if (note) {
    note.textContent = state.pacing === 'judge'
      ? '主审会先听完第 2 回合，再决定收束还是加赛；最多打到第 4 回合。控场判断会多花几次调用，赛前会显示实际消耗。'
      : '立论 2 次 + 交锋 6 次 + 结辩 2 次 + 宣判 1 次 = 正赛 11 次调用。无论哪种赛制，开赛前还会对三位模型各做一次极小的点验（已点验过的会跳过）。';
  }
  renderLaunchState();
}

function updateLaunchUiState() {
  const btn = $('#startBtn');
  if (!btn) return;
  const info = getSetupReadiness();
  btn.disabled = !info.ok || state.busy.start || state.busy.connect;
  const label = btn.querySelector('span');
  if (label) label.textContent = state.busy.start ? '赛前点验中…' : '击鼓开战';
  btn.setAttribute('aria-busy', state.busy.start ? 'true' : 'false');
}

function renderLaunchState() {
  const title = $('#launchTitle');
  const hint = $('#launchHint');
  const facts = $('#launchFacts');
  if (!title || !hint || !facts) return;
  const info = getSetupReadiness();
  const mode = modeById(state.modeId);
  const pacingLabel = state.pacing === 'judge' ? '主审控场 · 最多四回合' : '固定三轮';
  const failedSlots = Object.keys(state.preflightFailures);
  const countText = state.pacing === 'judge' ? '正赛约 10–15 次调用' : '正赛约 11 次调用';
  const factList = [];
  if (state.selections.red) factList.push(`红方 · ${motionPreview(state.selections.red.id, 22)}`);
  if (state.selections.blue) factList.push(`蓝方 · ${motionPreview(state.selections.blue.id, 22)}`);
  if (state.selections.judge) factList.push(`主审 · ${motionPreview(state.selections.judge.id, 22)}`);
  factList.push(`${mode.name}模式`);
  factList.push(pacingLabel);
  facts.innerHTML = factList.map((t) => `<span>${escapeHtml(t)}</span>`).join('');

  if (info.ok && failedSlots.length) {
    title.textContent = '点验未过，先换个将。';
    hint.textContent = '有模型没有通过赛前点验。可以点“击鼓开战”重试，或直接更换模型；下面的点验结果里有原因。';
  } else if (info.ok) {
    title.textContent = '布阵已成，请击鼓。';
    hint.textContent = `已齐备：${mode.name}模式 · ${pacingLabel}。${countText}；开赛前最多 3 次迷你点验（本会话已点验过的模型会跳过）。`;
  } else if (!state.connected) {
    title.textContent = '布阵未成。';
    hint.textContent = info.issues.join(' ');
  } else {
    title.textContent = '还差一步。';
    hint.textContent = info.issues.join(' ');
  }
  updateLaunchUiState();
}

function getSetupReadiness() {
  const issues = [];
  const missing = [];
  if (!state.connected) issues.push('先完成验牒并接入百炼。');
  else {
    for (const slot of SLOT_ORDER) {
      if (!state.selections[slot]) missing.push(SLOT_UI[slot].role);
    }
    if (missing.length) issues.push(`还差：${missing.join('、')}。`);
    const ids = SLOT_ORDER.map((slot) => state.selections[slot] && state.selections[slot].id).filter(Boolean);
    if (ids.length === 3 && new Set(ids).size < 3) issues.push('红方、蓝方和主审必须是三个不同模型。');
  }
  const motion = $('#motionInput') ? $('#motionInput').value.trim() : '';
  const count = visibleCharCount(motion);
  if (!motion) issues.push('还没写本场论题。');
  else if (count < APP.minMotionChars) issues.push(`论题太短了，至少写 ${APP.minMotionChars} 个字。`);
  else if (count > APP.maxMotionChars) issues.push(`论题超过 ${APP.maxMotionChars} 字，请精简。`);
  return { ok: issues.length === 0, issues, missing, motion };
}

function buildSetupBattle() {
  const info = getSetupReadiness();
  if (!info.ok) return { ok: false, message: info.issues[0] || '布阵还没完成。' };
  const key = $('#keyInput').value.trim();
  if (!key) return { ok: false, message: 'Key 不见了，请重新填写并接入。' };
  const baseUrl = state.baseUrl;
  if (!baseUrl) return { ok: false, message: '缺少接入点，请重新接入百炼。' };
  const config = {
    motion: info.motion,
    modeId: state.modeId,
    pacing: state.pacing,
    scheduledRounds: APP.fixedRounds,
    maxRounds: state.pacing === 'judge' ? APP.judgeMaxRounds : APP.fixedRounds,
    roundsPlayed: 0,
    openingFirst: Math.random() < 0.5 ? 'red' : 'blue',
    redStance: state.redStance,
    contestants: {
      red: { id: state.selections.red.id, family: state.selections.red.family },
      blue: { id: state.selections.blue.id, family: state.selections.blue.family },
      judge: { id: state.selections.judge.id, family: state.selections.judge.family },
    },
  };
  return { ok: true, config, auth: { key, baseUrl } };
}

/* ---------- 赛前点验 ---------- */

function preflightRowMarkup(slot, model) {
  return `<div class="preflight-item" data-slot="${slot}" data-state="pending">
    <span class="pf-icon" aria-hidden="true">·</span>
    <span><strong>${SLOT_UI[slot].role} · ${escapeHtml(model.id)}</strong><small>等待点验…</small></span>
  </div>`;
}

function updatePreflightRow(slot, stateName, htmlText, icon, titleExtra = '') {
  const row = document.querySelector(`.preflight-item[data-slot="${slot}"]`);
  if (!row) return;
  row.dataset.state = stateName;
  const iconEl = row.querySelector('.pf-icon');
  if (iconEl) iconEl.textContent = icon;
  const strong = row.querySelector('strong');
  if (strong && titleExtra) strong.textContent = titleExtra;
  const small = row.querySelector('small');
  if (small) small.textContent = htmlText;
}

function renderPreflightProgress(slots) {
  const box = $('#preflightBox');
  if (!box) return;
  box.hidden = false;
  box.innerHTML = `<div class="preflight-head"><span class="spinner" aria-hidden="true"></span> 赛前点验 · 三位模型各发一条极小请求</div>${slots.map((slot) => preflightRowMarkup(slot, state.selections[slot])).join('')}`;
}

function handlePreflightFailureResults(results, slots) {
  const failedSlots = slots.filter((slot) => !results[slot].ok);
  state.preflightFailures = {};
  for (const slot of failedSlots) {
    const r = results[slot];
    state.preflightFailures[slot] = r;
  }
  renderModelSlots();
  renderLaunchState();
  if (failedSlots.length) {
    if (window.matchMedia('(max-width: 760px)').matches) {
      setTimeout(() => {
        const box = $('#preflightBox');
        if (box && !box.hidden) box.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
      }, 60);
    }
    announce('有模型未通过点验，请查看结果。');
  }
}

async function handleStartClick() {
  if (state.busy.start) return;
  const built = buildSetupBattle();
  if (!built.ok) {
    showToast(built.message);
    renderLaunchState();
    return;
  }
  const { config, auth } = built;
  const slots = SLOT_ORDER;
  const setupMain = $('#setupMain');
  const signature = JSON.stringify({ key: auth.key, baseUrl: auth.baseUrl, selections: state.selections });
  state.busy.start = true;
  state.preflightFailures = {};
  clearPreflightUI();
  renderModelSlots();
  updateLaunchUiState();
  if (setupMain) {
    setupMain.setAttribute('inert', '');
    setupMain.setAttribute('aria-busy', 'true');
  }
  renderPreflightProgress(slots);
  let shouldStart = false;
  try {
    const results = {};
    for (const slot of slots) {
      const model = state.selections[slot];
      const cacheKey = `${auth.baseUrl}|${hashString(auth.key)}|${model.id}`;
      if (state.preflightCache.has(cacheKey)) {
        results[slot] = { ok: true, cached: true, durationMs: 0 };
        updatePreflightRow(slot, 'ok', '已在本会话点验过，跳过重复调用。', '✓');
        continue;
      }
      updatePreflightRow(slot, 'run', '正在发送 1 条极小请求，确认模型可达…', '…');
      const res = await preflightModel(auth, model.id);
      results[slot] = res;
      if (res.ok) {
        const note = (res.warning ? `${res.warning}\n` : '') + `点验通过 · ${formatMs(res.durationMs)}`;
        updatePreflightRow(slot, 'ok', note, '✓');
      } else {
        const detail = [res.friendly || '点验失败', res.requestId ? `request_id: ${res.requestId}` : ''].filter(Boolean).join('\n');
        updatePreflightRow(slot, 'fail', detail, '×');
      }
    }
    const afterSignature = JSON.stringify({ key: $('#keyInput').value.trim(), baseUrl: state.baseUrl, selections: state.selections });
    if (signature !== afterSignature) {
      showToast('布阵在点验期间发生了变化，请重新点验。');
      return;
    }
    const failedSlots = slots.filter((slot) => !results[slot].ok);
    handlePreflightFailureResults(results, slots);
    if (!failedSlots.length) {
      for (const slot of slots) state.preflightCache.add(`${auth.baseUrl}|${hashString(auth.key)}|${state.selections[slot].id}`);
      state.busy.start = false;
      if (setupMain) {
        setupMain.removeAttribute('inert');
        setupMain.removeAttribute('aria-busy');
      }
      shouldStart = true;
      announce('点验通过，即将开战。');
      startLiveBattle(config, auth);
    } else {
      showToast('有模型未通过点验，点验结果已写在下面。');
    }
  } catch (error) {
    if (!isAbortError(error)) {
      const box = $('#preflightBox');
      if (box) {
        box.hidden = false;
        box.innerHTML = `<div class="preflight-head"><span class="preflight-warn" aria-hidden="true">!</span> 点验意外中断</div><p class="field-hint">${escapeHtml(error && error.message ? error.message : String(error))}</p>`;
      }
      showToast('点验意外中断，请再点一次击鼓。');
    }
  } finally {
    if (state.view === 'setup') {
      state.busy.start = false;
      if (setupMain) {
        setupMain.removeAttribute('inert');
        setupMain.removeAttribute('aria-busy');
      }
      updateLaunchUiState();
      if (!shouldStart) renderLaunchState();
    }
  }
}

/* ---------- 往期战报 ---------- */

function loadHistory() {
  try {
    const raw = localStorage.getItem(APP.historyKey);
    if (!raw) return;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return;
    state.history = arr.filter((r) => r && typeof r === 'object' && r.id && r.motion && Array.isArray(r.timeline)).slice(0, APP.historyLimit);
  } catch (_) {
    state.history = [];
  }
}

function persistHistory() {
  try {
    localStorage.setItem(APP.historyKey, JSON.stringify(state.history));
    return true;
  } catch (_) {
    return false;
  }
}

function saveReportToHistory(report) {
  if (!report || report.isDemo) return;
  state.history = [cloneReport(report), ...state.history.filter((r) => r.id !== report.id)].slice(0, APP.historyLimit);
  let ok = persistHistory();
  if (!ok) {
    state.history = state.history.slice(0, 2);
    ok = persistHistory();
  }
  if (!ok) showToast('浏览器本地存储不可用，这场战报没能写入战报簿。');
  renderHistory();
}

function historyWinner(report) {
  if (report.status === 'aborted') return { text: '未完赛', cls: 'draw' };
  const w = report.verdict && report.verdict.winner;
  if (w === 'red') return { text: '红方胜', cls: 'red' };
  if (w === 'blue') return { text: '蓝方胜', cls: 'blue' };
  return { text: '平局', cls: 'draw' };
}

function renderHistory() {
  const list = $('#historyList');
  if (!list) return;
  const clearBtn = $('#clearHistoryBtn');
  if (clearBtn) clearBtn.disabled = state.history.length === 0;
  if (!state.history.length) {
    list.innerHTML = '<p class="history-empty">尚无完赛战报。打一场，或者先看演示赛；完赛后这里会留下可回放的记录。</p>';
    return;
  }
  list.innerHTML = state.history.map((report) => {
    const win = historyWinner(report);
    return `<button type="button" class="history-item" data-report-id="${escapeHtml(report.id)}">
      <span class="hi-top"><span>${escapeHtml(formatShortDate(report.createdAt))}</span><span class="hi-win-${win.cls}">${escapeHtml(win.text)}</span></span>
      <strong>${escapeHtml(report.motion)}</strong>
      <span class="hi-bottom"><span>${escapeHtml(report.modeName || modeById(report.modeId).name)}模式</span><span>${report.isDemo ? '演示' : `${report.roundsPlayed || 0} 回合`}</span></span>
    </button>`;
  }).join('');
}

async function handleHistoryClick(event) {
  const btn = event.target.closest('.history-item');
  if (!btn) return;
  const report = state.history.find((r) => r.id === btn.dataset.reportId);
  if (!report) {
    showToast('这条战报已经不在战报簿里了。');
    return;
  }
  openReport(report, { origin: 'history' });
}

async function handleClearHistory() {
  if (!state.history.length) return;
  const ok = await askConfirm({
    eyebrow: 'CLEAR THE ARCHIVE',
    title: '清空往期战报？',
    text: '这台设备上保存的所有战报和回放记录都会被删除，无法恢复。',
    confirmLabel: '确认清空',
    cancelLabel: '保留',
    danger: true,
  });
  if (!ok) return;
  state.history = [];
  try { localStorage.removeItem(APP.historyKey); } catch (_) {}
  renderHistory();
  showToast('往期战报已清空。');
}

/* ---------- 初始化与事件 ---------- */

function initSetupUI() {
  const heroRed = $('#heroRedAvatar');
  const heroBlue = $('#heroBlueAvatar');
  if (heroRed) heroRed.innerHTML = avatarMarkup('qwen', 'hero-red');
  if (heroBlue) heroBlue.innerHTML = avatarMarkup('deepseek', 'hero-blue');
  const versionEl = $('#footerVersion');
  if (versionEl) versionEl.textContent = 'v' + ARENA_VERSION;
  loadHistory();
  renderTopics();
  renderHistory();
  updateBaseDisplay();
  updateModelLockState();
  renderModelSlots();
  renderModeUI();
  renderPacingUI();
  updateStanceUI();
  updateConnectButtonState();
  renderLaunchState();

  const keyInput = $('#keyInput');
  const regionSelect = $('#regionSelect');
  const baseUrlInput = $('#baseUrlInput');
  const keyToggle = $('#keyToggle');
  const connectBtn = $('#connectBtn');
  const motionInput = $('#motionInput');

  keyInput.addEventListener('input', () => {
    state.key = keyInput.value.trim();
    if (state.connected) invalidateConnection();
    if (!state.connected && $('#connState').dataset.state === 'error') setConnState('', '');
    updateConnectButtonState();
    renderLaunchState();
  });
  keyInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!connectBtn.disabled) connectBtn.click();
    }
  });
  keyToggle.addEventListener('click', () => {
    const showing = keyInput.type === 'text';
    keyInput.type = showing ? 'password' : 'text';
    keyToggle.textContent = showing ? '显示' : '隐藏';
    keyToggle.setAttribute('aria-label', showing ? '显示 Key' : '隐藏 Key');
  });
  regionSelect.addEventListener('change', () => {
    state.regionId = regionSelect.value;
    $('#customBaseWrap').hidden = state.regionId !== 'custom';
    updateBaseDisplay();
    if (state.connected) invalidateConnection('接入地域或 Base URL 已改变，请重新接入。');
    else setConnState('', '');
    updateConnectButtonState();
    renderLaunchState();
  });
  baseUrlInput.addEventListener('input', () => {
    updateBaseDisplay();
    if (state.connected) invalidateConnection('Base URL 已改变，请重新接入。');
    else if ($('#connState').dataset.state === 'error') setConnState('', '');
    updateConnectButtonState();
    renderLaunchState();
  });
  baseUrlInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!connectBtn.disabled) connectBtn.click();
    }
  });
  connectBtn.addEventListener('click', handleConnect);

  $('#modelSlots').addEventListener('click', (event) => {
    const btn = event.target.closest('.model-slot');
    if (!btn) return;
    openModelPicker(btn.dataset.slot);
  });
  $('#swapModelsBtn').addEventListener('click', swapRedBlueModels);
  $('#pickerClose').addEventListener('click', () => $('#modelDialog').close());
  $('#modelDialog').addEventListener('click', (event) => {
    if (event.target === $('#modelDialog')) $('#modelDialog').close();
  });
  $('#modelDialog').addEventListener('close', () => { state.pickerSlot = null; });
  $('#pickerSearch').addEventListener('input', renderPickerResults);
  $('#pickerShowAll').addEventListener('click', () => {
    state.pickerShowAll = !state.pickerShowAll;
    $('#pickerShowAll').setAttribute('aria-pressed', String(state.pickerShowAll));
    renderPickerResults();
  });
  $('#pickerResults').addEventListener('click', (event) => {
    const row = event.target.closest('.model-row');
    if (!row || row.disabled) return;
    const model = state.models.find((m) => m.id === row.dataset.modelId);
    if (model) chooseModelForSlot(state.pickerSlot, model);
  });
  $('#pickerManualBtn').addEventListener('click', chooseManualModel);
  $('#pickerManual').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      chooseManualModel();
    }
  });

  motionInput.addEventListener('input', updateMotionCount);
  $('#topicSamples').addEventListener('click', (event) => {
    const chip = event.target.closest('.topic-chip');
    if (!chip) return;
    setMotionText(chip.dataset.topic || '');
  });
  $('#randomTopicBtn').addEventListener('click', pickRandomTopic);
  $('#swapSidesBtn').addEventListener('click', () => {
    if (state.busy.start) return;
    state.redStance = otherStance(state.redStance);
    updateStanceUI();
    showToast(`已换边：红方现在${stanceShort(state.redStance)}。`);
  });

  $('#modeGrid').addEventListener('click', (event) => {
    const btn = event.target.closest('.mode-card');
    if (!btn || state.busy.start) return;
    state.modeId = btn.dataset.mode;
    renderModeUI();
    renderLaunchState();
  });
  $('#pacingGrid').addEventListener('click', (event) => {
    const btn = event.target.closest('.pace-card');
    if (!btn || state.busy.start) return;
    state.pacing = btn.dataset.pacing;
    renderPacingUI();
    renderLaunchState();
  });
  $('#startBtn').addEventListener('click', handleStartClick);
  $('#demoBtn').addEventListener('click', () => {
    if (state.busy.start) {
      showToast('先等这一轮点验结束。');
      return;
    }
    startDemoBattle();
  });
  $('#historyList').addEventListener('click', handleHistoryClick);
  $('#clearHistoryBtn').addEventListener('click', handleClearHistory);
}
