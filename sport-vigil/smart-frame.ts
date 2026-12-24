/** Conservative post-capture preview. Only confirmed tracks and actual sampled
 * ball candidates influence framing. No interpolation, camera control, identity
 * promotion or analytics are performed here. Always preserve the original edit. */
export type NormalizedBox = [number,number,number,number];
type Person={id:string;trackId?:string;tSec:number;bbox:NormalizedBox};
type Ball={id:string;tSec:number;bbox?:NormalizedBox;observed:boolean;predicted:boolean};
type Claim={trackId:string;playerId:string;startSec:number;endSec:number;identifiedByPerson:boolean;claim:string};
export type Framing={state:"FULL_FIELD"|"PLAYER"|"PLAYER_AND_BALL";box:NormalizedBox;reason:string};
const full=(reason:string):Framing=>({state:"FULL_FIELD",box:[0,0,1,1],reason});
function valid(b:NormalizedBox|undefined):b is NormalizedBox {
 return !!b&&b.length===4&&b.every(x=>Number.isFinite(x)&&x>=0&&x<=1)&&b[0]<b[2]&&b[1]<b[3];
}
export function smartFrame(input:{time:number;playerId?:string;people:Person[];balls:Ball[];claims:Claim[];maxGapSec?:number}):Framing {
 const {time,playerId,claims,people,balls}=input;
 if(!playerId||!Number.isFinite(time)||time<0)return full("Select a confirmed player to frame.");
 const tolerance=Math.min(.75,Math.max(0,input.maxGapSec??.5));
 const active=claims.filter(c=>c.playerId===playerId&&c.identifiedByPerson&&c.claim==="VERIFIED"&&time>=c.startSec&&time<=c.endSec);
 const tracks=new Set(active.map(c=>c.trackId));if(tracks.size!==1)return full("No unique person-confirmed track here; retain the whole field.");
 const track=active[0]!.trackId;
 const conflicting=claims.some(c=>c.trackId===track&&c.playerId!==playerId&&c.claim==="VERIFIED"&&time>=c.startSec&&time<=c.endSec);
 if(conflicting)return full("Conflicting player labels; retain the whole field.");
 const candidates=people.filter(p=>p.trackId===track&&valid(p.bbox)&&Math.abs(p.tSec-time)<=tolerance).sort((a,b)=>Math.abs(a.tSec-time)-Math.abs(b.tSec-time));
 const p=candidates[0];if(!p||candidates.some(c=>c!==p&&Math.abs(c.tSec-p.tSec)<.01))return full("Player observation unavailable or ambiguous; retain the whole field.");
 const seenBalls=balls.filter(b=>b.observed&&!b.predicted&&Math.abs(b.tSec-p.tSec)<.05&&valid(b.bbox));
 const b=seenBalls.length===1?seenBalls[0]!.bbox:undefined;
 const boxes=[p.bbox,...(b?[b]:[])];const x0=Math.min(...boxes.map(b=>b[0])),y0=Math.min(...boxes.map(b=>b[1])),x1=Math.max(...boxes.map(b=>b[2])),y1=Math.max(...boxes.map(b=>b[3]));
 // Preserve the recording's aspect ratio, with no more than 2× zoom and enough context.
 const size=Math.min(1,Math.max(.5,x1-x0+.16,y1-y0+.16));
 const x=Math.max(0,Math.min(1-size,(x0+x1-size)/2)),y=Math.max(0,Math.min(1-size,(y0+y1-size)/2));
 if(size>=.95)return full("Player and candidate are too far apart for a safe crop.");
 return {state:b?"PLAYER_AND_BALL":"PLAYER",box:[x,y,x+size,y+size],reason:b?"Suggested frame includes a person-confirmed player and one unverified ball candidate.":"Suggested frame includes the person-confirmed player; ball not uniquely observed."};
}
