const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const atlas = require("../assets/miso-original-sprites.json");
const annotations = require("../assets/miso-interactions.json");

const browser = vm.createContext({});
for (const script of ["hit-test", "anatomy", "inspection"]) {
  vm.runInContext(readFileSync(join(__dirname, "../dist", script + ".js"), "utf8"), browser);
}
const { validateInteractions, queryAnatomy, createFrameClock } = browser;
const data = validateInteractions(annotations, atlas);
const opaque = new Uint8Array(216 * 216).fill(255);
const transparent = new Uint8Array(216 * 216);
const origin = { x: -235, y: 710 };

function pose(animation = "idle", frameIndex = 0, facing = "right", size = 108) {
  return {
    animation, frameIndex, facing, frame: atlas.animations[animation].frames[frameIndex],
    left: 20.25, top: 8.5, width: size, height: size,
  };
}

function atPixel(p, x, y, mask = opaque) {
  const column = p.facing === "left" ? 215 - x : x;
  const cursor = { x: p.left + (column + 0.5) * p.width / 216, y: p.top + (y + 0.5) * p.height / 216 };
  return queryAnatomy(cursor, p, mask, data, origin);
}

test("all 36 poses provide frame-specific nose and grab anchors in both directions", () => {
  assert.ok(data);
  let count = 0;
  for (const [name, animation] of Object.entries(atlas.animations)) {
    for (const index of animation.frames.keys()) {
      const frame = data.animations[name][index];
      const right = pose(name, index);
      const left = pose(name, index, "left");
      for (const [key, zone] of [["nose", "head"], ["grab", "back"]]) {
        const [x, y] = frame[key];
        const r = atPixel(right, x, y);
        const l = atPixel(left, x, y);
        assert.equal(r.zone, zone);
        assert.equal(l.zone, zone);
        assert.equal(l.animation, name);
        assert.equal(l.frameIndex, index);
        assert.equal(l.facing, "left");
        assert.equal(r[key].source.x, x);
        assert.equal(r[key].source.y, y);
        assert.equal(r[key].rendered.x + l[key].rendered.x, 2 * right.left + right.width);
        assert.equal(r[key].rendered.y, l[key].rendered.y);
        assert.equal(r[key].screen.x, origin.x + r.rendered.x);
        assert.equal(l[key].screen.y, origin.y + l.rendered.y);
        assert.equal(l.screen.x, origin.x + l.rendered.x);
        assert.equal(l.source.x, x);
        assert.equal(l.sprite.y, y);
      }
      count++;
    }
  }
  assert.equal(count, 36);
  assert.notDeepEqual(data.animations.petted[0].nose, data.animations.petted[3].nose);
});

test("zone priority, overlaps, and the opaque body fallback are deterministic", () => {
  for (const facing of ["left", "right"]) {
    const p = pose("idle", 0, facing);
    for (const [x, y, expected] of [
      [160, 82, ["head"]], [110, 105, ["back", "body"]], [91, 151, ["body"]],
      [150, 184, ["paws", "body"]], [48, 170, ["tail"]], [0, 0, ["body"]],
    ]) {
      const result = atPixel(p, x, y);
      assert.equal(result.zone, expected[0]);
      assert.deepEqual([...result.zones], expected);
    }
  }
});

test("proximity scales and mirrors independently of alpha, even beyond the canvas", () => {
  for (const size of [54, 108, 216, 432]) {
    for (const facing of ["left", "right"]) {
      const p = pose("walk", 0, facing, size);
      const { nose, reach, tolerance } = queryAnatomy(null, p, transparent, data, origin);
      const forward = facing === "left" ? -1 : 1;
      const query = (dx, dy) => queryAnatomy({
        x: nose.rendered.x + forward * dx, y: nose.rendered.y + dy,
      }, p, transparent, data, origin);
      assert.equal(reach, 18 * size / 108);
      assert.equal(tolerance, 12 * size / 108);
      const near = query(reach, 0);
      assert.equal(near.noseProximity, true);
      assert.equal(near.distanceToNose, reach);
      assert.equal(near.source, null);
      assert.ok(near.sprite.x > 215);
      assert.equal(near.hit, false);
      assert.equal(near.zone, null);
      assert.equal(near.zones.length, 0);
      assert.equal(query(0, -tolerance).noseProximity, true);
      assert.equal(query(reach + 0.01, 0).noseProximity, false);
      assert.equal(query(-0.01, 0).noseProximity, false);
      assert.equal(query(1, tolerance + 0.01).noseProximity, false);
    }
  }
});

test("alpha remains the only gate for physical zones and click-through", () => {
  const p = pose();
  const [x, y] = data.animations.idle[0].nose;
  const pixels = new Uint8Array(opaque.length);
  pixels[y * 216 + x] = 63;
  const miss = atPixel(p, x, y, pixels);
  assert.equal(miss.noseProximity, true);
  assert.equal(miss.hit, false);
  assert.equal(miss.zone, null);
  pixels[y * 216 + x] = 64;
  const hit = atPixel(p, x, y, pixels);
  assert.equal(hit.hit, true);
  assert.equal(hit.zone, "head");
  assert.equal(hit.distanceToNose, 0);
  assert.equal(atPixel(p, 150, 184, transparent).zone, null);
});

test("stationary cursors follow the animated nose without changing click-through", () => {
  const first = pose("petted", 0);
  const cursor = atPixel(first, 190, 99, transparent).rendered;
  const query = p => queryAnatomy(cursor, p, transparent, data, origin);
  assert.equal(query(first).noseProximity, true);
  assert.equal(query(pose("petted", 3)).noseProximity, false);
  assert.equal(query({ ...first, facing: "left" }).noseProximity, false);
  assert.equal(query({ ...first, left: first.left + 20 }).noseProximity, false);
  assert.equal(query(first).hit, false);
});

test("missing or malformed annotations preserve the existing alpha test", () => {
  const invalid = [null, undefined, {}, { ...data, frameSize: [108, 108] }];
  for (const change of [
    value => delete value.animations.run,
    value => value.animations.walk.pop(),
    value => value.animations.idle[0].nose = [216, 10],
    value => value.animations.held[4].grab = null,
    value => value.animations.petted[1].back = [[0, 0], [1, 1], [2, 2]],
    value => value.animations.lick[5].paws[0][2] = -2,
    value => value.noseProximity.forward = 0,
  ]) {
    const modified = structuredClone(data);
    change(modified);
    invalid.push(modified);
  }
  for (const input of invalid) {
    const fallback = validateInteractions(input, atlas);
    assert.equal(fallback, null);
    const result = queryAnatomy({ x: 50, y: 50 }, pose(), opaque, fallback, origin);
    assert.equal(result.hit, true);
    assert.equal(result.zone, "body");
    assert.equal(result.nose, null);
    assert.equal(result.grab, null);
    assert.equal(result.noseProximity, false);
    assert.equal(result.distanceToNose, null);
  }
});

test("inspection steps both ways and playback uses atlas durations and loop settings", () => {
  const clocks = Object.fromEntries(Object.entries(atlas.animations).map(([name, a]) => [name, createFrameClock(a)]));
  const inspector = vm.runInContext("new FrameInspector(clocks)", Object.assign(browser, { clocks }));
  inspector.handleKey("ArrowLeft");
  assert.equal(inspector.frameIndex, 5);
  inspector.handleKey("ArrowRight");
  assert.equal(inspector.frameIndex, 0);
  inspector.handleKey("3");
  inspector.handleKey(" ");
  inspector.advance(139);
  assert.equal(inspector.frameIndex, 0);
  inspector.advance(1);
  assert.equal(inspector.frameIndex, 1);
  inspector.advance(1000);
  assert.equal(inspector.frameIndex, 5);
  assert.equal(inspector.playing, false);
  inspector.handleKey("6");
  inspector.handleKey(" ");
  inspector.advance(6 * 77);
  assert.equal(inspector.frameIndex, 0);
  assert.equal(inspector.playing, true);
  inspector.handleKey("ArrowRight");
  inspector.advance(500);
  assert.equal(inspector.frameIndex, 1);
  assert.equal(inspector.playing, false);
});
