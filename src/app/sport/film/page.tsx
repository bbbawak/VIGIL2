import { Suspense } from "react";
import { ParentFilm } from "@/components/sport/ParentFilm";

export const dynamic = "force-dynamic";

export default function SportFilmPage() {
  return (
    <Suspense fallback={<p className="sport-meta">Opening film…</p>}>
      <ParentFilm />
    </Suspense>
  );
}
