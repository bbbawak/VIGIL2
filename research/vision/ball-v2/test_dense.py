import unittest
from dense_ball import fuse,candidates
a=[.1,.1,.12,.12]
b=[.8,.8,.82,.82]
def obs(box,confidence=.1,views=1):return dict(box=box,confidence=confidence,views=views)
def rows(*xs):return [dict(t=i/8,candidates=p) for i,p in enumerate(xs)]
class EvidenceTests(unittest.TestCase):
 def test_no_interpolation(self):
  d=candidates(rows([obs(a,.8)],[],[obs(a,.8)]))
  self.assertIsNone(d['balanced']['0.125']['autoBall'])
  self.assertIsNone(d['precision']['0.125']['autoBall'])
 def test_ambiguous(self):
  d=candidates(rows([obs(a,.8),obs(b,.79)]))
  self.assertIsNone(d['balanced']['0.0']['autoBall'])
 def test_weak_isolated(self):self.assertIsNone(candidates(rows([obs(a,.026)]))['balanced']['0.0']['autoBall'])
 def test_cross_view_low_confidence(self):self.assertIsNotNone(candidates(rows([obs(a,.08,3)],[obs(a,.12,3)]))['balanced']['0.0']['autoBall'])
 def test_merge_duplicate_views(self):
  f=fuse([dict(box=a,confidence=.4,view='a'),dict(box=a,confidence=.3,view='b'),dict(box=b,confidence=.2,view='c')])
  self.assertEqual(len(f),2);self.assertEqual(f[0]['views'],2)
if __name__=='__main__':unittest.main()
