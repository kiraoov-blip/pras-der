"""2단계 요금·단가 진단 입력 → data/diag_price.json

1) 판매실적(한전 영업통계 '계약종별 판매실적', 시도·시군구 × 계약종(소), 연간 2016~2025)을 전국·시도(17) × 계약종 묶음(10)으로 집계
   - AMI의 본부 구분은 사업소 관할 기준이라 시도 경계와 다름(예: 대구본부 관할에 경북 일부 포함). 그래서 금액·고객은 시도 기준으로만 둠
   - 고객호수·계약전력은 월별 합계로 공표되므로 ÷12
2) 공개 원가정보(한전 홈페이지 '전기요금 원가정보', 2021년판: 2016~2020 결산, 2025년판: 2020~2024 결산·2025 예산)
3) 송·배전용전기설비 이용규정(2026.7.20) 별표 1·2 단가
사용: python3 scripts/build_diag_price.py <판매실적 xlsx 또는 pkl> data/diag_price.json
"""
import sys, json
import pandas as pd, numpy as np
sys.path.insert(0, __file__.rsplit("/", 1)[0])
from build_diag import GROUPS, HQS, grp

src, out = sys.argv[1], sys.argv[2]
d = pd.read_pickle(src) if src.endswith(".pkl") else pd.read_excel(src, header=4)
d = d[d["시도"].notna() & d["조회기간"].notna()]
SOUTH = {"강남구", "강동구", "송파구", "강서구", "관악구", "영등포구", "구로구", "금천구", "동작구", "서초구", "양천구"}
NORTH = {"의정부시", "구리시", "남양주시", "고양시", "동두천시", "파주시", "포천시", "양평군", "양주시", "가평군", "연천군"}
def hq(sido, sgg):
    s = str(sgg).strip()
    if sido == "서울특별시": return "남서울본부" if s in SOUTH else "서울본부"
    if sido == "경기도": return "경기북부본부" if (s in NORTH or s.split()[0] in NORTH or any(s.startswith(n) for n in NORTH)) else "경기본부"
    return {"부산광역시": "부산울산본부", "울산광역시": "부산울산본부", "대구광역시": "대구본부", "인천광역시": "인천본부", "광주광역시": "광주전남본부",
            "전라남도": "광주전남본부", "대전광역시": "대전세종충남본부", "세종특별자치시": "대전세종충남본부", "충청남도": "대전세종충남본부",
            "강원도": "강원본부", "강원특별자치도": "강원본부", "충청북도": "충북본부", "전라북도": "전북본부", "전북특별자치도": "전북본부",
            "경상북도": "경북본부", "경상남도": "경남본부", "제주특별자치도": "제주본부", "황해북도": "경기북부본부"}[sido]
def g2(t):
    t = str(t).replace("구 ", "").strip()
    if t == "농사용전등": return GROUPS.index("농사용")
    if t.startswith("심야"): return GROUPS.index("심야")
    return grp(t)
SIDO = ["서울특별시", "부산광역시", "대구광역시", "인천광역시", "광주광역시", "대전광역시", "울산광역시", "세종특별자치시", "경기도", "강원도", "충청북도", "충청남도", "전라북도", "전라남도", "경상북도", "경상남도", "제주특별자치도"]
SIDO_S = ["서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종", "경기", "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주"]
norm = {"강원특별자치도": "강원도", "전북특별자치도": "전라북도", "황해북도": "경기도"}
d["sd"] = d["시도"].map(lambda s: SIDO.index(norm.get(s, s)))
d["g"] = d["계약종별(소)"].map(g2)
d["lv"] = d["계약종별(소)"].astype(str).str.contains("저압") | d["계약종별(소)"].isin(["가로등(갑)", "가로등(을)", "농사용(갑)", "심야전력(갑)", "임시전력(갑)", "농사용전등"])
cols = {"고객호수": "cust", "계약전력": "kwc", "판매량": "kwh", "판매수입": "rev", "기본요금": "base", "사용량요금": "energy",
        "기후환경\n요금": "climate", "연료비\n조정액": "fuel", "환경비용\n차감": "envded"}
for c in cols: d[c] = pd.to_numeric(d[c], errors="coerce").fillna(0)
d["kwh_lv"] = np.where(d["lv"], d["판매량"], 0)
years = sorted(int(y) for y in d["조회기간"].unique())
Y = {}
for y in years:
    x = d[d["조회기간"].astype(int) == y]
    t = x.groupby(["sd", "g"])[list(cols) + ["kwh_lv"]].sum()
    o = {}
    for k, c in list(cols.items()) + [("kwh_lv", "kwh_lv")]:
        arr = np.zeros((17, 10))
        for (h, g), v in t[k].items(): arr[int(h), int(g)] = v
        if c in ("cust", "kwc"): arr = arr / 12
        if c in ("kwh", "kwh_lv"): arr = arr / 1e3          # MWh
        if c in ("rev", "base", "energy", "climate", "fuel", "envded"): arr = arr / 1e6   # 백만원
        o[c] = [[round(float(v), 2) for v in row] for row in arr]
    Y[str(y)] = o
# 시군구 × 계약종 묶음(지도용) — 키는 data/korea_map.json 시군구 순서
KM = json.load(open(__file__.rsplit("/", 2)[0] + "/data/korea_map.json", encoding="utf-8"))
SGG = [f"{x['s']} {x['g']}" for x in KM["sgg"]]
SEJ = [k for k in SGG if k.startswith("세종")][0]
d["s"] = d["시도"].map(lambda s: SIDO_S[SIDO.index(norm.get(s, s))])
d["key"] = [f"{s} {str(g).strip()}" for s, g in zip(d["s"], d["시군구"])]
d.loc[d["key"] == "경북 군위군", "key"] = "대구 군위군"
d.loc[d["key"] == "충남 연기군", "key"] = SEJ
d = d[d["key"].isin(SGG)]
SG = {}
for y in years:
    x = d[d["조회기간"].astype(int) == y].groupby(["key", "g"])[["판매량", "판매수입", "고객호수", "계약전력"]].sum()
    arr = {k: np.zeros((len(SGG), 10)) for k in ("kwh", "rev", "cust", "kwc")}
    for (k, g), r in x.iterrows():
        i = SGG.index(k)
        arr["kwh"][i, int(g)] = r["판매량"] / 1e3; arr["rev"][i, int(g)] = r["판매수입"] / 1e6
        arr["cust"][i, int(g)] = r["고객호수"] / 12; arr["kwc"][i, int(g)] = r["계약전력"] / 12
    SG[str(y)] = {k: [[round(float(v), 1) for v in row] for row in a] for k, a in arr.items()}
# 공개 원가정보(억원)
COST = {
 "years": [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025],
 "basis": ["결산"] * 9 + ["예산"],
 "total": [520289, 553528, 612193, 609427, 555358, 671873, 1033952, 1127797, 1214223, 1198176],
 "opex": [510335, 547792, 604138, 602038, 541267, 659761, 1019825, 913659, 876891, 920837],
 "power": [434170, 468441, 522216, 516298, 455757, 569560, 928075, 821358, 781779, 817983],
 "labor": [11858, 11952, 11159, 12684, 12822, 12929, 12824, 12122, 13293, 14386],
 "sga": [20415, 19989, 19954, 21500, 20736, 22967, 23024, 22875, 22932, 21453],
 "dep": [25192, 27251, 28820, 31142, 33398, 34629, 36599, 37879, 39216, 40596],
 "repair": [18700, 20160, 20833, 20414, 18554, 19676, 19303, 19424, 19671, 26418],
 "nonop_cost": [99, 67, 41, 97, 192, 105, 97, 129, 128, 114],
 "tax": [5001, 4020, 5831, 5447, 7422, 7110, 4931, 5269, 5855, 6119],
 "nonop_inc": [10810, 10943, 13565, 12892, 13468, 14223, 16672, 15568, 16745, 17335],
 "unadj": [0, 0, 0, 0, 0, 0, 12395, 209225, 331378, 270990],
 "ret": [15664, 12592, 15749, 14737, 19945, 19121, 13376, 15083, 16717, 17452],
 "base": [369831, 390466, 409053, 423477, 436423, 470949, 508591, 501100, 525684, 548803],
 "ror": [4.24, 3.22, 3.85, 3.48, 4.57, 4.06, 2.63, 3.01, 3.18, 3.18],
 "revenue": [555289, 559727, 575880, 567508, 562532, 580009, 672968, 840572, 900326, 935988],
 "sales_gwh": [497039, 507746, 526149, 520499, 509270, 533431, 547933, 545966, 549821, 548132],
 "price": [111.72, 110.24, 109.45, 109.03, 110.46, 108.7, 122.8, 154.0, 163.7, 170.8],
 "source": "한전 홈페이지 경영공시 '전기요금 원가정보' 2021년판(2016~2020 결산)·2025년판(2020~2024 결산, 2025 예산). 단위 억원. 미조정액 = 원가연계형 요금제(기후환경·연료비조정) 미조정 정산."}
NET = {"source": "송·배전용전기설비 이용규정(2026.7.20) 별표1·2, 부가세 제외",
       "tx_base_kw_month": 667.61, "tx_use": {"수도권": 2.44, "비수도권": 1.42, "제주": 6.95},
       "dx": {"저압": {"base": 1066, "use": 11.33}, "고압": {"base": 548, "use": 3.05}}}
o = {"source": "한전 영업통계 '계약종별 판매실적'(시도·시군구, 연간). 고객·계약전력은 월평균, 판매량 MWh, 금액 백만원.",
     "years": years, "groups": GROUPS, "sido": SIDO_S, "y": Y, "sgg_keys": SGG, "sgg": SG, "cost": COST, "net": NET}
json.dump(o, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
tk = sum(np.array(Y[str(y)]["kwh"]).sum() for y in years[-1:])
print("years", years, "2025 TWh", round(tk / 1e6, 3), "rev 조원", round(np.array(Y["2025"]["rev"]).sum() / 1e6, 2))
