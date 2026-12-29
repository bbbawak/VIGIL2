import { it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { reviewAstraClip, validateAstraReport, readAstraFrame, type Clip } from "./adapters/astra-video";

const clip: Clip = { source: "/not/sent/to/openai.mp4", startSec: 70, durationSec: 5, width: 1920, height: 1080, fps: 25 };
const image = "data:image/jpeg;base64,YWJj";
const message = (text: string) => ({ type: "message", content: [{ type: "output_text", text }] });
const candidate = (tSec: number, evidenceSeconds: number[]) => ({ kind: "PASS", tSec, evidenceSeconds, description: "Ball moved between two players." });
it("Astra reads actual requested timestamps, keeps source local, validates evidence and never creates ledger entries", async () => {
  let n = 0, videoId = "";
  const reads: number[] = [];
  const report = await reviewAstraClip(clip, async body => {
    assert.equal(body.store, false);
    assert.equal(body.model, "gpt-6.3-astra");
    assert.deepEqual(body.include, ["reasoning.encrypted_content"]);
    assert.ok(!JSON.stringify(body).includes(clip.source));
    const history = body.input as Record<string, unknown>[];
    if (n++ === 0) {
      videoId = (history[0]!.content as { video_id: string }[])[0]!.video_id;
      return { output: [{ type: "video_metadata_call", call_id: "meta", video_id: videoId }] };
    }
    if (n === 2) {
      const meta = history.at(-1)!;
      assert.equal(meta.type, "video_metadata_call_output");
      assert.deepEqual(meta.output, { duration_seconds: 5, width: 1920, height: 1080, source_fps: 25, has_audio: false });
      return { output: [{ type: "video_read_call", call_id: "read", video_id: videoId, start_seconds: 0, end_seconds: 2,
        modalities: ["frames"], frames: { fps: 2, size: { width: 768, height: 432 } }, compression: 0.05 }] };
    }
    assert.equal(history.at(-1)!.type, "video_read_call_output");
    assert.deepEqual((history.at(-1)!.output as { frames: unknown[] }).frames, [0,.5,1,1.5].map(t => ({ timestamp_seconds: t, image_url: image })));
    return { status: "completed", output: [message(JSON.stringify({ candidates: [candidate(1,[.5,1]), candidate(2,[2,2.5]), candidate(1,[.5,1])], limitations: [] }))] };
  }, async (_, spec) => { reads.push(spec.t); return image; });
  assert.deepEqual(reads, [0,.5,1,1.5]);
  assert.equal(report.status, "UNVERIFIED");
  assert.equal(report.coverage, "SAMPLED_ONLY");
  assert.deepEqual(report.sampledSeconds, [70,70.5,71,71.5]);
  assert.equal(report.candidates.length, 1);
  assert.deepEqual(report.candidates[0]!.evidenceSeconds, [70.5,71]);
  assert.equal(report.candidates[0]!.tSec, 71);
  assert.equal(report.candidates[0]!.quality, "REVIEW_REQUIRED");
});
it("refuses out of range requests and never treats unread frames as evidence", async () => {
  let turns = 0, reads=0;
  const result = await reviewAstraClip(clip, async body => {
    const history = body.input as Record<string, unknown>[];
    if (!turns++) {
      const id = (history[0]!.content as { video_id: string }[])[0]!.video_id;
      return { output: [{ type:"video_read_call", video_id:id, call_id:"bad", start_seconds:0,end_seconds:50,modalities:["frames"],frames:{fps:25,size:{width:768,height:432}} }] };
    }
    assert.equal(typeof history.at(-1)!.output,"string");
    return { output:[message(JSON.stringify({candidates:[candidate(1,[0,1])],limitations:[]}))] };
  }, async () => { reads++; return image; });
  assert.equal(reads,0);
  assert.equal(result.candidates.length,0);
  assert.deepEqual(result.sampledSeconds,[]);
});
it("rejects wrong video identifiers, oversized clips and malformed results", async () => {
  await assert.rejects(reviewAstraClip(clip, async () => ({ output:[{type:"video_read_call",video_id:"different",call_id:"x"}] })), /unknown video/);
  await assert.rejects(reviewAstraClip({...clip,durationSec:90},async()=>{throw Error("Should not call API");}), /Invalid video/);
  assert.throws(()=>validateAstraReport('{"candidates":[]}',clip,[]), /invalid review/);
  const result=validateAstraReport(JSON.stringify({candidates:[candidate(1,[1,1]),candidate(1,[0,4]),{...candidate(1,[0,1]),kind:"FAKE"}],limitations:[]}),clip,[0,1,4]);
  assert.equal(result.candidates.length,0);
});
it("real ffmpeg frame extraction handles a cropped synthetic clip without persisting frames", async () => {
  const dir = mkdtempSync(path.join(tmpdir(),"vigil-astra-"));
  try {
    const source=path.join(dir,"clip.mp4");
    execFileSync("ffmpeg",["-y","-v","error","-f","lavfi","-i","color=c=green:s=320x240:r=10","-t","2","-c:v","mpeg4",source]);
    const frame=await readAstraFrame({source,startSec:0,durationSec:2,width:320,height:240,fps:10},{t:.5,size:{width:128,height:96},crop:{x:20,y:20,width:160,height:120}},new AbortController().signal);
    assert.match(frame,/^data:image\/jpeg;base64,/);
    assert.ok(Buffer.from(frame.split(",")[1]!,"base64").subarray(0,2).equals(Buffer.from([255,216])));
  } finally {rmSync(dir,{recursive:true,force:true});}
});
