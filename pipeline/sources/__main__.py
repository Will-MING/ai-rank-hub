"""Lightweight smoke-test CLI: python -m pipeline.sources --proxy http://127.0.0.1:7897."""

from __future__ import annotations

import argparse
import time
from collections import Counter
from pathlib import Path

from . import SOURCE_FETCHERS


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Smoke-test AI Rank Hub upstream source adapters.")
    parser.add_argument("--proxy", default=None, help="HTTP proxy URL, e.g. http://127.0.0.1:7897")
    parser.add_argument("--cache-dir", default=None, help="Optional directory to cache raw responses")
    parser.add_argument(
        "--sources",
        nargs="*",
        default=None,
        help="Optional subset of source IDs to run (default: all 10)",
    )
    args = parser.parse_args(argv)

    cache_path = Path(args.cache_dir) if args.cache_dir else None
    selected = args.sources or list(SOURCE_FETCHERS.keys())
    unknown = [s for s in selected if s not in SOURCE_FETCHERS]
    if unknown:
        print(f"Unknown source IDs: {unknown}. Valid: {list(SOURCE_FETCHERS.keys())}")
        return 2

    all_ok = True
    for sid in selected:
        fn = SOURCE_FETCHERS[sid]
        t0 = time.perf_counter()
        res = fn(args.proxy, cache_path)
        elapsed = time.perf_counter() - t0
        status = "OK" if res.ok else "FAIL"
        if not res.ok:
            all_ok = False
        print(
            f"[{status}] {sid:20s} {elapsed:5.2f}s  raw={res.raw_record_count:5d}  "
            f"obs={len(res.observations):5d}  meta={len(res.metadata):5d}  "
            f"updated={res.upstream_updated_at or '-'}"
        )
        if res.observations:
            counts = Counter(o.metric_id for o in res.observations)
            top_metrics = ", ".join(f"{k}:{v}" for k, v in counts.most_common(6))
            print(f"       metrics: {top_metrics}")
            s = res.observations[0]
            print(f"       sample obs: {s.metric_id} | {s.raw_model_name} = {s.raw_score:.4f}")
        if res.metadata:
            m = next(
                (x for x in res.metadata if x.price_input_per_m is not None or x.output_speed_tps is not None),
                res.metadata[0],
            )
            print(
                f"       sample meta: {m.raw_model_name} | p_in={m.price_input_per_m} "
                f"p_out={m.price_output_per_m} tok_s={m.output_speed_tps} ttft={m.ttft_seconds}"
            )
        if res.error:
            print(f"       note/error: {res.error}")

    return 0 if all_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
