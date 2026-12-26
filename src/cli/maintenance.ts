import { createInterface } from "node:readline/promises";

// The installed launcher waits for this process to exit before moving its
// runtime. In particular, Windows cannot replace a running node.exe.
const handoff = { update: 70, uninstall: 71, purge: 72 };
export const installed = process.env.MISO_MANAGED === "1" && Boolean(require("../../package.json").packagedExecutable);
export const installationRequired = "Use the installed spawn-miso command for updates and removal.";

export function requestMaintenance(action: keyof typeof handoff) {
  if (!installed) throw new Error(installationRequired);
  process.exitCode = handoff[action];
}

export async function uninstall(args: string[], interactive: boolean) {
  if (!installed) throw new Error(installationRequired);
  const purge = args.includes("--remove-preferences");
  if (!args.includes("--yes")) {
    if (!interactive) throw new Error("Confirm removal with spawn-miso uninstall --yes.");
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const choice = purge ? "delete saved preferences" : "keep saved preferences";
      const answer = await prompt.question(`Uninstall Miso and ${choice}? [y/N] `);
      if (!/^y(es)?$/i.test(answer.trim())) {
        console.log("Uninstallation cancelled.");
        return;
      }
    } finally {
      prompt.close();
    }
  }
  requestMaintenance(purge ? "purge" : "uninstall");
}
