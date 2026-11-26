import { THREAT_STATES } from './defense.js';

const STATE_COLORS = Object.freeze({
  [THREAT_STATES.NO_DETECTADA]: '#64748b',
  [THREAT_STATES.RASTRADA]: '#facc15',
  [THREAT_STATES.EVALUADA_INOCUA]: '#38bdf8',
  [THREAT_STATES.EVALUADA_LETAL]: '#f97316',
  [THREAT_STATES.ENGANCHADA]: '#ff2e4c',
  [THREAT_STATES.NEUTRALIZADA]: '#22c55e',
  [THREAT_STATES.IMPACTO]: '#ef4444',
  [THREAT_STATES.PERDIDA]: '#475569'
});

const EARTH_EFFECTIVE_RADIUS = 8.495e6;

export class TacticalRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = 0;
    this.height = 0;
    this.dpr = window.devicePixelRatio || 1;
    this.maxObservedY = 11500;
    this.explosions = new Map();
    this.impacts = new Map();
    this.bounds = { xMin: -2200, xMax: 27000, yMin: -900, yMax: 12500 };
    this.resize();
  }

  resetEffects() {
    this.maxObservedY = 11500;
    this.explosions.clear();
    this.impacts.clear();
  }

  resize() {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.dpr = window.devicePixelRatio || 1;
    this.width = rect.width;
    this.height = rect.height;
    const targetW = Math.round(rect.width * this.dpr);
    const targetH = Math.round(rect.height * this.dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
  }

  _updateBounds(engine) {
    const rMax = engine.params.rmax ?? 25000;
    for (const threat of engine.threats) {
      if (threat.y > this.maxObservedY) {
        this.maxObservedY = threat.y;
      }
    }
    const xMax = Math.max(27000, rMax * 1.08);
    const xMin = -Math.max(2000, xMax * 0.085);
    const yMax = Math.max(12000, this.maxObservedY * 1.14);
    const yMin = -yMax * 0.08;
    this.bounds = { xMin, xMax, yMin, yMax };
  }

  worldToScreen(x, y) {
    const { xMin, xMax, yMin, yMax } = this.bounds;
    const padLeft = 46;
    const padRight = 18;
    const padTop = 26;
    const padBottom = 34;
    const usableW = Math.max(1, this.width - padLeft - padRight);
    const usableH = Math.max(1, this.height - padTop - padBottom);

    const sx = padLeft + ((x - xMin) / (xMax - xMin)) * usableW;
    const sy = padTop + ((yMax - y) / (yMax - yMin)) * usableH;
    return { x: sx, y: sy };
  }

  screenToWorld(sx, sy) {
    const { xMin, xMax, yMin, yMax } = this.bounds;
    const padLeft = 46;
    const padRight = 18;
    const padTop = 26;
    const padBottom = 34;
    const usableW = Math.max(1, this.width - padLeft - padRight);
    const usableH = Math.max(1, this.height - padTop - padBottom);

    const x = xMin + ((sx - padLeft) / usableW) * (xMax - xMin);
    const y = yMax - ((sy - padTop) / usableH) * (yMax - yMin);
    return { x, y };
  }

  _drawGrid() {
    const ctx = this.ctx;
    const { xMin, xMax, yMax } = this.bounds;
    const seaY = this.worldToScreen(0, 0).y;

    const xStep = xMax > 45000 ? 10000 : 5000;
    const yStep = yMax > 18000 ? 4000 : 2000;

    ctx.save();
    ctx.lineWidth = 1;
    ctx.font = '11px ui-monospace, Consolas, monospace';

    for (let x = 0; x <= xMax; x += xStep) {
      const p = this.worldToScreen(x, 0);
      ctx.strokeStyle = x === 0 ? 'rgba(56, 189, 248, 0.28)' : 'rgba(148, 163, 184, 0.12)';
      ctx.beginPath();
      ctx.moveTo(p.x, 12);
      ctx.lineTo(p.x, seaY);
      ctx.stroke();

      ctx.fillStyle = '#7b91ad';
      ctx.textAlign = 'center';
      ctx.fillText(`${(x / 1000).toFixed(0)} km`, p.x, seaY + 18);
    }

    for (let y = yStep; y <= yMax; y += yStep) {
      const p = this.worldToScreen(xMin, y);
      const pEnd = this.worldToScreen(xMax, y);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(pEnd.x, p.y);
      ctx.stroke();

      ctx.fillStyle = '#7b91ad';
      ctx.textAlign = 'right';
      const label = y >= 1000 ? `${(y / 1000).toFixed(0)}k` : `${y}m`;
      ctx.fillText(label, p.x - 6, p.y + 4);
    }
    ctx.restore();
  }

  _drawSea(hs, simTime) {
    const ctx = this.ctx;
    const { xMin, xMax } = this.bounds;
    const left = this.worldToScreen(xMin, 0);
    const right = this.worldToScreen(xMax, 0);
    const seaTop = left.y;

    ctx.save();
    const grad = ctx.createLinearGradient(0, seaTop, 0, this.height);
    grad.addColorStop(0, 'rgba(14, 52, 86, 0.72)');
    grad.addColorStop(1, 'rgba(5, 16, 29, 0.95)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, seaTop, this.width, this.height - seaTop);

    const ampPx = Math.min(12, 1.2 + hs * 2.1);
    const phase = simTime * 2.4;

    ctx.beginPath();
    ctx.moveTo(0, seaTop);
    const stepPx = 6;
    for (let px = 0; px <= this.width; px += stepPx) {
      const wave =
        Math.sin(px * 0.045 - phase) * ampPx * 0.65 +
        Math.sin(px * 0.11 + phase * 1.3) * ampPx * 0.35;
      ctx.lineTo(px, seaTop + wave);
    }
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.6)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(left.x, seaTop);
    ctx.lineTo(right.x, seaTop);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  _drawRadarGeometry(engine) {
    const ctx = this.ctx;
    const rMax = Math.max(1000, engine.params.rmax ?? 25000);
    const hr = Math.max(0, engine.params.hr ?? 25);
    const dHorizonAntenna = Math.sqrt(2 * EARTH_EFFECTIVE_RADIUS * hr);
    const antenna = this.worldToScreen(0, hr);

    ctx.save();

    const samples = 90;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i <= samples; i++) {
      const angle = (Math.PI * 0.55) * (i / samples);
      const wx = rMax * Math.cos(angle);
      const wy = hr + rMax * Math.sin(angle);
      if (wy < 0) continue;
      const p = this.worldToScreen(wx, wy);
      if (!started) {
        ctx.moveTo(p.x, p.y);
        started = true;
      } else {
        ctx.lineTo(p.x, p.y);
      }
    }
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.42)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.setLineDash([]);

    const arcLabelPos = this.worldToScreen(rMax * Math.cos(0.45), hr + rMax * Math.sin(0.45));
    ctx.fillStyle = 'rgba(56, 189, 248, 0.78)';
    ctx.font = '10px ui-monospace, Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`Rmax ${(rMax / 1000).toFixed(1)} km`, arcLabelPos.x + 6, arcLabelPos.y - 4);

    if (dHorizonAntenna < this.bounds.xMax) {
      const xEnd = Math.min(this.bounds.xMax, rMax);
      if (xEnd > dHorizonAntenna) {
        ctx.beginPath();
        const pStart = this.worldToScreen(dHorizonAntenna, 0);
        ctx.moveTo(pStart.x, pStart.y);
        const hSteps = 60;
        for (let i = 1; i <= hSteps; i++) {
          const wx = dHorizonAntenna + ((xEnd - dHorizonAntenna) * i) / hSteps;
          const wy = Math.pow(wx - dHorizonAntenna, 2) / (2 * EARTH_EFFECTIVE_RADIUS);
          const p = this.worldToScreen(wx, wy);
          ctx.lineTo(p.x, p.y);
        }
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.52)';
        ctx.lineWidth = 1.3;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);

        const pEnd = this.worldToScreen(xEnd, Math.pow(xEnd - dHorizonAntenna, 2) / (2 * EARTH_EFFECTIVE_RADIUS));
        ctx.lineTo(pEnd.x, this.worldToScreen(xEnd, 0).y);
        ctx.lineTo(pStart.x, pStart.y);
        ctx.closePath();
        ctx.fillStyle = 'rgba(245, 158, 11, 0.06)';
        ctx.fill();

        ctx.fillStyle = 'rgba(245, 158, 11, 0.8)';
        ctx.textAlign = 'right';
        ctx.fillText('HORIZONTE RADAR', pEnd.x - 6, pEnd.y - 6);
      }
    }

    const sweepNorm = 0.5 + 0.5 * Math.sin(engine.defense.radarAngle);
    const sweepAngle = 0.05 + sweepNorm * 0.45;
    const beamR = Math.min(rMax, this.bounds.xMax * 0.95);
    const beamEnd = this.worldToScreen(beamR * Math.cos(sweepAngle), hr + beamR * Math.sin(sweepAngle));
    const grad = ctx.createLinearGradient(antenna.x, antenna.y, beamEnd.x, beamEnd.y);
    grad.addColorStop(0, 'rgba(56, 189, 248, 0.32)');
    grad.addColorStop(1, 'rgba(56, 189, 248, 0.02)');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(antenna.x, antenna.y);
    ctx.lineTo(beamEnd.x, beamEnd.y);
    ctx.stroke();

    ctx.restore();
  }

  _drawShip(engine) {
    const ctx = this.ctx;
    const lb = engine.params.lb ?? 150;
    const hr = engine.params.hr ?? 25;

    const bow = this.worldToScreen(lb * 0.5, 0);
    const stern = this.worldToScreen(-lb * 0.5, 0);
    const center = this.worldToScreen(0, 0);
    const antenna = this.worldToScreen(0, hr);

    const minHalfPx = 24;
    const actualHalfPx = Math.max(minHalfPx, Math.abs(bow.x - stern.x) * 0.5);
    const leftX = center.x - actualHalfPx;
    const rightX = center.x + actualHalfPx;
    const baseY = center.y;
    const mastTopY = Math.min(antenna.y, baseY - 18);

    ctx.save();

    ctx.fillStyle = '#1e3a5f';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(leftX + 3, baseY + 3);
    ctx.lineTo(rightX - 2, baseY + 3);
    ctx.lineTo(rightX + 5, baseY - 6);
    ctx.lineTo(leftX, baseY - 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#2c4c75';
    ctx.fillRect(center.x - actualHalfPx * 0.42, baseY - 13, actualHalfPx * 0.72, 7);

    ctx.strokeStyle = '#7dd3fc';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(center.x, baseY - 13);
    ctx.lineTo(center.x, mastTopY);
    ctx.stroke();

    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(center.x, mastTopY, 3, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#93c5fd';
    ctx.font = '10px ui-monospace, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`BUQUE (${lb}m)`, center.x, baseY + 16);

    ctx.restore();
  }

  _drawThreats(engine) {
    const ctx = this.ctx;
    const rKill = engine.params.rkill ?? 12;

    for (const threat of engine.threats) {
      if (threat.status === 'pending') continue;

      const state = threat.defenseState ?? THREAT_STATES.NO_DETECTADA;
      const color = STATE_COLORS[state] ?? '#94a3b8';

      if (threat.trail.length > 1 && threat.status === 'flying') {
        ctx.save();
        ctx.beginPath();
        for (let i = 0; i < threat.trail.length; i++) {
          const p = this.worldToScreen(threat.trail[i].x, threat.trail[i].y);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.strokeStyle = color;
        ctx.globalAlpha = state === THREAT_STATES.NO_DETECTADA ? 0.35 : 0.75;
        ctx.lineWidth = threat.profile === 'skimmer' ? 2 : 1.6;
        if (threat.isDecoy) ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.restore();
      }

      if (state === THREAT_STATES.NEUTRALIZADA) {
        if (!this.explosions.has(threat.id)) {
          this.explosions.set(threat.id, { x: threat.x, y: threat.y, bornAt: engine.t });
        }
        const exp = this.explosions.get(threat.id);
        const age = Math.max(0, engine.t - exp.bornAt);
        if (age < 4.5) {
          const p = this.worldToScreen(exp.x, exp.y);
          const pEdge = this.worldToScreen(exp.x + rKill, exp.y);
          const pxRadius = Math.max(10, Math.abs(pEdge.x - p.x));
          const pulse = Math.min(1, age / 0.35);
          const alpha = Math.max(0, 1 - age / 4.5);

          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.strokeStyle = '#22c55e';
          ctx.fillStyle = 'rgba(34, 197, 94, 0.22)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(p.x, p.y, pxRadius * (0.6 + 0.6 * pulse), 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#86efac';
          ctx.font = 'bold 10px ui-monospace, Consolas, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(`${threat.id} NEUTRALIZADA`, p.x, p.y - pxRadius - 6);
          ctx.restore();
        }
        continue;
      }

      if (state === THREAT_STATES.IMPACTO) {
        if (!this.impacts.has(threat.id)) {
          this.impacts.set(threat.id, { x: threat.impactX ?? threat.x, y: 0, bornAt: engine.t });
        }
        const imp = this.impacts.get(threat.id);
        const age = Math.max(0, engine.t - imp.bornAt);
        if (age < 6.0) {
          const p = this.worldToScreen(imp.x, 0);
          const flashAlpha = Math.max(0.15, 1 - age / 6.0);
          const flashRadius = 18 + Math.sin(age * 16) * 4;
          ctx.save();
          ctx.globalAlpha = flashAlpha;
          const grad = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, flashRadius);
          grad.addColorStop(0, '#ffffff');
          grad.addColorStop(0.35, '#ef4444');
          grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.x, p.y, flashRadius, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#fecaca';
          ctx.font = 'bold 10px ui-monospace, Consolas, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(`IMPACTO ${threat.id}`, p.x, p.y - 20);
          ctx.restore();
        }
        continue;
      }

      if (threat.status !== 'flying') continue;

      const pos = this.worldToScreen(threat.x, threat.y);
      ctx.save();
      ctx.fillStyle = color;
      ctx.beginPath();
      if (threat.profile === 'skimmer') {
        ctx.moveTo(pos.x - 6, pos.y);
        ctx.lineTo(pos.x + 5, pos.y - 4);
        ctx.lineTo(pos.x + 5, pos.y + 4);
        ctx.closePath();
      } else {
        ctx.arc(pos.x, pos.y, 4.2, 0, Math.PI * 2);
      }
      ctx.fill();

      const tti = engine.computeThreatTTI(threat);
      const ttiText = tti !== null && Number.isFinite(tti) ? `${tti.toFixed(1)}s` : '--';
      const label = `${threat.id} | ${state} | TTI ${ttiText}`;

      ctx.font = '10px ui-monospace, Consolas, monospace';
      const textW = ctx.measureText(label).width;
      const offsetY = (threat.index % 2 === 0 ? -14 : -26);
      const bx = Math.min(Math.max(pos.x - textW * 0.5 - 4, 4), this.width - textW - 12);
      const by = Math.max(14, pos.y + offsetY);

      ctx.fillStyle = 'rgba(7, 11, 17, 0.84)';
      ctx.fillRect(bx, by - 10, textW + 8, 13);
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.8;
      ctx.strokeRect(bx, by - 10, textW + 8, 13);

      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.fillText(label, bx + 4, by);
      ctx.restore();
    }
  }

  _drawInterceptors(engine) {
    const ctx = this.ctx;
    const neonGreen = '#39ff14';

    for (const interceptor of engine.defense.interceptors) {
      if (interceptor.status !== 'flying') continue;

      const target = engine.threats.find((th) => th.id === interceptor.targetId);
      const pos = this.worldToScreen(interceptor.x, interceptor.y);

      ctx.save();

      if (target && target.status === 'flying') {
        const tp = this.worldToScreen(target.x, target.y);
        ctx.strokeStyle = 'rgba(57, 255, 20, 0.25)';
        ctx.setLineDash([3, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pos.x, pos.y);
        ctx.lineTo(tp.x, tp.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (interceptor.trail.length > 1) {
        ctx.beginPath();
        for (let i = 0; i < interceptor.trail.length; i++) {
          const p = this.worldToScreen(interceptor.trail[i].x, interceptor.trail[i].y);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.strokeStyle = neonGreen;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = neonGreen;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = neonGreen;
      ctx.font = 'bold 10px ui-monospace, Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(interceptor.id, pos.x + 6, pos.y - 5);

      ctx.restore();
    }
  }

  render(engine) {
    if (!this.ctx) return;
    this.resize();
    if (this.width <= 0 || this.height <= 0) return;

    this._updateBounds(engine);
    const ctx = this.ctx;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    this._drawGrid();
    this._drawSea(engine.environment.Hs ?? 0, engine.t);
    this._drawRadarGeometry(engine);
    this._drawShip(engine);
    this._drawThreats(engine);
    this._drawInterceptors(engine);

    ctx.restore();
  }
}

