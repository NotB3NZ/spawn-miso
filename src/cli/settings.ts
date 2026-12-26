import { resetPreferences, setPreference } from "../config";
import { request } from "../control";

export async function saveSettings(edit?: { key: string; value: string }) {
  const saved = edit ? await setPreference(edit.key, edit.value) : await resetPreferences();
  // Never roll back a successful write if the overlay has stopped responding.
  const result = await request("reload").catch(() => "unconfirmed" as const);
  const prefix = edit ? "Saved" : "Defaults restored";
  const feedback = {
    applied: "and applied immediately.",
    deferred: "and awaiting a safe transition.",
    away: "for the next launch.",
    unconfirmed: "but live application could not be confirmed.",
  };
  const separator = result === "unconfirmed" ? ", " : " ";
  return { ...saved, message: prefix + separator + feedback[result] };
}
