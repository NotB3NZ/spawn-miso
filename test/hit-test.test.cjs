const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const atlas = require("../assets/miso-original-sprites.json");

// Run the same classic script as the sandboxed renderer, without a DOM or Electron.
const browser = {};
vm.runInNewContext(readFileSync(join(__dirname, "../dist/hit-test.js"), "utf8"), browser);
const { cacheAlphaMasks, hitTest } = browser;

const frames = Object.values(atlas.animations).flatMap(animation => animation.frames);
const sheet = { width: 1296, data: new Uint8ClampedArray(1296 * 1296 * 4) };
for (const [index, frame] of frames.entries()) {
  const [x, y] = frame.rect;
  const start = ((y + 30) * sheet.width + x + 20) * 4 + 3;
  sheet.data[start] = 63;
  sheet.data[start + 4] = 64;
  sheet.data[start + 8] = 100 + index;
}
const masks = cacheAlphaMasks(atlas, sheet);
const pose = {
  animation: "walk", frameIndex: 0, frame: atlas.animations.walk.frames[0],
  facing: "right", left: 13.25, top: 8.5, width: 108, height: 108,
};

test("all 36 masks retain their own frame offset, stride and alpha", () => {
  assert.equal(masks.size, 36);
  for (const [index, frame] of frames.entries()) {
    const mask = masks.get(frame);
    assert.equal(mask.length, 216 * 216);
    assert.equal(mask[30 * 216 + 22], 100 + index);
    assert.equal(mask[30 * 216 + 23], 0);
  }
});

test("fractional CSS positions map to source pixels at different display scales", () => {
  for (const size of [54, 108, 162, 216]) {
    const scaled = { ...pose, width: size, height: size };
    const sample = column => hitTest({
      x: scaled.left + (column + 0.5) * size / 216,
      y: scaled.top + 30.5 * size / 216,
    }, scaled, masks.get(pose.frame));
    assert.equal(sample(20).hit, false);
    assert.equal(sample(21).hit, true);
    assert.equal(sample(22).hit, true);
    assert.equal(sample(23).hit, false);
    assert.equal(sample(21).source.x, 21);
    assert.equal(sample(21).source.y, 30);
  }
});

test("mirroring reverses the column after rounding and keeps the same row", () => {
  const left = { ...pose, facing: "left" };
  const sample = x => hitTest({ x: pose.left + x, y: pose.top + 15 }, left, masks.get(pose.frame));
  assert.equal(sample(0).source.x, 215);
  assert.equal(sample(107.99).source.x, 0);
  assert.equal(sample(97).source.x, 21);
  assert.equal(sample(97).source.y, 30);
  assert.equal(sample(97).hit, true);
  assert.equal(sample(97.5).hit, false);
  assert.equal(sample(10.5).hit, false);
});

test("outside bounds and a missing cursor never hit or wrap to another row", () => {
  for (const cursor of [
    null,
    { x: pose.left - 0.01, y: pose.top },
    { x: pose.left, y: pose.top - 0.01 },
    { x: pose.left + pose.width, y: pose.top },
    { x: pose.left, y: pose.top + pose.height },
  ]) {
    const result = hitTest(cursor, pose, masks.get(pose.frame));
    assert.equal(result.hit, false);
    assert.equal(result.source, null);
  }
});

test("a stationary cursor follows the current frame, position and direction", () => {
  const cursor = { x: pose.left + 10.5, y: pose.top + 15 };
  const frame = atlas.animations.walk.frames[1];
  const mask = masks.get(frame);
  mask[30 * 216 + 21] = 0;
  assert.equal(hitTest(cursor, pose, masks.get(pose.frame)).hit, true);
  const next = hitTest(cursor, { ...pose, frame, frameIndex: 1 }, mask);
  assert.equal(next.hit, false);
  assert.equal(next.frameIndex, 1);
  assert.equal(next.animation, "walk");
  assert.equal(next.local.x, 10.5);
  assert.equal(hitTest(cursor, { ...pose, left: pose.left + 12 }, masks.get(pose.frame)).hit, false);
  assert.equal(hitTest(cursor, { ...pose, facing: "left" }, masks.get(pose.frame)).hit, false);
});
