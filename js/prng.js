export class PRNG {
  constructor(seed = 12345) {
    this.setSeed(seed);
  }

  setSeed(seed) {
    const intSeed = Number.isFinite(seed) ? Math.trunc(seed) : 12345;
    this.state = (intSeed >>> 0) || 1;
    this._hasSpare = false;
    this._spare = 0;
  }

  next() {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  uniform(min = 0, max = 1) {
    return min + (max - min) * this.next();
  }

  normal(mean = 0, std = 1) {
    if (std <= 0) return mean;
    if (this._hasSpare) {
      this._hasSpare = false;
      return mean + std * this._spare;
    }
    const u1 = Math.max(this.next(), 1e-12);
    const u2 = this.next();
    const mag = Math.sqrt(-2 * Math.log(u1));
    const angle = 2 * Math.PI * u2;
    this._spare = mag * Math.sin(angle);
    this._hasSpare = true;
    return mean + std * (mag * Math.cos(angle));
  }

  rayleigh(sigma = 1) {
    if (sigma <= 0) return 0;
    const u = Math.max(1 - this.next(), 1e-12);
    return sigma * Math.sqrt(-2 * Math.log(u));
  }

  _gamma(shape) {
    if (shape <= 0) return 0;
    if (shape < 1) {
      const u = Math.max(this.next(), 1e-12);
      return this._gamma(shape + 1) * Math.pow(u, 1 / shape);
    }
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    while (true) {
      let z;
      let v;
      do {
        z = this.normal(0, 1);
        v = 1 + c * z;
      } while (v <= 0);
      v = v * v * v;
      const u = Math.max(this.next(), 1e-12);
      const z2 = z * z;
      if (u < 1 - 0.0331 * z2 * z2) return d * v;
      if (Math.log(u) < 0.5 * z2 + d * (1 - v + Math.log(v))) return d * v;
    }
  }

  beta(alpha = 2, beta = 5) {
    if (alpha <= 0 || beta <= 0) return 0.5;
    const x = this._gamma(alpha);
    const y = this._gamma(beta);
    const sum = x + y;
    return sum > 0 ? x / sum : alpha / (alpha + beta);
  }
}

