"""Post-hoc diagnostic ONLY, after score; oracle not used for any predictions."""
import argparse,json,statistics
from pathlib import Path
from score_dense import iou
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('label',type=Path);p.add_argument('journal',type=Path);p.add_argument('pred',type=Path);p.add_argument('profile');p.add_argument('--utrecht',action='store_true');a=p.parse_args()
 ann=json.loads(a.label.read_text()); pred=json.loads(a.pred.read_text())['profiles'][a.profile]
 raw={str(float(r['t'])):r['candidates'] for r in map(json.loads,a.journal.read_text().splitlines())}
 rows=[]
 for f in ann['frames']:
  b=(f['balls'][0]['box'] if len(f.get('balls',[]))==1 else None) if a.utrecht else f.get('ballBox')
  if b is None:continue
  k=str(float(f['t']));out=pred.get(k,{}).get('autoBall');actual=iou(out,b);propose=raw.get(k,[]);best=max([iou(p['box'],b) for p in propose]+[0.])
  reason='matched' if actual>=.25 else ('candidate-present-but-not-selected' if best>=.25 else 'no-correct-proposal')
  rows.append(dict(t=f['t'],proposalCount=len(propose),bestProposalIoU=round(best,4),chosenIoU=round(actual,4),reason=reason,state='accepted' if out else 'withheld'))
 reasons={s:sum(r['reason']==s for r in rows) for s in ('matched','candidate-present-but-not-selected','no-correct-proposal')}
 print(json.dumps(dict(scope='oracle diagnostic; never an achievable inference score',reasons=reasons,rows=rows),indent=2))
