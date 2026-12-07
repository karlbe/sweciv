"""Dev helper: run the named builders (or the Swedish core set) in order. python rebuild.py [names...]"""
import importlib
import sys
import time

CORE = ["world", "cities", "lenses", "resources", "states", "counties", "infrastructure", "wonders", "towns", "lakes", "citizens", "districts", "catalog"]
for name in sys.argv[1:] or CORE:
    try:
        mod = importlib.import_module(f"pipeline.build.{name}")
    except ModuleNotFoundError:
        print(f"[skip] {name}")
        continue
    t = time.time()
    print(f"[build] {name}", flush=True)
    mod.build()
    print(f"    done in {time.time() - t:.1f}s", flush=True)
