type Pair = [number, number];
type Ellipse = [number, number, number, number];
type Zone = "head" | "back" | "body" | "tail" | "paws";

interface FrameAnnotation {
  nose: Pair;
  grab: Pair;
  tongue?: Pair;
  head: Pair[];
  back: Pair[];
  body: Ellipse;
  tail: Pair[];
  paws: Ellipse[];
}

interface Interactions {
  frameSize: Pair;
  noseProximity: { referenceSize: number; forward: number; verticalTolerance: number };
  animations: Record<AnimationName, FrameAnnotation[]>;
}

function validateInteractions(value: unknown, atlas: SpriteMetadata): Interactions | null {
  const data = value as Interactions | null;
  const [width, height] = atlas.frameSize;
  const proximity = data?.noseProximity;
  if (!Array.isArray(data?.frameSize) || data.frameSize.length !== 2 ||
      data.frameSize[0] !== width || data.frameSize[1] !== height ||
      !proximity || ![proximity.referenceSize, proximity.forward, proximity.verticalTolerance]
        .every(n => Number.isFinite(n) && n > 0)) return null;

  function inside(x: number, y: number) {
    return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x < width && y < height;
  }
  function point(p: Pair) {
    return Array.isArray(p) && p.length === 2 && inside(p[0], p[1]);
  }
  function ellipse(e: Ellipse) {
    return Array.isArray(e) && e.length === 4 && inside(e[0], e[1]) &&
      Number.isFinite(e[2]) && e[2] > 0 && Number.isFinite(e[3]) && e[3] > 0;
  }
  function polygon(vertices: Pair[]) {
    if (!Array.isArray(vertices) || vertices.length < 3 || !vertices.every(point)) return false;
    // Reject degenerate polygons with no enclosed area.
    let area = 0;
    for (let i = 0; i < vertices.length; i++) {
      const [x, y] = vertices[i];
      const [nextX, nextY] = vertices[(i + 1) % vertices.length];
      area += x * nextY - y * nextX;
    }
    return area !== 0;
  }
  for (const name of animationNames) {
    const frames = data.animations?.[name];
    if (!Array.isArray(frames) || frames.length !== atlas.animations[name].frames.length) return null;
    for (const frame of frames) {
      if (!frame || !point(frame.nose) || !point(frame.grab) ||
          (frame.tongue !== undefined && !point(frame.tongue)) ||
          !polygon(frame.head) || !polygon(frame.back) || !polygon(frame.tail) ||
          !ellipse(frame.body) || !Array.isArray(frame.paws) || !frame.paws.length ||
          !frame.paws.every(ellipse)) return null;
    }
  }
  return data;
}

function inPolygon(x: number, y: number, vertices: Pair[]) {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const [ax, ay] = vertices[i];
    const [bx, by] = vertices[j];
    if ((x - ax) * (by - ay) === (y - ay) * (bx - ax) &&
        x >= Math.min(ax, bx) && x <= Math.max(ax, bx) &&
        y >= Math.min(ay, by) && y <= Math.max(ay, by)) return true;
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
  }
  return inside;
}

function inEllipse(x: number, y: number, [cx, cy, rx, ry]: Ellipse) {
  return ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
}

// The first match wins. Keep the other matches for interactions that span regions.
function classifyZones(frame: FrameAnnotation, x: number, y: number, zones: Zone[]) {
  zones.length = 0;
  if (inPolygon(x, y, frame.head)) zones.push("head");
  for (const paw of frame.paws) {
    if (inEllipse(x, y, paw)) {
      zones.push("paws");
      break;
    }
  }
  if (inPolygon(x, y, frame.tail)) zones.push("tail");
  if (inPolygon(x, y, frame.back)) zones.push("back");
  if (!zones.length || inEllipse(x, y, frame.body)) zones.push("body");
}

function anchorPosition([x, y]: Pair, pose: SpritePose, origin: SpritePoint) {
  const [, , width, height] = pose.frame.rect;
  // An anchor is at the center of its source pixel. Reflect before scaling.
  const column = pose.facing === "left" ? width - 1 - x : x;
  const rendered = {
    x: pose.left + (column + 0.5) * pose.width / width,
    y: pose.top + (y + 0.5) * pose.height / height,
  };
  return {
    source: { x, y },
    rendered,
    screen: { x: rendered.x + origin.x, y: rendered.y + origin.y },
  };
}

function queryAnatomy(cursor: SpritePoint | null, pose: SpritePose, alpha: Uint8Array,
                       interactions: Interactions | null, origin: SpritePoint) {
  const pixel = hitTest(cursor, pose, alpha);
  const frame = interactions?.animations[pose.animation][pose.frameIndex];
  const zones: Zone[] = [];
  if (pixel.hit && pixel.source) {
    if (frame) classifyZones(frame, pixel.source.x, pixel.source.y, zones);
    else zones.push("body");
  }

  const nose = frame ? anchorPosition(frame.nose, pose, origin) : null;
  const grab = frame ? anchorPosition(frame.grab, pose, origin) : null;
  // Project the maximum extension even when the displayed frame has no visible tongue.
  const tongue = interactions?.animations.lick[3]?.tongue;
  const lickTip = tongue ? anchorPosition(tongue, pose, origin) : null;
  const settings = interactions?.noseProximity;
  const reach = settings ? settings.forward * pose.width / settings.referenceSize : 0;
  const tolerance = settings ? settings.verticalTolerance * pose.height / settings.referenceSize : 0;
  let noseProximity = false;
  let distanceToNose: number | null = null;
  if (cursor && nose) {
    const dx = cursor.x - nose.rendered.x;
    const dy = cursor.y - nose.rendered.y;
    const forward = pose.facing === "left" ? -dx : dx;
    noseProximity = forward >= 0 && forward <= reach && Math.abs(dy) <= tolerance;
    distanceToNose = Math.hypot(dx, dy);
  }
  return {
    ...pixel,
    rendered: cursor,
    screen: cursor && { x: cursor.x + origin.x, y: cursor.y + origin.y },
    zone: zones[0] ?? null, zones, nose, grab, lickTip, noseProximity, distanceToNose, reach, tolerance,
  };
}

type AnatomyResult = ReturnType<typeof queryAnatomy>;
