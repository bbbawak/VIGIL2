import assert from "node:assert/strict";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, it } from "node:test";
import { embedPassport, passportSummary, savePlayerPhoto } from "./passport";
import { seedAcademyRoster } from "./roster";
import { getSportState, resetSportStoreForTests } from "./store";
import { emptySportState } from "./types";

function isolate() {
  const dir = mkdtempSync(path.join(tmpdir(), "sport-vigil-"));
  process.env.SPORT_VIGIL_DATA_FILE = path.join(dir, "sport-vigil.json");
  process.env.SPORT_VIGIL_UPLOAD_DIR = path.join(dir, "uploads");
  resetSportStoreForTests(emptySportState());
}

async function png() {
  return sharp({ create: { width: 60, height: 120, channels: 3, background: { r: 240, g: 240, b: 240 } } }).png().toBuffer();
}

describe("player passport", () => {
  beforeEach(isolate);
  afterEach(() => {
    resetSportStoreForTests(emptySportState());
    delete process.env.SPORT_VIGIL_DATA_FILE;
    delete process.env.SPORT_VIGIL_UPLOAD_DIR;
  });

  it("stores a re-encoded photo and refuses a non-image", async () => {
    const { players } = seedAcademyRoster();
    const photo = await savePlayerPhoto({ playerId: players[0].id, bytes: await png(), view: "back" });
    assert.equal(photo.view, "back");
    assert.match(photo.path, /\.jpg$/);
    await assert.rejects(savePlayerPhoto({ playerId: players[0].id, bytes: Buffer.from("not an image") }), /not an image/);
  });

  it("keeps embeddings only from the person ReID model", async () => {
    const { players } = seedAcademyRoster();
    await savePlayerPhoto({ playerId: players[0].id, bytes: await png() });
    const refused = await embedPassport(players[0].id, async () => ({ provider: "UNAVAILABLE", reason: "not_osnet", items: [] }));
    assert.equal(refused.stored, 0);
    assert.equal(getSportState().reidEmbeddings.length, 0);
    const stored = await embedPassport(players[0].id, async (images) => ({
      provider: "osnet",
      model: "fake",
      items: images.map(() => ({ ok: true, quality: "usable" as const, vector: [1, 0, 0] })),
    }));
    assert.equal(stored.stored, 1);
    assert.equal(getSportState().reidEmbeddings[0].provider, "osnet");
    assert.equal(passportSummary(players[0].id).photoEmbeddings, 1);
  });
});
