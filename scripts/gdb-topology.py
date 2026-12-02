# Geometry and topology errors of a geodatabase (PyQGIS) — what ArcGIS "Check Geometry" / "Validate Topology" would report:
#   "E:\2. software\QGIS 4.2.1\bin\python-qgis.bat" scripts\gdb-topology.py <X.gdb> [--ranh <Y.gdb>] [--csv <errors.csv>] [layer ...]
# Per layer:
#   - every feature: empty geometry, GEOS-invalid (self-intersection, ring self-intersection, hole outside shell, too few points…),
#     duplicate consecutive vertices, segments shorter than the XY tolerance of the TT16 template (1 mm);
#   - polygons: pairs that overlap by > 1 m2 (same / different phanLoai), gaps = holes of the union of the layer by size;
#   - lines: dangles (end not on another line of the layer and not on itself), pairs that share > 1 m of length;
#   - points: coincident pairs (< 1 cm) and near pairs (< 1 m);
#   - all: features reaching more than 1 m outside the planning boundary (RanhGioiQuyHoach_A of --ranh, default the gdb itself).
# --csv writes one row per error with a location, to look at the errors on the map.
import csv
import sys
from collections import Counter

from qgis.core import (Qgis, QgsApplication, QgsGeometry, QgsPointXY, QgsSpatialIndex, QgsVectorLayer, QgsWkbTypes)

QgsApplication.setPrefixPath('', True)
app = QgsApplication([], False)
app.initQgis()

args = sys.argv[1:]
path = args.pop(0)
ranh_path = path
csv_path = None
wanted = set()
while args:
    a = args.pop(0)
    if a == '--ranh':
        ranh_path = args.pop(0)
    elif a == '--csv':
        csv_path = args.pop(0)
    else:
        wanted.add(a)

TOL = 0.001  # XY tolerance of the template
rows = []


def note(layer, fid, kind, pt, detail=''):
    rows.append((layer, fid, kind, round(pt.x(), 2), round(pt.y(), 2), detail))


def sublayers(p):
    probe = QgsVectorLayer(p, 'probe', 'ogr')
    return [s.split('!!::!!')[1] for s in probe.dataProvider().subLayers()] if probe.isValid() else []


def boundary():
    if 'RanhGioiQuyHoach_A' not in sublayers(ranh_path):
        return None
    lyr = QgsVectorLayer(f'{ranh_path}|layername=RanhGioiQuyHoach_A', 'ranh', 'ogr')
    gs = [f.geometry() for f in lyr.getFeatures() if not f.geometry().isNull()]
    if not gs:
        return None
    g = QgsGeometry.unaryUnion([x if x.isGeosValid() else x.makeValid() for x in gs])
    return g


def vertices_of(g):
    """Rings / lines of a geometry as lists of QgsPointXY."""
    out = []
    if g.type() == QgsWkbTypes.PolygonGeometry:
        polys = g.asMultiPolygon() if g.isMultipart() else [g.asPolygon()]
        for poly in polys:
            out.extend(poly)
    elif g.type() == QgsWkbTypes.LineGeometry:
        out.extend(g.asMultiPolyline() if g.isMultipart() else [g.asPolyline()])
    return out


def reason(msg):
    m = msg.lower()
    if 'ring self' in m:
        return 'vòng tự chạm (ring self-intersection)'
    if 'self' in m and 'intersect' in m:
        return 'tự cắt (self-intersection)'
    if 'hole' in m and 'outside' in m:
        return 'lỗ nằm ngoài vòng ngoài'
    if 'nested' in m:
        return 'vòng lồng nhau'
    if 'too few' in m:
        return 'quá ít điểm'
    if 'disconnected' in m:
        return 'phần trong bị tách rời'
    if 'duplicate' in m:
        return 'đỉnh trùng'
    return msg.split('\n')[0][:60]


ranh = boundary()
ranh_engine = None
if ranh is not None:
    ranh_buf = ranh.buffer(1.0, 8)
    print(f'Ranh: {ranh.area() / 1e4:.1f} ha ({ranh_path.split("/")[-1]})')

for name in sublayers(path):
    if wanted and name not in wanted:
        continue
    lyr = QgsVectorLayer(f'{path}|layername={name}', name, 'ogr')
    if not lyr.isValid() or lyr.featureCount() == 0:
        continue
    gtype = QgsWkbTypes.geometryType(lyr.wkbType())
    has_pl = 'phanLoai' in [f.name() for f in lyr.fields()]
    feats = {f.id(): f for f in lyr.getFeatures()}
    geoms = {}
    c = Counter()
    for fid, f in feats.items():
        g = f.geometry()
        if g.isNull() or g.isEmpty():
            c['hình học rỗng'] += 1
            continue
        for err in g.validateGeometry(Qgis.GeometryValidationEngine.Geos):
            r = reason(err.what())
            c[r] += 1
            note(name, fid, r, err.where() if err.hasWhere() else g.centroid().asPoint())
        dup = short = 0
        for ring in vertices_of(g):
            for a, b in zip(ring, ring[1:]):
                d = a.distance(b)
                if d == 0:
                    dup += 1
                elif d < TOL:
                    short += 1
                    note(name, fid, 'đoạn < 1 mm', a)
        if dup:
            c['đỉnh trùng liên tiếp (đối tượng)'] += 1
        if short:
            c['đoạn < 1 mm (đối tượng)'] += 1
        geoms[fid] = g if g.isGeosValid() else g.makeValid()
        if ranh is not None and name != 'RanhGioiQuyHoach_A' and not ranh_buf.contains(geoms[fid]):
            out = geoms[fid].difference(ranh)
            size = out.area() if gtype == QgsWkbTypes.PolygonGeometry else out.length()
            if gtype == QgsWkbTypes.PointGeometry or size > (1.0 if gtype == QgsWkbTypes.PolygonGeometry else 1.0):
                c['ra ngoài ranh > 1 m'] += 1
                c['_out_size'] += size
                note(name, fid, 'ra ngoài ranh', geoms[fid].pointOnSurface().asPoint(), f'{size:.0f}')

    idx = QgsSpatialIndex()
    for fid, g in geoms.items():
        f = feats[fid]
        f.setGeometry(g)
        idx.addFeature(f)

    if gtype == QgsWkbTypes.PolygonGeometry:
        for fid, g in geoms.items():
            pl = (feats[fid]['phanLoai'] or '') if has_pl else ''
            for oid in idx.intersects(g.boundingBox()):
                if oid <= fid:
                    continue
                og = geoms[oid]
                inter = g.intersection(og)
                a = inter.area() if not inter.isNull() else 0.0
                if a <= 1.0:
                    continue
                same = (((feats[oid]['phanLoai'] or '') if has_pl else '') == pl)
                k = 'chồng nhau cùng phanLoai' if same else 'chồng nhau khác phanLoai'
                c[k] += 1
                c['_' + k] += a
                note(name, fid, k, inter.pointOnSurface().asPoint(), f'{a:.0f} m2 với {oid}')
        if len(geoms) > 1:
            union = QgsGeometry.unaryUnion(list(geoms.values()))
            polys = []
            for part in union.constParts():  # GEOS may return a collection (polygons + stray lines)
                pg = QgsGeometry(part.clone())
                if pg.type() == QgsWkbTypes.PolygonGeometry:
                    polys.extend(pg.asMultiPolygon() if pg.isMultipart() else [pg.asPolygon()])
            union = QgsGeometry.collectGeometry([QgsGeometry.fromPolygonXY(p) for p in polys]) if polys else union
            for poly in polys:
                for hole in poly[1:]:
                    hg = QgsGeometry.fromPolygonXY([hole])
                    a = hg.area()
                    k = ('khe dưới dung sai (< 0,01 m2, làm tròn khi ghi)' if a < 0.01 else 'khe < 1 m2' if a < 1 else 'khe 1–100 m2' if a < 100 else 'khe 100–1000 m2' if a < 1000 else 'lỗ ≥ 1000 m2')
                    c[k] += 1
                    if a < 1000:
                        note(name, '', k, hg.pointOnSurface().asPoint(), f'{a:.1f} m2')
            if ranh is not None and name == 'ChucNangSuDungDat_A':
                c['_ranh_khong_phu'] = ranh.difference(union).area()

    elif gtype == QgsWkbTypes.LineGeometry:
        for fid, g in geoms.items():
            lines = g.asMultiPolyline() if g.isMultipart() else [g.asPolyline()]
            for line in lines:
                if len(line) < 2 or line[0] == line[-1]:
                    continue
                for end in (line[0], line[-1]):
                    pg = QgsGeometry.fromPointXY(end).buffer(0.01, 4)
                    hit = any(oid != fid and geoms[oid].intersects(pg) for oid in idx.intersects(pg.boundingBox()))
                    if not hit:
                        c['đầu treo (dangle)'] += 1
            for oid in idx.intersects(g.boundingBox()):
                if oid <= fid:
                    continue
                inter = g.intersection(geoms[oid])
                if not inter.isNull() and inter.type() == QgsWkbTypes.LineGeometry and inter.length() > 1.0:
                    c['đường chồng lên nhau'] += 1
                    c['_đường chồng lên nhau'] += inter.length()
                    note(name, fid, 'đường chồng lên nhau', inter.pointOnSurface().asPoint(), f'{inter.length():.0f} m với {oid}')

    elif gtype == QgsWkbTypes.PointGeometry:
        for fid, g in geoms.items():
            p = g.asPoint() if not g.isMultipart() else g.asMultiPoint()[0]
            box = g.buffer(1.0, 4).boundingBox()
            for oid in idx.intersects(box):
                if oid <= fid:
                    continue
                d = geoms[oid].distance(g)
                if d < 0.01:
                    c['điểm trùng (< 1 cm)'] += 1
                    note(name, fid, 'điểm trùng', p, str(oid))
                elif d < 1.0:
                    c['điểm sát nhau (< 1 m)'] += 1

    kind = {QgsWkbTypes.PolygonGeometry: 'vùng', QgsWkbTypes.LineGeometry: 'đường', QgsWkbTypes.PointGeometry: 'điểm'}.get(gtype, '?')
    shown = {k: v for k, v in c.items() if not k.startswith('_')}
    print(f'=== {name} ({kind}, {lyr.featureCount()}){"" if shown else ": sạch"}')
    for k, v in sorted(shown.items(), key=lambda kv: -kv[1]):
        extra = ''
        if k == 'ra ngoài ranh > 1 m':
            extra = f' — tổng {c["_out_size"] / (1e4 if gtype == QgsWkbTypes.PolygonGeometry else 1):.2f} {"ha" if gtype == QgsWkbTypes.PolygonGeometry else "m"}'
        elif '_' + k in c:
            extra = f' — tổng {c["_" + k] / (1e4 if gtype == QgsWkbTypes.PolygonGeometry else 1):.2f} {"ha" if gtype == QgsWkbTypes.PolygonGeometry else "m"}'
        print(f'  {v:6d}  {k}{extra}')
    if '_ranh_khong_phu' in c:
        print(f'  phần ranh không có vùng đất nào: {c["_ranh_khong_phu"] / 1e4:.2f} ha')

if csv_path:
    with open(csv_path, 'w', newline='', encoding='utf-8-sig') as fh:
        w = csv.writer(fh)
        w.writerow(['layer', 'fid', 'loi', 'x', 'y', 'chi_tiet'])
        w.writerows(rows)
    print(f'{len(rows)} dòng lỗi → {csv_path}')
app.exitQgis()
