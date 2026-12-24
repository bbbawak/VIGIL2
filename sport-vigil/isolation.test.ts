import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import path from "path";
import { describe, it } from "node:test";
import { FORBIDDEN_VIGIL_IMPORTS, SPORT_ENTITY_COLLECTION } from "./adapters/vigil-reuse";
import { sportDataFile } from "./store";

const repo = process.cwd();
const root = path.join(repo, "sport-vigil");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (name.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("Sport Vigil isolation", () => {
  it("does not write the VIGIL security store", () => {
    assert.notEqual(path.basename(sportDataFile()), "vigil.json");
    assert.match(path.basename(sportDataFile()), /sport-vigil/);
  });

  it("keeps a sports Entity Search collection off the FIND appearance collection", () => {
    assert.equal(SPORT_ENTITY_COLLECTION, "sport-vigil-player-entities");
    assert.notEqual(SPORT_ENTITY_COLLECTION, "vigil-find-appearances");
  });

  it("does not import FIND pipeline, investigation session, or vigil store", () => {
    const files = walk(root).filter((file) => !file.endsWith(".test.ts"));
    for (const file of files) {
      const imports = readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => /^\s*import\s|^\s*export\s.+from\s/.test(line))
        .join("\n");
      for (const banned of FORBIDDEN_VIGIL_IMPORTS) {
        assert.equal(imports.includes(banned), false, `${path.relative(repo, file)} imports ${banned}`);
      }
      assert.doesNotMatch(imports, /from ["']\.\.\/src\/lib\/store["']/);
      assert.doesNotMatch(imports, /from ["']@\/lib\/store["']/);
      assert.doesNotMatch(imports, /from ["']@\/lib\/find\/pipeline\//);
    }
  });

  it("does not change VIGIL release gates", () => {
    const status = JSON.parse(readFileSync(path.join(repo, "docs/contracts/STATUS.json"), "utf8"));
    assert.equal(status.VIGIL_FIND_STATUS, "PARTIAL");
    assert.notEqual(status.VIGIL_RELEASE_STATUS, "PASS");
    const sport = JSON.parse(readFileSync(path.join(root, "STATUS.json"), "utf8"));
    assert.equal(sport.CONTAMINATES_VIGIL, false);
    assert.equal(sport.SPORT_VIGIL_STATUS, "PARTIAL");
    assert.equal(sport.PHASE_COMPLETE, 2);
    assert.equal(sport.PHASES["2_upload_playback"], "PARTIAL");
    assert.equal(existsSync(path.join(root, "contracts/SPORTS_CONTRACT.md")), true);
  });
});
