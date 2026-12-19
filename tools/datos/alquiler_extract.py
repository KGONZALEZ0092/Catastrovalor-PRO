import sys, json, openpyxl
wb=openpyxl.load_workbook(sys.argv[1],read_only=True)
def r1(x):
    try: return None if x in (None,'') else round(float(x),2)
    except ValueError: return None
def latest(h,row):
    for yy in range(24,10,-1):
        s=f'_{yy}'
        g=lambda k: row[h[k+s]] if (k+s) in h else None
        vc=g('ALQM2_LV_M_VC'); vu=g('ALQM2_LV_M_VU')
        if r1(vc) is None and r1(vu) is None: continue
        return {'y':2000+yy,'vc':r1(vc),'p25':r1(g('ALQM2_LV_25_VC')),'p75':r1(g('ALQM2_LV_75_VC')),'vu':r1(vu),
                'mc':r1(g('ALQTBID12_M_VC')),'mu':r1(g('ALQTBID12_M_VU')),'nc':g('BI_ALVHEPCO_TVC'),'nu':g('BI_ALVHEPCO_TVU'),
                'prev':r1(row[h[f'ALQM2_LV_M_VC_{yy-1}']]) if f'ALQM2_LV_M_VC_{yy-1}' in h else None}
    return None
out={}
for sheet,key in (('Provincias','CPRO'),('Municipios','CUMUN'),('Secciones censales','CUSEC'),('Distritos','CUDIS')):
    ws=wb[sheet]; it=ws.iter_rows(values_only=True); hdr=next(it); h={k:i for i,k in enumerate(hdr) if k}
    d={}
    for row in it:
        if not row[h[key]]: continue
        v=latest(h,row)
        if v: 
            if sheet!='Secciones censales': v['n']=row[1] if sheet=='Provincias' else row[3]
            d[str(row[h[key]])]=v
    out[sheet]=d; print(sheet,len(d),file=sys.stderr)
json.dump(out,open(sys.argv[2],'w'),ensure_ascii=False)
