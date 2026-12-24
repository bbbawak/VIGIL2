import unittest, numpy as np
from ball_lane import reconcile
from score import score, iou
from continuity_gate import check
from temporal_player import box_values,mask_box
class VisionResearchTests(unittest.TestCase):
    def test_anchors_invalid(self):
        for b in ([0,0,0,1],[0,0,1,float("nan")],[-1,0,.5,.5]):
            with self.assertRaises(ValueError):box_values(b)
    def test_normalized(self):self.assertEqual(box_values([.1,.1,.2,.2]),[.1,.1,.2,.2])
    def test_ambiguous_components_abstain(self):
        a=np.zeros((20,20),bool);a[2:5,2:5]=1;a[12:15,12:15]=1
        self.assertIsNone(mask_box(a))
    def test_empty_mask(self):self.assertIsNone(mask_box(np.zeros((8,8))))
    def test_one_region(self):
        a=np.zeros((10,10));a[2:5,1:4]=1;self.assertEqual(mask_box(a),[.1,.2,.4,.5])
    def test_ball_no_interpolation(self):
        r=reconcile([(0,[(.98,[0,0,.1,.1])]),(.25,[]),(.5,[(.98,[.1,.1,.2,.2])])])
        self.assertIsNone(r["0.25"]["autoBall"])
    def test_isolated_weak_ball_abstains(self):self.assertIsNone(reconcile([(0,[(.08,[0,0,.1,.1])])])["0"]["autoBall"])
    def test_ambiguous_balls_abstain(self):self.assertIsNone(reconcile([(0,[(.8,[0,0,.1,.1]),(.78,[.8,.8,.9,.9])])])["0"]["autoBall"])
    def test_consistent_subthreshold_ball(self):
        b=[.1,.1,.2,.2];self.assertEqual(reconcile([(0,[(.2,b)]),(.25,[(.2,b)])])["0"]["autoBall"],b)
    def test_numpy_predicted_box(self):
        box=np.array([.2,.1,.3,.4]);self.assertEqual(iou(box,box.tolist()),1.)
    def test_blank_flow_cannot_confirm_identity(self):
        frame=np.zeros((48,64),np.uint8)
        self.assertFalse(check(frame,frame,[.1,.1,.6,.6],[.1,.1,.6,.6]))
    def test_seed_excluded_wrong_counted(self):
        a=[0,0,.1,.1];b=[.2,.2,.3,.3];t={"frames":[{"t":i,"box":a} for i in (1,2,3)]};p={"anchor":1,"observations":{"1.0":{"player":a},"2.0":{"player":b}}}
        self.assertEqual(score(t,p,"player","box",.5)["excludingAnchor"],dict(n=2,matched=0,wrong=1,abstained=1))
if __name__=="__main__":unittest.main()
