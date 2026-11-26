import { rk4Step } from './physics.js';
import { SimulationEngine } from './simulation.js';

const yieldToUI = () => new Promise((resolve) => setTimeout(resolve, 0));

function setupCanvas(canvas) {
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  const width = rect.width > 0 ? rect.width : canvas.clientWidth || 600;
  const height = rect.height > 0 ? rect.height : canvas.clientHeight || 310;
  const dpr = window.devicePixelRatio || 1;
  const targetW = Math.round(width * dpr);
  const targetH = Math.round(height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

export function runDeterministicValidation({
  v0 = 400,
  angleDeg = 45,
  g = 9.80665,
  z0 = 0,
  dts = [0.5, 0.1, 0.05, 0.01]
} = {}) {
  const angleRad = (angleDeg * Math.PI) / 180;
  const vx0 = v0 * Math.cos(angleRad);
  const vy0 = v0 * Math.sin(angleRad);

  const flightTime = (vy0 + Math.sqrt(vy0 * vy0 + 2 * g * z0)) / g;
  const exactRange = z0 === 0 ? (v0 * v0 * Math.sin(2 * angleRad)) / g : vx0 * flightTime;
  const maxHeight = z0 + (vy0 * vy0) / (2 * g);

  const analyticalPoints = [];
  const sampleCount = 160;
  for (let i = 0; i <= sampleCount; i++) {
    const t = (flightTime * i) / sampleCount;
    analyticalPoints.push({
      t,
      x: vx0 * t,
      y: Math.max(0, z0 + vy0 * t - 0.5 * g * t * t)
    });
  }

  const vacuumDeriv = (s) => ({
    dx: s.vx,
    dy: s.vy,
    dvx: 0,
    dvy: -g
  });

  const sortedDts = [...dts]
    .filter((d) => Number.isFinite(d) && d > 0)
    .sort((a, b) => b - a);

  const rows = [];

  for (const dt of sortedDts) {
    const tStart = performance.now();
    let s = { x: 0, y: z0, vx: vx0, vy: vy0 };
    let t = 0;
    let steps = 0;
    let maxErrorLinf = 0;
    const points = [{ t: 0, x: s.x, y: s.y }];
    const maxSteps = Math.ceil((flightTime * 2) / dt) + 10;
    let rangeNum = 0;

    while (steps < maxSteps) {
      const next = rk4Step(s, dt, vacuumDeriv, t);
      steps++;
      t += dt;

      if (next.y <= 0 && steps > 0) {
        const denom = s.y - next.y;
        const frac = denom > 1e-12 ? s.y / denom : 1;
        rangeNum = s.x + frac * (next.x - s.x);
        points.push({ t: t - dt + frac * dt, x: rangeNum, y: 0 });
        break;
      }

      const exactX = vx0 * t;
      const exactY = z0 + vy0 * t - 0.5 * g * t * t;
      const stepErr = Math.hypot(next.x - exactX, next.y - exactY);
      if (stepErr > maxErrorLinf) maxErrorLinf = stepErr;

      if (steps <= 600 || steps % Math.max(1, Math.floor(maxSteps / 300)) === 0) {
        points.push({ t, x: next.x, y: next.y });
      }
      s = next;
    }

    const computeMs = performance.now() - tStart;
    const absError = Math.abs(rangeNum - exactRange);
    const relErrorPct = exactRange > 0 ? (absError / exactRange) * 100 : 0;

    rows.push({
      dt,
      steps,
      rangeNum,
      rangeAna: exactRange,
      absError,
      maxErrorLinf,
      relErrorPct,
      computeMs,
      points
    });
  }

  let observedOrder = 4.0;
  if (rows.length >= 2) {
    const first = rows[0];
    const last = rows[rows.length - 1];
    if (first.absError > 1e-12 && last.absError > 1e-12 && first.dt > last.dt) {
      observedOrder = Math.log(first.absError / last.absError) / Math.log(first.dt / last.dt);
    }
  }

  return {
    v0,
    angleDeg,
    g,
    z0,
    flightTime,
    exactRange,
    maxHeight,
    observedOrder,
    analyticalPoints,
    rows
  };
}

export function renderValidationTrajectoryChart(canvas, result) {
  const setup = setupCanvas(canvas);
  if (!setup || !result) return;
  const { ctx, width, height } = setup;

  const pad = { left: 58, right: 20, top: 24, bottom: 38 };
  const plotW = Math.max(1, width - pad.left - pad.right);
  const plotH = Math.max(1, height - pad.top - pad.bottom);

  const xMax = result.exactRange * 1.05;
  const yMax = result.maxHeight * 1.15;

  const toX = (x) => pad.left + (x / xMax) * plotW;
  const toY = (y) => pad.top + ((yMax - y) / yMax) * plotH;

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  ctx.font = '11px ui-monospace, Consolas, monospace';
  ctx.fillStyle = '#849bb8';

  for (let i = 0; i <= 4; i++) {
    const yVal = (yMax * i) / 4;
    const py = toY(yVal);
    ctx.beginPath();
    ctx.moveTo(pad.left, py);
    ctx.lineTo(pad.left + plotW, py);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(yVal)}m`, pad.left - 6, py + 4);
  }

  for (let i = 0; i <= 5; i++) {
    const xVal = (xMax * i) / 5;
    const px = toX(xVal);
    ctx.beginPath();
    ctx.moveTo(px, pad.top);
    ctx.lineTo(px, pad.top + plotH);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillText(`${(xVal / 1000).toFixed(1)}km`, px, pad.top + plotH + 16);
  }

  ctx.beginPath();
  result.analyticalPoints.forEach((p, idx) => {
    const sx = toX(p.x);
    const sy = toY(p.y);
    if (idx === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  });
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  const palette = ['#f59e0b', '#22c55e', '#a78bfa', '#f43f5e'];
  result.rows.forEach((row, rIdx) => {
    const color = palette[rIdx % palette.length];
    ctx.beginPath();
    row.points.forEach((p, idx) => {
      const sx = toX(p.x);
      const sy = toY(p.y);
      if (idx === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    const lastPt = row.points[row.points.length - 1];
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(toX(lastPt.x), toY(lastPt.y), 3.5, 0, Math.PI * 2);
    ctx.fill();
  });

  const legendItems = [
    { label: 'Analítica Exacta', color: '#38bdf8' },
    ...result.rows.map((r, i) => ({
      label: `RK4 Δt=${r.dt}s`,
      color: palette[i % palette.length]
    }))
  ];

  let lx = pad.left + 8;
  const ly = pad.top + 12;
  ctx.font = '10px ui-monospace, Consolas, monospace';
  legendItems.forEach((item) => {
    ctx.fillStyle = item.color;
    ctx.fillRect(lx, ly - 7, 10, 3);
    ctx.fillStyle = '#d3e1f2';
    ctx.textAlign = 'left';
    ctx.fillText(item.label, lx + 14, ly - 3);
    lx += ctx.measureText(item.label).width + 26;
  });
}

export function renderValidationErrorChart(canvas, result) {
  const setup = setupCanvas(canvas);
  if (!setup || !result || result.rows.length === 0) return;
  const { ctx, width, height } = setup;

  const pad = { left: 64, right: 24, top: 28, bottom: 42 };
  const plotW = Math.max(1, width - pad.left - pad.right);
  const plotH = Math.max(1, height - pad.top - pad.bottom);

  const rows = result.rows;
  const logErrors = rows.map((r) => Math.log10(Math.max(1e-6, r.absError)));
  const minLog = Math.floor(Math.min(...logErrors, -4));
  const maxLog = Math.ceil(Math.max(...logErrors, 1));
  const spanLog = Math.max(1, maxLog - minLog);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  ctx.font = '11px ui-monospace, Consolas, monospace';
  ctx.fillStyle = '#849bb8';

  for (let lv = minLog; lv <= maxLog; lv++) {
    const py = pad.top + ((maxLog - lv) / spanLog) * plotH;
    ctx.beginPath();
    ctx.moveTo(pad.left, py);
    ctx.lineTo(pad.left + plotW, py);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(`10^${lv} m`, pad.left - 8, py + 4);
  }

  const slotW = plotW / rows.length;
  const barW = Math.min(54, slotW * 0.52);

  rows.forEach((row, i) => {
    const cx = pad.left + slotW * (i + 0.5);
    const lv = logErrors[i];
    const topY = pad.top + ((maxLog - lv) / spanLog) * plotH;
    const bottomY = pad.top + plotH;
    const h = Math.max(3, bottomY - topY);

    ctx.fillStyle = 'rgba(56, 189, 248, 0.78)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.2;
    ctx.fillRect(cx - barW / 2, topY, barW, h);
    ctx.strokeRect(cx - barW / 2, topY, barW, h);

    ctx.fillStyle = '#e6eef8';
    ctx.textAlign = 'center';
    ctx.font = '10px ui-monospace, Consolas, monospace';
    ctx.fillText(`${row.absError.toExponential(2)} m`, cx, Math.max(14, topY - 14));
    ctx.fillStyle = '#22c55e';
    ctx.fillText(`${row.computeMs.toFixed(2)} ms`, cx, Math.max(24, topY - 3));

    ctx.fillStyle = '#9fb2c9';
    ctx.font = '11px ui-monospace, Consolas, monospace';
    ctx.fillText(`Δt=${row.dt}s`, cx, bottomY + 18);
  });
}

export function computeProportionCI(successes, n) {
  if (n <= 0) {
    return { pHat: 0, waldHalf: 0, waldLow: 0, waldHigh: 0, wilsonLow: 0, wilsonHigh: 0 };
  }
  const z = 1.96;
  const z2 = z * z;
  const pHat = successes / n;
  const se = Math.sqrt((pHat * (1 - pHat)) / n);
  const waldHalf = z * se;
  const waldLow = Math.max(0, pHat - waldHalf);
  const waldHigh = Math.min(1, pHat + waldHalf);

  const denom = 1 + z2 / n;
  const center = (pHat + z2 / (2 * n)) / denom;
  const halfWilson = (z * Math.sqrt((pHat * (1 - pHat)) / n + z2 / (4 * n * n))) / denom;
  const wilsonLow = Math.max(0, center - halfWilson);
  const wilsonHigh = Math.min(1, center + halfWilson);

  return { pHat, waldHalf, waldLow, waldHigh, wilsonLow, wilsonHigh };
}

export function computeMeanCI(values) {
  const n = values.length;
  if (n === 0) return { mean: 0, std: 0, halfCI: 0 };
  const mean = values.reduce((a, b) => a + b, 0) / n;
  if (n === 1) return { mean, std: 0, halfCI: 0 };
  let sq = 0;
  for (const v of values) {
    const d = v - mean;
    sq += d * d;
  }
  const std = Math.sqrt(sq / (n - 1));
  const halfCI = 1.96 * (std / Math.sqrt(n));
  return { mean, std, halfCI };
}

export async function runMonteCarloExperiment({
  baseParams,
  runs = 100,
  baseSeed = 12345,
  onProgress = null
}) {
  const nRuns = Math.max(100, Math.trunc(runs));
  const saturationLevels = [5, 10, 20];
  const sensitivityLatencies = [0.5, 1.2, 2.0, 3.0];
  const sensitivityRuns = 50;

  const totalSimulations =
    saturationLevels.length * (1 + nRuns) +
    sensitivityLatencies.length * sensitivityRuns;
  let completed = 0;

  const reportProgress = () => {
    if (typeof onProgress === 'function') {
      onProgress(Math.min(100, (completed / totalSimulations) * 100));
    }
  };

  const summaryRows = [];
  const rawRuns = [];

  for (const na of saturationLevels) {
    const detEngine = new SimulationEngine(
      { ...baseParams, mode: 'deterministic', na, seed: baseSeed },
      { recordEvents: false }
    );
    const detM = detEngine.runToCompletion();
    completed++;
    reportProgress();

    const detSurv = detM.shipSurvived ? 1 : 0;
    summaryRows.push({
      na,
      mode: 'Determinístico',
      runs: 1,
      survivalPct: detSurv * 100,
      ci: computeProportionCI(detSurv, 1),
      neutralized: computeMeanCI([detM.neutralized]),
      impacts: computeMeanCI([detM.impacts]),
      interceptorsUsed: computeMeanCI([detM.interceptorsUsed])
    });

    rawRuns.push({
      group: 'Saturacion',
      na,
      taufc: baseParams.taufc,
      mode: 'Determinístico',
      runIndex: 1,
      seed: baseSeed,
      metrics: detM
    });

    let survivedCount = 0;
    const neutList = [];
    const impList = [];
    const intList = [];

    for (let k = 0; k < nRuns; k++) {
      const seed = baseSeed + k;
      const eng = new SimulationEngine(
        { ...baseParams, mode: 'stochastic', na, seed },
        { recordEvents: false }
      );
      const m = eng.runToCompletion();
      if (m.shipSurvived) survivedCount++;
      neutList.push(m.neutralized);
      impList.push(m.impacts);
      intList.push(m.interceptorsUsed);

      rawRuns.push({
        group: 'Saturacion',
        na,
        taufc: baseParams.taufc,
        mode: 'Estocástico',
        runIndex: k + 1,
        seed,
        metrics: m
      });

      completed++;
      if (k % 15 === 14) {
        reportProgress();
        await yieldToUI();
      }
    }

    reportProgress();
    await yieldToUI();

    const ci = computeProportionCI(survivedCount, nRuns);
    summaryRows.push({
      na,
      mode: 'Estocástico',
      runs: nRuns,
      survivalPct: ci.pHat * 100,
      ci,
      neutralized: computeMeanCI(neutList),
      impacts: computeMeanCI(impList),
      interceptorsUsed: computeMeanCI(intList)
    });
  }

  const sensitivityRows = [];
  const sensitivityNa = 15;

  for (const taufc of sensitivityLatencies) {
    let survivedCount = 0;
    const neutList = [];
    const impList = [];
    const intList = [];

    for (let k = 0; k < sensitivityRuns; k++) {
      const seed = baseSeed + k;
      const eng = new SimulationEngine(
        { ...baseParams, mode: 'stochastic', na: sensitivityNa, taufc, seed },
        { recordEvents: false }
      );
      const m = eng.runToCompletion();
      if (m.shipSurvived) survivedCount++;
      neutList.push(m.neutralized);
      impList.push(m.impacts);
      intList.push(m.interceptorsUsed);

      rawRuns.push({
        group: 'Sensibilidad',
        na: sensitivityNa,
        taufc,
        mode: 'Estocástico',
        runIndex: k + 1,
        seed,
        metrics: m
      });

      completed++;
      if (k % 15 === 14) {
        reportProgress();
        await yieldToUI();
      }
    }

    reportProgress();
    await yieldToUI();

    const ci = computeProportionCI(survivedCount, sensitivityRuns);
    sensitivityRows.push({
      na: sensitivityNa,
      taufc,
      runs: sensitivityRuns,
      survivalPct: ci.pHat * 100,
      ci,
      neutralized: computeMeanCI(neutList),
      impacts: computeMeanCI(impList),
      interceptorsUsed: computeMeanCI(intList)
    });
  }

  reportProgress();

  return {
    runs: nRuns,
    baseSeed,
    summaryRows,
    sensitivityRows,
    rawRuns
  };
}

export function renderSurvivalChart(canvas, summaryRows) {
  const setup = setupCanvas(canvas);
  if (!setup || !summaryRows || summaryRows.length === 0) return;
  const { ctx, width, height } = setup;

  const pad = { left: 50, right: 20, top: 34, bottom: 40 };
  const plotW = Math.max(1, width - pad.left - pad.right);
  const plotH = Math.max(1, height - pad.top - pad.bottom);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  ctx.font = '11px ui-monospace, Consolas, monospace';
  ctx.fillStyle = '#849bb8';

  for (let pct = 0; pct <= 100; pct += 25) {
    const py = pad.top + ((100 - pct) / 100) * plotH;
    ctx.beginPath();
    ctx.moveTo(pad.left, py);
    ctx.lineTo(pad.left + plotW, py);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(`${pct}%`, pad.left - 8, py + 4);
  }

  const levels = [5, 10, 20];
  const groupW = plotW / levels.length;
  const barW = Math.min(44, groupW * 0.28);
  const gap = 8;

  levels.forEach((na, idx) => {
    const det = summaryRows.find((r) => r.na === na && r.mode === 'Determinístico');
    const sto = summaryRows.find((r) => r.na === na && r.mode === 'Estocástico');
    const cx = pad.left + groupW * (idx + 0.5);

    if (det) {
      const bx = cx - barW - gap / 2;
      const barH = (det.survivalPct / 100) * plotH;
      const by = pad.top + plotH - barH;
      ctx.fillStyle = 'rgba(56, 189, 248, 0.78)';
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.2;
      ctx.fillRect(bx, by, barW, barH);
      ctx.strokeRect(bx, by, barW, barH);

      ctx.fillStyle = '#e6eef8';
      ctx.textAlign = 'center';
      ctx.font = '10px ui-monospace, Consolas, monospace';
      ctx.fillText(`${det.survivalPct.toFixed(0)}%`, bx + barW / 2, by - 5);
    }

    if (sto) {
      const bx = cx + gap / 2;
      const barH = (sto.survivalPct / 100) * plotH;
      const by = pad.top + plotH - barH;
      ctx.fillStyle = 'rgba(34, 197, 94, 0.75)';
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 1.2;
      ctx.fillRect(bx, by, barW, barH);
      ctx.strokeRect(bx, by, barW, barH);

      const lowY = pad.top + ((100 - sto.ci.wilsonLow * 100) / 100) * plotH;
      const highY = pad.top + ((100 - sto.ci.wilsonHigh * 100) / 100) * plotH;
      const errX = bx + barW / 2;

      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(errX, highY);
      ctx.lineTo(errX, lowY);
      ctx.moveTo(errX - 6, highY);
      ctx.lineTo(errX + 6, highY);
      ctx.moveTo(errX - 6, lowY);
      ctx.lineTo(errX + 6, lowY);
      ctx.stroke();

      ctx.fillStyle = '#e6eef8';
      ctx.textAlign = 'center';
      ctx.font = '10px ui-monospace, Consolas, monospace';
      ctx.fillText(`${sto.survivalPct.toFixed(1)}%`, errX, Math.max(12, highY - 6));
    }

    ctx.fillStyle = '#9fb2c9';
    ctx.font = '11px ui-monospace, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`Na = ${na}`, cx, pad.top + plotH + 18);
  });

  ctx.font = '10px ui-monospace, Consolas, monospace';
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(pad.left + 4, 10, 10, 10);
  ctx.fillStyle = '#d3e1f2';
  ctx.textAlign = 'left';
  ctx.fillText('Determinístico', pad.left + 18, 19);

  ctx.fillStyle = '#22c55e';
  ctx.fillRect(pad.left + 124, 10, 10, 10);
  ctx.fillStyle = '#d3e1f2';
  ctx.fillText('Estocástico (IC 95% Wilson)', pad.left + 138, 19);
}

export function renderSensitivityChart(canvas, sensitivityRows) {
  const setup = setupCanvas(canvas);
  if (!setup || !sensitivityRows || sensitivityRows.length === 0) return;
  const { ctx, width, height } = setup;

  const pad = { left: 50, right: 20, top: 34, bottom: 40 };
  const plotW = Math.max(1, width - pad.left - pad.right);
  const plotH = Math.max(1, height - pad.top - pad.bottom);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  ctx.font = '11px ui-monospace, Consolas, monospace';
  ctx.fillStyle = '#849bb8';

  for (let pct = 0; pct <= 100; pct += 25) {
    const py = pad.top + ((100 - pct) / 100) * plotH;
    ctx.beginPath();
    ctx.moveTo(pad.left, py);
    ctx.lineTo(pad.left + plotW, py);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(`${pct}%`, pad.left - 8, py + 4);
  }

  const slotW = plotW / sensitivityRows.length;
  const barW = Math.min(54, slotW * 0.52);

  sensitivityRows.forEach((row, i) => {
    const cx = pad.left + slotW * (i + 0.5);
    const barH = (row.survivalPct / 100) * plotH;
    const by = pad.top + plotH - barH;

    ctx.fillStyle = 'rgba(245, 158, 11, 0.78)';
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.2;
    ctx.fillRect(cx - barW / 2, by, barW, barH);
    ctx.strokeRect(cx - barW / 2, by, barW, barH);

    const lowY = pad.top + ((100 - row.ci.wilsonLow * 100) / 100) * plotH;
    const highY = pad.top + ((100 - row.ci.wilsonHigh * 100) / 100) * plotH;

    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, highY);
    ctx.lineTo(cx, lowY);
    ctx.moveTo(cx - 6, highY);
    ctx.lineTo(cx + 6, highY);
    ctx.moveTo(cx - 6, lowY);
    ctx.lineTo(cx + 6, lowY);
    ctx.stroke();

    ctx.fillStyle = '#e6eef8';
    ctx.textAlign = 'center';
    ctx.font = '10px ui-monospace, Consolas, monospace';
    ctx.fillText(`${row.survivalPct.toFixed(1)}%`, cx, Math.max(12, highY - 6));

    ctx.fillStyle = '#9fb2c9';
    ctx.font = '11px ui-monospace, Consolas, monospace';
    ctx.fillText(`τ_fc=${row.taufc}s`, cx, pad.top + plotH + 18);
  });

  ctx.fillStyle = '#d3e1f2';
  ctx.font = '10px ui-monospace, Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('Na = 15 (50 corridas/punto, barras de error IC 95% Wilson)', pad.left + 4, 18);
}

export function buildExperimentCSV(mcResult) {
  const lines = [];
  lines.push('# RESUMEN MONTE CARLO (SATURACION Na IN {5,10,20})');
  lines.push(
    'Escenario_Na,Modo,Corridas_N,Supervivencia_Pct,IC95_Wald_Inf_Pct,IC95_Wald_Sup_Pct,IC95_Wilson_Inf_Pct,IC95_Wilson_Sup_Pct,Neutralizadas_Media,Impactos_Medios,Interceptores_Gastados_Media'
  );

  for (const r of mcResult.summaryRows) {
    lines.push(
      [
        r.na,
        r.mode,
        r.runs,
        r.survivalPct.toFixed(2),
        (r.ci.waldLow * 100).toFixed(2),
        (r.ci.waldHigh * 100).toFixed(2),
        (r.ci.wilsonLow * 100).toFixed(2),
        (r.ci.wilsonHigh * 100).toFixed(2),
        r.neutralized.mean.toFixed(3),
        r.impacts.mean.toFixed(3),
        r.interceptorsUsed.mean.toFixed(3)
      ].join(',')
    );
  }

  lines.push('');
  lines.push('# ANALISIS DE SENSIBILIDAD (Na=15, tau_fc)');
  lines.push(
    'Escenario_Na,Tau_fc_s,Corridas_N,Supervivencia_Pct,IC95_Wald_Inf_Pct,IC95_Wald_Sup_Pct,IC95_Wilson_Inf_Pct,IC95_Wilson_Sup_Pct,Neutralizadas_Media,Impactos_Medios,Interceptores_Gastados_Media'
  );

  for (const r of mcResult.sensitivityRows) {
    lines.push(
      [
        r.na,
        r.taufc,
        r.runs,
        r.survivalPct.toFixed(2),
        (r.ci.waldLow * 100).toFixed(2),
        (r.ci.waldHigh * 100).toFixed(2),
        (r.ci.wilsonLow * 100).toFixed(2),
        (r.ci.wilsonHigh * 100).toFixed(2),
        r.neutralized.mean.toFixed(3),
        r.impacts.mean.toFixed(3),
        r.interceptorsUsed.mean.toFixed(3)
      ].join(',')
    );
  }

  lines.push('');
  lines.push('# CORRIDAS INDIVIDUALES');
  lines.push(
    'Grupo,Na,Tau_fc_s,Modo,Corrida,Semilla,Supervivencia_Buque,Neutralizadas,Impactos,Interceptores_Gastados,Tasa_Intercepcion_Pct,Tiempo_Fin_s,Viento_vw,Oleaje_Hs,Clutter_Cm'
  );

  for (const rec of mcResult.rawRuns) {
    const m = rec.metrics;
    lines.push(
      [
        rec.group,
        rec.na,
        rec.taufc,
        rec.mode,
        rec.runIndex,
        rec.seed,
        m.shipSurvived ? 1 : 0,
        m.neutralized,
        m.impacts,
        m.interceptorsUsed,
        m.interceptionRate.toFixed(2),
        m.time.toFixed(2),
        m.environment.vw.toFixed(3),
        m.environment.Hs.toFixed(3),
        m.environment.Cm.toFixed(4)
      ].join(',')
    );
  }

  return lines.join('\n');
}

export function downloadCSV(csvContent, filename = 'cupula_naval_montecarlo.csv') {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

