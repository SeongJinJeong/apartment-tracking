import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "collector"))
from molit import ApiError, parse_items  # noqa: E402
from collect import last_months, matches, month_range, ppp  # noqa: E402
import datetime as dt  # noqa: E402

FX = ROOT / "tests" / "fixtures"


class ParseTest(unittest.TestCase):
    def test_trade_english_fields(self):
        rows, total, n = parse_items((FX / "trade.xml").read_text(), "trade")
        self.assertEqual((total, n), (4, 4))
        self.assertEqual(len(rows), 3)  # 해제 거래 제외
        first = rows[0]
        self.assertEqual(first["price"], 145000)
        self.assertEqual(first["date"], "2026-11-03")
        self.assertEqual(first["area"], 84.97)
        self.assertEqual(first["dong"], "수내동")
        self.assertFalse(first["direct"])
        self.assertTrue(rows[1]["direct"])

    def test_rent_legacy_korean_fields(self):
        rows, total, _ = parse_items((FX / "rent_legacy.xml").read_text(), "rent")
        self.assertEqual(total, 2)
        self.assertEqual(rows[0]["deposit"], 80000)
        self.assertEqual(rows[0]["rent"], 0)
        self.assertEqual(rows[0]["dong"], "수내동")
        self.assertEqual(rows[1]["rent"], 150)

    def test_error_response(self):
        with self.assertRaises(ApiError):
            parse_items((FX / "error.xml").read_text(), "trade")


class HelperTest(unittest.TestCase):
    def test_match(self):
        r = {"name": "롯데선경", "dong": "수내동", "jibun": "35"}
        self.assertTrue(matches(r, {"apt_name": "롯데선경"}))
        self.assertTrue(matches(r, {"apt_name": "선경", "dong": "수내동", "jibun": 35}))
        self.assertFalse(matches(r, {"apt_name": "롯데선경", "dong": "정자동"}))

    def test_months(self):
        self.assertEqual(month_range("202511", "202602"), ["202511", "202512", "202601", "202602"])
        self.assertEqual(last_months(3, dt.date(2026, 1, 5)), ["202511", "202512", "202601"])

    def test_ppp(self):
        self.assertAlmostEqual(ppp(100000, 84.97), 100000 / (84.97 / 3.3058))


if __name__ == "__main__":
    unittest.main()
