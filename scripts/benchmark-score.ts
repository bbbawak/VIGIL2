import {readFileSync,statSync} from 'node:fs';import {scoreBenchmark} from '../sport-vigil/benchmark';
const [truth,pred,flag]=process.argv.slice(2);if(!truth||!pred||flag!=='--local-authorized-labels')throw Error('Usage: benchmark-score.ts truth.json predictions.json --local-authorized-labels; only consented local labels, not footage or biometric identity.');
function load(file:string){if(!statSync(file).isFile()||statSync(file).size>64*1024*1024)throw Error('Benchmark JSON must be a regular file at most 64 MiB');return JSON.parse(readFileSync(file,'utf8'));}
console.log(JSON.stringify(scoreBenchmark(load(truth),load(pred)),null,2));
