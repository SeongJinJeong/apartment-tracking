"""apartments.yml에 등록된 단지와 서울 25개 구 비교 데이터를 수집해 site/data/에 쓴다.

사용법:
    MOLIT_API_KEY=... python collector/collect.py [--skip-seoul] [--only ID]
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import statistics
import sys
from collections import defaultdict
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).parent))
from molit import Client  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "site" / "data"
CONFIG = ROOT / "apartments.yml"

TRADE_START = "200601"
RENT_START = "201101"
REFRESH_MONTHS = 3          # 신고 지연/해제 반영을 위해 매번 다시 받는 최근 개월 수
SEOUL_MONTHS = 12
BAND = (76, 95)             # 서울 비교 기준 전용면적 대역(㎡)
PYEONG = 3.3058
MIN_COMPLEX_TRADES = 3

SEOUL_GU = {
    "11110": "종로구", "11140": "중구", "11170": "용산구", "11200": "성동구", "11215": "광진구",
    "11230": "동대문구", "11260": "중랑구", "11290": "성북구", "11305": "강북구", "11320": "도봉구",
    "11350": "노원구", "11380": "은평구", "11410": "서대문구", "11440": "마포구", "11470": "양천구",
    "11500": "강서구", "11530": "구로구", "11545": "금천구", "11560": "영등포구", "11590": "동작구",
    "11620": "관악구", "11650": "서초구", "11680": "강남구", "11710": "송파구", "11740": "강동구",
}


def kst_today() -> dt.date:
    return (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=9)).date()


def month_range(start: str, end: str) -> list[str]:
    y, m = int(start[:4]), int(start[4:])
    ey, em = int(end[:4]), int(end[4:])
    out = []
    while (y, m) <= (ey, em):
        out.append(f"{y:04d}{m:02d}")
        m += 1
        if m > 12:
            y, m = y + 1, 1
    return out


def last_months(n: int, today: dt.date) -> list[str]:
    y, m = today.year, today.month
    out = []
    for _ in range(n):
        out.append(f"{y:04d}{m:02d}")
        m -= 1
        if m == 0:
            y, m = y - 1, 12
    return sorted(out)


def matches(row: dict, rule: dict) -> bool:
    if rule["apt_name"] not in row["name"]:
        return False
    if rule.get("dong") and rule["dong"] != row["dong"]:
        return False
    if rule.get("jibun") and str(rule["jibun"]) != row["jibun"]:
        return False
    return True


def load_config() -> list[dict]:
    cfg = yaml.safe_load(CONFIG.read_text(encoding="utf-8")) or {}
    apts = cfg.get("apartments") or []
    for a in apts:
        a["lawd_cd"] = str(a["lawd_cd"])
        a.setdefault("match", {})
        a["match"].setdefault("apt_name", a["name"])
    return apts


def load_apt_file(apt_id: str) -> dict:
    p = DATA / "apt" / f"{apt_id}.json"
    if p.exists():
        return json.loads(p.read_text(encoding="utf-8"))
    return {"trades": [], "rents": [], "fetched": {"trade": [], "rent": []}}


def write_json(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def collect_apartments(client: Client, apts: list[dict], today: dt.date) -> None:
    current = f"{today.year:04d}{today.month:02d}"
    refresh = set(last_months(REFRESH_MONTHS, today))
    states = {a["id"]: load_apt_file(a["id"]) for a in apts}

    by_lawd: dict[str, list[dict]] = defaultdict(list)
    for a in apts:
        by_lawd[a["lawd_cd"]].append(a)

    for lawd, group in by_lawd.items():
        for kind, start, key in (("trade", TRADE_START, "trades"), ("rent", RENT_START, "rents")):
            all_months = month_range(start, current)
            need: dict[str, list[dict]] = defaultdict(list)
            for a in group:
                done = set(states[a["id"]]["fetched"][kind])
                for ym in all_months:
                    if ym not in done or ym in refresh:
                        need[ym].append(a)
            print(f"[{lawd}] {kind}: {len(need)} months to fetch", flush=True)
            for i, ym in enumerate(sorted(need)):
                rows = client.fetch(kind, lawd, ym)
                prefix = f"{ym[:4]}-{ym[4:]}"
                for a in need[ym]:
                    st = states[a["id"]]
                    kept = [r for r in st[key] if not r["date"].startswith(prefix)]
                    kept += [slim(r, kind) for r in rows if matches(r, a["match"])]
                    st[key] = kept
                    if ym not in st["fetched"][kind]:
                        st["fetched"][kind].append(ym)
                if (i + 1) % 24 == 0:
                    print(f"  ... {ym} ({client.calls} calls)", flush=True)
                    for a in group:  # 중간 저장: 백필 도중 실패해도 진행분 보존
                        save_apt(a, states[a["id"]], today)
        for a in group:
            save_apt(a, states[a["id"]], today)


def slim(r: dict, kind: str) -> dict:
    base = {"date": r["date"], "area": r["area"], "floor": r["floor"]}
    if kind == "trade":
        base["price"] = r["price"]
        if r["direct"]:
            base["direct"] = True
    else:
        base["deposit"] = r["deposit"]
        base["rent"] = r["rent"]
    return base


def save_apt(a: dict, st: dict, today: dt.date) -> None:
    st["trades"].sort(key=lambda r: (r["date"], r["area"]))
    st["rents"].sort(key=lambda r: (r["date"], r["area"]))
    st["fetched"]["trade"].sort()
    st["fetched"]["rent"].sort()
    st["meta"] = {
        "id": a["id"], "name": a["name"], "lawd_cd": a["lawd_cd"],
        "match": a["match"], "default_area": a.get("default_area"),
        "updated": today.isoformat(),
    }
    write_json(DATA / "apt" / f"{a['id']}.json", st)


def ppp(price: int, area: float) -> float:
    """전용 3.3㎡당 가격(만원)."""
    return price / (area / PYEONG)


def collect_seoul(client: Client, today: dt.date) -> None:
    months = last_months(SEOUL_MONTHS, today)
    gus = []
    complexes = []
    for lawd, gu in SEOUL_GU.items():
        vals: list[float] = []
        per_cx: dict[tuple, list[float]] = defaultdict(list)
        for ym in months:
            for r in client.fetch("trade", lawd, ym):
                if r["direct"] or not (BAND[0] <= r["area"] < BAND[1]):
                    continue
                v = ppp(r["price"], r["area"])
                vals.append(v)
                per_cx[(r["name"], r["dong"], r["built"])].append(v)
        cx = [
            {"name": n, "dong": d, "built": b, "gu": gu, "count": len(v),
             "ppp": round(statistics.median(v))}
            for (n, d, b), v in per_cx.items() if len(v) >= MIN_COMPLEX_TRADES
        ]
        cx.sort(key=lambda c: -c["count"])
        gus.append({
            "lawd_cd": lawd, "gu": gu, "count": len(vals),
            "ppp": round(statistics.median(vals)) if vals else None,
            "top": [{k: c[k] for k in ("name", "dong", "built", "count", "ppp")} for c in cx[:3]],
        })
        complexes.extend(cx)
        print(f"[seoul] {gu}: {len(vals)} trades, {len(cx)} complexes ({client.calls} calls)", flush=True)
    gus.sort(key=lambda g: -(g["ppp"] or 0))
    write_json(DATA / "seoul.json", {
        "updated": today.isoformat(),
        "period": [months[0], months[-1]],
        "band": list(BAND),
        "gus": gus,
        "complexes": [{k: c[k] for k in ("name", "gu", "dong", "built", "count", "ppp")} for c in complexes],
    })


def write_index(apts: list[dict], today: dt.date) -> None:
    write_json(DATA / "index.json", {
        "updated": today.isoformat(),
        "apartments": [{"id": a["id"], "name": a["name"]} for a in apts],
    })


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-seoul", action="store_true")
    ap.add_argument("--only", help="이 ID의 단지만 수집")
    args = ap.parse_args()

    today = kst_today()
    apts = load_config()
    client = Client()
    targets = [a for a in apts if not args.only or a["id"] == args.only]
    collect_apartments(client, targets, today)
    if not args.skip_seoul:
        collect_seoul(client, today)
    # 설정에서 빠진 단지 파일 정리
    ids = {a["id"] for a in apts}
    for p in (DATA / "apt").glob("*.json"):
        if p.stem not in ids:
            p.unlink()
    write_index(apts, today)
    print(f"done: {client.calls} API calls", flush=True)


if __name__ == "__main__":
    main()
