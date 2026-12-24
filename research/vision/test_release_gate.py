from copy import deepcopy
import unittest
from release_gate import check,CONDITIONS
def fixture():
    rows=[]
    for i in range(30):
        r=dict(clipSha256=f'{i:064x}',matchKey=f'm{i}',targetVisible=100,detectedTarget=100,correctAssigned=100,wrongAssignedVisible=0,wrongAssignedAbsent=0,ballVisible=100,correctBall=100,idSwitches=0,reacquisitions=1,recoveriesSec=[1],conditions=list(CONDITIONS),peakMemoryMiB=800,processingSec=3000,fullMatchDurationSec=5400,hota=1,idf1=1)
        for k in ("licensedEvaluation","youthMatch","frozenBeforeInference","unseenDuringTuning","authorizedPhoneFootage","fullMatchProcessed","humanAdjudicated","noDisallowedPerformanceClaims"):r[k]=True
        rows.append(r)
    return dict(schemaVersion=1,precisionDefinition="human-adjudicated-target-identity",split="frozen-match-holdout",pipelineDigest="a"*64,softwareAndE2EPassed=True,maxIdentitySwitchesPerMatch=0,maxRecoverySec=2,matches=rows)
class ReleaseGateTests(unittest.TestCase):
    def test_hypothetical_passing_fixture(self):self.assertNotEqual(check(fixture())["decision"],"not-ready")
    def test_no_studies_is_not_proof(self):
        f=fixture();f["matches"]=[];self.assertEqual(check(f)["decision"],"not-ready")
    def test_duplicate_clip_cannot_count_as_new_match(self):
        f=fixture();f["matches"][1]["clipSha256"]=f["matches"][0]["clipSha256"]
        with self.assertRaises(ValueError):check(f)
    def test_duplicate_match_different_excerpt_rejected(self):
        f=fixture();f["matches"][1]["matchKey"]=f["matches"][0]["matchKey"]
        with self.assertRaises(ValueError):check(f)
    def test_accepting_wrong_target_when_absent_fails_precision(self):
        f=fixture();f["matches"][0]["wrongAssignedAbsent"]=100;self.assertEqual(check(f)["decision"],"not-ready")
    def test_reused_development_match_fails(self):
        f=fixture();f["matches"][0]["unseenDuringTuning"]=False;self.assertEqual(check(f)["decision"],"not-ready")
    def test_one_severe_swap_cannot_be_hidden_by_average(self):
        f=fixture();f["matches"][0]["idSwitches"]=1;self.assertEqual(check(f)["decision"],"not-ready")
    def test_stalled_recovery_fails(self):
        f=fixture();f["matches"][0]["recoveriesSec"]=[20];self.assertEqual(check(f)["decision"],"not-ready")
    def test_short_clips_not_90_minute_proof(self):
        f=fixture()
        for r in f["matches"]:r["fullMatchDurationSec"]=24
        self.assertEqual(check(f)["decision"],"not-ready")
    def test_missing_footage_approval_fails(self):
        f=fixture();f["matches"][0]["licensedEvaluation"]=False;self.assertEqual(check(f)["decision"],"not-ready")
    def test_bad_count_fails(self):
        f=fixture();f["matches"][0]["correctAssigned"]=101
        with self.assertRaises(ValueError):check(f)
