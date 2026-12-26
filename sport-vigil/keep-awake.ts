import { spawn } from "node:child_process";

/**
 * Stops a Mac from dozing off while the given process works; it may sleep again as soon as that process ends.
 * Closing the lid or an empty battery still puts it to sleep. Other systems are left alone.
 */
export function keepAwakeWhile(pid: number | undefined) {
  if (!pid || process.platform !== "darwin") return undefined;
  const helper = spawn("/usr/bin/caffeinate", ["-i", "-w", String(pid)], { stdio: "ignore", env: {} as NodeJS.ProcessEnv });
  helper.on("error", () => undefined);
  helper.unref();
  return helper;
}
