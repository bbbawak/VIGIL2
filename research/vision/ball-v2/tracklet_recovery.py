"""Reject unknowns unless a real local detector proposal is supported by
multiple neighboring frames and at least one precedent verified detector.
No annotations, no positions synthesized, no output chaining."""
import argparse,json,math
from pathlib import Path
import numpy as np
def center(b):return np.array([(b[0]+b[2])/2,(b[1]+b[3])/2])
def support(p,q,dt):
 d=np.linalg.norm(center(p['box'])-center(q['box']))
 sizes=lambda x:math.sqrt(max(1e-9,(x['box'][2]-x['box'][0])*(x['box'][3]-x['box'][1])))
 similarity=min(sizes(p)/sizes(q),sizes(q)/sizes(p))
 return max(0,1-d/(.018+.55*dt))*similarity*min(1,q['confidence']/.12)
def apply(rows,seed,base):
 out={k:dict(v) for k,v in base.items()}
 for i,r in enumerate(rows):
  k=str(r['t'])
  if out[k].get('autoBall') is not None:continue
  scored=[]
  for p in r['candidates']:
   evidence=[];anchor=[]
   for direction in (-1,1):
    s=[];a=[]
    for offset in range(1,5):
     j=i+direction*offset
     if not 0<=j<len(rows):continue
     dt=abs(r['t']-rows[j]['t'])
     q=max((support(p,q,dt) for q in rows[j]['candidates']),default=0)
     s.append(q)
     known=seed[str(rows[j]['t'])].get('autoBall')
     if known is not None:a.append(support(p,dict(box=known,confidence=1),dt))
    evidence.append(s);anchor.append(max(a,default=0))
   left,right=evidence;both=[x for side in evidence for x in side if x>=.32]
   if len(both)<3 or max(left,default=0)<.30 or max(right,default=0)<.30 or max(anchor)<.58:continue
   if p['confidence']<.035 and p['views']<2:continue
   rank=p['confidence']+.27*sum(sorted(both,reverse=True)[:3])/3+.06*min(2,p['views']-1)
   scored.append((rank,p))
  scored.sort(key=lambda a:-a[0])
  if scored and (len(scored)==1 or scored[0][0]-scored[1][0]>=.07):
   s,p=scored[0];out[k]=dict(autoBall=p['box'],state='observed_tracklet_corroborated',confidence=p['confidence'],views=p['views'])
 return out
if __name__=='__main__':
 a=argparse.ArgumentParser();a.add_argument('raw',type=Path);a.add_argument('pred',type=Path);a.add_argument('recovery',type=Path);a.add_argument('out',type=Path);p=a.parse_args()
 data=json.loads(p.pred.read_text());rec=json.loads(p.recovery.read_text());assert data['sourceSha256']==rec['sourceSha256']
 rows=[json.loads(line) for line in p.raw.read_text().splitlines()]
 base=rec['profiles']['detector_plus_component'];assert len(rows)==len(base)
 final=apply(rows,data['profiles']['balanced'],base)
 rec['algorithm']+=' + independent multi-frame corroboration of local detector boxes';rec['profiles']={'combined':final}
 if p.out.exists():raise ValueError('existing receipt')
 p.out.write_text(json.dumps(rec,indent=2))
