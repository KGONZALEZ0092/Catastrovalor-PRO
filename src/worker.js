// Punto de entrada del Worker de Cloudflare.
// - /api/Catastro → proxy del Catastro (src/catastro.js)
// - Cualquier otra ruta → archivos estáticos (index.html, manifest.json, ...)

import { handleCatastroGet, handleCatastroOptions } from "./catastro.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.toLowerCase() === "/api/catastro") {
      if (request.method === "OPTIONS") return handleCatastroOptions();
      if (request.method === "GET") return handleCatastroGet(request);
      return new Response("Método no permitido", { status: 405, headers: { Allow: "GET, OPTIONS" } });
    }

    if (url.pathname.toLowerCase().startsWith("/api/")) {
      return new Response(JSON.stringify({ error: "Ruta no encontrada" }), {
        status: 404,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }

    return env.ASSETS.fetch(request);
  }
};
