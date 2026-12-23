"""사용 진단(1단계) 보조 입력 → build/
 1) temp_daily.parquet : 본부 대표 관측소의 일평균·일최고 기온(기상청 ASOS 시간자료)
 2) sys_hourly.parquet : (build/*/sysload_hourly.parquet = build_sysload.py 결과를 합쳐) 계통 총수요·태양광(전력거래소 집계·PPA·자가용)·풍력·순부하 (MW, 1시 = 00~01시)
사용: python3 scripts/build_diag_inputs.py <업로드 폴더> <build 폴더>
 - 풍력: 2017.1~2023.12 연료원별 시간대별 전력거래량, 2024 설비용량 및 전력거래량, 2025 지역별 시간별 태양광·풍력.
   2016은 연료원이 '신재생'으로 묶여 있어 2017년의 같은 달·시각 평균 패턴에 2016/2017 연간 비율(에너지공단 보급통계)을 곱해 추정.
"""
import sys, glob, os, csv, io
from pathlib import Path
import numpy as np, pandas as pd

UP, OUT = Path(sys.argv[1]), Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)
# 본부 → 대표 관측소(복수면 평균)
HQ_ST = {"서울본부": [108], "남서울본부": [108], "인천본부": [112], "경기본부": [119], "경기북부본부": [98], "강원본부": [101, 105],
         "충북본부": [131], "대전세종충남본부": [133], "전북본부": [146], "광주전남본부": [156], "대구본부": [143], "경북본부": [136, 138],
         "부산울산본부": [159, 152], "경남본부": [155], "제주본부": [184]}
need = sorted({s for v in HQ_ST.values() for s in v})

def temps():
    rows = []
    for f in sorted(glob.glob(str(UP / "OBS_ASOS_TIM_20*.xls"))):
        with open(f, encoding="cp949", newline="") as fh:
            r = csv.reader(fh, delimiter="\t"); hdr = next(r)
            it, ix = hdr.index("일시"), hdr.index("기온(°C)")
            for row in r:
                try: st = int(row[0])
                except: continue
                if st not in need: continue
                v = row[ix].strip()
                rows.append((st, row[it][:10], float(v) if v not in ("", "-") else np.nan))
    d = pd.DataFrame(rows, columns=["st", "date", "t"])
    g = d.groupby(["st", "date"]).t.agg(["mean", "max"]).reset_index()
    out = []
    for hq, sts in HQ_ST.items():
        x = g[g.st.isin(sts)].groupby("date")[["mean", "max"]].mean()
        x["hq"] = hq; out.append(x.reset_index())
    T = pd.concat(out); T["date"] = pd.to_datetime(T["date"])
    T.to_parquet(OUT / "temp_daily.parquet")
    print("temp", T.date.min(), T.date.max(), T.groupby("hq").size().to_dict())

def rd(path):
    for e in ("cp949", "utf-8-sig"):
        try: return pd.read_csv(path, encoding=e)
        except UnicodeDecodeError: pass

def wind():
    parts = []
    def add(path, dcol, hcol, fcol, vcol, key="풍력"):
        d = rd(path); d.columns = [c.strip() for c in d.columns]
        d = d[d[fcol].astype(str).str.strip() == key]
        v = pd.to_numeric(d[vcol].astype(str).str.replace(",", ""), errors="coerce")
        ts = pd.to_datetime(d[dcol].astype(str).str[:10]) + pd.to_timedelta(d[hcol].astype(int) - 1, unit="h")
        parts.append(pd.Series(v.values, index=ts).groupby(level=0).sum())
    g = lambda p: glob.glob(str(UP / p))[0]
    add(g("31a7fe13-*20201231.csv"), "거래일자", "거래시간", "연료원", "전력거래량(MWh)")
    add(g("9b6e82bf-*20220430.csv"), "거래일", "거래시간", "연료원", "전력거래량")
    add(g("ed4cf142-*20231031.csv"), "거래일", "거래시간", "연료원", "전력거래량(MWh)")
    add(g("9a6e4a1e-*20231231.csv"), "거래일", "거래시간", "연료원", "전력거래량(MWh)")
    add(g("bcfd9571-*20241231.csv"), "거래일자", "시간", "원료원", "전력거래량(MWh)")
    add(g("29641226-*20251231.csv"), "거래일", "거래시간", "연료원", "전력거래량(MWh)")
    W = pd.concat(parts).groupby(level=0).sum().sort_index()
    W = W[~W.index.duplicated()]
    # 2016 추정
    w17 = W["2017"]; prof = w17.groupby([w17.index.month, w17.index.hour]).mean()
    idx = pd.date_range("2016-01-01", "2016-12-31 23:00", freq="h")
    est = pd.Series([prof[(t.month, t.hour)] for t in idx], index=idx)
    ratio = 1683.0 / 2169.0   # 보급통계 풍력 발전량 2016/2017 (GWh, 통계표1 1.2 발전량)
    est = est / est.sum() * w17.sum() * ratio
    return pd.concat([est, W]).sort_index()

def sysload(W):
    S = pd.concat([pd.read_parquet(p) for p in sorted(glob.glob(str(OUT / "*" / "sysload_hourly.parquet")))]).sort_index()
    S = S[~S.index.duplicated(keep="last")]
    S["wind"] = W.reindex(S.index).astype("float32")
    S["pv"] = S.pv_kpx + S.pv_ppa + S.pv_btm
    S["net"] = S.total - S.pv - S.wind.fillna(0)
    S.to_parquet(OUT / "sys_hourly.parquet", compression="zstd")
    print("sys", S.index.min(), S.index.max(), {y: round(float(g.wind.sum()) / 1e3) for y, g in S.groupby(S.index.year)})

if __name__ == "__main__":
    temps()
    sysload(wind())
