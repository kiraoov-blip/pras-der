"""현황 탭 데이터(data/status.json)
- 용도별·제조업종별 판매량 2016~2025: 한국전력통계(kepco-stat/build/data.json, 한국은행 업종 구분)
- 제조업종별 부하율·저녁 비중·주말 비율: AMI 업종 큐브(data/cube_industry.json), 평균일 곡선 기준
"""
import json, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KS = json.load(open(os.path.join(ROOT, '..', 'kepco-stat', 'build', 'data.json'), encoding='utf-8'))
meta = json.load(open(os.path.join(ROOT, 'data', 'meta.json'), encoding='utf-8'))
cube = json.load(open(os.path.join(ROOT, 'data', 'cube_industry.json'), encoding='utf-8'))
YEARS = list(range(2016, 2026))
Y = KS['years']; ix = [Y.index(y) for y in YEARS]
T = KS['tables']
USE = [('res', '가정용'), ('pub', '공공용'), ('svc', '서비스업'), ('mfg', '제조업'), ('agr', '농림어업'), ('min', '광업')]
use = {lab: [round(T['use'][k][i] / 1e3, 1) for i in ix] for k, lab in USE}          # GWh
MFG = ['음식료', '섬유', '출판목재인쇄', '석유정제·화학', '비금속', '1차금속', '금속가공', '컴퓨터전자', '전기장비', '기계장비', '운송장비', '기타제조']
mfg = {g: [round(T['mfgk'][g][i] / 1e3, 1) for i in ix] for g in MFG}
# AMI 업종(78) → 한국은행 제조업종 묶음
KEY = {'음식료': ['식료품 제조업', '음료 제조업', '담배 제조업'],
       '섬유': ['섬유제품', '의복', '가죽'],
       '출판목재인쇄': ['목재 및 나무제품', '펄프', '인쇄 및 기록매체'],
       '석유정제·화학': ['코크스', '화학물질', '의료용 물질', '고무제품'],
       '비금속': ['비금속 광물제품'], '1차금속': ['1차 금속'], '금속가공': ['금속가공제품'],
       '컴퓨터전자': ['전자부품', '의료/ 정밀'], '전기장비': ['전기장비 제조업'], '기계장비': ['기타 기계 및 장비'],
       '운송장비': ['자동차 및 트레일러', '기타 운송장비'], '기타제조': ['가구 제조업', '기타 제품 제조업']}
names = meta['industries']; MY = meta['years']
grp = {g: [i for i, n in enumerate(names) if any(k in n for k in ks) and '제조업' in n or any(k in n for k in ks) and g in ('출판목재인쇄',) and '복제업' in n] for g, ks in KEY.items()}
for g, ids in grp.items(): assert ids, g
def shape(ids, yi):
    days = meta['days'][str(MY[yi])]
    tot = [0.0] * 24; nd = 0; dt = [[0.0] * 24 for _ in range(3)]; ndt = [0, 0, 0]
    for m in range(12):
        for d in range(3):
            n = days[m][d]; nd += n; ndt[d] += n
            for i in ids:
                r = cube['data'][i][yi][m][d]
                for h in range(24): tot[h] += r[h]; dt[d][h] += r[h]
    p = [v / nd for v in tot]; s = sum(p)
    wd = sum(dt[0]) / ndt[0]; we = (sum(dt[1]) + sum(dt[2])) / (ndt[1] + ndt[2])
    return {'lf': round(s / 24 / max(p) * 100, 1), 'peak': p.index(max(p)), 'eve': round(sum(p[18:22]) / s * 100, 1),
            'night': round((sum(p[22:]) + sum(p[:8])) / s * 100, 1), 'wkend': round(we / wd * 100, 1)}
y0, y1 = MY.index(2016), MY.index(2025)
pat = {g: {'2016': shape(ids, y0), '2025': shape(ids, y1)} for g, ids in grp.items()}
out = {'years': YEARS, 'unit': 'GWh', 'source': '한국전력통계 제95호(용도별·제조업종별 판매전력량, 한국은행 업종 구분), 패턴은 AMI 업종 시간별 자료(평균일 곡선)',
       'use': use, 'mfg': mfg, 'mfg_pat': pat, 'mfg_ami': {g: [names[i] for i in ids] for g, ids in grp.items()}}
json.dump(out, open(os.path.join(ROOT, 'data', 'status.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
for g in MFG: print(g, mfg[g][0], mfg[g][-1], pat[g]['2016']['lf'], pat[g]['2025']['lf'], len(grp[g]))
