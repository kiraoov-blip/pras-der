"""AMI 일별 보정본의 결측·수집장애일 보정 내역 → data/gaps.json

  python3 scripts/build_gaps.py day <AMI_일별보정_YYYY.zip> <out_dir>     # 연도별 일 집계(행 수·빈 칸·사용량) → out_dir/day_YYYY.parquet
  python3 scripts/build_gaps.py combine <out_dir> <sys_hourly.parquet> data/gaps.json

판정·보정 규칙은 scripts/build_diag.py와 같습니다.
  - 장애일: 그날 빈 시간 칸 > 3%, 또는 같은 요일유형 11일 이동 중앙값 대비 평일 ±20% · 토요일 ±20% · 일요일·공휴일 ±40% 밖,
    또는 기존 파이프라인 장애일(data/meta.json bad_days)
  - 장애일 값: 같은 요일유형의 가장 가까운 정상일 값 × (그날 계통 총수요 ÷ 정상일 계통 총수요)
  - 장애일이 아닌 날의 빈 칸은 0으로 둠(소량)
  - 채운 뒤 칸별 연간 합계를 보정본(= 판매실적)으로 되돌림(보정본은 결측이 있는 채로 이미 판매실적에 맞춰져 있어, 채운 양만큼 총량이 늘지 않게 함)
  - 그 뒤 달력 월 보정(계통 총수요의 월별 비중에 맞춤) — 결측과 별개인 검침·청구 시점 보정
"""
import io, json, re, sys, zipfile
from pathlib import Path
import numpy as np, pandas as pd
import holidays

ROOT = Path(__file__).resolve().parent.parent
H = [f"H{h:02d}" for h in range(1, 25)]


def day_pass(zpath, out):
    Z = zipfile.ZipFile(zpath); name = Z.namelist()[0]; y = int(re.search(r"(20\d\d)", name).group(1))
    parts = []
    with Z.open(name) as f:
        for ch in pd.read_csv(io.TextIOWrapper(f, encoding="utf-8-sig"), usecols=["검침일"] + H, dtype={**{h: "float32" for h in H}, "검침일": str},
                              na_values=["NA"], keep_default_na=False, chunksize=3_000_000):
            v = ch[H]
            parts.append(pd.DataFrame({"d": ch["검침일"], "n": 1, "null": v.isna().sum(axis=1), "kwh": v.sum(axis=1)}).groupby("d").sum())
    D = pd.concat(parts).groupby(level=0).sum()
    Path(out).mkdir(parents=True, exist_ok=True)
    D.to_parquet(Path(out) / f"day_{y}.parquet"); print(y, len(D))


def combine(out, sys_path, dst):
    S = pd.read_parquet(sys_path); known = set(json.load(open(ROOT / "data" / "meta.json"))["bad_days"])
    years, res = [], {}
    for p in sorted(Path(out).glob("day_*.parquet")):
        y = int(p.stem[4:]); years.append(y)
        D = pd.read_parquet(p); dates = pd.date_range(f"{y}-01-01", f"{y}-12-31")
        D.index = pd.to_datetime(D.index, format="%Y%m%d"); D = D.reindex(dates).fillna(0)
        kr = holidays.KR(years=[y])
        dt = np.array([2 if (t.weekday() == 6 or t in kr) else (1 if t.weekday() == 5 else 0) for t in dates])
        sysd = S[S.index.year == y].total.to_numpy().reshape(-1, 24).sum(1)      # MWh
        obs = D.kwh.to_numpy() / 1e3                                              # MWh
        nullr = (D["null"] / (D.n.clip(lower=1) * 24)).to_numpy()
        nat = pd.DataFrame({"kwh": obs, "dt": dt})
        exp = nat.groupby("dt").kwh.transform(lambda x: x.rolling(11, center=True, min_periods=5).median()).to_numpy()
        r = obs / exp; ymd = [int(t.strftime("%Y%m%d")) for t in dates]
        bad = (nullr > 0.03) | ((dt != 2) & ((r < .8) | (r > 1.2))) | ((dt == 2) & ((r < .6) | (r > 1.4))) | np.array([v in known for v in ymd])
        good = np.where(~bad)[0]; fixed = obs.copy(); src = [None] * len(dates)
        for di in np.where(bad)[0]:
            cand = [g for g in good if dt[g] == dt[di]]
            if not cand: continue
            g = min(cand, key=lambda g: abs(g - di)); fixed[di] = obs[g] * sysd[di] / sysd[g]; src[di] = dates[g].strftime("%m-%d")
        # 달력 월 보정 배율(build_diag.py와 같은 식)
        mon = dates.month.to_numpy() - 1
        sysm = np.array([sysd[mon == m].sum() for m in range(12)]); amim = np.array([fixed[mon == m].sum() for m in range(12)])
        mfac = (sysm / sysm.sum()) / (amim / amim.sum())
        scale = obs.sum() / fixed.sum()            # 연간 합계 되돌림(전국 합계 기준 표시용; 실제 계산은 칸별)
        nn = D["null"].to_numpy(); cells = D.n.to_numpy() * 24
        months = []
        for m in range(12):
            s = mon == m
            months.append({"null": round(float(nn[s].sum() / max(cells[s].sum(), 1) * 100), 2), "bad": int(bad[s].sum()),
                           "obs": round(float(obs[s].sum())), "fixed": round(float(fixed[s].sum())), "back": round(float(fixed[s].sum() * scale)), "mfac": round(float(mfac[m]), 4)})
        days = []
        for i in np.where(bad)[0]:
            why = [k for k, c in (("빈 칸 >3%", nullr[i] > 0.03), ("사용량 급변", ((dt[i] != 2) and (r[i] < .8 or r[i] > 1.2)) or ((dt[i] == 2) and (r[i] < .6 or r[i] > 1.4))), ("기존 장애일", ymd[i] in known)) if c]
            days.append({"d": dates[i].strftime("%Y-%m-%d"), "dt": int(dt[i]), "null": round(float(nullr[i] * 100), 1), "obs": round(float(obs[i])), "fixed": round(float(fixed[i])),
                         "ratio": None if not np.isfinite(r[i]) else round(float(r[i] * 100), 1), "src": src[i], "why": why})
        good_null = float(nn[~bad].sum() / max(cells[~bad].sum(), 1) * 100)
        res[str(y)] = {"null": round(float(nn.sum() / cells.sum() * 100), 3), "null_good": round(good_null, 3), "nbad": int(bad.sum()),
                       "obs": round(float(obs.sum())), "fixed": round(float(fixed.sum())), "add": round(float((fixed - obs)[bad].sum())),
                       "rows": int(D.n.sum()), "months": months, "days": days, "scale": round(float(scale), 5),
                       "dobs": [round(float(v) / 1e3, 1) for v in obs], "dfix": [round(float(v) / 1e3, 1) for v in fixed]}
        print(y, res[str(y)]["null"], res[str(y)]["nbad"], res[str(y)]["add"])
    out_j = {"years": [str(y) for y in years], "y": res,
             "rule": {"null": 3, "wk": 20, "hol": 40, "win": 11},
             "source": "AMI 일별 보정본(계약종 × 본부 × 산업종 × 일 × 24시간), 계통 시간별 총수요(전력거래소)"}
    json.dump(out_j, open(dst, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    if sys.argv[1] == "day": day_pass(sys.argv[2], sys.argv[3])
    else: combine(sys.argv[2], sys.argv[3], sys.argv[4])
