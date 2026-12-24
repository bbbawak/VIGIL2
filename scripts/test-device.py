import importlib.util, pathlib, types, unittest
spec=importlib.util.spec_from_file_location("device", pathlib.Path(__file__).with_name("inference-device.py"))
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
def fake(mps=False,cuda=0):
    return types.SimpleNamespace(backends=types.SimpleNamespace(mps=types.SimpleNamespace(is_available=lambda:mps)),cuda=types.SimpleNamespace(is_available=lambda:cuda>0,device_count=lambda:cuda))
class Device(unittest.TestCase):
    def test_cpu(self): self.assertEqual(module.resolve_device("cpu",fake()),"cpu")
    def test_mps(self): self.assertEqual(module.resolve_device("mps",fake(mps=True)),"mps")
    def test_cuda(self): self.assertEqual(module.resolve_device("cuda:1",fake(cuda=2)),"cuda:1")
    def test_no_silent_fallback(self):
        for name in ["mps","cuda","cuda:3","auto","bogus"]:
            with self.assertRaises(ValueError): module.resolve_device(name,fake())
if __name__=="__main__":unittest.main()
