"""1단계 사용 진단: AMI 일별 보정본(계약종 × 본부 × 산업종 × 검침일 × 24시간, kWh) → data/diag.json

사용
  python3 scripts/build_diag.py year <AMI_일별보정_YYYY.zip> <build>   # 연도별 중간 결과 build/diag_YYYY.npz
  python3 scripts/build_diag.py combine <build> data/diag.json           # 합치기

셀 = 계약종 묶음(10) × 본부(15) × 업종 묶음(24). 셀·연도마다
  e   연간 판매량(MWh), ms = 월별 판매량 ÷ 그해 최대 월 × 255 (base64, 12바이트) → 월별 = ms/255 × (e ÷ Σ ms/255)
  p   (pcells 셀만) 계절(3) × 요일유형(3: 평일·토·일공휴일) × 24시간 평균일 부하(MWh/h) → 셀·연도 최댓값으로 나눠 0~255 정수(base64), ps = 그 최댓값
  mx  실측 최대 1시간 부하(MWh/h = MW), mxm/mxh = 그 달·시각
  ct  계통 총수요 상위 50시간의 사용량 합(MWh),  cn = 순부하(총수요 − 태양광 − 풍력) 상위 50시간
  sw  Σ 시간별 사용량 × 시간대 SMP(육지, 월 × 요일유형 × 시각 평균, 원) / 1e6 → 백만원
  bc, bh  일 사용량(MWh) ~ 상수 + 토 + 일공휴일 + 냉방도일(일평균기온 − 24℃) + 난방도일(18℃ − 일평균기온) 회귀계수(MWh/일·℃)
  lv  저압 계약종 사용량 비중(0~1). 주택용은 저압·고압 구분이 없어 별도로 처리(화면 쪽)
묶음 집합(전체·수도권 등 포함)별 실측 최대부하는 combo 로 따로 저장(여러 셀의 시간별 합의 최댓값이라 셀 값을 더할 수 없음).
NA(검침 결측)는 0으로 둠: 보정본은 결측을 빼고도 연간 합이 판매량과 같아지도록 보정되어 있음.
달력 월 보정(mfac): 보정본의 월 크기는 검침·청구 기준 판매량이라 실제 소비 달과 어긋나므로, 계통 총수요(전력거래소)의 월별 비중에 맞춰
달마다 모든 셀에 같은 배율을 곱함. 그 전에 수집 장애일(결측 과다·급감)은 같은 요일유형의 가장 가까운 정상일을 그날 계통 수요 비율로 늘이거나 줄여 대신 씀(nbad). 전국 연간 합은 그대로, 계약종별 연간 합은 영업실적과 0~2% 차이 날 수 있음.
"""
import sys, io, json, zipfile, base64, re
from pathlib import Path
import numpy as np, pandas as pd, holidays
sys.path.insert(0, str(Path(__file__).resolve().parent))

GROUPS = ["주택용", "일반용(갑)", "일반용(을)", "교육용", "산업용(갑)", "산업용(을)", "농사용", "가로등", "심야", "임시"]
def grp(t):
    if t.startswith("주택"): return 0
    if t.startswith("일반용(갑)"): return 1
    if t.startswith("일반용(을)"): return 2
    if t.startswith("교육"): return 3
    if t.startswith("산업용(갑)"): return 4
    if t.startswith("산업용(을)"): return 5
    if t.startswith("농사"): return 6
    if t.startswith("가로등"): return 7
    if t.startswith("심야"): return 8
    if t.startswith("임시"): return 9
    raise ValueError(t)
LOWV = lambda t: ("저압" in t) or t in ("가로등(갑)", "가로등(을)", "농사용(갑)", "심야전력(갑)", "임시전력(갑)")
HQS = ['강원본부', '경기본부', '경기북부본부', '경남본부', '경북본부', '광주전남본부', '남서울본부', '대구본부', '대전세종충남본부', '부산울산본부', '서울본부', '인천본부', '전북본부', '제주본부', '충북본부']
HQ_SET = [[i] for i in range(15)] + [[10, 6], [1, 2], [10, 6, 11, 1, 2], list(range(15))]
HQ_SET_NAMES = [h.replace("본부", "") for h in HQS] + ["서울(서울+남서울)", "경기(경기+경기북부)", "수도권", "전국"]
SRC = Path(__file__).resolve().parent.parent / "index.html"
_ig = re.search(r"const IND_GROUPS = (\[\[.*?\]\]\]);", SRC.read_text(encoding="utf-8")).group(1)
IND_GROUPS = json.loads(_ig)
INDS = [g[0] for g in IND_GROUPS]
IND_OF = {n.replace(" ", ""): i for i, (g, ns) in enumerate(IND_GROUPS) for n in ns}
MFG = [i for i in range(13) if i != 7]        # 반도체 ~ 의약품·기타 제조(건설 제외)
SVC = [16, 17, 18, 19, 20, 21, 22]            # 운수·창고 ~ 개인·여가
IND_SET = [[i] for i in range(24)] + [MFG, SVC, list(range(24))]
IND_SET_NAMES = INDS + ["제조업 전체", "서비스업 전체", "전체"]
GRP_SET = [[i] for i in range(10)] + [[1, 2], [4, 5], list(range(10))]
GRP_SET_NAMES = GROUPS + ["일반용 전체", "산업용 전체", "전체"]
NG, NH, NI = 10, 15, 24
NC = NG * NH * NI
SEASON_OF_MONTH = [2, 2, 1, 1, 1, 0, 0, 0, 1, 1, 2, 2]   # 0 여름(6~8) 1 봄가을 2 겨울
ROOT = Path(__file__).resolve().parent.parent
BUILD_IN = Path(__import__("os").environ.get("DIAG_BUILD", "build"))   # sys_hourly.parquet·temp_daily.parquet 위치(build_diag_inputs.py 출력)

def year_pass(zpath, build):
    Z = zipfile.ZipFile(zpath); name = Z.namelist()[0]; y = int(re.search(r"(20\d\d)", name).group(1))
    H = [f"H{h:02d}" for h in range(1, 25)]
    with Z.open(name) as f:
        d = pd.read_csv(io.TextIOWrapper(f, encoding="utf-8-sig"), dtype={**{h: "float32" for h in H}, "검침일": str},
                        na_values=["NA"], keep_default_na=False)
    nah = d[H].isna().sum(1).groupby(d["검침일"]).sum(); nrow = d.groupby("검침일").size()
    d[H] = d[H].fillna(0)
    tg = {t: grp(t) for t in d["계약종"].unique()}
    lv = {t: LOWV(t) for t in tg}
    hq = {h: HQS.index(h) for h in d["본부"].unique()}
    ind = {n: IND_OF.get(str(n).replace(" ", ""), 23) for n in d["산업종"].unique()}
    unknown = [n for n in ind if str(n).replace(" ", "") not in IND_OF]
    cell = (d["계약종"].map(tg).to_numpy() * NH + d["본부"].map(hq).to_numpy()) * NI + d["산업종"].map(ind).to_numpy()
    dates = pd.date_range(f"{y}-01-01", f"{y}-12-31")
    di = pd.to_datetime(d["검침일"], format="%Y%m%d")
    day = ((di - dates[0]).dt.days).to_numpy()
    ND = len(dates)
    A = np.zeros((NC, ND, 24), dtype=np.float32)
    V = d[H].to_numpy(np.float32)
    np.add.at(A, (cell, day), V)
    lvk = np.zeros(NC); np.add.at(lvk, cell[d["계약종"].map(lv).to_numpy()], V[d["계약종"].map(lv).to_numpy()].sum(1))
    del d, V
    A /= 1000.0                                # kWh → MWh
    kr = holidays.KR(years=[y])
    dt = np.array([2 if (t.weekday() == 6 or t in kr) else (1 if t.weekday() == 5 else 0) for t in dates])
    # 수집 장애일: 기존 파이프라인 기준(meta.bad_days) + 같은 기준(결측 3% 초과, 같은 요일유형 11일 중앙값 대비 평일 ±20%·휴일 ±40%)을 보정본에 다시 적용
    S = pd.read_parquet(BUILD_IN / "sys_hourly.parquet"); S = S[S.index.year == y]
    sysd = S.total.to_numpy().reshape(-1, 24).sum(1)
    tot_d = A.sum((0, 2)); ymd = [int(t.strftime("%Y%m%d")) for t in dates]
    nat = pd.DataFrame({"kwh": tot_d, "dt": dt, "null": [nah.get(str(v), 0) / max(1, nrow.get(str(v), 1) * 24) for v in ymd]})
    nat["exp"] = nat.groupby("dt").kwh.transform(lambda x: x.rolling(11, center=True, min_periods=5).median())
    r = nat.kwh / nat.exp
    known = set(json.load(open(ROOT / "data" / "meta.json"))["bad_days"])
    bad = ((nat["null"] > 0.03) | ((dt != 2) & ((r < .8) | (r > 1.2))) | ((dt == 2) & ((r < .6) | (r > 1.4))) | pd.Series([v in known for v in ymd])).to_numpy()
    good = np.where(~bad)[0]
    tot0 = A.sum((1, 2))                       # 보정본 칸별 연간 합계(= 판매실적 기준, 결측 포함 상태로 이미 맞춰져 있음)
    for di in np.where(bad)[0]:
        cand = [g for g in good if dt[g] == dt[di]]
        if not cand: continue
        g = min(cand, key=lambda g: abs(g - di))
        A[:, di] = A[:, g] * (sysd[di] / sysd[g])
    # 채운 만큼 총량이 늘지 않도록 칸별 연간 합계를 보정본(판매실적)으로 되돌림 — 장애일은 모양만 살리고 크기는 판매실적에 고정
    # 칸 단위 이상치(AMI가 거의 없는 칸에서 보정 배율로 튄 날·시간)를 고친 뒤 계약종 묶음 합계를 판매실적에 맞춤 — scripts/cell_outliers.py
    import cell_outliers
    OX = cell_outliers.fix(A, dt, np.arange(NC) // (NH * NI), tot0, y)
    print(y, "칸 이상치", {k: OX[k] for k in ("days", "hours", "cells")}, "묶음별 재배분 MWh", {GROUPS[g]: round(v) for g, v in OX["excess"].items() if abs(v) > 1})
    for r_, nd_, b_, a_ in sorted(OX["log"], key=lambda t: -(t[2] - t[3]))[:8]:
        print("   ", GROUPS[r_ // (NH * NI)], HQS[r_ // NI % NH], INDS[r_ % NI], "날" if nd_ > 0 else "시간", abs(nd_), round(b_), "→", round(a_))
    nbad = int(bad.sum())
    # 달력 월 보정: 보정본은 월 '판매량'(검침·청구 기준)에 맞춰져 있어 달마다 실제 소비 시점과 어긋남(최대 ±14%).
    # 계통 총수요의 월별 비중에 맞춰 달마다 같은 배율을 곱함(연간 전체 합은 그대로).
    sysm = S.total.groupby(S.index.month).sum().to_numpy()
    mon0 = dates.month.to_numpy() - 1
    amim = np.array([A[:, mon0 == m].sum() for m in range(12)])
    mfac = (sysm / sysm.sum()) / (amim / amim.sum())
    for m in range(12): A[:, mon0 == m] *= mfac[m]
    if __import__("os").environ.get("DIAG_EXPORT"):   # 보정 끝난 시간별 값(칸 × 일 × 24, MWh) 내보내기용
        nz = np.where(A.sum((1, 2)) > 0)[0]
        np.savez_compressed(Path(build) / f"hourly_{y}.npz", cells=nz, A=A[nz].astype(np.float32))
    mon = dates.month.to_numpy() - 1
    sea = np.array(SEASON_OF_MONTH)[mon]
    # 월별
    M = np.stack([A[:, mon == m].sum((1, 2)) for m in range(12)], 1)
    # 평균일
    P = np.zeros((NC, 3, 3, 24), np.float32); nd = np.zeros((3, 3), int)
    for s in range(3):
        for t in range(3):
            sel = (sea == s) & (dt == t); nd[s, t] = sel.sum()
            if sel.any(): P[:, s, t] = A[:, sel].mean(1)
    # 실측 최대
    flat = A.reshape(NC, -1)
    am = flat.argmax(1); mx = flat.max(1)
    mxm = mon[am // 24]; mxh = am % 24
    # 계통 상위시간
    tot = S.total.to_numpy(); net = S.net.to_numpy()
    assert len(tot) == ND * 24, (len(tot), ND)
    top_t = np.argsort(-tot)[:50]; top_n = np.argsort(-net)[:50]
    ct = flat[:, top_t].sum(1); cn = flat[:, top_n].sum(1)
    # SMP 가중
    smp = json.load(open(ROOT / "data" / "cost.json"))["smp_cube"]["inland"][str(y)]
    smp_h = np.array([smp[m][t] for m, t in zip(mon, dt)], np.float32)   # (ND,24) 원/kWh
    sw = (A * smp_h[None]).sum((1, 2))         # MWh × 원/kWh = 천원
    sw = sw / 1000.0                           # → 백만원
    # 기온 회귀
    T = pd.read_parquet(BUILD_IN / "temp_daily.parquet"); T = T[T.date.dt.year == y]
    Ydays = A.sum(2)                           # (NC, ND)
    bc = np.zeros(NC); bh = np.zeros(NC)
    for h in range(NH):
        tm = T[T.hq == HQS[h]].set_index("date")["mean"].reindex(dates).interpolate().to_numpy()
        X = np.column_stack([np.ones(ND), dt == 1, dt == 2, np.maximum(tm - 24, 0), np.maximum(18 - tm, 0)]).astype(float)
        idx = [(g * NH + h) * NI + i for g in range(NG) for i in range(NI)]
        Yh = Ydays[idx].T.astype(float)        # (ND, k)
        beta, *_ = np.linalg.lstsq(X, Yh, rcond=None)
        bc[idx] = beta[3]; bh[idx] = beta[4]
    # 묶음 집합별 실측 최대: B[gs, hs, is, hours]
    A5 = A.reshape(NG, NH, NI, -1)
    combo = np.zeros((len(GRP_SET), len(HQ_SET), len(IND_SET), 4), np.float32)   # mx, month, hour, energy
    for a, gs in enumerate(GRP_SET):
        Ag = A5[gs].sum(0)                     # (NH, NI, T)
        for b, hs in enumerate(HQ_SET):
            Agh = Ag[hs].sum(0)                # (NI, T)
            for c, is_ in enumerate(IND_SET):
                s_ = Agh[is_].sum(0)
                k = int(s_.argmax()); combo[a, b, c] = (s_[k], mon[k // 24], k % 24, s_.sum())
    sysd_ = dict(top_t=top_t, top_n=top_n, tot_top=tot[top_t].sum(), net_top=net[top_n].sum())
    np.savez_compressed(Path(build) / f"diag_{y}.npz", M=M, P=P, nd=nd, mx=mx, mxm=mxm, mxh=mxh, ct=ct, cn=cn, sw=sw, bc=bc, bh=bh,
                        lvk=lvk, combo=combo, mfac=mfac, nbad=nbad, nox=np.array([OX['days'], OX['hours'], OX['cells']]), **sysd_)
    tot_kwh = M.sum()
    print(y, "TWh", round(tot_kwh / 1e6, 3), "cells", int((M.sum(1) > 0).sum()), "unknown ind", unknown, flush=True)

def b64u8(a):
    return base64.b64encode(a.astype(np.uint8).tobytes()).decode()

def combine(build, out):
    years = sorted(int(p.stem[5:]) for p in Path(build).glob("diag_*.npz"))
    Z = {y: np.load(Path(build) / f"diag_{y}.npz") for y in years}
    tot = sum(Z[y]["M"].sum(1) for y in years)
    keep = np.where(tot > 0.5)[0]              # 10년 합 0.5MWh 미만 셀 제외
    cells = [[int(c // (NH * NI)), int(c // NI % NH), int(c % NI)] for c in keep]
    Y = {}
    Emean = sum(Z[y]["M"][keep].sum(1) for y in years) / len(years)
    pc = np.where(Emean >= 1000)[0]            # 평균일 곡선을 셀별로 저장할 셀(연평균 1,000MWh 이상). 나머지는 같은 계약종 묶음의 전국 곡선을 씀
    gidx = np.array([c[0] for c in cells])
    def sig(a, n=4):
        out = []
        for v in a:
            v = float(v)
            if v == 0 or not np.isfinite(v): out.append(0); continue
            d = max(0, n - 1 - int(np.floor(np.log10(abs(v)))))
            x = round(v, d); out.append(int(x) if d == 0 else x)
        return out
    for y in years:
        z = Z[y]; Pall = z["P"][keep].reshape(len(keep), -1)
        P = Pall[pc]; ps = P.max(1); ps[ps <= 0] = 1e-9
        q = np.rint(P / ps[:, None] * 255)
        Mk = z["M"][keep]; Ek = Mk.sum(1)
        pg = [sig(Pall[gidx == g].sum(0) / max(Ek[gidx == g].sum(), 1e-9), 4) for g in range(NG)]; E = Mk.sum(1); ms = Mk / np.maximum(Mk.max(1, keepdims=True), 1e-12)
        cb = z["combo"]
        Y[str(y)] = {"e": sig(E, 5), "ms": b64u8(np.rint(ms * 255)), "p": b64u8(q), "ps": sig(ps), "pg": pg, "mx": sig(z["mx"][keep]),
                     "mh": [int(m) * 24 + int(h) for m, h in zip(z["mxm"][keep], z["mxh"][keep])],
                     "ct": sig(z["ct"][keep]), "cn": sig(z["cn"][keep]), "sw": sig(z["sw"][keep]),
                     "bc": sig(z["bc"][keep], 3), "bh": sig(z["bh"][keep], 3),
                     "lv": [round(float(v), 2) for v in np.where(E > 0, z["lvk"][keep] / 1000 / np.maximum(E, 1e-9), 0)],
                     "nd": z["nd"].tolist(),
                     "cmx": [[sig(cb[a, b, :, 0]) for b in range(len(HQ_SET))] for a in range(len(GRP_SET))],
                     "cmh": [[[int(cb[a, b, c, 1]) * 24 + int(cb[a, b, c, 2]) for c in range(len(IND_SET))] for b in range(len(HQ_SET))] for a in range(len(GRP_SET))],
                     "sys_top": [round(float(z["tot_top"]), 1), round(float(z["net_top"]), 1)], "mfac": [round(float(v), 4) for v in z["mfac"]], "nbad": int(z["nbad"]), "nox": [int(v) for v in z["nox"]] if "nox" in z else [0, 0, 0]}
    o = {"note": "AMI 일별 보정본(판매량 보정) 셀 집계. 단위 MWh, 부하 MW(=MWh/h). 1단계 사용 진단용.",
         "years": years, "groups": GROUPS, "hqs": HQS, "inds": INDS, "seasons": ["여름", "봄가을", "겨울"], "dtypes": ["평일", "토요일", "일요일·공휴일"],
         "grp_sets": GRP_SET, "grp_set_names": GRP_SET_NAMES, "hq_sets": HQ_SET, "hq_set_names": HQ_SET_NAMES,
         "ind_sets": IND_SET, "ind_set_names": IND_SET_NAMES, "cells": cells, "pcells": [int(i) for i in pc], "y": Y,
         "def": {"cdd": "일평균기온 − 24℃(양수만)", "hdd": "18℃ − 일평균기온(양수만)", "top": "계통 총수요·순부하 연간 상위 50시간",
                 "temp": "본부 대표 관측소 ASOS 일평균기온(서울 108, 인천 112, 수원 119, 동두천 98, 춘천·강릉, 청주, 대전, 전주, 광주, 대구, 안동·포항, 부산·울산, 창원, 제주)"}}
    s = json.dumps(o, ensure_ascii=False, separators=(",", ":"))
    Path(out).write_text(s, encoding="utf-8")
    print("cells", len(keep), "MB", round(len(s.encode()) / 1e6, 2))

if __name__ == "__main__":
    if sys.argv[1] == "year": year_pass(sys.argv[2], sys.argv[3])
    else: combine(sys.argv[2], sys.argv[3])
