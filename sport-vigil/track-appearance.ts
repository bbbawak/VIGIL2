import sharp from "sharp";
export type TrackAppearance = number[];
/** Match-scoped shirt-color histogram. Never identifies a child or a team. */
export async function torsoHistogram(image: Buffer, bbox: [number,number,number,number]): Promise<TrackAppearance | undefined> {
  try {
    const data = sharp(image);
    const {width=0,height=0} = await data.metadata();
    const bw=(bbox[2]-bbox[0])*width, bh=(bbox[3]-bbox[1])*height;
    if (bw<8 || bh<24) return undefined;
    const left=Math.max(0,Math.floor(bbox[0]*width+bw*.16));
    const top=Math.max(0,Math.floor(bbox[1]*height+bh*.18));
    const right=Math.min(width,Math.ceil(bbox[2]*width-bw*.16));
    const bottom=Math.min(height,Math.ceil(bbox[1]*height+bh*.53));
    if (right-left<4 || bottom-top<5) return undefined;
    const {data:pixels,info} = await data.extract({left,top,width:right-left,height:bottom-top}).removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
    const hist=Array(9).fill(0) as number[]; // dark, neutral, bright, red, yellow, green, cyan, blue, magenta
    for(let i=0;i<pixels.length;i+=info.channels) {
      const r=pixels[i]!,g=pixels[i+1]!,b=pixels[i+2]!;
      const max=Math.max(r,g,b), min=Math.min(r,g,b), delta=max-min;
      let bin:number;
      if(max<65)bin=0;
      else if(delta/max<.25)bin=max>175?2:1;
      else {
        const hue=((max===r?(g-b)/delta:max===g?2+(b-r)/delta:4+(r-g)/delta)+6)%6;
        bin=3+Math.floor((hue+.5)%6);
      }
      hist[bin]!++;
    }
    const n=hist.reduce((a,b)=>a+b,0); return n>0?hist.map(x=>x/n):undefined;
  } catch { return undefined; }
}
/** Conservative discontinuity signal; missing and ambiguous appearances do not veto. */
export function appearanceConflict(a?: TrackAppearance,b?: TrackAppearance): boolean {
  if(!a || !b || a.length!==9 || b.length!==9 || [...a,...b].some(x=>!Number.isFinite(x)))return false;
  const distance=a.reduce((sum,x,i)=>sum+Math.abs(x-b[i]!),0)/2;
  const dominant=(x:number[])=>x.indexOf(Math.max(...x));
  const ai=dominant(a),bi=dominant(b);
  return ai!==bi && a[ai]!>=.50 && b[bi]!>=.50 && distance>=.70;
}
