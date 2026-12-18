import json, urllib.request, urllib.parse, os
B="https://services1.arcgis.com/nCKYwcSONQTkPA4K/arcgis/rest/services/Playas_2015/FeatureServer/0/query"
out=[]
for off in range(0,4000,1000):
    q=urllib.parse.urlencode({"where":"1=1","outFields":"Nombre,Término_M,Provincia,Bandera_az,Longitud","outSR":4326,"returnGeometry":"true","resultOffset":off,"resultRecordCount":1000,"orderByFields":"OBJECTID","f":"json"})
    d=json.load(urllib.request.urlopen(B+"?"+q,timeout=120))
    fs=d.get("features",[])
    for f in fs:
        g=f.get("geometry") or {}; a=f["attributes"]
        if g.get("x") is None: continue
        out.append([round(g["y"],5),round(g["x"],5),(a.get("Nombre") or "").strip(),(a.get("Término_M") or "").strip(),1 if str(a.get("Bandera_az") or "").lower().startswith("s") else 0])
    if len(fs)<1000: break
print(len(out)); print(out[:3])
import collections; print(collections.Counter(str(x) for x in [o[4] for o in out]))
json.dump({"fuente":"Guía de Playas · © Ministerio para la Transición Ecológica y el Reto Demográfico (vía Esri España, 2015)","campos":["lat","lng","nombre","municipio","bandera_azul"],"playas":out},open(os.path.join(os.environ["OUT"],"playas.json"),"w"),ensure_ascii=False,separators=(",",":"))
