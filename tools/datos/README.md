# Datos estáticos de Viviendia Data

Los archivos de `data/` se generan con estos scripts a partir de fuentes oficiales.
Se ejecutan a mano (Python 3 con `shapely`, `pyproj`, `pyogrio`, `xlrd`) desde esta carpeta;
los intermedios se guardan en `work/` (no se sube).

| Archivo | Fuente | Script | Actualización |
|---|---|---|---|
| `data/radon/` | CSN, mapa del potencial de radón (FileGDB «Descargar datos como shapefile», sede.csn.gob.es) | `radon_tiles.py <geojson en EPSG:4326> ../../data/radon 0.0006` | Cuando el CSN publique otra versión |
| `data/precios.json` | Ministerio de Vivienda, valor tasado medio de vivienda libre: `35103500.xls` (municipios > 25.000 hab.) y `35101000.xls` (provincias) en cdn.transportes.gob.es | `mivau.py` → `join.py` | Trimestral |
| `data/renta.json` | INE, Atlas de Distribución de Renta de los Hogares (operación 353) | `renta_ine.py` → `join.py` | Anual |
| `data/alquiler.json`, `data/alquiler/` | Ministerio de Vivienda, SERPAVI: libro `bd_SERPAVI_2011-2024` y secciones censales `SECC_CE_20210101_INE_WM.zip` (cdn.mivau.gob.es) | `alquiler_extract.py <xlsx> work/alq.json` → `alquiler_tiles.py <shp> work/alq.json ../../data/alquiler 0.0002` | Anual |
| `data/radon_cte.json` | BOE, Real Decreto 732/2019 (CTE DB HS-6, Apéndice B) | `pdftotext -layout` del PDF → `radon_cte_parse.py <txt> <línea inicio> <línea fin> work/zonas.json` → `radon_cte_match.py <xlsx SERPAVI> work/zonas.json work/radon_cte.json work/renta_municipios.json` | Si se modifica el Apéndice B |
| `data/precios_mapa.json` | Contornos de los 8.131 municipios (unión de las secciones censales del SERPAVI) con el valor tasado oficial (> 25.000 hab.), una estimación con el alquiler oficial para el resto y, si no hay alquiler, la media provincial | `municipios_contornos.py <shp secciones> work/municipios.json 0.002` → `precios_mapa.py work/municipios.json ../../data/precios_mapa.json` | Trimestral (con `precios.json`) |
| `data/playas.json` | Guía de Playas del Ministerio para la Transición Ecológica (3.554 playas), servicio «Playas españolas» de Esri España en services1.arcgis.com | `OUT=../../data python3 playas.py` | Si se publica una guía nueva |

Pasos para el trimestre nuevo: descargar los dos `.xls` en `work/xls/`, ejecutar
`python mivau.py && python join.py && python precios_mapa.py work/municipios.json ../../data/precios_mapa.json` y copiar `work/precios.json` y
`work/renta.json` a `../../data/`.

El IPV del INE, el ruido (Agencia Europea de Medio Ambiente) y los servicios cercanos (OpenStreetMap) no necesitan script: la web los consulta en directo.
