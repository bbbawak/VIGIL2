import { logAccess } from "@sport-vigil/access-log";
import { forAccount } from "@/lib/auth";
import { createReadStream, existsSync, statSync } from "fs";
import path from "path";
import { Readable } from "stream";
import { reelDir } from "@sport-vigil/reel";
import { getSportState } from "@sport-vigil/store";

export const runtime = "nodejs";

async function get(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const state = getSportState();
  const reel = (state.reels ?? []).find((row) => row.id === id);
  const file = reel?.outputPath;
  if (!reel || reel.status !== "ready" || !file || !existsSync(file) || path.dirname(file) !== reelDir()) {
    return new Response("Reel not found", { status: 404 });
  }
  const player = state.players.find((row) => row.id === reel.playerId);
  const name = `${(player?.displayName ?? "player").replace(/[^\w-]+/g, "_")}-${reel.kind.toLowerCase()}.mp4`;
  const stat = statSync(file);
  const download = new URL(request.url).searchParams.get("download") === "1";
  if (!request.headers.get("range") || !download) logAccess(download ? "HIGHLIGHT_DOWNLOADED" : "HIGHLIGHT_OPENED", id);
  const headers: Record<string, string> = {
    "Content-Type": "video/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
  };
  const range = request.headers.get("range");
  const match = range ? /^bytes=(\d+)-(\d*)$/.exec(range) : null;
  if (range && !match) return new Response(null,{status:416,headers:{...headers,"Content-Range":`bytes */${stat.size}`}});
  if (match) {
    const start = Number(match[1]);
    const end = match[2] ? Math.min(stat.size - 1, Number(match[2])) : Math.min(stat.size - 1, start + 1024 * 1024 - 1);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= stat.size || end < start) return new Response(null,{status:416,headers:{...headers,"Content-Range":`bytes */${stat.size}`}});
    const stream = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
    return new Response(stream, {
      status: 206,
      headers: { ...headers, "Content-Length": String(end - start + 1), "Content-Range": `bytes ${start}-${end}/${stat.size}` },
    });
  }
  const stream = Readable.toWeb(createReadStream(file)) as ReadableStream;
  return new Response(stream, { headers: { ...headers, "Content-Length": String(stat.size) } });
}

export const GET = forAccount(get);
