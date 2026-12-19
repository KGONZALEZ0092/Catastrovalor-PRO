import json, shapely, numpy as np, sys
from shapely.geometry import box
src=json.load(open(sys.argv[1]))
out=sys.argv[2]
polys=[]; cats=[]
for f in src['features']:
    g=shapely.geometry.shape(f['geometry'])
    for p in getattr(g,'geoms',[g]):
        p=shapely.simplify(p,float(sys.argv[3]),preserve_topology=True)
        if p.area<2e-7: continue
        polys.append(shapely.make_valid(p) if not p.is_valid else p); cats.append(f['properties']['c'])
tree=shapely.STRtree(polys)
S=0.5
def rnd(geom):
    return json.loads(shapely.to_geojson(shapely.transform(geom, lambda c: np.round(c,5))))
def polyparts(g):
    out=[]
    for q in getattr(g,'geoms',[g]):
        if q.geom_type=='Polygon' and q.area>1e-9: out.append(q)
        elif q.geom_type in ('MultiPolygon','GeometryCollection'): out+=polyparts(q)
    return out
index=[]; total=0
for i in range(int(-19/S), int(5/S)):
  for j in range(int(27/S), int(44.5/S)):
    cell=box(i*S, j*S, (i+1)*S, (j+1)*S)
    idx=tree.query(cell)
    bycat={}
    for k in idx:
        inter=polys[k].intersection(cell)
        if inter.is_empty: continue
        parts=polyparts(inter)
        if parts: bycat.setdefault(cats[k],[]).extend(parts)
    if not bycat: continue
    feats=[{"type":"Feature","properties":{"c":c},"geometry":rnd(shapely.MultiPolygon(ps))} for c,ps in sorted(bycat.items())]
    s=json.dumps({"type":"FeatureCollection","features":feats},separators=(',',':'))
    open(f'{out}/{i}_{j}.json','w').write(s); total+=len(s); index.append([i,j])
json.dump({"size":S,"cells":index},open(f'{out}/index.json','w'),separators=(',',':'))
print('cells',len(index),'total KB',total//1024)
ov=[]
for f in src['features']:
    g=shapely.make_valid(shapely.simplify(shapely.geometry.shape(f['geometry']),0.02,preserve_topology=True))
    ps=[q for q in polyparts(g) if q.area>2e-4]
    if ps: ov.append({"type":"Feature","properties":{"c":f['properties']['c']},"geometry":rnd(shapely.MultiPolygon(ps))})
s=json.dumps({"type":"FeatureCollection","features":ov},separators=(',',':'))
open(f'{out}/overview.json','w').write(s); print('overview KB',len(s)//1024)
