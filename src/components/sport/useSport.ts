"use client";

import { useCallback, useEffect, useState } from "react";
import type { AnalystAnswer, SportSnapshot } from "./types";

export function useSport() {
  const [snapshot, setSnapshot] = useState<SportSnapshot | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<AnalystAnswer | null>(null);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/sport");
    const data = (await res.json()) as SportSnapshot & { error?: string };
    if (!res.ok) throw new Error(data.error ?? "Sport workspace failed");
    setSnapshot(data);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/sport", { signal: controller.signal })
      .then(async (res) => {
        const data = (await res.json()) as SportSnapshot & { error?: string };
        if (!res.ok) throw new Error(data.error ?? "Sport workspace failed");
        return data;
      })
      .then(setSnapshot)
      .catch((err: Error) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, []);

  const act = useCallback(async (body: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/sport", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-vigil-light": "1" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as SportSnapshot & { error?: string; answer?: AnalystAnswer; snapshot?: SportSnapshot };
      if (!res.ok) throw new Error(data.error ?? "Action failed");
      if (data.answer && body.action === "ask") setAnswer(data.answer);
      const next = data.snapshot ?? (data.state ? data : undefined);
      if (next) setSnapshot((old) => next.state.detections ? next : {
        ...next,
        state: { ...next.state, detections: old?.state.detections ?? [], ballDetections: old?.state.ballDetections ?? [], tracks: old?.state.tracks ?? [] },
      });
      return data;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
      throw err;
    } finally {
      setBusy(false);
    }
  }, []);

  return { snapshot, error, busy, answer, setAnswer, refresh, act };
}
