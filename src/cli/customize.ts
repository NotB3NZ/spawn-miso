import type { Key } from "node:readline";
import { saveSettings } from "./settings";
import { numericSettings, type NumericKey, type InteractionKey, type Preferences } from "../preferences";

const presets: Record<NumericKey, [string, number][]> = {
  size: [["Small", 72], ["Medium", 108], ["Large", 144], ["Extra large", 216]],
  walkingSpeed: [["Slow", 32], ["Normal", 64], ["Brisk", 96], ["Fast", 160]],
  runningSpeed: [["Gentle", 96], ["Normal", 144], ["Fast", 192], ["Sprint", 288]],
};
const numbers: [NumericKey, string][] = [
  ["size", "Size"], ["walkingSpeed", "Walking speed"], ["runningSpeed", "Running speed"],
];
const toggles: [InteractionKey, string][] = [
  ["licking", "Cursor licking"], ["petting", "Petting"], ["dragging", "Picking up"], ["zoomies", "Zoomies"],
];
const reset = numbers.length + toggles.length;
const back = reset + 1;

function describe(key: NumericKey, value: number) {
  const name = presets[key].find(([, amount]) => amount === value)?.[0] ?? "Custom";
  return `${name} (${value} ${numericSettings[key].unit})`;
}

interface Display {
  width: number;
  marker: string;
  highlight: (text: string) => string;
  accent: (text: string) => string;
  dim: (text: string) => string;
  wrap: (text: string, width: number) => string[];
}

export class Customize {
  private screen: "list" | "presets" | "number" | "reset" = "list";
  private selected = 0;
  private choice = 0;
  private input = "";
  private message = "";
  private saving = false;

  constructor(private preferences: Preferences, private warnings: string[]) {}

  draw({ width, marker, highlight, accent, dim, wrap }: Display) {
    const lines = [accent("Customize Miso"), ""];
    const row = (label: string, active: boolean, value = "") => {
      const prefix = active ? marker : "  ";
      const space = Math.max(2, 22 - label.length);
      const text = prefix + label;
      const name = active ? highlight(text) : text;
      if (!value) lines.push(name);
      else if (text.length + space + value.length <= width) lines.push(name + " ".repeat(space) + accent(value));
      else if (text.length + 2 + value.length <= width) lines.push(name + "  " + accent(value));
      else lines.push(name, "    " + accent(value));
    };
    let controls = "Up/Down Move   Enter Select   Esc Back";
    if (this.screen === "list") {
      numbers.forEach(([key, label], i) => row(label, this.selected === i, describe(key, this.preferences[key])));
      toggles.forEach(([key, label], i) =>
        row(label, this.selected === numbers.length + i, this.preferences.interactions[key] ? "Enabled" : "Disabled"));
      row("Restore defaults", this.selected === reset);
      row("Back", this.selected === back);
    } else if (this.screen === "reset") {
      lines.push("Restore all defaults?", "");
      row("Cancel", this.choice === 0);
      row("Restore defaults", this.choice === 1);
    } else {
      const [key, label] = numbers[this.selected];
      const { min, max, unit } = numericSettings[key];
      lines.push(label + "  " + dim(`${min}-${max} ${unit}`), "");
      if (this.screen === "presets") {
        presets[key].forEach(([, value], i) => row(describe(key, value), this.choice === i));
        row("Custom value", this.choice === presets[key].length);
      } else {
        lines.push(highlight(marker + this.input + "_") + " " + unit);
        controls = "Type a number   Enter Save   Esc Cancel";
      }
    }
    if (this.message) lines.push("", ...wrap(this.message, width).map(accent));
    for (const warning of this.warnings) lines.push(...wrap(warning, width).map(accent));
    lines.push("", ...wrap(controls, width).map(dim));
    return lines;
  }

  private async save(key?: string, value?: string) {
    this.saving = true;
    this.message = "Saving preferences...";
    try {
      const result = await saveSettings(key && value !== undefined ? { key, value } : undefined);
      this.preferences = result.preferences;
      this.warnings = result.warnings;
      this.screen = "list";
      this.message = result.message;
    } catch (error) {
      this.message = (error as Error).message;
    } finally {
      this.saving = false;
    }
  }

  // Return true only when the user leaves the customization screen.
  handle(input: string, key: Key) {
    const name = key.name;
    if (this.saving && name === "return") return false;
    if (!this.saving) this.message = "";
    if (name === "escape") {
      if (this.screen === "list") return true;
      this.screen = this.screen === "number" ? "presets" : "list";
    } else if (this.screen === "number") {
      if (name === "backspace") this.input = this.input.slice(0, -1);
      else if (name === "return") return this.save(numbers[this.selected][0], this.input);
      else if (/^[ -~]$/.test(input) && this.input.length < 16) this.input += input;
    } else if (name === "up" || name === "down" || name === "left" || name === "right") {
      const step = name === "up" || name === "left" ? -1 : 1;
      if (this.screen === "list") this.selected = (this.selected + step + back + 1) % (back + 1);
      else {
        const count = this.screen === "reset" ? 2 : presets[numbers[this.selected][0]].length + 1;
        this.choice = (this.choice + step + count) % count;
      }
    } else if (name === "return") {
      if (this.screen === "reset") {
        if (this.choice === 0) this.screen = "list";
        else return this.save();
      } else if (this.screen === "presets") {
        const key = numbers[this.selected][0];
        const preset = presets[key][this.choice];
        if (preset) return this.save(key, String(preset[1]));
        else {
          this.input = "";
          this.screen = "number";
        }
      } else if (this.selected === back) return true;
      else if (this.selected === reset) {
        this.choice = 0;
        this.screen = "reset";
      } else if (this.selected < numbers.length) {
        const key = numbers[this.selected][0];
        const current = presets[key].findIndex(([, value]) => value === this.preferences[key]);
        this.choice = current === -1 ? presets[key].length : current;
        this.screen = "presets";
      } else {
        const toggle = toggles[this.selected - numbers.length][0];
        return this.save(`interactions.${toggle}`, String(!this.preferences.interactions[toggle]));
      }
    }
    return false;
  }
}
