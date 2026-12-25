declare function loadSpriteMetadata(): Promise<SpriteMetadata>;
declare function onOverlayCursor(callback: (point: SpritePoint | null) => void): void;
declare function setMisoInteractive(interactive: boolean): void;

const canvas = document.querySelector("canvas")!;
const options = new URLSearchParams(window.location.search);
const isOverlay = options.get("mode") === "overlay";
const debugHit = options.has("debug-hit");
const sheetSize = 1296;
const imageName = "miso-original-sprites.png";
const walkSpeedPxPerSecond = 64;
const pauseMs = 1100;
const edgePadding = 6;
const minWalkDistance = 40;

function validFrame(frame: SpriteFrame): boolean {
  if (!Array.isArray(frame?.rect) || frame.rect.length !== 4) return false;
  const [x, y, width, height] = frame.rect;
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 &&
    width === canvas.width && height === canvas.height &&
    x + width <= sheetSize && y + height <= sheetSize &&
    Number.isFinite(frame.durationMs) && frame.durationMs > 0;
}

function validAnimation(animation: SpriteAnimation): boolean {
  return typeof animation?.loop === "boolean" && Array.isArray(animation.frames) &&
    animation.frames.length > 0 && animation.frames.every(validFrame);
}

async function loadAtlas() {
  let metadata: SpriteMetadata;
  try {
    metadata = await loadSpriteMetadata();
  } catch {
    throw new Error("Cannot read miso-original-sprites.json. Check that the file exists and contains valid JSON.");
  }

  if (metadata?.image !== imageName || !Array.isArray(metadata.frameSize) ||
      metadata.frameSize[0] !== canvas.width || metadata.frameSize[1] !== canvas.height ||
      metadata.facing !== "right" || !Number.isInteger(metadata.floorY) ||
      metadata.floorY < 0 || metadata.floorY > canvas.height ||
      !animationNames.every(name => validAnimation(metadata.animations?.[name]))) {
    throw new Error("Invalid sprite or animation frame data in miso-original-sprites.json.");
  }
  return metadata;
}

async function loadSheet() {
  const sheet = new Image();
  sheet.src = new URL(`assets/${imageName}`, document.baseURI).href;
  try {
    await sheet.decode();
  } catch {
    throw new Error(`Cannot load ${imageName}. Check that the file exists and is a valid PNG.`);
  }
  if (sheet.naturalWidth !== sheetSize || sheet.naturalHeight !== sheetSize) {
    throw new Error(`${imageName} must be ${sheetSize} × ${sheetSize} pixels.`);
  }
  return sheet;
}

function frameAtTime({ frames, loop }: SpriteAnimation) {
  let duration = 0;
  const frameEnds = frames.map(frame => {
    duration += frame.durationMs;
    return duration;
  });

  return (elapsed: number) => {
    const position = loop ? elapsed % duration : elapsed;
    const index = frameEnds.findIndex(end => position < end);
    return index === -1 ? frames.length - 1 : index;
  };
}

function createHitDebug() {
  const mask = document.querySelector<HTMLCanvasElement>("#hit-mask")!;
  const box = document.querySelector<HTMLElement>("#hit-box")!;
  const marker = document.querySelector<HTMLElement>("#hit-cursor")!;
  const info = document.querySelector<HTMLElement>("#hit-info")!;
  const context = mask.getContext("2d")!;
  const tint = context.createImageData(mask.width, mask.height);
  let lastFrame: SpriteFrame | undefined;
  mask.hidden = box.hidden = info.hidden = false;

  function coordinates(point: SpritePoint | null) {
    return point ? `${point.x.toFixed(1)}, ${point.y.toFixed(1)}` : "outside";
  }

  return (pose: SpritePose, alpha: Uint8Array, cursor: SpritePoint | null, result: ReturnType<typeof hitTest>) => {
    if (lastFrame !== pose.frame) {
      for (let i = 0; i < alpha.length; i++) {
        tint.data[i * 4 + 1] = 230;
        tint.data[i * 4 + 2] = 255;
        tint.data[i * 4 + 3] = alpha[i] >= alphaThreshold ? 120 : 0;
      }
      context.putImageData(tint, 0, 0);
      lastFrame = pose.frame;
    }
    mask.style.transform = canvas.style.transform;
    mask.style.top = canvas.style.top;
    box.style.left = `${pose.left}px`;
    box.style.top = `${pose.top}px`;
    box.style.width = `${pose.width}px`;
    box.style.height = `${Math.min(pose.height, window.innerHeight - pose.top)}px`;
    marker.hidden = !cursor;
    if (cursor) {
      marker.style.left = `${cursor.x}px`;
      marker.style.top = `${cursor.y}px`;
    }
    const mode = isOverlay ? (result.hit ? "interactive" : "click-through") : "preview";
    info.textContent = `${pose.animation}[${pose.frameIndex}] ${pose.facing}  ${result.hit ? "HIT" : "MISS"}  ${mode}\n` +
      `local ${coordinates(result.local)}  source ${coordinates(result.source)}`;
  };
}

async function animateMiso() {
  let cursor: SpritePoint | null = null;
  let pose: SpritePose | undefined;
  let interactive = false;
  function updateCursor(point: SpritePoint | null) {
    cursor = point;
    if (pose) updateHit();
  }

  if (isOverlay) onOverlayCursor(updateCursor);
  window.addEventListener("pointermove", event => updateCursor({ x: event.clientX, y: event.clientY }));
  if (!isOverlay) document.documentElement.addEventListener("pointerleave", () => updateCursor(null));

  const atlas = await loadAtlas();
  const sheet = await loadSheet();
  const source = new OffscreenCanvas(sheet.naturalWidth, sheet.naturalHeight).getContext("2d")!;
  source.drawImage(sheet, 0, 0);
  const masks = cacheAlphaMasks(atlas, source.getImageData(0, 0, sheet.naturalWidth, sheet.naturalHeight));
  const context = canvas.getContext("2d")!;
  context.imageSmoothingEnabled = false;
  const debug = debugHit ? createHitDebug() : undefined;

  function updateHit() {
    if (!pose || (!cursor && !interactive && !debug)) return;
    const alpha = masks.get(pose.frame)!;
    const result = hitTest(cursor, pose, alpha);
    if (isOverlay && result.hit !== interactive) {
      interactive = result.hit;
      setMisoInteractive(interactive);
    }
    debug?.(pose, alpha, cursor, result);
  }

  if (debug) {
    window.addEventListener("click", event => {
      if (!pose) return;
      const result = hitTest({ x: event.clientX, y: event.clientY }, pose, masks.get(pose.frame)!);
      if (result.hit) console.info("[Miso click] " + JSON.stringify(result));
    });
  }

  const animations = {
    idle: frameAtTime(atlas.animations.idle),
    walk: frameAtTime(atlas.animations.walk),
  };
  let state: keyof typeof animations = "idle";
  let elapsed = 0;
  let previousTime: number | undefined;
  let direction = 1;
  let x = (window.innerWidth - canvas.clientWidth) / 2;
  let left = 0;
  let right = 0;
  let top = 0;
  let size = 0;

  function render(frameIndex: number) {
    const frame = atlas.animations[state].frames[frameIndex];
    const facing = direction === 1 ? "right" : "left";
    if (frame !== pose?.frame) {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(sheet, ...frame.rect, 0, 0, canvas.width, canvas.height);
    }
    // Scale around the canvas center so a turn keeps the same position.
    canvas.style.transform = `translateX(${x}px) scaleX(${direction})`;
    pose = { animation: state, frameIndex, facing, frame, left: x, top, width: size, height: size };
    updateHit();
  }

  function resize() {
    size = canvas.clientWidth;
    const available = window.innerWidth - size;
    const canWalk = available - 2 * edgePadding >= minWalkDistance;
    left = canWalk ? edgePadding : available / 2;
    right = available - left;
    x = Math.max(left, Math.min(right, x));

    // Align the atlas floor with the same line for every pose.
    const scale = size / canvas.height;
    const pawOffset = atlas.floorY * scale;
    // The paw and tail outlines extend up to four atlas pixels below floorY.
    const floor = isOverlay ? window.innerHeight - 4 * scale : window.innerHeight * 0.72;
    top = Math.max(0, floor - pawOffset);
    canvas.style.top = `${top}px`;
    if (pose) render(pose.frameIndex);
  }
  resize();
  window.addEventListener("resize", resize);

  function animate(now: number) {
    const delta = now - (previousTime ?? now);
    previousTime = now;
    elapsed += delta;

    if (state === "walk") {
      x += direction * walkSpeedPxPerSecond * delta / 1000;
      if (x <= left || x >= right) {
        x = direction === 1 ? right : left;
        state = "idle";
        elapsed = 0;
      }
    } else if (left < right && elapsed >= pauseMs) {
      if (x === left) direction = 1;
      if (x === right) direction = -1;
      state = "walk";
      elapsed = 0;
    }

    const frameIndex = animations[state](elapsed);
    if (frameIndex !== pose?.frameIndex || state !== pose.animation || x !== pose.left) {
      render(frameIndex);
    }

    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
}

animateMiso().catch(error => {
  if (isOverlay) {
    console.error(error);
    return;
  }
  const message = document.createElement("p");
  message.setAttribute("role", "alert");
  message.textContent = error.message;
  canvas.replaceWith(message);
});
