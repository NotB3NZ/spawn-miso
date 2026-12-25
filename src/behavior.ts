const behaviorConfig = {
  walkSpeedPxPerSecond: 64,
  edgePauseMs: 1100,
  hoverMs: 400,
  cursorTolerancePx: 4,
  postLickIdleMs: 1200,
  cooldownMs: 2500,
  maxAdjustmentPx: 8,
  adjustmentDelayMs: 120,
};

const behaviorAnimations = {
  walking: "walk",
  idle: "idle",
  investigating: "idle",
  licking: "lick",
  postLickIdle: "idle",
} as const;

type BehaviorState = keyof typeof behaviorAnimations;
interface Encounter {
  cursor: SpritePoint;
  startX: number;
  targetX: number;
  resume: "walking" | "idle";
  resumeElapsed: number;
}

// The union of all pacing poses stays fixed in sprite space as the nose bobs.
function encounterBounds(interactions: Interactions) {
  const noses = [...interactions.animations.idle, ...interactions.animations.walk].map(frame => frame.nose);
  const xs = noses.map(nose => nose[0]);
  const ys = noses.map(nose => nose[1]);
  const { referenceSize, forward, verticalTolerance } = interactions.noseProximity;
  const [width, height] = interactions.frameSize;
  return {
    left: Math.min(...xs),
    right: Math.max(...xs) + forward * width / referenceSize,
    top: Math.min(...ys) - verticalTolerance * height / referenceSize,
    bottom: Math.max(...ys) + verticalTolerance * height / referenceSize,
  };
}

class MisoBehavior {
  state: BehaviorState = "idle";
  elapsed = 0;
  cooldown = 0;
  private direction = 1;
  private left = 0;
  private right = 0;
  private encounter: Encounter | null = null;
  private blocked = false;
  private readonly bounds;
  private readonly tongue;

  constructor(private clocks: Record<AnimationName, FrameClock>, interactions: Interactions | null,
              public x: number) {
    this.bounds = interactions && encounterBounds(interactions);
    this.tongue = interactions?.animations.lick.find(frame => frame.tongue)?.tongue;
  }

  get facing() {
    return this.direction === 1 ? "right" : "left";
  }

  get animation() {
    return behaviorAnimations[this.state];
  }

  get frameIndex() {
    return this.clocks[this.animation].indexAt(this.elapsed);
  }

  get eligible() {
    return !!this.bounds && !this.blocked && this.cooldown === 0 &&
      (this.state === "idle" || this.state === "walking");
  }

  get hoverMs() {
    return this.state === "investigating" ? this.elapsed : 0;
  }

  private clamp(x: number) {
    return Math.max(this.left, Math.min(this.right, x));
  }

  setBounds(left: number, right: number) {
    this.left = left;
    this.right = right;
    this.x = this.clamp(this.x);
    if (this.encounter) {
      this.encounter.startX = this.clamp(this.encounter.startX);
      this.encounter.targetX = this.clamp(this.encounter.targetX);
    }
    if (this.state === "walking" && (left === right || this.x === this.destination)) {
      this.transition("idle");
    }
  }

  private get destination() {
    return this.direction === 1 ? this.right : this.left;
  }

  private transition(state: BehaviorState, elapsed = 0) {
    this.state = state;
    this.elapsed = elapsed;
  }

  private resumePacing() {
    if (this.left === this.right) {
      this.transition("idle");
      return;
    }
    if (this.x === this.left) this.direction = 1;
    if (this.x === this.right) this.direction = -1;
    this.transition("walking");
  }

  private separated(pose: SpritePose, cursor: SpritePoint | null) {
    if (!cursor || !this.bounds) return true;
    const marginX = behaviorConfig.cursorTolerancePx * pose.frame.rect[2] / pose.width;
    const marginY = behaviorConfig.cursorTolerancePx * pose.frame.rect[3] / pose.height;
    return cursor.x < this.bounds.left - marginX || cursor.x > this.bounds.right + marginX ||
      cursor.y < this.bounds.top - marginY || cursor.y > this.bounds.bottom + marginY;
  }

  // Called for cursor events and pose changes. Return true when the displayed pose must change.
  observe(pose: SpritePose, result: AnatomyResult) {
    if (this.encounter) {
      const { cursor, resume, resumeElapsed } = this.encounter;
      // Fractional screen coordinates can round an exact 4 px displacement slightly upward.
      if (result.screen && Math.hypot(result.screen.x - cursor.x, result.screen.y - cursor.y)
          <= behaviorConfig.cursorTolerancePx + 1e-7) return false;
      this.encounter = null;
      this.transition(resume, resumeElapsed);
      this.blocked = !this.separated(pose, result.sprite);
      return true;
    }
    if (this.state !== "idle" && this.state !== "walking") return false;
    if (this.blocked && this.separated(pose, result.sprite)) this.blocked = false;
    if (!this.eligible || !result.noseProximity || !result.screen || !result.rendered) return false;

    // Aim at the furthest tongue extension. Keep an edge pause anchored to its turn.
    let targetX = this.x;
    if (this.tongue && this.x > this.left && this.x < this.right) {
      const tip = anchorPosition(this.tongue, pose, { x: 0, y: 0 }).rendered;
      const limit = behaviorConfig.maxAdjustmentPx;
      const offset = Math.min(limit, Math.max(-limit, result.rendered.x - tip.x));
      targetX = this.clamp(this.x + offset);
    }
    this.encounter = {
      cursor: result.screen, startX: this.x, targetX, resume: this.state, resumeElapsed: this.elapsed,
    };
    this.blocked = true;
    this.transition("investigating");
    return true;
  }

  private remainingTime() {
    switch (this.state) {
      case "walking":
        return Math.abs(this.destination - this.x) * 1000 / behaviorConfig.walkSpeedPxPerSecond;
      case "idle":
        return this.left === this.right ? Infinity : Math.max(0, behaviorConfig.edgePauseMs - this.elapsed);
      case "investigating": return behaviorConfig.hoverMs - this.elapsed;
      case "licking": return this.clocks.lick.duration - this.elapsed;
      case "postLickIdle": return behaviorConfig.postLickIdleMs - this.elapsed;
    }
  }

  private finishState() {
    switch (this.state) {
      case "walking":
        this.x = this.destination;
        this.transition("idle");
        break;
      case "idle":
      case "postLickIdle":
        this.resumePacing();
        break;
      case "investigating":
        this.encounter = null;
        this.transition("licking");
        break;
      case "licking":
        this.cooldown = behaviorConfig.cooldownMs;
        this.transition("postLickIdle");
        break;
    }
  }

  advance(delta: number) {
    // Carry unused time across boundaries so frame cadence cannot extend a pause or cooldown.
    while (delta > 0) {
      const remaining = this.remainingTime();
      const step = Math.min(delta, remaining);
      this.elapsed += step;
      this.cooldown = Math.max(0, this.cooldown - step);
      if (this.state === "walking") {
        this.x += this.direction * behaviorConfig.walkSpeedPxPerSecond * step / 1000;
      } else if (this.encounter) {
        // A short stationary look precedes a gentle lean. No movement on a quick pass.
        const { startX, targetX } = this.encounter;
        const { hoverMs, adjustmentDelayMs } = behaviorConfig;
        const t = Math.max(0, (this.elapsed - adjustmentDelayMs) / (hoverMs - adjustmentDelayMs));
        this.x = startX + (targetX - startX) * t * t * (3 - 2 * t);
      }
      delta -= step;
      if (step < remaining) break;
      this.finishState();
    }
  }
}
