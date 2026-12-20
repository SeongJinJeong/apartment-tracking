"""국토교통부 실거래가 API 클라이언트 (아파트 매매 상세 / 전월세).

응답 필드명은 신규(영문)와 구버전(한글)을 모두 받아들인다.
"""
from __future__ import annotations

import os
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

try:  # OS 인증서 저장소 사용 (python.org 설치본의 인증서 누락 문제 회피)
    import truststore

    truststore.inject_into_ssl()
except ImportError:
    pass

BASE = "https://apis.data.go.kr/1613000"
ENDPOINTS = {
    "trade": f"{BASE}/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev",
    "rent": f"{BASE}/RTMSDataSvcAptRent/getRTMSDataSvcAptRent",
}
ROWS = 1000

# 정규화 키 -> 가능한 원본 필드명
FIELDS = {
    "name": ["aptNm", "아파트"],
    "dong": ["umdNm", "법정동"],
    "jibun": ["jibun", "지번"],
    "seq": ["aptSeq"],
    "area": ["excluUseAr", "전용면적"],
    "year": ["dealYear", "년"],
    "month": ["dealMonth", "월"],
    "day": ["dealDay", "일"],
    "price": ["dealAmount", "거래금액"],
    "floor": ["floor", "층"],
    "built": ["buildYear", "건축년도"],
    "cancel": ["cdealType", "해제여부"],
    "dealing": ["dealingGbn", "거래유형"],
    "deposit": ["deposit", "보증금액"],
    "rent": ["monthlyRent", "월세금액"],
}


class ApiError(RuntimeError):
    pass


def _num(s: str | None) -> float | None:
    if s is None:
        return None
    s = s.replace(",", "").strip()
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _get(item: ET.Element, key: str) -> str | None:
    for tag in FIELDS[key]:
        el = item.find(tag)
        if el is not None and el.text is not None:
            return el.text.strip()
    return None


def parse_items(xml_text: str, kind: str) -> tuple[list[dict], int, int]:
    """XML 응답 -> (정규화된 행, totalCount, 이 페이지의 원본 item 수)."""
    root = ET.fromstring(xml_text)
    code = root.findtext(".//resultCode") or root.findtext(".//returnReasonCode")
    if code is not None and code.strip() not in ("000", "00"):
        msg = root.findtext(".//resultMsg") or root.findtext(".//returnAuthMsg") or ""
        raise ApiError(f"API error {code}: {msg}")
    total = int(_num(root.findtext(".//totalCount")) or 0)
    rows = []
    items = list(root.iter("item"))
    for item in items:
        y, m, d = (_num(_get(item, k)) for k in ("year", "month", "day"))
        area = _num(_get(item, "area"))
        if not (y and m and area):
            continue
        row = {
            "name": (_get(item, "name") or "").strip(),
            "dong": (_get(item, "dong") or "").strip(),
            "jibun": (_get(item, "jibun") or "").strip(),
            "seq": _get(item, "seq") or "",
            "date": f"{int(y):04d}-{int(m):02d}-{int(d or 1):02d}",
            "area": round(area, 2),
            "floor": int(_num(_get(item, "floor")) or 0),
            "built": int(_num(_get(item, "built")) or 0),
        }
        if kind == "trade":
            cancel = (_get(item, "cancel") or "").strip()
            if cancel.upper() == "O":
                continue  # 해제된 거래
            price = _num(_get(item, "price"))
            if not price:
                continue
            row["price"] = int(price)
            row["direct"] = "직거래" in (_get(item, "dealing") or "")
        else:
            dep = _num(_get(item, "deposit"))
            if dep is None:
                continue
            row["deposit"] = int(dep)
            row["rent"] = int(_num(_get(item, "rent")) or 0)
        rows.append(row)
    return rows, total, len(items)


def _key_from_dotenv() -> str | None:
    """로컬 실행용: 프로젝트 루트 .env 의 MOLIT_API_KEY=... 를 읽는다 (.env는 .gitignore 대상)."""
    env = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env")
    if not os.path.exists(env):
        return None
    with open(env, encoding="utf-8") as f:
        for line in f:
            k, sep, v = line.strip().partition("=")
            if sep and k.strip() in ("MOLIT_API_KEY", "KEY"):
                return v.strip().strip('"').strip("'")
    return None


class Client:
    def __init__(self, key: str | None = None, pause: float = 0.15, retries: int = 3):
        key = key or os.environ.get("MOLIT_API_KEY") or _key_from_dotenv()
        if not key:
            raise SystemExit("MOLIT_API_KEY가 필요합니다: 환경변수 또는 프로젝트 루트의 .env 파일에 넣으세요.")
        # Encoding 키(%2B 등 포함)를 넣어도 동작하도록 한 번 디코딩한다. Decoding 키는 '%'가 없어 그대로다.
        self.key = urllib.parse.unquote(key.strip())
        self.pause = pause
        self.retries = retries
        self.calls = 0

    def _request(self, url: str) -> str:
        last = None
        for attempt in range(self.retries):
            try:
                with urllib.request.urlopen(url, timeout=30) as r:
                    self.calls += 1
                    time.sleep(self.pause)
                    return r.read().decode("utf-8")
            except Exception as e:  # 네트워크/일시 오류 재시도
                last = e
                time.sleep(2 * (attempt + 1))
        raise ApiError(f"request failed: {last}")

    def fetch(self, kind: str, lawd_cd: str, ym: str) -> list[dict]:
        """한 시군구 한 달치 전체 거래 (페이지 순회)."""
        out: list[dict] = []
        page = 1
        while True:
            q = urllib.parse.urlencode({
                "serviceKey": self.key,
                "LAWD_CD": lawd_cd,
                "DEAL_YMD": ym,
                "pageNo": page,
                "numOfRows": ROWS,
            })
            text = self._request(f"{ENDPOINTS[kind]}?{q}")
            if not text.lstrip().startswith("<"):
                raise ApiError(f"unexpected response: {text[:200]}")
            rows, total, n = parse_items(text, kind)
            out.extend(rows)
            if page * ROWS >= total or n == 0:
                return out
            page += 1
