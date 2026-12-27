import { forAccount } from "@/lib/auth";
import { detectLocalSportFrame } from "@sport-vigil/adapters/local-detector";
import { getAnalysisJob } from "@sport-vigil/analysis-jobs";
import { processMatchVideo } from "@sport-vigil/process";
import { sportSnapshot } from "@sport-vigil/workspace";

export const runtime = "nodejs";
export const maxDuration = 120;

async function post(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    matchId?: string;
    videoSourceId?: string;
    everySec?: number;
    maxFrames?: number;
  };
  if (!body.matchId || !body.videoSourceId) {
    return Response.json({ error: "matchId and videoSourceId are required." }, { status: 400 });
  }
  if ((body.everySec !== undefined && (!Number.isFinite(body.everySec) || body.everySec < .5)) || (body.maxFrames !== undefined && (!Number.isInteger(body.maxFrames) || body.maxFrames < 1 || body.maxFrames > 240))) return Response.json({error:"Invalid sampling interval or frame limit."},{status:400});
  try {
  const job=getAnalysisJob(body.matchId,body.videoSourceId);
  if(job&&["QUEUED","RUNNING","PAUSED"].includes(job.status))return Response.json({error:"A full-match analysis already exists for this recording."},{status:409});
  const result = await processMatchVideo(
    body.matchId,
    body.videoSourceId,
    detectLocalSportFrame,
    { everySec: body.everySec ?? 0.5, maxFrames: body.maxFrames ?? 30 },
  );
  return Response.json({ result, snapshot: sportSnapshot() });
  } catch (error) { return Response.json({error:error instanceof Error ? error.message : "Video processing failed"},{status:400}); }
}

export const POST = forAccount(post);
