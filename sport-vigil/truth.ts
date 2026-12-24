export type TruthBox = {
  id: string;
  frozen: true;
  frameIndex: number;
  kind: "PLAYER" | "BALL";
  bbox: [number, number, number, number];
  playerId?: string;
  jerseyNumber?: number;
};

export function lockTruth(labels: Array<Omit<TruthBox, "frozen">>): TruthBox[] {
  return labels.map((label) => ({ ...label, frozen: true as const }));
}

/**
 * Model disagreement cannot rewrite human labels.
 * The returned list is the original truth, unchanged.
 */
export function protectTruth(truth: TruthBox[], proposed: TruthBox[]): { labels: TruthBox[]; rejected: number; note: string } {
  return {
    labels: truth.map((label) => ({ ...label })),
    rejected: proposed.length,
    note: "Human labels stay frozen when a model disagrees.",
  };
}

export function writeTruthLabel(store: TruthBox[], label: Omit<TruthBox, "frozen">): TruthBox[] {
  if (store.some((row) => row.id === label.id)) {
    throw new Error("Human truth cannot be modified. Add a new label id or leave the existing one.");
  }
  return [...store, { ...label, frozen: true }];
}

export function detectionScores(
  truth: TruthBox[],
  predicted: Array<{ frameIndex: number; kind: "PLAYER" | "BALL"; bbox: [number, number, number, number] }>,
  iouThreshold = 0.5,
): { precision: number; recall: number; tp: number; fp: number; fn: number } {
  const used = new Set<string>();
  let tp = 0;
  for (const box of predicted) {
    let best: { id: string; score: number } | undefined;
    for (const label of truth) {
      if (used.has(label.id) || label.frameIndex !== box.frameIndex || label.kind !== box.kind) continue;
      const score = iou(label.bbox, box.bbox);
      if (!best || score > best.score) best = { id: label.id, score };
    }
    if (best && best.score >= iouThreshold) {
      used.add(best.id);
      tp += 1;
    }
  }
  const fp = predicted.length - tp;
  const fn = truth.length - tp;
  return {
    tp,
    fp,
    fn,
    precision: predicted.length ? tp / predicted.length : 0,
    recall: truth.length ? tp / truth.length : 0,
  };
}

function iou(a: [number, number, number, number], b: [number, number, number, number]) {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[2], b[2]);
  const y2 = Math.min(a[3], b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
  const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  const union = areaA + areaB - inter;
  return union <= 0 ? 0 : inter / union;
}
