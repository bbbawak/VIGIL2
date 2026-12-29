import { it } from "node:test";
import assert from "node:assert/strict";
import { scoreAstraReview } from "./astra-benchmark";
import type { AstraReport } from "./adapters/astra-video";
const report: AstraReport = { model:"gpt-6.3-astra", status:"UNVERIFIED", coverage:"SAMPLED_ONLY", startSec:10,endSec:20,sampledSeconds:[10,11,12],limitations:[],candidates:[
  {kind:"PASS",tSec:11,evidenceSeconds:[10,11],description:"Pass",quality:"REVIEW_REQUIRED"},
  {kind:"PASS",tSec:11.5,evidenceSeconds:[11,12],description:"Duplicate",quality:"REVIEW_REQUIRED"},
]};
const truth = {startSec:10,endSec:20,exhaustive:true as const, independentlyAnnotated:true as const, events:[{kind:"pass",t:11},{kind:"shot",t:15}]};
it("scores duplicate suggestions as false positives and misses as false negatives",()=>{
  const result=scoreAstraReview(truth, report);
  assert.equal(result.tp,1);assert.equal(result.fp,1);assert.equal(result.fn,1);
  assert.equal(result.precision,.5);assert.equal(result.recall,.5);
});
it("does not allow partial label intervals or claim perfect accuracy on an empty test",()=>{
  assert.throws(()=>scoreAstraReview({...truth,endSec:15}, report),/exact review interval/);
  const empty=scoreAstraReview({...truth,events:[]},{...report,candidates:[]});
  assert.equal(empty.precision,null);assert.equal(empty.recall,null);
});
