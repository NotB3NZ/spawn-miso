interface SpriteFrame {
  rect: [number, number, number, number];
  durationMs: number;
}

interface SpriteAnimation {
  frames: SpriteFrame[];
  loop: boolean;
}

const animationNames = ["idle", "walk", "lick", "petted", "held", "run"] as const;
type AnimationName = typeof animationNames[number];

interface SpriteMetadata {
  image: string;
  frameSize: [number, number];
  facing: "right";
  floorY: number;
  animations: Record<AnimationName, SpriteAnimation>;
}

interface SpritePoint {
  x: number;
  y: number;
}

interface SpritePose {
  animation: AnimationName;
  frameIndex: number;
  frame: SpriteFrame;
  facing: "left" | "right";
  left: number;
  top: number;
  width: number;
  height: number;
}

const alphaThreshold = 64;

function cacheAlphaMasks(atlas: SpriteMetadata, sheet: ImageData) {
  const masks = new Map<SpriteFrame, Uint8Array>();
  for (const name of animationNames) {
    for (const frame of atlas.animations[name].frames) {
      const [x, y, width, height] = frame.rect;
      const alpha = new Uint8Array(width * height);
      for (let row = 0; row < height; row++) {
        const start = ((y + row) * sheet.width + x) * 4 + 3;
        for (let col = 0; col < width; col++) {
          alpha[row * width + col] = sheet.data[start + col * 4];
        }
      }
      masks.set(frame, alpha);
    }
  }
  return masks;
}

function hitTest(cursor: SpritePoint | null, pose: SpritePose, alpha: Uint8Array) {
  const { animation, frameIndex, facing, left, top, width, height } = pose;
  const local = cursor && { x: cursor.x - left, y: cursor.y - top };
  if (!local) return { animation, frameIndex, facing, local, sprite: null, source: null, hit: false };

  // Keep continuous frame coordinates outside the canvas for proximity queries.
  const [, , frameWidth, frameHeight] = pose.frame.rect;
  const u = local.x * frameWidth / width;
  const v = local.y * frameHeight / height;
  const sprite = { x: (facing === "left" ? frameWidth - u : u) - 0.5, y: v - 0.5 };
  const state = { animation, frameIndex, facing, local, sprite };
  if (local.x < 0 || local.y < 0 || local.x >= width || local.y >= height) {
    return { ...state, source: null, hit: false };
  }

  // Both the cursor and the displayed bounds are in logical pixels, even on HiDPI.
  const column = Math.floor(u);
  const x = facing === "left" ? frameWidth - 1 - column : column;
  const y = Math.floor(v);
  return { ...state, source: { x, y }, hit: alpha[y * frameWidth + x] >= alphaThreshold };
}
