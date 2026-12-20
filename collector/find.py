"""시군구 코드와 단지명 일부로 apartments.yml에 넣을 매칭 정보를 찾는다.

사용법:
    MOLIT_API_KEY=... python collector/find.py 41135 롯데선경 [--months 6]
"""
from __future__ import annotations

import argparse
import datetime as dt
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from collect import kst_today, last_months  # noqa: E402
from molit import Client  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("lawd_cd", help="시군구 5자리 코드 (예: 분당구 41135)")
    ap.add_argument("keyword", help="단지명 일부")
    ap.add_argument("--months", type=int, default=6)
    args = ap.parse_args()

    client = Client()
    seen: Counter = Counter()
    areas: dict = {}
    for ym in last_months(args.months, kst_today()):
        for r in client.fetch("trade", args.lawd_cd, ym):
            if args.keyword in r["name"]:
                k = (r["name"], r["dong"], r["jibun"], r["built"])
                seen[k] += 1
                areas.setdefault(k, set()).add(int(r["area"]))
    if not seen:
        print(f"최근 {args.months}개월 매매에서 '{args.keyword}'를 찾지 못했습니다. --months를 늘려 보세요.")
        return
    print(f"{'단지명':<20} {'법정동':<8} {'지번':<8} {'준공':<6} {'거래':>4}  전용면적(㎡)")
    for (name, dong, jibun, built), n in seen.most_common():
        a = ", ".join(str(x) for x in sorted(areas[(name, dong, jibun, built)]))
        print(f"{name:<20} {dong:<8} {jibun:<8} {built:<6} {n:>4}  {a}")


if __name__ == "__main__":
    main()
