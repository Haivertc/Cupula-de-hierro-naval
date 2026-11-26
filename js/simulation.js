import { PRNG } from './prng.js';
import { generateSalvo } from './physics.js';
import { DefenseSystem, THREAT_STATES } from './defense.js';

export const DEFAULT_PARAMS = Object.freeze({
  mode: 'stochastic',
  seed: 12345,
  dt: 0.05,
  g: 9.80665,
  rho: 1.225,
  wind: 5,
  wave: 1.5,
  na: 10,
  dta: 1.5,
  skimmerRatio: 0.5,
  decoyRatio: 0.2,
  lb: 150,
  hr: 25,
  rmax: 25000,
  tscan: 1.0,
  kmax: 12,
  taufc: 1.2,
  ttimin: 2.5,
  rkill: 12,
  interceptors: 24
});

export class SimulationEngine {
  constructor(params = {}, options = {}) {
    this.recordEvents = options.recordEvents !== false;
    this.maxEvents = options.maxEvents ?? 250;
    this.reset(params);
  }

  reset(newParams = null) {
    this.params = {
      ...DEFAULT_PARAMS,
      ...(this.params ?? {}),
      ...(newParams ?? {})
    };

    this.t = 0;
    this.stepCount = 0;
    this.status = 'idle';
    this.events = [];

    this.prng = new PRNG(this.params.seed);
    const salvo = generateSalvo(this.params, this.prng);
    this.threats = salvo.threats;
    this.environment = salvo.environment;

    this.defense = new DefenseSystem(
      this.params,
      this.environment,
      this.prng,
      this.threats,
      (ev) => this._logEvent(ev)
    );

    const envText =
      this.params.mode === 'stochastic'
        ? `v_w=${this.environment.vw.toFixed(1)} m/s, H_s=${this.environment.Hs.toFixed(2)} m, C_m=${this.environment.Cm.toFixed(2)}`
        : 'Ambiente determinístico nulo (v_w=0, H_s=0, C_m=0)';

    this._logEvent({
      time: 0,
      type: 'INIT',
      level: 'info',
      message: `Salva inicializada (${this.params.na} amenazas). ${envText}.`
    });
  }

  _logEvent(event) {
    if (!this.recordEvents) return;
    this.events.push(event);
    if (this.events.length > this.maxEvents) {
      this.events.shift();
    }
  }

  step() {
    if (this.status === 'finished') return false;
    if (this.status === 'idle') {
      this.status = 'running';
    }

    const dt = Math.max(0.001, this.params.dt);
    const prevThreatMap = new Map();

    for (const threat of this.threats) {
      prevThreatMap.set(threat.id, { x: threat.x, y: threat.y });
      const prevStatus = threat.status;

      threat.step(dt, this.environment, this.params, this.t);

      if (prevStatus !== 'impact' && threat.status === 'impact') {
        threat.defenseState = THREAT_STATES.IMPACTO;
        threat.tracked = false;
        threat.fcPending = false;
        this._logEvent({
          time: threat.impactTime ?? this.t + dt,
          type: 'IMPACT',
          level: 'hostile',
          message: `IMPACTO en buque por ${threat.id} en x=${(threat.impactX ?? threat.x).toFixed(1)} m.`,
          threatId: threat.id
        });
      } else if (prevStatus !== 'missed' && threat.status === 'missed') {
        threat.defenseState = THREAT_STATES.PERDIDA;
        threat.tracked = false;
        threat.fcPending = false;
        this._logEvent({
          time: threat.impactTime ?? this.t + dt,
          type: 'MISSED',
          level: threat.wasEvaluatedInocua ? 'ok' : 'info',
          message: `${threat.id} cayó al mar fuera del buque (x=${(threat.impactX ?? threat.x).toFixed(1)} m).`,
          threatId: threat.id
        });
      }
    }

    this.defense.step(this.t, dt, prevThreatMap);

    this.t += dt;
    this.stepCount++;

    if (this._isSimulationComplete()) {
      this.status = 'finished';
      const metrics = this.getMetrics();
      this._logEvent({
        time: this.t,
        type: 'COMPLETE',
        level: metrics.shipSurvived ? 'ok' : 'hostile',
        message: `Simulación finalizada: ${metrics.shipSurvived ? 'BUQUE SUPERVIVIENTE' : `BUQUE IMPACTADO (${metrics.impacts})`}, interceptadas=${metrics.neutralized}/${metrics.hostileThreats}.`
      });
    }

    return this.status !== 'finished';
  }

  _isSimulationComplete() {
    for (const threat of this.threats) {
      if (threat.status === 'pending' || threat.status === 'flying') {
        return false;
      }
    }
    for (const interceptor of this.defense.interceptors) {
      if (interceptor.status === 'flying') {
        return false;
      }
    }
    return true;
  }

  runToCompletion(maxTime = 240) {
    this.status = 'running';
    const dt = Math.max(0.001, this.params.dt);
    const maxSteps = Math.ceil(maxTime / dt);
    while (this.status !== 'finished' && this.stepCount < maxSteps) {
      this.step();
    }
    if (this.status !== 'finished') {
      this.status = 'finished';
    }
    return this.getMetrics();
  }

  computeThreatTTI(threat) {
    if (threat.status !== 'flying') return null;
    const rx = threat.x;
    const ry = threat.y - 5;
    const r = Math.hypot(rx, ry);
    if (r < 1e-6) return 0;
    const vc = -(rx * threat.vx + ry * threat.vy) / r;
    return vc > 1e-3 ? r / Math.abs(vc) : null;
  }

  getMetrics() {
    let activeThreats = 0;
    let neutralized = 0;
    let impacts = 0;
    let missed = 0;
    let innocuousEvaluated = 0;
    let hostileThreats = 0;
    let decoyThreats = 0;

    for (const threat of this.threats) {
      if (threat.isDecoy) decoyThreats++;
      else hostileThreats++;

      if (threat.status === 'flying' || threat.status === 'pending') {
        activeThreats++;
      }
      if (threat.defenseState === THREAT_STATES.NEUTRALIZADA) neutralized++;
      else if (threat.defenseState === THREAT_STATES.IMPACTO) impacts++;
      else if (threat.defenseState === THREAT_STATES.PERDIDA) missed++;

      if (threat.wasEvaluatedInocua || threat.defenseState === THREAT_STATES.EVALUADA_INOCUA) {
        innocuousEvaluated++;
      }
    }

    const interceptorsTotal = Math.max(0, Math.trunc(this.params.interceptors ?? 24));
    const interceptorsRemaining = this.defense.interceptorsRemaining;
    const interceptorsUsed = interceptorsTotal - interceptorsRemaining;
    const shipSurvived = impacts === 0;
    const interceptionRate = hostileThreats > 0 ? (neutralized / hostileThreats) * 100 : 100;

    return {
      time: this.t,
      totalThreats: this.threats.length,
      hostileThreats,
      decoyThreats,
      activeThreats,
      neutralized,
      impacts,
      missed,
      innocuousEvaluated,
      trackedCount: this.defense.getActiveTrackCount(),
      interceptorsTotal,
      interceptorsUsed,
      interceptorsRemaining,
      shipSurvived,
      survivalRate: shipSurvived ? 100 : 0,
      interceptionRate,
      environment: { ...this.environment }
    };
  }
}

