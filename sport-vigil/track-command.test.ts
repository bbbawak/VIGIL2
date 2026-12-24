import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseTrackCommand } from "./track-command";
import { busiestFrame, clearestDetection, normalizeLabel, trackClaims, trackForLabel, trackLabels, trackOwners } from "./track-labels";

const roster = [
  { id: "p1", displayName: "James Cole", jerseyNumber: 1 },
  { id: "p10", displayName: "Jordan Davis", jerseyNumber: 10 },
  { id: "p11", displayName: "Ethan Miller", jerseyNumber: 11 },
  { id: "p12", displayName: "Jordan Smith", jerseyNumber: 12 },
];

describe("track labels", () => {
  it("numbers tracks by first appearance and never shares a label", () => {
    const labels = trackLabels([
      { trackId: "sport-track-117", tSec: 8 },
      { trackId: "sport-track-5", tSec: 0 },
      { trackId: "sport-track-41", tSec: 5.5 },
      { trackId: "sport-track-5", tSec: 4.5 },
      { trackId: "sport-track-2", tSec: 0 },
      { tSec: 1 },
    ]);
    assert.deepEqual([...labels.entries()], [
      ["sport-track-2", "P1"],
      ["sport-track-5", "P2"],
      ["sport-track-41", "P3"],
      ["sport-track-117", "P4"],
    ]);
    assert.equal(new Set(labels.values()).size, labels.size);
  });

  it("a new track after a break keeps its own label even when it is the same player", () => {
    const labels = trackLabels([
      { trackId: "a", tSec: 0 },
      { trackId: "b", tSec: 9 },
    ]);
    assert.notEqual(labels.get("a"), labels.get("b"));
  });

  it("reads labels the way people type them", () => {
    for (const text of ["P23", "p23", "P 23", "player 23", "Player #23"]) assert.equal(normalizeLabel(text), "P23", text);
    assert.equal(normalizeLabel("sport-track-23"), undefined);
    assert.equal(normalizeLabel("#23"), undefined);
    const labels = new Map([["sport-track-9", "P23"]]);
    assert.equal(trackForLabel(labels, "p 23"), "sport-track-9");
    assert.equal(trackForLabel(labels, "P24"), undefined);
  });

  it("only verified tracks carry a player's name; possible and rejected ones never do", () => {
    const claims = trackClaims(
      [
        {
          id: "L",
          matchId: "m",
          playerId: "p10",
          appearances: [
            { trackId: "a", startSec: 0, endSec: 2, state: "LOCKED" },
            { trackId: "b", startSec: 4, endSec: 6, state: "PROVISIONAL" },
            { trackId: "c", startSec: 7, endSec: 8, state: "PROVISIONAL", coachDecision: "REJECTED" },
            { trackId: "d", startSec: 9, endSec: 10, state: "PROVISIONAL", coachDecision: "CONFIRMED" },
            { trackId: "e", startSec: 11, endSec: 12, state: "LOCKED", anchor: true },
          ],
        },
        { id: "X", matchId: "other", playerId: "p1", appearances: [{ trackId: "z", startSec: 0, endSec: 1, state: "LOCKED" }] },
      ],
      "m",
    );
    assert.deepEqual(
      claims.map((row) => [row.trackId, row.claim, row.identifiedByPerson]),
      [
        ["a", "VERIFIED", true],
        ["b", "POSSIBLE", false],
        ["c", "NOT_THEM", false],
        ["d", "VERIFIED", false],
        ["e", "VERIFIED", true],
      ],
    );
    assert.deepEqual([...trackOwners(claims).keys()], ["a", "d", "e"]);
  });

  it("finds the frame with the most people to identify a team from", () => {
    assert.equal(
      busiestFrame([
        { trackId: "a", tSec: 0 },
        { trackId: "a", tSec: 1 },
        { trackId: "b", tSec: 1 },
        { tSec: 2 },
        { tSec: 2 },
        { tSec: 2 },
      ]),
      1,
    );
  });

  it("shows the clearest box of a track", () => {
    const rows = [
      { trackId: "t", bbox: [0, 0, 0.1, 0.1] as [number, number, number, number], id: "small" },
      { trackId: "t", bbox: [0, 0, 0.2, 0.3] as [number, number, number, number], id: "big" },
      { trackId: "u", bbox: [0, 0, 0.9, 0.9] as [number, number, number, number], id: "other" },
    ];
    assert.equal(clearestDetection(rows, "t")?.id, "big");
  });
});

describe("track commands", () => {
  it("names a box with a roster player in any order and by name or number", () => {
    for (const text of [
      "P23 is Jordan Davis",
      "p23 is jordan davis",
      "Jordan Davis is P23",
      "P23 is #10",
      "P23 = number 10",
      "P23 is 10",
      "player 23 is Davis",
      "P23 Jordan #10",
    ]) {
      assert.deepEqual(parseTrackCommand(text, roster), { kind: "IDENTIFY", label: "P23", playerId: "p10" }, text);
    }
  });

  it("ignores role words and never treats them as identity", () => {
    assert.deepEqual(parseTrackCommand("P7 is goalkeeper James", roster), { kind: "IDENTIFY", label: "P7", playerId: "p1" });
    assert.deepEqual(parseTrackCommand("P7 is the keeper", roster), { kind: "NEEDS_PLAYER", label: "P7" });
  });

  it("asks instead of guessing when a name fits two players or name and number disagree", () => {
    const shared = parseTrackCommand("P23 is Jordan", roster);
    assert.equal(shared.kind, "AMBIGUOUS_PLAYER");
    assert.deepEqual(shared.kind === "AMBIGUOUS_PLAYER" ? shared.candidates.sort() : [], ["p10", "p12"]);
    assert.equal(parseTrackCommand("P23 is Ethan #10", roster).kind, "AMBIGUOUS_PLAYER");
    assert.deepEqual(parseTrackCommand("P23 is Jordan #12", roster), { kind: "IDENTIFY", label: "P23", playerId: "p12" });
    assert.deepEqual(parseTrackCommand("P23 is #99", roster), { kind: "NEEDS_PLAYER", label: "P23" });
  });

  it("follows and shows boxes by label", () => {
    assert.deepEqual(parseTrackCommand("Follow P18", roster), { kind: "FOLLOW", label: "P18" });
    assert.deepEqual(parseTrackCommand("show P18 and P23", roster), { kind: "SHOW", labels: ["P18", "P23"] });
    assert.deepEqual(parseTrackCommand("P23", roster), { kind: "NEEDS_PLAYER", label: "P23" });
  });

  it("marks a time range it did not apply instead of dropping it", () => {
    for (const text of ["Show P18 and P23 from the last five minutes", "show P18 in the first half", "where was P18 after 12:30"]) {
      const command = parseTrackCommand(text, roster);
      assert.equal(command.kind === "SHOW" && command.timeNotApplied, true, text);
    }
  });

  it("refuses nearby-player questions instead of answering from screen distance", () => {
    for (const text of ["Who was next to P23 during that attack?", "who was near P23", "players beside P23", "who was closest to P23"]) {
      assert.equal(parseTrackCommand(text, roster).kind, "UNSUPPORTED", text);
    }
  });

  it("needs a label to act on", () => {
    assert.equal(parseTrackCommand("Jordan is my son", roster).kind, "UNKNOWN");
    assert.equal(parseTrackCommand("P3 is P4", roster).kind, "UNKNOWN");
  });
});

it('resolves spoken jersey numbers without treating P7 as a jersey or silently choosing duplicate teammates',()=>{
 const rs=[{id:'a',displayName:'Blue',jerseyNumber:7},{id:'b',displayName:'Red',jerseyNumber:7}];
 for(const text of ['follow number seven','Follow #7','track jersey number 7','follow seven'])assert.deepEqual(parseTrackCommand(text,rs),{kind:'FOLLOW_JERSEY',jerseyNumber:7,candidates:['a','b']});
 assert.deepEqual(parseTrackCommand('follow number twenty-one',rs),{kind:'FOLLOW_JERSEY',jerseyNumber:21,candidates:[]});
 assert.deepEqual(parseTrackCommand('follow P7',rs),{kind:'FOLLOW',label:'P7'});
 assert.deepEqual(parseTrackCommand('P23 is number seven',[rs[0]!]),{kind:'IDENTIFY',label:'P23',playerId:'a'});
 assert.equal(parseTrackCommand('P23 is number seven',rs).kind,'AMBIGUOUS_PLAYER');
});
