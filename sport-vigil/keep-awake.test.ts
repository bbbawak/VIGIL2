import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import { keepAwakeWhile } from "./keep-awake";

test("the Mac is kept awake only while the work is running", { skip: process.platform !== "darwin" }, async () => {
  const work = spawn("/bin/sleep", ["30"]);
  const helper = keepAwakeWhile(work.pid)!;
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(helper.exitCode, null);
  helper.ref();
  const ended = once(helper, "exit");
  work.kill();
  await ended;
  assert.equal(helper.exitCode, 0);
});

test("nothing is started without a process to wait for", () => assert.equal(keepAwakeWhile(undefined), undefined));
