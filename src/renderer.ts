declare function loadSpriteMetadata(): Promise<SpriteMetadata & { interactions: unknown }>;
declare function onOverlayCursor(callback: (point: SpritePoint | null) => void, interrupted: () => void,
                                 boundsChanged: () => void): void;
declare function setMisoInteractive(hit: boolean, capture: boolean, airborne: boolean): void;

const canvas = document.querySelector("canvas")!;
const options = new URLSearchParams(window.location.search);
const isOverlay = options.get("mode") === "overlay";
const debugHit = options.has("debug-hit");
const debugZones = options.has("debug-zones");
const sheetSize = 1296;
const imageName = "miso-original-sprites.png";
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
  let metadata: SpriteMetadata & { interactions: unknown };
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

async function animateMiso() {
  // Screen coordinates survive changes to the overlay's size and origin.
  let cursor: SpritePoint | null = null;
  let buttons = 0;
  let pose: SpritePose | undefined;
  let interactive = false;
  let capturing = false;
  let expanded = false;
  let pointerId: number | null = null;
  let lastPointerTime = 0;
  let dragged = false;
  let previousTime: number | undefined;

  function updateCursor(point: SpritePoint | null) {
    cursor = point;
    if (!pose) return;
    if (!inspection) advanceTo(performance.now());
    updateHit();
  }

  function endGrab() {
    if (pointerId === null) return;
    const id = pointerId;
    pointerId = null;
    buttons = 0;
    behavior.releaseGrab();
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    paint();
    updateHit();
  }

  function interrupt() {
    cursor = null;
    buttons = 0;
    if (pointerId !== null) endGrab();
    else updateCursor(null);
  }

  function pointerInput(event: PointerEvent) {
    if (pointerId !== null && event.pointerId !== pointerId) return;
    buttons = event.buttons;
    const point = { x: event.clientX + window.screenX, y: event.clientY + window.screenY };
    if (!pose || inspection) return updateCursor(point);
    const now = performance.now();
    advanceTo(now);
    cursor = point;
    if (event.type === "pointerdown") {
      dragged = false;
      if (event.button === 0 && event.pointerType === "mouse" && behavior.beginGrab(pose, query(point, pose))) {
        pointerId = event.pointerId;
        lastPointerTime = now;
        try {
          canvas.setPointerCapture(pointerId);
        } catch {
          // The pointer may already have been released before the press reached the renderer.
          endGrab();
          return;
        }
      }
    } else if (pointerId !== null) {
      lastPointerTime = now;
      if (event.type === "pointerup" || (buttons & 1)) behavior.moveGrab(point);
      dragged ||= behavior.state === "held";
      if (!(buttons & 1)) return endGrab();
    }
    paint();
    updateHit();
  }

  // Captured pointer events carry button state and take precedence over sampled cursor positions.
  if (isOverlay) onOverlayCursor(point => {
    if (pointerId === null) updateCursor(point);
  }, interrupt, () => {
    if (pose) resize();
  });
  window.addEventListener("pointermove", pointerInput);
  window.addEventListener("pointerdown", pointerInput);
  window.addEventListener("pointerup", pointerInput);
  window.addEventListener("pointercancel", interrupt);
  canvas.addEventListener("lostpointercapture", event => {
    if (event.pointerId === pointerId) endGrab();
  });
  window.addEventListener("blur", interrupt);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) interrupt();
  });
  if (!isOverlay) document.documentElement.addEventListener("pointerleave", () => {
    if (pointerId === null) updateCursor(null);
  });

  const atlas = await loadAtlas();
  const interactions = validateInteractions(atlas.interactions, atlas);
  if (!interactions) console.warn("Missing or invalid miso-interactions.json. Using silhouette hits only.");
  const sheet = await loadSheet();
  const source = new OffscreenCanvas(sheet.naturalWidth, sheet.naturalHeight).getContext("2d")!;
  source.drawImage(sheet, 0, 0);
  const masks = cacheAlphaMasks(atlas, source.getImageData(0, 0, sheet.naturalWidth, sheet.naturalHeight));
  // The dangling tail can extend past the idle floor. Read its lowest opaque row once.
  let heldBottom = 0;
  for (const frame of atlas.animations.held.frames) {
    const alpha = masks.get(frame)!;
    for (let i = alpha.length - 1; i >= 0; i--) {
      if (alpha[i] < alphaThreshold) continue;
      heldBottom = Math.max(heldBottom, Math.floor(i / canvas.width) + 1);
      break;
    }
  }
  const context = canvas.getContext("2d")!;
  context.imageSmoothingEnabled = false;
  const debug = debugHit || debugZones ? createDebugView(interactions, atlas.floorY) : undefined;
  const clocks = Object.fromEntries(animationNames.map(name =>
    [name, createFrameClock(atlas.animations[name])]
  )) as Record<AnimationName, FrameClock>;
  const behavior = new MisoBehavior(clocks, interactions, (window.innerWidth - canvas.clientWidth) / 2, masks);
  let inspection = !isOverlay && debugZones ? new FrameInspector(clocks) : undefined;

  function query(point: SpritePoint | null, pose: SpritePose) {
    const origin = { x: window.screenX, y: window.screenY };
    const local = point && { x: point.x - origin.x, y: point.y - origin.y };
    return queryAnatomy(local, pose, masks.get(pose.frame)!, interactions, origin);
  }

  function updateHit() {
    if (!pose || (!cursor && !interactive && !debug && behavior.eligible)) return false;
    let result = query(cursor, pose);
    const changed = !inspection && behavior.observe(pose, result, buttons);
    if (changed) {
      // The new pose may have a different silhouette. Use it for routing immediately.
      paint();
      result = query(cursor, pose);
    }
    // Nose proximity is informational. Only opaque pixels change mouse routing.
    const capture = pointerId !== null;
    if (isOverlay && ((!capture && result.hit !== interactive) || capture !== capturing || behavior.airborne !== expanded)) {
      interactive = result.hit || capture;
      capturing = capture;
      expanded = behavior.airborne;
      setMisoInteractive(interactive, capturing, expanded);
    }
    debug?.(pose, masks.get(pose.frame)!, result, behavior, buttons, capture, inspection);
  }

  if (debugHit || debugZones) {
    window.addEventListener("click", event => {
      if (!pose || dragged) return;
      const result = query({ x: event.clientX + window.screenX, y: event.clientY + window.screenY }, pose);
      if (result.hit) console.info("[Miso click] " + JSON.stringify(result));
    });
  }

  let inspectionTop = 0;
  let size = 0;

  function paint() {
    const animation = inspection?.animation ?? behavior.animation;
    const frameIndex = inspection?.frameIndex ?? behavior.frameIndex;
    const frame = atlas.animations[animation].frames[frameIndex];
    const facing = inspection?.facing ?? behavior.facing;
    const offset = inspection ? (window.innerWidth - size) / 2 : behavior.x;
    const top = inspection ? inspectionTop : behavior.y;
    if (pose && pose.frame === frame && pose.facing === facing && pose.left === offset &&
        pose.top === top && pose.width === size) return false;
    if (frame !== pose?.frame) {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(sheet, ...frame.rect, 0, 0, canvas.width, canvas.height);
    }
    // Scale around the canvas center so a turn keeps the same position.
    canvas.style.transform = `translateX(${offset}px) scaleX(${facing === "right" ? 1 : -1})`;
    canvas.style.top = `${top}px`;
    pose = { animation, frameIndex, facing, frame, left: offset, top, width: size, height: size };
    return true;
  }

  function resize() {
    if (inspection) {
      size = Math.min(108 * inspection.zoom, window.innerWidth, Math.max(1, window.innerHeight - 76));
      canvas.style.width = `${size}px`;
      inspectionTop = (window.innerHeight - size) / 2 + 8;
      paint();
      updateHit();
      return;
    }
    canvas.style.width = "";
    size = canvas.clientWidth;
    const available = window.innerWidth - size;
    const canWalk = available - 2 * edgePadding >= minWalkDistance;
    const left = canWalk ? edgePadding : available / 2;
    behavior.setBounds(left, available - left);

    // Align the atlas floor with the same line for every pose.
    const scale = size / canvas.height;
    const pawOffset = atlas.floorY * scale;
    // The paw and tail outlines extend up to four atlas pixels below floorY.
    const floor = isOverlay ? window.innerHeight - 4 * scale : window.innerHeight * 0.72;
    const floorTop = Math.max(0, floor - pawOffset);
    const heldTop = Math.max(0, Math.min(floorTop, window.innerHeight - heldBottom * scale));
    behavior.setSurface({ x: window.screenX, y: window.screenY }, size, floorTop, heldTop);
    paint();
    updateHit();
  }
  resize();
  window.addEventListener("resize", resize);

  if (!isOverlay) {
    const keys = document.querySelector<HTMLElement>("#inspection-keys")!;
    keys.hidden = !inspection;
    window.addEventListener("keydown", event => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      if (key === "i" && !inspection) {
        endGrab();
        inspection = new FrameInspector(clocks);
      } else if (key === "Escape" && inspection) inspection = undefined;
      else if (!inspection?.handleKey(key)) return;
      event.preventDefault();
      keys.hidden = !inspection;
      previousTime = undefined;
      resize();
    });
  }

  function advanceTo(now: number) {
    const delta = Math.max(0, now - (previousTime ?? now));
    previousTime = Math.max(now, previousTime ?? now);
    const previousCooldown = behavior.cooldown;
    const previousState = behavior.state;
    const previousCycles = behavior.lickCycles;
    const previousPlaying = inspection?.playing;
    const previousDistance = behavior.stroke.distance;
    if (inspection) inspection.advance(delta);
    else behavior.advance(delta);
    const timersChanged = previousCooldown !== behavior.cooldown || previousState !== behavior.state ||
      previousCycles !== behavior.lickCycles || previousPlaying !== inspection?.playing ||
      previousDistance !== behavior.stroke.distance ||
      (!inspection && (behavior.state === "investigating" || behavior.state === "petting"));
    return paint() || (debugZones && timersChanged) || (cursor && previousCooldown > 0 && !behavior.cooldown);
  }

  function animate(now: number) {
    if (pointerId !== null && (!canvas.hasPointerCapture(pointerId) ||
        now - lastPointerTime >= grabConfig.captureTimeoutMs)) {
      interrupt();
    }
    if (advanceTo(now)) updateHit();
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
