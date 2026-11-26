import { SimulationEngine, DEFAULT_PARAMS } from './simulation.js';
import { THREAT_STATES } from './defense.js';
import { TacticalRenderer } from './renderer.js';
import {
  runDeterministicValidation,
  renderValidationTrajectoryChart,
  renderValidationErrorChart,
  runMonteCarloExperiment,
  renderSurvivalChart,
  renderSensitivityChart,
  buildExperimentCSV,
  downloadCSV
} from './experiments.js';

const STATUS_META = Object.freeze({
  idle: { label: 'EN ESPERA', cls: 'status-idle' },
  running: { label: 'EN CURSO', cls: 'status-running' },
  paused: { label: 'PAUSADA', cls: 'status-paused' },
  finished: { label: 'FINALIZADA', cls: 'status-finished' }
});

const STATE_COLOR_CLASSES = Object.freeze({
  [THREAT_STATES.NO_DETECTADA]: 'text-muted',
  [THREAT_STATES.RASTRADA]: 'text-warn',
  [THREAT_STATES.EVALUADA_INOCUA]: 'text-cyan',
  [THREAT_STATES.EVALUADA_LETAL]: 'text-warn',
  [THREAT_STATES.ENGANCHADA]: 'text-hostile',
  [THREAT_STATES.NEUTRALIZADA]: 'text-ok',
  [THREAT_STATES.IMPACTO]: 'text-hostile',
  [THREAT_STATES.PERDIDA]: 'text-muted'
});

const PARAM_KEYS = Object.keys(DEFAULT_PARAMS);

const dom = {
  tabButtons: document.querySelectorAll('.tab-btn[data-tab]'),
  tabPanels: {
    realtime: document.getElementById('tab-realtime'),
    validation: document.getElementById('tab-validation'),
    montecarlo: document.getElementById('tab-montecarlo')
  },
  headerModeBadge: document.getElementById('header-mode-badge'),
  simTime: document.getElementById('sim-time'),
  simStatus: document.getElementById('sim-status'),
  btnStart: document.getElementById('btn-start'),
  btnPause: document.getElementById('btn-pause'),
  btnStep: document.getElementById('btn-step'),
  btnReset: document.getElementById('btn-reset'),
  btnResetParams: document.getElementById('btn-reset-params'),
  btnRandomSeed: document.getElementById('btn-random-seed'),
  btnClearLog: document.getElementById('btn-clear-log'),
  speedButtons: document.querySelectorAll('#speed-selector .seg-btn'),
  canvas: document.getElementById('tactical-canvas'),
  hudRadarSweep: document.getElementById('hud-radar-sweep'),
  hudCoordinates: document.getElementById('hud-coordinates'),
  kpiActiveThreats: document.getElementById('kpi-active-threats'),
  kpiIntercepted: document.getElementById('kpi-intercepted'),
  kpiHits: document.getElementById('kpi-hits'),
  kpiIgnored: document.getElementById('kpi-ignored'),
  kpiInterceptors: document.getElementById('kpi-interceptors'),
  kpiTracks: document.getElementById('kpi-tracks'),
  telemetryTrackCount: document.getElementById('telemetry-track-count'),
  threatTbody: document.getElementById('threat-tbody'),
  eventLog: document.getElementById('event-log'),
  btnRunValidation: document.getElementById('btn-run-validation'),
  valV0: document.getElementById('val-v0'),
  valAngle: document.getElementById('val-angle'),
  valG: document.getElementById('val-g'),
  valZ0: document.getElementById('val-z0'),
  valDts: document.getElementById('val-dts'),
  valAnaRange: document.getElementById('val-ana-range'),
  valAnaHeight: document.getElementById('val-ana-height'),
  valAnaTime: document.getElementById('val-ana-time'),
  valOrder: document.getElementById('val-order'),
  valTbody: document.getElementById('validation-tbody'),
  valTrajCanvas: document.getElementById('validation-traj-canvas'),
  valErrorCanvas: document.getElementById('validation-error-canvas'),
  btnRunMc: document.getElementById('btn-run-mc'),
  btnExportCsv: document.getElementById('btn-export-csv'),
  mcRuns: document.getElementById('mc-runs'),
  mcSeed: document.getElementById('mc-seed'),
  mcProgress: document.getElementById('mc-progress'),
  mcProgressLabel: document.getElementById('mc-progress-label'),
  mcTotalSummary: document.getElementById('mc-total-summary'),
  mcResultsTbody: document.getElementById('mc-results-tbody'),
  mcSensitivityTbody: document.getElementById('mc-sensitivity-tbody'),
  mcSurvivalCanvas: document.getElementById('mc-survival-canvas'),
  mcSensitivityCanvas: document.getElementById('mc-sensitivity-canvas')
};

const paramInputs = new Map();
document.querySelectorAll('[data-param]').forEach((el) => {
  paramInputs.set(el.dataset.param, el);
});

const rangeInputs = new Map();
document.querySelectorAll('input[type="range"][data-sync]').forEach((rangeEl) => {
  const targetId = rangeEl.dataset.sync;
  const targetInput = document.getElementById(targetId);
  if (targetInput && targetInput.dataset.param) {
    rangeInputs.set(targetInput.dataset.param, rangeEl);
  }
});

function readParamsFromUI() {
  const params = { ...DEFAULT_PARAMS };
  for (const key of PARAM_KEYS) {
    const el = paramInputs.get(key);
    if (!el) continue;
    if (key === 'mode') {
      params[key] = el.value === 'deterministic' ? 'deterministic' : 'stochastic';
    } else {
      const val = Number(el.value);
      params[key] = Number.isFinite(val) ? val : DEFAULT_PARAMS[key];
    }
  }
  return params;
}

function writeParamsToUI(params) {
  for (const key of PARAM_KEYS) {
    const el = paramInputs.get(key);
    if (!el || params[key] === undefined) continue;
    el.value = String(params[key]);
    const range = rangeInputs.get(key);
    if (range) range.value = String(params[key]);
  }
  updateHeaderMode(params.mode);
}

function updateHeaderMode(mode) {
  if (!dom.headerModeBadge) return;
  dom.headerModeBadge.textContent = mode === 'deterministic' ? 'DETERMINÍSTICO' : 'ESTOCÁSTICO';
}

const renderer = new TacticalRenderer(dom.canvas);
let engine = new SimulationEngine(readParamsFromUI());
let isPlaying = false;
let speedMultiplier = 1;
let rafId = null;
let lastFrameTime = null;
let simAccumulator = 0;
let renderedEventCount = 0;

function syncButtonsAndStatus() {
  const status = engine.status;
  const meta = STATUS_META[status] ?? STATUS_META.idle;

  dom.simStatus.textContent = meta.label;
  dom.simStatus.className = `status-badge ${meta.cls}`;
  dom.simTime.textContent = `t = ${engine.t.toFixed(2)} s`;

  const deg = Math.round((engine.defense.radarAngle * 180) / Math.PI) % 360;
  dom.hudRadarSweep.textContent = `AZ: ${String(deg).padStart(3, '0')}°`;

  dom.btnStart.disabled = isPlaying;
  dom.btnPause.disabled = !isPlaying;
  dom.btnStep.disabled = isPlaying || status === 'finished';
}

function renderKPIs(metrics) {
  dom.kpiActiveThreats.textContent = `${metrics.activeThreats} / ${metrics.totalThreats}`;
  dom.kpiIntercepted.textContent = String(metrics.neutralized);
  dom.kpiHits.textContent = String(metrics.impacts);
  dom.kpiIgnored.textContent = String(metrics.missed);
  dom.kpiInterceptors.textContent = `${metrics.interceptorsRemaining} / ${metrics.interceptorsTotal}`;
  dom.kpiTracks.textContent = `${metrics.trackedCount} / ${engine.params.kmax}`;
  dom.telemetryTrackCount.textContent = `${metrics.trackedCount} pistas`;
}

function renderThreatTable() {
  if (engine.threats.length === 0) {
    dom.threatTbody.innerHTML = '<tr><td colspan="8" class="empty-cell">Sin amenazas configuradas.</td></tr>';
    return;
  }

  const hr = engine.params.hr ?? 25;
  const rows = [];

  for (const threat of engine.threats) {
    const state = threat.defenseState ?? THREAT_STATES.NO_DETECTADA;
    const stateCls = STATE_COLOR_CLASSES[state] ?? '';
    const profileLabel = threat.profile === 'skimmer' ? 'Rasante' : 'Balística';
    const typeText = threat.isDecoy ? `${profileLabel} (Señuelo)` : profileLabel;

    let distText = '—';
    let altText = '—';
    let velText = '—';
    let ttiText = '—';

    if (threat.status === 'flying') {
      distText = `${Math.round(threat.getRange(0, hr))} m`;
      altText = `${threat.y.toFixed(1)} m`;
      velText = `${threat.getSpeed().toFixed(0)} m/s`;
      const tti = engine.computeThreatTTI(threat);
      ttiText = tti !== null && Number.isFinite(tti) ? `${tti.toFixed(2)} s` : '—';
    } else if (threat.status === 'pending') {
      distText = `T+${Math.max(0, threat.launchTime - engine.t).toFixed(1)}s`;
    } else if (threat.impactX !== null) {
      distText = `${Math.round(threat.impactX)} m`;
      altText = '0.0 m';
    }

    const interceptorText = threat.assignedInterceptorId ?? '—';

    rows.push(
      `<tr>` +
        `<td>${threat.id}</td>` +
        `<td>${typeText}</td>` +
        `<td class="${stateCls}">${state}</td>` +
        `<td>${distText}</td>` +
        `<td>${altText}</td>` +
        `<td>${velText}</td>` +
        `<td>${ttiText}</td>` +
        `<td>${interceptorText}</td>` +
      `</tr>`
    );
  }

  dom.threatTbody.innerHTML = rows.join('');
}

function renderEvents() {
  const events = engine.events;
  if (renderedEventCount > events.length) {
    dom.eventLog.innerHTML = '';
    renderedEventCount = 0;
  }

  if (renderedEventCount === events.length) return;

  const frag = document.createDocumentFragment();
  for (let i = renderedEventCount; i < events.length; i++) {
    const ev = events[i];
    const li = document.createElement('li');
    li.className = `log-entry log-${ev.level ?? 'info'}`;
    li.innerHTML = `<span class="log-time tabular">${ev.time.toFixed(2)}s</span>${ev.message}`;
    frag.appendChild(li);
  }
  dom.eventLog.appendChild(frag);
  renderedEventCount = events.length;
  dom.eventLog.parentElement.scrollTop = dom.eventLog.parentElement.scrollHeight;
}

function refreshUI() {
  const metrics = engine.getMetrics();
  renderer.render(engine);
  syncButtonsAndStatus();
  renderKPIs(metrics);
  renderThreatTable();
  renderEvents();
}

function stopLoop() {
  isPlaying = false;
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  lastFrameTime = null;
  simAccumulator = 0;
}

function animationTick(timestamp) {
  if (!isPlaying) return;

  if (lastFrameTime === null) {
    lastFrameTime = timestamp;
  }
  const elapsedSec = Math.min(0.1, (timestamp - lastFrameTime) / 1000);
  lastFrameTime = timestamp;

  simAccumulator += elapsedSec * speedMultiplier;
  const dt = Math.max(0.001, engine.params.dt);
  let steps = 0;
  const maxStepsPerFrame = 40;

  while (simAccumulator >= dt && steps < maxStepsPerFrame && engine.status !== 'finished') {
    engine.step();
    simAccumulator -= dt;
    steps++;
  }

  if (engine.status === 'finished') {
    stopLoop();
  }

  refreshUI();

  if (isPlaying) {
    rafId = requestAnimationFrame(animationTick);
  }
}

function startSimulation() {
  if (engine.status === 'finished') {
    resetSimulation();
  }
  if (isPlaying) return;
  isPlaying = true;
  if (engine.status === 'idle' || engine.status === 'paused') {
    engine.status = 'running';
  }
  lastFrameTime = null;
  syncButtonsAndStatus();
  rafId = requestAnimationFrame(animationTick);
}

function pauseSimulation() {
  if (!isPlaying) return;
  stopLoop();
  if (engine.status === 'running') {
    engine.status = 'paused';
  }
  syncButtonsAndStatus();
}

function stepSimulation() {
  if (isPlaying || engine.status === 'finished') return;
  engine.step();
  if (engine.status === 'running') {
    engine.status = 'paused';
  }
  refreshUI();
}

function resetSimulation() {
  stopLoop();
  const params = readParamsFromUI();
  updateHeaderMode(params.mode);
  renderer.resetEffects();
  dom.eventLog.innerHTML = '';
  renderedEventCount = 0;
  engine.reset(params);
  refreshUI();
}

function bindParameterControls() {
  for (const [key, inputEl] of paramInputs.entries()) {
    const rangeEl = rangeInputs.get(key);

    const handleChange = () => {
      const params = readParamsFromUI();
      updateHeaderMode(params.mode);
      if (engine.status === 'idle') {
        renderer.resetEffects();
        dom.eventLog.innerHTML = '';
        renderedEventCount = 0;
        engine.reset(params);
      } else {
        engine.params = { ...engine.params, ...params };
        if (engine.defense) {
          engine.defense.params = engine.params;
        }
      }
      refreshUI();
    };

    inputEl.addEventListener('input', () => {
      if (rangeEl) rangeEl.value = inputEl.value;
      handleChange();
    });

    if (rangeEl) {
      rangeEl.addEventListener('input', () => {
        inputEl.value = rangeEl.value;
        handleChange();
      });
    }
  }

  dom.btnResetParams?.addEventListener('click', () => {
    writeParamsToUI(DEFAULT_PARAMS);
    resetSimulation();
  });

  dom.btnRandomSeed?.addEventListener('click', () => {
    const seedEl = paramInputs.get('seed');
    if (!seedEl) return;
    seedEl.value = String(Math.floor(1 + Math.random() * 999999));
    if (engine.status === 'idle') {
      resetSimulation();
    } else {
      engine.params.seed = Number(seedEl.value);
    }
  });
}

function bindTransportAndTabs() {
  dom.btnStart?.addEventListener('click', startSimulation);
  dom.btnPause?.addEventListener('click', pauseSimulation);
  dom.btnStep?.addEventListener('click', stepSimulation);
  dom.btnReset?.addEventListener('click', resetSimulation);

  dom.btnClearLog?.addEventListener('click', () => {
    dom.eventLog.innerHTML = '';
    renderedEventCount = engine.events.length;
  });

  dom.speedButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const spd = Number(btn.dataset.speed);
      if (!Number.isFinite(spd)) return;
      speedMultiplier = spd;
      dom.speedButtons.forEach((other) => {
        const active = other === btn;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-checked', String(active));
      });
    });
  });

  dom.tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTab = btn.dataset.tab;
      dom.tabButtons.forEach((other) => {
        const active = other === btn;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-selected', String(active));
      });

      Object.entries(dom.tabPanels).forEach(([tabName, panel]) => {
        if (!panel) return;
        const active = tabName === targetTab;
        panel.hidden = !active;
        panel.classList.toggle('is-active', active);
      });

      if (targetTab === 'realtime') {
        renderer.render(engine);
      } else if (targetTab === 'validation' && lastValidationResult) {
        renderValidationTrajectoryChart(dom.valTrajCanvas, lastValidationResult);
        renderValidationErrorChart(dom.valErrorCanvas, lastValidationResult);
      } else if (targetTab === 'montecarlo' && lastMcResult) {
        renderSurvivalChart(dom.mcSurvivalCanvas, lastMcResult.summaryRows);
        renderSensitivityChart(dom.mcSensitivityCanvas, lastMcResult.sensitivityRows);
      }
    });
  });

  dom.canvas?.addEventListener('mousemove', (e) => {
    const rect = dom.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = renderer.screenToWorld(sx, sy);
    dom.hudCoordinates.textContent = `X: ${Math.round(world.x)} m | Z: ${Math.round(world.y)} m`;
  });

  window.addEventListener('resize', () => {
    renderer.render(engine);
    if (lastValidationResult && !dom.tabPanels.validation.hidden) {
      renderValidationTrajectoryChart(dom.valTrajCanvas, lastValidationResult);
      renderValidationErrorChart(dom.valErrorCanvas, lastValidationResult);
    }
    if (lastMcResult && !dom.tabPanels.montecarlo.hidden) {
      renderSurvivalChart(dom.mcSurvivalCanvas, lastMcResult.summaryRows);
      renderSensitivityChart(dom.mcSensitivityCanvas, lastMcResult.sensitivityRows);
    }
  });
}

let lastValidationResult = null;
let lastMcResult = null;
let isMcRunning = false;

function executeValidation() {
  const v0 = Number(dom.valV0?.value) || 400;
  const angleDeg = Number(dom.valAngle?.value) || 45;
  const g = Number(dom.valG?.value) || 9.80665;
  const z0 = Number(dom.valZ0?.value) || 0;
  const dts = (dom.valDts?.value ?? '0.5, 0.1, 0.05, 0.01')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);

  const result = runDeterministicValidation({
    v0,
    angleDeg,
    g,
    z0,
    dts: dts.length > 0 ? dts : [0.5, 0.1, 0.05, 0.01]
  });
  lastValidationResult = result;

  dom.valAnaRange.textContent = `${result.exactRange.toFixed(3)} m`;
  dom.valAnaHeight.textContent = `${result.maxHeight.toFixed(3)} m`;
  dom.valAnaTime.textContent = `${result.flightTime.toFixed(3)} s`;
  dom.valOrder.textContent = Number.isFinite(result.observedOrder)
    ? `p ≈ ${result.observedOrder.toFixed(2)}`
    : 'Exacto (O(Δt⁴))';

  dom.valTbody.innerHTML = result.rows
    .map(
      (r) =>
        `<tr>` +
          `<td>${r.dt}</td>` +
          `<td>${r.steps}</td>` +
          `<td>${r.rangeNum.toFixed(4)}</td>` +
          `<td>${r.rangeAna.toFixed(4)}</td>` +
          `<td>${r.absError.toExponential(3)}</td>` +
          `<td>${r.maxErrorLinf.toExponential(3)}</td>` +
          `<td>${r.relErrorPct.toExponential(3)}%</td>` +
          `<td>${r.computeMs.toFixed(3)}</td>` +
        `</tr>`
    )
    .join('');

  renderValidationTrajectoryChart(dom.valTrajCanvas, result);
  renderValidationErrorChart(dom.valErrorCanvas, result);
}

async function executeMonteCarlo() {
  if (isMcRunning) return;
  isMcRunning = true;

  const runs = Math.max(100, Math.trunc(Number(dom.mcRuns?.value) || 100));
  if (dom.mcRuns) dom.mcRuns.value = String(runs);
  const baseSeed = Math.trunc(Number(dom.mcSeed?.value) || 12345);

  dom.btnRunMc.disabled = true;
  dom.btnExportCsv.disabled = true;
  dom.mcProgress.value = 0;
  dom.mcProgressLabel.textContent = '0%';
  dom.mcTotalSummary.textContent = 'Ejecutando lote...';

  const result = await runMonteCarloExperiment({
    baseParams: readParamsFromUI(),
    runs,
    baseSeed,
    onProgress: (pct) => {
      dom.mcProgress.value = pct;
      dom.mcProgressLabel.textContent = `${Math.round(pct)}%`;
    }
  });

  lastMcResult = result;

  dom.mcResultsTbody.innerHTML = result.summaryRows
    .map((r) => {
      const ciText =
        r.mode === 'Determinístico'
          ? 'Determinístico'
          : `Wald [${(r.ci.waldLow * 100).toFixed(1)}%, ${(r.ci.waldHigh * 100).toFixed(1)}%] | Wilson [${(r.ci.wilsonLow * 100).toFixed(1)}%, ${(r.ci.wilsonHigh * 100).toFixed(1)}%]`;
      return (
        `<tr>` +
          `<td>Nₐ = ${r.na}</td>` +
          `<td>${r.mode}</td>` +
          `<td>${r.runs}</td>` +
          `<td><strong>${r.survivalPct.toFixed(1)}%</strong> <span class="text-muted">${ciText}</span></td>` +
          `<td>${r.neutralized.mean.toFixed(2)} ± ${r.neutralized.halfCI.toFixed(2)}</td>` +
          `<td>${r.impacts.mean.toFixed(2)} ± ${r.impacts.halfCI.toFixed(2)}</td>` +
          `<td>${r.interceptorsUsed.mean.toFixed(2)} ± ${r.interceptorsUsed.halfCI.toFixed(2)}</td>` +
        `</tr>`
      );
    })
    .join('');

  dom.mcSensitivityTbody.innerHTML = result.sensitivityRows
    .map(
      (r) =>
        `<tr>` +
          `<td>Nₐ = ${r.na}</td>` +
          `<td>${r.taufc.toFixed(1)} s</td>` +
          `<td>${r.runs}</td>` +
          `<td><strong>${r.survivalPct.toFixed(1)}%</strong> <span class="text-muted">[${(r.ci.wilsonLow * 100).toFixed(1)}%, ${(r.ci.wilsonHigh * 100).toFixed(1)}%]</span></td>` +
          `<td>${r.neutralized.mean.toFixed(2)} ± ${r.neutralized.halfCI.toFixed(2)}</td>` +
          `<td>${r.interceptorsUsed.mean.toFixed(2)} ± ${r.interceptorsUsed.halfCI.toFixed(2)}</td>` +
        `</tr>`
    )
    .join('');

  dom.mcTotalSummary.textContent = `${result.rawRuns.length} corridas completadas`;
  dom.btnRunMc.disabled = false;
  dom.btnExportCsv.disabled = false;
  isMcRunning = false;

  renderSurvivalChart(dom.mcSurvivalCanvas, result.summaryRows);
  renderSensitivityChart(dom.mcSensitivityCanvas, result.sensitivityRows);
}

function bindExperimentControls() {
  dom.btnRunValidation?.addEventListener('click', executeValidation);
  dom.btnRunMc?.addEventListener('click', executeMonteCarlo);
  dom.btnExportCsv?.addEventListener('click', () => {
    if (!lastMcResult) return;
    const csv = buildExperimentCSV(lastMcResult);
    downloadCSV(csv, `cupula_naval_mc_N${lastMcResult.runs}_S${lastMcResult.baseSeed}.csv`);
  });
}

bindParameterControls();
bindTransportAndTabs();
bindExperimentControls();
updateHeaderMode(engine.params.mode);
refreshUI();

