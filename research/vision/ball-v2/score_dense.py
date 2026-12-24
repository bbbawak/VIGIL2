"""Read labels only after prediction files have been sealed."""
import argparse,hashlib,json
from pathlib import Path
def iou(a,b):
 if a is None or b is None:return 0.
 x=max(0,min(a[2],b[2])-max(a[0],b[0]))*max(0,min(a[3],b[3])-max(a[1],b[1]))
 return x/max(1e-12,(a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-x)
def score(labels,pred,utrecht=False):
 t=json.loads(labels.read_bytes())
 rows=[]
 for f in t['frames']:
  if utrecht:
   if len(f.get('balls',[]))!=1:continue
   b=f['balls'][0]['box']
  else:b=f.get('ballBox')
  if b is None:continue
  t=float(f['t']);o=pred.get(str(t),{});p=o.get('autoBall')
  rows.append(dict(t=t,iou=round(iou(p,b),4),predicted=p is not None))
 hits=sum(x['iou']>=.25 for x in rows);mistakes=sum(x['predicted'] and x['iou']<.25 for x in rows);abstentions=sum(not x['predicted'] for x in rows)
 return dict(n=len(rows),hits=hits,wrong=mistakes,abstained=abstentions,accepted=sum(x['predicted'] for x in rows),totalFrameObservations=len(pred),totalAccepted=sum(x.get('autoBall') is not None for x in pred.values()),rows=rows)
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('pred',type=Path);p.add_argument('labels',type=Path);p.add_argument('--utrecht',action='store_true');a=p.parse_args();r=json.loads(a.pred.read_bytes())
 print(json.dumps(dict(sourceSha256=r['sourceSha256'],weightsSha256=r['weightsSha256'],labelSha256=hashlib.sha256(a.labels.read_bytes()).hexdigest(),elapsedSec=r['elapsedSec'],frames=r['frames'],peakKiB=r['peakKiB'],profiles={k:score(a.labels,v,a.utrecht) for k,v in r['profiles'].items()}),indent=2))
