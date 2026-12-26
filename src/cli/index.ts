import { manage } from "./lifecycle";
import { menu } from "./menu";
import { readPreferences, resetPreferences, setPreference } from "../config";
import { savedMessage } from "./customize";
import { interactionKeys, numericSettings } from "../preferences";

export const version: string = require("../../package.json").version;
export const commands = [
  ["spawn-miso", "Open the interactive menu"],
  ["spawn-miso start", "Summon Miso"],
  ["spawn-miso stop", "Dismiss Miso"],
  ["spawn-miso status", "Check whether Miso is running"],
  ["spawn-miso config", "Open customization or print preferences"],
  ["spawn-miso config show", "Print preferences as JSON"],
  ["spawn-miso config set <key> <value>", "Save one setting"],
  ["spawn-miso config reset", "Restore all defaults"],
  ["spawn-miso --help", "Display CLI help"],
  ["spawn-miso --version", "Display the installed version"],
];

export function parse(args: string[], interactive: boolean) {
  if (!args.length) return interactive ? "menu" : "--help";
  const [command] = args;
  if (command === "config") {
    if (args.length === 1) return interactive ? "config" : "config show";
    if (args.length === 2 && args[1] === "show") return "config show";
    if (args.length === 2 && args[1] === "reset") return "config reset";
    if (args.length === 4 && args[1] === "set") return "config set";
    throw new Error("Usage: spawn-miso config [show | set <key> <value> | reset]");
  }
  if (args.length === 1 && (command === "start" || command === "stop" || command === "status" ||
      command === "--help" || command === "--version")) return command;
  throw new Error("Unknown command or extra arguments. Run spawn-miso --help for usage.");
}

export async function main(args = process.argv.slice(2)) {
  const command = parse(args, Boolean(process.stdin.isTTY && process.stdout.isTTY));
  if (command === "menu" || command === "config") return menu(version, commands, command === "config");
  if (command === "--help") {
    console.log("MISO SPAWN\n\n" + commands.map(([name, description]) => name.padEnd(37) + description).join("\n"));
    console.log("\nSettings");
    for (const [key, { min, max, unit }] of Object.entries(numericSettings)) {
      console.log(`  ${key.padEnd(25)}${min}-${max} ${unit}`);
    }
    for (const key of interactionKeys) console.log(`  ${("interactions." + key).padEnd(25)}true or false`);
  } else if (command === "config show" || command === "config set" || command === "config reset") {
    const result = command === "config show" ? await readPreferences()
      : command === "config set" ? await setPreference(args[2], args[3]) : await resetPreferences();
    for (const warning of result.warnings) console.error(warning);
    console.log(command === "config show" ? JSON.stringify(result.preferences, null, 2) : savedMessage(command === "config reset"));
  } else if (command === "--version") {
    console.log(version);
  } else {
    console.log(await manage(command));
  }
}
