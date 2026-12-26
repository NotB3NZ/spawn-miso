const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const atlas = require("../assets/miso-original-sprites.json");
const interactions = require("../assets/miso-interactions.json");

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

function create(x = 100, left = 6, right = 600) {
  const behavior = new MisoBehavior(clocks, interactions, x, masks);
  behavior.setBounds(left, right);
  return behavior;
}

function pose(b, size = 108) {
  return {
    animation: b.animation, frameIndex: b.frameIndex, facing: b.facing,
    frame: atlas.animations[b.animation].frames[b.frameIndex],
    left: b.x, top: 8.5, width: size, height: size,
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
  return { x: b.x + (b.facing === "right" ? x : 108 - x) * scale, y: 8.5 + y * scale };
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
