import sys, json, numpy as np, pyogrio.raw, shapely, shapely.geometry
from pyproj import Transformer
from collections import defaultdict
meta,_,geoms,fields=pyogrio.raw.read(sys.argv[1])
f=list(meta['fields']); cum=fields[f.index('CUMUN')]; nm=fields[f.index('NMUN')]
geoms=shapely.from_wkb(geoms)
tr=Transformer.from_crs(meta['crs'],'EPSG:4326',always_xy=True)
by=defaultdict(list); names={}
for c,n,g in zip(cum,nm,geoms):
    if g is None: continue
    by[str(c)].append(g); names[str(c)]=n
tol=float(sys.argv[3]); out=[]
for c,gs in by.items():
    g=shapely.union_all(shapely.make_valid(np.array(gs,dtype=object)))
    g=shapely.transform(g, lambda xy: np.column_stack(tr.transform(xy[:,0],xy[:,1])))
    g=shapely.simplify(g,tol,preserve_topology=True)
    g=shapely.transform(g, lambda xy: np.round(xy,4))
    if g.geom_type=='GeometryCollection':
        g=shapely.union_all([x for x in g.geoms if x.geom_type in('Polygon','MultiPolygon')])
    if g.is_empty: continue
    out.append({'type':'Feature','properties':{'c':c,'n':names[c]},'geometry':shapely.geometry.mapping(g)})
s=json.dumps({'type':'FeatureCollection','features':out},separators=(',',':'),ensure_ascii=False)
open(sys.argv[2],'w').write(s); print('munis',len(out),'MB',round(len(s)/1e6,2),file=sys.stderr)
