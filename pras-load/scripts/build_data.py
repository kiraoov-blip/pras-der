"""
전력 사용 패턴·요금제 진단 시뮬레이터 데이터 빌드: 계약종·본부·산업종별 시간별 사용량(연도별 parquet) → 시뮬레이터용 집계

사용:
    python3 scripts/build_data.py <parquet_dir> build [--sales-adjusted AMI_판매량보정.json.gz --lag-alpha lag_alpha.json]

<parquet_dir> 에는 year=YYYY.parquet 파일을 둔다(원본 CSV를 변환한 것, 저장소에 넣지 않음).
열: 계약종, 본부, 산업종, 검침일(YYYYMMDD), H01..H24 (kWh, H01 = 00~01시)

처리 순서
 1. 날짜 유형: 평일(wd) / 토요일(sat) / 일요일·공휴일(hol)  — holidays.KR 기준
 2. 전국 단위 수집장애일 판정 (결측 비중, 같은 요일유형 이동중앙값 대비 총량, 행 수)
 3. 조합(계약종×본부×산업종)-일 단위 유효성: 결측 시간 없음 & 장애일 아님
 4. 조합별 (월, 날짜유형) 평균 일부하곡선을 유효일로 계산
 5. 조합이 존재한 달의 모든 날짜를 채운 격자 생성: 유효일은 실측, 나머지는 평균곡선으로 대체
 6. (선택) 판매량 보정: 조합 × 월 × 시간대 합계를 보정 파일(영업통계 판매량에 맞춘 AMI 패턴, ami-energy-v1)의
    값에 맞추도록 격자 전체에 배율을 곱한다. 날짜유형·일별 분포는 격자의 것을 유지한다.
    보정 파일에 없는 조합·월은 같은 계약종(없으면 같은 대분류)·월·시간대 배율을, 그것도 없으면(임시전력) 1을 쓴다.
 7. 격자에서 각종 집계 산출

산출물(build/)
 - meta.json          차원 목록, 계약종 분류, 날짜유형 일수, 장애일 목록
 - cube_tariff.json   계약종 × 연 × 월 × 날짜유형 × 시 (합계 kWh)
 - cube_industry.json 산업종 × (동일)
 - cube_region.json   본부 × (동일)
 - cube_cross.json    중분류×산업종, 중분류×본부 : 연 × 계절 × 날짜유형 × 시
 - daily_tariff.json  계약종 × 날짜 일사용량
 - audit.json         보정 내역(장애일, 연도·계약종별 실측 대비 보정 총량)
 - hourly_tariff.parquet  계약종 × 8760시간 (SMP·계통부하 연계용, 배포 안 함)
"""
import json
import sys
from pathlib import Path

import holidays
import numpy as np
import pandas as pd
sys.path.insert(0, str(Path(__file__).resolve().parent))

SRC, OUT = Path(sys.argv[1]), Path(sys.argv[2])
ADJ_PATH = Path(sys.argv[sys.argv.index("--sales-adjusted") + 1]) if "--sales-adjusted" in sys.argv else None
# --corrected <sys_hourly.parquet>: 입력이 AMI 일별 보정본(영업통계 판매량에 맞춘 AMI)일 때. 보정 순서(build_diag.py와 같음)
#   ① 장애일 = 빈 칸 > 3% 또는 같은 요일유형 11일 중앙값 대비 평일·토 ±20%·일·공휴일 ±40% 밖 또는 기존 장애일(scripts/known_bad_days.json)
#   ② 장애일 = 같은 요일유형의 가장 가까운 정상일 값 × (그날 계통 총수요 ÷ 정상일 계통 총수요) — 모든 조합에 같은 배율
#   ③ 조합(계약종×본부×산업종)마다 연간 합계를 보정본(= 판매실적)으로 되돌림
#   ④ 달력 월 맞춤: 달마다 계통 총수요의 월별 비중에 맞게 같은 배율(연간 합계 그대로)
CORR_SYS = Path(sys.argv[sys.argv.index("--corrected") + 1]) if "--corrected" in sys.argv else None
OUT.mkdir(parents=True, exist_ok=True)
H = [f"H{i:02d}" for i in range(1, 25)]
KEYS = ["계약종", "본부", "산업종"]
DTYPES = ["wd", "sat", "hol"]
SEASON_OF_MONTH = {1: 2, 2: 2, 3: 1, 4: 1, 5: 1, 6: 0, 7: 0, 8: 0, 9: 1, 10: 1, 11: 2, 12: 2}  # 0 여름 1 봄가을 2 겨울
SEASONS = ["여름", "봄가을", "겨울"]

# ── 계약종 분류 ───────────────────────────────────────────────────────────────
def classify(t: str) -> tuple[str, str]:
    """(대분류, 중분류). 중분류는 갑I/갑II 같은 선택요금 구분을 합쳐 연도간 비교가 되게 한다."""
    for g in ["주택용", "일반용", "교육용", "산업용", "농사용", "가로등", "심야전력", "임시전력"]:
        if t.startswith(g):
            big = g.replace("전력", "") if g in ("심야전력", "임시전력") else g
            break
    else:
        big = "기타"
    mid = t
    if big in ("일반용", "산업용", "교육용", "농사용", "임시"):
        kind = "을" if "(을)" in t else "갑"
        volt = "저압" if "저압" in t else ("고압" if "고압" in t else "")
        mid = f"{big}({kind}){volt}" if big != "농사용" or kind == "을" else "농사용(갑)"
    elif big == "심야":
        mid = "심야전력(갑)" if "(갑)" in t else "심야전력(을)"
    elif big == "가로등":
        mid = "가로등"
    return big, mid


# ── 1. 날짜 ─────────────────────────────────────────────────────────────────
years = sorted(int(p.stem.split("=")[1]) for p in SRC.glob("year=*.parquet"))
kr = holidays.KR(years=years)
cal = pd.DataFrame({"date": pd.date_range(f"{years[0]}-01-01", f"{years[-1]}-12-31", freq="D")})
cal["year"], cal["month"] = cal.date.dt.year, cal.date.dt.month
cal["dtype"] = np.where(cal.date.isin(pd.to_datetime(list(kr.keys()))) | (cal.date.dt.dayofweek == 6), 2,
                        np.where(cal.date.dt.dayofweek == 5, 1, 0))
cal["ymd"] = cal.date.dt.strftime("%Y%m%d").astype(int)
cal_days = cal.groupby(["year", "month", "dtype"]).size()  # 날짜유형별 일수

# ── 판매량 보정 파일 읽기 ─────────────────────────────────────────────────────
ADJ, ADJ_META = {}, None
if ADJ_PATH:
    import gzip, ijson
    with gzip.open(ADJ_PATH, "rb") as fh:
        for g in ijson.items(fh, "data.groups.item", use_float=True):
            a = np.full((12, 24), np.nan)
            for m, v in g["m"].items():
                a[int(m) - 1] = v["h"]
            ADJ.setdefault(g["y"], {})[tuple(g["k"])] = a
    with gzip.open(ADJ_PATH, "rb") as fh:
        ADJ_META = next(ijson.items(fh, "data.meta"))
    print(f"판매량 보정 파일: {sum(len(v) for v in ADJ.values())} 조합-연", flush=True)
adj_years = []
PREV_DEC = {}   # 조합 → 다음 해 1월 요금으로 넘어가는 12월 사용(시간대별)
LAG_PATH = Path(sys.argv[sys.argv.index("--lag-alpha") + 1]) if "--lag-alpha" in sys.argv else None
LAG_ALPHA = json.loads(LAG_PATH.read_text(encoding="utf-8")) if LAG_PATH else {}
sample_t, sample_r = {}, {}   # 보정 전(원자료+결측 대체) 연간 합계 kWh — AMI 보급률 계산용

# ── 1차 패스: 차원 수집 + 전국 일별 통계 ─────────────────────────────────────
cats = {k: set() for k in KEYS}
nat = []
EXCLUDE_HQ = {"판매사업단"}   # 입력 시 지역코드 누락분(담당 부서 확인, 2026.11). 2024년 1행·2025년 167행, 사용량 ≈ 0 → 분석 제외(audit 기록)
excluded = {}
for y in years:
    df = pd.read_parquet(SRC / f"year={y}.parquet")
    ex = df["본부"].astype(str).isin(EXCLUDE_HQ)
    if ex.any():
        excluded[str(y)] = {"rows": int(ex.sum()), "kWh": float(np.nansum(df.loc[ex, H].to_numpy()))}
    df = df[~ex]
    for k in KEYS:
        cats[k] |= set(df[k].astype(str).unique())
    v = df[H].to_numpy()
    nat.append(pd.DataFrame({"ymd": df["검침일"].to_numpy(), "rows": 1, "nullh": np.isnan(v).sum(1),
                             "kwh": np.nansum(v, 1)}).groupby("ymd").sum())
    print(f"pass1 {y}", flush=True)
cats = {k: sorted(v) for k, v in cats.items()}
cats["계약종"] = sorted(cats["계약종"], key=lambda t: (["주택용", "일반용", "교육용", "산업용", "농사용", "가로등", "심야", "임시"].index(classify(t)[0]) if classify(t)[0] in ["주택용", "일반용", "교육용", "산업용", "농사용", "가로등", "심야", "임시"] else 99, t))
tclass = {t: classify(t) for t in cats["계약종"]}
mids = list(dict.fromkeys(tclass[t][1] for t in cats["계약종"]))

nat = pd.concat(nat).join(cal.set_index("ymd")[["dtype"]])
nat["null_share"] = nat.nullh / (nat.rows * 24)
for col in ("kwh", "rows"):
    nat[col + "_exp"] = nat.groupby("dtype")[col].transform(lambda x: x.rolling(11, center=True, min_periods=5).median())
nat["ratio"] = nat.kwh / nat.kwh_exp
nat["row_ratio"] = nat.rows / nat.rows_exp
is_hol = nat.dtype == 2
if CORR_SYS:
    KNOWN = set(json.loads((Path(__file__).resolve().parent / "known_bad_days.json").read_text()))
    bad = (nat.null_share > 0.03) | (~is_hol & ((nat.ratio < 0.8) | (nat.ratio > 1.2))) | (is_hol & ((nat.ratio < 0.6) | (nat.ratio > 1.4))) | nat.index.isin(KNOWN)
    SYS = pd.read_parquet(CORR_SYS)
else:
    bad = (nat.null_share > 0.03) | (nat.row_ratio < 0.9) | \
          (~is_hol & ((nat.ratio < 0.8) | (nat.ratio > 1.2))) | (is_hol & ((nat.ratio < 0.6) | (nat.ratio > 1.4)))
bad_days = set(nat.index[bad])
print(f"수집장애일 {len(bad_days)}일", flush=True)

# ── 2차 패스: 격자 보정 + 집계 ──────────────────────────────────────────────
tid = {t: i for i, t in enumerate(cats["계약종"])}
iid = {t: i for i, t in enumerate(cats["산업종"])}
rid = {t: i for i, t in enumerate(cats["본부"])}
mid_of_t = np.array([mids.index(tclass[t][1]) for t in cats["계약종"]])
NY = len(years)
cube_t = np.zeros((len(tid), NY, 12, 3, 24))
cube_i = np.zeros((len(iid), NY, 12, 3, 24))
cube_r = np.zeros((len(rid), NY, 12, 3, 24))
cross_mi = np.zeros((len(mids), len(iid), NY, 3, 3, 24))
cross_mr = np.zeros((len(mids), len(rid), NY, 3, 3, 24))
daily_t = {}
hourly = []
audit_years = []

for yi, y in enumerate(years):
    df = pd.read_parquet(SRC / f"year={y}.parquet")
    df = df[~df["본부"].astype(str).isin(EXCLUDE_HQ)].reset_index(drop=True)
    for k in KEYS:
        df[k] = df[k].astype(str).astype("category")
    c = cal[cal.year == y].reset_index(drop=True)
    ndays = len(c)
    d_index = pd.Series(np.arange(ndays), index=c.ymd)
    di = d_index.loc[df["검침일"].to_numpy()].to_numpy()
    seg = df.groupby(KEYS, observed=True).ngroup().to_numpy()
    segs = df[KEYS].astype(str).drop_duplicates().assign(_s=0)
    segs = df.assign(_s=seg)[KEYS + ["_s"]].drop_duplicates("_s").sort_values("_s")
    nseg = len(segs)
    v = df[H].to_numpy(dtype=np.float32)
    valid = ~np.isnan(v).any(1) & ~df["검침일"].isin(bad_days).to_numpy()
    month = c.month.to_numpy()[di] - 1
    dt = c.dtype.to_numpy()[di]

    if CORR_SYS:
        grid = np.zeros((nseg, ndays, 24), dtype=np.float32)
        grid[seg, di] = np.nan_to_num(v)
        tot0 = grid.sum((1, 2))
        sysd = SYS[SYS.index.year == y].total.to_numpy().reshape(-1, 24).sum(1)
        cd_ = c.dtype.to_numpy(); bad_y = np.array([d in bad_days for d in c.ymd.to_numpy()])
        good = np.where(~bad_y)[0]
        for d_ in np.where(bad_y)[0]:
            cand = good[cd_[good] == cd_[d_]]
            if len(cand):
                g_ = cand[np.argmin(np.abs(cand - d_))]; grid[:, d_] = grid[:, g_] * np.float32(sysd[d_] / sysd[g_])
        # 칸 단위 이상치 보정 후 계약종 묶음(10) 합계를 판매실적에 맞춤 — scripts/cell_outliers.py(build_diag.py와 같은 규칙)
        import cell_outliers, build_diag as _BD
        g10 = np.array([_BD.grp(t) for t in segs["계약종"].astype(str).to_numpy()])
        OX = cell_outliers.fix(grid, cd_, g10, tot0, y, k_day=8, abs_day=5e3, k_hour=8, abs_hour=2e3)   # 원자료 조합은 잘아서 엄한 기준(단위 kWh)
        print(y, "칸 이상치", {k: OX[k] for k in ("days", "hours", "cells")}, flush=True)
        cm, cd = c.month.to_numpy() - 1, c.dtype.to_numpy()
        sysm = np.array([sysd[cm == m_].sum() for m_ in range(12)]); amim = np.array([grid[:, cm == m_].sum() for m_ in range(12)])
        mfac = (sysm / sysm.sum()) / (amim / amim.sum())
        for m_ in range(12): grid[:, cm == m_] *= np.float32(mfac[m_])
        on_bad = df["검침일"].isin(bad_days).to_numpy()
        raw_t = pd.Series(np.nansum(v, 1)).groupby(df["계약종"].astype(str).to_numpy()).sum()
        sti = segs["계약종"].astype(str).map(tid).to_numpy(); sii = segs["산업종"].astype(str).map(iid).to_numpy(); sri = segs["본부"].astype(str).map(rid).to_numpy()
        adj_t = pd.Series(grid.sum((1, 2))).groupby(segs["계약종"].astype(str).to_numpy()).sum()
        audit_years.append({"year": y, "rows": int(len(df)), "segments": int(nseg), "valid_rows_pct": round(float(valid.mean() * 100), 2),
                            "bad_days": int(bad_y.sum()), "dense_segment_months_pct": None,
                            "partial_rows_filled": int((np.isnan(v).any(1) & ~on_bad).sum()),
                            "raw_GWh": round(float(np.nansum(v)) / 1e6, 1), "adjusted_GWh": round(float(grid.sum()) / 1e6, 1),
                            "month_factor": [round(float(x), 4) for x in mfac],
                            "by_tariff_pct_change": {t: round(float(adj_t[t] / raw_t[t] * 100 - 100), 2) for t in raw_t.index if raw_t[t] > 0}})
        seg_t = segs["계약종"].astype(str).to_numpy(); seg_r = segs["본부"].astype(str).to_numpy(); seg_i = segs["산업종"].astype(str).to_numpy()
    if not CORR_SYS:
        # 4. 조합 × 월 × 날짜유형 평균곡선 (유효일)
        cell = (seg * 12 + month) * 3 + dt
        ncell = nseg * 36
        s = np.zeros((ncell, 24)); n = np.zeros(ncell)
        np.add.at(s, cell[valid], v[valid]); np.add.at(n, cell[valid], 1)
        # 해당 날짜유형 유효일이 없으면 같은 달 다른 유형 → 같은 계절 평균으로 대체
        avg = np.divide(s, n[:, None], out=np.full_like(s, np.nan), where=n[:, None] > 0).reshape(nseg, 12, 3, 24)
        with np.errstate(all="ignore"):
            import warnings; warnings.simplefilter("ignore", RuntimeWarning)
            month_avg = np.nanmean(avg, axis=2)  # nseg,12,24
        fill_dt = np.isnan(avg[..., 0])
        avg = np.where(fill_dt[..., None], month_avg[:, :, None, :], avg)

        # 5. 격자
        #  - 그 달 유효일이 50% 이상인 조합(상시 계량)은 행이 없는 날도 평균곡선으로 채움
        #  - 드문드문 들어오는 조합은 실제 들어온 행만 반영 (없는 날 = 0)
        #  - 장애일이 아닌 날의 일부 결측 시간은 그 시간만 평균곡선으로 채움
        #  - 장애일 행은 평균곡선으로 대체 (평균이 없으면 실측값, 결측은 0)
        cm, cd = c.month.to_numpy() - 1, c.dtype.to_numpy()
        # 분모에서 장애일 제외: 장애일이 많은 달(2020.3 등)에도 상시 계량 조합을 놓치지 않게
        bad_in_year = np.array([d in bad_days for d in c.ymd.to_numpy()])
        days_in_m = np.maximum(np.bincount(cm[~bad_in_year], minlength=12), 1)
        nvalid_m = np.zeros((nseg, 12)); np.add.at(nvalid_m, (seg[valid], month[valid]), 1)
        dense = nvalid_m / days_in_m >= 0.5
        grid = np.full((nseg, ndays, 24), np.nan, dtype=np.float32)
        for m in range(12):
            days_m = np.where(cm == m)[0]
            sm = np.where(dense[:, m])[0]
            if len(sm):
                grid[np.ix_(sm, days_m)] = avg[sm, m][:, cd[days_m], :]
        avg_row = avg[seg, month, dt].astype(np.float32)
        on_bad = df["검침일"].isin(bad_days).to_numpy()
        filled = np.where(np.isnan(v), avg_row, v)
        filled = np.where(on_bad[:, None] & ~np.isnan(avg_row), avg_row, filled)
        filled = np.where(np.isnan(filled), np.nan_to_num(v), filled)
        grid[seg, di] = filled
        still = np.isnan(grid)
        grid[still] = 0.0

        present_any = np.zeros((nseg, 12), bool); present_any[seg, month] = True

        # 실측 대비 보정 총량
        raw_t = pd.Series(np.nansum(v, 1)).groupby(df["계약종"].astype(str).to_numpy()).sum()
        sti = segs["계약종"].astype(str).map(tid).to_numpy()
        sii = segs["산업종"].astype(str).map(iid).to_numpy()
        sri = segs["본부"].astype(str).map(rid).to_numpy()
        seg_day = grid.sum(2)  # nseg, ndays
        adj_t = pd.Series(seg_day.sum(1)).groupby(segs["계약종"].astype(str).to_numpy()).sum()
        audit_years.append({
            "year": y, "rows": int(len(df)), "segments": int(nseg),
            "valid_rows_pct": round(float(valid.mean() * 100), 2),
            "bad_days": int(sum(1 for d in bad_days if d // 10000 == y)),
            "dense_segment_months_pct": round(float(dense[present_any].mean() * 100), 1),
            "partial_rows_filled": int((np.isnan(v).any(1) & ~on_bad).sum()),
            "raw_GWh": round(float(np.nansum(v)) / 1e6, 1), "adjusted_GWh": round(float(grid.sum()) / 1e6, 1),
            "by_tariff_pct_change": {t: round(float(adj_t[t] / raw_t[t] * 100 - 100), 2) for t in raw_t.index if raw_t[t] > 0},
        })

        seg_t = segs["계약종"].astype(str).to_numpy(); seg_r = segs["본부"].astype(str).to_numpy(); seg_i = segs["산업종"].astype(str).to_numpy()
        tot0 = grid.sum((1, 2))
        for t_ in np.unique(seg_t): sample_t.setdefault(t_, {})[y] = float(tot0[seg_t == t_].sum())
        for r_ in np.unique(seg_r): sample_r.setdefault(r_, {})[y] = float(tot0[seg_r == r_].sum())

        # 6. 판매량 보정 (검침 기준 ↔ 사용 시점 정렬)
        #  영업통계 월 판매량은 요금년월(검침) 기준이라 사용 시점과 어긋난다(저압·주택용은 검침일이 한 달에 고루 퍼져 약 반 달 늦음).
        #  그래서 AMI 격자를 같은 검침 기준으로 바꿔 '검침 기준 배율' F = 판매량 ÷ AMI(검침 기준)를 구하고,
        #  날마다 그날 사용량이 들어가는 요금월의 배율을 가중해 곱한다 → 크기는 판매량, 사용 시점은 AMI 그대로.
        #  검침 분포: 비율 α는 월말(달력 기준) 검침, 나머지는 검침일 1~31일 고르게. α는 계약종별로 배율의 월간 요동이 가장 작아지게 추정(LAG_ALPHA).
        if ADJ:
            tgt = ADJ.get(y, {})
            keys = list(zip(seg_t, seg_r, seg_i))
            T = np.full((nseg, 12, 24), np.nan); seen = set()
            for si_, k in enumerate(keys):
                a_ = tgt.get(k)
                if a_ is not None:
                    T[si_] = a_; seen.add(k)
            alpha = np.array([LAG_ALPHA.get(t_, LAG_ALPHA.get(tclass[t_][0], 0.0)) for t_ in seg_t], dtype=float)
            # 원자료가 판매량의 1%도 안 되는 계약종(가로등(갑) 등)은 일별 표본이 너무 성겨 검침 기준 변환이 잡음을 키우므로 달력 월 기준으로 맞춘다
            gsum = grid.sum((1, 2)); tsum = np.nansum(T, (1, 2)); sparse_t = []
            for t_ in np.unique(seg_t):
                mk = seg_t == t_
                if tsum[mk].sum() > 0 and gsum[mk].sum() / tsum[mk].sum() < 0.01:
                    alpha[mk] = 1.0; sparse_t.append(t_)
            alpha = alpha[:, None]
            dom = c.date.dt.day.to_numpy()
            spread = (32 - dom) / 31.0                                    # 검침일 균등일 때 그날이 같은 달 요금에 들어갈 확률
            S = alpha * 1.0 + (1 - alpha) * spread[None, :]               # nseg, ndays : 같은 달 요금월 몫
            Gb = np.zeros((nseg, 12, 24))
            for m in range(12):
                dm_ = np.where(cm == m)[0]
                Gb[:, m] += np.einsum("sd,sdh->sh", S[:, dm_], grid[:, dm_])
                if m < 11:
                    Gb[:, m + 1] += np.einsum("sd,sdh->sh", 1 - S[:, dm_], grid[:, dm_])
            dec_days = np.where(cm == 11)[0]
            dec_spread = np.einsum("d,sdh->sh", 1 - spread[dec_days], grid[:, dec_days])   # 검침일 균등분의 다음 해 1월 요금 몫(α 적용 전)
            jan_prev = (1 - alpha) * np.array([PREV_DEC.get(k, dec_spread[i]) for i, k in enumerate(keys)])  # 첫 해는 같은 해 12월로 대리
            Gb[:, 0] += jan_prev
            PREV_DEC.clear(); PREV_DEC.update({k: dec_spread[i] for i, k in enumerate(keys)})
            lost_unmatched = float(sum(np.nansum(a_) for k, a_ in tgt.items() if k not in seen))
            ok = ~np.isnan(T) & (Gb > 0)
            lost_zero = float(np.nansum(np.where(~np.isnan(T) & (Gb <= 0), T, 0)))
            F = np.where(ok, T / np.where(Gb > 0, Gb, 1), np.nan)
            big_of = np.array([tclass[t_][0] for t_ in seg_t])
            for grp_arr in (seg_t, big_of):
                for gname in np.unique(grp_arr):
                    gi_ = grp_arr == gname
                    num = np.where(ok[gi_], T[gi_], 0).sum(0); den = np.where(ok[gi_], Gb[gi_], 0).sum(0)
                    fg = np.divide(num, den, out=np.full_like(num, np.nan), where=den > 0)
                    need = gi_[:, None, None] & np.isnan(F) & (Gb > 0)
                    F = np.where(need & ~np.isnan(fg)[None], fg[None], F)
            miss = np.isnan(F) & (Gb > 0); fb_list = {}
            for si_ in np.where(miss.any((1, 2)))[0]:
                fb_list.setdefault(seg_t[si_], set()).update((np.where(miss[si_].any(1))[0] + 1).tolist())
            F = np.where(np.isnan(F), 1.0, F)
            before = float(grid.sum())
            for m in range(12):
                dm_ = np.where(cm == m)[0]
                Fn = F[:, m + 1] if m < 11 else F[:, 11]                  # 12월 사용 중 다음 해 1월 요금분은 12월 배율로 근사
                fday = S[:, dm_, None] * F[:, m][:, None, :] + (1 - S[:, dm_, None]) * Fn[:, None, :]
                grid[:, dm_] *= fday.astype(np.float32)
            adj_years.append({"year": y, "target_GWh": round(sum(float(np.nansum(a_)) for a_ in tgt.values()) / 1e6, 1),
                              "before_GWh": round(before / 1e6, 1), "after_GWh": round(float(grid.sum()) / 1e6, 1),
                              "unmatched_target_GWh": round(lost_unmatched / 1e6, 3), "zero_grid_target_GWh": round(lost_zero / 1e6, 3),
                              "unadjusted_tariff_months": {k: sorted(v) for k, v in fb_list.items()},
                              "calendar_basis_tariffs": sparse_t})

    # 7. 집계
    md = (cm * 3 + cd)  # 날짜별 (월,유형) 인덱스
    seg_md = np.zeros((nseg, 36, 24))
    for k in range(36):
        dd = np.where(md == k)[0]
        if len(dd):
            seg_md[:, k] = grid[:, dd].sum(1)
    seg_md = seg_md.reshape(nseg, 12, 3, 24)
    np.add.at(cube_t[:, yi], sti, seg_md)
    np.add.at(cube_i[:, yi], sii, seg_md)
    np.add.at(cube_r[:, yi], sri, seg_md)
    seas = np.array([SEASON_OF_MONTH[m + 1] for m in range(12)])
    seg_sd = np.zeros((nseg, 3, 3, 24))
    for si in range(3):
        seg_sd[:, si] = seg_md[:, seas == si].sum(1)
    smi = mid_of_t[sti]
    np.add.at(cross_mi[:, :, yi], (smi, sii), seg_sd)
    np.add.at(cross_mr[:, :, yi], (smi, sri), seg_sd)

    # 일별·시간별 (계약종)
    t_hour = np.zeros((len(tid), ndays, 24))
    for i in np.unique(sti):
        t_hour[i] = grid[sti == i].sum(0)
    for t, i in tid.items():
        daily_t.setdefault(t, []).extend(np.round(t_hour[i].sum(1) / 1e3, 1).tolist())  # MWh
    hourly.append(pd.DataFrame(t_hour.transpose(1, 2, 0).reshape(ndays * 24, len(tid)), columns=cats["계약종"],
                               index=pd.date_range(f"{y}-01-01", periods=ndays * 24, freq="h")))
    del grid, df, v
    print(f"pass2 {y}: valid {valid.mean():.1%}", flush=True)


# ── 저장 ────────────────────────────────────────────────────────────────────
def q(a, scale=1e3):
    """kWh → MWh, 소수 둘째 자리."""
    return np.round(a / scale, 2).tolist()


def q4(a, scale=1e3):
    """kWh → MWh, 유효숫자 4자리 (용량 절감용: 산업종·교차 집계)."""
    x = np.asarray(a, dtype=float) / scale
    with np.errstate(divide="ignore", invalid="ignore"):
        e = np.where(x > 0, np.floor(np.log10(np.abs(x))) - 3, 0)
    return (np.round(x / 10 ** e) * 10 ** e).round(6).tolist()


def dump(name, obj):
    p = OUT / name
    p.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"  {name}: {p.stat().st_size / 1e6:.2f} MB")


# 원자료에서 띄어쓰기만 다른 같은 산업종(2026.11 확인)은 집계 뒤 하나로 합친다
NAME_FIX = {"임대업;부동산 제외": "임대업; 부동산 제외"}
for bad, good in NAME_FIX.items():
    if bad in iid and good in iid:
        bi, gi = iid[bad], iid[good]
        cube_i[gi] += cube_i[bi]; cross_mi[:, gi] += cross_mi[:, bi]
        cube_i = np.delete(cube_i, bi, 0); cross_mi = np.delete(cross_mi, bi, 1)
        cats["산업종"].remove(bad); iid = {t: i for i, t in enumerate(cats["산업종"])}

meta = {
    "unit": "MWh (집계 값), 원자료 kWh",
    "basis": "ami-daily-corrected" if CORR_SYS else ("monthly-sales-adjusted" if ADJ else "ami-sample"),
    "basis_note": "AMI 일별 보정본(AMI 보급 부족분을 영업통계 판매량에 맞춘 자료)에서 수집 장애일을 이웃 정상일 × 계통 수요 배율로 채우고, 조합별 연간 합계를 판매실적으로 되돌린 뒤, 달마다 계통 총수요의 월별 비중에 맞춘 값" if CORR_SYS else "AMI 시간별 패턴을 영업통계 월 판매량(계약종×본부×산업종×월×시간대)에 맞춰 보정한 값. 날짜유형·일별 분포는 AMI 원자료 기준" if ADJ else "AMI 원자료(표본) 기준",
    "hour": "0 = 00~01시 (원자료 H01)",
    "years": years, "dtypes": DTYPES, "dtype_labels": ["평일", "토요일", "일요일·공휴일"],
    "seasons": SEASONS, "season_of_month": [SEASON_OF_MONTH[m] for m in range(1, 13)],
    "tariffs": cats["계약종"], "industries": cats["산업종"], "regions": cats["본부"], "mids": mids,
    "tariff_class": {t: {"big": b, "mid": m} for t, (b, m) in tclass.items()},
    "days": {str(y): cal_days.loc[y].unstack(fill_value=0).reindex(index=range(1, 13), columns=range(3), fill_value=0).to_numpy().tolist() for y in years},
    "dates_start": str(cal.date.iloc[0].date()),
    "bad_days": sorted(int(d) for d in bad_days),
    "holidays": sorted(int(d.strftime("%Y%m%d")) for d in kr.keys()),
}
dump("meta.json", meta)
dump("cube_tariff.json", {"dims": ["tariff", "year", "month", "dtype", "hour"], "data": q(cube_t)})
dump("cube_industry.json", {"dims": ["industry", "year", "month", "dtype", "hour"], "data": q4(cube_i)})
dump("cube_region.json", {"dims": ["region", "year", "month", "dtype", "hour"], "data": q(cube_r)})


def sparse_cross(arr, names_b, min_share=0.005):
    """중분류 안에서 마지막 연도 비중이 min_share 미만인 조합은 '기타'로 합친다(용량 절감)."""
    out = {}
    for a in range(arr.shape[0]):
        tot = arr[a, :, -1].sum()
        if tot <= 0:
            continue
        rest = np.zeros(arr.shape[2:])
        for b in range(arr.shape[1]):
            if arr[a, b].sum() <= 0:
                continue
            if arr[a, b, -1].sum() / tot >= min_share:
                out[f"{mids[a]}|{names_b[b]}"] = q4(arr[a, b])
            else:
                rest += arr[a, b]
        if rest.sum() > 0:
            out[f"{mids[a]}|기타(소규모 합계)"] = q4(rest)
    return out


dump("cube_cross.json", {"dims": ["year", "season", "dtype", "hour"],
                         "mid_industry": sparse_cross(cross_mi, cats["산업종"]),
                         "mid_region": sparse_cross(cross_mr, cats["본부"])})
dump("daily_tariff.json", {"unit": "MWh/일", "start": meta["dates_start"], "data": daily_t})

nat_out = nat.reset_index()[["ymd", "dtype", "rows", "null_share", "ratio", "row_ratio"]]
nat_bad = nat_out[nat_out.ymd.isin(bad_days)].round(3)
dump("audit.json", {
    "rule": "장애일 = 결측비중>3% 또는 총량이 같은 날짜유형 11일 이동중앙값 대비 평일·토 0.8~1.2배, 일·공휴일 0.6~1.4배를 벗어남 또는 기존 장애일" if CORR_SYS else "장애일 = 결측비중>3% 또는 행수<이동중앙값90% 또는 총량이 같은 날짜유형 11일 이동중앙값 대비 "
            "평일·토 0.8~1.2배, 일·공휴일 0.6~1.4배를 벗어남",
    "imputation": "장애일은 같은 날짜유형의 가장 가까운 정상일 값 × (그날 계통 총수요 ÷ 정상일 계통 총수요)로 채우고, AMI 자료가 판매량의 80%에 못 미친 계약종·연도에서 조합별로 튀는 날(1년 중앙값·평균의 8배 초과)·시간(앞뒤 7일 같은 시각 중앙값·평균의 8배 초과)을 같은 조합의 정상값으로 고친 뒤 계약종 묶음 합계를 판매실적으로 되돌림. 장애일이 아닌 날의 빈 칸은 0" if CORR_SYS else "장애일·결측 포함일·누락일은 같은 조합의 같은 달·같은 날짜유형 유효일 평균곡선으로 대체",
    "years": audit_years,
    "excluded_hq": excluded,
    "sample_tariff_GWh": {t: [round(v.get(y, 0) / 1e6, 3) for y in years] for t, v in sample_t.items()},
    "sample_region_GWh": {r: [round(v.get(y, 0) / 1e6, 3) for y in years] for r, v in sample_r.items()},
    "sales_adjust": ({"source": ADJ_PATH.name, "basis": ADJ_META.get("basis"), "description": ADJ_META.get("description"),
                      "matched_contract_months": ADJ_META.get("matchedContractMonths"), "excluded_contract_months": ADJ_META.get("excludedContractMonths"),
                      "fallback": "보정 파일에 없는 조합·월: 같은 계약종(없으면 대분류)·월·시간대 배율, 그것도 없으면 보정 없음",
                      "timing": "판매량은 요금년월(검침) 기준이라, AMI를 검침 기준으로 바꿔 배율을 구한 뒤 사용일마다 해당 요금월 배율을 가중해 적용(사용 시점 유지)",
                      "lag_alpha": LAG_ALPHA,
                      "years": adj_years} if ADJ else None),
    "bad_days": nat_bad.to_dict(orient="records"),
})
pd.concat(hourly).astype("float32").to_parquet(OUT / "hourly_tariff.parquet", compression="zstd")
print("done")
