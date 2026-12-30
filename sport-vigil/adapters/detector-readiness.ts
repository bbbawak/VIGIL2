import { accessSync, constants, readFileSync, statSync } from "node:fs";
import path from "node:path";

export type DetectorConfiguration =
  | { status: "CONFIGURED"; message: string }
  | { status: "BLOCKED"; message: string };

const blocked = (message: string): DetectorConfiguration => ({ status: "BLOCKED", message });
const file = (name: string) => {
  try { const s = statSync(name); accessSync(name, constants.R_OK); return s.isFile() && s.size > 0; }
  catch { return false; }
};

/** Cheap local prerequisite check, not proof that the models load or inference succeeds.
 * Return only fixed, path-free messages; family accounts must not learn host paths. */
export function detectorConfiguration(env: Record<string, string | undefined> = process.env): DetectorConfiguration {
  const python = env.SPORT_VIGIL_PYTHON, folder = env.VIGIL2_DETECTOR_DIR;
  if (!python || !folder || !path.isAbsolute(python) || !path.isAbsolute(folder))
    return blocked("Analysis is not configured. The operator must install the local detector runtime and both trained models.");
  try { if (!statSync(python).isFile()) throw new Error(); accessSync(python, constants.X_OK); }
  catch { return blocked("The local detector Python executable is missing or not executable. Ask the operator to repair the runtime."); }
  const required = ["config.json", "preprocessor_config.json", "model.safetensors"];
  if (!required.every(name => file(path.join(folder, "players", name))))
    return blocked("The trained player model is missing or incomplete. Ask the operator to restore the player model files.");
  if (!required.every(name => file(path.join(folder, "ball", name))))
    return blocked("The trained ball model is missing or incomplete. Ask the operator to restore the ball model files.");
  try {
    const threshold = JSON.parse(readFileSync(path.join(folder, "ball", "threshold.json"), "utf8"));
    if (!threshold || typeof threshold.score !== "number" || !Number.isFinite(threshold.score) || threshold.score <= 0 || threshold.score >= 1 ||
        (threshold.average !== undefined && (typeof threshold.average !== "number" || !Number.isFinite(threshold.average) || threshold.average < 0 || threshold.average >= 1))) throw new Error();
  } catch { return blocked("The calibrated ball threshold is missing or invalid. Ask the operator to restore the original threshold settings."); }
  return { status: "CONFIGURED", message: "Detector files are configured. Actual inference is verified only when the worker successfully processes a frame." };
}
