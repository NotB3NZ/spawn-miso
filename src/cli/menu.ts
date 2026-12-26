import { emitKeypressEvents, type Key } from "node:readline";
import { manage, type Action } from "./lifecycle";
import { readPreferences } from "../config";
import { Customize } from "./customize";

const items = ["Summon Miso", "Dismiss Miso", "Customize Miso", "View Commands", "About Miso", "Exit"];
const cat = [
  "  /\\___/\\   ",
  " (  o o  )  ",
  " =\\  ^  /=  ",
  "   )   (  / ",
  "  (  _  )'  ",
  "   '' ''    ",
];
const about = "Miso is an orange American Shorthair mix, recreated as an interactive pixel-art desktop companion.";
const subtitle = "Your little desktop companion.";
const orange = "1;38;5;208";
const amber = "38;5;214";

function wrap(text: string, width: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && line.length + word.length + 1 > width) {
      lines.push(line);
      line = "";
    }
    line += (line ? " " : "") + word;
  }
  return [...lines, line];
}

export async function menu(version: string, commands: string[][], directConfig = false) {
  const { stdin, stdout, env } = process;
  const ansi = env.TERM !== "dumb";
  const color = ansi && env.NO_COLOR === undefined;
  const unicode = ansi && /utf-?8/i.test(env.LC_ALL || env.LC_CTYPE || env.LANG || "");
  const style = (code: string, text: string) => color ? `\x1b[${code}m${text}\x1b[0m` : text;
  const marker = unicode ? "› " : "> ";
  const raw = stdin.isRaw;
  const controller = new AbortController();
  let selected = 0;
  let detail = false;
  let customize: Customize | undefined;
  let status = "Checking Miso...";
  let busy = false;
  let closed = false;

  function draw() {
    const width = Math.max(12, (stdout.columns || 80) - 2);
    const height = stdout.rows || 24;
    const title = style(orange, "MISO SPAWN") + "  " + style("2", "v" + version);
    const lines: string[] = [];
    if (width >= 46 && height >= (customize ? 23 : 21) && !detail) {
      const header = ["", title, subtitle, "", "", ""];
      cat.forEach((line, index) => lines.push(style(orange, line) + "  " + header[index]));
    } else {
      lines.push(title, ...wrap(subtitle, width));
    }
    lines.push("");
    if (customize) {
      lines.push(...customize.draw({
        width, marker, wrap,
        highlight: text => style(orange, text),
        accent: text => style(amber, text),
        dim: text => style("2", text),
      }));
    } else if (detail) {
      lines.push(style(amber, items[selected]), "");
      if (selected === 3) {
        for (const [name, description] of commands) {
          const padding = width >= 76 ? 37 : name.length + 2;
          if (width >= padding + description.length) {
            lines.push(style(amber, name.padEnd(padding)) + description);
          } else {
            lines.push(...wrap(name, width).map(line => style(amber, line)));
            lines.push(...wrap(description, width - 2).map(line => "  " + line));
          }
        }
      } else {
        lines.push(...wrap(about, width));
      }
      lines.push("", style("2", "Esc or Enter to return"));
    } else {
      const dot = unicode ? "● " : "* ";
      lines.push(...wrap(dot + status, width).map(line => style(amber, line)), "");
      items.forEach((item, index) => {
        const active = index === selected;
        const label = (active ? marker : "  ") + item;
        lines.push(active ? style(orange, label) : label);
      });
      const arrows = unicode ? "↑ ↓" : "Up/Down";
      lines.push("", ...wrap(`${arrows} Move   Enter Select   Ctrl+C Exit`, width).map(line => style("2", line)));
    }
    stdout.write((ansi ? "\x1b[H\x1b[2J" : "\n") + lines.join("\r\n") + "\r\n");
  }

  async function update(action: Action) {
    busy = true;
    if (action !== "status") status = action === "start" ? "Summoning Miso..." : "Dismissing Miso...";
    draw();
    try {
      status = await manage(action, undefined, controller.signal);
    } catch (error) {
      status = (error as Error).message;
    }
    busy = false;
    if (!closed) draw();
  }

  async function openCustomization() {
    busy = true;
    try {
      const { preferences, warnings } = await readPreferences();
      customize = new Customize(preferences, warnings);
    } catch (error) {
      if (directConfig) throw error;
      status = (error as Error).message;
    }
    busy = false;
    if (!closed) draw();
  }

  let finish!: () => void;
  let fail!: (error: Error) => void;
  const done = new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; });
  const render = () => {
    try { draw(); } catch (error) { fail(error as Error); }
  };
  function keypress(input: string, key: Key) {
    if (key.ctrl && key.name === "c") return finish();
    if (busy) return;
    if (customize) {
      const result = customize.handle(input, key);
      if (result === true) {
        if (directConfig) return finish();
        customize = undefined;
        void update("status").catch(fail);
      } else if (result instanceof Promise) {
        busy = true;
        void result.then(() => {
          busy = false;
          if (!closed) render();
        }).catch(fail);
      } else render();
      return;
    }
    if (detail) {
      if (key.name === "escape" || key.name === "return") {
        detail = false;
        void update("status").catch(fail);
      }
      return;
    }
    if (key.name === "up") selected = (selected + items.length - 1) % items.length;
    else if (key.name === "down") selected = (selected + 1) % items.length;
    else if (key.name === "return") {
      if (selected === 5) return finish();
      if (selected < 2) return void update(selected === 0 ? "start" : "stop").catch(fail);
      if (selected === 2) return void openCustomization().catch(fail);
      detail = true;
    } else return;
    render();
  }

  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  try {
    emitKeypressEvents(stdin);
    stdin.on("keypress", keypress);
    stdin.once("end", finish);
    stdin.once("error", fail);
    stdout.once("error", fail);
    stdout.on("resize", render);
    for (const signal of signals) process.once(signal, finish);
    stdin.setRawMode(true);
    stdin.resume();
    if (ansi) stdout.write("\x1b[?1049h\x1b[?25l");
    void (directConfig ? openCustomization() : update("status")).catch(fail);
    await done;
  } finally {
    closed = true;
    controller.abort();
    stdin.off("keypress", keypress);
    stdin.off("end", finish);
    stdin.off("error", fail);
    stdout.off("error", fail);
    stdout.off("resize", render);
    for (const signal of signals) process.off(signal, finish);
    stdin.pause();
    if (stdin.isTTY) stdin.setRawMode(raw);
    if (ansi) stdout.write("\x1b[0m\x1b[?25h\x1b[?1049l");
  }
}
