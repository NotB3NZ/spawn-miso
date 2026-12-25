interface IdleFrame {
  rect: [number, number, number, number];
  durationMs: number;
}

interface SpriteMetadata {
  image: string;
  frameSize: [number, number];
  animations: {
    idle: { frames: IdleFrame[]; loop: boolean };
  };
}

declare function loadSpriteMetadata(): Promise<SpriteMetadata>;

const canvas = document.querySelector("canvas")!;
const sheetSize = 1296;
const imageName = "miso-original-sprites.png";

function validFrame(frame: IdleFrame): boolean {
  if (!Array.isArray(frame?.rect) || frame.rect.length !== 4) return false;
  const [x, y, width, height] = frame.rect;
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 &&
    width === canvas.width && height === canvas.height &&
    x + width <= sheetSize && y + height <= sheetSize &&
    Number.isFinite(frame.durationMs) && frame.durationMs > 0;
}

async function loadIdle() {
  let metadata: SpriteMetadata;
  try {
    metadata = await loadSpriteMetadata();
  } catch {
    throw new Error("Cannot read miso-original-sprites.json. Check that the file exists and contains valid JSON.");
  }

  const idle = metadata?.animations?.idle;
  if (metadata?.image !== imageName || !Array.isArray(metadata.frameSize) ||
      metadata.frameSize[0] !== canvas.width || metadata.frameSize[1] !== canvas.height ||
      typeof idle?.loop !== "boolean" || !Array.isArray(idle.frames) ||
      !idle.frames.length || !idle.frames.every(validFrame)) {
    throw new Error("Invalid sprite or idle frame data in miso-original-sprites.json.");
  }
  return idle;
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

async function previewIdle() {
  const { frames, loop } = await loadIdle();
  const sheet = await loadSheet();
  const context = canvas.getContext("2d")!;
  context.imageSmoothingEnabled = false;

  // Use the animation clock so delayed paints don't shift all subsequent frames.
  let duration = 0;
  const frameEnds = frames.map(frame => {
    duration += frame.durationMs;
    return duration;
  });
  let start: number | undefined;
  let displayed = -1;

  function animate(now: number) {
    start ??= now;
    const elapsed = now - start;
    const position = loop ? elapsed % duration : elapsed;
    const index = frameEnds.findIndex(end => position < end);
    if (index === -1) return;

    if (index !== displayed) {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(sheet, ...frames[index].rect, 0, 0, canvas.width, canvas.height);
      displayed = index;
    }
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
}

previewIdle().catch(error => {
  const message = document.createElement("p");
  message.setAttribute("role", "alert");
  message.textContent = error.message;
  canvas.replaceWith(message);
});
