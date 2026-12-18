import json, sys, re, urllib.request, urllib.parse, time, os
import shapely, numpy as np
from xml.etree import ElementTree as ET
CCAA={'01':'04 11 14 18 21 23 29 41','02':'22 44 50','03':'33','04':'07','05':'35 38','06':'39','07':'05 09 24 34 37 40 42 47 49','08':'02 13 16 19 45','09':'08 17 25 43','10':'03 12 46','11':'06 10','12':'15 27 32 36','13':'28','14':'30','15':'31','16':'01 20 48','17':'26','18':'51','19':'52'}
P2C={p:c for c,ps in CCAA.items() for p in ps.split()}
NS={'gml':'http://www.opengis.net/gml/3.2'}
CACHE='work/au'
def fetch(code):
    fn=f'{CACHE}/{code}.xml'
    if os.path.exists(fn) and os.path.getsize(fn)>500: return open(fn,'rb').read()
    flt=f'<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:au="http://inspire.ec.europa.eu/schemas/au/4.0"><fes:PropertyIsEqualTo><fes:ValueReference>au:nationalCode</fes:ValueReference><fes:Literal>{code}</fes:Literal></fes:PropertyIsEqualTo></fes:Filter>'
    q=urllib.parse.urlencode({'service':'WFS','version':'2.0.0','request':'GetFeature','typeNames':'au:AdministrativeUnit','srsName':'EPSG:4326','FILTER':flt})
    for a in range(3):
        try:
            b=urllib.request.urlopen(urllib.request.Request('https://www.ign.es/wfs-inspire/unidades-administrativas?'+q,headers={'User-Agent':'Mozilla/5.0 (X11; Linux x86_64) viviendia-build'}),timeout=180).read()
            if b'numberReturned="1"' in b:
                open(fn,'wb').write(b); return b
            print('no feature',code,file=sys.stderr); return None
        except Exception as e:
            print('retry',code,e,file=sys.stderr); time.sleep(3)
def geom(b, tol):
    root=ET.fromstring(b); polys=[]
    for pg in root.iter('{http://www.opengis.net/gml/3.2}Polygon'):
        rings=[]
        for tag in ('exterior','interior'):
            for r in pg.findall(f'gml:{tag}/gml:LinearRing/gml:posList',NS):
                a=np.array(r.text.split(),dtype=float).reshape(-1,2)  # lon lat
                rings.append(a)
        if rings: polys.append(shapely.Polygon(rings[0],rings[1:]))
    g=shapely.make_valid(shapely.MultiPolygon(polys) if len(polys)>1 else polys[0])
    g=shapely.simplify(g,tol,preserve_topology=True)
    return json.loads(shapely.to_geojson(shapely.transform(g,lambda c: np.round(c,4))))
if __name__=='__main__':
    d=json.load(open('work/precios.json'))
    feats=[]
    for p,(v,y,n) in sorted(d['prov'].items()):
        b=fetch(f'34{P2C[p]}{p}00000')
        if b: feats.append({'type':'Feature','properties':{'c':p,'n':n,'v':v,'y':y},'geometry':geom(b,0.01)})
    print('provincias',len(feats),file=sys.stderr)
    for c,(v,y,t,n) in sorted(d['muni'].items()):
        b=fetch(f'34{P2C[c[:2]]}{c[:2]}{c}')
        if b: feats.append({'type':'Feature','properties':{'c':c,'n':n,'v':v,'y':y,'m':1},'geometry':geom(b,0.0008)})
    print('total',len(feats),file=sys.stderr)
    s=json.dumps({'type':'FeatureCollection','features':feats},ensure_ascii=False,separators=(',',':'))
    open('work/precios_mapa.json','w').write(s)
    print('KB',len(s)//1024,file=sys.stderr)
