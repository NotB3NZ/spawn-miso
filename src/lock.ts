import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// The marker is unique to one acquisition. Only the contender that removes that
// exact marker may remove the directory, even if several writers spot a crash.
async function recover(directory: string) {
  try {
    if (!(await lstat(directory)).isDirectory()) throw new Error(`Invalid lock directory: ${directory}`);
    const entries = await readdir(directory);
    if (entries.length !== 1) return;
    const marker = /^([1-9]\d*)-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.exec(entries[0]);
    if (!marker) return;
    const pid = Number(marker[1]);
    if (pid > 0x7fffffff) return;
    try {
      process.kill(pid, 0);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") return;
    }
    await unlink(join(directory, entries[0]));
    await rmdir(directory);
  } catch (error) {
    // A different contender may already have removed this acquisition.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export async function withLock<T>(directory: string, operation: () => Promise<T>) {
  const deadline = performance.now() + 5000;
  for (;;) {
    try {
      await mkdir(directory, { mode: 0o700 });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      await recover(directory);
      if (performance.now() >= deadline) {
        throw new Error(`Lock busy: ${directory}. Retry after other operations finish. Check for an abandoned lock before removing it.`);
      }
      await delay(20);
    }
  }
  const marker = join(directory, `${process.pid}-${randomUUID()}`);
  try {
    await writeFile(marker, "", { flag: "wx", mode: 0o600 });
    try {
      return await operation();
    } finally {
      await unlink(marker);
    }
  } finally {
    await rmdir(directory);
  }
}
