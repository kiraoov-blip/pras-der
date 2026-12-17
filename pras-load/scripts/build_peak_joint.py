"""계통부하 엑셀(시장수요(후)·총수요(후)) → 연도별 상위 N시간의 (월, 날짜유형, 시각) 목록 → peak_joint.json
날짜유형: 0 평일 / 1 토요일 / 2 일요일·공휴일(holidays.KR). '1시' 열 = 00~01시 → 시각 0. 마지막 해는 자료 끝까지(부분 연도)."""
import sys, json, warnings
import numpy as np, pandas as pd, holidays
warnings.simplefilter("ignore")
src, out = sys.argv[1], sys.argv[2]
kr = holidays.KR(years=range(2015, 2028))
res = {}
def topn(vals, dd, N):
    flat = vals.ravel(); flat = np.where(np.isfinite(flat), flat, -np.inf)
    lst = []
    for i in np.argsort(-flat, kind="stable")[:N]:
        di, h = divmod(int(i), 24); d = dd[di]
        dt = 2 if (d.weekday() == 6 or d.date() in kr) else (1 if d.weekday() == 5 else 0)
        lst.append([d.month - 1, dt, h])
    return lst
for sh, key in [("시장수요(후)", "m"), ("총수요(후)", "")]:
    df = pd.read_excel(src, sheet_name=sh, header=None)
    hdr = [str(x) for x in df.iloc[0]]; h1 = hdr.index("1시")
    body = df.iloc[1:]; dates = pd.to_datetime(body[0], errors="coerce")
    body, dates = body[dates.notna()], dates[dates.notna()].reset_index(drop=True)
    vals = body.iloc[:, h1:h1 + 24].apply(pd.to_numeric, errors="coerce").to_numpy(float)
    for N in (100, 300):
        res.setdefault(f"{N}{key}", {})
        for y in sorted(set(dates.dt.year)):
            sel = (dates.dt.year == y).to_numpy()
            res[f"{N}{key}"][str(y)] = topn(vals[sel], dates[sel].reset_index(drop=True), N)
    res["end_" + (key or "t")] = str(dates.max().date())
json.dump(res, open(out, "w"), separators=(",", ":"))
print({k: (list(v.keys())[0], list(v.keys())[-1]) if isinstance(v, dict) else v for k, v in res.items()})
