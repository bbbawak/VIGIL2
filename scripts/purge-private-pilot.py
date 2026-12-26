"""Explicit OFFLINE erase of the dedicated pilot runtime, not the source project.
Dry run by default. Never follows symbolic links. Does not erase backups.
Stop all web/worker processes (including manually launched processes) first.
"""
import argparse
from pathlib import Path
import shutil
import os
import sys

def inventory(root: Path):
    if root.is_symlink() or not root.is_dir():
        raise ValueError("Expected a real isolated pilot directory")
    root_isolated=root.resolve()
    file_count=bytes_count=0
    for parent, dirs, files in os.walk(root, followlinks=False):
        for name in dirs+files:
            p=Path(parent)/name
            if p.is_symlink() or not p.resolve().is_relative_to(root_isolated):
                raise ValueError("Unexpected link or out-of-root path; refusing erase")
            if p.is_file():
                file_count+=1
                bytes_count+=p.stat().st_size
    return file_count,bytes_count

def purge(root: Path, lock: Path, confirm: str|None=None):
    if root.name!="private-pilot" or root.parent.name!="data" or root.parent.is_symlink() or root.is_symlink():
        raise ValueError("Unexpected runtime root")
    # mkdir is exclusive with start-local.sh. A stale lock must be reviewed manually.
    try: lock.mkdir(mode=0o700)
    except FileExistsError: raise ValueError("Pilot process lock present. Stop all processes and review the lock.")
    (lock/"pid").write_text(str(os.getpid())) # start-local.sh clears a lock whose owner is gone
    try:
        files,size=inventory(root)
        if confirm is None:return {"status":"DRY_RUN","files":files,"bytes":size}
        if confirm!="ERASE_LOCAL_PILOT":raise ValueError("Exact confirmation required")
        shutil.rmtree(root)
        return {"status":"ERASED_LOCAL_RUNTIME","files":files,"bytes":size}
    finally:
        (lock/"pid").unlink(missing_ok=True)
        lock.rmdir()

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--confirm")
    args=parser.parse_args()
    pilot=Path(__file__).resolve().parents[1]
    print("Stop all manual and launcher-started web/worker processes before erasure. This does not erase backups or data outside the configured pilot runtime.")
    try:print(purge(pilot/"data"/"private-pilot",pilot/"data"/"private-pilot-launch.lock",args.confirm))
    except (ValueError,OSError) as e:print(str(e),file=sys.stderr);sys.exit(1)
