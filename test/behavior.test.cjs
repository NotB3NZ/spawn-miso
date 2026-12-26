const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const atlas = require("../assets/miso-original-sprites.json");
const interactions = require("../assets/miso-interactions.json");
const { defaults } = require("../dist/preferences.js");

const browser = vm.createContext({});
for (const script of ["hit-test", "anatomy", "inspection", "stroke", "grab", "behavior"]) {
  vm.runInContext(readFileSync(join(__dirname, "../dist", script + ".js"), "utf8"), browser);
}
const MisoBehavior = vm.runInContext("MisoBehavior", browser);
const clocks = Object.fromEntries(Object.entries(atlas.animations).map(([name, animation]) =>
  [name, browser.createFrameClock(animation)]
));
const transparent = new Uint8Array(216 * 216);
const opaque = new Uint8Array(216 * 216).fill(255);
const masks = new Map(Object.values(atlas.animations).flatMap(animation =>
  animation.frames.map(frame => [frame, opaque])
));
const origin = { x: -200, y: 650 };

function create(x = 100, left = 6, right = 600, preferences = defaults()) {
  const behavior = new MisoBehavior(clocks, interactions, x, masks, preferences);
  behavior.setBounds(left, right);
  behavior.setSurface(origin, preferences.size, 8.5);
  return behavior;
}

test("live speed changes retain animation time, direction and the original running deadline", () => {
  const b = create(100, 6, 900);
  b.advance(1350);
  const before = [b.frameIndex, b.elapsed, b.facing];
  b.applyPreferences({ ...defaults(), walkingSpeed: 160 });
  assert.deepEqual([b.frameIndex, b.elapsed, b.facing], before);
  const x = b.x;
  b.advance(250);
  assert.equal(b.x, x + 40);
  press(b, 30);
  b.releaseGrab(true);
  b.advance(500);
  const running = [b.frameIndex, b.elapsed, b.facing, b.runRemainingMs];
  const started = b.x;
  const next = { ...defaults(), runningSpeed: 320 };
  next.interactions.zoomies = false;
  assert.equal(b.applyPreferences(next), true);
  assert.deepEqual([b.frameIndex, b.elapsed, b.facing, b.runRemainingMs], running);
  b.advance(1000);
  assert.equal(b.x, started + 320);
  assert.equal(b.state, "postRunIdle");
  press(b, 30);
  b.releaseGrab(true);
  assert.equal(b.state, "postRunIdle");
});

test("disabling licking cancels the investigation and lets only the active cycle finish", () => {
  const disabled = defaults();
  disabled.interactions.licking = false;
  const pending = create();
  const nose = inFront(pending);
  observe(pending, nose);
  pending.advance(200);
  pending.applyPreferences(disabled);
  assert.equal(pending.state, "idle");
  pending.applyPreferences(defaults());
  observe(pending, nose);
  assert.equal(pending.state, "idle");
  observe(pending, null);
  observe(pending, inFront(pending));
  assert.equal(pending.state, "investigating");

  const active = create();
  observe(active, inFront(active));
  active.advance(400 + 210);
  assert.equal(active.state, "licking");
  assert.equal(active.applyPreferences(disabled), true);
  active.applyPreferences(defaults());
  active.advance(clocks.lick.duration - 211);
  assert.equal(active.state, "licking");
  active.advance(1);
  assert.equal(active.state, "postLickIdle");
  assert.equal(active.lickCycles, 1);
  assert.equal(active.cooldown, 2500);
});

test("petting toggle discards a partial stroke and never repeats an interrupted cycle", () => {
  const disabled = defaults();
  disabled.interactions.petting = false;
  const b = create();
  const a = petPoint(b, 44, 56);
  const c = petPoint(b, 54, 56);
  stroke(b, a);
  stroke(b, c);
  b.applyPreferences(disabled);
  b.applyPreferences(defaults());
  stroke(b, a);
  assert.equal(b.state, "idle");
  stroke(b, c);
  stroke(b, a);
  assert.equal(b.state, "petting");
  b.advance(120);
  assert.equal(b.applyPreferences(disabled), true);
  b.applyPreferences(defaults());
  assert.equal(b.finishingPet, true);
  b.advance(clocks.petted.duration - 120);
  assert.equal(b.state, "postPetIdle");
});

test("changing click permissions cannot revive an abandoned press", () => {
  const noDrag = defaults();
  noDrag.interactions.dragging = false;
  const noRun = defaults();
  noRun.interactions.zoomies = false;
  const pending = create();
  press(pending);
  pending.applyPreferences(noDrag);
  assert.equal(pending.grab, null);
  assert.equal(pending.lastGesture, "cancelled");
  pending.applyPreferences(defaults());
  pending.releaseGrab(true);
  assert.equal(pending.state, "idle");
  press(pending);
  pending.applyPreferences(noRun);
  pending.applyPreferences(defaults());
  pending.releaseGrab(true);
  assert.equal(pending.state, "idle");
  pending.applyPreferences(noDrag);
  const { result } = press(pending);
  pending.applyPreferences(defaults());
  pending.moveGrab({ ...result.screen, x: result.screen.x + 20 });
  assert.equal(pending.airborne, false);
  pending.releaseGrab(true);
  assert.equal(pending.state, "idle");
});

test("configured speeds control distance and edge timing at different frame rates", () => {
  for (const hz of [30, 60, 144]) {
    const settings = { ...defaults(), walkingSpeed: 80, runningSpeed: 240 };
    const b = create(100, 6, 900, settings);
    const advance = seconds => {
      for (let i = 0; i < seconds * hz; i++) b.advance(1000 / hz);
    };
    b.advance(1100);
    advance(1);
    assert.equal(b.state, "walking");
    assert.ok(Math.abs(b.x - 180) < 1e-6);
    assert.equal(press(b, 30).accepted, true);
    b.releaseGrab(true);
    advance(1.5);
    assert.equal(b.state, "postRunIdle");
    assert.ok(Math.abs(b.x - 540) < 1e-6);
    b.advance(1200);
    assert.equal(b.state, "walking");
    b.advance(4500);
    assert.equal(b.x, 900);
    assert.equal(b.state, "idle");
  }
});

test("licking and stroking can be enabled separately, including when clicks pass through", () => {
  for (const licking of [true, false]) {
    for (const petting of [true, false]) {
      const preferences = { ...defaults(), interactions: { licking, petting, dragging: false, zoomies: false } };
      const b = create(100, 6, 600, preferences);
      assert.equal(b.acceptsClicks, false);
      assert.equal(press(b).accepted, false);
      observe(b, inFront(b));
      assert.equal(b.state, licking ? "investigating" : "idle");
      b.advance(400);
      assert.equal(b.state, licking ? "licking" : "idle");
      const other = create(100, 6, 600, preferences);
      for (const x of [44, 54, 44]) stroke(other, petPoint(other, x, 56));
      assert.equal(other.state, petting ? "petting" : "idle");
      if (!petting && !licking) {
        other.advance(1100);
        assert.equal(other.state, "walking");
      }
    }
  }
});

test("drag-only and zoomies-only presses preserve the click-versus-drag threshold", () => {
  const settings = defaults();
  settings.interactions.dragging = false;
  const click = create(100, 6, 600, settings);
  assert.equal(press(click).accepted, true);
  click.releaseGrab(true);
  assert.equal(click.state, "running");
  const moved = create(100, 6, 600, settings);
  const { result } = press(moved);
  moved.moveGrab({ x: result.screen.x + 5, y: result.screen.y });
  assert.equal(moved.airborne, false);
  moved.moveGrab(result.screen);
  moved.releaseGrab(true);
  assert.equal(moved.state, "idle");
  assert.equal(moved.lastGesture, "cancelled");

  const dragOnly = defaults();
  dragOnly.interactions.zoomies = false;
  const drag = create(100, 6, 600, dragOnly);
  assert.equal(press(drag).accepted, true);
  drag.releaseGrab(true);
  assert.equal(drag.state, "idle");
  assert.equal(drag.canQuickClick, false);
  lift(drag, 300);
  assert.equal(drag.state, "held");
  drag.releaseGrab(true);
  assert.equal(drag.state, "falling");
  drag.advance(1000);
  assert.equal(drag.state, "postLandingIdle");
});

function pose(b, size = 108) {
  return {
    animation: b.animation, frameIndex: b.frameIndex, facing: b.facing,
    frame: atlas.animations[b.animation].frames[b.frameIndex],
    left: b.x, top: b.y, width: size, height: size,
  };
}

function observe(b, cursor, size, buttons = 0, alpha = transparent) {
  const current = pose(b, size);
  const result = browser.queryAnatomy(cursor, current, alpha, interactions, origin);
  b.observe(current, result, buttons);
  return result;
}

function inFront(b, distance = 10, size) {
  const { nose } = browser.queryAnatomy(null, pose(b, size), transparent, interactions, origin);
  return { x: nose.rendered.x + (b.facing === "right" ? distance : -distance), y: nose.rendered.y };
}

test("idle hover accepts exactly four pixels of drift and starts from lick frame zero", () => {
  const b = create();
  const cursor = inFront(b);
  assert.equal(observe(b, cursor).hit, false);
  assert.equal(b.state, "investigating");
  assert.equal(b.animation, "idle");
  b.advance(120);
  assert.equal(b.x, 100);
  b.advance(279);
  const drifted = { x: cursor.x + 2.4, y: cursor.y + 3.2 };
  observe(b, drifted);
  assert.equal(b.hoverMs, 399);
  b.advance(1);
  assert.equal(b.state, "licking");
  assert.equal(b.frameIndex, 0);
  assert.ok(Math.abs(b.x - 109.4) < 1e-7);
  b.advance(345);
  assert.equal(b.frameIndex, 3);
  const tip = browser.anchorPosition(interactions.animations.lick[3].tongue, pose(b), origin);
  assert.ok(Math.abs(tip.rendered.x - drifted.x) < 1e-7);
});

test("a stationary cursor stops a walking Miso in either direction despite the nose rising", () => {
  for (const facing of ["right", "left"]) {
    const b = create(facing === "right" ? 6 : 600);
    b.advance(1100);
    assert.equal(b.facing, facing);
    const cursor = inFront(b, 55);
    assert.equal(observe(b, cursor).noseProximity, false);
    for (let i = 0; i < 60 && b.state === "walking"; i++) {
      b.advance(1000 / 60);
      observe(b, cursor);
    }
    assert.equal(b.state, "investigating");
    const stopped = b.x;
    assert.equal(observe(b, cursor).noseProximity, false, "the seated nose is higher");
    b.advance(100);
    assert.equal(b.x, stopped);
    observe(b, cursor);
    b.advance(300);
    assert.equal(b.state, "licking");
    assert.equal(b.facing, facing);
    const aimed = b.x;
    assert.ok(Math.abs(aimed - stopped) <= 24);
    const result = observe(b, cursor);
    assert.ok(Math.abs(result.lickTip.screen.x - result.screen.x) <= 3);
    assert.equal(b.lickRegion(result).withinReach, true);
    b.advance(755);
    assert.equal(b.lickCycles, 1);
    assert.equal(b.state, "licking");
    observe(b, null);
    b.advance(755);
    assert.equal(b.x, aimed);
    assert.equal(b.state, "postLickIdle");
    b.advance(1200);
    assert.equal(b.state, "walking");
    b.advance(250);
    assert.equal(b.x, aimed + (facing === "right" ? 16 : -16));
  }
});

test("all pacing frames align to the fourth lick frame in both directions and at different scales", () => {
  for (const size of [54, 108, 216]) {
    for (const facing of ["right", "left"]) {
      for (const animation of ["idle", "walk"]) {
        for (const index of atlas.animations[animation].frames.keys()) {
          for (const distance of [0, 13, 17, 18]) {
            const b = create(facing === "right" ? 300 : 600);
            if (facing === "left" || animation === "walk") b.advance(1100);
            if (facing === "left") b.advance(300 / 0.064);
            if (animation === "idle") b.state = "idle";
            b.elapsed = clocks[animation].start(index);
            assert.equal(b.facing, facing);
            const cursor = inFront(b, distance * size / 108, size);
            const before = observe(b, cursor, size);
            assert.equal(before.noseProximity, true);
            const dx = before.screen.x - before.lickTip.screen.x;
            const dy = before.screen.y - before.lickTip.screen.y;
            if (size === 108 && index === 0 && distance === (animation === "idle" ? 13 : 17)) {
              assert.equal(Math.abs(dx) - 8, animation === "idle" ? 2 : 10);
              assert.equal(dy, animation === "idle" ? -5.5 : 10);
            }
            const start = b.x;
            b.advance(260);
            assert.ok(Math.abs(b.x - (start + dx / 2)) < 1e-7);
            b.advance(140 + 345);
            assert.equal(b.frameIndex, 3);
            const after = observe(b, cursor, size);
            assert.ok(Math.abs(after.screen.x - after.lickTip.screen.x) < 1e-7);
            assert.equal(after.screen.y - after.lickTip.screen.y, dy);
            assert.equal(b.lickRegion(after).withinReach, true);
          }
        }
      }
    }
  }
});

test("a stationary hold repeats the original six frames without pauses or a time limit", () => {
  const b = create();
  const cursor = inFront(b);
  observe(b, cursor);
  b.advance(400);
  const x = b.x;
  assert.equal(clocks.lick.loop, false);
  for (let cycle = 0; cycle < 5; cycle++) {
    for (const [index, frame] of atlas.animations.lick.frames.entries()) {
      assert.equal(b.lickCycles, cycle);
      assert.equal(b.state, "licking");
      assert.equal(b.frameIndex, index);
      assert.equal(b.x, x);
      assert.equal(b.cooldown, 0);
      observe(b, cursor);
      b.advance(frame.durationMs);
    }
  }
  b.advance(100000 * 755 + 345);
  assert.equal(b.lickCycles, 100005);
  assert.equal(b.state, "licking");
  assert.equal(b.frameIndex, 3);
  assert.equal(b.cooldown, 0);
  assert.equal(b.x, x);
});

test("reach stays fixed across frames and tolerates small moves even when the nose moves past the cursor", () => {
  const b = create();
  const cursor = inFront(b);
  observe(b, cursor);
  b.advance(400);
  const region = b.lickRegion(observe(b, cursor));
  const x = b.x;
  let outsideNose = false;
  for (const [index, frame] of atlas.animations.lick.frames.entries()) {
    const moved = { ...cursor, x: cursor.x + (index % 2 ? 4 : -4) };
    const result = observe(b, moved);
    if (!result.noseProximity) outsideNose = true;
    assert.deepEqual(b.lickRegion(result), region);
    assert.equal(b.finishingLick, false);
    assert.equal(b.x, x);
    b.advance(frame.durationMs);
  }
  assert.equal(outsideNose, true);
  assert.equal(b.lickCycles, 1);
  b.advance(350);
  const outside = observe(b, { x: cursor.x, y: region.bottom + 0.1 });
  assert.equal(b.lickRegion(outside).withinReach, false);
  assert.equal(b.finishingLick, true);
  observe(b, cursor);
  b.advance(404);
  assert.equal(b.state, "licking");
  assert.equal(b.frameIndex, 5);
  assert.equal(b.cooldown, 0);
  b.advance(1);
  assert.equal(b.state, "postLickIdle");
  assert.equal(b.lickCycles, 2);
  assert.equal(b.cooldown, 2500);
});

test("a walking encounter at the bottom of the nose window survives the full seated height change", () => {
  const b = create();
  b.advance(1100 + 3 * 115);
  const cursor = inFront(b, 18);
  cursor.y += 12;
  observe(b, cursor);
  b.advance(400);
  const result = observe(b, cursor);
  assert.equal(result.screen.y - result.lickTip.screen.y, 24);
  assert.equal(b.lickRegion(result).withinReach, true);
  observe(b, { ...cursor, y: cursor.y + 4 });
  b.advance(2 * 755);
  assert.equal(b.state, "licking");
  assert.equal(b.lickCycles, 2);
});

test("a rapid pass cancels immediately, resumes the walk phase, and cannot trigger a lick", () => {
  const b = create();
  b.advance(1230);
  const x = b.x;
  const cursor = inFront(b);
  observe(b, cursor);
  b.advance(45);
  observe(b, { ...cursor, x: cursor.x + 90 });
  assert.equal(b.state, "walking");
  assert.equal(b.frameIndex, 1);
  assert.equal(b.elapsed, 130);
  assert.equal(b.x, x);
  b.advance(500);
  assert.equal(b.x, x + 32);
  assert.equal(b.cooldown, 0);
});

test("drift is measured from the first sample, and boundary jitter cannot reopen a cancelled hover", () => {
  const b = create();
  b.advance(300);
  const cursor = inFront(b, 17);
  observe(b, cursor);
  b.advance(100);
  observe(b, { ...cursor, x: cursor.x + 3 });
  assert.equal(b.state, "investigating");
  observe(b, { ...cursor, x: cursor.x + 5 });
  assert.equal(b.state, "idle");
  assert.equal(b.elapsed, 300);
  observe(b, cursor);
  assert.equal(b.state, "idle");
  assert.equal(b.eligible, false);
  observe(b, null);
  assert.equal(b.eligible, true);
  observe(b, cursor);
  assert.equal(b.hoverMs, 0);
  b.advance(399);
  observe(b, null);
  assert.equal(b.state, "idle");
  assert.equal(b.cooldown, 0);
});

test("a departure finishes all six frames with exact rest and cooldown boundaries", () => {
  const b = create();
  observe(b, inFront(b));
  b.advance(400);
  const x = b.x;
  observe(b, null);
  for (const [index, frame] of atlas.animations.lick.frames.entries()) {
    assert.equal(b.state, "licking");
    assert.equal(b.frameIndex, index);
    b.advance(frame.durationMs - 1);
    assert.equal(b.frameIndex, index);
    assert.equal(b.x, x);
    b.advance(1);
  }
  assert.equal(clocks.lick.duration, 755);
  assert.equal(b.state, "postLickIdle");
  assert.equal(b.lickCycles, 1);
  assert.equal(b.frameIndex, 0);
  assert.equal(b.cooldown, 2500);
  b.advance(1199);
  assert.equal(b.x, x);
  assert.equal(b.state, "postLickIdle");
  b.advance(1);
  assert.equal(b.state, "walking");
  assert.equal(b.cooldown, 1300);
  observe(b, null);
  b.advance(1299);
  observe(b, inFront(b));
  assert.equal(b.state, "walking");
  assert.equal(b.cooldown, 1);
  b.advance(1);
  observe(b, inFront(b));
  assert.equal(b.state, "investigating");
  b.advance(400);
  assert.equal(b.state, "licking");
  assert.equal(b.lickCycles, 0);
});

test("a stationary encounter stays latched across idle frames and cooldown in a narrow window", () => {
  const b = create(20, 20, 20);
  const cursor = inFront(b, 17);
  observe(b, cursor);
  b.advance(400);
  observe(b, { ...cursor, x: cursor.x + 5 });
  assert.equal(b.finishingLick, true);
  observe(b, cursor);
  b.advance(755 + 1200);
  for (let i = 0; i < 500; i++) {
    b.advance(16);
    observe(b, cursor);
    assert.equal(b.state, "idle");
    assert.equal(b.eligible, false);
  }
  assert.equal(b.cooldown, 0);
  observe(b, { ...cursor, x: cursor.x + 2 });
  assert.equal(b.eligible, false);
  observe(b, { ...cursor, x: cursor.x + 40 });
  assert.equal(b.eligible, true);
  observe(b, inFront(b));
  assert.equal(b.state, "investigating");
});

test("both edges allow an inward adjustment, clamp outward travel and preserve the turn", () => {
  for (const direction of [1, -1]) {
    for (const distance of [1, 18]) {
      const boundary = direction === 1 ? 164 : 6;
      const edge = create(direction === 1 ? 100 : 164, 6, 164);
      edge.advance(1100 + (direction === 1 ? 64 : 158) / 0.064);
      assert.equal(edge.state, "idle");
      assert.equal(edge.x, boundary);
      const cursor = inFront(edge, distance);
      observe(edge, cursor);
      edge.advance(400);
      const result = observe(edge, cursor);
      const error = Math.abs(result.screen.x - result.lickTip.screen.x);
      assert.equal(error, Math.max(0, distance - 3));
      assert.equal(edge.x, boundary + direction * Math.min(0, distance - 3));
      assert.equal(edge.lickRegion(result).withinReach, true);
      edge.advance(755);
      assert.equal(edge.state, "licking");
      assert.equal(edge.lickCycles, 1);
      observe(edge, null);
      edge.advance(755 + 1200);
      assert.equal(edge.facing, direction === 1 ? "left" : "right");
      assert.equal(edge.state, "walking");
    }
  }
});

test("a resize clamps the adjustment", () => {
  const resized = create();
  observe(resized, inFront(resized, 18));
  resized.advance(200);
  resized.setBounds(6, 103);
  resized.advance(200);
  assert.equal(resized.x, 103);
  assert.equal(resized.state, "licking");
});

test("repeated cycles, departure, cooldown and walking distance agree at 30–144 Hz", () => {
  for (const hz of [30, 60, 90, 120, 144]) {
    const b = create();
    const cursor = inFront(b);
    observe(b, cursor);
    let last = 0;
    for (let i = 1; i <= hz * 6; i++) {
      const now = i * 1000 / hz;
      b.advance(now - last);
      observe(b, now < 2000 ? cursor : null);
      if (now >= 400 && now < 2665) {
        const cycleTime = (now - 400) % 755;
        assert.equal(b.state, "licking");
        assert.equal(b.lickCycles, Math.floor((now - 400) / 755));
        assert.equal(b.frameIndex, clocks.lick.indexAt(cycleTime));
        assert.ok(Math.abs(b.x - 107) < 1e-7);
        assert.equal(b.cooldown, 0);
      } else if (now >= 2665) {
        assert.equal(b.state, now < 3865 ? "postLickIdle" : "walking");
        assert.ok(Math.abs(b.cooldown - Math.max(0, 5165 - now)) < 1e-7);
      }
      last = now;
    }
    assert.equal(b.lickCycles, 3);
    assert.equal(b.state, "walking");
    assert.equal(b.cooldown, 0);
    assert.ok(Math.abs(b.x - (107 + (6000 - 3865) * 0.064)) < 1e-6);
  }
});

function petPoint(b, x, y, size = 108) {
  const scale = size / 108;
  return { x: b.x + (b.facing === "right" ? x : 108 - x) * scale, y: b.y + y * scale };
}

function stroke(b, point, buttons = 0, size = 108) {
  return observe(b, point, size, buttons, masks.get(pose(b).frame));
}

function startPetting(b) {
  const start = petPoint(b, 44, 56);
  const end = petPoint(b, 53, 56);
  stroke(b, start);
  b.advance(60);
  stroke(b, end);
  b.advance(60);
  stroke(b, start);
  assert.equal(b.state, "petting");
  assert.equal(b.frameIndex, 0);
  return [start, end];
}

test("horizontal back strokes require a deliberate reversal and stop walking in either direction", () => {
  for (const facing of ["right", "left"]) {
    const b = create(facing === "right" ? 100 : 600);
    b.advance(1100);
    const start = petPoint(b, 40, 56);
    const end = petPoint(b, 50, 56);
    assert.equal(stroke(b, start).zone, "back");
    b.advance(40);
    stroke(b, end);
    assert.equal(b.state, "walking");
    assert.equal(b.stroke.reversals, 0);
    b.advance(40);
    stroke(b, start);
    assert.equal(b.state, "petting");
    assert.equal(b.animation, "petted");
    assert.equal(b.facing, facing);
    assert.equal(b.stroke.direction, facing === "right" ? "left" : "right");
    assert.equal(b.stroke.reversals, 1);
    assert.equal(b.stroke.distance, 20);
    const stopped = b.x;
    b.advance(250);
    assert.equal(b.x, stopped);
    assert.equal(b.frameIndex, 2);
  }
});

test("head scratches work on either axis with a smaller, scaled excursion", () => {
  for (const size of [54, 108, 216]) {
    for (const axis of ["x", "y"]) {
      const b = create();
      const start = petPoint(b, 72, 39, size);
      const end = { ...start, [axis]: start[axis] + 5 * size / 108 };
      assert.equal(stroke(b, start, 0, size).zone, "head");
      stroke(b, end, 0, size);
      assert.equal(b.state, "idle");
      stroke(b, start, 0, size);
      assert.equal(b.state, "petting");
      assert.equal(b.stroke.direction, axis === "x" ? "left" : "up");
    }
    const b = create();
    const start = petPoint(b, 44, 56, size);
    stroke(b, start, 0, size);
    stroke(b, petPoint(b, 51, 56, size), 0, size);
    stroke(b, start, 0, size);
    assert.equal(b.state, "idle");
    stroke(b, petPoint(b, 52, 56, size), 0, size);
    stroke(b, start, 0, size);
    assert.equal(b.state, "petting");
  }
});

test("a long hover can turn into a scratch and switch axes without restarting petting", () => {
  const b = create(100, 100, 100);
  const start = petPoint(b, 72, 40);
  stroke(b, start);
  b.advance(3500);
  assert.equal(b.state, "idle");
  stroke(b, { ...start, x: start.x + 6 });
  stroke(b, start);
  assert.equal(b.state, "petting");
  b.advance(500);
  stroke(b, { ...start, y: start.y + 6 });
  stroke(b, start);
  assert.equal(b.stroke.lastStrokeMs, 0);
  assert.equal(b.stroke.direction, "up");
  assert.equal(b.elapsed, 500);
  b.advance(365);
  assert.equal(b.state, "petting");
  assert.equal(b.frameIndex, 0);
});

test("a vertical back pass, a one-way sweep, and repeated jitter cannot trigger petting", () => {
  for (const path of [
    [[48, 51], [48, 63], [48, 51]],
    [[40, 61], [44, 57], [48, 55], [52, 55], [56, 55]],
    [[70, 42], [72, 42], [70, 42], [68, 42], [70, 42]],
    [[45, 56], [47, 56], [44, 56], [48, 56]],
  ]) {
    const b = create();
    for (let i = 0; i < 10; i++) {
      for (const [x, y] of path) {
        stroke(b, petPoint(b, x, y));
        b.advance(15);
        assert.equal(b.state, "idle");
      }
      stroke(b, null);
    }
  }
});

test("a stroke must reverse within 900 ms and cannot start on transparent or non-pettable pixels", () => {
  for (const delay of [900, 901]) {
    const b = create();
    const start = petPoint(b, 44, 56);
    stroke(b, start);
    b.advance(400);
    stroke(b, petPoint(b, 54, 56));
    b.advance(delay - 400);
    stroke(b, start);
    assert.equal(b.state, delay === 900 ? "petting" : "idle");
  }
  const b = create();
  for (const [x, y] of [[44, 56], [54, 56], [44, 56]]) {
    observe(b, petPoint(b, x, y));
  }
  assert.equal(b.state, "idle");
  for (const [x, y] of [[50, 78], [60, 78], [50, 78], [18, 90], [28, 90], [18, 90]]) {
    stroke(b, petPoint(b, x, y));
  }
  assert.equal(b.state, "idle");
});

test("clicking and held movement clear partial strokes and cannot initiate petting", () => {
  const b = create();
  const start = petPoint(b, 44, 56);
  const end = petPoint(b, 54, 56);
  stroke(b, start);
  stroke(b, end);
  stroke(b, end, 1);
  stroke(b, start, 1);
  stroke(b, end, 1);
  stroke(b, start, 1);
  stroke(b, start);
  assert.equal(b.state, "idle");
  assert.equal(b.stroke.reversals, 0);
  stroke(b, end);
  stroke(b, start);
  assert.equal(b.state, "petting");
  stroke(b, start, 1);
  assert.equal(b.finishingPet, true);
  b.advance(865);
  assert.equal(b.state, "postPetIdle");
});

test("a stationary pointer never generates strokes while idle or walking underneath it", () => {
  const b = create();
  const stationary = petPoint(b, 73, 41);
  for (let i = 0; i < 65; i++) {
    stroke(b, stationary);
    b.advance(16);
    assert.equal(b.state, "idle");
  }
  b.advance(60);
  const cursor = petPoint(b, 80, 52);
  const zones = new Set();
  for (let i = 0; i < 120; i++) {
    zones.add(stroke(b, cursor).zone);
    b.advance(16);
    assert.notEqual(b.state, "petting");
    assert.equal(b.stroke.reversals, 0);
  }
  assert.ok(zones.has("head") && zones.has("back"));
});

test("continuous strokes keep every original frame duration and never restart the cycle", () => {
  const b = create();
  const points = startPetting(b);
  const stopped = b.x;
  assert.equal(clocks.petted.loop, false);
  assert.equal(clocks.petted.duration, 865);
  for (let cycle = 0; cycle < 100; cycle++) {
    for (const [index, frame] of atlas.animations.petted.frames.entries()) {
      assert.equal(b.state, "petting");
      assert.equal(b.frameIndex, index);
      assert.equal(b.x, stopped);
      const elapsed = b.elapsed;
      stroke(b, points[(index + 1) % 2]);
      assert.equal(b.elapsed, elapsed);
      assert.equal(b.stroke.lastStrokeMs, 0);
      b.advance(frame.durationMs - 1);
      assert.equal(b.frameIndex, index);
      b.advance(1);
    }
  }
  assert.equal(b.elapsed, 0);
  assert.equal(b.stroke.reversals, 601);
  assert.equal(b.cooldown, 0);
});

test("a stationary cursor times out, finishes the current cycle, then rests exactly 1,200 ms", () => {
  const b = create();
  const [start, end] = startPetting(b);
  const x = b.x;
  b.advance(200);
  stroke(b, end);
  b.advance(665);
  assert.equal(b.frameIndex, 0);
  assert.equal(b.stroke.lastStrokeMs, 665);
  b.advance(135);
  stroke(b, end);
  assert.equal(b.finishingPet, false);
  b.advance(1);
  assert.equal(b.finishingPet, true);
  stroke(b, start);
  b.advance(728);
  assert.equal(b.state, "petting");
  assert.equal(b.frameIndex, 5);
  b.advance(1);
  assert.equal(b.state, "postPetIdle");
  assert.equal(b.animation, "idle");
  assert.equal(b.cooldown, 0);
  b.advance(1199);
  assert.equal(b.x, x);
  assert.equal(b.state, "postPetIdle");
  b.advance(1);
  assert.equal(b.state, "walking");
  b.advance(250);
  assert.equal(b.x, x + 16);
});

test("brief excursions preserve the stroke, but a sustained departure completes the last cycle", () => {
  const b = create();
  const [start, end] = startPetting(b);
  b.advance(150);
  const outside = petPoint(b, 50, 80);
  stroke(b, outside);
  b.advance(100);
  stroke(b, end);
  assert.equal(b.stroke.lastStrokeMs, 0);
  assert.equal(b.finishingPet, false);
  b.advance(100);
  stroke(b, outside);
  b.advance(160);
  assert.equal(b.finishingPet, true);
  stroke(b, start);
  b.advance(354);
  assert.equal(b.state, "petting");
  b.advance(1);
  assert.equal(b.state, "postPetIdle");
  const left = create();
  startPetting(left);
  left.advance(725);
  stroke(left, null);
  left.advance(140);
  assert.equal(left.state, "postPetIdle");
});

test("the original walking back remains strokeable after sitting without changing live hit detection", () => {
  const b = create();
  b.advance(1100);
  const start = petPoint(b, 28, 56);
  const end = petPoint(b, 37, 56);
  stroke(b, start);
  stroke(b, end);
  stroke(b, start);
  assert.equal(b.state, "petting");
  for (let i = 0; i < 12; i++) {
    b.advance(150);
    const result = stroke(b, i % 2 ? start : end);
    if (i === 0) {
      assert.equal(result.zones.includes("back"), false);
      assert.equal(b.pettingZone(pose(b), result), "back");
    }
    assert.equal(b.stroke.lastStrokeMs, 0);
    assert.equal(b.state, "petting");
  }
});

test("a walking back stroke can cross the seated head without changing its axis", () => {
  const b = create();
  b.advance(1100);
  const start = petPoint(b, 50, 50);
  const end = petPoint(b, 60, 50);
  stroke(b, start);
  stroke(b, end);
  stroke(b, start);
  assert.equal(b.state, "petting");
  const result = stroke(b, end);
  assert.equal(result.zone, "head");
  assert.equal(b.pettingZone(pose(b), result), "back");
  assert.equal(b.stroke.reversals, 2);
});

test("a confirmed scratch supersedes an investigation, and petting prevents licking", () => {
  const b = create();
  const nose = inFront(b, 0);
  stroke(b, { ...nose, x: nose.x - 5 });
  stroke(b, nose);
  assert.equal(b.state, "investigating");
  b.advance(100);
  stroke(b, { ...nose, x: nose.x - 3 });
  assert.equal(b.state, "petting");
  assert.equal(b.hoverMs, 0);
  assert.equal(b.eligible, false);
  stroke(b, inFront(b));
  b.advance(400);
  assert.equal(b.state, "petting");
  assert.equal(b.animation, "petted");
});

test("active licking finishes before petting and its cooldown does not block a new stroke", () => {
  const b = create();
  const cursor = inFront(b);
  stroke(b, cursor);
  b.advance(400);
  const start = petPoint(b, 44, 56);
  const end = petPoint(b, 54, 56);
  for (const point of [start, end, start]) stroke(b, point);
  assert.equal(b.state, "licking");
  assert.equal(b.finishingLick, true);
  assert.equal(b.stroke.reversals, 0);
  b.advance(755 + 1200);
  assert.equal(b.state, "walking");
  assert.equal(b.cooldown, 1300);
  startPetting(b);
  assert.equal(b.cooldown, 1180);
  b.advance(865);
  assert.equal(b.state, "postPetIdle");
  assert.equal(b.cooldown, 315);
});

test("stroke timing and full-cycle completion agree from 30 to 144 Hz", () => {
  for (const hz of [30, 60, 90, 120, 144]) {
    const b = create();
    const points = startPetting(b);
    let last = 0;
    let next = 200;
    let index = 1;
    for (let i = 1; i <= hz * 5; i++) {
      const now = i * 1000 / hz;
      if (now >= next && next <= 2000) {
        b.advance(next - last);
        stroke(b, points[index++ % 2]);
        last = next;
        next += 200;
      }
      b.advance(now - last);
      last = now;
      if (now < 3460) {
        assert.equal(b.state, "petting");
        assert.equal(b.frameIndex, clocks.petted.indexAt(now % 865));
        assert.equal(b.x, 100);
      } else if (now < 4660) {
        assert.equal(b.state, "postPetIdle");
      } else {
        assert.equal(b.state, "walking");
      }
    }
    assert.ok(Math.abs(b.x - (100 + 340 * 0.064)) < 1e-7);
  }
});

function press(b, x = 55, y = 53, size = 108, alpha = opaque) {
  const current = pose(b, size);
  const point = petPoint(b, x, y, size);
  const result = browser.queryAnatomy(point, current, alpha, interactions, origin);
  return { result, accepted: b.beginGrab(current, result) };
}

function lift(b, height, x = 250) {
  b.setSurface(origin, 108, 900);
  assert.equal(press(b).accepted, true);
  b.moveGrab({ x: origin.x + x + 50.75, y: origin.y + 900 - height + 33.25 });
  b.advance(870);
  assert.equal(b.state, "held");
  assert.equal(b.x, x);
  assert.equal(b.y, 900 - height);
}

test("only opaque presses start a pending grab and a click preserves the walking phase", () => {
  const b = create();
  b.advance(1200);
  const mask = new Uint8Array(216 * 216);
  mask[106 * 216 + 110] = 63;
  assert.equal(press(b, 55, 53, 108, mask).accepted, false);
  assert.equal(b.grab, null);
  mask[106 * 216 + 110] = 64;
  const { accepted, result } = press(b, 55, 53, 108, mask);
  assert.equal(accepted, true);
  assert.equal(b.pendingGrab, true);
  assert.equal(b.grab.contact.x, result.sprite.x);
  assert.equal(b.grab.contact.y, result.sprite.y);
  assert.equal(b.grab.start.x, result.screen.x);
  const x = b.x;
  const phase = b.elapsed;
  b.moveGrab({ x: result.screen.x + 3, y: result.screen.y - 3 });
  b.advance(500);
  assert.equal(b.pendingGrab, true);
  assert.equal(b.x, x);
  assert.equal(b.elapsed, phase);
  b.releaseGrab();
  assert.equal(b.grab, null);
  assert.equal(b.state, "walking");
  b.advance(250);
  assert.equal(b.x, x + 16);
});

test("five pixels activates a drag from any anatomical zone without snapping to the anchor", () => {
  for (const [zone, x, y] of [
    ["head", 74, 40], ["back", 50, 54], ["body", 60, 75], ["tail", 28, 88], ["paws", 75, 93],
  ]) {
    const b = create();
    const { result, accepted } = press(b, x, y);
    assert.equal(result.zone, zone);
    assert.equal(accepted, true);
    b.moveGrab({ x: result.screen.x + 3, y: result.screen.y - 4 });
    assert.equal(b.state, "held");
    assert.equal(b.pendingGrab, false);
    assert.equal(b.grab.distance, 5);
    assert.equal(b.frameIndex, 0);
    assert.equal(b.x, 103);
    assert.equal(b.y, 4.5);
    b.moveGrab({ x: result.screen.x, y: result.screen.y });
    assert.equal(b.state, "held");
  }
});

test("the held loop follows all six frame anchors at multiple scales in either direction", () => {
  for (const size of [54, 108, 216]) {
    for (const facing of ["right", "left"]) {
      const b = create(facing === "left" ? 600 : 100);
      if (facing === "left") b.advance(1100);
      b.setSurface(origin, size, 800);
      const { accepted } = press(b, 73.25, 39.5, size);
      assert.equal(accepted, true);
      const cursor = { x: origin.x + 310, y: origin.y + 290 };
      b.moveGrab(cursor);
      b.advance(870);
      assert.equal(clocks.held.duration, 870);
      for (let i = 0; i < 12; i++) {
        assert.equal(b.frameIndex, i % 6);
        assert.equal(b.facing, facing);
        const anchor = browser.anchorPosition(interactions.animations.held[i % 6].grab, pose(b, size), origin);
        assert.equal(anchor.screen.x, cursor.x);
        assert.equal(anchor.screen.y, cursor.y);
        b.advance(145);
      }
    }
  }
});

test("expanding and moving the overlay preserves the grab in screen space and clamps both axes", () => {
  const b = create();
  const { result } = press(b, 50, 53);
  b.moveGrab({ x: result.screen.x, y: result.screen.y - 5 });
  const originalTop = b.y + origin.y;
  b.setSurface({ x: origin.x, y: origin.y - 700 }, 108, 708.5);
  assert.equal(b.y + origin.y - 700, originalTop);
  b.moveGrab({ x: origin.x + 200, y: origin.y - 400 });
  b.advance(180);
  assert.ok(b.y < 700);
  const moved = { x: -460, y: -180 };
  b.setBounds(6, 920);
  b.setSurface(moved, 108, 950, 949);
  b.moveGrab({ x: moved.x + 300, y: moved.y + 500 });
  const tip = browser.anchorPosition(interactions.animations.held[b.frameIndex].grab, pose(b), moved);
  assert.equal(tip.screen.x, moved.x + 300);
  assert.equal(tip.screen.y, moved.y + 500);
  b.moveGrab({ x: moved.x - 10, y: moved.y - 10 });
  assert.equal(b.x, 6);
  assert.equal(b.y, 0);
  b.moveGrab({ x: moved.x + 1500, y: moved.y + 1200 });
  assert.equal(b.x, 920);
  assert.equal(b.y, 949);
  b.releaseGrab();
  b.advance(100);
  assert.equal(b.state, "postLandingIdle");
  assert.equal(b.y, 950);
  b.advance(1200);
  assert.equal(b.facing, "left");
});

test("release starts from rest, accelerates to terminal speed and keeps the horizontal position", () => {
  const b = create();
  lift(b, 850);
  b.releaseGrab();
  assert.equal(b.state, "falling");
  assert.equal(b.velocity, 0);
  assert.equal(b.grab, null);
  b.advance(100);
  assert.equal(b.velocity, 140);
  assert.equal(b.y, 57);
  b.advance(400);
  assert.equal(b.velocity, 700);
  assert.equal(b.y, 225);
  b.advance(300);
  assert.equal(b.velocity, 900);
  assert.ok(Math.abs(b.y - (50 + 900 * 0.8 - 900 ** 2 / 2800)) < 1e-7);
  assert.equal(b.x, 250);
  assert.equal(b.canPet, false);
  assert.equal(b.eligible, false);
  assert.equal(press(b).accepted, false);
});

test("floor contact is exact at every drop height and carries unused time into landing idle", () => {
  for (const height of [0, 1, 40, 250, 800]) {
    const b = create();
    lift(b, height);
    b.releaseGrab();
    const duration = height <= 900 ** 2 / 2800
      ? Math.sqrt(2 * height / 1400) * 1000
      : (900 / 1400 + (height - 900 ** 2 / 2800) / 900) * 1000;
    if (height > 0) {
      b.advance(duration - 1);
      assert.equal(b.state, "falling");
      assert.ok(b.y < 900);
      b.advance(1);
    }
    assert.equal(b.state, "postLandingIdle");
    assert.equal(b.velocity, 0);
    assert.equal(b.y, 900);
    assert.equal(b.x, 250);
    assert.equal(b.animation, "idle");
    assert.equal(b.canPet, false);
    assert.equal(b.eligible, false);
    b.advance(1199);
    assert.equal(b.state, "postLandingIdle");
    b.advance(1);
    assert.equal(b.state, "walking");
    assert.equal(b.eligible, true);
    assert.equal(b.canPet, true);
  }
  const b = create();
  lift(b, 700);
  b.releaseGrab();
  b.advance(3000);
  assert.equal(b.y, 900);
  assert.equal(b.state, "walking");
  const flight = (900 / 1400 + (700 - 900 ** 2 / 2800) / 900) * 1000;
  assert.ok(Math.abs(b.x - (250 + (1800 - flight) * 0.064)) < 1e-7);
});

test("a resize during a fall keeps the remaining lift and velocity until the new floor is reached", () => {
  const b = create();
  lift(b, 400);
  b.releaseGrab();
  b.advance(200);
  const moved = { x: -40, y: 850 };
  b.setSurface(moved, 108, 700, 700, 6, 190);
  assert.equal(b.x + moved.x, 250 + origin.x);
  assert.equal(b.y, 328);
  assert.equal(b.velocity, 280);
  b.setSurface(moved, 108, 150);
  assert.equal(b.state, "postLandingIdle");
  assert.equal(b.y, 150);
  assert.equal(b.velocity, 0);
});

test("a press cancels investigation and partial strokes, and dragging takes priority over licking or petting", () => {
  const b = create();
  observe(b, inFront(b));
  b.advance(200);
  assert.equal(press(b).accepted, true);
  assert.equal(b.hoverMs, 0);
  assert.equal(b.state, "idle");
  b.releaseGrab();
  stroke(b, petPoint(b, 44, 56));
  stroke(b, petPoint(b, 54, 56));
  assert.equal(press(b).accepted, true);
  b.releaseGrab();
  stroke(b, petPoint(b, 44, 56));
  assert.equal(b.state, "idle");
  for (const action of ["licking", "petting"]) {
    const active = create();
    active.setSurface(origin, 108, 900);
    if (action === "licking") {
      observe(active, inFront(active));
      active.advance(400);
    } else {
      startPetting(active);
    }
    const { result } = press(active);
    active.advance(50);
    assert.equal(active.state, action);
    assert.equal(active.cooldown, 0);
    active.moveGrab({ ...result.screen, y: result.screen.y - 200 });
    assert.equal(active.state, "held");
    assert.equal(active.cooldown, action === "licking" ? 2500 : 0);
    assert.equal(active.stroke.lastStrokeMs, null);
    active.advance(300);
    active.releaseGrab();
    assert.equal(active.cooldown, action === "licking" ? 2200 : 0);
    active.advance(1900);
    assert.equal(active.state, "walking");
    assert.equal(active.cooldown, action === "licking" ? 300 : 0);
    assert.equal(active.canPet, true);
  }
});

test("a click during petting cannot leave a stationary session running indefinitely", () => {
  const b = create();
  startPetting(b);
  b.advance(100);
  press(b);
  b.releaseGrab();
  b.advance(765);
  assert.equal(b.state, "postPetIdle");
});

test("a fall and its landing pause agree at 30–144 Hz", () => {
  const landMs = (900 / 1400 + (700 - 900 ** 2 / 2800) / 900) * 1000;
  for (const hz of [30, 60, 90, 120, 144]) {
    const b = create();
    lift(b, 700);
    b.releaseGrab();
    let last = 0;
    for (let i = 1; i <= 3 * hz; i++) {
      const now = i * 1000 / hz;
      b.advance(now - last);
      last = now;
      const t = now / 1000;
      const distance = t < 900 / 1400 ? 700 * t * t : 900 * t - 900 ** 2 / 2800;
      assert.ok(Math.abs(b.y - Math.min(900, 200 + distance)) < 1e-6);
      assert.equal(b.state, now < landMs ? "falling" : now < landMs + 1200 ? "postLandingIdle" : "walking");
      assert.ok(Math.abs(b.x - (250 + Math.max(0, now - landMs - 1200) * 0.064)) < 1e-6);
    }
  }
});

function quickClick(b, x = 30, y = 88, duration = 100) {
  const { accepted } = press(b, x, y);
  assert.equal(accepted, true);
  b.advance(duration);
  b.releaseGrab(true);
}

test("a completed press qualifies through 300 ms, but a longer hold or a forced release does not", () => {
  for (const duration of [0, 299, 300, 301, 1200]) {
    const b = create();
    const { result } = press(b);
    b.advance(duration);
    b.moveGrab({ x: result.screen.x + 3, y: result.screen.y + 3 });
    assert.equal(b.canQuickClick, duration <= 300);
    b.releaseGrab(true);
    assert.equal(b.state, duration <= 300 ? "running" : "idle");
    assert.equal(b.lastGesture, duration <= 300 ? "quick click" : "long hold");
    assert.equal(b.x, 100);
    assert.equal(b.grab, null);
  }
  const b = create();
  press(b);
  b.advance(100);
  b.releaseGrab();
  assert.equal(b.lastGesture, "cancelled");
  assert.equal(b.state, "idle");
  b.releaseGrab(true);
  assert.equal(b.state, "idle");
});

test("a drag remains a drag after returning to its press position, even inside the quick-click window", () => {
  const b = create();
  const { result } = press(b);
  b.moveGrab({ x: result.screen.x + 3, y: result.screen.y - 4 });
  assert.equal(b.state, "held");
  b.advance(40);
  b.moveGrab(result.screen);
  b.releaseGrab(true);
  assert.equal(b.lastGesture, "drag");
  assert.ok(["falling", "postLandingIdle"].includes(b.state));
  assert.equal(b.runRemainingMs, 0);
});

test("clicks run away from the press in screen space, with the current facing near the grab reference", () => {
  for (const facing of ["right", "left"]) {
    for (const [offset, expected] of [[-15, "right"], [-4, facing], [0, facing], [4, facing], [15, "left"]]) {
      const b = create(facing === "right" ? 300 : 600);
      b.advance(1100);
      if (facing === "left") b.advance(300 / 0.064);
      const current = pose(b);
      const anchor = browser.queryAnatomy(null, current, opaque, interactions, origin).grab.rendered;
      const point = { x: anchor.x + offset, y: anchor.y };
      const result = browser.queryAnatomy(point, current, opaque, interactions, origin);
      assert.equal(b.beginGrab(current, result), true);
      b.advance(80);
      b.releaseGrab(true);
      assert.equal(b.facing, expected);
      assert.equal(b.state, "running");
      assert.equal(b.frameIndex, 0);
      assert.equal(b.animation, "run");
      assert.equal(b.runRemainingMs, 1500);
      assert.equal(b.movementSpeed, 192);
      b.advance(250);
      assert.equal(b.x, 300 + (expected === "right" ? 48 : -48));
      assert.equal(b.y, 8.5);
    }
  }
});

test("the original 462 ms run loop plays at full speed, then idles for exactly 1,200 ms", () => {
  const b = create();
  quickClick(b);
  assert.equal(clocks.run.duration, 462);
  assert.equal(clocks.run.loop, true);
  for (let cycle = 0; cycle < 3; cycle++) {
    for (const [index, frame] of atlas.animations.run.frames.entries()) {
      assert.equal(b.state, "running");
      assert.equal(b.frameIndex, index);
      b.advance(frame.durationMs - 1);
      assert.equal(b.frameIndex, index);
      b.advance(1);
    }
  }
  b.advance(113);
  assert.equal(b.runRemainingMs, 1);
  assert.equal(b.state, "running");
  b.advance(1);
  assert.equal(b.state, "postRunIdle");
  assert.equal(b.animation, "idle");
  assert.equal(b.frameIndex, 0);
  assert.equal(b.movementSpeed, 0);
  assert.equal(b.facing, "right");
  assert.ok(Math.abs(b.x - 388) < 1e-7);
  b.advance(1199);
  assert.equal(b.state, "postRunIdle");
  b.advance(1);
  assert.equal(b.state, "walking");
  assert.equal(b.movementSpeed, 64);
  b.advance(250);
  assert.ok(Math.abs(b.x - 404) < 1e-7);
});

test("a run reflects at both edges without an idle pause or frame reset", () => {
  const b = create(100, 100, 196);
  quickClick(b);
  b.advance(500);
  assert.equal(b.state, "running");
  assert.equal(b.x, 196);
  assert.equal(b.facing, "left");
  assert.equal(b.frameIndex, 0);
  b.advance(500);
  assert.equal(b.x, 100);
  assert.equal(b.facing, "right");
  assert.equal(b.frameIndex, 0);
  b.advance(500);
  assert.equal(b.x, 196);
  assert.equal(b.facing, "left");
  assert.equal(b.state, "postRunIdle");
  b.advance(1200);
  assert.equal(b.state, "walking");
  assert.equal(b.facing, "left");
  const outward = create(196, 100, 196);
  quickClick(outward);
  assert.equal(outward.facing, "left");
  outward.advance(125);
  assert.equal(outward.x, 172);
  assert.equal(outward.frameIndex, 1);
});

test("a single large interval handles multiple turns, narrow bounds and the return to pacing", () => {
  const narrow = create(10, 10, 17);
  quickClick(narrow);
  narrow.advance(1500);
  assert.equal(narrow.x, 16);
  assert.equal(narrow.facing, "left");
  assert.equal(narrow.state, "postRunIdle");
  const fixed = create(10, 10, 10);
  quickClick(fixed);
  fixed.advance(10000);
  assert.equal(fixed.x, 10);
  assert.equal(fixed.state, "idle");
  const open = create();
  quickClick(open);
  open.advance(3000);
  assert.equal(open.state, "walking");
  assert.ok(Math.abs(open.x - 407.2) < 1e-7);
});

test("another click during a run preserves its direction and deadline, including across expiry", () => {
  const b = create();
  quickClick(b);
  b.advance(350);
  const x = b.x;
  quickClick(b, 82, 60, 100);
  assert.equal(b.state, "running");
  assert.equal(b.runRemainingMs, 1050);
  assert.equal(b.frameIndex, 5);
  assert.equal(b.facing, "right");
  assert.equal(b.x, x);
  b.advance(1000);
  quickClick(b, 82, 60, 80);
  assert.equal(b.state, "postRunIdle");
  assert.equal(b.runRemainingMs, 0);
  quickClick(b, 82, 60);
  assert.equal(b.state, "running");
  assert.equal(b.facing, "left");
  assert.equal(b.runRemainingMs, 1500);
});

test("running suppresses licking and petting but a drag can pick Miso up mid-run", () => {
  const b = create();
  quickClick(b);
  b.advance(250);
  assert.equal(b.eligible, false);
  assert.equal(b.canPet, false);
  observe(b, inFront(b));
  for (const x of [40, 50, 40]) stroke(b, petPoint(b, x, 55));
  assert.equal(b.state, "running");
  assert.equal(b.stroke.reversals, 0);
  const { result, accepted } = press(b, 75, 60);
  assert.equal(accepted, true);
  b.advance(50);
  b.moveGrab({ ...result.screen, y: result.screen.y - 100 });
  assert.equal(b.state, "held");
  assert.equal(b.facing, "right");
  assert.equal(b.runRemainingMs, 0);
  b.releaseGrab(true);
  assert.equal(b.state, "falling");
  assert.equal(b.lastGesture, "drag");
  b.advance(250);
  assert.equal(b.state, "postLandingIdle");
  quickClick(b, 75, 60);
  assert.equal(b.state, "running");
});

test("quick clicks interrupt investigation, licking and petting while preserving cooldowns", () => {
  const b = create();
  observe(b, inFront(b));
  b.advance(150);
  quickClick(b);
  assert.equal(b.state, "running");
  assert.equal(b.hoverMs, 0);
  assert.equal(b.cooldown, 0);

  const licking = create();
  observe(licking, inFront(licking));
  licking.advance(400 + 100);
  quickClick(licking);
  assert.equal(licking.state, "running");
  assert.equal(licking.cooldown, 2500);
  licking.advance(1500);
  assert.equal(licking.cooldown, 1000);
  quickClick(licking, 75, 60, 50);
  assert.equal(licking.state, "running");
  assert.equal(licking.cooldown, 950);
  licking.advance(950);
  assert.equal(licking.cooldown, 0);

  const petting = create();
  startPetting(petting);
  quickClick(petting, 80, 40);
  assert.equal(petting.state, "running");
  assert.equal(petting.stroke.lastStrokeMs, null);
  assert.equal(petting.cooldown, 0);
  assert.equal(petting.finishingPet, false);
});

test("run position, turns, frame timing and resumption agree from 30 to 144 Hz", () => {
  for (const hz of [30, 60, 90, 120, 144]) {
    const b = create(100, 100, 196);
    quickClick(b);
    let last = 0;
    for (let i = 1; i <= 3 * hz; i++) {
      const now = i * 1000 / hz;
      b.advance(now - last);
      last = now;
      const runTime = Math.min(now, 1500);
      const phase = runTime % 1000;
      const expected = 100 + 0.192 * Math.min(phase, 1000 - phase) - Math.max(0, now - 2700) * 0.064;
      assert.ok(Math.abs(b.x - expected) < 1e-6);
      assert.equal(b.facing, phase < 500 ? "right" : "left", `${hz} Hz at ${now} ms`);
      if (now < 1500) {
        assert.equal(b.state, "running");
        assert.equal(b.frameIndex, clocks.run.indexAt(now));
      } else {
        assert.equal(b.state, now < 2700 ? "postRunIdle" : "walking");
      }
    }
  }
});

test("an external button interrupts a pending investigation and cannot sustain autonomous activity", () => {
  const b = create();
  const cursor = inFront(b);
  observe(b, cursor);
  b.advance(350);
  observe(b, cursor, 108, 1);
  assert.equal(b.state, "idle");
  assert.equal(b.hoverMs, 0);
  b.advance(200);
  assert.equal(b.cooldown, 0);
  observe(b, null);
  const next = inFront(b);
  observe(b, next);
  b.advance(400);
  observe(b, next, 108, 1);
  assert.equal(b.finishingLick, true);
  b.advance(755);
  assert.equal(b.state, "postLickIdle");
  assert.equal(b.cooldown, 2500);
});

test("licking, petting, pickup, landing and running hand off without losing the remaining cooldown", () => {
  const b = create(300, 6, 1600);
  b.setSurface(origin, 108, 800);
  const cursor = inFront(b);
  observe(b, cursor);
  b.advance(400 + 755 * 20);
  assert.equal(b.lickCycles, 20);
  observe(b, null);
  b.advance(755 + 1200);
  assert.equal(b.state, "walking");
  assert.equal(b.cooldown, 1300);
  startPetting(b);
  assert.equal(b.cooldown, 1180);
  b.advance(150);
  const { result } = press(b);
  b.moveGrab({ x: result.screen.x, y: result.screen.y - 300 });
  assert.equal(b.state, "held");
  assert.equal(b.cooldown, 1030);
  assert.equal(b.stroke.zone, null);
  assert.equal(b.finishingPet, false);
  b.advance(200);
  b.releaseGrab(true);
  assert.equal(b.state, "falling");
  b.advance(700);
  assert.equal(b.state, "postLandingIdle");
  assert.equal(b.cooldown, 130);
  quickClick(b);
  assert.equal(b.state, "running");
  assert.equal(b.cooldown, 30);
  b.advance(2700);
  assert.equal(b.state, "walking");
  assert.equal(b.y, b.floorTop);
  assert.equal(b.velocity, 0);
  assert.equal(b.cooldown, 0);
  assert.equal(b.eligible, true);
  assert.equal(b.canPet, true);
});

test("grabs and clicks can repeatedly interrupt each other without leaking a prior session", () => {
  const b = create(200, 6, 1000);
  b.setSurface(origin, 108, 700);
  for (let i = 0; i < 20; i++) {
    quickClick(b, i % 2 ? 30 : 75, 60, 50);
    b.advance(50);
    const { result } = press(b);
    b.moveGrab({ x: result.screen.x, y: result.screen.y - 100 });
    assert.equal(b.state, "held");
    b.advance(180);
    b.releaseGrab(true);
    b.advance(600);
    assert.equal(b.state, "postLandingIdle");
    assert.equal(b.grab, null);
    assert.equal(b.runRemainingMs, 0);
    assert.equal(b.velocity, 0);
    assert.equal(b.y, b.floorTop);
  }
  b.advance(1200);
  assert.equal(b.state, "walking");
  assert.ok(b.x >= 6 && b.x <= 1000);
  assert.equal(b.canPet, true);
});
