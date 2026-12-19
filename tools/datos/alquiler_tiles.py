import sys, json, os, math, numpy as np, pyogrio, pyogrio.raw, shapely, shapely.geometry
from shapely.ops import transform
from pyproj import Transformer
src, alqjson, out, tol = sys.argv[1], sys.argv[2], sys.argv[3], float(sys.argv[4])
S=0.25
alq=json.load(open(alqjson))['Secciones censales']
meta,_,geoms,fields=pyogrio.raw.read(src)
print(meta['fields'], meta['crs'], len(geoms), file=sys.stderr)
ci=[i for i,c in enumerate(meta['fields']) if c.upper()=='CUSEC'][0]
codes=fields[ci]
geoms=shapely.from_wkb(geoms)
tr=Transformer.from_crs(meta['crs'],'EPSG:4326',always_xy=True)
cells={}; n=0
for code,g in zip(codes,geoms):
    a=alq.get(str(code))
    if not a or g is None: continue
    g=shapely.transform(g, lambda xy: np.column_stack(tr.transform(xy[:,0],xy[:,1])))
    g=shapely.simplify(g,tol,preserve_topology=True)
    g=shapely.transform(g, lambda xy: np.round(xy,5))
    if g.is_empty: continue
    c=g.representative_point(); key=(math.floor(c.x/S),math.floor(c.y/S))
    props={'c':str(code),'y':a['y']}
    for k in ('vc','vu','mc','mu','p25','p75','nc','nu','prev'):
        if a.get(k) is not None: props[k]=a[k]
    cells.setdefault(key,[]).append({'type':'Feature','properties':props,'geometry':shapely.geometry.mapping(g)})
    n+=1
os.makedirs(out,exist_ok=True); total=0; idx=[]
for (i,j),fs in cells.items():
    s=json.dumps({'type':'FeatureCollection','features':fs},separators=(',',':'))
    open(f'{out}/{i}_{j}.json','w').write(s); total+=len(s); idx.append([i,j])
json.dump({'size':S,'cells':idx},open(f'{out}/index.json','w'),separators=(',',':'))
print('features',n,'cells',len(idx),'MB',round(total/1e6,1),'max KB',max(os.path.getsize(f'{out}/{i}_{j}.json') for i,j in idx)//1024,file=sys.stderr)
