#!/usr/bin/env python3
"""OpenDesign upstream model ids for New API channel model_mapping (API-266).

Never reads or prints channel keys. Safe to run with --print-mapping only.

Live mapping (2026-12-22): both New API abilities go to
deepseek-v4.1-flash-1214. deepseek-v4.1-flash-eco still 404s upstream.
"""
from __future__ import annotations

import argparse
import json
import os
import sys

PUBLIC_FLASH = "deepseek-v4.1-flash"
NEWAPI_ECO = "deepseek-v4.1-flash-eco"
OD_FLASH_1214 = "deepseek-v4.1-flash-1214"
# Live OpenDesign channels 404 on both eco ids. Simple-text traffic still
# uses the New API eco ability name, then channel mapping sends that ability
# to the working 1214 Flash id. Do not map back onto eco or plain Flash.
OD_ECO_FALLBACK = OD_FLASH_1214
ALLOWED_ECO = (OD_ECO_FALLBACK,)


def eco_upstream_id() -> str:
    raw = (os.environ.get("CD_OD_ECO_UPSTREAM_MODEL") or OD_ECO_FALLBACK).strip()
    if raw not in ALLOWED_ECO:
        raise SystemExit(
            f"CD_OD_ECO_UPSTREAM_MODEL must be one of {ALLOWED_ECO}, got {raw!r}"
        )
    return raw


def flash_upstream_id() -> str:
    raw = (os.environ.get("CD_OD_FLASH_UPSTREAM_MODEL") or OD_FLASH_1214).strip()
    if raw != OD_FLASH_1214:
        raise SystemExit(
            f"CD_OD_FLASH_UPSTREAM_MODEL must be {OD_FLASH_1214}, got {raw!r}"
        )
    return raw


def mapping_dict() -> dict[str, str]:
    return {
        PUBLIC_FLASH: flash_upstream_id(),
        NEWAPI_ECO: eco_upstream_id(),
    }


def mapping_json() -> str:
    return json.dumps(mapping_dict(), separators=(",", ":"), ensure_ascii=False)


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument(
        "--print-mapping",
        action="store_true",
        help="print model_mapping JSON and exit",
    )
    p.add_argument(
        "--print-flash",
        action="store_true",
        help="print the OpenDesign Flash upstream id",
    )
    p.add_argument(
        "--print-eco",
        action="store_true",
        help="print the configured OpenDesign eco upstream id",
    )
    args = p.parse_args()
    if args.print_flash:
        print(flash_upstream_id())
        return 0
    if args.print_eco:
        print(eco_upstream_id())
        return 0
    print(mapping_json())
    return 0


if __name__ == "__main__":
    sys.exit(main())
