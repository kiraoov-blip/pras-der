"""국내 시도·시군구 경계 → SVG path(data/korea_map.json).

원자료: southkorea/southkorea-maps · kostat 2013 시군구 경계(단순화본, 통계청 원본).
- 2013 이후 행정구역 변경 반영: 시의 일반구는 시로 합침, 청원군 → 청주시, 인천 남구 → 미추홀구, 군위군 → 대구(2023.7 편입).
- 시도 경계는 시군구 경계를 합쳐 만들어 둘이 정확히 겹치게 함.
- 경도·위도를 등장방형(위도 36° 보정)으로 투영해 화면 좌표(폭 W)로 바꿈. 외부 지도 서비스·CDN 없이 index.html 안에서 그림.
사용: python3 scripts/build_map.py ../../geo/skorea_municipalities_geo_simple.json
"""
import json, math, sys, os
from shapely.geometry import shape, mapping
from shapely.ops import unary_union

SRC = sys.argv[1] if len(sys.argv) > 1 else "/home/claude/geo/skorea_municipalities_geo_simple.json"
OUT = os.path.join(os.path.dirname(__file__), "..", "data", "korea_map.json")
P = {'11': '서울', '21': '부산', '22': '대구', '23': '인천', '24': '광주', '25': '대전', '26': '울산', '29': '세종', '31': '경기', '32': '강원',
     '33': '충북', '34': '충남', '35': '전북', '36': '전남', '37': '경북', '38': '경남', '39': '제주'}
CITY = ["수원시", "성남시", "안양시", "부천시", "안산시", "고양시", "용인시", "청주시", "천안시", "전주시", "포항시", "창원시"]

g = json.load(open(SRC, encoding="utf-8"))
geoms = {}
for f in g["features"]:
    s, n = P[f["properties"]["code"][:2]], f["properties"]["name"]
    for c in CITY:
        if n.startswith(c): n = c
    if (s, n) == ("충북", "청원군"): n = "청주시"
    if (s, n) == ("인천", "남구"): n = "미추홀구"
    if (s, n) == ("경북", "군위군"): s = "대구"
    geoms.setdefault((s, n), []).append(shape(f["geometry"]).buffer(0))
geoms = {k: unary_union(v) for k, v in geoms.items()}

lon0, lat1 = 124.55, 38.65
W = 760
allb = unary_union(list(geoms.values())).bounds          # minx,miny,maxx,maxy
kx = math.cos(math.radians(36))
k = W / ((allb[2] - allb[0]) * kx)
X = lambda lon: (lon - allb[0]) * kx * k
Y = lambda lat: (allb[3] - lat) * k
H = Y(allb[1])

def path(geom, tol):
    geom = geom.simplify(tol, preserve_topology=True)
    polys = [geom] if geom.geom_type == "Polygon" else list(geom.geoms)
    out = []
    for p in polys:
        for ring in [p.exterior, *p.interiors]:
            pts = [(round(X(x), 1), round(Y(y), 1)) for x, y in ring.coords]
            # 너무 작은 섬 고리 버림(폭 0.6px 미만)
            xs, ys = [a for a, _ in pts], [b for _, b in pts]
            if max(xs) - min(xs) < 0.6 and max(ys) - min(ys) < 0.6: continue
            ded = [pts[0]] + [q for i, q in enumerate(pts[1:], 1) if q != pts[i - 1]]
            out.append("M" + "L".join(f"{a:g},{b:g}" for a, b in ded[:-1]) + "Z")
    return "".join(out)

def label(geom):
    p = geom if geom.geom_type == "Polygon" else max(geom.geoms, key=lambda q: q.area)
    c = p.representative_point()
    return [round(X(c.x), 1), round(Y(c.y), 1)]

sgg = [{"s": s, "g": n, "d": path(gm, 0.0025), "c": label(gm)} for (s, n), gm in sorted(geoms.items())]
sido = []
for s in P.values():
    u = unary_union([gm for (ss, _), gm in geoms.items() if ss == s])
    sido.append({"s": s, "d": path(u, 0.004), "c": label(u)})
json.dump({"src": "통계청 2013 시군구 경계(southkorea-maps 단순화본), 2025 행정구역으로 보정", "W": W, "H": round(H, 1), "sido": sido, "sgg": sgg},
          open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(len(sido), len(sgg), round(H), os.path.getsize(OUT) // 1024, "KB")
