export function isProductionRuntime() {
  return process.env.VIGIL_ENV === "production";
}

export function runtimeMode() {
  return isProductionRuntime() ? "production" : "demo";
}

export function operatorToken() {
  return process.env.VIGIL_OPERATOR_TOKEN?.trim() ?? "";
}

export function workerToken() {
  return process.env.VIGIL_WORKER_TOKEN?.trim() ?? "";
}

export function authRequired() {
  return isProductionRuntime() || Boolean(operatorToken());
}

export function resetEnabled() {
  return !isProductionRuntime();
}

/** Developer Validation Lab. Never a production investigator surface. */
export function labAllowed() {
  return !isProductionRuntime();
}

export function productionConfigErrors() {
  const errors: string[] = [];
  if (!isProductionRuntime()) return errors;
  if (!operatorToken()) errors.push("VIGIL_OPERATOR_TOKEN is required.");
  if (!workerToken()) errors.push("VIGIL_WORKER_TOKEN is required.");
  if (!process.env.TWELVE_LABS_API_KEY?.trim()) errors.push("TWELVE_LABS_API_KEY is required.");
  return errors;
}

export { safeNextPath } from "./safe-path";
