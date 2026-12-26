const grabConfig = {
  thresholdPx: 5,
  quickClickMs: 300,
  anchorBlendMs: 180,
  captureRecoveryMs: 1000,
  captureDriftPx: 4,
  gravityPxPerSecond2: 1400,
  terminalSpeedPxPerSecond: 900,
  landingIdleMs: 1200,
};

interface Grab {
  start: SpritePoint;
  pressMs: number;
  runDirection: number | null;
  dragAllowed: boolean;
  contact: SpritePoint;
  cursor: SpritePoint;
  distance: number;
  pose: SpritePose;
}

type MouseGesture = "none" | "quick click" | "long hold" | "drag" | "cancelled";

function grabOffset(grab: Grab, anchor: Pair | undefined, size: number, elapsed: number) {
  // The original contact is continuous in sprite space, including fractional pixels.
  const pose = { ...grab.pose, left: 0, top: 0, width: size, height: size };
  const origin = { x: 0, y: 0 };
  const contact = anchorPosition([grab.contact.x, grab.contact.y], pose, origin).rendered;
  if (!anchor) return contact;
  const target = anchorPosition(anchor, pose, origin).rendered;
  const t = Math.min(1, elapsed / grabConfig.anchorBlendMs);
  const blend = t * t * (3 - 2 * t);
  return {
    x: contact.x + (target.x - contact.x) * blend,
    y: contact.y + (target.y - contact.y) * blend,
  };
}

// Split each fall at terminal speed. Integrating the two segments exactly keeps
// both the position and the time left for landing independent of frame cadence.
function fallTimeMs(distance: number, speed: number) {
  const { gravityPxPerSecond2: g, terminalSpeedPxPerSecond: limit } = grabConfig;
  const toLimit = (limit - speed) / g;
  const acceleratingDistance = (speed + limit) * toLimit / 2;
  const seconds = distance <= acceleratingDistance
    ? (Math.sqrt(speed * speed + 2 * g * distance) - speed) / g
    : toLimit + (distance - acceleratingDistance) / limit;
  return seconds * 1000;
}

function fallStep(speed: number, deltaMs: number) {
  const { gravityPxPerSecond2: g, terminalSpeedPxPerSecond: limit } = grabConfig;
  const seconds = deltaMs / 1000;
  const accelerating = Math.min(seconds, (limit - speed) / g);
  const nextSpeed = Math.min(limit, speed + g * accelerating);
  return {
    speed: nextSpeed,
    distance: (speed + nextSpeed) * accelerating / 2 + limit * (seconds - accelerating),
  };
}
