/** Release gate: local engineering success can never be substituted for
 * independent accuracy, privacy/security review and hosted acceptance. */
import {existsSync,readFileSync} from "node:fs";
import path from "node:path";
type Evidence={authority?:string;independentYouthHoldout?:boolean;authorizedFootage?:boolean;clips?:number;annotatedIdentities?:number;identityF1?:number;falseIdentityAssignments?:number;ballPrecision?:number;ballRecall?:number;eventPrecision?:number;eventRecall?:number;fullLengthLoadTest?:boolean;realMobileAcceptance?:boolean;tenantIsolationReview?:boolean;retentionDeletionReview?:boolean;modelLicenseReview?:boolean;securityReview?:boolean;hostedAcceptance?:boolean};
const file=process.argv[2];const evidence:Evidence=file?JSON.parse(readFileSync(file,"utf8")):{};
const rate=(x:unknown,min:number)=>typeof x==="number"&&Number.isFinite(x)&&x>=min&&x<=1;
const count=(x:unknown,min:number)=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min;
const gates=[
 {gate:"Optimized local build artifact",pass:existsSync(path.join(process.cwd(),".next","BUILD_ID"))},
 {gate:"Independent authorized youth holdout (proposed initial minimum 10 clips, 20 annotated roster identities)",pass:!!evidence.authority&&evidence.independentYouthHoldout===true&&evidence.authorizedFootage===true&&count(evidence.clips,10)&&count(evidence.annotatedIdentities,20)},
 {gate:"Identity target IDF1 ≥ 0.90 and zero false named identity assignments in holdout",pass:rate(evidence.identityF1,.90)&&evidence.falseIdentityAssignments===0},
 {gate:"Ball precision ≥ 0.95 and recall ≥ 0.80 on labeled holdout",pass:rate(evidence.ballPrecision,.95)&&rate(evidence.ballRecall,.8)},
 {gate:"Event precision ≥ 0.95 and recall ≥ 0.80 on labeled holdout",pass:rate(evidence.eventPrecision,.95)&&rate(evidence.eventRecall,.8)},
 {gate:"Actual full-length real match resource/load test",pass:evidence.fullLengthLoadTest===true},
 {gate:"Physical mobile device and browser acceptance",pass:evidence.realMobileAcceptance===true},
 {gate:"Independent multi-tenant authorization, privacy/retention and model license review",pass:evidence.tenantIsolationReview===true&&evidence.retentionDeletionReview===true&&evidence.modelLicenseReview===true&&evidence.securityReview===true},
 {gate:"Authorized persistent host acceptance",pass:evidence.hostedAcceptance===true},
 {gate:"Public multi-tenant application implemented and approved",pass:false}
];
console.log(JSON.stringify({status:"BLOCKED",gates,notes:"Proposed engineering thresholds for discussion, not an industry certification. A submitted evidence file is not independent proof. Public release remains disabled in this single-operator build even with a completed checklist."},null,2));process.exitCode=2;
