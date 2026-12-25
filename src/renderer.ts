interface SpriteFrame {
  rect: [number, number, number, number];
  durationMs: number;
}

interface SpriteAnimation {
  frames: SpriteFrame[];
  loop: boolean;
}

interface SpriteMetadata {
  image: string;
  frameSize: [number, number];
  facing: "right";
  floorY: number;
  animations: {
    idle: SpriteAnimation;
    walk: SpriteAnimation;
  };
}

declare function loadSpriteMetadata(): Promise<SpriteMetadata>;

const canvas = document.querySelector("canvas")!;
const isOverlay = new URLSearchParams(window.location.search).get("mode") === "overlay";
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
      !validAnimation(metadata.animations?.idle) || !validAnimation(metadata.animations?.walk)) {
    throw new Error("Invalid sprite, idle or walk frame data in miso-original-sprites.json.");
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
    return frames[index === -1 ? frames.length - 1 : index];
  };
}

async function animateMiso() {
  const atlas = await loadAtlas();
  const sheet = await loadSheet();
  const context = canvas.getContext("2d")!;
  context.imageSmoothingEnabled = false;

  const animations = {
    idle: frameAtTime(atlas.animations.idle),
    walk: frameAtTime(atlas.animations.walk),
  };
  let state: keyof typeof animations = "idle";
  let elapsed = 0;
  let previousTime: number | undefined;
  let displayed: SpriteFrame | undefined;
  let direction = 1;
  let x = (window.innerWidth - canvas.clientWidth) / 2;
  let left = 0;
  let right = 0;

  function resize() {
    const size = canvas.clientWidth;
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
    canvas.style.top = `${Math.max(0, floor - pawOffset)}px`;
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

    // Scale around the canvas center so a turn keeps the same position.
    canvas.style.transform = `translateX(${x}px) scaleX(${direction})`;
    const frame = animations[state](elapsed);
    if (frame !== displayed) {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(sheet, ...frame.rect, 0, 0, canvas.width, canvas.height);
      displayed = frame;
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
