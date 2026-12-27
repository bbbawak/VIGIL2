import { logAccess } from "@sport-vigil/access-log";
import { forAccount } from "@/lib/auth";
import { createReadStream, existsSync, statSync } from "fs";
import { Readable } from "stream";
import { getSportState } from "@sport-vigil/store";

export const runtime = "nodejs";

async function get(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const video = getSportState().videoSources.find((row) => row.id === id);
  if (!video?.storagePath || !existsSync(video.storagePath)) {
    return new Response("Sport media not found", { status: 404 });
  }
  logAccess("VIDEO_OPENED", id);
  const stat = statSync(video.storagePath);
  const range = request.headers.get("range");
  const match = range ? /^bytes=(\d+)-(\d*)$/.exec(range) : null;
  const type = /\.webm$/i.test(video.storagePath) ? "video/webm" : /\.mov$/i.test(video.storagePath) ? "video/quicktime" : "video/mp4";
  const headers = {
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
  };
  if (range && !match) return new Response(null,{status:416,headers:{...headers,"Content-Range":`bytes */${stat.size}`}});
  if (match) {
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]),stat.size-1) : Math.min(stat.size - 1, start + 1024 * 1024 - 1);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= stat.size || end < start) return new Response(null,{status:416,headers:{...headers,"Content-Range":`bytes */${stat.size}`}});
    const stream = Readable.toWeb(createReadStream(video.storagePath, { start, end })) as ReadableStream;
    return new Response(stream, {
      status: 206,
      headers: {
        ...headers,
        "Content-Length": String(end - start + 1),
        "Content-Range": `bytes ${start}-${end}/${stat.size}`,
      },
    });
  }
  const stream = Readable.toWeb(createReadStream(video.storagePath)) as ReadableStream;
  return new Response(stream, {
    headers: { ...headers, "Content-Length": String(stat.size) },
  });
}

export const GET = forAccount(get);
