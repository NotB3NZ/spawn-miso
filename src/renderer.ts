type OverlayMetadata = SpriteMetadata & { interactions: unknown; preferences: import("./preferences").Preferences };
declare function loadSpriteMetadata(): Promise<OverlayMetadata>;
declare function reportMisoPaint(success: boolean): void;
interface Viewport extends SpritePoint {
  width: number;
  height: number;
}

declare function onOverlayCursor(callback: (point: SpritePoint | null) => void, interrupted: () => void,
                                 boundsChanged: (bounds: Viewport, size: number) => void): void;
declare function setMisoInteractive(hit: boolean, capture: boolean, airborne: boolean, size: number): void;
declare function onMisoPreferences(apply: (preferences: OverlayMetadata["preferences"]) => Promise<string>): void;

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
  let metadata: OverlayMetadata;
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
  let externalDrag = false;
  let pose: SpritePose | undefined;
  let interactive = false;
  let capturing = false;
  let expanded = false;
  let pointerId: number | null = null;
  let overlay: Viewport | undefined;
  // The first bounds message can arrive while the atlas and image are loading.
  let confirmedSize: number | undefined;
  let onResize: ((deferred: boolean) => void) | undefined;
  let captureMismatchSince: number | null = null;
  let clickHit: AnatomyResult | null = null;
  let previousTime: number | undefined;

  function viewport() {
    // Chromium can report the new size before its screen origin updates.
    return overlay ?? { x: window.screenX, y: window.screenY, width: window.innerWidth, height: window.innerHeight };
  }

  function screenPoint(event: MouseEvent) {
    if (isOverlay && event.isTrusted) return { x: event.screenX, y: event.screenY };
    const origin = viewport();
    return { x: event.clientX + origin.x, y: event.clientY + origin.y };
  }

  function updateCursor(point: SpritePoint | null) {
    cursor = point;
    if (!pose) return;
    if (!inspection) advanceTo(performance.now());
    updateHit();
  }

  function releaseCapture() {
    if (pointerId === null) return;
    const id = pointerId;
    pointerId = null;
    captureMismatchSince = null;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }

  function endGrab(completed = false) {
    if (pointerId === null) return;
    if (!completed) advanceTo(performance.now(), false);
    behavior.releaseGrab(completed);
    releaseCapture();
    paint();
    updateHit();
  }

  function interrupt() {
    cursor = null;
    buttons = 0;
    externalDrag = false;
    if (pointerId !== null) endGrab();
    else updateCursor(null);
  }

  function sampleCursor(point: SpritePoint | null) {
    if (pointerId !== null) {
      const drag = behavior.grab;
      if (point && drag && Math.hypot(point.x - drag.cursor.x, point.y - drag.cursor.y) > grabConfig.captureDriftPx) {
        captureMismatchSince ??= performance.now();
      } else {
        captureMismatchSince = null;
      }
      return;
    }
    // Leaving the strip can hide a button release from Chromium.
    if (!point) {
      buttons = 0;
      externalDrag = false;
    }
    if (externalDrag) return;
    updateCursor(point);
  }

  function pointerInput(event: PointerEvent) {
    if (pointerId !== null && event.pointerId !== pointerId) return;
    // A fresh press cannot belong to a previous gesture with a missing release.
    if (pointerId !== null && event.type === "pointerdown") interrupt();
    externalDrag = false;
    buttons = event.buttons;
    const point = screenPoint(event);
    if (!pose || inspection) return updateCursor(point);
    const now = performance.now();
    advanceTo(now, pointerId === null);
    cursor = point;
    if (event.type === "pointerdown") {
      clickHit = null;
      if (event.button === 0 && (buttons & 1) && event.pointerType === "mouse" &&
          behavior.beginGrab(pose, query(point, pose))) {
        pointerId = event.pointerId;
        try {
          canvas.setPointerCapture(pointerId);
        } catch {
          // The pointer may already have been released before the press reached the renderer.
          endGrab();
          return;
        }
      }
    } else if (pointerId !== null) {
      captureMismatchSince = null;
      const completed = event.type === "pointerup" && event.button === 0 && canvas.hasPointerCapture(pointerId);
      if (completed || (buttons & 1)) behavior.moveGrab(point);
      if (!(buttons & 1)) {
        // Save the hit before the run changes the sprite and its facing.
        if (debug && completed && behavior.pendingGrab) clickHit = query(point, pose);
        return endGrab(completed);
      }
    }
    paint();
    updateHit(event.type === "pointermove");
  }

  // Captured pointer events carry button state and take precedence over sampled cursor positions.
  if (isOverlay) onOverlayCursor(sampleCursor, interrupt, (bounds, stripSize) => {
    overlay = bounds;
    if (stripSize !== undefined) confirmedSize = stripSize;
    if (pose) resize();
    if (onResize && confirmedSize === requestedSize) {
      onResize(!behavior.canResize);
      onResize = undefined;
    }
  });
  if (isOverlay) {
    // Native file drags can enter an interactive pixel without any pointermove.
    // Keep passing through until a real pointer event or departure ends the drag.
    window.addEventListener("dragenter", () => {
      if (pointerId !== null) return;
      externalDrag = true;
      clickHit = null;
      updateCursor(null);
    });
    window.addEventListener("drop", event => {
      event.preventDefault();
      interrupt();
    });
  }
  window.addEventListener("pointermove", pointerInput);
  window.addEventListener("pointerdown", pointerInput);
  window.addEventListener("pointerup", pointerInput);
  window.addEventListener("pointercancel", event => {
    if (pointerId === null || event.pointerId === pointerId) interrupt();
  });
  window.addEventListener("mouseup", event => {
    // A normal pointerup has already ended the grab before its compatibility mouseup.
    if (pointerId !== null && event.button === 0) interrupt();
  });
  canvas.addEventListener("lostpointercapture", event => {
    if (event.pointerId === pointerId) interrupt();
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
  const { preferences } = atlas;
  const behavior = new MisoBehavior(clocks, interactions, (window.innerWidth - preferences.size) / 2, masks, preferences);
  let desiredSize = preferences.size;
  let requestedSize = desiredSize;
  confirmedSize ??= desiredSize;
  let resizeAfterGesture = false;
  let inspection = !isOverlay && debugZones ? new FrameInspector(clocks) : undefined;

  function query(point: SpritePoint | null, pose: SpritePose) {
    const origin = viewport();
    const local = point && { x: point.x - origin.x, y: point.y - origin.y };
    return queryAnatomy(local, pose, masks.get(pose.frame)!, interactions, origin);
  }

  function updateRouting(hit: boolean) {
    const capture = pointerId !== null;
    const acceptsInput = capture || (behavior.acceptsClicks && !buttons && hit);
    const resizePending = behavior.canResize && desiredSize !== requestedSize;
    if (isOverlay && (resizePending || acceptsInput !== interactive || capture !== capturing || behavior.airborne !== expanded)) {
      if (resizePending) requestedSize = desiredSize;
      interactive = acceptsInput;
      capturing = capture;
      expanded = behavior.airborne;
      setMisoInteractive(interactive, capturing, expanded, requestedSize);
    }
  }

  function updateHit(pointerMotion = false) {
    if (!pose) return;
    // A press can arrive between asking Electron for new bounds and receiving them.
    if (resizeAfterGesture && behavior.canResize) {
      resize();
      return;
    }
    if (!debug) {
      // Capture already owns the input. Outside the sprite and nose reach, only
      // a pending interaction needs to see a departure.
      const area = viewport();
      const reach = interactions ? interactions.noseProximity.forward * size / interactions.noseProximity.referenceSize : 0;
      const outside = !cursor || cursor.x < area.x + pose.left - reach ||
        cursor.x > area.x + pose.left + pose.width + reach ||
        cursor.y < area.y + pose.top || cursor.y >= area.y + pose.top + pose.height;
      if (pointerId !== null || (outside && !behavior.needsCursorUpdate)) {
        updateRouting(false);
        return;
      }
    }
    let result = query(cursor, pose);
    const changed = !inspection && behavior.observe(pose, result, buttons, pointerMotion);
    if (changed) {
      // The new pose may have a different silhouette. Use it for routing immediately.
      paint();
      result = query(cursor, pose);
    }
    // Nose proximity is informational. Only opaque pixels change mouse routing.
    updateRouting(result.hit);
    debug?.(pose, masks.get(pose.frame)!, result, behavior, buttons, pointerId !== null, viewport(), inspection);
  }

  if (debugHit || debugZones) {
    window.addEventListener("click", event => {
      if (!pose) return;
      const result = inspection ? query(screenPoint(event), pose) : clickHit;
      clickHit = null;
      if (result?.hit) console.info("[Miso click] " + JSON.stringify(result));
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
    if (offset !== pose?.left || facing !== pose.facing) {
      canvas.style.transform = `translateX(${offset}px) scaleX(${facing === "right" ? 1 : -1})`;
    }
    if (top !== pose?.top) canvas.style.top = `${top}px`;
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
    const area = viewport();
    const availableHeight = isOverlay ? area.height : area.height * 0.72 * canvas.height / atlas.floorY;
    const fitted = Math.min(confirmedSize ?? desiredSize, area.width, availableHeight);
    resizeAfterGesture = !behavior.canResize && size !== fitted;
    if (!resizeAfterGesture) size = fitted;
    canvas.style.width = `${size}px`;
    const available = area.width - size;
    const canWalk = available - 2 * edgePadding >= minWalkDistance;
    const left = canWalk ? edgePadding : available / 2;

    // Align the atlas floor with the same line for every pose.
    const scale = size / canvas.height;
    const pawOffset = atlas.floorY * scale;
    // The paw and tail outlines extend up to four atlas pixels below floorY.
    const floor = isOverlay ? area.height - 4 * scale : area.height * 0.72;
    const floorTop = Math.max(0, floor - pawOffset);
    const heldTop = Math.max(0, Math.min(floorTop, area.height - heldBottom * scale));
    behavior.setSurface(area, size, floorTop, heldTop, left, available - left);
    paint();
    updateHit();
  }
  resize();
  if (isOverlay) {
    onMisoPreferences(async next => {
      // Integrate the interval before the edit at the old speed. Subsequent
      // frames use the new speed without restarting the animation clock.
      advanceTo(performance.now(), false);
      const finishing = behavior.applyPreferences(next);
      if (!behavior.grab) releaseCapture();
      desiredSize = next.size;
      const resizing = desiredSize !== confirmedSize;
      const deferred = resizing && !behavior.canResize;
      const resized = resizing && !deferred ? new Promise<boolean>(resolve => { onResize = resolve; }) : undefined;
      paint();
      updateHit();
      const interrupted = await resized;
      return deferred || interrupted || finishing ? "deferred" : "applied";
    });
    reportMisoPaint(true);
  }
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

  function advanceTo(now: number, repaint = true) {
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
      (!inspection && (behavior.pendingGrab || behavior.state === "investigating" || behavior.state === "petting"));
    return repaint && (paint() || (debugZones && timersChanged) || (cursor && previousCooldown > 0 && !behavior.cooldown));
  }

  function animate(now: number) {
    if (pointerId !== null && (!canvas.hasPointerCapture(pointerId) || !(buttons & 1) ||
        (captureMismatchSince !== null && now - captureMismatchSince >= grabConfig.captureRecoveryMs))) {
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
    reportMisoPaint(false);
    return;
  }
  const message = document.createElement("p");
  message.setAttribute("role", "alert");
  message.textContent = error.message;
  canvas.replaceWith(message);
});
