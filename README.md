# 아파트 매수 후보 트래커

매수 후보 아파트의 매매가·전세가·전세가율을 국토부 실거래가로 자동 수집하고,
서울 25개 구와 평당가를 비교해 GitHub Pages에 보여줍니다.

- 스펙: [docs/spec.md](docs/spec.md)
- 요구사항: [docs/intent/apartment-tracking.md](docs/intent/apartment-tracking.md)

## 처음 설정

1. **API 키 발급**: [공공데이터포털](https://www.data.go.kr)에서 아래 두 API를 활용 신청합니다.
   - 국토교통부_아파트 매매 실거래가 상세 자료 (15126468)
   - 국토교통부_아파트 전월세 실거래가 자료 (15126474)
   - 마이페이지에서 **일반 인증키(Decoding)**를 복사합니다.
2. **GitHub 저장소 생성** 후 이 폴더를 push합니다.
3. **Settings → Secrets and variables → Actions**에 `MOLIT_API_KEY`(Decoding 키)를 추가합니다.
4. **Settings → Pages → Source**를 **GitHub Actions**로 설정합니다.
5. **Actions → 실거래가 수집 및 배포 → Run workflow**를 실행합니다.
   - 첫 실행은 2006년부터 백필하므로 10~20분 걸립니다. 이후에는 매일 06:00(KST)에 자동 실행됩니다.

## 단지 추가

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
export MOLIT_API_KEY=...            # Decoding 키
.venv/bin/python collector/find.py 41135 롯데선경   # 단지명·법정동·지번 확인
```

확인한 값으로 `apartments.yml`에 항목을 추가하고 push하면 워크플로가 실행되어 반영됩니다.
같은 이름의 단지가 여러 개 나오면 `dong`과 `jibun`으로 좁히세요.

## 로컬 실행

```bash
.venv/bin/python collector/collect.py          # site/data/ 생성 (--skip-seoul로 서울 비교 생략)
cd site && python3 -m http.server 8000         # http://localhost:8000
.venv/bin/python -m unittest discover -s tests # 파서 테스트
```

## 지표 메모

- **평당가**: 전용면적 3.3㎡ 기준입니다. 네이버 등의 공급면적 기준 평당가보다 약 1.3배 높게 나옵니다.
- **서울 구별 값**: 최근 12개월, 전용 76~95㎡ 매매의 중위 평당가(직거래 제외)입니다.
- **전세가율**: 각 월에서 최근 3개월 전세 중위가 ÷ 매매 중위가입니다.
- **해제 거래**는 제외합니다. **직거래**는 기본으로 제외하고 화면에서 포함 여부를 토글할 수 있습니다.
