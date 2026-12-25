const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const atlas = require("../assets/miso-original-sprites.json");
const interactions = require("../assets/miso-interactions.json");

const browser = vm.createContext({});
for (const script of ["hit-test", "anatomy", "inspection", "behavior"]) {
  vm.runInContext(readFileSync(join(__dirname, "../dist", script + ".js"), "utf8"), browser);
}
const MisoBehavior = vm.runInContext("MisoBehavior", browser);
const clocks = Object.fromEntries(Object.entries(atlas.animations).map(([name, animation]) =>
  [name, browser.createFrameClock(animation)]
));
const transparent = new Uint8Array(216 * 216);
const origin = { x: -200, y: 650 };

function create(x = 100, left = 6, right = 600) {
  const behavior = new MisoBehavior(clocks, interactions, x);
  behavior.setBounds(left, right);
  return behavior;
}

function pose(b) {
  return {
    animation: b.animation, frameIndex: b.frameIndex, facing: b.facing,
    frame: atlas.animations[b.animation].frames[b.frameIndex],
    left: b.x, top: 8.5, width: 108, height: 108,
  };
}

function observe(b, cursor) {
  const current = pose(b);
  const result = browser.queryAnatomy(cursor, current, transparent, interactions, origin);
  b.observe(current, result);
  return result;
}

function inFront(b, distance = 10) {
  const { nose } = browser.queryAnatomy(null, pose(b), transparent, interactions, origin);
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
  observe(b, { x: cursor.x + 2.4, y: cursor.y + 3.2 });
  assert.equal(b.hoverMs, 399);
  b.advance(1);
  assert.equal(b.state, "licking");
  assert.equal(b.frameIndex, 0);
  assert.ok(b.x > 100 && b.x <= 108);
  b.advance(345);
  assert.equal(b.frameIndex, 3);
  const tip = browser.anchorPosition(interactions.animations.lick[3].tongue, pose(b), origin);
  assert.equal(tip.rendered.x, cursor.x);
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
    assert.ok(Math.abs(b.x - stopped) <= 8);
    const aimed = b.x;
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

test("all six lick frames play once, even after the pointer leaves, with exact rest and cooldown boundaries", () => {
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
});

test("a stationary encounter stays latched across idle frames and cooldown in a narrow window", () => {
  const b = create(20, 20, 20);
  const cursor = inFront(b, 17);
  observe(b, cursor);
  b.advance(400 + 755 + 1200);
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

test("a lick at the edge preserves the turn and a resize clamps the adjustment", () => {
  const edge = create(100, 6, 164);
  edge.advance(2100);
  assert.equal(edge.state, "idle");
  observe(edge, inFront(edge, 1));
  edge.advance(400 + 755 + 1200);
  assert.equal(edge.x, 164);
  assert.equal(edge.facing, "left");
  assert.equal(edge.state, "walking");
  const resized = create();
  observe(resized, inFront(resized, 18));
  resized.advance(200);
  resized.setBounds(6, 103);
  resized.advance(200);
  assert.equal(resized.x, 103);
  assert.equal(resized.state, "licking");
});

test("elapsed time and walking distance agree at 30–144 Hz with no extra lick cycles", () => {
  for (const hz of [30, 60, 90, 120, 144]) {
    const b = create();
    const cursor = inFront(b);
    observe(b, cursor);
    let last = 0;
    let cycles = 0;
    const frames = new Set();
    for (let i = 1; i <= hz * 4; i++) {
      const now = i * 1000 / hz;
      const before = b.state;
      b.advance(now - last);
      observe(b, cursor);
      if (before !== "licking" && b.state === "licking") cycles++;
      if (b.state === "licking") frames.add(b.frameIndex);
      last = now;
    }
    assert.equal(cycles, 1);
    assert.deepEqual([...frames], [0, 1, 2, 3, 4, 5]);
    assert.equal(b.state, "walking");
    assert.equal(b.cooldown, 0);
    assert.ok(Math.abs(b.x - (107 + (4000 - 2355) * 0.064)) < 1e-6);
  }
});
