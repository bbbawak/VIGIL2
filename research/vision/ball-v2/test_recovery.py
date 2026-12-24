import unittest
import numpy as np
from blob_recovery import recover
from tracklet_recovery import apply
a=[.1,.1,.12,.12]
class RecoveryTests(unittest.TestCase):
 def test_blank_cannot_be_observed(self):
  b,p=recover(np.zeros((400,640,3),np.uint8),a,a,.5)
  self.assertIsNone(b)
 def test_no_proposal_cannot_be_tracklet(self):
  rows=[{'t':i/8,'candidates':[]} for i in range(5)]
  base={str(x['t']):{'autoBall':None} for x in rows}
  self.assertEqual(apply(rows,base,base),base)
 def test_existing_observations_unchanged(self):
  rows=[{'t':0.,'candidates':[]}];base={'0.0':{'autoBall':a,'state':'observed_detection'}}
  self.assertEqual(apply(rows,base,base),base)
if __name__=='__main__':unittest.main()
