import unittest,numpy as np
from camera_motion_ball import choose
class CameraAssociationTests(unittest.TestCase):
 def test_no_box_no_claim(self):
  rows=[dict(t=i/8,candidates=[]) for i in range(3)];base={str(r['t']):dict(autoBall=None) for r in rows};self.assertEqual(choose(rows,[np.eye(3)]*3,640,480,base),base)
 def test_failed_camera_registration_does_not_replace_existing(self):
  p=dict(box=[.2,.2,.22,.22],confidence=.9,views=3);rows=[dict(t=i/8,candidates=[p]) for i in range(3)];base={str(r['t']):dict(autoBall=p['box']) for r in rows};self.assertEqual(choose(rows,[None,None,None],640,480,base),base)
if __name__=='__main__':unittest.main()
