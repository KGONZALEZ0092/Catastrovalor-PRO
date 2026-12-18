// Proxy de los servicios web públicos del Catastro (OVC).
// Ruta (Cloudflare Pages Functions): /api/Catastro
//
//   ?op=dnprc&rc=XXXXXXXXXXXXXX[&prov=&muni=]  → Consulta_DNPRC (datos no protegidos de una RC)
//   ?op=rccoor&lat=41.49&lng=2.29              → Consulta_RCCOOR (RC a partir de coordenadas WGS84)
//
// Por compatibilidad, si no se indica op pero sí rc, se asume op=dnprc.

const OVC_BASE = "https://ovc.catastro.meh.es/ovcservweb/OVCSWLocalizacionRC";
const UPSTREAM_TIMEOUT_MS = 12000;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS"
};

function jsonError(message, status) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS }
  });
}

function buildTarget(params) {
  const rc = (params.get("rc") || "").trim().toUpperCase();
  const op = (params.get("op") || (rc ? "dnprc" : "")).trim().toLowerCase();

  if (op === "dnprc") {
    if (!/^[0-9A-Z]{14}([0-9A-Z]{6})?$/.test(rc)) {
      return { error: "Parámetro rc no válido (14 o 20 caracteres alfanuméricos)" };
    }
    const target = new URL(`${OVC_BASE}/OVCCallejero.asmx/Consulta_DNPRC`);
    target.searchParams.set("Provincia", (params.get("prov") || "").trim().toUpperCase());
    target.searchParams.set("Municipio", (params.get("muni") || "").trim().toUpperCase());
    target.searchParams.set("RC", rc);
    return { target };
  }

  if (op === "rccoor") {
    const lat = parseFloat(params.get("lat") || "");
    const lng = parseFloat(params.get("lng") || "");
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return { error: "Parámetros lat/lng no válidos" };
    }
    const target = new URL(`${OVC_BASE}/OVCCoordenadas.asmx/Consulta_RCCOOR`);
    target.searchParams.set("SRS", "EPSG:4326");
    target.searchParams.set("Coordenada_X", lng.toFixed(6));
    target.searchParams.set("Coordenada_Y", lat.toFixed(6));
    return { target };
  }

  return { error: "Falta parámetro op (dnprc | rccoor) o rc" };
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const { target, error } = buildTarget(url.searchParams);
  if (error) return jsonError(error, 400);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const upstream = await fetch(target.toString(), {
      signal: ctrl.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; Viviendia/1.0)",
        "Accept": "application/xml, text/xml;q=0.9, */*;q=0.8"
      },
      cf: { cacheTtl: 3600, cacheEverything: true }
    });
    const xml = await upstream.text();

    return new Response(xml, {
      status: upstream.status,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": upstream.ok ? "public, max-age=3600" : "no-store",
        ...CORS_HEADERS
      }
    });
  } catch (err) {
    const msg = err && err.name === "AbortError" ? "Tiempo de espera agotado con el Catastro" : (err?.message || "Error de red");
    return jsonError(msg, 502);
  } finally {
    clearTimeout(timer);
  }
}
