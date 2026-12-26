const strokeConfig = {
  backDistancePx: 8,
  headDistancePx: 5,
  minReversals: 1,
  windowMs: 900,
  inactivityMs: 800,
  outsideGraceMs: 160,
};

type PetZone = "head" | "back";

function petZone(zones: Zone[]): PetZone | null {
  if (zones.includes("head")) return "head";
  if (zones.includes("back")) return "back";
  return null;
}

class StrokeTracker {
  distance = 0;
  reversals = 0;
  lastStrokeMs: number | null = null;
  private outsideMs: number | null = null;
  private windowMs = 0;
  private zone: PetZone | null = null;
  private lastPoint: SpritePoint | null = null;
  private start: SpritePoint | null = null;
  private peak: SpritePoint | null = null;
  private axis: "x" | "y" | null = null;

  get direction() {
    if (!this.axis || !this.start || !this.peak) return "—";
    const positive = this.peak[this.axis] > this.start[this.axis];
    if (this.axis === "x") return positive ? "right" : "left";
    return positive ? "down" : "up";
  }

  get expired() {
    return (this.lastStrokeMs !== null && this.lastStrokeMs > strokeConfig.inactivityMs) ||
      (this.outsideMs !== null && this.outsideMs >= strokeConfig.outsideGraceMs);
  }

  reset() {
    this.distance = this.reversals = this.windowMs = 0;
    this.lastStrokeMs = this.outsideMs = null;
    this.zone = this.axis = this.lastPoint = this.start = this.peak = null;
  }

  advance(delta: number) {
    if (this.lastStrokeMs !== null) this.lastStrokeMs += delta;
    if (this.outsideMs !== null) this.outsideMs += delta;
    if (this.start) {
      this.windowMs += delta;
      if (this.windowMs > strokeConfig.windowMs && this.lastStrokeMs === null) this.reset();
    }
  }

  observe(point: SpritePoint, zone: PetZone | null, scale: number) {
    // A repaint may change the anatomy under the cursor without any user movement.
    if (point.x === this.lastPoint?.x && point.y === this.lastPoint.y) return false;
    this.lastPoint = point;
    if (!zone) {
      this.outsideMs ??= 0;
      return false;
    }
    this.outsideMs = null;
    if (!this.start || !this.peak || zone !== this.zone) {
      this.zone = zone;
      this.start = this.peak = point;
      this.axis = null;
      this.distance = this.reversals = this.windowMs = 0;
      return false;
    }

    const minimum = (zone === "head" ? strokeConfig.headDistancePx : strokeConfig.backDistancePx) * scale;
    const dx = point.x - this.start.x;
    const dy = point.y - this.start.y;
    const axis = this.axis ?? (zone === "head" && Math.abs(dy) > Math.abs(dx) ? "y" : "x");
    if (!this.axis && Math.abs(point[axis] - this.start[axis]) < minimum / 2) return false;
    this.axis = axis;
    const leg = this.peak[axis] - this.start[axis];
    const step = point[axis] - this.peak[axis];
    if (leg * step >= 0) {
      this.distance += Math.abs(step);
      this.peak = point;
      return false;
    }

    // Measure the return from the furthest point so tiny changes cannot accumulate into a turn.
    if (Math.abs(step) < minimum / 2) return false;
    this.start = this.peak;
    this.peak = point;
    if (Math.abs(leg) < minimum) {
      this.distance = Math.abs(step);
      this.reversals = 0;
      return false;
    }
    this.distance += Math.abs(step);
    this.reversals++;
    if (this.reversals < strokeConfig.minReversals) return false;
    this.lastStrokeMs = this.windowMs = 0;
    return true;
  }
}
