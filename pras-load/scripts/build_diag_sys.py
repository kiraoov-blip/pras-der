"""1단계 보조 자료 → data/diag_sys.json
 - 계통: 총수요(자가용 태양광 포함)·태양광·풍력·순부하(총수요 − 태양광 − 풍력) 계절 × 요일유형 × 24시간 평균, 연·월 최대/최소, 상위 50시간 분포, 저녁 상승폭
 - 기온: 본부 대표 관측소 연평균·냉방도일(24℃)·난방도일(18℃)
 - 생산지수: KOSIS 시도/산업별 광공업생산지수(2020=100, 원지수) 연평균
 - 변전설비: 한국전력통계(제88~95호) '14. 변전설비 현황' 본부별 변압기 용량(MVA, 765~22kV 합계) — [선택] subst.json
사용: python3 scripts/build_diag_sys.py <build> <KOSIS xls> data/diag_sys.json [subst.json]
"""
import sys, re, json
from pathlib import Path
import numpy as np, pandas as pd, holidays
sys.path.insert(0, __file__.rsplit("/", 1)[0])
from build_diag import HQS, SEASON_OF_MONTH

B, KOS, OUT = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
S = pd.read_parquet(B / "sys_hourly.parquet")
S = S[S.index.year <= 2025]
kr = holidays.KR(years=range(2016, 2026))
r1 = lambda a: [round(float(v), 1) for v in a]
sysY = {}
for y, g in S.groupby(S.index.year):
    idx = g.index; day = idx.normalize()
    dt = np.array([2 if (t.weekday() == 6 or t.date() in kr) else (1 if t.weekday() == 5 else 0) for t in day])
    sea = np.array(SEASON_OF_MONTH)[idx.month - 1]
    prof = {}
    for k in ("total", "net", "pv", "wind"):
        v = g[k].fillna(0).to_numpy()
        prof[k] = [[r1([v[(sea == s) & (dt == t) & (idx.hour == h)].mean() for h in range(24)]) for t in range(3)] for s in range(3)]
    tot, net = g.total.to_numpy(), g.net.to_numpy()
    tt, tn = np.argsort(-tot)[:50], np.argsort(-net)[:50]
    nd = net.reshape(-1, 24)
    ramp = [float((nd[i, 17:21].max() - nd[i, 10:15].min())) for i in range(len(nd))]   # 낮 최저(10~14시) → 저녁 최고(17~20시)
    sysY[str(y)] = {
        "prof": prof,
        "peak": [round(float(tot.max()), 1), str(idx[tot.argmax()])[:13]],
        "npeak": [round(float(net.max()), 1), str(idx[net.argmax()])[:13]],
        "nmin": [round(float(net.min()), 1), str(idx[net.argmin()])[:13]],
        "mpeak": r1(g.total.groupby(idx.month).max()), "mnpeak": r1(g.net.groupby(idx.month).max()), "mnmin": r1(g.net.groupby(idx.month).min()),
        "top_h": np.bincount(idx[tt].hour, minlength=24).tolist(), "top_m": np.bincount(idx[tt].month - 1, minlength=12).tolist(),
        "ntop_h": np.bincount(idx[tn].hour, minlength=24).tolist(), "ntop_m": np.bincount(idx[tn].month - 1, minlength=12).tolist(),
        "ramp_avg": round(float(np.mean(ramp)), 1), "ramp_max": round(float(np.max(ramp)), 1), "ramp_p90": round(float(np.percentile(ramp, 90)), 1),
        "energy": [round(float(g.total.sum()) / 1e3, 1), round(float(g.pv.sum()) / 1e3, 1), round(float(g.wind.fillna(0).sum()) / 1e3, 1)],
        "lf": round(float(tot.mean() / tot.max() * 100), 2), "nlf": round(float(net.mean() / net.max() * 100), 2)}
# 기온
T = pd.read_parquet(B / "temp_daily.parquet")
temp = {}
for h in HQS:
    x = T[T.hq == h]
    temp[h] = {str(y): [round(float(g["mean"].mean()), 2), round(float(np.maximum(g["mean"] - 24, 0).sum()), 1), round(float(np.maximum(18 - g["mean"], 0).sum()), 1)]
               for y, g in x.groupby(x.date.dt.year)}
# 생산지수
t = open(KOS, "rb").read().decode("cp949", errors="replace")
R = [[re.sub(r"<[^>]+>", "", c).strip() for c in re.findall(r"<Data[^>]*>(.*?)</Data>", r, re.S)] for r in re.findall(r"<Row[^>]*>(.*?)</Row>", t, re.S)]
hdr = R[1]; body = [r for r in R[2:] if len(r) == len(hdr)]
cols = hdr[4:]; yrs = [int(c[:4]) for c in cols]
prod = {}
for r in body:
    vals = [float(v) if re.fullmatch(r"-?[\d.]+", v) else np.nan for v in r[4:]]
    s = pd.Series(vals, index=yrs).groupby(level=0).mean()
    prod.setdefault(r[0], {})[r[1]] = [None if np.isnan(v) else round(float(v), 2) for v in s.reindex(range(2016, 2026))]
subst = {}
if len(sys.argv) > 4:
    raw = json.load(open(sys.argv[4], encoding="utf-8"))
    subst = {y: {k: v for k, v in o_.items() if k != "계"} for y, o_ in raw.items()}
o = {"subst": subst, "years": sorted(int(y) for y in sysY), "sys": sysY, "temp": temp,
     "prod": prod, "prod_note": "KOSIS 시도/산업별 광공업생산지수(2020=100, 원지수) 월별의 연평균. 국가데이터처 광업제조업동향조사",
     "sys_note": "전력거래소 계통수요·태양광(시장·PPA·자가용 추계), 풍력(연료원별 전력거래량, 2016은 추정). 순부하 = 총수요 − 태양광 − 풍력. 1시 = 00~01시."}
json.dump(o, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
for y in ("2016", "2025"): print(y, sysY[y]["peak"], sysY[y]["npeak"], sysY[y]["nmin"], sysY[y]["ramp_avg"], sysY[y]["energy"])
print("prod", list(prod)[:3], len(prod["전국"]))
