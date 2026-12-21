#!/usr/bin/env python3
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SCRIPT = ROOT / "od-upstream-models.py"


def run(env):
    merged = os.environ.copy()
    merged.update(env)
    out = subprocess.check_output(
        [sys.executable, str(SCRIPT), "--print-mapping"],
        env=merged,
        text=True,
    )
    return out.strip()


def main() -> int:
    default = run({})
    assert '"deepseek-v4.1-flash":"deepseek-v4.1-flash-1214"' in default, default
    assert '"deepseek-v4.1-flash-eco":"deepseek-v4.1-flash-eco"' in default, default

    eco1214 = run({"CD_OD_ECO_UPSTREAM_MODEL": "deepseek-v4.1-flash-eco-1214"})
    assert '"deepseek-v4.1-flash-eco":"deepseek-v4.1-flash-eco-1214"' in eco1214, eco1214

    bad = subprocess.run(
        [sys.executable, str(SCRIPT), "--print-mapping"],
        env={**os.environ, "CD_OD_ECO_UPSTREAM_MODEL": "not-a-model"},
        text=True,
        capture_output=True,
    )
    assert bad.returncode != 0
    print("test-od-upstream-models.py ok")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
