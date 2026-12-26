import { resetPreferences, setPreference } from "../config";
import { request } from "../control";

const feedback = {
  applied: "applied immediately.",
  deferred: "awaiting a safe transition.",
  away: "saved for the next launch.",
  unconfirmed: "live application could not be confirmed.",
};

export async function saveSettings(edit?: { key: string; value: string }) {
  const saved = edit ? await setPreference(edit.key, edit.value) : await resetPreferences();
  // Never roll back a successful write if the overlay has stopped responding.
  const result = await request("reload").catch(() => "unconfirmed" as const);
  const prefix = edit ? "Saved" : "Defaults restored";
  const message = result === "unconfirmed" ? `${prefix}, but ${feedback[result]}`
    : result === "away" ? `${prefix} for the next launch.`
    : `${prefix} and ${feedback[result]}`;
  return { ...saved, message };
}
