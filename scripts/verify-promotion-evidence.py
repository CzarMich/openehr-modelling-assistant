#!/usr/bin/env python3
"""Reject a promotion whose immutable image cohort differs from actual Dev delivery."""
import json,runpy,sys
from pathlib import Path
functions=runpy.run_path(str(Path(__file__).with_name('delivery-images.py')))
def verify(build,dev):
    functions['validate'](build,build.get('revision'))
    functions['validate'](dev,build['revision'])
    if build != dev:raise ValueError('Production cohort differs from the Dev-verified images')
if __name__=='__main__':verify(*[json.loads(Path(p).read_text()) for p in sys.argv[1:]])
