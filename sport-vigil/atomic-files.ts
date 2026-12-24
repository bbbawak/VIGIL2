import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Single-host, durable local volume only. This is not a distributed lock. */
export function withLocalFileLock<T>(file: string, callback: () => T): T {
  const lock = `${file}.lock`;
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const started = Date.now();
  while (true) {
    try { mkdirSync(lock, { mode: 0o700 }); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      // Do not remove a potentially live lock from another process. If a process
      // dies during a disk transaction, an operator must verify its PID and recover.
      if (Date.now() - started > 2_000) throw new Error("Local storage is busy; retry shortly.");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try {
    writeFileSync(path.join(lock, "pid"), String(process.pid), { mode: 0o600 });
    return callback();
  } finally { rmSync(lock, { recursive: true, force: true }); }
}
export function atomicJson(file: string, value: unknown) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    const fd = openSync(temp, "wx", 0o600);
    try { writeFileSync(fd, JSON.stringify(value)); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temp, file);
  } finally { if (existsSync(temp)) rmSync(temp, { force: true }); }
}
