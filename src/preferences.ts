export const numericSettings = {
  size: { min: 54, max: 216, initial: 108, unit: "px" },
  walkingSpeed: { min: 16, max: 160, initial: 64, unit: "px/s" },
  runningSpeed: { min: 64, max: 320, initial: 192, unit: "px/s" },
};

export const interactionKeys = ["licking", "petting", "dragging", "zoomies"] as const;
export type NumericKey = keyof typeof numericSettings;
export type InteractionKey = typeof interactionKeys[number];
export type Preferences = Record<NumericKey, number> & { interactions: Record<InteractionKey, boolean> };
export type Change = { key: NumericKey; value: number } | { interaction: InteractionKey; value: boolean };

export function defaults(): Preferences {
  return {
    size: numericSettings.size.initial,
    walkingSpeed: numericSettings.walkingSpeed.initial,
    runningSpeed: numericSettings.runningSpeed.initial,
    interactions: { licking: true, petting: true, dragging: true, zoomies: true },
  };
}

function validateNumber(key: NumericKey, value: unknown) {
  const { min, max, unit } = numericSettings[key];
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${key} must be a number from ${min} to ${max} ${unit}.`);
  }
  return value;
}

function validateToggle(key: InteractionKey, value: unknown) {
  if (typeof value !== "boolean") throw new Error(`interactions.${key} must be true or false.`);
  return value;
}

export function parseChange(key: string, input: string): Change {
  if (Object.hasOwn(numericSettings, key)) {
    const setting = key as NumericKey;
    const number = /^\d+(?:\.\d+)?$/.test(input) ? Number(input) : NaN;
    return { key: setting, value: validateNumber(setting, number) };
  }
  const interaction = interactionKeys.find(name => key === `interactions.${name}`);
  if (interaction) {
    const value = input === "true" ? true : input === "false" ? false : undefined;
    return { interaction, value: validateToggle(interaction, value) };
  }
  throw new Error(`Unknown setting "${key}". Use size, walkingSpeed, runningSpeed, or interactions.{licking,petting,dragging,zoomies}.`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Keep the source fields for future schema versions. Only validated values reach Miso.
export function validatePreferences(input: unknown) {
  const preferences = defaults();
  const warnings: string[] = [];
  const fields = isObject(input) ? input : {};
  if (!isObject(input)) warnings.push("Expected a JSON object. Using defaults.");
  const toggles = isObject(fields.interactions) ? fields.interactions : {};
  if ("interactions" in fields && !isObject(fields.interactions)) {
    warnings.push("interactions must be an object. Using default interactions.");
  }
  for (const key of Object.keys(fields)) {
    if (key === "interactions") continue;
    if (!Object.hasOwn(numericSettings, key)) {
      warnings.push(`Unknown setting "${key}" ignored.`);
      continue;
    }
    const setting = key as NumericKey;
    try {
      preferences[setting] = validateNumber(setting, fields[key]);
    } catch (error) {
      warnings.push(`${(error as Error).message} Using ${preferences[setting]}.`);
    }
  }
  for (const key of Object.keys(toggles)) {
    const interaction = interactionKeys.find(name => name === key);
    if (!interaction) {
      warnings.push(`Unknown setting "interactions.${key}" ignored.`);
      continue;
    }
    try {
      preferences.interactions[interaction] = validateToggle(interaction, toggles[key]);
    } catch (error) {
      warnings.push(`${(error as Error).message} Using true.`);
    }
  }
  return { preferences, warnings, fields, toggles };
}
