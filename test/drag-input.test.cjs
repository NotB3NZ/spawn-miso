const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const atlas = require("../assets/miso-original-sprites.json");
const interactions = require("../assets/miso-interactions.json");
const { defaults } = require("../dist/preferences.js");

// Exercise the actual renderer listeners and routing with a controllable pointer and clock.
const sheet = { width: 1296, height: 1296, data: new Uint8ClampedArray(1296 * 1296 * 4).fill(255) };
sheet.data[3] = 0;
sheet.data.fill(0, (864 + 201) * sheet.width * 4, 1080 * sheet.width * 4);

async function overlay(preferences = defaults(), autoBounds = true) {
  const window = Object.assign(new EventTarget(), {
    location: { search: "?mode=overlay" },
    screenX: -200, screenY: 650, innerWidth: 600, innerHeight: preferences.size,
  });
  const canvas = Object.assign(new EventTarget(), {
    width: 216, height: 216, clientWidth: 108, style: {},
    getContext: () => ({ clearRect() {}, drawImage(_sheet, x, y) { canvas.source = [x, y]; } }),
    setPointerCapture(id) { this.pointerId = id; },
    hasPointerCapture(id) { return this.pointerId === id; },
    releasePointerCapture() { this.pointerId = null; },
  });
  const document = Object.assign(new EventTarget(), { baseURI: "file:///index.html", querySelector: () => canvas });
  let time = 0;
  let paint;
  let onBounds;
  let sample;
  let interrupt;
  let apply;
  let stripSize = preferences.size;
  const sizes = [];
  const routes = [];
  const context = vm.createContext({
    window, document, URL, URLSearchParams, console,
    performance: { now: () => time },
    requestAnimationFrame: callback => { paint = callback; },
    loadSpriteMetadata: async () => ({ ...atlas, interactions, preferences }),
    reportMisoPaint: success => assert.equal(success, true),
    onMisoPreferences: callback => { apply = callback; },
    onOverlayCursor: (cursor, cancel, bounds) => {
      sample = cursor;
      interrupt = cancel;
      onBounds = bounds;
      // Electron can send the initial bounds while metadata and the PNG are still loading.
      bounds({ x: -200, y: 650, width: 600, height: stripSize }, stripSize);
    },
    setMisoInteractive: (hit, capture, airborne, size) => {
      routes.push({ hit, capture, airborne });
      if (!airborne && size !== stripSize) {
        sizes.push(size);
        stripSize = size;
        if (autoBounds) onBounds({ x: -200, y: 650 + preferences.size - size, width: 600, height: size }, size);
      }
    },
    Image: class {
      naturalWidth = sheet.width;
      naturalHeight = sheet.height;
      async decode() {}
    },
    OffscreenCanvas: class {
      getContext() { return { drawImage() {}, getImageData: () => sheet }; }
    },
  });
  for (const name of ["hit-test", "anatomy", "inspection", "stroke", "grab", "behavior", "renderer"]) {
    vm.runInContext(readFileSync(join(__dirname, "../dist", name + ".js"), "utf8"), context);
  }
  await new Promise(resolve => setImmediate(resolve));
  function tick(delta) {
    time += delta;
    paint(time);
  }
  function pointer(type, x, y, buttons = 1, button = 0) {
    const event = Object.assign(new Event(type), {
      pointerType: "mouse", pointerId: 1, clientX: x, clientY: y, buttons, button,
    });
    window.dispatchEvent(event);
  }
  tick(0);
  return { canvas, window, document, routes, tick, pointer, onBounds, interrupt, sample, apply, sizes };
}

test("a live resize preserves the horizontal center, uses the new floor and restores defaults in place", async () => {
  const { canvas, apply, tick, pointer, routes } = await overlay();
  const before = canvas.source;
  const center = () => parseFloat(canvas.style.transform.slice("translateX(".length)) + parseFloat(canvas.style.width) / 2;
  const started = center();
  const changed = { ...defaults(), size: 216, walkingSpeed: 120 };
  changed.interactions.dragging = changed.interactions.zoomies = false;
  assert.equal(await apply(changed), "applied");
  assert.equal(center(), started);
  assert.equal(canvas.style.width, "216px");
  assert.equal(parseFloat(canvas.style.top) + atlas.floorY, 212);
  assert.equal(canvas.source, before);
  pointer("pointermove", 300, 100, 0);
  assert.equal(canvas.hasPointerCapture(1), false);
  assert.equal(routes.at(-1).hit, false);
  tick(1200);
  assert.equal(center(), started + 12);
  assert.equal(await apply(defaults()), "applied");
  assert.equal(center(), started + 12);
  assert.equal(canvas.style.width, "108px");
  pointer("pointermove", 300, 55, 0);
  assert.equal(routes.at(-1).hit, true);
  tick(100);
  assert.ok(Math.abs(center() - started - 18.4) < 1e-6);
});

test("a press arriving before the new window bounds defers the sprite resize until release", async () => {
  const { canvas, pointer, apply, onBounds } = await overlay(defaults(), false);
  const resizing = apply({ ...defaults(), size: 216 });
  pointer("pointerdown", 300, 55);
  onBounds({ x: -200, y: 542, width: 600, height: 216 }, 216);
  assert.equal(await resizing, "deferred");
  assert.equal(canvas.style.width, "108px");
  pointer("pointerup", 300, 163, 0);
  assert.equal(canvas.style.width, "216px");
});

test("pending presses defer the resize and cancellation releases capture without a click", async () => {
  const { canvas, pointer, apply, tick } = await overlay();
  pointer("pointerdown", 300, 55);
  assert.equal(await apply({ ...defaults(), size: 54 }), "deferred");
  assert.equal(canvas.style.width, "108px");
  const changed = { ...defaults(), size: 144 };
  changed.interactions.dragging = false;
  assert.equal(await apply(changed), "applied");
  assert.equal(canvas.hasPointerCapture(1), false);
  assert.equal(canvas.style.width, "144px");
  pointer("pointerup", 300, 55, 0);
  const initial = canvas.style.transform;
  tick(200);
  assert.equal(canvas.style.transform, initial);
});

test("the last deferred size wins across a forced release, falling and landing", async () => {
  const { canvas, pointer, onBounds, apply, tick, routes, sizes } = await overlay();
  pointer("pointerdown", 300, 55);
  pointer("pointermove", 300, 10);
  onBounds({ x: -200, y: 0, width: 600, height: 758 }, 108);
  pointer("pointermove", 300, 150);
  tick(200);
  assert.equal(await apply({ ...defaults(), size: 54 }), "deferred");
  const disabled = { ...defaults(), size: 144 };
  disabled.interactions.dragging = false;
  assert.equal(await apply(disabled), "deferred");
  assert.equal(canvas.hasPointerCapture(1), false);
  assert.equal(routes.at(-1).airborne, true);
  assert.equal(await apply({ ...defaults(), size: 216 }), "deferred");
  assert.equal(canvas.style.width, "108px");
  tick(2000);
  assert.equal(routes.at(-1).airborne, false);
  assert.equal(canvas.style.width, "216px");
  assert.equal(parseFloat(canvas.style.top) + atlas.floorY, 212);
  assert.deepEqual(sizes, [216]);
});

test("the configured sprite fits the floor and preserves the opaque hit region at both size limits", async () => {
  for (const size of [54, 216]) {
    const { canvas, pointer, routes, onBounds, tick } = await overlay({ ...defaults(), size });
    const scale = size / atlas.frameSize[1];
    assert.equal(canvas.style.width, size + "px");
    assert.equal(parseFloat(canvas.style.top) + atlas.floorY * scale, size - 4 * scale);
    pointer("pointerdown", 300, size / 2);
    assert.equal(canvas.hasPointerCapture(1), true);
    pointer("pointermove", 300, size / 2 - 10);
    assert.equal(routes.at(-1).airborne, true);
    onBounds({ x: -200, y: 0, width: 600, height: 650 + size });
    pointer("pointerup", 300, 100, 0);
    tick(2000);
    assert.equal(routes.at(-1).airborne, false);
    onBounds({ x: -200, y: 650, width: 600, height: size });
    assert.equal(parseFloat(canvas.style.top) + atlas.floorY * scale, size - 4 * scale);
    onBounds({ x: -200, y: 650, width: 600, height: 40 });
    assert.equal(canvas.style.width, "40px");
  }
});

test("hover-only input passes clicks through while cursor samples and motion still drive gestures", async () => {
  const settings = defaults();
  settings.interactions.dragging = settings.interactions.zoomies = false;
  const { canvas, routes, pointer, sample, tick } = await overlay(settings);
  pointer("pointermove", 300, 55, 0);
  pointer("pointerdown", 300, 55);
  assert.equal(canvas.hasPointerCapture(1), false);
  pointer("pointerup", 300, 55, 0);
  sample({ x: -200 + 246 + 97, y: 650 + 8.5 + 44.75 });
  tick(400);
  assert.deepEqual(canvas.source, atlas.animations.lick.frames[0].rect.slice(0, 2));
  const pet = await overlay(settings);
  for (const x of [290, 300, 290]) pet.pointer("pointermove", x, 64.5, 0);
  assert.deepEqual(pet.canvas.source, atlas.animations.petted.frames[0].rect.slice(0, 2));
  assert.deepEqual(routes, []);
  assert.deepEqual(pet.routes, []);
});

test("the renderer captures only primary presses on opaque pixels and keeps a click in the strip", async () => {
  const { pointer, canvas, routes, tick } = await overlay();
  pointer("pointerdown", 246, 8.5);
  assert.equal(canvas.hasPointerCapture(1), false);
  pointer("pointerdown", 300, 55, 2, 2);
  assert.equal(canvas.hasPointerCapture(1), false);
  pointer("pointerdown", 300, 55);
  assert.equal(canvas.hasPointerCapture(1), true);
  const original = canvas.style.transform;
  tick(1500);
  pointer("pointermove", 303, 52);
  assert.equal(canvas.style.transform, original);
  pointer("pointerup", 303, 52, 0);
  assert.equal(canvas.hasPointerCapture(1), false);
  assert.equal(routes.some(route => route.airborne), false);
  assert.deepEqual(routes.at(-1), { hit: true, capture: false, airborne: false });
});

test("only a matching primary release starts a run, even if a DOM click follows it", async () => {
  const { pointer, window, canvas, routes, tick } = await overlay();
  const start = canvas.style.transform;
  window.dispatchEvent(new Event("click"));
  pointer("pointerup", 260, 80, 0);
  tick(100);
  assert.equal(canvas.style.transform, start);
  pointer("pointerdown", 260, 80);
  tick(300);
  pointer("pointerup", 262, 81, 0);
  assert.equal(canvas.hasPointerCapture(1), false);
  assert.equal(routes.some(route => route.airborne), false);
  tick(100);
  assert.equal(canvas.style.transform, "translateX(265.2px) scaleX(1)");
  window.dispatchEvent(new Event("click"));
  tick(1400);
  assert.equal(canvas.style.transform, "translateX(438px) scaleX(-1)");
  tick(1000);
  assert.equal(canvas.style.transform, "translateX(438px) scaleX(-1)");
});

test("forced releases during a short press cannot trigger running", async () => {
  for (const cause of ["lost", "no buttons", "cancel", "blur", "unresponsive", "wrong button", "lost before up"]) {
    const { pointer, canvas, window, tick, interrupt } = await overlay();
    const start = canvas.style.transform;
    pointer("pointerdown", 300, 55);
    tick(80);
    if (cause === "lost") {
      canvas.releasePointerCapture(1);
      canvas.dispatchEvent(Object.assign(new Event("lostpointercapture"), { pointerId: 1 }));
    } else if (cause === "no buttons") pointer("pointermove", 300, 55, 0);
    else if (cause === "cancel") pointer("pointercancel", 300, 55, 0);
    else if (cause === "blur") window.dispatchEvent(new Event("blur"));
    else if (cause === "unresponsive") interrupt();
    else if (cause === "wrong button") pointer("pointerup", 300, 55, 0, 2);
    else canvas.releasePointerCapture(1);
    pointer("pointerup", 300, 55, 0);
    tick(100);
    assert.equal(canvas.hasPointerCapture(1), false, cause);
    assert.equal(canvas.style.transform, start, cause);
  }
});

test("a release at the drag threshold still starts a drop when no move was delivered", async () => {
  const { pointer, canvas, routes, tick } = await overlay();
  pointer("pointerdown", 300, 55);
  tick(100);
  pointer("pointerup", 303, 51, 0);
  assert.equal(canvas.hasPointerCapture(1), false);
  assert.equal(routes.at(-1).airborne, true);
  tick(500);
  assert.equal(routes.at(-1).airborne, false);
  assert.equal(canvas.style.transform, "translateX(249px) scaleX(1)");
});

test("screen-space movement survives expansion and release restores click-through before landing", async () => {
  const { pointer, canvas, routes, tick, onBounds } = await overlay();
  pointer("pointerdown", 300, 55);
  pointer("pointermove", 300, 50);
  assert.deepEqual(routes.at(-1), { hit: true, capture: true, airborne: true });
  // The new bounds can arrive before Chromium updates its own window metrics.
  onBounds({ x: -200, y: -150, width: 600, height: 908 });
  assert.equal(canvas.style.top, "803.5px");
  pointer("pointermove", 225, 200);
  tick(870);
  assert.equal(canvas.style.top, "166.75px");
  const position = canvas.style.transform;
  pointer("pointerup", 225, 200, 0);
  assert.equal(canvas.hasPointerCapture(1), false);
  assert.deepEqual(routes.at(-1), { hit: true, capture: false, airborne: true });
  tick(250);
  assert.deepEqual(routes.at(-1), { hit: false, capture: false, airborne: true });
  assert.equal(canvas.style.transform, position);
  tick(800);
  assert.deepEqual(routes.at(-1), { hit: false, capture: false, airborne: false });
  onBounds({ x: -200, y: 650, width: 600, height: 108 });
  assert.equal(canvas.style.top, "8.5px");
  assert.equal(canvas.style.transform, position);
});

test("lost capture, missing button state, cancellation and interruption all release the drag", async () => {
  for (const cause of ["lost", "no buttons", "cancel", "blur", "unresponsive", "mouseup", "capture check"]) {
    const { pointer, canvas, window, routes, tick, onBounds, interrupt } = await overlay();
    pointer("pointerdown", 300, 55);
    pointer("pointermove", 300, 49);
    onBounds({ x: -200, y: -150, width: 600, height: 908 });
    pointer("pointermove", 225, 200);
    tick(200);
    if (cause === "lost") {
      canvas.releasePointerCapture(1);
      canvas.dispatchEvent(Object.assign(new Event("lostpointercapture"), { pointerId: 1 }));
    } else if (cause === "no buttons") pointer("pointermove", 225, 200, 0);
    else if (cause === "cancel") pointer("pointercancel", 225, 200, 0);
    else if (cause === "blur") window.dispatchEvent(new Event("blur"));
    else if (cause === "unresponsive") interrupt();
    else if (cause === "mouseup") window.dispatchEvent(Object.assign(new Event("mouseup"), { button: 0 }));
    else {
      canvas.releasePointerCapture(1);
      tick(1);
    }
    assert.equal(canvas.hasPointerCapture(1), false, cause);
    assert.equal(routes.at(-1).capture, false, cause);
    assert.equal(routes.at(-1).airborne, true, cause);
    tick(1100);
    assert.deepEqual(routes.at(-1), { hit: false, capture: false, airborne: false }, cause);
  }
});

test("a stationary captured hold survives an extended pause, including after the original timeout", async () => {
  const { pointer, canvas, routes, tick, onBounds, sample } = await overlay();
  pointer("pointerdown", 300, 55);
  pointer("pointermove", 300, 49);
  onBounds({ x: -200, y: -150, width: 600, height: 908 });
  pointer("pointermove", 225, 200);
  tick(60000);
  sample({ x: 25, y: 50 });
  tick(60000);
  assert.equal(canvas.hasPointerCapture(1), true);
  assert.deepEqual(routes.at(-1), { hit: true, capture: true, airborne: true });
  pointer("pointerup", 225, 200, 0);
  tick(1100);
  assert.deepEqual(routes.at(-1), { hit: false, capture: false, airborne: false });
});

test("only an unresolved disagreement between captured motion and the sampled cursor triggers recovery", async () => {
  const { pointer, canvas, routes, tick, onBounds, sample } = await overlay();
  pointer("pointerdown", 300, 55);
  pointer("pointermove", 300, 49);
  onBounds({ x: -200, y: -150, width: 600, height: 908 });
  pointer("pointermove", 225, 200);
  sample({ x: 70, y: 75 });
  tick(500);
  pointer("pointermove", 270, 225);
  tick(30000);
  assert.equal(canvas.hasPointerCapture(1), true);
  sample({ x: 160, y: 180 });
  tick(999);
  assert.equal(canvas.hasPointerCapture(1), true);
  tick(1);
  assert.equal(canvas.hasPointerCapture(1), false);
  assert.deepEqual(routes.at(-1), { hit: false, capture: false, airborne: true });
  tick(1100);
  assert.equal(routes.at(-1).airborne, false);
});

test("a button held outside the overlay keeps the gesture click-through until release or departure", async () => {
  for (const buttons of [1, 2, 4]) {
    const { pointer, canvas, routes, sample, tick } = await overlay();
    pointer("pointermove", 290, 64, 0);
    assert.equal(routes.at(-1).hit, true);
    pointer("pointermove", 280, 64, buttons);
    assert.deepEqual(routes.at(-1), { hit: false, capture: false, airborne: false });
    for (const x of [290, 300, 290, 300]) {
      sample({ x: x - 200, y: 714 });
      pointer("pointermove", x, 64, buttons);
      tick(50);
    }
    assert.equal(canvas.hasPointerCapture(1), false);
    assert.equal(routes.at(-1).hit, false);
    if (buttons === 1) pointer("pointerup", 370, 64, 0);
    else sample(null);
    tick(900);
    assert.equal(canvas.style.transform, "translateX(246px) scaleX(1)");
    pointer("pointermove", 290, 64, 0);
    assert.equal(routes.at(-1).hit, true);
  }
});

test("polled positions cannot manufacture strokes, but pointer movement still pets Miso", async () => {
  const { pointer, canvas, sample, tick } = await overlay();
  for (const x of [290, 300, 290]) {
    sample({ x: x - 200, y: 714 });
    tick(50);
  }
  tick(950);
  assert.ok(canvas.style.transform.startsWith("translateX(246"));
  for (const x of [290, 300, 290]) pointer("pointermove", x, 64, 0);
  const stopped = canvas.style.transform;
  tick(200);
  assert.equal(canvas.style.transform, stopped);
});

test("native drag entry yields the overlay, even when the poll still reports an opaque pixel", async () => {
  const { pointer, window, routes, sample, tick } = await overlay();
  pointer("pointermove", 300, 64, 0);
  assert.equal(routes.at(-1).hit, true);
  window.dispatchEvent(new Event("dragenter"));
  sample({ x: 100, y: 714 });
  tick(500);
  assert.deepEqual(routes.at(-1), { hit: false, capture: false, airborne: false });
  const drop = new Event("drop", { cancelable: true });
  window.dispatchEvent(drop);
  assert.equal(drop.defaultPrevented, true);
  pointer("pointermove", 300, 64, 0);
  assert.equal(routes.at(-1).hit, true);
});

test("a fresh press cannot complete an old pending grab after a missed release", async () => {
  const { pointer, canvas, routes, tick } = await overlay();
  pointer("pointerdown", 300, 55);
  tick(50);
  pointer("pointerdown", 390, 55);
  pointer("pointerup", 390, 55, 0);
  tick(100);
  assert.equal(canvas.hasPointerCapture(1), false);
  assert.equal(routes.some(route => route.airborne), false);
  assert.equal(canvas.style.transform, "translateX(246px) scaleX(1)");
});
