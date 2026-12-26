const behaviorConfig = {
  runDurationMs: 1500,
  runCenterTolerancePx: 4,
  postRunIdleMs: 1200,
  edgePauseMs: 1100,
  hoverMs: 400,
  cursorTolerancePx: 4,
  postLickIdleMs: 1200,
  postPetIdleMs: 1200,
  cooldownMs: 2500,
  maxAdjustmentPx: 24,
  adjustmentDelayMs: 120,
};
const timeEpsilonMs = 1e-7;

const behaviorAnimations = {
  walking: "walk",
  running: "run",
  postRunIdle: "idle",
  idle: "idle",
  investigating: "idle",
  licking: "lick",
  postLickIdle: "idle",
  petting: "petted",
  postPetIdle: "idle",
  held: "held",
  falling: "held",
  postLandingIdle: "idle",
} as const;

type BehaviorState = keyof typeof behaviorAnimations;
interface Encounter {
  cursor: SpritePoint;
  startX: number;
  aim: { targetX: number; verticalError: number };
  limit: number;
  resume: "walking" | "idle";
  resumeElapsed: number;
}

function lickAim(pose: SpritePose, result: AnatomyResult) {
  if (!result.screen || !result.lickTip) return null;
  const tip = result.lickTip.screen;
  return {
    targetX: pose.left + (result.screen.x - tip.x),
    verticalError: result.screen.y - tip.y,
  };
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
  y = 0;
  velocity = 0;
  floorTop = 0;
  grab: Grab | null = null;
  lastGesture: MouseGesture = "none";
  private origin: SpritePoint = { x: 0, y: 0 };
  private size: number;
  private heldBottom = 0;
  lickCycles = 0;
  finishingLick = false;
  readonly stroke = new StrokeTracker();
  finishingPet = false;
  private petContact: SpritePose | null = null;
  private direction = 1;
  private left = 0;
  private right = 0;
  private encounter: Encounter | null = null;
  private lickOffset: SpritePoint | null = null;
  private pendingTurn = false;
  private blocked = false;
  private readonly bounds;
  private readonly referenceSize;

  constructor(private clocks: Record<AnimationName, FrameClock>, private interactions: Interactions | null,
              public x: number, private masks: ReadonlyMap<SpriteFrame, Uint8Array> | undefined,
              private preferences: import("./preferences").Preferences) {
    this.size = preferences.size;
    this.bounds = interactions?.animations.lick[3]?.tongue ? encounterBounds(interactions) : null;
    this.referenceSize = interactions?.noseProximity.referenceSize ?? 108;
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
    return this.preferences.interactions.licking && !this.grab && !!this.bounds && !this.blocked && this.cooldown === 0 &&
      (this.state === "idle" || this.state === "walking");
  }

  get hoverMs() {
    return this.state === "investigating" ? this.elapsed : 0;
  }

  get canPet() {
    return this.preferences.interactions.petting && !this.grab && !!this.interactions && !this.finishingPet &&
      (this.state === "walking" || this.state === "idle" ||
       this.state === "investigating" || this.state === "petting");
  }

  get needsCursorUpdate() {
    // A departure must still clear an encounter or finish a session after a miss.
    return !this.airborne && (this.blocked || this.encounter !== null || this.stroke.zone !== null ||
      (this.state === "licking" && !this.finishingLick) || (this.state === "petting" && !this.finishingPet));
  }

  get pendingGrab() {
    return !!this.grab && this.state !== "held";
  }

  get runRemainingMs() {
    return this.state === "running" ? Math.max(0, behaviorConfig.runDurationMs - this.elapsed) : 0;
  }

  get movementSpeed() {
    if (this.state === "falling") return this.velocity;
    if (this.pendingGrab || this.left === this.right) return 0;
    if (this.state === "running") return this.preferences.runningSpeed;
    if (this.state === "walking") return this.preferences.walkingSpeed;
    return 0;
  }

  get acceptsClicks() {
    return this.preferences.interactions.dragging || this.preferences.interactions.zoomies;
  }

  get canQuickClick() {
    return this.preferences.interactions.zoomies && !this.airborne && this.state !== "running" &&
      (!this.grab || (this.grab.runDirection !== null && this.grab.pressMs <= grabConfig.quickClickMs));
  }

  get airborne() {
    return this.state === "held" || this.state === "falling";
  }

  get canResize() {
    return !this.grab && !this.airborne;
  }

  applyPreferences(next: import("./preferences").Preferences) {
    const previous = this.preferences.interactions;
    this.preferences = next;
    const { licking, petting, dragging, zoomies } = next.interactions;
    if (!licking && this.encounter) {
      const { resume, resumeElapsed } = this.encounter;
      this.encounter = null;
      this.transition(resume, resumeElapsed);
    }
    if (!licking && this.state === "licking") this.finishingLick = true;
    if (!petting) {
      this.stroke.reset();
      if (this.state === "petting") this.finishingPet = true;
    }
    if (this.grab) {
      if (!zoomies) this.grab.runDirection = null;
      if ((previous.dragging && !dragging) || !this.acceptsClicks) this.releaseGrab(false);
    }
    return (previous.licking && !licking && this.state === "licking") ||
      (previous.petting && !petting && this.state === "petting") ||
      (previous.dragging && !dragging && this.state === "falling") ||
      (previous.zoomies && !zoomies && this.state === "running");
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
    }
    if (this.state === "walking" && (left === right || this.x === this.destination)) {
      this.transition("idle");
    }
    if (this.state === "running") this.faceInwardAtEdge();
  }

  setSurface(origin: SpritePoint, size: number, floorTop: number, heldBottom = floorTop,
             left = this.left, right = this.right) {
    // Preserve the screen position during a fall, even if the work area moves.
    const screenY = this.origin.y + this.y;
    if (this.state === "falling") this.x += this.origin.x - origin.x;
    if (this.canResize && size !== this.size) {
      // Keep the sprite's center steady as its left edge and hit coordinates change.
      const shift = (this.size - size) / 2;
      this.x += shift;
      if (this.encounter) {
        this.encounter.startX += shift;
        this.encounter.limit = behaviorConfig.maxAdjustmentPx * size / this.referenceSize;
      }
    }
    this.setBounds(left, right);
    this.origin = origin;
    this.size = size;
    this.floorTop = floorTop;
    this.heldBottom = heldBottom;
    this.y = this.state === "falling" ? Math.max(0, screenY - origin.y) : floorTop;
    if (this.state === "held") this.placeHeld();
    if (this.state === "falling" && this.y >= floorTop) this.land();
  }

  beginGrab(pose: SpritePose, result: AnatomyResult) {
    if (!this.acceptsClicks || this.grab || this.airborne || !result.hit || !result.screen || !result.sprite || !result.local) return false;
    this.stroke.reset();
    if (this.state === "petting") this.finishingPet = true;
    if (this.encounter) {
      this.transition(this.encounter.resume, this.encounter.resumeElapsed);
      this.encounter = null;
      this.blocked = !this.separated(pose, result.sprite);
    }
    // The projected grab reference already accounts for scale and mirroring.
    const center = result.grab?.screen.x ?? result.screen.x - result.local.x + pose.width / 2;
    const dx = result.screen.x - center;
    const tolerance = behaviorConfig.runCenterTolerancePx * pose.width / this.referenceSize;
    const away = Math.abs(dx) <= tolerance ? this.direction : dx < 0 ? 1 : -1;
    this.grab = {
      start: result.screen, cursor: result.screen, contact: result.sprite, distance: 0, pose,
      pressMs: 0, runDirection: this.canQuickClick ? away : null,
      dragAllowed: this.preferences.interactions.dragging,
    };
    return true;
  }

  private interruptInteraction() {
    if (this.state === "licking") this.cooldown = behaviorConfig.cooldownMs;
    this.lickOffset = this.petContact = null;
    this.finishingLick = this.finishingPet = false;
    this.pendingTurn = false;
  }

  moveGrab(cursor: SpritePoint) {
    const grab = this.grab;
    if (!grab) return;
    grab.cursor = cursor;
    grab.distance = Math.max(grab.distance, Math.hypot(cursor.x - grab.start.x, cursor.y - grab.start.y));
    if (this.state !== "held") {
      if (grab.distance < grabConfig.thresholdPx) return;
      // A drag-sized excursion disqualifies the click even if the cursor returns to the press point.
      if (!grab.dragAllowed || !this.preferences.interactions.dragging) {
        grab.runDirection = null;
        return;
      }
      this.interruptInteraction();
      this.transition("held");
    }
    this.placeHeld();
  }

  private placeHeld() {
    const grab = this.grab!;
    const anchor = this.interactions?.animations.held[this.frameIndex]?.grab;
    const offset = grabOffset(grab, anchor, this.size, this.elapsed);
    this.x = this.clamp(grab.cursor.x - this.origin.x - offset.x);
    this.y = Math.max(0, Math.min(this.heldBottom, grab.cursor.y - this.origin.y - offset.y));
  }

  releaseGrab(completed = false) {
    const grab = this.grab;
    if (!grab) return;
    this.grab = null;
    if (this.state === "held") {
      this.lastGesture = "drag";
      this.velocity = 0;
      if (this.y >= this.floorTop) this.land();
      else this.transition("falling", this.elapsed);
    } else if (!completed || grab.distance >= grabConfig.thresholdPx) {
      this.lastGesture = "cancelled";
    } else if (grab.pressMs > grabConfig.quickClickMs) {
      this.lastGesture = "long hold";
    } else {
      this.lastGesture = "quick click";
      // A press that began during a run cannot restart it, even if it ended during the press.
      if (grab.runDirection === null) return;
      this.interruptInteraction();
      this.direction = grab.runDirection;
      this.faceInwardAtEdge();
      this.transition("running");
    }
  }

  private land() {
    this.y = this.floorTop;
    this.velocity = 0;
    this.transition("postLandingIdle");
  }

  private get destination() {
    return this.direction === 1 ? this.right : this.left;
  }

  private faceInwardAtEdge() {
    if (this.left !== this.right && this.x === this.destination) this.direction *= -1;
  }

  private run(distance: number) {
    // Unfold the two directions into one round trip, then reflect at the edges.
    // This also handles several turns in a single frame without resetting the animation.
    const span = this.right - this.left;
    if (span <= 0 || distance === 0) return;
    const offset = this.x - this.left;
    const phase = this.direction === 1 ? offset : 2 * span - offset;
    const progress = (phase + distance) % (2 * span);
    // Snap rounding errors at an exact turn so the sprite faces inward on that frame.
    const edge = Math.round(progress / span) * span;
    const next = Math.abs(progress - edge) < Math.min(1e-7, span / 4) ? edge % (2 * span) : progress;
    this.direction = next < span ? 1 : -1;
    this.x = this.left + (this.direction === 1 ? next : 2 * span - next);
  }

  private transition(state: BehaviorState, elapsed = 0) {
    this.state = state;
    this.elapsed = elapsed;
  }

  private resumePacing() {
    if (this.left === this.right) {
      this.pendingTurn = false;
      this.transition("idle");
      return;
    }
    // An investigation can back away from the edge during a turn pause.
    if (this.x === this.destination || this.pendingTurn) {
      this.direction *= -1;
    }
    this.pendingTurn = false;
    this.transition("walking");
  }

  private separated(pose: SpritePose, cursor: SpritePoint | null) {
    if (!cursor || !this.bounds) return true;
    const marginX = behaviorConfig.cursorTolerancePx * pose.frame.rect[2] / pose.width;
    const marginY = behaviorConfig.cursorTolerancePx * pose.frame.rect[3] / pose.height;
    return cursor.x < this.bounds.left - marginX || cursor.x > this.bounds.right + marginX ||
      cursor.y < this.bounds.top - marginY || cursor.y > this.bounds.bottom + marginY;
  }

  lickRegion(result: AnatomyResult) {
    if (!result.lickTip) return null;
    const tip = result.lickTip.rendered;
    const margin = behaviorConfig.cursorTolerancePx;
    // Include the unavoidable gap at a screen edge or from the change in nose height.
    // The offset is fixed at contact, so later cursor movement cannot grow the region.
    const dx = this.lickOffset?.x ?? 0;
    const dy = this.lickOffset?.y ?? 0;
    const left = tip.x + Math.min(0, dx) - margin;
    const right = tip.x + Math.max(0, dx) + margin;
    const top = tip.y + Math.min(-result.tolerance, dy - margin);
    const bottom = tip.y + Math.max(result.tolerance, dy + margin);
    const cursor = result.rendered;
    const withinReach = !!cursor && cursor.x >= left && cursor.x <= right &&
      cursor.y >= top && cursor.y <= bottom;
    return { left, right, top, bottom, withinReach };
  }

  pettingZone(pose: SpritePose, result: AnatomyResult) {
    const zone = petZone(result.zones);
    const contact = this.petContact;
    if (!contact || !this.interactions || zone === this.stroke.zone) return zone;

    // A walking back can move out from under the cursor when Miso sits.
    // Use the original contact silhouette for stroking only, with the current display transform.
    const alpha = this.masks?.get(contact.frame);
    if (!alpha) return zone;
    const pixel = hitTest(result.rendered, { ...pose, frame: contact.frame }, alpha);
    if (!pixel.hit || !pixel.source) return zone;
    const frame = this.interactions.animations[contact.animation][contact.frameIndex];
    const zones: Zone[] = [];
    classifyZones(frame, pixel.source.x, pixel.source.y, zones);
    return petZone(zones) ?? zone;
  }

  private observeStroke(pose: SpritePose, result: AnatomyResult, buttons: number, pointerMotion: boolean) {
    if (!result.screen || !result.source || buttons) {
      if (this.state === "petting") this.finishingPet = true;
      else this.stroke.reset();
      return false;
    }
    // A polled position carries no button state. Only pointer motion can establish a gesture.
    if (!pointerMotion) return false;
    const zone = this.pettingZone(pose, result);
    const confirmed = this.stroke.observe(result.screen, zone, pose.width / this.referenceSize);
    if (!confirmed || this.state === "petting") return false;
    this.encounter = null;
    this.pendingTurn ||= this.x === this.destination;
    this.petContact = pose;
    this.transition("petting");
    return true;
  }

  // Called for cursor events and pose changes. Return true when the displayed pose must change.
  observe(pose: SpritePose, result: AnatomyResult, buttons = 0, pointerMotion = true) {
    if (this.grab || this.airborne) return false;
    if (this.canPet && this.observeStroke(pose, result, buttons, pointerMotion)) return true;
    if (this.state === "petting") return false;
    if (this.encounter) {
      const { cursor, resume, resumeElapsed } = this.encounter;
      // Fractional screen coordinates can round an exact 4 px displacement slightly upward.
      const aim = lickAim(pose, result);
      if (!buttons && aim && result.screen && Math.hypot(result.screen.x - cursor.x, result.screen.y - cursor.y)
          <= behaviorConfig.cursorTolerancePx + 1e-7) {
        this.encounter.aim = aim;
        return false;
      }
      this.encounter = null;
      this.transition(resume, resumeElapsed);
      this.blocked = !this.separated(pose, result.sprite);
      return true;
    }
    if (this.state === "licking") {
      // Once the cursor leaves, finish this cycle even if it returns before the last frame.
      if (!this.finishingLick) this.finishingLick = !!buttons || !this.lickRegion(result)?.withinReach;
      if (!this.finishingLick) return false;
    }
    if (this.blocked && this.separated(pose, result.sprite)) this.blocked = false;
    if (this.state !== "idle" && this.state !== "walking") return false;
    if (buttons || !this.eligible || !result.noseProximity || !result.screen) return false;
    const aim = lickAim(pose, result);
    if (!aim) return false;

    this.pendingTurn = this.x === this.destination;
    this.encounter = {
      cursor: result.screen,
      startX: this.x,
      aim,
      limit: behaviorConfig.maxAdjustmentPx * pose.width / this.referenceSize,
      resume: this.state,
      resumeElapsed: this.elapsed,
    };
    this.blocked = true;
    this.transition("investigating");
    return true;
  }

  private remainingTime() {
    switch (this.state) {
      case "walking":
        return Math.abs(this.destination - this.x) * 1000 / this.preferences.walkingSpeed;
      case "running": return this.runRemainingMs;
      case "postRunIdle": return behaviorConfig.postRunIdleMs - this.elapsed;
      case "idle":
        return this.left === this.right ? Infinity : Math.max(0, behaviorConfig.edgePauseMs - this.elapsed);
      case "investigating": return behaviorConfig.hoverMs - this.elapsed;
      case "licking": return this.clocks.lick.duration - this.elapsed;
      case "postLickIdle": return behaviorConfig.postLickIdleMs - this.elapsed;
      case "petting": return this.clocks.petted.duration - this.elapsed;
      case "postPetIdle": return behaviorConfig.postPetIdleMs - this.elapsed;
      case "held": return Infinity;
      case "falling": return fallTimeMs(this.floorTop - this.y, this.velocity);
      case "postLandingIdle": return grabConfig.landingIdleMs - this.elapsed;
    }
  }

  private finishState() {
    switch (this.state) {
      case "walking":
        this.x = this.destination;
        this.transition("idle");
        break;
      case "running":
        this.transition("postRunIdle");
        break;
      case "idle":
      case "postRunIdle":
      case "postLickIdle":
      case "postPetIdle":
      case "postLandingIdle":
        this.resumePacing();
        break;
      case "investigating": {
        const { targetX, verticalError } = this.encounter!.aim;
        this.lickOffset = {
          x: targetX - this.x,
          y: verticalError,
        };
        this.encounter = null;
        this.stroke.reset();
        this.lickCycles = 0;
        this.transition("licking");
        break;
      }
      case "licking":
        this.lickCycles++;
        this.lickOffset = null;
        this.finishingLick = false;
        this.cooldown = behaviorConfig.cooldownMs;
        this.transition("postLickIdle");
        break;
      case "petting":
        if (!this.finishingPet) {
          this.transition("petting");
          break;
        }
        this.petContact = null;
        this.finishingPet = false;
        this.stroke.reset();
        this.transition("postPetIdle");
        break;
      case "falling":
        this.land();
        break;
    }
  }

  advance(delta: number) {
    if (this.pendingGrab) this.grab!.pressMs += delta;
    // Carry unused time across boundaries so frame cadence cannot extend a pause or cooldown.
    while (delta > 0) {
      // Freeze the pressed pose, but keep the deadline of an existing run.
      if (this.pendingGrab && this.state !== "running") {
        this.cooldown = Math.max(0, this.cooldown - delta);
        return;
      }
      if (this.state === "licking" && !this.finishingLick) {
        // Keep the non-looping frame clock on the current cycle, even after a long paint gap.
        const duration = this.clocks.lick.duration;
        const total = this.elapsed + delta;
        const completed = Math.floor((total + timeEpsilonMs) / duration);
        this.lickCycles += completed;
        this.elapsed = Math.max(0, total - completed * duration);
        return;
      }
      const remaining = this.remainingTime();
      const step = Math.min(delta, remaining);
      this.elapsed += step;
      this.cooldown = Math.max(0, this.cooldown - step);
      this.stroke.advance(step);
      if (this.stroke.expired) {
        if (this.state === "petting") this.finishingPet = true;
        else this.stroke.reset();
      }
      if (this.state === "held") {
        this.placeHeld();
      } else if (this.state === "falling") {
        const fall = fallStep(this.velocity, step);
        this.velocity = fall.speed;
        this.y = Math.min(this.floorTop, this.y + fall.distance);
      } else if (this.state === "running") {
        this.run(this.movementSpeed * step / 1000);
      } else if (this.state === "walking") {
        this.x += this.direction * this.movementSpeed * step / 1000;
      } else if (this.encounter) {
        // A short stationary look precedes a gentle lean. No movement on a quick pass.
        const { startX, aim, limit } = this.encounter;
        const { hoverMs, adjustmentDelayMs } = behaviorConfig;
        const offset = Math.max(-limit, Math.min(limit, aim.targetX - startX));
        const target = this.clamp(startX + offset);
        const t = Math.max(0, (this.elapsed - adjustmentDelayMs) / (hoverMs - adjustmentDelayMs));
        this.x = startX + (target - startX) * t * t * (3 - 2 * t);
      }
      delta -= step;
      if (remaining - step > timeEpsilonMs) break;
      this.finishState();
    }
  }
}
