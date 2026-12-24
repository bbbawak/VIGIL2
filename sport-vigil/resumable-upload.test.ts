import assert from 'node:assert/strict';
import {it} from 'node:test';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {beginUpload,saveUploadChunk,uploadStatus,finishUpload,cancelUpload,CHUNK_BYTES} from './resumable-upload';
import {writeSyntheticPitchClip} from './decode';
import {seedAcademyRoster} from './roster';
import {createMatch} from './match';
import {getSportState,resetSportStoreForTests} from './store';
import {emptySportState} from './types';
const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
it('resumes multi-chunk video, verifies integrity, rejects invalid input and publishes once',()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'sport-upload-'));process.env.SPORT_VIGIL_DATA_FILE=path.join(dir,'state.json');process.env.SPORT_VIGIL_UPLOAD_DIR=path.join(dir,'uploads');
 try{
 resetSportStoreForTests(emptySportState());const seeded=seedAcademyRoster();const match=createMatch({organizationId:seeded.organization.id,name:'Upload test',teams:[]});
 assert.throws(()=>beginUpload('absent','test.mp4',4),/Match not found/);
 assert.throws(()=>beginUpload(match.id,'test.exe',4),/format/);
 assert.throws(()=>beginUpload(match.id,'test.mp4',0),/4 GiB/);
 const clip=path.join(dir,'clip.mp4');assert.equal(writeSyntheticPitchClip(clip,3).ok,true);
 const padding=Buffer.alloc(CHUNK_BYTES);padding.writeUInt32BE(padding.length);padding.write('free',4);
 const media=Buffer.concat([readFileSync(clip),padding]);const a=media.subarray(0,CHUNK_BYTES),b=media.subarray(CHUNK_BYTES);
 const s=beginUpload(match.id,'test.mp4',media.length);assert.equal(s.chunks,2);assert.throws(()=>finishUpload(s.id),/incomplete/);
 assert.throws(()=>saveUploadChunk(s.id,2,b,hash(b)),/index/);assert.throws(()=>saveUploadChunk(s.id,0,a,'bad'),/checksum/);
 saveUploadChunk(s.id,0,a,hash(a));saveUploadChunk(s.id,0,a,hash(a));assert.deepEqual(uploadStatus(s.id).received,[0]);assert.equal(uploadStatus(s.id).digests[0],hash(a));
 const conflict=Buffer.from(a);conflict[0]^=1;assert.throws(()=>saveUploadChunk(s.id,0,conflict,hash(conflict)),/conflicts/);
 saveUploadChunk(s.id,1,b,hash(b));const done=finishUpload(s.id);assert.equal(done.status,'COMPLETE');assert.equal(finishUpload(s.id).videoId,done.videoId);assert.equal(getSportState().videoSources.length,1);
 const bad=beginUpload(match.id,'bad.mp4',4);const data=Buffer.from('oops');saveUploadChunk(bad.id,0,data,hash(data));assert.throws(()=>finishUpload(bad.id),/readable/);assert.equal(cancelUpload(bad.id).status,'CANCELLED');assert.throws(()=>saveUploadChunk(bad.id,0,data,hash(data)),/no longer open/);
 }finally{delete process.env.SPORT_VIGIL_DATA_FILE;delete process.env.SPORT_VIGIL_UPLOAD_DIR;rmSync(dir,{recursive:true,force:true});}
});
