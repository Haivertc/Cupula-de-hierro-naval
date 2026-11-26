import { rk4Step, computeDragAcceleration } from './physics.js';

export const THREAT_STATES = Object.freeze({
  NO_DETECTADA: 'NO_DETECTADA',
  RASTRADA: 'RASTRADA',
  EVALUADA_INOCUA: 'EVALUADA_INOCUA',
  EVALUADA_LETAL: 'EVALUADA_LETAL',
  ENGANCHADA: 'ENGANCHADA',
  NEUTRALIZADA: 'NEUTRALIZADA',
  IMPACTO: 'IMPACTO',
  PERDIDA: 'PERDIDA'
});

const EARTH_EFFECTIVE_RADIUS = 8.495e6;
const TRACK_EVAL_TIME = 1.5;
const PN_NAV_GAIN = 4;
const MAX_PN_G = 35;
const LAUNCHER_X = 0;
const LAUNCHER_Y = 5;

export class Interceptor {
  constructor(config) {
    this.id = config.id;
    this.targetId = config.targetId;
    this.launchTime = config.launchTime;
    this.x = config.x ?? LAUNCHER_X;
    this.y = config.y ?? LAUNCHER_Y;
    this.vx = config.vx;
    this.vy = config.vy;
    this.cruiseSpeed = config.cruiseSpeed ?? 850;
    this.mass = 90;
    this.cd = 0.22;
    this.area = 0.025;
    this.burnTime = 28;
    this.status = 'flying';
    this.trail = [{ x: this.x, y: this.y }];
  }

  _computeDerivative(state, targetState, env, params, elapsed) {
    const g = params.g ?? 9.80665;
    const rho = params.rho ?? 1.225;
    const windX = env.vw ?? 0;

    const drag = computeDragAcceleration(state.vx, state.vy, rho, this.cd, this.area, this.mass, windX);

    const rx = targetState.x - state.x;
    const ry = targetState.y - state.y;
    const r2 = rx * rx + ry * ry;
    const r = Math.sqrt(r2);

    let guideAx = 0;
    let guideAy = 0;

    if (r > 1e-3) {
      const rvx = targetState.vx - state.vx;
      const rvy = targetState.vy - state.vy;
      const vc = -(rx * rvx + ry * rvy) / r;
      const lambdaDot = (rx * rvy - ry * rvx) / r2;

      const nx = -ry / r;
      const ny = rx / r;

      let aMag = PN_NAV_GAIN * Math.max(0, vc) * lambdaDot + g * ny;
      const maxAccel = MAX_PN_G * g;
      if (aMag > maxAccel) aMag = maxAccel;
      if (aMag < -maxAccel) aMag = -maxAccel;

      guideAx = aMag * nx;
      guideAy = aMag * ny;
    }

    let thrustAx = 0;
    let thrustAy = 0;
    const speed = Math.hypot(state.vx, state.vy);
    if (elapsed <= this.burnTime && speed > 1e-3) {
      const ux = state.vx / speed;
      const uy = state.vy / speed;
      const dragAlong = drag.ax * ux + drag.ay * uy;
      const gravAlong = -g * uy;
      const speedErr = this.cruiseSpeed - speed;
      const axialAccel = Math.max(0, -dragAlong - gravAlong + 3.0 * speedErr);
      thrustAx = axialAccel * ux;
      thrustAy = axialAccel * uy;
    }

    return {
      dx: state.vx,
      dy: state.vy,
      dvx: drag.ax + thrustAx + guideAx,
      dvy: drag.ay - g + thrustAy + guideAy
    };
  }

  step(dt, target, env, params, currentTime) {
    if (this.status !== 'flying') return;

    const prev = { x: this.x, y: this.y, vx: this.vx, vy: this.vy };
    const targetSnapshot = {
      x: target.x,
      y: target.y,
      vx: target.vx,
      vy: target.vy
    };
    const elapsed = Math.max(0, currentTime - this.launchTime);

    const next = rk4Step(
      prev,
      dt,
      (s, localT) => {
        const dtOffset = localT - currentTime;
        const extrapolatedTarget = {
          x: targetSnapshot.x + targetSnapshot.vx * dtOffset,
          y: targetSnapshot.y + targetSnapshot.vy * dtOffset,
          vx: targetSnapshot.vx,
          vy: targetSnapshot.vy
        };
        return this._computeDerivative(s, extrapolatedTarget, env, params, elapsed + dtOffset);
      },
      currentTime
    );

    this.x = next.x;
    this.y = next.y;
    this.vx = next.vx;
    this.vy = next.vy;

    this.trail.push({ x: this.x, y: this.y });
    if (this.trail.length > 100) {
      this.trail.shift();
    }

    if (this.y <= 0) {
      this.y = 0;
      this.status = 'missed';
    }
  }
}

export class DefenseSystem {
  constructor(params, environment, prng, threats, onEvent = null) {
    this.params = params;
    this.environment = environment;
    this.prng = prng;
    this.threats = threats;
    this.onEvent = onEvent;

    this.interceptors = [];
    this.interceptorsRemaining = Math.max(0, Math.trunc(params.interceptors ?? 24));
    this.interceptorsLaunched = 0;
    this.lastScanIndex = -1;
    this.radarAngle = 0;
    this.activeFcThreatId = null;

    for (const threat of this.threats) {
      threat.defenseState = THREAT_STATES.NO_DETECTADA;
      threat.trackStartTime = null;
      threat.estimatedImpactX = null;
      threat.fcPending = false;
      threat.fcReadyAt = null;
      threat.wasEvaluatedInocua = false;
    }
  }

  _emit(time, type, level, message, extra = {}) {
    if (typeof this.onEvent === 'function') {
      this.onEvent({ time, type, level, message, ...extra });
    }
  }

  getActiveTrackCount() {
    let count = 0;
    for (const threat of this.threats) {
      const s = threat.defenseState;
      if (
        s === THREAT_STATES.RASTRADA ||
        s === THREAT_STATES.EVALUADA_LETAL ||
        s === THREAT_STATES.ENGANCHADA
      ) {
        count++;
      }
    }
    return count;
  }

  computeDetectionProbability(range) {
    const rMax = Math.max(1, this.params.rmax ?? 25000);
    if (range > rMax) return 0;
    if (this.params.mode === 'deterministic') return 1;

    const ratio4 = Math.pow(range / rMax, 4);
    const cm = this.environment.Cm ?? 0;
    const hs = this.environment.Hs ?? 0;
    const pd = (1 - ratio4) * (1 - 0.35 * cm) * Math.exp(-0.05 * hs);
    return Math.min(1, Math.max(0, pd));
  }

  isWithinHorizon(range, targetY) {
    const hr = Math.max(0, this.params.hr ?? 25);
    const ya = Math.max(0, targetY);
    const horizon = Math.sqrt(2 * EARTH_EFFECTIVE_RADIUS * hr) + Math.sqrt(2 * EARTH_EFFECTIVE_RADIUS * ya);
    return range <= horizon;
  }

  _projectImpactX(threat) {
    const g = this.params.g ?? 9.80665;
    const rho = this.params.rho ?? 1.225;
    const windEst = this.environment.vw ?? 0;

    if (threat.profile === 'skimmer') {
      if (threat.isDecoy) {
        return threat.targetX;
      }
      if (this.params.mode === 'stochastic') {
        return threat.targetX + this.prng.normal(0, 3);
      }
      return threat.targetX;
    }

    const deriv = (s) => {
      const drag = computeDragAcceleration(s.vx, s.vy, rho, threat.cd, threat.area, threat.mass, windEst);
      return {
        dx: s.vx,
        dy: s.vy,
        dvx: drag.ax,
        dvy: drag.ay - g
      };
    };

    let s = { x: threat.x, y: threat.y, vx: threat.vx, vy: threat.vy };
    const dtProj = 0.5;
    for (let i = 0; i < 300; i++) {
      const next = rk4Step(s, dtProj, deriv, 0);
      if (next.y <= 0) {
        const denom = s.y - next.y;
        const frac = denom > 1e-9 ? s.y / denom : 1;
        let xEst = s.x + frac * (next.x - s.x);
        if (this.params.mode === 'stochastic') {
          xEst += this.prng.normal(0, 4);
        }
        return xEst;
      }
      s = next;
    }
    return s.x;
  }

  _computeClosingMetrics(threat, refX = LAUNCHER_X, refY = LAUNCHER_Y) {
    const rx = threat.x - refX;
    const ry = threat.y - refY;
    const r = Math.hypot(rx, ry);
    if (r < 1e-6) {
      return { range: 0, vc: 0, tti: 0 };
    }
    const vc = -(rx * threat.vx + ry * threat.vy) / r;
    const tti = vc > 1e-3 ? r / Math.abs(vc) : Infinity;
    return { range: r, vc, tti };
  }

  _launchInterceptor(threat, t) {
    this.interceptorsRemaining--;
    this.interceptorsLaunched++;
    const interceptorId = `I-${String(this.interceptorsLaunched).padStart(2, '0')}`;
    const speed = 850;

    const dx = threat.x - LAUNCHER_X;
    const dy = threat.y - LAUNCHER_Y;
    const r = Math.max(1, Math.hypot(dx, dy));
    const tLead = Math.min(8, r / speed);
    const predX = threat.x + threat.vx * tLead;
    const predY = Math.max(12, threat.y + threat.vy * tLead);

    const lx = predX - LAUNCHER_X;
    const ly = predY - LAUNCHER_Y;
    let angle = Math.atan2(ly, lx);
    const minElev = (4 * Math.PI) / 180;
    if (angle < minElev && lx >= 0) angle = minElev;

    const interceptor = new Interceptor({
      id: interceptorId,
      targetId: threat.id,
      launchTime: t,
      x: LAUNCHER_X,
      y: LAUNCHER_Y,
      vx: speed * Math.cos(angle),
      vy: speed * Math.sin(angle),
      cruiseSpeed: speed
    });

    this.interceptors.push(interceptor);
    threat.defenseState = THREAT_STATES.ENGANCHADA;
    threat.assignedInterceptorId = interceptorId;
    threat.fcPending = false;
    threat.fcReadyAt = null;

    this._emit(
      t,
      'LAUNCH',
      'info',
      `Lanzamiento ${interceptorId} contra ${threat.id} (${threat.profile === 'skimmer' ? 'rasante' : 'balística'}).`,
      { threatId: threat.id, interceptorId }
    );
  }

  _runRadarSweep(t) {
    const kMax = Math.max(1, Math.trunc(this.params.kmax ?? 12));
    const rMax = Math.max(1, this.params.rmax ?? 25000);
    const hr = Math.max(0, this.params.hr ?? 25);

    const undetected = this.threats
      .filter((th) => th.status === 'flying' && th.defenseState === THREAT_STATES.NO_DETECTADA)
      .sort((a, b) => a.getRange(0, hr) - b.getRange(0, hr));

    let activeTracks = this.getActiveTrackCount();

    for (const threat of undetected) {
      if (activeTracks >= kMax) break;

      const range = threat.getRange(0, hr);
      if (range > rMax) continue;
      if (!this.isWithinHorizon(range, threat.y)) continue;

      const pd = this.computeDetectionProbability(range);
      const detected = this.params.mode === 'deterministic' ? pd > 0 : this.prng.next() < pd;

      if (detected) {
        threat.defenseState = THREAT_STATES.RASTRADA;
        threat.detected = true;
        threat.tracked = true;
        threat.firstDetectedTime = t;
        threat.trackStartTime = t;
        activeTracks++;

        this._emit(
          t,
          'DETECT',
          'info',
          `Radar detectó ${threat.id} a ${Math.round(range)} m (Pd=${(pd * 100).toFixed(0)}%).`,
          { threatId: threat.id }
        );
      }
    }
  }

  _evaluateTracks(t) {
    const halfShip = (this.params.lb ?? 150) * 0.5;

    for (const threat of this.threats) {
      if (threat.status !== 'flying' || threat.defenseState !== THREAT_STATES.RASTRADA) {
        continue;
      }
      if (threat.trackStartTime === null) continue;
      if (t - threat.trackStartTime < TRACK_EVAL_TIME) continue;

      const xEst = this._projectImpactX(threat);
      threat.estimatedImpactX = xEst;
      const outsideShip = Math.abs(xEst) > halfShip;

      if (outsideShip || threat.isDecoy) {
        threat.defenseState = THREAT_STATES.EVALUADA_INOCUA;
        threat.wasEvaluatedInocua = true;
        threat.tracked = false;

        this._emit(
          t,
          'EVAL_INOCUA',
          'ok',
          `${threat.id} evaluada INOCUA (x_imp≈${xEst.toFixed(0)} m). Sin consumo de interceptor.`,
          { threatId: threat.id }
        );
      } else {
        threat.defenseState = THREAT_STATES.EVALUADA_LETAL;
        threat.fireControlReadyTime = t;

        this._emit(
          t,
          'EVAL_LETAL',
          'warn',
          `${threat.id} evaluada LETAL (x_imp≈${xEst.toFixed(0)} m). Priorizada en control de fuego.`,
          { threatId: threat.id }
        );
      }
    }
  }

  _runFireControl(t) {
    const tauFc = Math.max(0, this.params.taufc ?? 1.2);
    const ttiMin = Math.max(0, this.params.ttimin ?? 2.5);

    if (this.interceptorsRemaining <= 0) {
      this.activeFcThreatId = null;
      return;
    }

    if (this.activeFcThreatId !== null) {
      const currentTarget = this.threats.find((th) => th.id === this.activeFcThreatId);
      if (
        !currentTarget ||
        currentTarget.status !== 'flying' ||
        currentTarget.defenseState !== THREAT_STATES.EVALUADA_LETAL
      ) {
        this.activeFcThreatId = null;
      } else {
        const { tti } = this._computeClosingMetrics(currentTarget);
        if (t >= currentTarget.fcReadyAt) {
          if (tti > ttiMin) {
            this._launchInterceptor(currentTarget, t);
          } else {
            currentTarget.fcPending = false;
            currentTarget.fcReadyAt = null;
          }
          this.activeFcThreatId = null;
        }
        return;
      }
    }

    const lethalThreats = this.threats
      .filter((th) => th.status === 'flying' && th.defenseState === THREAT_STATES.EVALUADA_LETAL)
      .map((th) => ({ threat: th, ...this._computeClosingMetrics(th) }))
      .filter((item) => item.tti > ttiMin + tauFc)
      .sort((a, b) => a.tti - b.tti);

    if (lethalThreats.length > 0) {
      const chosen = lethalThreats[0].threat;
      chosen.fcPending = true;
      chosen.fcReadyAt = t + tauFc;
      this.activeFcThreatId = chosen.id;
    }
  }

  _stepInterceptors(prevThreatMap, t, dt) {
    const rKill = Math.max(0.5, this.params.rkill ?? 12);

    for (const interceptor of this.interceptors) {
      if (interceptor.status !== 'flying') continue;

      const target = this.threats.find((th) => th.id === interceptor.targetId);
      if (!target) {
        interceptor.status = 'missed';
        continue;
      }

      if (target.status !== 'flying') {
        interceptor.status = 'missed';
        continue;
      }

      const prevTarget = prevThreatMap.get(target.id) ?? { x: target.x, y: target.y };
      const prevInt = { x: interceptor.x, y: interceptor.y };

      interceptor.step(dt, target, this.environment, this.params, t);

      const rel0x = prevTarget.x - prevInt.x;
      const rel0y = prevTarget.y - prevInt.y;
      const rel1x = target.x - interceptor.x;
      const rel1y = target.y - interceptor.y;

      const dx = rel1x - rel0x;
      const dy = rel1y - rel0y;
      const d2 = dx * dx + dy * dy;

      let sStar = 1;
      if (d2 > 1e-9) {
        sStar = -(rel0x * dx + rel0y * dy) / d2;
        if (sStar < 0) sStar = 0;
        if (sStar > 1) sStar = 1;
      }

      const cpaX = rel0x + sStar * dx;
      const cpaY = rel0y + sStar * dy;
      const minDist = Math.hypot(cpaX, cpaY);

      if (minDist <= rKill) {
        interceptor.status = 'hit';
        target.status = 'intercepted';
        target.defenseState = THREAT_STATES.NEUTRALIZADA;
        target.tracked = false;

        this._emit(
          t + sStar * dt,
          'INTERCEPT',
          'ok',
          `${interceptor.id} neutralizó a ${target.id} (miss=${minDist.toFixed(1)} m ≤ R_kill).`,
          { threatId: target.id, interceptorId: interceptor.id }
        );
        continue;
      }

      const rx = target.x - interceptor.x;
      const ry = target.y - interceptor.y;
      const r = Math.hypot(rx, ry);
      const rvx = target.vx - interceptor.vx;
      const rvy = target.vy - interceptor.vy;
      const vc = r > 1e-6 ? -(rx * rvx + ry * rvy) / r : -1;
      const flightAge = t + dt - interceptor.launchTime;

      const overshot = flightAge > 0.25 && vc < 0;
      if (interceptor.status === 'missed' || overshot) {
        interceptor.status = 'missed';
        if (target.status === 'flying' && target.defenseState === THREAT_STATES.ENGANCHADA) {
          target.defenseState = THREAT_STATES.EVALUADA_LETAL;
          target.assignedInterceptorId = null;
          target.fcPending = false;
          target.fcReadyAt = null;

          this._emit(
            t + dt,
            'REENGAGE',
            'warn',
            `${interceptor.id} falló sobre ${target.id}. Re-enganche habilitado.`,
            { threatId: target.id, interceptorId: interceptor.id }
          );
        }
      }
    }
  }

  step(t, dt, prevThreatMap) {
    const tScan = Math.max(0.05, this.params.tscan ?? 1.0);
    const scanIdx = Math.floor((t + 1e-9) / tScan);
    this.radarAngle = ((t % tScan) / tScan) * 2 * Math.PI;

    if (scanIdx > this.lastScanIndex) {
      this.lastScanIndex = scanIdx;
      this._runRadarSweep(t);
    }

    this._evaluateTracks(t);
    this._runFireControl(t);
    this._stepInterceptors(prevThreatMap, t, dt);
  }
}
