"""Resumable evidence ledger for an offline research report. It does not turn
detections into actions. Team position/tactics and coach comments require a
reviewer-confirmed observation or a separately validated event detector."""
import argparse,hashlib,json,os
from pathlib import Path
EVENTS={'possession','pass','shot','goal','assist','defense','off_ball_movement','relative_positioning'}
def atomic(path,value):
 tmp=path.with_suffix('.tmp')
 with tmp.open('x') as f:
  json.dump(value,f,indent=2);f.flush();os.fsync(f.fileno())
 os.replace(tmp,path)
def sha(data):return hashlib.sha256(json.dumps(data,sort_keys=True,separators=(',',':')).encode()).hexdigest()
def state(source,model,expected_timestamps):
 times=sorted(set(map(float,expected_timestamps)))
 return dict(sourceSha256=source,modelDigest=model,expectedTimes=times,chunks={},observations={})
def insert(path,source,model,expected,chunk_id,obs):
 d=json.loads(path.read_text()) if path.exists() else state(source,model,expected)
 if d['sourceSha256']!=source or d['modelDigest']!=model or d['expectedTimes']!=sorted(set(map(float,expected))):raise ValueError('different match/configuration')
 signature=sha(obs)
 if chunk_id in d['chunks']:
  if d['chunks'][chunk_id]!=signature:raise ValueError('different retry')
  return d
 if any(float(t) not in d['expectedTimes'] or t in d['observations'] for t in obs):raise ValueError('duplicate/unexpected time')
 d['chunks'][chunk_id]=signature;d['observations'].update(obs);atomic(path,d);return d
def report(d,evidence=(),calibrated=False):
 complete={float(t) for t in d['observations']}==set(d['expectedTimes']);obs=d['observations']
 if not complete:return dict(status='processing_incomplete',observations=len(obs),expected=len(d['expectedTimes']),eventClaims=[])
 accepted=[];withheld=[]
 for e in evidence:
  kind=e.get('event');start,end=e.get('startSec'),e.get('endSec')
  if kind not in EVENTS or type(start) not in (float,int) or type(end) not in (float,int) or start>end:raise ValueError('invalid event range')
  keys=e.get('evidenceTimestamps',[]);source=e.get('source')
  reason=None
  if source not in ('human_reviewed','validated_event_model') or not e.get('observation'):reason='missing verified event evidence'
  elif not keys or any(str(float(t)) not in obs or not start<=t<=end for t in keys):reason='missing timestamp evidence'
  elif any(obs[str(float(t))].get('targetState')!='human_confirmed' for t in keys):reason='target identity not confirmed at evidence times'
  elif kind in {'possession','pass','shot','goal','assist','defense'} and any(obs[str(float(t))].get('ballState')!='human_confirmed' for t in keys):reason='ball/event evidence not confirmed'
  elif kind in {'relative_positioning','off_ball_movement','defense','pass','assist'} and not e.get('contextReviewed'):reason='team and opponent context not reviewed'
  if reason:withheld.append(dict(event=kind,reason=reason,startSec=start,endSec=end));continue
  accepted.append(dict(event=kind,startSec=start,endSec=end,evidenceTimestamps=keys,observation=e['observation'],source=source,coachInterpretation=e.get('coachInterpretation'),strength=e.get('strength'),improvementDrill=e.get('improvementDrill')))
 return dict(status='complete_evidence_report',observations=len(obs),eventClaims=accepted,withheld=withheld,performanceSummary=[{'event':e['event'],'timeRange':[e['startSec'],e['endSec']],'coachInterpretation':e['coachInterpretation'],'strength':e['strength'],'improvementDrill':e['improvementDrill']} for e in accepted],unknowns=['Player performance and tactics not verified'] if not accepted else [],distanceSpeed={'available':False,'reason':'no verified pitch calibration or distance observations' if not calibrated else 'distance and speed measurements not supplied'},note='Coach observations and model observations must never be confused with verified event labels. Missing possession and passes are unknown, not zero.')
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('ball',type=Path);p.add_argument('ledger',type=Path);p.add_argument('out',type=Path);p.add_argument('--half',action='store_true');a=p.parse_args()
 b=json.loads(a.ball.read_text());o=b['profiles']['detector_plus_component'];times=sorted(map(float,o));digest=sha({'algorithm':b['algorithm'],'weights':b['weightsSha256']});split=len(times)//2
 rows={str(t):dict(targetState='not_verified',ballState=o[str(t)].get('state','unknown'),autoBall=o[str(t)].get('autoBall')) for t in times}
 d=insert(a.ledger,b['sourceSha256'],digest,times,'first-half',{str(t):rows[str(t)] for t in times[:split]})
 if not a.half:d=insert(a.ledger,b['sourceSha256'],digest,times,'second-half',{str(t):rows[str(t)] for t in times[split:]})
 if a.out.exists():raise ValueError('existing receipt')
 a.out.write_text(json.dumps(report(d),indent=2))
