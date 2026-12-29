import { readFileSync } from "node:fs";
import { scoreAstraReview } from "../sport-vigil/astra-benchmark";
const [labels, report, flag] = process.argv.slice(2);
if (!labels || !report || flag !== "--independent-exhaustive-labels") throw new Error("Usage: scripts/score-astra-review.ts labels.json review.json --independent-exhaustive-labels");
const load = (file: string) => JSON.parse(readFileSync(file, "utf8"));
console.log(JSON.stringify(scoreAstraReview(load(labels),load(report)),null,2));
