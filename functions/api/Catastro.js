export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const rc = (url.searchParams.get("rc") || "").trim().toUpperCase();
  const prov = (url.searchParams.get("prov") || "").trim().toUpperCase();
  const muni = (url.searchParams.get("muni") || "").trim().toUpperCase();

  if (!rc) {
    return new Response(JSON.stringify({ error: "Falta parámetro rc" }), {
      status: 400,
      headers: { "Content-Type": "application/json; charset=utf-8" }
    });
  }

  const target = new URL(
    "https://ovc.catastro.meh.es/ovcservweb/OVCSWLocalizacionRC/OVCCallejero.asmx/Consulta_DNPRC"
  );
  target.searchParams.set("Provincia", prov);
  target.searchParams.set("Municipio", muni);
  target.searchParams.set("RC", rc);

  try {
    const upstream = await fetch(target.toString(), {
      headers: {
        "User-Agent": "Mozilla/5.0",
        "Accept": "application/xml, text/xml;q=0.9, */*;q=0.8"
      }
    });
    const xml = await upstream.text();

    return new Response(xml, {
      status: upstream.status,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=3600"
      }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 502,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }
}
