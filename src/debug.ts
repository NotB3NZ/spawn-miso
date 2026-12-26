const zoneColors: Record<Zone, [number, number, number]> = {
  head: [40, 95, 255],
  back: [0, 195, 80],
  body: [255, 213, 0],
  tail: [151, 36, 224],
  paws: [0, 221, 240],
};

function createDebugView(interactions: Interactions | null, floorY: number) {
  const mask = document.querySelector<HTMLCanvasElement>("#hit-mask")!;
  const box = document.querySelector<HTMLElement>("#hit-box")!;
  const marker = document.querySelector<HTMLElement>("#hit-cursor")!;
  const info = document.querySelector<HTMLElement>("#hit-info")!;
  const proximity = document.querySelector<HTMLElement>("#nose-proximity")!;
  const reach = document.querySelector<HTMLElement>("#lick-region")!;
  const tongue = document.querySelector<HTMLElement>("#tongue-anchor")!;
  const nose = document.querySelector<HTMLElement>("#nose-anchor")!;
  const grab = document.querySelector<HTMLElement>("#grab-anchor")!;
  const context = mask.getContext("2d")!;
  const cache = new Map<SpriteFrame, ImageData>();
  let lastFrame: SpriteFrame | undefined;
  mask.hidden = box.hidden = info.hidden = false;
  proximity.hidden = nose.hidden = grab.hidden = !debugZones || !interactions;

  function position(element: HTMLElement, point: SpritePoint) {
    element.style.left = `${point.x}px`;
    element.style.top = `${point.y}px`;
  }

  function tintFrame(pose: SpritePose, alpha: Uint8Array) {
    const cached = cache.get(pose.frame);
    if (cached) return cached;
    const tint = context.createImageData(mask.width, mask.height);
    const frame = debugZones && interactions?.animations[pose.animation][pose.frameIndex];
    const zones: Zone[] = [];
    for (let i = 0; i < alpha.length; i++) {
      if (alpha[i] < alphaThreshold) continue;
      if (frame) classifyZones(frame, i % mask.width, Math.floor(i / mask.width), zones);
      const color = frame ? zoneColors[zones[0]] : zoneColors.paws;
      tint.data.set(color, i * 4);
      tint.data[i * 4 + 3] = frame ? 141 : 120;
    }
    cache.set(pose.frame, tint);
    return tint;
  }

  function coordinates(point: SpritePoint | null) {
    return point ? `${point.x.toFixed(1)}, ${point.y.toFixed(1)}` : "outside";
  }

  return (pose: SpritePose, alpha: Uint8Array, result: AnatomyResult,
          behavior: MisoBehavior, buttons: number, capture: boolean, area: Viewport, inspection?: FrameInspector) => {
    if (lastFrame !== pose.frame) {
      context.putImageData(tintFrame(pose, alpha), 0, 0);
      lastFrame = pose.frame;
    }
    mask.style.width = `${pose.width}px`;
    mask.style.transform = canvas.style.transform;
    mask.style.top = canvas.style.top;
    box.style.left = `${pose.left}px`;
    box.style.top = `${pose.top}px`;
    box.style.width = `${pose.width}px`;
    box.style.height = `${Math.min(pose.height, window.innerHeight - pose.top)}px`;
    marker.hidden = !result.rendered;
    if (result.rendered) position(marker, result.rendered);
    if (debugZones && result.nose && result.grab) {
      const tip = result.nose.rendered;
      position(nose, tip);
      position(grab, result.grab.rendered);
      proximity.style.left = `${tip.x - (pose.facing === "left" ? result.reach : 0)}px`;
      proximity.style.top = `${tip.y - result.tolerance}px`;
      proximity.style.width = `${result.reach}px`;
      proximity.style.height = `${result.tolerance * 2}px`;
      proximity.dataset.state = inspection ? "" : behavior.state === "investigating" ? "investigating" :
        behavior.eligible ? "eligible" : "";
    }
    const mode = isOverlay ? (capture || (!buttons && result.hit) ? "interactive" : "click-through") : "preview";
    const playback = inspection ? (inspection.playing ? "playing" : "paused") : "";
    const title = `${pose.animation}[${pose.frameIndex}] ${pose.facing}  ${playback}`;
    const hit = `${result.hit ? "HIT" : "MISS"}  ${mode}`;
    if (debugZones) {
      const region = behavior.lickRegion(result);
      const tip = result.lickTip?.rendered;
      reach.hidden = tongue.hidden = !region;
      if (region && tip) {
        position(tongue, tip);
        reach.style.left = `${region.left}px`;
        reach.style.top = `${region.top}px`;
        reach.style.width = `${region.right - region.left}px`;
        reach.style.height = `${region.bottom - region.top}px`;
        reach.dataset.reach = String(region.withinReach);
      }
      const error = result.rendered && tip ?
        { x: result.rendered.x - tip.x, y: result.rendered.y - tip.y } : null;
      const active = behavior.state === "licking";
      const session = active ? (behavior.finishingLick ? "finishing" : "active") : "inactive";
      const distance = result.distanceToNose === null ? "—" : `${result.distanceToNose.toFixed(1)} px`;
      const zone = interactions ? result.zone ?? "none" : "annotations unavailable";
      const state = inspection ? `inspection (${behavior.state} frozen)` : behavior.state;
      const eligible = !inspection && behavior.eligible ? "yes" : "no";
      const stroke = behavior.stroke;
      const petEligible = !inspection && !buttons && behavior.canPet && behavior.pettingZone(pose, result);
      const petting = behavior.state === "petting" ? (behavior.finishingPet ? "finishing" : "active") : "inactive";
      const lastStroke = stroke.lastStrokeMs === null ? "—" : `${Math.floor(stroke.lastStrokeMs)} ms`;
      const anchor = result.grab?.screen;
      const offset = result.screen && anchor
        ? { x: result.screen.x - anchor.x, y: result.screen.y - anchor.y } : null;
      const floor = area.y + behavior.floorTop + floorY * pose.height / canvas.height;
      const quick = !inspection && behavior.canQuickClick && (behavior.pendingGrab || (!buttons && result.hit));
      const run = behavior.state === "running" ? `${behavior.facing} ${Math.ceil(behavior.runRemainingMs)} ms` : "—";
      const speed = inspection ? 0 : behavior.movementSpeed;
      const onLeft = isOverlay && pose.left + pose.width / 2 < window.innerWidth / 2;
      const abovePanel = !isOverlay && !inspection && pose.top < info.offsetHeight;
      info.style.left = onLeft ? "auto" : "2px";
      info.style.right = onLeft ? "2px" : "auto";
      info.style.top = abovePanel ? "auto" : "2px";
      info.style.bottom = abovePanel ? "2px" : "auto";
      info.textContent = `${state}  ${title}  ${zone}  ${hit}\n` +
        `nose ${result.noseProximity ? "near" : "far"}  ${distance}  sprite ${coordinates(result.sprite)}\n` +
        `lick ${session}  cycles ${behavior.lickCycles}  in reach ${region?.withinReach ? "yes" : "no"}\n` +
        `cursor − tongue (x, y) ${error ? coordinates(error) + " px" : "—"}\n` +
        `hover ${Math.floor(behavior.hoverMs)}/${behaviorConfig.hoverMs} ms  cooldown ${Math.ceil(behavior.cooldown)} ms  eligible ${eligible}\n` +
        `pet ${petting}  eligible ${petEligible ? "yes" : "no"}  last stroke ${lastStroke}\n` +
        `stroke ${stroke.direction}  ${stroke.distance.toFixed(1)} px  reversals ${stroke.reversals}\n` +
        `grab ${behavior.pendingGrab ? "pending" : behavior.grab ? "active" : "none"}  ` +
        `drag ${(behavior.grab?.distance ?? 0).toFixed(1)}/${grabConfig.thresholdPx} px  ` +
        `buttons ${buttons}  capture ${capture ? "yes" : "no"}\n` +
        `anchor ${coordinates(anchor ?? null)}  cursor − grab ${coordinates(offset)}\n` +
        `gesture ${behavior.lastGesture}  quick ${quick ? "yes" : "no"}  run ${run}\n` +
        `screen ${coordinates({ x: area.x + pose.left, y: area.y + pose.top })}  ` +
        `speed ${speed.toFixed(0)} px/s  floor ${floor.toFixed(1)}`;
    } else {
      info.textContent = `${title}  ${hit}\n` +
        `local ${coordinates(result.local)}  source ${coordinates(result.source)}`;
    }
  };
}
