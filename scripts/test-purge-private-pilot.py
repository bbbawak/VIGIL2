"""Destructive branch tested solely on an empty temporary fixture with fake files."""
import tempfile, importlib.util
from pathlib import Path
s=importlib.util.spec_from_file_location("purge",Path(__file__).with_name("purge-private-pilot.py"))
m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
with tempfile.TemporaryDirectory() as tmp:
    area=Path(tmp)/"data";area.mkdir();root=area/"private-pilot";root.mkdir();lock=area/"private-pilot-launch.lock"
    marker=root/"test.txt";marker.write_text("synthetic")
    other=area/"outside.txt";other.write_text("preserve")
    assert m.purge(root,lock)["status"]=="DRY_RUN" and marker.exists()
    lock.mkdir()
    try:m.purge(root,lock,"ERASE_LOCAL_PILOT");raise AssertionError("active lock must refuse")
    except ValueError:pass
    lock.rmdir()
    link=root/"link";link.symlink_to(other)
    try:m.purge(root,lock,"ERASE_LOCAL_PILOT");raise AssertionError("symlink must refuse")
    except ValueError:pass
    link.unlink()
    assert m.purge(root,lock,"ERASE_LOCAL_PILOT")["status"]=="ERASED_LOCAL_RUNTIME"
    assert not root.exists() and other.read_text()=="preserve"
print("PASS: offline erasure dry run, process-lock refusal, symlink refusal, explicit fixture deletion and outside-file preservation.")
