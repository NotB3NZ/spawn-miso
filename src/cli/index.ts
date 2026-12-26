import { manage } from "./lifecycle";
import { menu } from "./menu";

export const version: string = require("../../package.json").version;
export const commands = [
  ["spawn-miso", "Open the interactive menu"],
  ["spawn-miso start", "Summon Miso"],
  ["spawn-miso stop", "Dismiss Miso"],
  ["spawn-miso status", "Check whether Miso is running"],
  ["spawn-miso --help", "Display CLI help"],
  ["spawn-miso --version", "Display the installed version"],
];

export function parse(args: string[], interactive: boolean) {
  if (!args.length) return interactive ? "menu" : "--help";
  const [command] = args;
  if (args.length === 1 && (command === "start" || command === "stop" || command === "status" ||
      command === "--help" || command === "--version")) return command;
  throw new Error("Unknown command or extra arguments. Run spawn-miso --help for usage.");
}

export async function main(args = process.argv.slice(2)) {
  const command = parse(args, Boolean(process.stdin.isTTY && process.stdout.isTTY));
  if (command === "menu") return menu(version, commands);
  if (command === "--help") {
    console.log("MISO SPAWN\n\n" + commands.map(([name, description]) => name.padEnd(22) + description).join("\n"));
  } else if (command === "--version") {
    console.log(version);
  } else {
    console.log(await manage(command));
  }
}
