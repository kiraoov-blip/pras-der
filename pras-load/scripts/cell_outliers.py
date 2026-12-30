"""AMI 일별 보정본의 칸(조합)별 이상치 보정 — build_diag.py · build_data.py(--corrected) 공통

보정본은 AMI 보급 부족분을 판매실적에 맞춰 키운 자료라, AMI가 거의 달리지 않은 칸(예: 2016~2017년 가로등)에서는
몇 안 되는 계량값에 큰 배율이 곱해져 특정 날·시간이 평소의 수십 배로 튀는 일이 있습니다(예: 2016.12 대구 가로등이 평소 달의 약 60배).
계통 전체 기준의 장애일 판정(전국 하루 합계)으로는 이런 칸 단위 이상이 잡히지 않아, 칸마다 따로 찾아 고칩니다.

규칙
  ① 이상일: 칸의 하루 사용량이 그 칸 1년 중앙값(사용이 있는 날)과 1년 평균(위 10% 날 제외)의 K_DAY배를 모두 넘고, 차이가 ABS_DAY MWh 이상
     → 같은 칸 · 같은 요일유형의 가장 가까운 정상일 값으로 바꿈
  ② 이상 시간: 정상일 가운데 한 시간 값이 같은 칸 · 같은 시각의 앞뒤 7일 중앙값과 그 칸 1년 평균의 K_HOUR배를 모두 넘고, 차이가 ABS_HOUR MWh 이상
     → 그 중앙값으로 바꿈
  ③ 총량: 고친 칸은 고친 뒤 합계를 그대로 두고, 계약종 묶음마다 합계를 보정본(= 판매실적) 합계로 되돌림.
     튀었던 양은 같은 계약종 묶음의 모든 칸에 사용량 비례로 다시 나뉩니다.
"""
import numpy as np

# 적용 대상: AMI 자료가 판매량의 80%에 못 미친 계약종 · 연도만(보정 배율이 커서 튀는 값이 생기는 곳).
# 보급이 충분한 계약종(예: 산업용)은 발전소 소내전력처럼 원래 들쭉날쭉한 큰 부하가 있어 건드리지 않음. 임시전력은 원래 간헐적이라 제외.
# 값 = 'AMI 보급·자료 신뢰도' 화면의 계약종별 AMI 자료 ÷ 판매실적(%), 2016~2025
COVER = {"주택용": [50, 57, 63, 67, 72, 79, 80, 84, 93, 98], "일반용": [58, 61, 65, 66, 67, 72, 72, 77, 86, 93],
         "교육용": [96, 97, 97, 96, 93, 99, 99, 99, 100, 100], "산업용": [88, 91, 91, 84, 89, 95, 95, 97, 100, 100],
         "농사용": [40, 41, 42, 43, 48, 49, 49, 54, 72, 82], "가로등": [15, 18, 21, 23, 24, 28, 29, 32, 37, 45],
         "심야": [11, 14, 21, 27, 34, 37, 39, 46, 69, 79]}
G10_CLS = ["주택용", "일반용", "일반용", "교육용", "산업용", "산업용", "농사용", "가로등", "심야", None]   # build_diag.GROUPS 순서
COVER_MIN = 80


def target_groups(year):
    """그해 칸 이상치 보정을 적용할 계약종 묶음 번호(build_diag.GROUPS 기준)"""
    yi = int(year) - 2016
    return {g for g, c in enumerate(G10_CLS) if c and 0 <= yi < 10 and COVER[c][yi] < COVER_MIN}


K_DAY, ABS_DAY = 8.0, 5.0       # 배, MWh/일
K_HOUR, ABS_HOUR = 8.0, 2.0     # 배, MWh/h


def fix(A, dt, grp, tot0, year, k_day=K_DAY, abs_day=ABS_DAY, k_hour=K_HOUR, abs_hour=ABS_HOUR):
    """A: (칸, 날, 24) MWh — 제자리 수정. dt: 날별 요일유형(0 평일·1 토·2 일공휴일). grp: 칸별 계약종 묶음 번호. tot0: 칸별 보정본 연간 합계.
    반환: 통계 dict. build_data.py는 kWh 단위라 같은 기준을 kWh로 바꿔 넘깁니다."""
    n, nd, _ = A.shape
    nday = 0; nh = 0; log = []
    tg = target_groups(year); cand_row = np.isin(grp, list(tg))
    import warnings
    for _ in range(4):                        # 튄 날이 많으면 평균이 부풀어 일부가 남으므로 다시 찾음
        daily = A.sum(2)
        pos = np.where(daily > 0, daily, np.nan)
        with np.errstate(all="ignore"), warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            med = np.nan_to_num(np.nanmedian(pos, 1))
        srt = np.sort(daily, 1); mean_d = srt[:, : max(1, int(nd * 0.9))].mean(1)   # 위 10%를 뺀 평균(튄 날이 평균을 부풀리지 않게)
        badd = (daily > k_day * med[:, None]) & (daily > k_day * mean_d[:, None]) & (daily - med[:, None] > abs_day) & (med[:, None] > 0)
        rows_d = np.where(badd.any(1) & cand_row)[0]
        if not len(rows_d): break
        for r in rows_d:
            b = badd[r]; good = np.where(~b & (daily[r] > 0))[0]
            if not len(good): continue
            before = float(A[r].sum())
            for d in np.where(b)[0]:
                cand = good[dt[good] == dt[d]]
                if not len(cand): cand = good
                g = cand[np.argmin(np.abs(cand - d))]
                A[r, d] = A[r, g]; nday += 1
            log.append((int(r), int(b.sum()), before, float(A[r].sum())))
    # ② 이상 시간
    for _ in range(3):
        hit = 0
        for r in np.where((A.max((1, 2)) > abs_hour) & cand_row)[0]:
            X = A[r]
            pad = np.pad(X, ((7, 7), (0, 0)), mode="edge")
            ref = np.median(np.lib.stride_tricks.sliding_window_view(pad, 15, axis=0), axis=2)   # 같은 시각의 앞뒤 7일 중앙값
            sp = (X > k_hour * ref) & (X > k_hour * X.mean()) & (X - ref > abs_hour) & (ref > 0)
            if sp.any():
                before = float(X.sum()); X[sp] = ref[sp]; nh += int(sp.sum()); hit += 1
                log.append((int(r), -int(sp.sum()), before, float(X.sum())))
        if not hit: break
    fixed = np.zeros(n, bool); fixed[[l[0] for l in log]] = True
    # ③ 칸별 목표 합계: 고친 칸은 고친 뒤 합계, 나머지는 보정본 합계 → 계약종 묶음 합계를 보정본에 맞춤
    cur = A.sum((1, 2))
    tgt = np.where(fixed, cur, tot0)
    with np.errstate(all="ignore"):
        f_row = np.where(cur > 0, tgt / np.where(cur > 0, cur, 1), 1.0)
    A *= f_row.astype(np.float32)[:, None, None]
    excess = {}
    for g in np.unique(grp):
        m = grp == g; s0 = float(tot0[m].sum()); s1 = float(A[m].sum((1, 2)).sum())
        if s1 > 0 and abs(s0 - s1) > 1e-6 * max(s0, 1):
            A[m] *= np.float32(s0 / s1); excess[int(g)] = s0 - s1
    return {"groups": sorted(tg), "days": nday, "hours": nh, "cells": int(fixed.sum()), "log": log, "excess": excess}
