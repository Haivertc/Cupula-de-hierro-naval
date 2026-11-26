import { PRNG } from './prng.js';

export function computeDragAcceleration(vx, vy, rho, cd, area, mass, windX = 0) {
  if (rho <= 0 || cd <= 0 || area <= 0 || mass <= 0) {
    return { ax: 0, ay: 0 };
  }
  const relVx = vx - windX;
  const relVy = vy;
  const relSpeed = Math.hypot(relVx, relVy);
  if (relSpeed === 0) {
    return { ax: 0, ay: 0 };
  }
  const factor = -(rho * cd * area) / (2 * mass) * relSpeed;
  return {
    ax: factor * relVx,
    ay: factor * relVy
  };
}

export function rk4Step(state, dt, derivFn, t = 0) {
  const k1 = derivFn(state, t);

  const s2 = {
    x: state.x + 0.5 * dt * k1.dx,
    y: state.y + 0.5 * dt * k1.dy,
    vx: state.vx + 0.5 * dt * k1.dvx,
    vy: state.vy + 0.5 * dt * k1.dvy
  };
  const k2 = derivFn(s2, t + 0.5 * dt);

  const s3 = {
    x: state.x + 0.5 * dt * k2.dx,
    y: state.y + 0.5 * dt * k2.dy,
    vx: state.vx + 0.5 * dt * k2.dvx,
    vy: state.vy + 0.5 * dt * k2.dvy
  };
  const k3 = derivFn(s3, t + 0.5 * dt);

  const s4 = {
    x: state.x + dt * k3.dx,
    y: state.y + dt * k3.dy,
    vx: state.vx + dt * k3.dvx,
    vy: state.vy + dt * k3.dvy
  };
  const k4 = derivFn(s4, t + dt);

  return {
    x: state.x + (dt / 6) * (k1.dx + 2 * k2.dx + 2 * k3.dx + k4.dx),
    y: state.y + (dt / 6) * (k1.dy + 2 * k2.dy + 2 * k3.dy + k4.dy),
    vx: state.vx + (dt / 6) * (k1.dvx + 2 * k2.dvx + 2 * k3.dvx + k4.dvx),
    vy: state.vy + (dt / 6) * (k1.dvy + 2 * k2.dvy + 2 * k3.dvy + k4.dvy)
  };
}

function solveBallisticLaunchSpeed({ x0, y0, targetX, angleRad, g, rho, cd, area, mass, windX }) {
  const range = Math.max(100, x0 - targetX);
  const sin2Theta = Math.max(0.15, Math.sin(2 * angleRad));
  const vVacuum = Math.sqrt((g * range) / sin2Theta);
  if (rho <= 0) return vVacuum;

  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);

  const deriv = (s) => {
    const drag = computeDragAcceleration(s.vx, s.vy, rho, cd, area, mass, windX);
    return {
      dx: s.vx,
      dy: s.vy,
      dvx: drag.ax,
      dvy: drag.ay - g
    };
  };

  const simulateImpactX = (v0) => {
    let s = { x: x0, y: y0, vx: -v0 * cosA, vy: v0 * sinA };
    const dt = 0.5;
    for (let i = 0; i < 400; i++) {
      const next = rk4Step(s, dt, deriv, 0);
      if (next.y <= 0 && i > 0) {
        const frac = s.y / Math.max(1e-9, s.y - next.y);
        return s.x + frac * (next.x - s.x);
      }
      s = next;
    }
    return s.x;
  };

  let v1 = vVacuum;
  let f1 = simulateImpactX(v1) - targetX;
  let v2 = vVacuum * 1.12;
  let f2 = simulateImpactX(v2) - targetX;

  for (let iter = 0; iter < 8; iter++) {
    if (Math.abs(f2) < 1.0) break;
    const denom = f2 - f1;
    if (Math.abs(denom) < 1e-6) break;
    let vNext = v2 - (f2 * (v2 - v1)) / denom;
    vNext = Math.min(Math.max(vNext, vVacuum * 0.6), vVacuum * 2.5);
    v1 = v2;
    f1 = f2;
    v2 = vNext;
    f2 = simulateImpactX(v2) - targetX;
  }

  return v2;
}

export class Threat {
  constructor(config) {
    this.id = config.id;
    this.index = config.index;
    this.profile = config.profile;
    this.isDecoy = Boolean(config.isDecoy);
    this.launchTime = config.launchTime ?? 0;

    this.x0 = config.x0;
    this.y0 = config.y0;
    this.x = config.x0;
    this.y = config.y0;
    this.vx = config.vx0;
    this.vy = config.vy0;

    this.mass = config.mass;
    this.cd = config.cd;
    this.area = config.area;
    this.targetX = config.targetX;

    this.cruiseAltitude = config.cruiseAltitude ?? 12;
    this.terminalDiveX = config.terminalDiveX ?? 2500;
    this.cruiseSpeed = config.cruiseSpeed ?? 420;
    this.nominalWind = config.nominalWind ?? 0;

    this.status = this.launchTime <= 0 ? 'flying' : 'pending';
    this.phase = this.profile === 'skimmer' ? 'cruise' : 'ballistic';

    this.detected = false;
    this.tracked = false;
    this.firstDetectedTime = null;
    this.trackAcquiredTime = null;
    this.fireControlReadyTime = null;
    this.assignedInterceptorId = null;
    this.impactTime = null;
    this.impactX = null;

    this.trail = this.status === 'flying' ? [{ x: this.x, y: this.y }] : [];
  }

  getSpeed() {
    return Math.hypot(this.vx, this.vy);
  }

  getRange(originX = 0, originY = 0) {
    return Math.hypot(this.x - originX, this.y - originY);
  }

  _computeDerivative(state, env, params) {
    const g = params.g;
    const rho = params.rho;
    const windX = env.vw ?? 0;
    const drag = computeDragAcceleration(state.vx, state.vy, rho, this.cd, this.area, this.mass, windX);

    if (this.profile === 'ballistic') {
      return {
        dx: state.vx,
        dy: state.vy,
        dvx: drag.ax,
        dvy: drag.ay - g
      };
    }

    const nominalDragX = computeDragAcceleration(
      -this.cruiseSpeed,
      0,
      rho,
      this.cd,
      this.area,
      this.mass,
      this.nominalWind
    ).ax;
    const speedErr = -this.cruiseSpeed - state.vx;
    const thrustX = -nominalDragX + 1.5 * speedErr;

    let ctrlY;
    if (state.x > this.terminalDiveX) {
      const kp = 4.0;
      const kd = 3.4;
      ctrlY = g - drag.ay + kp * (this.cruiseAltitude - state.y) - kd * state.vy;
    } else if (state.x > this.targetX) {
      const dx = state.x - this.targetX;
      const vxAbs = Math.max(50, -state.vx);
      const tGo = Math.max(0.05, dx / vxAbs);
      const zemY = -state.y - state.vy * tGo;
      ctrlY = g - drag.ay + (3 * zemY) / (tGo * tGo);
    } else {
      ctrlY = g - drag.ay - 6 * g;
    }

    const maxAccelY = 15 * g;
    if (ctrlY > maxAccelY) ctrlY = maxAccelY;
    if (ctrlY < -maxAccelY) ctrlY = -maxAccelY;

    return {
      dx: state.vx,
      dy: state.vy,
      dvx: drag.ax + thrustX,
      dvy: drag.ay - g + ctrlY
    };
  }

  step(dt, env, params, currentTime) {
    if (this.status === 'intercepted' || this.status === 'impact' || this.status === 'missed') {
      return;
    }

    let effectiveDt = dt;
    if (this.status === 'pending') {
      if (currentTime + dt < this.launchTime) {
        return;
      }
      this.status = 'flying';
      effectiveDt = Math.max(0, currentTime + dt - this.launchTime);
      this.trail.push({ x: this.x, y: this.y });
      if (effectiveDt <= 1e-9) return;
    }

    const prev = { x: this.x, y: this.y, vx: this.vx, vy: this.vy };
    const next = rk4Step(
      prev,
      effectiveDt,
      (s) => this._computeDerivative(s, env, params),
      currentTime
    );

    if (this.profile === 'skimmer' && next.x <= this.terminalDiveX) {
      this.phase = 'terminal';
    }

    const halfShip = (params.lb ?? 150) * 0.5;

    if (next.y <= 0 && prev.y >= 0 && (prev.y > 0 || prev.vy < 0)) {
      const denom = prev.y - next.y;
      const frac = denom > 1e-9 ? prev.y / denom : 1;
      const impactX = prev.x + frac * (next.x - prev.x);
      const impactVx = prev.vx + frac * (next.vx - prev.vx);
      const impactVy = prev.vy + frac * (next.vy - prev.vy);

      this.x = impactX;
      this.y = 0;
      this.vx = impactVx;
      this.vy = impactVy;
      this.impactX = impactX;
      this.impactTime = currentTime + frac * effectiveDt;
      this.status = Math.abs(impactX) <= halfShip ? 'impact' : 'missed';
      this.trail.push({ x: this.x, y: this.y });
      return;
    }

    this.x = next.x;
    this.y = next.y;
    this.vx = next.vx;
    this.vy = next.vy;

    if (this.x < -Math.max(2500, halfShip + 1500)) {
      this.status = 'missed';
    }

    this.trail.push({ x: this.x, y: this.y });
    if (this.trail.length > 140) {
      this.trail.shift();
    }
  }
}

export function generateSalvo(params, prng) {
  const rng = prng ?? new PRNG(params.seed ?? 12345);
  const isStochastic = params.mode === 'stochastic';

  let vw = 0;
  let Hs = 0;
  let Cm = 0;

  if (isStochastic) {
    const muW = params.wind ?? 0;
    const windStd = Math.max(1.5, Math.abs(muW) * 0.25);
    vw = rng.normal(muW, windStd);
    Hs = rng.rayleigh(params.wave ?? 0);
    const clutterAlpha = 2.0 + Math.min(Hs, 6) * 0.35;
    Cm = rng.beta(clutterAlpha, 5.0);
  }

  const environment = { vw, Hs, Cm };

  const na = Math.max(0, Math.trunc(params.na ?? 10));
  const dta = Math.max(0.05, params.dta ?? 1.5);
  const skimmerRatio = Math.min(1, Math.max(0, params.skimmerRatio ?? 0.5));
  const decoyRatio = Math.min(1, Math.max(0, params.decoyRatio ?? 0.2));
  const halfShip = (params.lb ?? 150) * 0.5;
  const g = params.g ?? 9.80665;
  const rho = params.rho ?? 1.225;
  const nominalWind = isStochastic ? (params.wind ?? 0) : 0;

  const threats = [];
  let skimmerAcc = 0;
  let decoyAcc = 0;

  for (let i = 0; i < na; i++) {
    let isSkimmer;
    let isDecoy;

    if (isStochastic) {
      isSkimmer = rng.next() < skimmerRatio;
      isDecoy = rng.next() < decoyRatio;
    } else {
      skimmerAcc += skimmerRatio;
      isSkimmer = skimmerAcc >= 0.999999;
      if (isSkimmer) skimmerAcc -= 1;

      decoyAcc += decoyRatio;
      isDecoy = decoyAcc >= 0.999999;
      if (isDecoy) decoyAcc -= 1;
    }

    const profile = isSkimmer ? 'skimmer' : 'ballistic';
    const launchTime = i * dta;
    const x0 = isStochastic ? rng.uniform(18000, 26000) : 22000;

    let targetX;
    if (isDecoy) {
      if (isStochastic) {
        const sign = rng.next() < 0.5 ? 1 : -1;
        targetX = sign * (halfShip + rng.uniform(180, 1400));
      } else {
        targetX = (i % 2 === 0 ? 1 : -1) * (halfShip + 450);
      }
    } else if (isStochastic) {
      targetX = rng.uniform(-halfShip * 0.85, halfShip * 0.85);
    } else {
      targetX = 0;
    }

    const id = `T-${String(i + 1).padStart(2, '0')}`;

    if (profile === 'ballistic') {
      const mass = 450;
      const cd = 0.25;
      const area = 0.08;
      const y0 = 0;
      const angleDeg = isStochastic ? rng.uniform(34, 56) : 45;
      const angleRad = (angleDeg * Math.PI) / 180;
      const v0 = solveBallisticLaunchSpeed({
        x0,
        y0,
        targetX,
        angleRad,
        g,
        rho,
        cd,
        area,
        mass,
        windX: nominalWind
      });
      const vPerturbed = isStochastic ? v0 * rng.normal(1, 0.0008) : v0;

      threats.push(
        new Threat({
          id,
          index: i,
          profile: 'ballistic',
          isDecoy,
          launchTime,
          x0,
          y0,
          vx0: -vPerturbed * Math.cos(angleRad),
          vy0: vPerturbed * Math.sin(angleRad),
          mass,
          cd,
          area,
          targetX,
          nominalWind
        })
      );
    } else {
      const mass = 600;
      const cd = 0.2;
      const area = 0.09;
      const cruiseSpeed = isStochastic ? rng.uniform(340, 740) : 420;
      const cruiseAltitude = 12;

      threats.push(
        new Threat({
          id,
          index: i,
          profile: 'skimmer',
          isDecoy,
          launchTime,
          x0,
          y0: cruiseAltitude,
          vx0: -cruiseSpeed,
          vy0: 0,
          mass,
          cd,
          area,
          targetX,
          cruiseAltitude,
          terminalDiveX: 2500,
          cruiseSpeed,
          nominalWind
        })
      );
    }
  }

  return { threats, environment };
}
