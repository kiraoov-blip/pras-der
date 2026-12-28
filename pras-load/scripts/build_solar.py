"""태양광 확산 자료 → data/solar.json

입력
  --sys    sys_hourly.parquet (전력거래소 시간별: pv_kpx·pv_ppa·pv_btm·total·net)
  --t2     신재생에너지 보급통계 표2(원별 세부, 시도별 태양광) 파일들 — 파일명 첫 연도가 통계 연도
  --t3     보급통계 표3(시군구별 발전량·누적 보급용량) 파일들
  --map    data/korea_map.json (시군구 이름 맞춤용)
  --price  data/diag_price.json (시도 판매량, 태양광 ÷ 판매량 비율용)
"""
import argparse, json, re
from pathlib import Path
import numpy as np, pandas as pd

SIDO = ["서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종", "경기", "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주"]


def yr_of(p):
    return int(re.search(r"_(20\d\d)_", Path(p).name).group(1))


def read_t2(p):
    x = pd.read_excel(p, sheet_name=None, header=None, engine="calamine")
    v = x[[k for k in x if k.strip().endswith("태양광")][0]]
    hdr = next(i for i in range(len(v)) if str(v.iat[i, 2]).strip() == "전국")
    cols = {str(v.iat[hdr, c]).strip(): c for c in range(v.shape[1])}
    row = lambda pat: next(i for i in range(len(v)) if re.search(pat, str(v.iat[i, 0])))
    g, k = row(r"발전량\(MWh\)"), row(r"누적 보급용량\(kW\)")
    f = lambda r, s: float(v.iat[r, cols[s]]) if s in cols and pd.notna(v.iat[r, cols[s]]) else None
    return {"gen": [f(g, s) for s in SIDO], "cap": [f(k, s) for s in SIDO], "nat_gen": f(g, "전국"), "nat_cap": f(k, "전국")}


def read_t3(p):
    """시군구별 태양광 발전량(MWh)·누적 보급용량(kW). 반환 {(시도, 시군구): (gen, cap)}, 시도 합계"""
    x = pd.read_excel(p, sheet_name=None, header=None, engine="calamine")
    out, tot = {}, {}
    for kind, key in (("gen", "발전량_"), ("cap", "보급용량(발전_누적)_")):
        for name, v in x.items():
            if key not in name: continue
            sd = name.split("_")[-1].strip()
            if sd not in SIDO: continue
            hdr = next(i for i in range(min(len(v), 14)) if str(v.iat[i, 0]).replace(" ", "") == "구분")
            c0 = next(c for c in range(3, v.shape[1]) if pd.notna(v.iat[hdr, c]))
            r = next(i for i in range(hdr + 1, len(v)) if any(str(v.iat[i, c]).strip() == "태양광" for c in range(c0)))
            for c in range(c0, v.shape[1]):
                nm = re.sub(r"\s+", " ", str(v.iat[hdr, c])).strip()
                if not nm or nm == "nan": continue
                val = pd.to_numeric(v.iat[r, c], errors="coerce"); val = float(val) if pd.notna(val) else None
                if c == c0: tot.setdefault(sd, {})[kind] = val
                else: out.setdefault((sd, nm), {})[kind] = val
    return out, tot


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sys", required=True); ap.add_argument("--t2", nargs="+", required=True); ap.add_argument("--t3", nargs="+", required=True)
    ap.add_argument("--map", required=True); ap.add_argument("--price", required=True); ap.add_argument("--out", required=True)
    a = ap.parse_args()
    S = pd.read_parquet(a.sys); S = S[S.index < "2026-01-01"]
    nat = {"years": [], "kpx": [], "ppa": [], "btm": [], "share": [], "pmax": [], "pmax_t": [], "noon": [], "nmin": [], "tmin": []}
    for y, g in S.groupby(S.index.year):
        nat["years"].append(str(y))
        for k, c in (("kpx", "pv_kpx"), ("ppa", "pv_ppa"), ("btm", "pv_btm")): nat[k].append(round(float(g[c].sum()) / 1e6, 3))   # TWh
        nat["share"].append(round(float(g.pv.sum() / g.total.sum() * 100), 2))
        i = g.pv.idxmax(); nat["pmax"].append(round(float(g.pv.max()) / 1e3, 2)); nat["pmax_t"].append(i.strftime("%m-%d %H"))
        spr = g[(g.index.month.isin([3, 4, 5, 9, 10])) & (g.index.weekday < 5) & (g.index.hour.isin([11, 12]))]
        nat["noon"].append(round(float((spr.pv / spr.total).mean() * 100), 1))
        j = g.net.idxmin(); nat["nmin"].append(round(float(g.net.min()) / 1e3, 2)); nat["tmin"].append(j.strftime("%m-%d %H"))
    # 보급통계
    t2 = {yr_of(p): read_t2(p) for p in a.t2}
    t3 = {yr_of(p): read_t3(p) for p in a.t3}
    ys = sorted(set(t2) | set(t3))
    sido = {"names": SIDO, "years": [str(y) for y in ys], "gen": [], "cap": []}
    natb = {"years": [str(y) for y in ys], "gen": [], "cap": []}
    for y in ys:
        if y in t2:
            sido["gen"].append([round(v) if v is not None else None for v in t2[y]["gen"]]); sido["cap"].append([round(v) if v is not None else None for v in t2[y]["cap"]])
            natb["gen"].append(round(t2[y]["nat_gen"])); natb["cap"].append(round(t2[y]["nat_cap"]))
        else:
            tot = t3[y][1]
            g_ = [round(tot[s]["gen"]) if s in tot and tot[s].get("gen") is not None else None for s in SIDO]
            c_ = [round(tot[s]["cap"]) if s in tot and tot[s].get("cap") is not None else None for s in SIDO]
            sido["gen"].append(g_); sido["cap"].append(c_); natb["gen"].append(sum(v or 0 for v in g_)); natb["cap"].append(sum(v or 0 for v in c_))
    # 시군구: 지도 이름에 맞춤
    M = json.load(open(a.map, encoding="utf-8")); keys = [f"{f['s']} {f['g']}" for f in M["sgg"]]
    def norm(s): return re.sub(r"\s+", "", s)
    sgg = {"keys": keys, "years": [], "gen": [], "cap": [], "unmatched": {}}
    for y in sorted(t3):
        d = t3[y][0]; idx = {(sd, norm(nm)): v for (sd, nm), v in d.items()}
        # 구가 나뉜 시(예: 수원시 장안구)는 시 단위로 합침
        agg = {}
        for (sd, nm), v in d.items():
            base = re.sub(r"^(\S+시)\s*\S+구$", r"\1", nm) if re.match(r"^\S+시\s*\S+구$", nm) else nm
            t = agg.setdefault((sd, norm(base)), {"gen": 0, "cap": 0, "n": 0})
            for k in ("gen", "cap"):
                if v.get(k) is not None: t[k] += v[k]
            t["n"] += 1
        gen, cap, miss = [], [], []
        for f in M["sgg"]:
            k = (f["s"], norm(f["g"])); v = idx.get(k) or agg.get(k)
            if v is None and f["g"] == "군위군":   # 2023년 경북 → 대구 편입
                v = idx.get(("경북" if f["s"] == "대구" else "대구", "군위군"))
            if v is None and f["s"] == "세종": v = t3[y][1].get("세종")    # 세종은 시도 = 시군구
            if v is None: miss.append(f"{f['s']} {f['g']}"); gen.append(None); cap.append(None)
            else: gen.append(round(v["gen"]) if v.get("gen") is not None else None); cap.append(round(v["cap"]) if v.get("cap") is not None else None)
        sgg["years"].append(str(y)); sgg["gen"].append(gen); sgg["cap"].append(cap); sgg["unmatched"][str(y)] = miss
        print(y, "시군구 못 맞춘 곳", len(miss), miss[:8])
    # 시도 판매량(MWh) — 태양광 발전량 ÷ 판매량
    P = json.load(open(a.price, encoding="utf-8")); sales = {}
    for y in sido["years"]:
        if y in P["y"]:
            kw = P["y"][y]["kwh"]; sales[y] = [round(sum(kw[P["sido"].index(s)])) if s in P["sido"] else None for s in SIDO]
    out = {"nat": nat, "natb": natb, "sido": sido, "sgg": sgg, "sales_sido": sales,
           "note": "전국 시간별 태양광은 전력거래소 자료(시장 KPX · PPA · 자가용 BTM 추정), 지역별은 한국에너지공단 신재생에너지 보급통계(시도: 표 '원별 세부자료 · 태양광', 시군구: 표 '시군구별 발전량 · 누적 보급용량'). 보급통계 발전량은 자가용 추정 방식이 달라 전력거래소 합계와 다를 수 있습니다."}
    json.dump(out, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print("ok", a.out)


if __name__ == "__main__":
    main()
