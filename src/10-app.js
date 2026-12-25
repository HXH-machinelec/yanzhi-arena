/* ============================================================
 * 言值擂台 · 应用入口与导航
 * ============================================================ */

let confirmResolve = null;

function askConfirm(options = {}) {
  const dialog = $('#confirmDialog');
  if (!dialog) return Promise.resolve(false);
  if (dialog.open) return Promise.resolve(false);
  const eyebrow = $('#confirmEyebrow');
  const title = $('#confirmTitle');
  const text = $('#confirmText');
  const okBtn = $('#confirmOk');
  const cancelBtn = $('#confirmCancel');
  eyebrow.textContent = options.eyebrow || 'HOLD THE DRUM';
  title.textContent = options.title || '确认？';
  text.textContent = options.text || '';
  okBtn.textContent = options.confirmLabel || '确认';
  cancelBtn.textContent = options.cancelLabel || '取消';
  okBtn.classList.toggle('button-danger', !!options.danger);
  okBtn.classList.toggle('button-primary', !options.danger);
  return new Promise((resolve) => {
    confirmResolve = resolve;
    dialog.showModal();
    try { cancelBtn.focus({ preventScroll: true }); } catch (_) {}
  });
}

function finishConfirm(value) {
  const dialog = $('#confirmDialog');
  const resolve = confirmResolve;
  confirmResolve = null;
  if (dialog && dialog.open) dialog.close();
  if (typeof resolve === 'function') resolve(!!value);
}

function initConfirmDialog() {
  const dialog = $('#confirmDialog');
  if (!dialog) return;
  $('#confirmOk').addEventListener('click', () => finishConfirm(true));
  $('#confirmCancel').addEventListener('click', () => finishConfirm(false));
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    finishConfirm(false);
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) finishConfirm(false);
  });
  dialog.addEventListener('close', () => {
    if (confirmResolve) finishConfirm(false);
  });
}

function initRulesDialog() {
  const dialog = $('#rulesDialog');
  if (!dialog) return;
  $('#navRules').addEventListener('click', () => {
    if (!dialog.open) dialog.showModal();
  });
  $('#rulesClose').addEventListener('click', () => {
    if (dialog.open) dialog.close();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}

function showView(view) {
  state.view = view;
  document.body.dataset.view = view;
  const setup = $('#setupView');
  const battle = $('#battleView');
  const report = $('#reportView');
  if (setup) setup.hidden = view !== 'setup';
  if (battle) battle.hidden = view !== 'battle';
  if (report) report.hidden = view !== 'report';
  if (view === 'battle') {
    document.title = '现场 · 言值擂台';
  } else if (view === 'report') {
    document.title = '战报 · 言值擂台';
  } else {
    document.title = '言值擂台 · AI 辩论直播赛';
  }
  if (view !== 'battle') {
    const follow = $('#followLiveBtn');
    if (follow) follow.hidden = true;
    const confetti = $('#confettiLayer');
    if (confetti) confetti.innerHTML = '';
  }
  window.scrollTo(0, 0);
}

function goSetup() {
  const verdict = $('#verdictDialog');
  if (verdict && verdict.open) verdict.close();
  closePosterDialog();
  teardownBattleState();
  state.currentReport = null;
  state.reportOrigin = 'setup';
  showView('setup');
  renderHistory();
  updateModelLockState();
  renderModelSlots();
  renderLaunchState();
  updateConnectButtonState();
}

function handleBrandClick() {
  if (state.view === 'battle') {
    const ctx = getActiveCtx();
    if (ctx && !ctx._finished) {
      showToast('这场比赛还在进行。请使用擂台上的中止 / 退出按钮。');
      return;
    }
    if (ctx) {
      handleBattleAbortClick();
      return;
    }
    goSetup();
    return;
  }
  if (state.view === 'setup') {
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  } else {
    goSetup();
  }
}

function handleNavHistory() {
  if (state.view === 'battle') {
    showToast('先结束或退出当前对局，再翻往期战报。');
    return;
  }
  if (state.view !== 'setup') {
    goSetup();
  }
  const target = () => {
    const section = $('#historySection');
    if (section) section.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  };
  if (prefersReducedMotion()) target();
  else setTimeout(target, 70);
}

function initNavigationExtras() {
  const brand = $('#brandHome');
  if (brand) brand.addEventListener('click', handleBrandClick);
  const navHistory = $('#navHistory');
  if (navHistory) navHistory.addEventListener('click', handleNavHistory);
  window.addEventListener('beforeunload', (event) => {
    const ctx = getActiveCtx();
    if (state.view === 'battle' && ctx && !ctx._finished && !ctx.isReplay) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
}

function initApp() {
  initSetupUI();
  initBattleUI();
  initReportUI();
  initConfirmDialog();
  initRulesDialog();
  initNavigationExtras();

  const params = new URLSearchParams(location.search || '');
  if (params.get('demo') === '1') {
    setTimeout(() => startDemoBattle(), 80);
  }

  if (params.get('test') === '1') {
    window.__yanzhiTest = {
      state,
      getActiveCtx,
      startDemoBattle,
      startReplayBattle,
      replayReport,
      openReport,
      openVerdictDialog,
      goSetup,
      buildDemoReport,
      buildSetupBattle,
      buildJudgeMessages,
      buildDebaterMessages,
      validateJudgePayload,
      validatePacePayload,
      normalizeSpeech,
      buildReportMarkdown,
      buildReportSummaryText,
      buildPosterCanvas,
      createPosterBlob,
      renderReportView,
      modeById,
      fillTestCatalog: () => {
        state.connected = true;
        state.models = MODEL_CATALOG.map((item) => makeModelRecord(item, 'catalog')).filter(Boolean);
        state.modelSource = 'catalog';
        updateModelLockState();
        updateStanceUI();
      },
      openModelPicker,
    };
  }
}

initApp();
