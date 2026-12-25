/* ============================================================
 * 言值擂台 · 战报、判词与导出
 * ============================================================ */

function pacingLabelOf(report) {
  if (report.pacing === 'judge') return `主审控场 · 最多 ${report.maxRounds || 4} 回合`;
  return `固定 ${report.roundsPlayed || report.scheduledRounds || APP.fixedRounds} 回合`;
}

function reportMode(report) {
  return modeById(report.modeId);
}

function reportWinnerInfo(report) {
  const verdict = report.verdict;
  const aborted = report.status === 'aborted' || !verdict;
  if (aborted) {
    return { aborted: true, cls: 'draw', seal: '止', plain: '未完赛', titleHtml: '比赛<em class="draw">未完赛</em>', side: null };
  }
  if (verdict.winner === 'red') {
    return { aborted: false, cls: '', seal: '胜', plain: '红方胜', titleHtml: '<em>红方</em>胜', side: 'red' };
  }
  if (verdict.winner === 'blue') {
    return { aborted: false, cls: 'blue', seal: '胜', plain: '蓝方胜', titleHtml: '<em class="blue">蓝方</em>胜', side: 'blue' };
  }
  return { aborted: false, cls: 'draw', seal: '和', plain: '平局', titleHtml: '<em class="draw">平局</em>', side: null };
}

function reportSpeechCount(report) {
  return report.timeline.filter((x) => x.type === 'speech').length;
}

function reportCharCount(report) {
  return sum(report.timeline.filter((x) => x.type === 'speech'), (x) => x.chars || 0);
}

function reportPredictionText(report) {
  const p = report.prediction;
  if (!p || !p.choice) return '';
  const hit = p.hit;
  const winner = report.verdict ? reportWinnerInfo(report).plain : '';
  if (report.status === 'aborted' || !report.verdict) {
    return `毒奶席：你押了「${predictionChoiceLabel(p.choice)}」，本场在中途收鼓，未开奖。`;
  }
  if (hit) return `毒奶席：你押了「${predictionChoiceLabel(p.choice)}」——押中了！`;
  return `毒奶席：你押了「${predictionChoiceLabel(p.choice)}」，没押中；主审把槌落在了「${winner}」。`;
}

function reportDeductionTotal(verdict, side) {
  return sum((verdict.deductions || []).filter((d) => d.side === side), (d) => Number(d.points || 0));
}

function reportDeductionsHtml(verdict) {
  const list = verdict && Array.isArray(verdict.deductions) ? verdict.deductions : [];
  if (!list.length) return '';
  return `<div class="deductions"><strong>规则扣分 · DEDUCTIONS</strong><ul>${list.map((d) =>
    `<li>${escapeHtml(sideName(d.side))} −${escapeHtml(String(d.points))} 分：${escapeHtml(d.reason)}</li>`
  ).join('')}</ul></div>`;
}

function reportQuoteCard(label, side, quote, body, redStance) {
  if (!quote) return '';
  return `<div class="quote-card">
    <small>${escapeHtml(label)} <span class="quote-side">${escapeHtml(sideName(side))} · ${escapeHtml(stanceShort(sideStance(side, redStance || 'pro')))}</span></small>
    <blockquote>“${escapeHtml(quote)}”</blockquote>
    <p>${escapeHtml(body || '')}</p>
  </div>`;
}

function reportScoreLabel(phase, round) {
  if (phase === 'opening') return '开场 · 立论';
  if (phase === 'closing') return '结辩';
  return `第 ${round} 回合 · 交锋`;
}

function buildReportTranscriptHtml(report) {
  const parts = [];
  let lastGroup = '';
  for (const item of report.timeline) {
    if (item.type === 'speech') {
      const groupKey = item.phase === 'round' ? `round-${item.round}` : item.phase;
      if (groupKey !== lastGroup) {
        const label = item.phase === 'opening' ? '开场立论' : item.phase === 'closing' ? '结辩' : `第 ${item.round} 回合 · 交锋`;
        parts.push(`<div class="rt-phase">${escapeHtml(label)}</div>`);
        lastGroup = groupKey;
      }
      const st = sideStance(item.side, report.redStance);
      const claim = sideClaimText(item.side, report.redStance, report.motion);
      parts.push(`<div class="rt-entry ${item.side}">
        <div class="rt-claim">${escapeHtml(stanceShort(st))}主张 · ${escapeHtml(claim)}</div>
        <div class="rt-meta"><span class="rt-side">${escapeHtml(sideName(item.side))} · ${escapeHtml(stanceShort(st))}</span>${escapeHtml(reportScoreLabel(item.phase, item.round))}<small>${escapeHtml(String(item.chars || 0))} 字${item.capped ? ' · 掐麦' : ''}${Number.isFinite(item.durationMs) ? ` · ${escapeHtml(formatMs(item.durationMs))}` : ''}</small></div>
        <div class="rt-body"><p>${escapeHtml(item.content)}</p>${item.capped ? '<span class="rt-cap">导播掐麦 · 超过字数上限，已截断</span>' : ''}</div>
      </div>`);
    } else if (item.type === 'pace') {
      parts.push(`<div class="rt-pace"><strong>主审控场 · 第 ${item.round} 回合后 · ${item.action === 'end' ? '收束' : '继续'}</strong><br>${escapeHtml(item.reason || '')}${item.nextFocus ? `<br>下一轮共同焦点：${escapeHtml(item.nextFocus)}` : ''}</div>`);
      lastGroup = '';
    }
  }
  return parts.join('') || '<p class="history-empty">尚无发言。</p>';
}

function buildReportScoreHtml(report) {
  const verdict = report.verdict;
  if (!verdict) return '';
  const dimensions = verdict.dimensions || [];
  const rows = dimensions.map((dim) => {
    const red = Number(dim.red);
    const blue = Number(dim.blue);
    const redWidth = clamp((red / 10) * 100, 0, 100);
    const blueWidth = clamp((blue / 10) * 100, 0, 100);
    return `<div class="score-row">
      <div class="score-label"><strong>${escapeHtml(dim.label)}</strong><small>权重 ${escapeHtml(String(dim.weight))}</small></div>
      <div class="score-bar-wrap"><span class="score-bar"><i data-width="${redWidth}"></i></span><span class="score-num">${escapeHtml(scoreToText(red))}</span></div>
      <div class="score-bar-wrap"><span class="score-bar blue"><i data-width="${blueWidth}"></i></span><span class="score-num">${escapeHtml(scoreToText(blue))}</span></div>
      <p class="score-note"><strong>评：</strong>${escapeHtml(dim.note || '')}</p>
    </div>`;
  }).join('');
  const scoreInfo = verdict.scoreInfo;
  const baseRed = scoreInfo ? scoreInfo.baseRed : null;
  const baseBlue = scoreInfo ? scoreInfo.baseBlue : null;
  const totalLines = scoreInfo ? `<div class="score-total-lines">
      <span>红方：基础分 ${escapeHtml(scoreToText(baseRed))} − 规则扣分 ${escapeHtml(scoreToText(reportDeductionTotal(verdict, 'red')))} = <strong>${escapeHtml(scoreToText(verdict.totals.red))}</strong></span>
      <span>蓝方：基础分 ${escapeHtml(scoreToText(baseBlue))} − 规则扣分 ${escapeHtml(scoreToText(reportDeductionTotal(verdict, 'blue')))} = <strong>${escapeHtml(scoreToText(verdict.totals.blue))}</strong></span>
    </div>` : '';
  return `<section class="report-card report-scores-card" aria-labelledby="reportScoresTitle">
    <span class="report-kicker">评分明细 · SCORECARD</span>
    <h2 id="reportScoresTitle">分项定分</h2>
    <div class="score-head"><span>维度 / 权重</span><span>红方</span><span>蓝方</span></div>
    <div class="score-table">${rows}</div>
    ${reportDeductionsHtml(verdict)}
    ${totalLines}
    <p class="score-footnote">总分 = 各维度分 ÷ 10 × 权重之和 − 规则扣分，四舍五入保留一位小数。程序按同一公式复算，winner 必须与总分一致；分数是这场游戏的裁判意见，不是客观真理。</p>
  </section>`;
}

function buildReportSummaryHtml(report) {
  const verdict = report.verdict;
  if (!verdict) {
    return `<section class="report-card report-summary-card" aria-labelledby="reportSummaryTitle">
      <span class="report-kicker">赛事中止 · UNFINISHED</span>
      <h2 id="reportSummaryTitle">尚未落槌</h2>
      <p class="verdict-summary-text">本场${report.roundsPlayed ? `在完成 ${report.roundsPlayed} 个交锋回合后` : '在开场阶段'}中止，没有进入裁判宣判，因此不产生评分和胜负。已经写完的实录与战斗数据保留在下方，可供复盘或导出。</p>
    </section>`;
  }
  const best = verdict.bestLine;
  const turning = verdict.turningPoint;
  const pred = reportPredictionText(report);
  const quoteCards = [
    best ? reportQuoteCard('最佳金句 · BEST LINE', best.side, best.quote, best.why, report.redStance) : '',
    turning ? reportQuoteCard('胜负转折 · TURNING POINT', turning.side, turning.quote, turning.description, report.redStance) : '',
  ].filter(Boolean).join('');
  return `<section class="report-card report-summary-card" aria-labelledby="reportSummaryTitle">
    <span class="report-kicker">裁判判词 · THE RULING</span>
    <h2 id="reportSummaryTitle">胜负手</h2>
    <p class="verdict-summary-text">${escapeHtml(verdict.summary || '')}</p>
    ${pred ? `<p class="report-prediction-line">${escapeHtml(pred)}</p>` : ''}
    ${quoteCards ? `<div class="quotes-grid">${quoteCards}</div>` : ''}
  </section>`;
}

function buildReportContestantsHtml(report) {
  const c = report.contestants;
  const row = (side, role) => {
    const m = c[side];
    const st = side === 'judge' ? '匿名评审' : stanceShort(sideStance(side, report.redStance));
    const claimLine = side === 'judge' ? '' : `<small class="cr-claim">主张：${escapeHtml(sideClaimText(side, report.redStance, report.motion))}</small>`;
    return `<div class="contestant-row">
      ${avatarMarkup(m.family, m.id)}
      <span class="cr-text"><span>${escapeHtml(role)} · ${escapeHtml(st)}</span><strong>${escapeHtml(m.id)}</strong>${claimLine}</span>
    </div>`;
  };
  return `<section class="report-card">
    <span class="report-kicker">上阵名单 · THE THREE</span>
    <h3>三位模型</h3>
    <div class="contestant-list">
      ${row('red', '红方 · RED')}
      ${row('blue', '蓝方 · BLUE')}
      ${row('judge', '主审 · JUDGE')}
    </div>
  </section>`;
}

function buildReportDataHtml(report) {
  const stats = report.stats || {};
  const usage = stats.usage || { promptTokens: 0, completionTokens: 0, totalTokens: 0, reported: 0, notReported: 0 };
  const red = (stats.bySide && stats.bySide.red) || summarizeSideUsage(report.timeline, 'red');
  const blue = (stats.bySide && stats.bySide.blue) || summarizeSideUsage(report.timeline, 'blue');
  const speeches = reportSpeechCount(report);
  const chars = reportCharCount(report);
  const durationText = report.isDemo ? '演示' : formatDuration(stats.durationMs || 0);
  const tokenText = report.isDemo ? '演示' : (usage.reported > 0 ? formatNumber(usage.totalTokens || 0) : '未返回');
  const tokenSub = `<li><span>Token 用量</span><span>${report.isDemo ? '演示 · 未调用 API' : `入 ${formatNumber(usage.promptTokens || 0)} / 出 ${formatNumber(usage.completionTokens || 0)}`}</span></li>`;
  const sideLine = (s, data) => `<li><span>${escapeHtml(sideName(s))} · ${escapeHtml(report.contestants[s].id)}</span><span>${escapeHtml(String(data.chars || 0))} 字${report.isDemo ? '' : ` · ${data.usageMissing ? 'token 部分未返回' : `${formatNumber(data.totalTokens || 0)} tok`}`}</span></li>`;
  const firstLine = report.isDemo ? '' : `<li><span>首字平均耗时</span><span>红 ${red.avgFirstTokenMs ? escapeHtml(formatMs(red.avgFirstTokenMs)) : '—'} / 蓝 ${blue.avgFirstTokenMs ? escapeHtml(formatMs(blue.avgFirstTokenMs)) : '—'}</span></li>`;
  const usageNote = report.isDemo
    ? '演示赛由内置虚构剧本驱动，没有调用任何模型，也没有真实 token 数据。'
    : `Token 只累计接口 usage 实际返回的数值；${usage.notReported || 0} 次调用未返回用量，不做估算。页面不估算人民币费用。整场用时包含你思考、押注的时间。`;
  const canPoster = report.status !== 'aborted' && report.verdict;
  return `<section class="report-card">
    <span class="report-kicker">战斗数据 · TELEMETRY</span>
    <h3>本场账本</h3>
    <div class="data-grid">
      <div class="data-tile"><span>整场用时</span><strong>${escapeHtml(durationText)}</strong></div>
      <div class="data-tile"><span>模型调用</span><strong>${report.isDemo ? '演示' : `${escapeHtml(String(stats.apiCalls || 0))} 次`}</strong></div>
      <div class="data-tile"><span>实录段数</span><strong>${escapeHtml(String(speeches))} 段</strong></div>
      <div class="data-tile"><span>Total Tokens</span><strong>${escapeHtml(tokenText)}</strong></div>
    </div>
    <ul class="data-list">
      ${sideLine('red', red)}
      ${sideLine('blue', blue)}
      ${tokenSub}
      ${firstLine}
      <li><span>主审调用</span><span>${report.isDemo ? '演示' : `${escapeHtml(String(stats.judgeCalls || 0))} 次`}</span></li>
    </ul>
    <p class="usage-note">${escapeHtml(usageNote)}</p>
    <div class="export-actions">
      <button type="button" class="button button-ink" data-report-action="json">下载 JSON</button>
      <button type="button" class="button button-ghost" data-report-action="md">下载 Markdown</button>
      <button type="button" class="button button-ghost wide" data-report-action="copy">复制文字版摘要</button>
      ${canPoster ? '<button type="button" class="button button-primary wide" data-report-action="poster">生成战报长图 PNG</button>' : ''}
      <button type="button" class="button button-ghost wide" data-report-action="again">再战一场 →</button>
    </div>
    <p class="aside-note">导出文件只包含战报内容，不含 API Key；数据只保存在这台设备的浏览器里。</p>
  </section>`;
}

function renderReportView(report) {
  const info = reportWinnerInfo(report);
  const mode = reportMode(report);
  const judge = report.contestants.judge;
  const verdict = report.verdict;
  const created = formatDateTime(report.createdAt, false);
  const isAborted = info.aborted;
  const topChips = [
    `<span class="report-chip gold">${escapeHtml(mode.name)}模式</span>`,
    `<span class="report-chip">${escapeHtml(pacingLabelOf(report))}</span>`,
    `<span class="report-chip">红方${escapeHtml(stanceShort(report.redStance))} · 蓝方${escapeHtml(stanceShort(otherStance(report.redStance)))}</span>`,
    `<span class="report-chip">交锋 ${escapeHtml(String(report.roundsPlayed || 0))} 回合</span>`,
    `<span class="report-chip">匿名评审</span>`,
  ].join('');
  const totalsHtml = verdict ? `<div class="report-winner-totals">
      <div class="report-total"><small>红方 · ${escapeHtml(stanceShort(report.redStance))}</small><strong>${escapeHtml(scoreToText(verdict.totals.red))}</strong><span>${escapeHtml(report.contestants.red.id)} · ${escapeHtml(familyLabelOf(report.contestants.red))}</span></div>
      <div class="report-total blue"><small>蓝方 · ${escapeHtml(stanceShort(otherStance(report.redStance)))}</small><strong>${escapeHtml(scoreToText(verdict.totals.blue))}</strong><span>${escapeHtml(report.contestants.blue.id)} · ${escapeHtml(familyLabelOf(report.contestants.blue))}</span></div>
    </div>` : '';
  let winnerLine = '';
  if (isAborted) {
    winnerLine = `主审尚未落槌 · ${mode.name}模式 · 已记录 ${report.roundsPlayed || 0} 个交锋回合`;
  } else {
    winnerLine = `主审 ${judge.id} · ${mode.name}模式 · 正赛调用 ${report.isDemo ? '0（演示）' : report.stats.apiCalls} 次`;
  }
  const warning = report.isDemo
    ? `<p class="report-demo-warning">演示战报 · 由内置虚构剧本驱动，不调用任何模型，不代表任何真实模型的真实能力或输出。</p>`
    : isAborted
      ? `<p class="report-demo-warning">未完赛战报 · 本场在中途收鼓，未产生评分和胜负；已写完的实录保留如下。</p>`
      : '';
  const reportTop = `<nav class="report-crumb" aria-label="战报导航">
      <button type="button" class="text-button" data-report-action="back">← 返回布阵台</button>
      <span class="report-crumb-meta">${report.isDemo ? '演示战报' : isAborted ? '未完赛战报' : '战报'} · ${escapeHtml(report.id)} · ${escapeHtml(created)}</span>
      ${!isAborted ? '<button type="button" class="button button-small button-ghost" data-report-action="replay">▶ 回放本场</button>' : ''}
    </nav>`;
  const html = `<div class="report-shell">
    ${reportTop}
    <header class="report-hero">
      <div class="report-topline"><span>言值擂台 · 战报 / OFFICIAL RECORD</span><span>${escapeHtml(report.id)}</span></div>
      <div class="report-title-row"><h1 class="report-title">言值<span>战报</span></h1></div>
      <p class="report-motion">「${escapeHtml(report.motion)}」</p>
      <div class="report-meta">${topChips}</div>
      ${warning}
      <div class="report-winner ${info.cls}">
        <div class="report-seal ${info.cls}">${escapeHtml(info.seal)}</div>
        <div class="report-winner-copy">
          <span class="panel-kicker">${isAborted ? '赛场记录 · UNFINISHED' : '主审落槌 · THE VERDICT'}</span>
          <h2>${info.titleHtml}</h2>
          <p>${escapeHtml(winnerLine)}</p>
        </div>
        ${totalsHtml}
      </div>
    </header>
    <div class="report-body-grid">
      ${buildReportSummaryHtml(report)}
      ${buildReportScoreHtml(report)}
      <aside class="report-side">
        ${buildReportContestantsHtml(report)}
        ${buildReportDataHtml(report)}
      </aside>
      <section class="report-card report-transcript-card" aria-labelledby="reportTranscriptTitle">
        <div class="report-transcript-head">
          <div><span class="report-kicker">完整实录 · FULL TRANSCRIPT</span><h2 id="reportTranscriptTitle">逐句复盘</h2></div>
          <p>按实录顺序保留每一句原话；${report.isDemo ? '演示赛不计耗时与调用。' : '模型名只在战报里出现，主审看不到。'}</p>
        </div>
        <div class="report-timeline">${buildReportTranscriptHtml(report)}</div>
      </section>
    </div>
    <div class="report-footer-actions">
      <button type="button" class="button button-ghost" data-report-action="back">← 返回布阵台</button>
      <button type="button" class="button button-primary" data-report-action="again">再战一场 →</button>
    </div>
  </div>`;
  $('#reportContent').innerHTML = html;
  requestAnimationFrame(() => {
    $$('#reportContent .score-bar i').forEach((bar) => {
      const width = bar.dataset.width || '0';
      if (prefersReducedMotion()) bar.style.width = `${width}%`;
      else setTimeout(() => { bar.style.width = `${width}%`; }, 90);
    });
  });
}

function openReport(report, options = {}) {
  if (!report) return;
  state.currentReport = report;
  state.reportOrigin = options.origin || state.reportOrigin || 'history';
  teardownBattleState();
  showView('report');
  renderReportView(report);
  window.scrollTo(0, 0);
  document.title = '战报 · 言值擂台';
}

/* ---------- 落槌弹窗 ---------- */

function verdictDialogHtml(report) {
  const verdict = report.verdict;
  const info = reportWinnerInfo(report);
  const mode = reportMode(report);
  const judge = report.contestants.judge;
  const modeText = report.pacing === 'judge'
    ? `主审控场 · 交锋 ${report.roundsPlayed || 0} 回合`
    : `固定 ${report.roundsPlayed || 0} 回合`;
  const cl = (side) => info.side === side ? ' is-winner' : '';
  const scoreCard = (side) => {
    const m = report.contestants[side];
    const st = sideStance(side, report.redStance);
    return `<div class="verdict-score-card ${side}${cl(side)}">
      ${avatarMarkup(m.family, m.id)}
      <div class="vsc-info"><span>${sideName(side)} · ${escapeHtml(stanceShort(st))} · ${escapeHtml(sideClaimText(side, report.redStance, report.motion))}</span><strong>${escapeHtml(m.id)}</strong><small>${escapeHtml(familyLabelOf(m))}</small></div>
      <div class="verdict-score-num">${escapeHtml(scoreToText(verdict.totals[side]))}</div>
    </div>`;
  };
  const prediction = reportPredictionText(report);
  const best = verdict.bestLine;
  const demoTag = report.isDemo ? '<span class="verdict-demo">演示赛 · 虚构剧本</span> · ' : '';
  return `<div class="verdict-topline"><span>主审落槌 · THE VERDICT</span><span>${demoTag}${escapeHtml(formatDateTime(report.createdAt, false))}</span></div>
    <div class="verdict-hero">
      <div class="verdict-seal ${info.cls}">${escapeHtml(info.seal)}</div>
      <div class="verdict-hero-copy">
        <span class="verdict-eyebrow">主审 ${escapeHtml(judge.id)} · ${escapeHtml(mode.name)}模式 · 匿名评审</span>
        <h2 id="verdictDialogTitle">${info.titleHtml}</h2>
        <p class="verdict-motion">「${escapeHtml(report.motion)}」</p>
        <p class="verdict-mode">${escapeHtml(modeText)} · 红方${escapeHtml(stanceShort(report.redStance))} / 蓝方${escapeHtml(stanceShort(otherStance(report.redStance)))}</p>
      </div>
    </div>
    <div class="verdict-scores">
      ${scoreCard('red')}
      <div class="verdict-vs">VS</div>
      ${scoreCard('blue')}
    </div>
    ${prediction ? `<div class="verdict-prediction ${report.prediction && report.prediction.hit === true ? 'is-hit' : report.prediction && report.prediction.hit === false ? 'is-miss' : ''}">${escapeHtml(prediction)}</div>` : ''}
    ${best ? `<div class="verdict-highlight"><span class="verdict-label">最佳金句 · BEST LINE</span><blockquote>“${escapeHtml(best.quote)}”</blockquote><p>${escapeHtml(best.why || '')}</p></div>` : ''}
    <div class="verdict-summary"><span class="verdict-label">判词 · VERDICT NOTE</span><p>${escapeHtml(verdict.summary || '')}</p></div>
    <div class="verdict-actions">
      <button type="button" class="button button-ghost" data-verdict-action="again">再战一场</button>
      <button type="button" class="button button-primary" data-verdict-action="report">查看完整战报 <span aria-hidden="true">→</span></button>
    </div>`;
}

function openVerdictDialog(report, options = {}) {
  if (!report || !report.verdict) return;
  state.currentReport = report;
  if (options.origin) state.reportOrigin = options.origin;
  const dialog = $('#verdictDialog');
  const content = $('#verdictContent');
  content.innerHTML = verdictDialogHtml(report);
  if (!dialog.open) dialog.showModal();
  if (options.celebrate) fireConfetti(report.verdict.winner);
}

/* ============================== 文本导出 ============================== */

function markdownCell(text) {
  return String(text ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function buildReportMarkdown(report) {
  const info = reportWinnerInfo(report);
  const mode = reportMode(report);
  const c = report.contestants;
  const lines = [];
  lines.push('# 言值擂台 · 战报');
  lines.push('');
  lines.push(`> ${report.isDemo ? '**演示战报**：由内置虚构剧本驱动，不调用任何模型，不代表任何真实模型的真实输出。' : info.aborted ? '**未完赛战报**：比赛在中途收鼓，未产生评分和胜负。' : '**对局记录**：由「言值擂台」生成。'}`);
  lines.push('');
  lines.push(`- 论题：${report.motion}`);
  lines.push(`- 模式：${mode.name}（${mode.en}）`);
  lines.push(`- 赛制：${pacingLabelOf(report)}；实际交锋 ${report.roundsPlayed || 0} 回合`);
  lines.push(`- 开场先手：${sideName(report.openingFirst)}`);
  lines.push(`- 时间：${formatDateTime(report.createdAt, true)}`);
  lines.push(`- 编号：${report.id}`);
  lines.push('');
  lines.push('## 上阵名单');
  lines.push('');
  lines.push(`- 红方（${stanceShort(report.redStance)}）：\`${c.red.id}\` · ${familyLabelOf(c.red)}`);
  lines.push(`- 蓝方（${stanceShort(otherStance(report.redStance))}）：\`${c.blue.id}\` · ${familyLabelOf(c.blue)}`);
  lines.push(`- 主审（匿名评审，不见模型名与厂商）：\`${c.judge.id}\` · ${familyLabelOf(c.judge)}`);
  lines.push('');
  if (report.verdict) {
    const v = report.verdict;
    lines.push('## 主审落槌');
    lines.push('');
    lines.push(`**${info.plain}** · 红方 ${scoreToText(v.totals.red)} ： 蓝方 ${scoreToText(v.totals.blue)}`);
    if (reportPredictionText(report)) {
      lines.push('');
      lines.push(`> ${reportPredictionText(report)}`);
    }
    lines.push('');
    lines.push('### 判词');
    lines.push('');
    lines.push(v.summary);
    lines.push('');
    lines.push('### 评分明细');
    lines.push('');
    lines.push('| 维度（权重） | 红方 | 蓝方 | 裁判评语 |');
    lines.push('| --- | --- | --- | --- |');
    for (const dim of v.dimensions) {
      lines.push(`| ${markdownCell(dim.label)}（${dim.weight}） | ${scoreToText(dim.red)} | ${scoreToText(dim.blue)} | ${markdownCell(dim.note)} |`);
    }
    lines.push('');
    if (v.scoreInfo) {
      lines.push(`- 红方：基础分 ${scoreToText(v.scoreInfo.baseRed)} − 扣分 ${scoreToText(reportDeductionTotal(v, 'red'))} = **${scoreToText(v.totals.red)}**`);
      lines.push(`- 蓝方：基础分 ${scoreToText(v.scoreInfo.baseBlue)} − 扣分 ${scoreToText(reportDeductionTotal(v, 'blue'))} = **${scoreToText(v.totals.blue)}**`);
    }
    if (v.deductions && v.deductions.length) {
      lines.push('');
      lines.push('**规则扣分**');
      for (const d of v.deductions) lines.push(`- ${sideName(d.side)} −${d.points} 分：${d.reason}`);
    }
    lines.push('');
    lines.push('> 总分 = 各维度分 ÷ 10 × 权重之和 − 规则扣分，四舍五入保留一位小数。分数是这场游戏的裁判意见，不是客观真理。');
    lines.push('');
    if (v.bestLine) {
      lines.push(`### 最佳金句 · ${sideName(v.bestLine.side)}`);
      lines.push('');
      lines.push(`> “${v.bestLine.quote}”`);
      lines.push('');
      lines.push(v.bestLine.why || '');
      lines.push('');
    }
    if (v.turningPoint) {
      lines.push(`### 胜负转折 · ${sideName(v.turningPoint.side)}`);
      lines.push('');
      lines.push(`> “${v.turningPoint.quote}”`);
      lines.push('');
      lines.push(v.turningPoint.description || '');
      lines.push('');
    }
  } else {
    lines.push('## 尚未落槌');
    lines.push('');
    lines.push('本场中止，没有进入裁判宣判，因此不产生评分和胜负。以下保留已经写完的实录和战斗数据。');
    lines.push('');
  }
  lines.push('## 完整实录');
  lines.push('');
  let lastGroup = '';
  for (const item of report.timeline) {
    if (item.type === 'speech') {
      const groupKey = item.phase === 'round' ? `round-${item.round}` : item.phase;
      if (groupKey !== lastGroup) {
        const label = item.phase === 'opening' ? '开场立论' : item.phase === 'closing' ? '结辩' : `第 ${item.round} 回合 · 交锋`;
        lines.push(`### ${label}`);
        lines.push('');
        lastGroup = groupKey;
      }
      const st = sideStance(item.side, report.redStance);
      const timing = Number.isFinite(item.durationMs) ? ` · 用时 ${(item.durationMs / 1000).toFixed(1)}s` : '';
      lines.push(`**${sideName(item.side)}（${stanceShort(st)}）** · ${item.chars} 字${timing}`);
      lines.push('');
      lines.push(item.content);
      lines.push('');
      if (item.capped) {
        lines.push('*【导播掐麦：超过字数上限，发言已截断】*');
        lines.push('');
      }
    } else if (item.type === 'pace') {
      lines.push(`> **主审控场 · 第 ${item.round} 回合后 · ${item.action === 'end' ? '收束' : '继续'}**  `);
      lines.push(`> ${item.reason || ''}${item.nextFocus ? `；下一轮焦点：${item.nextFocus}` : ''}`);
      lines.push('');
      lastGroup = '';
    }
  }
  const stats = report.stats || {};
  const usage = stats.usage || {};
  const redStats = summarizeSideUsage(report.timeline, 'red');
  const blueStats = summarizeSideUsage(report.timeline, 'blue');
  lines.push('## 战斗数据');
  lines.push('');
  lines.push(`- 整场用时：${report.isDemo ? '演示赛不计' : formatDuration(stats.durationMs || 0)}`);
  lines.push(`- 模型调用：${report.isDemo ? '0（演示）' : `${stats.apiCalls || 0} 次，其中主审调用 ${stats.judgeCalls || 0} 次`}`);
  lines.push(`- 实录字数：红方 ${redStats.chars} 字 · 蓝方 ${blueStats.chars} 字`);
  lines.push(`- Token：${report.isDemo ? '演示赛无真实 token' : `输入 ${formatNumber(usage.promptTokens || 0)} / 输出 ${formatNumber(usage.completionTokens || 0)} / 合计 ${formatNumber(usage.totalTokens || 0)}；${usage.notReported || 0} 次调用未返回用量，未做估算`}`);
  if (!report.isDemo) {
    lines.push(`- 首字平均耗时：红方 ${redStats.avgFirstTokenMs ? formatMs(redStats.avgFirstTokenMs) : '—'} · 蓝方 ${blueStats.avgFirstTokenMs ? formatMs(blueStats.avgFirstTokenMs) : '—'}`);
  }
  lines.push('- 页面不估算人民币费用。整场用时包含用户阅读与押注时间。');
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('言值擂台 · 羊皮纸辩论协议 / PARCHMENT × PROTOCOL');
  lines.push('');
  return lines.join('\n');
}

function buildReportSummaryText(report) {
  const info = reportWinnerInfo(report);
  const mode = reportMode(report);
  const lines = [];
  lines.push('【言值擂台 · 战报】');
  lines.push(`论题：${report.motion}`);
  lines.push(`${mode.name}模式 · ${pacingLabelOf(report)}${report.isDemo ? ' · 演示赛（虚构剧本）' : ''}`);
  lines.push(`红方 ${report.contestants.red.id}（${stanceShort(report.redStance)}）`);
  lines.push(`蓝方 ${report.contestants.blue.id}（${stanceShort(otherStance(report.redStance))}）`);
  lines.push(`主审：${report.contestants.judge.id}`);
  if (report.verdict) {
    lines.push(`结果：${info.plain}｜红方 ${scoreToText(report.verdict.totals.red)} ： 蓝方 ${scoreToText(report.verdict.totals.blue)}`);
    lines.push(`判词：${report.verdict.summary}`);
    if (report.verdict.bestLine) lines.push(`最佳金句（${sideName(report.verdict.bestLine.side)}）：“${report.verdict.bestLine.quote}”`);
    if (reportPredictionText(report)) lines.push(reportPredictionText(report));
  } else {
    lines.push(`状态：未完赛 · 在完成 ${report.roundsPlayed || 0} 个交锋回合后中止，未进入宣判。`);
  }
  return lines.join('\n');
}

function reportFileBase(report) {
  const date = report.createdAt ? new Date(report.createdAt) : new Date();
  return `言值战报-${sanitizeFilename(report.motion)}-${fileStamp(date)}`;
}

function downloadReportJson(report) {
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json;charset=utf-8' });
  downloadBlob(`${reportFileBase(report)}.json`, blob);
  showToast('JSON 战报已下载。');
}

function downloadReportMarkdown(report) {
  const blob = new Blob([buildReportMarkdown(report)], { type: 'text/markdown;charset=utf-8' });
  downloadBlob(`${reportFileBase(report)}.md`, blob);
  showToast('Markdown 战报已下载。');
}

async function copyReportSummary(report) {
  const ok = await copyText(buildReportSummaryText(report));
  showToast(ok ? '文字版战报摘要已复制。' : '复制没有成功，请手动选中文案复制。');
  return ok;
}

/* ============================== 战报长图 ============================== */

function posterRoundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function posterWrap(ctx, text, maxWidth) {
  const chars = Array.from(String(text ?? '').replace(/\r\n?/g, '\n'));
  const lines = [];
  let current = '';
  const noLineStart = /[，。！？；：、）》】」』”’…]/;
  for (const ch of chars) {
    if (ch === '\n') {
      lines.push(current);
      current = '';
      continue;
    }
    const next = current + ch;
    if (current && ctx.measureText(next).width > maxWidth) {
      if (noLineStart.test(ch)) {
        lines.push(next);
        current = '';
      } else {
        lines.push(current);
        current = ch === ' ' ? '' : ch;
      }
    } else {
      current = next;
    }
  }
  if (current || !lines.length) lines.push(current);
  return lines;
}

function posterFitLine(ctx, text, x, y, maxWidth, startSize, minSize, fontBuilder, fill, align = 'left') {
  let size = startSize;
  const source = String(text ?? '');
  while (size > minSize) {
    ctx.font = fontBuilder(size);
    if (ctx.measureText(source).width <= maxWidth) break;
    size -= 1;
  }
  let shown = source;
  ctx.font = fontBuilder(size);
  if (ctx.measureText(shown).width > maxWidth) {
    while (shown.length > 1 && ctx.measureText(`${shown}…`).width > maxWidth) shown = shown.slice(0, -1);
    shown = shown.length > 1 ? `${shown.slice(0, -1)}…` : shown;
  }
  ctx.fillStyle = fill;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(shown, x, y);
}

function buildPosterCanvas(report) {
  const W = 1080;
  const H = 1440;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D 不可用');
  const C = {
    ink: '#21180f', soft: '#4b3a28', mute: '#6e5c47',
    red: '#a13222', blue: '#1b5378', gold: '#b58a46', goldDeep: '#7b5824',
    cream: '#fff6e5',
  };
  const serif = '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", "SimSun", serif';
  const sans = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
  const mono = 'Consolas, "SFMono-Regular", "Liberation Mono", ui-monospace, monospace';
  const info = reportWinnerInfo(report);
  const mode = reportMode(report);
  const verdict = report.verdict;
  const winnerColor = info.side === 'red' ? C.red : info.side === 'blue' ? C.blue : C.goldDeep;

  // 羊皮纸底色与极淡的网格
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#f8edda');
  bg.addColorStop(0.55, '#efdfc6');
  bg.addColorStop(1, '#e2cba7');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(83, 56, 27, 0.045)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 90) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 90) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(123, 88, 36, 0.2)';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([12, 10]);
  ctx.beginPath(); ctx.arc(990, 70, 238, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(161, 50, 34, 0.12)';
  ctx.beginPath(); ctx.arc(990, 70, 168, 0, Math.PI * 2); ctx.stroke();

  // 边框与电路角标
  ctx.strokeStyle = 'rgba(123, 88, 36, 0.76)';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, W - 72, H - 72);
  ctx.strokeStyle = 'rgba(123, 88, 36, 0.3)';
  ctx.lineWidth = 1.1;
  ctx.setLineDash([9, 8]);
  ctx.strokeRect(52, 52, W - 104, H - 104);
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(123, 88, 36, 0.55)';
  ctx.lineWidth = 2;
  const bracket = (x, y, dx, dy) => {
    ctx.beginPath();
    ctx.moveTo(x + 28 * dx, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + 28 * dy);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = C.goldDeep;
    ctx.fill();
  };
  bracket(26, 26, 1, 1); bracket(W - 26, 26, -1, 1); bracket(26, H - 26, 1, -1); bracket(W - 26, H - 26, -1, -1);

  // 顶栏
  ctx.fillStyle = C.mute;
  ctx.font = `20px ${mono}`;
  ctx.textAlign = 'left';
  ctx.fillText('YANZHI ARENA  /  OFFICIAL RECORD', 82, 104);
  ctx.textAlign = 'right';
  ctx.fillText(formatDateTime(report.createdAt, false), 998, 104);

  // 左上印章
  ctx.save();
  ctx.translate(137, 188);
  ctx.rotate(-0.04);
  posterRoundRect(ctx, -59, -59, 118, 118, 10);
  ctx.fillStyle = C.red;
  ctx.fill();
  posterRoundRect(ctx, -51, -51, 102, 102, 7);
  ctx.strokeStyle = 'rgba(255, 241, 211, 0.35)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.fillStyle = '#f8e6c2';
  ctx.font = `900 48px ${serif}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('言值', 0, 3);
  ctx.restore();
  ctx.textBaseline = 'alphabetic';

  // 标题
  ctx.textAlign = 'left';
  ctx.fillStyle = C.ink;
  ctx.font = `900 94px ${serif}`;
  ctx.fillText('言值战报', 226, 200);
  ctx.fillStyle = C.soft;
  ctx.font = `26px ${sans}`;
  ctx.fillText('AI 辩论直播赛 · 终审战报', 232, 246);

  // 论题
  ctx.fillStyle = C.mute;
  ctx.font = `20px ${mono}`;
  ctx.fillText('本场论题 · MOTION', 80, 302);
  const motionLen = visibleCharCount(report.motion);
  const motionSize = motionLen <= 24 ? 44 : motionLen <= 44 ? 38 : 32;
  const motionLh = Math.round(motionSize * 1.47);
  let cursor = 302 + motionSize + 16;
  ctx.font = `700 ${motionSize}px ${serif}`;
  ctx.fillStyle = C.ink;
  const motionLines = posterWrap(ctx, `「${report.motion}」`, 920);
  motionLines.forEach((line, i) => ctx.fillText(line, 80, cursor + i * motionLh));
  cursor += (motionLines.length - 1) * motionLh + 38;

  // 模式一行
  ctx.font = `24px ${sans}`;
  ctx.fillStyle = C.soft;
  ctx.fillText(`${mode.name}模式 · ${pacingLabelOf(report)} · 交锋 ${report.roundsPlayed || 0} 回合${report.isDemo ? ' · 演示赛' : ''}`, 80, cursor);
  cursor += 14;

  // 落槌牌
  const plateX = 72;
  const plateY = cursor + 8;
  const plateW = 936;
  const plateH = 232;
  posterRoundRect(ctx, plateX, plateY, plateW, plateH, 20);
  ctx.fillStyle = 'rgba(255, 250, 240, 0.54)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(123, 88, 36, 0.65)';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  ctx.save();
  ctx.translate(174, plateY + 118);
  ctx.rotate(-0.03);
  posterRoundRect(ctx, -68, -68, 136, 136, 13);
  ctx.fillStyle = winnerColor;
  ctx.fill();
  posterRoundRect(ctx, -58, -58, 116, 116, 9);
  ctx.strokeStyle = 'rgba(255, 241, 211, 0.32)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = C.cream;
  ctx.font = `900 88px ${serif}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(info.seal, 0, 4);
  ctx.restore();
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  ctx.fillStyle = winnerColor;
  ctx.font = `900 70px ${serif}`;
  ctx.fillText(info.plain, 268, plateY + 106);
  posterFitLine(ctx, `主审 · ${report.contestants.judge.id}`, 272, plateY + 148, 380, 23, 16, (s) => `600 ${s}px ${sans}`, C.soft);
  ctx.fillStyle = C.mute;
  ctx.font = `21px ${sans}`;
  ctx.fillText(`${mode.name}模式 · 匿名评审`, 272, plateY + 186);

  if (verdict) {
    const scoreCols = [
      { x: 742, label: '红方', value: verdict.totals.red, color: C.red },
      { x: 908, label: '蓝方', value: verdict.totals.blue, color: C.blue },
    ];
    ctx.textAlign = 'center';
    for (const col of scoreCols) {
      ctx.fillStyle = C.mute;
      ctx.font = `21px ${mono}`;
      ctx.fillText(col.label, col.x, plateY + 70);
      ctx.fillStyle = col.color;
      ctx.font = `900 68px ${serif}`;
      ctx.fillText(scoreToText(col.value), col.x, plateY + 150);
      ctx.fillStyle = C.mute;
      ctx.font = `17px ${sans}`;
      ctx.fillText('定分', col.x, plateY + 180);
    }
    ctx.textAlign = 'left';
  }
  cursor = plateY + plateH;

  // 判词
  let summaryBottom = cursor;
  let posterContentBottom = cursor;
  if (verdict) {
    const summaryLabelBaseline = cursor + 42;
    ctx.fillStyle = C.mute;
    ctx.font = `20px ${mono}`;
    ctx.fillText('裁判判词 · THE RULING', 80, summaryLabelBaseline);
    const firstBaseline = summaryLabelBaseline + 46;
    let chosen = null;
    for (const size of [30, 28, 26, 24, 22]) {
      ctx.font = `500 ${size}px ${serif}`;
      const lines = posterWrap(ctx, verdict.summary || '', 920);
      const lh = Math.round(size * 1.56);
      if (firstBaseline + (lines.length - 1) * lh <= 1098) {
        chosen = { size, lh, lines };
        break;
      }
    }
    if (!chosen) {
      const size = 22;
      const lh = Math.round(size * 1.5);
      let lines = posterWrap(ctx, verdict.summary || '', 920);
      const maxLines = Math.max(1, Math.floor((1098 - firstBaseline) / lh) + 1);
      if (lines.length > maxLines) {
        lines = lines.slice(0, maxLines);
        lines[lines.length - 1] = `${lines[lines.length - 1].slice(0, -1)}…`;
      }
      chosen = { size, lh, lines };
    }
    ctx.font = `500 ${chosen.size}px ${serif}`;
    ctx.fillStyle = C.ink;
    chosen.lines.forEach((line, i) => ctx.fillText(line, 80, firstBaseline + i * chosen.lh));
    summaryBottom = firstBaseline + (chosen.lines.length - 1) * chosen.lh;
    posterContentBottom = summaryBottom;

    // 最佳金句
    if (verdict.bestLine) {
      const dividerY = summaryBottom + 25;
      ctx.strokeStyle = 'rgba(78, 55, 29, 0.25)';
      ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(80, dividerY); ctx.lineTo(1000, dividerY); ctx.stroke();
      const bestLabelY = Math.min(1150, summaryBottom + 50);
      ctx.fillStyle = C.goldDeep;
      ctx.font = `20px ${mono}`;
      ctx.fillText(`最佳金句 · BEST LINE · ${verdict.bestLine.side === 'red' ? '红方' : '蓝方'}`, 80, bestLabelY);
      const quoteText = `“${verdict.bestLine.quote}”`;
      const quoteFirst = bestLabelY + 46;
      let bestChosen = null;
      for (const size of [32, 30, 28, 26, 24]) {
        ctx.font = `700 ${size}px ${serif}`;
        const lines = posterWrap(ctx, quoteText, 920);
        const lh = Math.round(size * 1.48);
        if (quoteFirst + (lines.length - 1) * lh <= 1288) {
          bestChosen = { size, lh, lines };
          break;
        }
      }
      if (!bestChosen) {
        const size = 22;
        const lh = 34;
        let lines = posterWrap(ctx, quoteText, 920);
        const maxLines = Math.max(1, Math.floor((1288 - quoteFirst) / lh) + 1);
        if (lines.length > maxLines) {
          lines = lines.slice(0, maxLines);
          lines[lines.length - 1] = `${lines[lines.length - 1].slice(0, -1)}…`;
        }
        bestChosen = { size, lh, lines };
      }
      ctx.font = `700 ${bestChosen.size}px ${serif}`;
      ctx.fillStyle = C.ink;
      bestChosen.lines.forEach((line, i) => ctx.fillText(line, 80, quoteFirst + i * bestChosen.lh));
      posterContentBottom = quoteFirst + (bestChosen.lines.length - 1) * bestChosen.lh;
    }
  } else {
    ctx.fillStyle = C.ink;
    ctx.font = `900 48px ${serif}`;
    ctx.fillText('主审尚未落槌', 80, cursor + 78);
    ctx.fillStyle = C.mute;
    ctx.font = `26px ${sans}`;
    ctx.fillText(`本场在完成 ${report.roundsPlayed || 0} 个交锋回合后中止，未产生评分与胜负。`, 80, cursor + 124);
  }

  // 有空间时补一张简明的分项评分带，避免短判词留下大片空白。
  if (verdict && Array.isArray(verdict.dimensions) && verdict.dimensions.length) {
    const blockLabelY = posterContentBottom + 50;
    const rowStep = 32;
    const lastRowY = blockLabelY + 38 + (verdict.dimensions.length - 1) * rowStep;
    if (lastRowY <= 1304) {
      ctx.strokeStyle = 'rgba(78, 55, 29, 0.25)';
      ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(80, posterContentBottom + 24); ctx.lineTo(1000, posterContentBottom + 24); ctx.stroke();
      ctx.fillStyle = C.mute;
      ctx.font = `20px ${mono}`;
      ctx.fillText('评分速览 · SCORECARD', 80, blockLabelY);
      ctx.textAlign = 'right';
      ctx.fillStyle = C.red;
      ctx.fillText('红方', 820, blockLabelY);
      ctx.fillStyle = C.blue;
      ctx.fillText('蓝方', 942, blockLabelY);
      ctx.textAlign = 'left';
      verdict.dimensions.forEach((dim, i) => {
        const rowY = blockLabelY + 38 + i * rowStep;
        ctx.fillStyle = C.ink;
        ctx.font = `500 20px ${serif}`;
        ctx.fillText(`${dim.label}`, 80, rowY);
        ctx.font = `600 20px ${mono}`;
        ctx.textAlign = 'right';
        ctx.fillStyle = C.red;
        ctx.fillText(scoreToText(dim.red), 820, rowY);
        ctx.fillStyle = C.blue;
        ctx.fillText(scoreToText(dim.blue), 942, rowY);
        ctx.textAlign = 'left';
        if (i < verdict.dimensions.length - 1) {
          ctx.strokeStyle = 'rgba(78, 55, 29, 0.12)';
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(80, rowY + 10); ctx.lineTo(1000, rowY + 10); ctx.stroke();
        }
      });
    }
  }

  // 页脚
  ctx.strokeStyle = 'rgba(78, 55, 29, 0.28)';
  ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(80, 1324); ctx.lineTo(1000, 1324); ctx.stroke();
  ctx.fillStyle = C.ink;
  ctx.font = `900 25px ${serif}`;
  ctx.fillText('言值擂台', 80, 1364);
  ctx.fillStyle = C.mute;
  ctx.font = `18px ${mono}`;
  ctx.fillText('  ·  AI DEBATE ARENA', 192, 1364);
  ctx.textAlign = 'right';
  let footerRight = 'PARCHMENT × PROTOCOL';
  if (report.isDemo) footerRight = 'DEMO · FICTIONAL SCRIPT';
  else if (verdict && report.stats && report.stats.usage && report.stats.usage.reported > 0) {
    footerRight = `调用 ${report.stats.apiCalls || 0} 次 · Token ${formatNumber(report.stats.usage.totalTokens || 0)}`;
  }
  ctx.fillStyle = C.mute;
  ctx.font = `18px ${mono}`;
  ctx.fillText(footerRight, 1000, 1364);
  ctx.textAlign = 'left';

  return canvas;
}

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('没有生成图片数据'));
      }, 'image/png');
    } catch (error) {
      reject(error);
    }
  });
}

async function createPosterBlob(report) {
  const canvas = buildPosterCanvas(report);
  return await canvasToBlob(canvas);
}

async function openPosterPreview(report) {
  try {
    showToast('正在铺开羊皮纸，生成长图…', 1600);
    const blob = await createPosterBlob(report);
    if (state.posterUrl) URL.revokeObjectURL(state.posterUrl);
    state.posterBlob = blob;
    state.posterUrl = URL.createObjectURL(blob);
    const img = $('#posterPreview');
    img.src = state.posterUrl;
    const dialog = $('#posterDialog');
    if (!dialog.open) dialog.showModal();
    try { $('#posterDialogTitle').focus?.(); } catch (_) {}
  } catch (error) {
    console.error('[言值擂台] 长图生成失败', error);
    showToast('长图没有生成成功，可以先用文字版或 Markdown 战报。', 3600);
  }
}

function downloadPosterBlob() {
  const report = state.currentReport;
  if (!report || !state.posterBlob) {
    showToast('还没有生成好的长图。');
    return;
  }
  downloadBlob(`${reportFileBase(report)}.png`, state.posterBlob);
  showToast('PNG 战报长图已下载。');
}

function closePosterDialog() {
  const dialog = $('#posterDialog');
  if (dialog.open) dialog.close();
}

function initPosterDialog() {
  const dialog = $('#posterDialog');
  if (!dialog) return;
  $('#posterClose').addEventListener('click', closePosterDialog);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closePosterDialog();
  });
  dialog.addEventListener('close', () => {
    if (state.posterUrl) {
      URL.revokeObjectURL(state.posterUrl);
      state.posterUrl = null;
    }
    state.posterBlob = null;
    const img = $('#posterPreview');
    if (img) img.removeAttribute('src');
  });
  $('#posterDownloadBtn').addEventListener('click', downloadPosterBlob);
  $('#posterCopyBtn').addEventListener('click', async () => {
    if (state.currentReport) await copyReportSummary(state.currentReport);
  });
}

/* ============================== 战报与判词交互 ============================== */

function handleReportActionClick(event) {
  const btn = event.target.closest('[data-report-action]');
  if (!btn) return;
  const report = state.currentReport;
  const action = btn.dataset.reportAction;
  if (action === 'back' || action === 'again') {
    goSetup();
    return;
  }
  if (!report) return;
  if (action === 'replay' || action === 'replay-top') {
    replayReport(report);
    return;
  }
  if (action === 'json') { downloadReportJson(report); return; }
  if (action === 'md') { downloadReportMarkdown(report); return; }
  if (action === 'copy') { copyReportSummary(report); return; }
  if (action === 'poster') { openPosterPreview(report); return; }
}

function initReportUI() {
  const content = $('#reportContent');
  if (content) content.addEventListener('click', handleReportActionClick);
  const verdict = $('#verdictDialog');
  if (verdict) {
    verdict.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-verdict-action]');
      if (!btn) return;
      const report = state.currentReport;
      if (btn.dataset.verdictAction === 'again') {
        if (verdict.open) verdict.close();
        goSetup();
      } else if (btn.dataset.verdictAction === 'report' && report) {
        if (verdict.open) verdict.close();
        openReport(report, { origin: state.reportOrigin });
      }
    });
  }
  initPosterDialog();
}
