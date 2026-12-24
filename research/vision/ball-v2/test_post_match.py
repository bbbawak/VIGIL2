import unittest,tempfile
from pathlib import Path
from post_match_report import insert,report
class PostMatchTests(unittest.TestCase):
 def test_resume_and_idempotency(self):
  with tempfile.TemporaryDirectory() as tmp:
   p=Path(tmp)/'ledger.json';a=insert(p,'v','m',[0,1],'a',{'0.0':{}})
   self.assertEqual(report(a)['status'],'processing_incomplete')
   self.assertEqual(insert(p,'v','m',[0,1],'a',{'0.0':{}}),a)
   with self.assertRaises(ValueError):insert(p,'v','m',[0,1],'a',{'0.0':{'x':1}})
   b=insert(p,'v','m',[0,1],'b',{'1.0':{}})
   self.assertEqual(report(b)['status'],'complete_evidence_report')
   self.assertEqual(report(b)['eventClaims'],[])
 def test_unconfirmed_ball_no_possession(self):
  d=dict(expectedTimes=[1.],observations={'1.0':{'targetState':'human_confirmed','ballState':'estimated_only'}})
  e=dict(event='possession',startSec=1,endSec=1,evidenceTimestamps=[1],source='human_reviewed',observation='controlled the ball')
  r=report(d,[e]);self.assertEqual(r['eventClaims'],[]);self.assertEqual(len(r['withheld']),1)
 def test_confirmed_coach_example(self):
  d=dict(expectedTimes=[1.],observations={'1.0':{'targetState':'human_confirmed','ballState':'human_confirmed'}})
  e=dict(event='pass',startSec=1,endSec=1,evidenceTimestamps=[1],source='human_reviewed',observation='completed a pass',contextReviewed=True,coachInterpretation='good recognition of a teammate',strength='decision',improvementDrill='scanning before reception')
  r=report(d,[e]);self.assertEqual(r['eventClaims'][0]['source'],'human_reviewed');self.assertFalse(r['distanceSpeed']['available'])
 def test_position_requires_context(self):
  d=dict(expectedTimes=[1.],observations={'1.0':{'targetState':'human_confirmed'}})
  r=report(d,[dict(event='relative_positioning',startSec=1,endSec=1,evidenceTimestamps=[1],source='human_reviewed',observation='positioning')]);self.assertEqual(r['eventClaims'],[])
if __name__=='__main__':unittest.main()
