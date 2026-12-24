import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { voteJersey } from "./jersey";

describe("Sport Vigil jersey vote", () => {
  it("does not blindly majority-vote a conflicting usable read", () => {
    const vote = voteJersey([
      { value: 10, quality: "usable" },
      { value: 10, quality: "usable" },
      { quality: "unusable" },
      { value: 10, quality: "poor" },
      { value: 18, quality: "usable" },
    ]);
    assert.equal(vote.state, "UNKNOWN");
    assert.match(vote.note, /disagrees|Competing/i);
  });

  it("accepts a clean quality-weighted 10", () => {
    const vote = voteJersey([
      { value: 10, quality: "usable" },
      { value: 10, quality: "strong" },
      { quality: "unusable" },
    ]);
    assert.equal(vote.jerseyNumber, 10);
    assert.equal(vote.state, "AGREES");
  });
});
