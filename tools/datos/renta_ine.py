import json, urllib.request, time, sys
B='https://servicios.ine.es/wstempus/js/ES'
ids=[t['Id'] for t in json.load(urllib.request.urlopen(f'{B}/TABLAS_OPERACION/353',timeout=120)) if t['Nombre'].startswith('Indicadores de renta media')]
out={}
for tid in ids:
    for attempt in range(3):
        try:
            d=json.load(urllib.request.urlopen(f'{B}/DATOS_TABLA/{tid}?nult=1&tip=AM',timeout=600)); break
        except Exception as e:
            print('retry',tid,e,file=sys.stderr); time.sleep(5)
    else: continue
    n=0
    if not isinstance(d,list):
        print('no list',tid,str(d)[:200],flush=True); continue
    for s in d:
        if not isinstance(s,dict): continue
        md={m['T3_Variable']:m for m in s.get('MetaData',[])}
        mu=md.get('Municipios')
        if not mu or not mu.get('Codigo') or len(mu['Codigo'])!=5: continue
        var=md.get('SALDOS CONTABLES',{}).get('Nombre','')
        if var not in ('Renta neta media por hogar','Renta neta media por persona'): continue
        if not s.get('Data'): continue
        v=s['Data'][-1]
        o=out.setdefault(mu['Codigo'],{'n':mu['Nombre']})
        o['h' if 'hogar' in var else 'p']=v['Valor']; o['y']=v['Anyo']; n+=1
    print(tid,len(d),n,flush=True)
json.dump(out,open('work/renta_municipios.json','w'),ensure_ascii=False)
print('total',len(out))
