function createFrameClock({ frames, loop }: SpriteAnimation) {
  let duration = 0;
  const ends = frames.map(frame => {
    duration += frame.durationMs;
    return duration;
  });
  return {
    duration,
    loop,
    count: frames.length,
    start: (index: number) => index === 0 ? 0 : ends[index - 1],
    indexAt(elapsed: number) {
      const position = loop ? elapsed % duration : elapsed;
      const index = ends.findIndex(end => position < end);
      return index === -1 ? frames.length - 1 : index;
    },
  };
}

type FrameClock = ReturnType<typeof createFrameClock>;

class FrameInspector {
  animation: AnimationName = "idle";
  frameIndex = 0;
  facing: SpritePose["facing"] = "right";
  playing = false;
  zoom = 3;
  private elapsed = 0;

  constructor(private clocks: Record<AnimationName, FrameClock>) {}

  advance(delta: number) {
    if (!this.playing) return;
    const clock = this.clocks[this.animation];
    this.elapsed += delta;
    if (!clock.loop && this.elapsed >= clock.duration) this.playing = false;
    this.frameIndex = clock.indexAt(this.elapsed);
  }

  handleKey(key: string) {
    const clock = this.clocks[this.animation];
    if (key === " ") {
      if (!clock.loop && this.elapsed >= clock.duration) this.elapsed = this.frameIndex = 0;
      this.playing = !this.playing;
    } else if (key === "ArrowLeft" || key === "ArrowRight") {
      const step = key === "ArrowLeft" ? -1 : 1;
      this.frameIndex = (this.frameIndex + step + clock.count) % clock.count;
      this.elapsed = clock.start(this.frameIndex);
      this.playing = false;
    } else if (/^[1-6]$/.test(key)) {
      this.animation = animationNames[Number(key) - 1];
      this.frameIndex = this.elapsed = 0;
    } else if (key === "f") {
      this.facing = this.facing === "left" ? "right" : "left";
    } else if (key === "+" || key === "=") {
      this.zoom = Math.min(4, this.zoom + 1);
    } else if (key === "-") {
      this.zoom = Math.max(1, this.zoom - 1);
    } else {
      return false;
    }
    return true;
  }
}
