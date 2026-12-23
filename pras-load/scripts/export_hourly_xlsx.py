"""보정 끝난 시간별 사용량(계약종 × 본부 × 업종 × 일 × 24시간) → 연도별 엑셀

  DIAG_EXPORT=1 python3 scripts/build_diag.py year <AMI_일별보정_YYYY.zip> <dir>   # dir/hourly_YYYY.npz 생성
  python3 scripts/export_hourly_xlsx.py <dir> <out_dir> [연도 ...]

값: MWh(유효숫자 4자리). 보정 순서는 build_diag.py와 같음(장애일 채움 → 칸별 연간 합계를 판매실적으로 되돌림 → 달력 월 맞춤).
"""
import sys, math
from pathlib import Path
import numpy as np, pandas as pd, xlsxwriter
sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_diag as B

NH, NI = B.NH, B.NI


def sig4(v):
    return float(f"{v:.4g}") if v else 0


def export(src, out, y):
    z = np.load(Path(src) / f"hourly_{y}.npz"); cells, A = z["cells"], z["A"]
    dates = pd.date_range(f"{y}-01-01", f"{y}-12-31")
    names = lambda c: (B.GROUPS[c // (NH * NI)], B.HQS[(c // NI) % NH].replace("본부", ""), B.INDS[c % NI])
    order = sorted(range(len(cells)), key=lambda k: (c := int(cells[k]), (c // (NH * NI), B.HQS[(c // NI) % NH], c % NI))[1])
    p = Path(out) / f"AMI_보정_시간별_{y}.xlsx"
    wb = xlsxwriter.Workbook(str(p), {"constant_memory": True, "strings_to_numbers": False})
    base = {"font_name": "Arial", "font_size": 10}
    f_h = wb.add_format({**base, "bold": True, "bg_color": "#E6F2E6", "align": "center", "valign": "vcenter", "text_wrap": True})
    f_d = wb.add_format({**base, "num_format": "yyyy-mm-dd"}); f_t = wb.add_format(base)
    f_n = wb.add_format({**base, "num_format": "0.####"})
    f_b = wb.add_format({**base, "bold": True}); f_w = wb.add_format({**base, "text_wrap": True, "valign": "top"})
    # 설명
    ws = wb.add_worksheet("설명"); ws.set_column(0, 0, 22); ws.set_column(1, 1, 110)
    info = [("자료", f"{y}년 시간별 전력 사용량(보정 후) — 계약종 × 본부 × 업종 × 일 × 24시간"),
            ("단위", "MWh(한 시간 사용량). 유효숫자 4자리로 반올림"),
            ("시각", "1시 = 0~1시 사용량, 24시 = 23~24시 사용량"),
            ("원자료", "AMI 일별 보정본(계약종 × 본부 × 산업종 × 일 × 24시간). AMI 보급 부족분을 영업통계 판매량에 맞춰 키운 자료"),
            ("보정 1", "수집 장애일(빈 칸 > 3%, 또는 같은 요일유형 11일 중앙값 대비 평일·토 ±20%, 일·공휴일 ±40% 밖, 또는 기존 장애일)을 같은 요일유형의 가장 가까운 정상일 값 × (그날 계통 총수요 ÷ 정상일 계통 총수요)로 채움"),
            ("보정 2", "칸(계약종 × 본부 × 업종)마다 연간 합계를 보정본(= 영업통계 판매량)으로 되돌림 — 총량은 판매실적과 같음"),
            ("보정 3", "달력 월 맞춤: 달마다 계통 총수요의 월별 비중에 맞게 같은 배율을 곱함(연간 합계 그대로). 영업통계 월값은 검침일 기준이라 쓰지 않음"),
            ("남는 한계", "보정 3의 배율은 전국 하나로 모든 계약종에 같게 적용됨. 장애일 값은 이웃 정상일의 모양을 따른 추정치(장애일 목록은 시뮬레이터 데이터·방법 › 결측·보정 내역)"),
            ("분류", "계약종 10개 묶음, 본부 15개(AMI 본부 = 사업소 관할, 시도 경계와 다름), 업종 24개 묶음(시뮬레이터와 같음)"),
            ("시트", "시간별(MWh): 칸 × 일 한 줄에 24시간. 연간 합계(MWh): 칸별 연간 사용량과 월별 합계"),
            ("만든 곳", "전력 사용 패턴 및 요금제 진단 시뮬레이터(pras-load) scripts/build_diag.py, scripts/export_hourly_xlsx.py")]
    ws.write(0, 0, f"AMI 보정 시간별 사용량 {y}", wb.add_format({**base, "bold": True, "font_size": 13}))
    for r, (k, v) in enumerate(info, start=2): ws.write(r, 0, k, f_b); ws.write(r, 1, v, f_w)
    # 시간별
    ws = wb.add_worksheet("시간별(MWh)")
    hdr = ["계약종", "본부", "업종", "날짜"] + [f"{h}시" for h in range(1, 25)]
    for c, h in enumerate(hdr): ws.write(0, c, h, f_h)
    ws.set_column(0, 0, 11); ws.set_column(1, 1, 12); ws.set_column(2, 2, 16); ws.set_column(3, 3, 11); ws.set_column(4, 27, 8)
    ws.freeze_panes(1, 4); r = 1
    for k in order:
        g, h, i = names(int(cells[k])); X = A[k]
        for d in range(len(dates)):
            ws.write_string(r, 0, g); ws.write_string(r, 1, h); ws.write_string(r, 2, i)
            ws.write_datetime(r, 3, dates[d].to_pydatetime(), f_d)
            row = X[d]
            for t in range(24): ws.write_number(r, 4 + t, sig4(float(row[t])))
            r += 1
    ws.autofilter(0, 0, r - 1, 27)
    # 연간 합계
    ws2 = wb.add_worksheet("연간 합계(MWh)")
    hdr2 = ["계약종", "본부", "업종", "연간"] + [f"{m}월" for m in range(1, 13)]
    for c, h in enumerate(hdr2): ws2.write(0, c, h, f_h)
    ws2.set_column(0, 2, 14); ws2.set_column(3, 15, 11); ws2.freeze_panes(1, 3)
    mon = dates.month.to_numpy() - 1
    for rr, k in enumerate(order, start=1):
        g, h, i = names(int(cells[k])); X = A[k]
        ws2.write_string(rr, 0, g); ws2.write_string(rr, 1, h); ws2.write_string(rr, 2, i)
        ws2.write_number(rr, 3, round(float(X.sum()), 1))
        for m in range(12): ws2.write_number(rr, 4 + m, round(float(X[mon == m].sum()), 1))
    ws2.autofilter(0, 0, len(order), 15)
    wb.close()
    print(y, r - 1, "rows", round(p.stat().st_size / 1e6, 1), "MB", round(float(A.sum()) / 1e6, 3), "TWh")


def export_compact(src, out, y):
    """시간별 × (계약종별 · 본부별 · 업종별) 넓은 표 + 칸별 연간·월 합계 — 파일 크기 수 MB"""
    z = np.load(Path(src) / f"hourly_{y}.npz"); cells, A = z["cells"], z["A"]
    dates = pd.date_range(f"{y}-01-01", f"{y}-12-31"); ND = len(dates)
    G = cells // (NH * NI); Hh = (cells // NI) % NH; I = cells % NI
    p = Path(out) / f"AMI_보정_시간별_{y}.xlsx"
    wb = xlsxwriter.Workbook(str(p), {"constant_memory": True})
    base = {"font_name": "Arial", "font_size": 10}
    f_h = wb.add_format({**base, "bold": True, "bg_color": "#E6F2E6", "align": "center", "valign": "vcenter", "text_wrap": True})
    f_d = wb.add_format({**base, "num_format": "yyyy-mm-dd"}); f_b = wb.add_format({**base, "bold": True}); f_w = wb.add_format({**base, "text_wrap": True, "valign": "top"})
    ws = wb.add_worksheet("설명"); ws.set_column(0, 0, 22); ws.set_column(1, 1, 110)
    info = [("자료", f"{y}년 시간별 전력 사용량(보정 후) — 계약종별 · 본부별 · 업종별"),
            ("단위", "MWh(한 시간 사용량). 유효숫자 4자리로 반올림. '합계'는 반올림 전 값의 합"),
            ("시각", "시 1 = 0~1시 사용량, 24 = 23~24시 사용량"),
            ("원자료", "AMI 일별 보정본(계약종 × 본부 × 산업종 × 일 × 24시간). AMI 보급 부족분을 영업통계 판매량에 맞춰 키운 자료"),
            ("보정 1", "수집 장애일(빈 칸 > 3%, 또는 같은 요일유형 11일 중앙값 대비 평일·토 ±20%, 일·공휴일 ±40% 밖, 또는 기존 장애일)을 같은 요일유형의 가장 가까운 정상일 값 × (그날 계통 총수요 ÷ 정상일 계통 총수요)로 채움"),
            ("보정 2", "칸(계약종 × 본부 × 업종)마다 연간 합계를 보정본(= 영업통계 판매량)으로 되돌림 — 총량은 판매실적과 같음"),
            ("보정 3", "달력 월 맞춤: 달마다 계통 총수요의 월별 비중에 맞게 같은 배율을 곱함(연간 합계 그대로). 영업통계 월값은 검침일 기준이라 쓰지 않음"),
            ("남는 한계", "보정 3의 배율은 전국 하나로 모든 계약종에 같게 적용됨. 장애일 값은 이웃 정상일의 모양을 따른 추정치(장애일 목록은 시뮬레이터 데이터·방법 › 결측·보정 내역)"),
            ("분류", "계약종 10개 묶음, 본부 15개(AMI 본부 = 사업소 관할, 시도 경계와 다름), 업종 24개 묶음(시뮬레이터와 같음)"),
            ("시트", "계약종별 · 본부별 · 업종별: 한 줄이 한 시간(8,760~8,784줄), 열이 구분. 칸별 연간·월 합계: 계약종 × 본부 × 업종 조합마다 연간·월 사용량(시간별 세 구분을 함께 쓴 값은 이 표로 확인)"),
            ("만든 곳", "전력 사용 패턴 및 요금제 진단 시뮬레이터(pras-load) scripts/build_diag.py, scripts/export_hourly_xlsx.py")]
    ws.write(0, 0, f"AMI 보정 시간별 사용량 {y}", wb.add_format({**base, "bold": True, "font_size": 13}))
    for r, (k, v) in enumerate(info, start=2): ws.write(r, 0, k, f_b); ws.write(r, 1, v, f_w)
    def wide(name, key, labels):
        M = np.zeros((len(labels), ND, 24))
        np.add.at(M, key, A)
        ws = wb.add_worksheet(name)
        hdr = ["날짜", "시"] + labels + ["합계"]
        for c, h in enumerate(hdr): ws.write(0, c, h, f_h)
        ws.set_row(0, 30); ws.set_column(0, 0, 11); ws.set_column(1, 1, 5); ws.set_column(2, len(hdr) - 1, 10); ws.freeze_panes(1, 2)
        r = 1; tot = M.sum(0)
        for d in range(ND):
            dt = dates[d].to_pydatetime()
            for t in range(24):
                ws.write_datetime(r, 0, dt, f_d); ws.write_number(r, 1, t + 1)
                for j in range(len(labels)): ws.write_number(r, 2 + j, sig4(float(M[j, d, t])))
                ws.write_number(r, 2 + len(labels), sig4(float(tot[d, t]))); r += 1
        ws.autofilter(0, 0, r - 1, len(hdr) - 1)
    wide("계약종별", G, list(B.GROUPS))
    wide("본부별", Hh, [h.replace("본부", "") for h in B.HQS])
    wide("업종별", I, list(B.INDS))
    ws2 = wb.add_worksheet("칸별 연간·월 합계")
    hdr2 = ["계약종", "본부", "업종", "연간"] + [f"{m}월" for m in range(1, 13)]
    for c, h in enumerate(hdr2): ws2.write(0, c, h, f_h)
    ws2.set_column(0, 2, 14); ws2.set_column(3, 15, 11); ws2.freeze_panes(1, 3)
    mon = dates.month.to_numpy() - 1
    order = sorted(range(len(cells)), key=lambda k: (int(G[k]), B.HQS[int(Hh[k])], int(I[k])))
    for rr, k in enumerate(order, start=1):
        ws2.write_string(rr, 0, B.GROUPS[int(G[k])]); ws2.write_string(rr, 1, B.HQS[int(Hh[k])].replace("본부", "")); ws2.write_string(rr, 2, B.INDS[int(I[k])])
        ws2.write_number(rr, 3, round(float(A[k].sum()), 1))
        for m in range(12): ws2.write_number(rr, 4 + m, round(float(A[k][mon == m].sum()), 1))
    ws2.autofilter(0, 0, len(order), 15)
    wb.close()
    print(y, round(p.stat().st_size / 1e6, 2), "MB", round(float(A.sum()) / 1e6, 3), "TWh")


if __name__ == "__main__":
    src, out = sys.argv[1], sys.argv[2]; Path(out).mkdir(parents=True, exist_ok=True)
    ys = sys.argv[3:]
    full = "--full" in ys; ys = [y for y in ys if y != "--full"] or [p.stem[7:] for p in sorted(Path(src).glob("hourly_*.npz"))]
    for y in ys: (export if full else export_compact)(src, out, int(y))
