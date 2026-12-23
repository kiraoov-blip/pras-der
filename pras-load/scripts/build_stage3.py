"""3단계(개선 설계) 입력 자료 → data/stage3.json

입력(모두 공개 자료 또는 사내 영업통계, 종합현황 미사용):
  --kw   계약전력구간별 판매실적 xlsx (연도별 1개씩, 월 × 본부 × 계약전력구간 × 계약종(소))
  --mc   한국은행 기업경영분석 제조원가명세서(제11차 KSIC, 2009~) xlsx
  --pl   한국은행 기업경영분석 손익계산서(제11차 KSIC, 2009~) xlsx
  --g11  제11차 장기 송변전설비계획 PDF를 pdftotext -layout 으로 바꾼 txt
  --g10  제10차 장기 송변전설비계획 txt (같은 방식)
  --diag data/diag.json (본부별 2016·2025 판매량, AMI 일별 보정본 기준)

python3 scripts/build_stage3.py --kw a.xlsx b.xlsx ... --mc mc.xlsx --pl pl.xlsx --g11 p11.txt --g10 p10.txt --diag data/diag.json --out data/stage3.json
"""
import argparse, json, re
from collections import defaultdict
import pandas as pd

HQ = ["서울", "남서울", "인천", "경기북부", "경기", "강원", "충북", "대전세종충남", "전북", "광주전남", "대구", "경북", "부산울산", "경남", "제주"]
BIG = ["1 ~ 99", "100 ~ 499", "500 ~ 999", "1000 ~ 9999", "10000 ~ 99999", "100000 이상"]
CLS = ["산업용(갑)", "산업용(을)", "일반용(갑)", "일반용(을)"]
YEARS_FIN = [str(y) for y in range(2016, 2026)]


def read_kw(paths):
    frames = []
    for p in paths:
        for name, df in pd.read_excel(p, sheet_name=None, header=None, engine="calamine").items():
            hdr = list(df.iloc[4]); body = df.iloc[5:]
            body = body[body[0].astype(str).str.match(r"^20\d\d\.\d\d$")]
            cols = [f"{h}_{i}" if h == "증감" else h for i, h in enumerate(hdr)]
            body.columns = cols; frames.append(body)
    D = pd.concat(frames)
    for c in ["고객호수", "계약전력", "요금적용전력", "판매량", "판매수입", "기본요금", "사용량요금"]:
        D[c] = pd.to_numeric(D[c], errors="coerce").fillna(0)
    D["y"] = D["조회기간"].str[:4]
    D["hq"] = D["본부"].str.replace("본부", "", regex=False)
    return D


def build_kw(D):
    small = sorted(D["계약전력구간(소)"].unique(), key=lambda s: int(re.match(r"\d+", s).group()))
    big_of = {}
    for s, b in D[["계약전력구간(소)", "계약전력구간(대)"]].drop_duplicates().values: big_of[s] = b
    years = sorted(D["y"].unique())
    out = {"years": years, "small": small, "big": BIG, "big_of": [BIG.index(big_of[s]) for s in small], "cls": CLS + ["전체"], "hq": HQ,
           "fields": ["cust", "kw", "dem", "kwh", "rev", "base"],
           "units": "cust=연평균 호, kw·dem=연평균 kW(계약전력·요금적용전력), kwh=MWh, rev·base=백만원", "y": {}}
    for y in years:
        Y = D[D["y"] == y]; nm = Y["조회기간"].nunique()
        def pack(sub):
            g = sub.groupby("계약전력구간(소)")[["고객호수", "계약전력", "요금적용전력", "판매량", "판매수입", "기본요금"]].sum()
            rows = []
            for s in small:
                if s in g.index:
                    r = g.loc[s]
                    rows.append([round(r["고객호수"] / nm, 1), round(r["계약전력"] / nm), round(r["요금적용전력"] / nm), round(r["판매량"] / 1e3, 1), round(r["판매수입"] / 1e6, 1), round(r["기본요금"] / 1e6, 1)])
                else: rows.append([0, 0, 0, 0, 0, 0])
            return rows
        cls = [pack(Y[Y["계약종별(중)"] == c]) for c in CLS] + [pack(Y)]
        ind = Y[Y["계약종별(대)"] == "산업용"]
        hq = []
        for h in HQ:
            H = ind[ind["hq"] == h]; g = H.groupby("계약전력구간(대)")[["고객호수", "판매량", "판매수입"]].sum()
            hq.append([[round(g.loc[b, "고객호수"] / nm, 1), round(g.loc[b, "판매량"] / 1e3, 1), round(g.loc[b, "판매수입"] / 1e6, 1)] if b in g.index else [0, 0, 0] for b in BIG])
        hq_all = [round(Y[Y["hq"] == h]["판매량"].sum() / 1e3, 1) for h in HQ]
        out["y"][y] = {"cls": cls, "ind_hq": hq, "hq_kwh": hq_all, "months": int(nm)}
    return out


def build_fin(mc_path, pl_path):
    def rd(p):
        v = pd.read_excel(p, sheet_name=0, header=0, engine="calamine"); v.columns = [str(c) for c in v.columns]; return v
    mc, pl = rd(mc_path), rd(pl_path)
    codes = [c for c in mc["코드(업종코드)"].unique() if c.startswith("C")]
    names = dict(mc[["코드(업종코드)", "업종코드"]].drop_duplicates().values)
    sizes = ["종합", "대기업", "대기업_중견", "중소기업", "중기업", "소기업"]
    def tab(df, acc):
        t = df[df["계정항목"] == acc].set_index(["코드(업종코드)", "기업규모"])[YEARS_FIN]
        return {(c, s): [None if pd.isna(x) else round(float(x)) for x in t.loc[(c, s)].values] if (c, s) in t.index else [None] * len(YEARS_FIN) for c in codes for s in sizes}
    T = {"sales": tab(pl, "매출액"), "op": tab(pl, "영업손익"), "elec": tab(mc, "전력비"), "mfg": tab(mc, "당기총제조비용"), "gas": tab(mc, "가스수도비")}
    data = {c: {s: {k: T[k][(c, s)] for k in T} for s in sizes} for c in codes}
    return {"years": YEARS_FIN, "sizes": sizes, "codes": codes, "names": {c: re.sub(r"^[A-Z0-9,\-]+\s", "", names[c]) for c in codes},
            "unit": "백만원", "data": data,
            "source": "한국은행 기업경영분석(제11차 한국표준산업분류, 2009~) 제조원가명세서·손익계산서, 법인기업"}


def parse_grid(path):
    txt = open(path, encoding="utf-8").read().splitlines()
    num = re.compile(r"^-?\d+(\.\d+)?\*?$")
    rows, cur = [], None
    for ln in txt:
        s = ln.strip()
        if not s: continue
        t = [x for x in re.split(r"\s{2,}", s) if x]
        hm = re.match(r"^(765|500|345|154|150|130|70|-)\s+(?:\(DC\)\s+)?(\S+(?:\s*-\s*\S+)?)\s+([’‘'][^\s]+)\s*(.*)$", s)
        hx = None if hm else re.match(r"^(765|345)\s+([’‘'][^\s]+)\s*(.*)$", s)   # 지역 칸이 위아래 줄로 갈라진 권역 간 선로
        if hx:
            hm = hx; grp = (hx.group(1), "권역간-", hx.group(2), hx.group(3))
        elif hm:
            grp = hm.groups()
        if hm:
            rest = [x for x in re.split(r"\s{2,}", grp[3].strip()) if x]
            cur = {"v": grp[0], "reg": grp[1].replace(" ", ""), "date": grp[2], "sub": None, "lines": []}; rows.append(cur)
            if len(rest) >= 3 and num.match(rest[-1]) and re.match(r"^\d+$", rest[-2]):
                km = float(rest[-1].rstrip("*")); c = int(rest[-2]); mid = rest[:-2]
                if len(mid) == 2:
                    cur["sub"] = mid[0] if mid[0] != "-" else None; cur["lines"].append((mid[1], c, km))
                elif len(mid) == 1: cur["lines"].append((mid[0], c, km))
            elif rest and rest[0] != "-": cur["sub"] = rest[0]
        elif cur and len(t) >= 3 and num.match(t[-1]) and re.match(r"^\d+$", t[-2]) and not re.match(r"^\d+$", t[0]):
            cur["lines"].append((" ".join(t[:-2]), int(t[-2]), float(t[-1].rstrip("*"))))
    for r in rows:
        m = re.search(r"(\d\d)\.", r["date"]); r["year"] = 2000 + int(m.group(1)) if m else None; r["after"] = "이후" in r["date"]
    return rows


EXC = re.compile(r"차단기|ESS|무효|대체|동기조상기|STATCOM|한류|모선|BtB|Tie")


def agg_grid(rows, y0, y1):
    hq = {h: {"sub": 0, "ckm": 0.0, "n": 0} for h in HQ}; gw = defaultdict(lambda: {"sub": 0, "ckm": 0.0, "n": 0})
    for r in rows:
        if r["after"] or r["year"] is None or not (y0 <= r["year"] <= y1): continue
        if r["v"] == "154" and r["reg"] in hq: a = hq[r["reg"]]
        elif r["v"] in ("345", "765"): a = gw[r["reg"] if "-" not in r["reg"] else "권역 간"]
        else: continue
        s = r["sub"]
        if s and not s.startswith(("☆", "★")) and not EXC.search(s): a["sub"] += 1
        for nm, c, km in r["lines"]:
            if nm.startswith(("☆", "★")) or km <= 0: continue
            a["ckm"] += c * km
        a["n"] += 1
    for a in list(hq.values()) + list(gw.values()): a["ckm"] = round(a["ckm"])
    return hq, dict(gw)


def build_grid(g11, g10):
    h11, w11 = agg_grid(parse_grid(g11), 2024, 2038)
    h10, w10 = agg_grid(parse_grid(g10), 2022, 2036)
    return {
        "plans": [
            {"name": "제10차 장기 송변전설비계획", "period": "2022~2036", "invest_tril": 56.5, "years": [2021, 2029, 2036],
             "ckm": {"765kV": [1024, 1032, 1032], "345kV": [9899, 12195, 17643], "154kV": [23769, 29949, 35922], "HVDC": [498, 1774, 3084]},
             "subs": {"765kV": [8, 9, 9], "345kV": [118, 148, 166], "154kV": [760, 933, 1026], "HVDC": [6, 17, 27]},
             "mva": {"765kV": [44110, 56110, 56110], "345kV": [144070, 176570, 202570], "154kV": [156000, 179460, 192620], "HVDC": [4400, 35700, 66200]}},
            {"name": "제11차 장기 송변전설비계획", "period": "2024~2038", "invest_tril": 72.8, "years": [2023, 2030, 2038],
             "ckm": {"765kV": [1024, 1032, 1032], "345kV": [9994, 13134, 19284], "154kV": [24086, 31317, 37049], "HVDC": [492, 1768, 3818]},
             "subs": {"765kV": [8, 9, 9], "345kV": [117, 154, 179], "154kV": [775, 951, 1081], "HVDC": [6, 17, 28]},
             "mva": {"765kV": [46110, 56110, 56110], "345kV": [146470, 193970, 228970], "154kV": [160586, 187226, 204646], "HVDC": [4400, 35900, 55400]}}],
        "dist": {"name": "제1차 장기 배전계획", "period": "2024~2028", "invest_tril": 10.2, "invest_der_tril": 2.0, "invest_load_tril": 8.2,
                 "der_gw": {"2024": 25.5, "2025": 28.1, "2026": 30.7, "2027": 33.4, "2028": 36.6}, "pv_share": 95, "new_feeders": 255, "new_ckm": 6476},
        "hq154_11": h11, "hq154_10": h10, "gw345_11": w11, "gw345_10": w10,
        "note": "본부별 값은 계획서 붙임 '연도별 송변전설비계획' 표의 154kV 사업을 본부별로 더한 것(계획기간 안, 발전소 접속설비·차단기 대체·무효전력설비·ESS 제외). 변전소 수는 신설(분기 포함), 선로는 회선 × 길이(C-km)의 신설분 합으로 계획서 총괄표와 정의가 조금 다릅니다.",
        "source": "한국전력공사 제10차(2023.4)·제11차(2025.5) 장기 송변전설비계획, 제1차 장기 배전계획(2025.7), 한전 보도자료(2025.5.27, 2025.7.29)"}


def hq_kwh_diag(path):
    d = json.load(open(path, encoding="utf-8")); cells = d["cells"]; out = {}
    names = [h.replace("본부", "") for h in d["hqs"]]
    for y in ("2016", "2025"):
        e = d["y"][y]["e"]; s = defaultdict(float)
        for k, c in enumerate(cells): s[names[c[1]]] += e[k]
        out[y] = [round(s[h]) for h in HQ]
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--kw", nargs="+", required=True); ap.add_argument("--mc", required=True); ap.add_argument("--pl", required=True)
    ap.add_argument("--g11", required=True); ap.add_argument("--g10", required=True); ap.add_argument("--diag", required=True); ap.add_argument("--out", required=True)
    a = ap.parse_args()
    out = {"kw": build_kw(read_kw(a.kw)), "fin": build_fin(a.mc, a.pl), "grid": build_grid(a.g11, a.g10), "hq_ami_mwh": hq_kwh_diag(a.diag)}
    out["kw"]["source"] = "한전 영업통계 계약전력구간별 판매실적(월 × 본부 × 계약전력구간 × 계약종), 연간 합계·연평균"
    json.dump(out, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print("ok", a.out)
