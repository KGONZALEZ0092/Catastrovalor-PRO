/* =========================================================================
   Viviendia Pro
   - Informe PDF configurable con la marca del agente
   - Calculadoras (gastos de compraventa, hipoteca, rentabilidad)
   - Comparables y ajustes de valoración
   - Oficina: cartera de inmuebles, compradores con avisos, contactos del widget
   - Prospección por filtros catastrales (edificios INSPIRE del Catastro)
   - Mi marca y plan (Stripe opcional)
   Depende de window.VV, que expone index.html.
   ========================================================================= */
(function () {
  "use strict";

  function boot() {
    const VV = window.VV;
    if (!VV || window.VVPro) return;
    const { state, esc, fmtInt, showToast } = VV;
    const CFG = window.VIVIENDIA_CONFIG || {};

    // ---------------------------------------------------------------- utilidades
    const $ = (sel, root = document) => root.querySelector(sel);
    const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
    const LS = {
      get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (_) { return d; } },
      set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { showToast("No se pudo guardar en este navegador (almacenamiento lleno)"); } }
    };
    const num = (v) => {
      if (v == null || v === "") return null;
      const n = Number(String(v).replace(/\./g, (m, i, s) => (/,/.test(s) ? "" : m)).replace(",", "."));
      return Number.isFinite(n) ? n : null;
    };
    const eur = (n) => (Number.isFinite(n) ? `${fmtInt(Math.round(n))} €` : "—");
    const eurM2 = (n) => (Number.isFinite(n) ? `${fmtInt(Math.round(n))} €/m²` : "—");
    const pctTxt = (n, d = 1) => (Number.isFinite(n) ? `${n.toLocaleString("es-ES", { maximumFractionDigits: d })} %` : "—");
    const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
    const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    const today = () => new Date().toLocaleDateString("es-ES");
    const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
    const distKm = (a, b, c, d) => {
      const R = 6371, toR = Math.PI / 180;
      const x = Math.sin(((c - a) * toR) / 2) ** 2 + Math.cos(a * toR) * Math.cos(c * toR) * Math.sin(((d - b) * toR) / 2) ** 2;
      return 2 * R * Math.asin(Math.sqrt(x));
    };
    const median = (arr) => {
      const v = arr.filter(Number.isFinite).sort((a, b) => a - b);
      if (!v.length) return null;
      const m = Math.floor(v.length / 2);
      return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
    };

    // ---------------------------------------------------------------- modal propio
    let modalEl = null;
    function openModal(html, { wide = false, onClose } = {}) {
      if (!modalEl) {
        modalEl = document.createElement("div");
        modalEl.className = "pro-modal";
        modalEl.innerHTML = `<div class="pro-box" role="dialog" aria-modal="true"></div>`;
        document.body.appendChild(modalEl);
        modalEl.addEventListener("click", (e) => { if (e.target === modalEl) closeModal(); });
        document.addEventListener("keydown", (e) => { if (e.key === "Escape" && modalEl.classList.contains("open")) closeModal(); });
      }
      // Caja nueva en cada apertura: así no se acumulan los eventos de la ventana anterior
      const box = document.createElement("div");
      box.setAttribute("role", "dialog");
      box.setAttribute("aria-modal", "true");
      modalEl.replaceChildren(box);
      box.className = `pro-box${wide ? " wide" : ""}`;
      box.innerHTML = html;
      modalEl._onClose = onClose || null;
      modalEl.classList.add("open");
      $$("[data-pro-close]", box).forEach((b) => b.addEventListener("click", closeModal));
      return box;
    }
    function closeModal() {
      if (!modalEl) return;
      modalEl.classList.remove("open");
      const cb = modalEl._onClose;
      modalEl._onClose = null;
      cb?.();
    }
    const head = (title, sub, actions = "") => `
      <div class="pro-head">
        <div><div class="pro-title">${title}</div>${sub ? `<div class="pro-sub">${sub}</div>` : ""}</div>
        <div class="pro-head-actions">${actions}<button type="button" class="pro-btn ghost sm" data-pro-close aria-label="Cerrar">✕</button></div>
      </div>`;

    // ---------------------------------------------------------------- plan y perfil
    const PLAN_NAMES = { free: "Gratis", pro: "Pro", agencia: "Agencia" };
    let subscription = null; // { plan, status, current_period_end }
    function currentPlan() {
      if (!CFG.requirePlan) return "pro"; // mientras no actives el cobro, todo está desbloqueado
      const s = subscription;
      if (s && ["active", "trialing"].includes(s.status) && (!s.current_period_end || new Date(s.current_period_end) > new Date())) return s.plan;
      return "free";
    }
    function requirePro(featureName) {
      if (currentPlan() !== "free") return true;
      openModal(`${head("🔒 Función Pro", featureName)}
        <div class="pro-body"><div class="pro-card">
          <p style="margin:0;font-size:0.86rem;line-height:1.5;"><strong>${esc(featureName)}</strong> forma parte del plan Pro.</p>
          <p class="pro-muted" style="margin:0;">Con Pro tienes informes con tu marca, prospección, cartera de inmuebles, compradores con avisos y el widget de captación para tu web.</p>
          <div><button type="button" class="pro-btn primary" id="proGoPlans">Ver planes</button></div>
        </div></div>`);
      $("#proGoPlans")?.addEventListener("click", () => window.VVPro?.openOffice?.("plan"));
      return false;
    }

    const AGENT_KEY = "viviendia_agent_v1";
    let agent = LS.get(AGENT_KEY, { name: "", agency: "", phone: "", email: "", web: "", color: "#6d28d9", logo: "", show: true });
    function saveAgent(patch) {
      agent = { ...agent, ...patch };
      LS.set(AGENT_KEY, agent);
      syncAgentRemote();
    }
    const syncAgentRemote = debounce(async () => {
      const sb = VV.sb, user = VV.user;
      if (!sb || !user || remoteMissing) return;
      const { logo, show, ...rest } = agent;
      const { error } = await sb.from("agent_profiles").upsert({ user_id: user.id, ...rest, logo_data: logo || null, updated_at: new Date().toISOString() });
      if (error) checkMissing(error);
    }, 1200);
    async function loadRemoteProfile() {
      const sb = VV.sb, user = VV.user;
      if (!sb || !user) return;
      try {
        const [{ data: prof, error: e1 }, { data: sub, error: e2 }] = await Promise.all([
          sb.from("agent_profiles").select("*").eq("user_id", user.id).maybeSingle(),
          sb.from("subscriptions").select("plan,status,current_period_end").eq("user_id", user.id).maybeSingle()
        ]);
        if (e1) checkMissing(e1);
        if (e2) checkMissing(e2);
        if (prof) {
          agent = { ...agent, name: prof.name || agent.name, agency: prof.agency || agent.agency, phone: prof.phone || agent.phone,
            email: prof.email || agent.email, web: prof.web || agent.web, color: prof.color || agent.color, logo: prof.logo_data || agent.logo };
          LS.set(AGENT_KEY, agent);
        }
        if (sub) subscription = sub;
      } catch (_) { /* sin conexión: se usa lo guardado en el navegador */ }
    }

    // ---------------------------------------------------------------- almacenamiento (Supabase o navegador)
    let remoteMissing = false;
    function checkMissing(error) {
      const code = error?.code || "";
      if (code === "42P01" || code === "PGRST205" || code === "PGRST202" || /does not exist|schema cache/i.test(error?.message || "")) {
        if (!remoteMissing) console.info("Viviendia Pro: faltan las tablas de supabase/schema_pro.sql; se guarda en este navegador.");
        remoteMissing = true;
      }
    }
    const useRemote = () => Boolean(VV.sb && VV.user && !remoteMissing);
    const lsKey = (table) => `viviendia_${table}_v1`;
    const Store = {
      async list(table) {
        if (useRemote()) {
          const { data, error } = await VV.sb.from(table).select("*").order("created_at", { ascending: false });
          if (!error) return data || [];
          checkMissing(error);
          if (!remoteMissing) throw error;
        }
        return LS.get(lsKey(table), []);
      },
      async save(table, row) {
        const now = new Date().toISOString();
        const rec = { ...row, id: row.id || uid(), updated_at: now, created_at: row.created_at || now };
        if (useRemote()) {
          const { data, error } = await VV.sb.from(table).upsert({ ...rec, owner_id: VV.user.id }).select().single();
          if (!error) return data;
          checkMissing(error);
          if (!remoteMissing) throw error;
        }
        const all = LS.get(lsKey(table), []);
        const i = all.findIndex((r) => r.id === rec.id);
        if (i >= 0) all[i] = rec; else all.unshift(rec);
        LS.set(lsKey(table), all);
        return rec;
      },
      async remove(table, id) {
        if (useRemote()) {
          const { error } = await VV.sb.from(table).delete().eq("id", id);
          if (!error) return;
          checkMissing(error);
          if (!remoteMissing) throw error;
        }
        LS.set(lsKey(table), LS.get(lsKey(table), []).filter((r) => r.id !== id));
      }
    };
    const storageNote = () => (useRemote()
      ? `<div class="pro-muted">☁️ Guardado en tu cuenta (Supabase): lo verás en cualquier dispositivo.</div>`
      : VV.sb && VV.user && remoteMissing
        ? `<div class="pro-warn">Se está guardando solo en este navegador: falta ejecutar <strong>supabase/schema_pro.sql</strong> en tu proyecto de Supabase.</div>`
        : `<div class="pro-muted">💾 Guardado en este navegador. ${VV.sb ? "Inicia sesión para guardarlo en tu cuenta y verlo en otros dispositivos." : ""}</div>`);

    // ---------------------------------------------------------------- comunidades e impuestos
    // Tipos generales orientativos (2025). Varían por tramos y casos (jóvenes, familias, vivienda habitual...): son editables.
    const CCAA = {
      "Andalucía": { p: "04 11 14 18 21 23 29 41", itp: 7, ajd: 1.2 },
      "Aragón": { p: "22 44 50", itp: 8, ajd: 1.5 },
      "Asturias": { p: "33", itp: 8, ajd: 1.2 },
      "Illes Balears": { p: "07", itp: 8, ajd: 1.2 },
      "Canarias": { p: "35 38", itp: 6.5, ajd: 0.75, igic: true },
      "Cantabria": { p: "39", itp: 9, ajd: 1.5 },
      "Castilla y León": { p: "05 09 24 34 37 40 42 47 49", itp: 8, ajd: 1.5 },
      "Castilla-La Mancha": { p: "02 13 16 19 45", itp: 9, ajd: 1.25 },
      "Cataluña": { p: "08 17 25 43", itp: 10, ajd: 1.5 },
      "Comunitat Valenciana": { p: "03 12 46", itp: 10, ajd: 1.5 },
      "Extremadura": { p: "06 10", itp: 8, ajd: 1.2 },
      "Galicia": { p: "15 27 32 36", itp: 8, ajd: 1.5 },
      "Comunidad de Madrid": { p: "28", itp: 6, ajd: 0.75 },
      "Región de Murcia": { p: "30", itp: 7.75, ajd: 1.5 },
      "Navarra": { p: "31", itp: 6, ajd: 0.5 },
      "País Vasco": { p: "01 20 48", itp: 4, ajd: 0.5 },
      "La Rioja": { p: "26", itp: 7, ajd: 1 },
      "Ceuta": { p: "51", itp: 6, ajd: 0.5 },
      "Melilla": { p: "52", itp: 6, ajd: 0.5 }
    };
    const ccaaOfProv = (prov) => Object.keys(CCAA).find((k) => CCAA[k].p.split(" ").includes(String(prov || "").padStart(2, "0"))) || "Cataluña";

    // ---------------------------------------------------------------- calculadoras
    function calcGastos(o) {
      const price = o.price || 0;
      const rows = [];
      if (o.nueva) {
        const ivaRate = o.ivaRate ?? (CCAA[o.ccaa]?.igic ? 7 : 10);
        rows.push([`${CCAA[o.ccaa]?.igic ? "IGIC" : "IVA"} (${pctTxt(ivaRate)})`, price * ivaRate / 100]);
        rows.push([`AJD (${pctTxt(o.ajd)})`, price * o.ajd / 100]);
      } else {
        rows.push([`ITP (${pctTxt(o.itp)})`, price * o.itp / 100]);
      }
      rows.push(["Notaría (aprox.)", o.notaria], ["Registro de la Propiedad (aprox.)", o.registro], ["Gestoría (aprox.)", o.gestoria]);
      if (o.hipoteca) rows.push(["Tasación para la hipoteca (aprox.)", o.tasacion]);
      const total = rows.reduce((a, [, v]) => a + (v || 0), 0);
      return { rows, total, pctOfPrice: price ? (total / price) * 100 : null };
    }
    function calcHipoteca({ price, entradaPct = 20, interes = 3, anos = 30 }) {
      const prestamo = price * (1 - entradaPct / 100);
      const n = anos * 12, r = interes / 100 / 12;
      const cuota = r ? (prestamo * r) / (1 - (1 + r) ** -n) : prestamo / n;
      return { prestamo, entrada: price - prestamo, cuota, totalIntereses: cuota * n - prestamo, n };
    }
    function calcRentabilidad({ price, gastosCompra = 0, alquiler, comunidad = 0, ibi = 0, seguro = 0, vacioPct = 5, mantPct = 5 }) {
      const inversion = price + gastosCompra;
      const ingresos = alquiler * 12;
      const gastos = comunidad * 12 + ibi + seguro + ingresos * (vacioPct + mantPct) / 100;
      return {
        inversion, ingresos, gastos,
        bruta: inversion ? (ingresos / inversion) * 100 : null,
        neta: inversion ? ((ingresos - gastos) / inversion) * 100 : null,
        per: ingresos ? price / ingresos : null
      };
    }

    // ---------------------------------------------------------------- comparables
    function comparables(lat, lng, { op = "comprar", maxKm = 3, limit = 8, excludeRc } = {}) {
      let items = [];
      try { items = VV.getAllListings() || []; } catch (_) { items = []; }
      const list = items
        .filter((i) => i && i.op === op && Number.isFinite(i.lat) && Number.isFinite(i.lng) && i.price > 0 && i.area > 0)
        .filter((i) => !excludeRc || !i.rc || String(i.rc).slice(0, 14) !== String(excludeRc).slice(0, 14))
        .map((i) => ({ ...i, km: distKm(lat, lng, i.lat, i.lng), pm2: i.price / i.area }))
        .filter((i) => i.km <= maxKm)
        .sort((a, b) => a.km - b.km)
        .slice(0, limit);
      return { list, medianPm2: median(list.map((i) => i.pm2)) };
    }

    // ---------------------------------------------------------------- ajustes de valoración
    const ADJ = [
      ["alta", "Planta alta con ascensor", 5],
      ["baja", "Planta baja / entresuelo", -8],
      ["sinasc", "3.ª planta o más sin ascensor", -10],
      ["reformar", "Necesita reforma integral", -15],
      ["reformado", "Reformado recientemente", 10],
      ["terraza", "Terraza o jardín", 5],
      ["parking", "Plaza de parking incluida", 4],
      ["vistas", "Exterior / buenas vistas", 3],
      ["interior", "Interior / poca luz", -5],
      ["piscina", "Piscina o zonas comunes", 4]
    ];

    // ---------------------------------------------------------------- informe: configuración
    const SECTIONS = [
      ["ident", "Identificación del inmueble", true],
      ["catastro", "Datos catastrales", true],
      ["fachada", "Foto de fachada", true],
      ["valor", "Precio recomendado y ajustes", true],
      ["comparables", "Comparables cercanos", true],
      ["mercado", "Mercado de la zona (venta y alquiler)", true],
      ["cee", "Certificado energético", true],
      ["afecciones", "Afecciones y terreno", false],
      ["urbanismo", "Urbanismo", false],
      ["entorno", "Servicios y distancias", true],
      ["gastos", "Gastos de compraventa", false],
      ["hipoteca", "Simulación de hipoteca", false],
      ["rentabilidad", "Rentabilidad como inversión", false],
      ["docs", "Documentación para vender", false],
      ["notas", "Notas del agente", true]
    ];
    const BASIC = ["ident", "catastro", "fachada", "valor", "comparables", "notas"];
    const DOCS = [
      ["nota", "Nota simple actualizada"],
      ["escritura", "Escritura de propiedad"],
      ["cee", "Certificado de eficiencia energética"],
      ["cedula", "Cédula de habitabilidad / licencia de primera ocupación"],
      ["ibi", "Último recibo del IBI"],
      ["comunidad", "Certificado de deudas con la comunidad"],
      ["ite", "Inspección técnica del edificio (ITE/IEE)"],
      ["suministros", "Últimas facturas de suministros"],
      ["hipoteca", "Certificado de deuda hipotecaria (si la hay)"],
      ["dni", "DNI de los propietarios"]
    ];
    const RCFG_KEY = "viviendia_report_cfg_v1";
    const RRC_KEY = "viviendia_report_rc_v1";
    const defaultCfg = () => ({
      sections: Object.fromEntries(SECTIONS.map(([k, , on]) => [k, on])),
      adjPct: Object.fromEntries(ADJ.map(([k, , p]) => [k, p])),
      range: 5, entrada: 20, interes: 3, anos: 30, comunidad: 60, ibi: 400, seguro: 250,
      notaria: 900, registro: 550, gestoria: 400, tasacion: 400
    });
    let rcfg = { ...defaultCfg(), ...LS.get(RCFG_KEY, {}) };
    rcfg.sections = { ...defaultCfg().sections, ...(rcfg.sections || {}) };
    rcfg.adjPct = { ...defaultCfg().adjPct, ...(rcfg.adjPct || {}) };
    const saveCfg = () => LS.set(RCFG_KEY, rcfg);
    const rcKey = () => (state.rc ? String(state.rc).slice(0, 20) : `${(+state.lat).toFixed(5)},${(+state.lng).toFixed(5)}`);
    const getRc = () => ({ adj: {}, docs: {}, notes: "", client: "", kind: "venta", base: "zona", pm2: null, sup: null, nueva: false, hipoteca: true, alquiler: null, ...(LS.get(RRC_KEY, {})[rcKey()] || {}) });
    const saveRc = (data) => { const all = LS.get(RRC_KEY, {}); all[rcKey()] = data; LS.set(RRC_KEY, all); };

    // ---------------------------------------------------------------- informe: datos
    function sameSpot(o) {
      const refLat = state.catastro?.parcel?.ref?.[0] ?? state.lat;
      return o && Math.abs(o.lat - refLat) < 0.01;
    }
    async function provCcaa() {
      try {
        const z = await VV.zoneCodes(state.lat, state.lng);
        return { ccaa: ccaaOfProv(z?.prov), muni: z?.name || "" };
      } catch (_) { return { ccaa: "Cataluña", muni: "" }; }
    }
    function valuation(rc) {
      const zonePm2 = state.market?.price && sameSpot(state.market) ? state.market.price : null;
      const comp = comparables(state.lat, state.lng, { excludeRc: state.rc });
      const basePm2 = rc.base === "manual" ? num(rc.pm2) : rc.base === "comparables" ? comp.medianPm2 : zonePm2;
      const sup = num(rc.sup) ?? (state.valSup > 0 ? state.valSup : null);
      const adjs = ADJ.filter(([k]) => rc.adj[k]).map(([k, label]) => [label, Number(rcfg.adjPct[k]) || 0]);
      const adjTotal = adjs.reduce((a, [, p]) => a + p, 0);
      const pm2 = basePm2 ? basePm2 * (1 + adjTotal / 100) : null;
      const total = pm2 && sup ? Math.round((pm2 * sup) / 1000) * 1000 : null;
      const r = Number(rcfg.range) || 5;
      return {
        zonePm2, comp, basePm2, sup, adjs, adjTotal, pm2, total,
        min: total ? Math.round((total * (1 - r / 100)) / 1000) * 1000 : null,
        max: total ? Math.round((total * (1 + r / 100)) / 1000) * 1000 : null,
        baseLabel: rc.base === "manual" ? "Precio por m² introducido por el agente" : rc.base === "comparables" ? `Mediana de ${comp.list.length} comparables cercanos` : (state.market?.label ? `Precio de la zona · ${state.market.label}` : "Precio de la zona")
      };
    }

    // ---------------------------------------------------------------- informe: HTML imprimible
    const REPORT_CSS = `
      @page { size: A4; margin: 13mm 12mm; }
      * { box-sizing: border-box; }
      body { margin: 0; font-family: "Plus Jakarta Sans", Inter, "Segoe UI", Arial, sans-serif; color: #111827; font-size: 10pt; line-height: 1.4; background: #fff; }
      .paper { max-width: 186mm; margin: 0 auto; padding: 0; }
      @media screen { body { background: #e5e7eb; padding: 14px; } .paper { background: #fff; padding: 14mm 12mm; box-shadow: 0 4px 24px rgba(0,0,0,.15); border-radius: 4px; } }
      .top { display: flex; justify-content: space-between; gap: 14px; align-items: flex-start; border-bottom: 3px solid var(--brand); padding-bottom: 10px; margin-bottom: 12px; }
      .top img { max-height: 54px; max-width: 170px; object-fit: contain; }
      .agent { text-align: right; font-size: 8.5pt; color: #374151; }
      .agent b { font-size: 10.5pt; color: #111827; display: block; }
      h1 { font-size: 17pt; margin: 0 0 2px; color: var(--brand); letter-spacing: -0.01em; }
      .sub { font-size: 8.5pt; color: #6b7280; }
      .sec { border: 1px solid #e5e7eb; border-radius: 8px; padding: 9px 11px; margin-bottom: 9px; break-inside: avoid; page-break-inside: avoid; }
      .sec h2 { font-size: 10.5pt; margin: 0 0 6px; color: var(--brand); text-transform: uppercase; letter-spacing: 0.03em; }
      .row { display: flex; justify-content: space-between; gap: 12px; padding: 2.5px 0; border-bottom: 1px dotted #e5e7eb; }
      .row:last-child { border-bottom: 0; }
      .row span { color: #6b7280; }
      .row b { text-align: right; }
      .row.total { border-top: 1.5px solid #9ca3af; font-size: 10.5pt; padding-top: 5px; }
      .src { font-size: 7.5pt; color: #9ca3af; margin-top: 5px; }
      .price { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; background: color-mix(in srgb, var(--brand) 8%, #fff); border: 1.5px solid var(--brand); border-radius: 8px; padding: 10px 12px; }
      .price .big { font-size: 22pt; font-weight: 900; color: var(--brand); line-height: 1.1; }
      .price .rng { font-size: 9.5pt; color: #374151; }
      table { width: 100%; border-collapse: collapse; font-size: 8.5pt; }
      th, td { border-bottom: 1px solid #e5e7eb; padding: 4px 5px; text-align: left; }
      th { color: #6b7280; font-weight: 700; }
      td.n, th.n { text-align: right; }
      .two { display: grid; grid-template-columns: 1fr 1fr; gap: 0 14px; }
      .fach { max-width: 100%; max-height: 240px; object-fit: contain; border-radius: 6px; }
      .doc-ok { color: #15803d; font-weight: 700; } .doc-no { color: #b45309; font-weight: 700; }
      .notes { white-space: pre-wrap; font-size: 9.5pt; }
      .foot { margin-top: 10px; font-size: 7.5pt; color: #6b7280; border-top: 1px solid #e5e7eb; padding-top: 6px; }
      .muted { color: #6b7280; }
    `;
    const rRow = (k, v) => `<div class="row"><span>${esc(k)}</span><b>${esc(v ?? "—")}</b></div>`;
    const rSec = (title, body, src) => `<div class="sec"><h2>${esc(title)}</h2>${body}${src ? `<div class="src">${esc(src)}</div>` : ""}</div>`;
    // Adapta el HTML del certificado (pensado para pantalla) al papel
    const ceeLine = (k, v) => `<div class="row"><span>${esc(k)}</span><b>${esc(v || "—")}</b></div>`;

    let ceeCache = { key: "", html: "" };
    async function ceeHtml() {
      const key = rcKey();
      if (ceeCache.key === key && ceeCache.html) return ceeCache.html;
      try {
        const html = await Promise.race([VV.ceeReportHtml(ceeLine), new Promise((r) => setTimeout(() => r(""), 12000))]);
        ceeCache = { key, html: html || `<div class="muted">No se pudo consultar el registro de certificados.</div>` };
      } catch (_) {
        ceeCache = { key, html: `<div class="muted">No se pudo consultar el registro de certificados.</div>` };
      }
      return ceeCache.html;
    }

    function buildReportHtml(rc, extra) {
      const S = rcfg.sections;
      const v = valuation(rc);
      const cat = state.catastro;
      const brand = /^#[0-9a-f]{6}$/i.test(agent.color) ? agent.color : "#6d28d9";
      const kindTitle = rc.kind === "comprador" ? "Dossier del inmueble" : rc.kind === "alquiler" ? "Informe de alquiler" : "Informe de valoración";
      const parts = [];
      const showBrand = currentPlan() !== "free" && agent.show !== false && (agent.name || agent.agency || agent.logo);
      parts.push(`<div class="top">
        <div>
          ${showBrand && agent.logo ? `<img src="${esc(agent.logo)}" alt="Logo" /><br/>` : ""}
          <h1>${esc(kindTitle)}</h1>
          <div class="sub">${esc(state.direccion || "Inmueble")} · ${esc(today())}${rc.client ? ` · Preparado para ${esc(rc.client)}` : ""}</div>
        </div>
        ${showBrand ? `<div class="agent"><b>${esc(agent.name || agent.agency)}</b>${agent.name && agent.agency ? `${esc(agent.agency)}<br/>` : ""}${agent.phone ? `${esc(agent.phone)}<br/>` : ""}${agent.email ? `${esc(agent.email)}<br/>` : ""}${agent.web ? esc(agent.web) : ""}</div>` : ""}
      </div>`);

      if (S.ident) parts.push(rSec("Identificación", `<div class="two">
          ${rRow("Dirección", state.direccion)}${rRow("Referencia catastral", state.rc || "—")}
          ${rRow("Municipio", `${state.municipio || "—"}${state.provincia ? ` (${state.provincia})` : ""}`)}${rRow("Coordenadas", `${(+state.lat).toFixed(5)}, ${(+state.lng).toFixed(5)}`)}
        </div>`));
      if (S.catastro) parts.push(rSec("Datos catastrales", `<div class="two">
          ${rRow("Clase", VV.txt("pubClase"))}${rRow("Uso principal", VV.txt("pubUsoSup"))}
          ${rRow("Superficie construida", VV.txt("pubSupConstruida"))}${rRow("Superficie de la parcela", VV.txt("pubSupParcela"))}
          ${rRow("Año de construcción", VV.txt("pubYear"))}${rRow("Plantas", VV.txt("pubFloors"))}
          ${rRow("Inmuebles / viviendas", VV.txt("pubUnits"))}
        </div>`, "Fuente: Dirección General del Catastro (datos públicos, sin datos protegidos)."));
      if (S.fachada && cat?.building?.hasFachada && state.rc) {
        parts.push(rSec("Fachada", `<img class="fach" src="${esc(VV.CAT_FACHADA_URL + encodeURIComponent(String(state.rc).slice(0, 14)))}" alt="Fachada" onerror="this.closest('.sec').remove()" />`, "Foto: Dirección General del Catastro."));
      }
      if (S.valor) {
        parts.push(rSec("Precio recomendado", v.total ? `
          <div class="price"><div><div class="big">${esc(eur(v.total))}</div><div class="rng">Horquilla: ${esc(eur(v.min))} – ${esc(eur(v.max))}</div></div>
          <div class="rng">${esc(eurM2(v.pm2))} × ${esc(fmtInt(Math.round(v.sup)))} m²</div></div>
          <div style="margin-top:7px;">${rRow("Base", `${eurM2(v.basePm2)} · ${v.baseLabel}`)}
          ${v.adjs.map(([l, p]) => rRow(l, `${p > 0 ? "+" : ""}${p} %`)).join("")}
          ${v.adjs.length ? rRow("Ajuste total", `${v.adjTotal > 0 ? "+" : ""}${v.adjTotal} %`) : ""}</div>`
          : `<div class="muted">Faltan datos para calcular el precio (superficie o precio por m²).</div>`,
          "Estimación orientativa preparada por el agente. No es una tasación oficial."));
      }
      if (S.comparables) {
        const c = v.comp;
        parts.push(rSec("Comparables cercanos", c.list.length ? `<table><thead><tr><th>Inmueble</th><th class="n">Dist.</th><th class="n">m²</th><th class="n">Precio</th><th class="n">€/m²</th></tr></thead><tbody>
            ${c.list.map((i) => `<tr><td>${esc(i.title || i.type || "Inmueble")}${i.isDemo || i.demo ? " (ejemplo)" : ""}</td><td class="n">${esc(i.km < 1 ? `${fmtInt(Math.round(i.km * 1000))} m` : `${i.km.toFixed(1).replace(".", ",")} km`)}</td><td class="n">${esc(fmtInt(i.area))}</td><td class="n">${esc(eur(i.price))}</td><td class="n">${esc(fmtInt(Math.round(i.pm2)))}</td></tr>`).join("")}
          </tbody></table><div style="margin-top:5px;">${rRow("Mediana €/m²", eurM2(c.medianPm2))}</div>`
          : `<div class="muted">No hay inmuebles en venta publicados a menos de 3 km.</div>`, "Fuente: anuncios publicados en Viviendia."));
      }
      if (S.mercado) {
        const rows = sameSpot(state.marketReport) ? state.marketReport.rows : [];
        parts.push(rSec("Mercado de la zona", rows.length ? rows.map(([k, val]) => rRow(k, val)).join("") : `<div class="muted">Sin datos de mercado para este punto.</div>`,
          "Fuentes: Ministerio de Vivienda (valor tasado y SERPAVI), INE."));
      }
      if (S.cee) parts.push(rSec("Certificado energético", extra.cee || `<div class="muted">Consultando…</div>`));
      if (S.afecciones) {
        const af = state.afecciones;
        parts.push(rSec("Afecciones y terreno", af && sameSpot(af) ? af.rows.map(([k, val]) => rRow(k, val)).join("") : `<div class="muted">Sin consultar para este punto.</div>`,
          "Fuentes: MITECO, IGN, Generalitat y otros organismos oficiales."));
      }
      if (S.urbanismo) {
        const af = state.afecciones;
        parts.push(rSec("Urbanismo", af?.urban?.length && sameSpot(af) ? af.urban.map(([k, val]) => rRow(k, val)).join("") : `<div class="muted">Sin datos de planeamiento integrados para esta ubicación.</div>`,
          "Fuente: Mapa Urbanístico de Catalunya. Confirmar con el planeamiento vigente."));
      }
      if (S.entorno) {
        const w = state.walk && Math.abs(state.walk.lat - state.lat) < 1e-6 ? state.walk : null;
        parts.push(rSec("Servicios y distancias", w ? `<div class="two">${w.cards.map(([k, val]) => rRow(k, val)).join("")}</div><div style="margin-top:4px;">${w.distances.map(([k, val]) => rRow(k, val)).join("")}</div>`
          : `<div class="muted">Sin datos del entorno para este punto.</div>`, "Distancias en línea recta. Fuentes: ArcGIS y Guía de Playas (MITECO)."));
      }
      const salePrice = v.total || null;
      if (S.gastos && salePrice) {
        const g = calcGastos({ price: salePrice, ccaa: extra.ccaa, nueva: rc.nueva, itp: rc.itp ?? CCAA[extra.ccaa]?.itp, ajd: rc.ajd ?? CCAA[extra.ccaa]?.ajd,
          notaria: rcfg.notaria, registro: rcfg.registro, gestoria: rcfg.gestoria, tasacion: rcfg.tasacion, hipoteca: rc.hipoteca });
        parts.push(rSec("Gastos de compraventa (comprador)", `${rRow("Precio de compra", eur(salePrice))}${g.rows.map(([k, val]) => rRow(k, eur(val))).join("")}
          <div class="row total"><span>Total gastos</span><b>${esc(eur(g.total))} (${esc(pctTxt(g.pctOfPrice))})</b></div>`,
          `${extra.ccaa}: tipos generales orientativos. Pueden variar según tramos y bonificaciones.`));
      }
      if (S.hipoteca && salePrice) {
        const h = calcHipoteca({ price: salePrice, entradaPct: rcfg.entrada, interes: rcfg.interes, anos: rcfg.anos });
        parts.push(rSec("Simulación de hipoteca", `<div class="two">${rRow("Entrada", `${eur(h.entrada)} (${rcfg.entrada} %)`)}${rRow("Préstamo", eur(h.prestamo))}
          ${rRow("Interés", `${pctTxt(rcfg.interes, 2)} fijo`)}${rRow("Plazo", `${rcfg.anos} años`)}</div>
          <div class="row total"><span>Cuota mensual</span><b>${esc(eur(h.cuota))}</b></div>${rRow("Intereses totales", eur(h.totalIntereses))}`,
          "Simulación orientativa con cuota constante. Las condiciones las fija cada banco."));
      }
      if (S.rentabilidad && salePrice) {
        const alq = num(rc.alquiler) ?? extra.alquiler;
        if (alq) {
          const g = calcGastos({ price: salePrice, ccaa: extra.ccaa, nueva: rc.nueva, itp: rc.itp ?? CCAA[extra.ccaa]?.itp, ajd: rc.ajd ?? CCAA[extra.ccaa]?.ajd,
            notaria: rcfg.notaria, registro: rcfg.registro, gestoria: rcfg.gestoria, tasacion: 0, hipoteca: false });
          const r = calcRentabilidad({ price: salePrice, gastosCompra: g.total, alquiler: alq, comunidad: rcfg.comunidad, ibi: rcfg.ibi, seguro: rcfg.seguro });
          parts.push(rSec("Rentabilidad como inversión", `<div class="two">${rRow("Alquiler estimado", `${eur(alq)}/mes`)}${rRow("Inversión total", eur(r.inversion))}
            ${rRow("Ingresos al año", eur(r.ingresos))}${rRow("Gastos al año", eur(r.gastos))}</div>
            <div class="row total"><span>Rentabilidad bruta / neta</span><b>${esc(pctTxt(r.bruta))} / ${esc(pctTxt(r.neta))}</b></div>${rRow("Años de alquiler para pagar el precio (PER)", r.per ? r.per.toFixed(1).replace(".", ",") : "—")}`,
            "Gastos: comunidad, IBI, seguro y un 10 % de los ingresos para vacíos y mantenimiento. Sin impuestos sobre la renta."));
        }
      }
      if (S.docs) {
        parts.push(rSec("Documentación para vender", `<div class="two">${DOCS.map(([k, l]) => `<div class="row"><span>${esc(l)}</span><b class="${rc.docs[k] ? "doc-ok" : "doc-no"}">${rc.docs[k] ? "✓ Aportado" : "Pendiente"}</b></div>`).join("")}</div>`));
      }
      if (S.notas && rc.notes?.trim()) parts.push(rSec("Notas del agente", `<div class="notes">${esc(rc.notes)}</div>`));
      parts.push(`<div class="foot">Datos procedentes de fuentes oficiales públicas (Catastro, Ministerio de Vivienda, INE, MITECO, IGN). La valoración es una estimación orientativa y no sustituye a una tasación homologada. Generado con Viviendia el ${esc(today())}.</div>`);
      return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${esc(kindTitle)} ${esc(state.rc || "")}</title>
        <style>:root{--brand:${brand};}${REPORT_CSS}</style></head><body><div class="paper">${parts.join("")}</div></body></html>`;
    }

    // ---------------------------------------------------------------- informe: constructor
    async function resizeLogo(file) {
      const dataUrl = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(file); });
      const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = dataUrl; });
      const scale = Math.min(1, 360 / img.width, 140 / img.height);
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.width * scale));
      c.height = Math.max(1, Math.round(img.height * scale));
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL("image/png");
    }

    async function openReport() {
      if (!state.catastro) { showToast("Primero abre la ficha de una parcela"); return; }
      const rc = getRc();
      const extra = { cee: "", ccaa: "Cataluña", alquiler: null };
      const v0 = valuation(rc);
      if (rc.sup == null && v0.sup) rc.sup = Math.round(v0.sup);
      const rentRate = state.rentEst?.rate;
      extra.alquiler = rentRate && v0.sup ? Math.round((rentRate * v0.sup) / 10) * 10 : null;

      const secChecks = SECTIONS.map(([k, label]) => `<label class="pro-check"><input type="checkbox" data-sec="${k}" ${rcfg.sections[k] ? "checked" : ""}/> ${esc(label)}</label>`).join("");
      const adjChecks = ADJ.map(([k, label]) => `<label class="pro-check"><input type="checkbox" data-adj="${k}" ${rc.adj[k] ? "checked" : ""}/> ${esc(label)}
        <input class="pro-input pct" type="number" step="1" data-adjpct="${k}" value="${esc(rcfg.adjPct[k])}" aria-label="% ${esc(label)}"/></label>`).join("");
      const docChecks = DOCS.map(([k, label]) => `<label class="pro-check"><input type="checkbox" data-doc="${k}" ${rc.docs[k] ? "checked" : ""}/> ${esc(label)}</label>`).join("");

      const box = openModal(`${head("📄 Informe para el cliente", "Elige qué incluir; la vista previa se actualiza al momento",
        `<button type="button" class="pro-btn primary" id="rbPrint">⬇️ Descargar PDF</button>`)}
        <div class="pro-body" style="padding-bottom:10px;">
          <div class="rb-tabs" style="margin-bottom:8px;"><button type="button" class="of-tab active" data-rbview="config">⚙️ Configurar</button><button type="button" class="of-tab" data-rbview="preview">👁 Vista previa</button></div>
          <div class="rb-layout" data-view="config">
            <div class="rb-side">
              <div class="pro-card">
                <h3>Tipo de informe</h3>
                <div class="pro-grid2">
                  <label class="pro-field">Para
                    <select id="rbKind"><option value="venta">Propietario (valoración)</option><option value="comprador">Comprador (dossier)</option><option value="alquiler">Alquiler</option></select></label>
                  <label class="pro-field">Nombre del cliente<input id="rbClient" value="${esc(rc.client)}" placeholder="Opcional" /></label>
                </div>
              </div>
              <div class="pro-card">
                <h3>Qué incluir</h3>
                <div class="rb-quick"><button type="button" class="pro-btn sm ghost" data-quick="all">Todo</button><button type="button" class="pro-btn sm ghost" data-quick="basic">Lo básico</button><button type="button" class="pro-btn sm ghost" data-quick="none">Nada</button></div>
                <div class="rb-sections">${secChecks}</div>
              </div>
              <div class="pro-card">
                <h3>Precio recomendado</h3>
                <div class="pro-grid2">
                  <label class="pro-field">Base del precio
                    <select id="rbBase">
                      <option value="zona">Zona: ${esc(eurM2(v0.zonePm2))}</option>
                      <option value="comparables" ${v0.comp.medianPm2 ? "" : "disabled"}>Comparables: ${esc(eurM2(v0.comp.medianPm2))}</option>
                      <option value="manual">Introducir €/m²</option>
                    </select></label>
                  <label class="pro-field">€/m² (manual)<input id="rbPm2" inputmode="decimal" value="${esc(rc.pm2 ?? "")}" placeholder="${esc(v0.zonePm2 ? Math.round(v0.zonePm2) : "")}" /></label>
                  <label class="pro-field">Superficie (m²)<input id="rbSup" inputmode="decimal" value="${esc(rc.sup ?? "")}" /></label>
                  <label class="pro-field">Horquilla ±%<input id="rbRange" type="number" min="0" max="30" value="${esc(rcfg.range)}" /></label>
                </div>
                <div class="pro-muted">Ajustes (marca los que aplican; el % es editable):</div>
                <div>${adjChecks}</div>
                <div class="rb-result" id="rbResult"></div>
              </div>
              <details class="pro-card">
                <summary>Gastos, hipoteca y rentabilidad</summary>
                <div class="pro-grid2">
                  <label class="pro-check"><input type="checkbox" id="rbNueva" ${rc.nueva ? "checked" : ""}/> Obra nueva (IVA)</label>
                  <label class="pro-check"><input type="checkbox" id="rbHip" ${rc.hipoteca ? "checked" : ""}/> Con hipoteca</label>
                  <label class="pro-field">ITP %<input id="rbItp" inputmode="decimal" placeholder="auto" value="${esc(rc.itp ?? "")}" /></label>
                  <label class="pro-field">AJD %<input id="rbAjd" inputmode="decimal" placeholder="auto" value="${esc(rc.ajd ?? "")}" /></label>
                  <label class="pro-field">Entrada %<input data-cfg="entrada" inputmode="decimal" value="${esc(rcfg.entrada)}" /></label>
                  <label class="pro-field">Interés %<input data-cfg="interes" inputmode="decimal" value="${esc(rcfg.interes)}" /></label>
                  <label class="pro-field">Años<input data-cfg="anos" inputmode="numeric" value="${esc(rcfg.anos)}" /></label>
                  <label class="pro-field">Alquiler €/mes<input id="rbAlq" inputmode="decimal" value="${esc(rc.alquiler ?? "")}" placeholder="${esc(extra.alquiler ?? "")}" /></label>
                  <label class="pro-field">Comunidad €/mes<input data-cfg="comunidad" inputmode="decimal" value="${esc(rcfg.comunidad)}" /></label>
                  <label class="pro-field">IBI €/año<input data-cfg="ibi" inputmode="decimal" value="${esc(rcfg.ibi)}" /></label>
                </div>
                <div class="pro-muted" id="rbCcaa"></div>
              </details>
              <details class="pro-card">
                <summary>Documentación aportada</summary>
                <div>${docChecks}</div>
              </details>
              <div class="pro-card">
                <h3>Notas para el cliente</h3>
                <label class="pro-field"><textarea id="rbNotes" placeholder="Ej.: piso muy luminoso, finca con ascensor nuevo, posibilidad de negociar…">${esc(rc.notes)}</textarea></label>
              </div>
              <details class="pro-card" ${agent.name || agent.agency ? "" : "open"}>
                <summary>Tu marca en el informe</summary>
                ${currentPlan() === "free" ? `<div class="pro-warn">Con el plan Gratis el informe sale sin tu marca. <a href="#" id="rbPlans">Ver planes</a></div>` : ""}
                <label class="pro-check"><input type="checkbox" id="agShow" ${agent.show !== false ? "checked" : ""}/> Mostrar mi logo y mis datos</label>
                <div class="pro-grid2">
                  <label class="pro-field">Nombre<input data-ag="name" value="${esc(agent.name)}" /></label>
                  <label class="pro-field">Inmobiliaria<input data-ag="agency" value="${esc(agent.agency)}" /></label>
                  <label class="pro-field">Teléfono<input data-ag="phone" value="${esc(agent.phone)}" inputmode="tel" /></label>
                  <label class="pro-field">Email<input data-ag="email" value="${esc(agent.email)}" inputmode="email" /></label>
                  <label class="pro-field">Web<input data-ag="web" value="${esc(agent.web)}" /></label>
                  <label class="pro-field">Color<input type="color" data-ag="color" value="${esc(agent.color || "#6d28d9")}" /></label>
                </div>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                  <label class="pro-btn sm ghost" style="cursor:pointer;">🖼 Subir logo<input type="file" accept="image/*" id="agLogo" hidden /></label>
                  ${agent.logo ? `<img class="rb-logo-prev" src="${esc(agent.logo)}" alt="Logo" /><button type="button" class="pro-btn sm danger" id="agLogoDel">Quitar</button>` : `<span class="pro-muted">PNG o JPG; se reduce automáticamente.</span>`}
                </div>
              </details>
            </div>
            <div class="rb-preview"><iframe id="rbFrame" title="Vista previa del informe"></iframe></div>
          </div>
        </div>`, { wide: true });

      $("#rbKind", box).value = rc.kind || "venta";
      $("#rbBase", box).value = rc.base === "comparables" && !v0.comp.medianPm2 ? "zona" : (rc.base || "zona");

      const frame = $("#rbFrame", box);
      const render = () => {
        const v = valuation(rc);
        const res = $("#rbResult", box);
        if (res) res.innerHTML = v.total
          ? `<div class="pro-muted">${esc(eurM2(v.basePm2))} ${v.adjTotal ? `${v.adjTotal > 0 ? "+" : ""}${v.adjTotal} %` : ""} → ${esc(eurM2(v.pm2))}</div><div class="pro-big">${esc(eur(v.total))}</div><div class="pro-muted">Horquilla ${esc(eur(v.min))} – ${esc(eur(v.max))}</div>`
          : `<div class="pro-muted">Indica la superficie y un precio por m² para calcular el precio.</div>`;
        const ccaaEl = $("#rbCcaa", box);
        if (ccaaEl) ccaaEl.textContent = `${extra.ccaa}: ITP ${pctTxt(rc.itp ?? CCAA[extra.ccaa]?.itp)} · AJD ${pctTxt(rc.ajd ?? CCAA[extra.ccaa]?.ajd)} (tipos generales orientativos).`;
        const html = buildReportHtml(rc, extra);
        const y = frame.contentWindow?.scrollY || 0;
        frame.srcdoc = html;
        frame.onload = () => { try { frame.contentWindow.scrollTo(0, y); } catch (_) { /* nada */ } };
      };
      const renderSoon = debounce(render, 200);
      const persist = () => { saveRc(rc); saveCfg(); renderSoon(); };

      box.addEventListener("input", (e) => {
        const t = e.target;
        if (t.dataset.sec) rcfg.sections[t.dataset.sec] = t.checked;
        else if (t.dataset.adj) rc.adj[t.dataset.adj] = t.checked;
        else if (t.dataset.adjpct) rcfg.adjPct[t.dataset.adjpct] = num(t.value) ?? 0;
        else if (t.dataset.doc) rc.docs[t.dataset.doc] = t.checked;
        else if (t.dataset.cfg) rcfg[t.dataset.cfg] = num(t.value) ?? rcfg[t.dataset.cfg];
        else if (t.dataset.ag) { saveAgent({ [t.dataset.ag]: t.value }); }
        else if (t.id === "agShow") saveAgent({ show: t.checked });
        else if (t.id === "rbKind") rc.kind = t.value;
        else if (t.id === "rbClient") rc.client = t.value;
        else if (t.id === "rbBase") rc.base = t.value;
        else if (t.id === "rbPm2") { rc.pm2 = t.value; if (t.value) { rc.base = "manual"; $("#rbBase", box).value = "manual"; } }
        else if (t.id === "rbSup") rc.sup = t.value;
        else if (t.id === "rbRange") rcfg.range = num(t.value) ?? 5;
        else if (t.id === "rbNueva") rc.nueva = t.checked;
        else if (t.id === "rbHip") rc.hipoteca = t.checked;
        else if (t.id === "rbItp") rc.itp = num(t.value);
        else if (t.id === "rbAjd") rc.ajd = num(t.value);
        else if (t.id === "rbAlq") rc.alquiler = t.value;
        else if (t.id === "rbNotes") rc.notes = t.value;
        else return;
        persist();
      });
      box.addEventListener("change", (e) => { if (e.target.tagName === "SELECT") box.dispatchEvent(new Event("input", { bubbles: true })); });
      $("#rbKind", box).addEventListener("change", (e) => { rc.kind = e.target.value; persist(); });
      $("#rbBase", box).addEventListener("change", (e) => { rc.base = e.target.value; persist(); });
      $$("[data-quick]", box).forEach((b) => b.addEventListener("click", () => {
        const q = b.dataset.quick;
        SECTIONS.forEach(([k]) => { rcfg.sections[k] = q === "all" ? true : q === "basic" ? BASIC.includes(k) : false; });
        $$("[data-sec]", box).forEach((c) => { c.checked = rcfg.sections[c.dataset.sec]; });
        persist();
      }));
      $$("[data-rbview]", box).forEach((b) => b.addEventListener("click", () => {
        $(".rb-layout", box).dataset.view = b.dataset.rbview;
        $$("[data-rbview]", box).forEach((x) => x.classList.toggle("active", x === b));
        if (b.dataset.rbview === "preview") render();
      }));
      $("#agLogo", box)?.addEventListener("change", async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        try { saveAgent({ logo: await resizeLogo(f), show: true }); showToast("Logo guardado"); closeModal(); openReport(); }
        catch (_) { showToast("No se pudo leer la imagen"); }
      });
      $("#agLogoDel", box)?.addEventListener("click", () => { saveAgent({ logo: "" }); closeModal(); openReport(); });
      $("#rbPlans", box)?.addEventListener("click", (e) => { e.preventDefault(); window.VVPro?.openOffice?.("plan"); });
      $("#rbPrint", box).addEventListener("click", async () => {
        if (rcfg.sections.cee && !extra.cee) { showToast("Esperando el certificado energético…"); extra.cee = await ceeHtml(); render(); await new Promise((r) => setTimeout(r, 600)); }
        printFrame(frame);
      });

      render();
      provCcaa().then(({ ccaa }) => { extra.ccaa = ccaa; render(); });
      ceeHtml().then((h) => { extra.cee = h; render(); });
    }

    function printFrame(frame) {
      const w = frame.contentWindow;
      if (!w) return;
      const imgs = [...(w.document?.images || [])];
      Promise.race([
        Promise.all(imgs.map((im) => (im.complete ? null : new Promise((r) => { im.onload = im.onerror = r; })))),
        new Promise((r) => setTimeout(r, 4000))
      ]).then(() => { try { w.focus(); w.print(); } catch (_) { showToast("Tu navegador no permite imprimir desde aquí"); } });
    }

    // ---------------------------------------------------------------- calculadoras (ventana)
    async function openCalculators(tab = "gastos") {
      const v = state.catastro ? valuation(getRc()) : null;
      const { ccaa } = state.lat ? await provCcaa() : { ccaa: "Cataluña" };
      const price0 = v?.total || 300000;
      const alq0 = state.rentEst?.rate && v?.sup ? Math.round((state.rentEst.rate * v.sup) / 10) * 10 : 1100;
      const ccaaOpts = Object.keys(CCAA).map((k) => `<option ${k === ccaa ? "selected" : ""}>${esc(k)}</option>`).join("");
      const box = openModal(`${head("🧮 Calculadoras", "Para responder al momento a compradores e inversores")}
        <div class="of-tabs"><button type="button" class="of-tab" data-ct="gastos">Gastos de compraventa</button><button type="button" class="of-tab" data-ct="hipoteca">Hipoteca</button><button type="button" class="of-tab" data-ct="rent">Rentabilidad</button></div>
        <div class="pro-body">
          <div data-cpane="gastos" class="pro-card">
            <div class="pro-grid3">
              <label class="pro-field">Precio (€)<input id="cgPrice" inputmode="decimal" value="${price0}" /></label>
              <label class="pro-field">Comunidad autónoma<select id="cgCcaa">${ccaaOpts}</select></label>
              <label class="pro-field">Tipo<select id="cgNueva"><option value="0">Segunda mano (ITP)</option><option value="1">Obra nueva (IVA + AJD)</option></select></label>
              <label class="pro-field">ITP %<input id="cgItp" inputmode="decimal" /></label>
              <label class="pro-field">AJD %<input id="cgAjd" inputmode="decimal" /></label>
              <label class="pro-field">Hipoteca<select id="cgHip"><option value="1">Sí</option><option value="0">No</option></select></label>
              <label class="pro-field">Notaría €<input id="cgNot" inputmode="decimal" value="${rcfg.notaria}" /></label>
              <label class="pro-field">Registro €<input id="cgReg" inputmode="decimal" value="${rcfg.registro}" /></label>
              <label class="pro-field">Gestoría €<input id="cgGes" inputmode="decimal" value="${rcfg.gestoria}" /></label>
            </div>
            <div id="cgOut"></div>
            <div class="pro-muted">Tipos generales orientativos de cada comunidad; hay tipos reducidos (jóvenes, familia numerosa, vivienda habitual…) y tramos. El vendedor paga la plusvalía municipal y, si la hay, la cancelación de su hipoteca.</div>
          </div>
          <div data-cpane="hipoteca" class="pro-card" hidden>
            <div class="pro-grid2">
              <label class="pro-field">Precio (€)<input id="chPrice" inputmode="decimal" value="${price0}" /></label>
              <label class="pro-field">Entrada %<input id="chEnt" inputmode="decimal" value="${rcfg.entrada}" /></label>
              <label class="pro-field">Interés anual %<input id="chInt" inputmode="decimal" value="${rcfg.interes}" /></label>
              <label class="pro-field">Años<input id="chAnos" inputmode="numeric" value="${rcfg.anos}" /></label>
            </div>
            <div id="chOut"></div>
            <div class="pro-muted">Los bancos suelen financiar hasta el 80 % del menor valor entre compra y tasación; a la entrada hay que sumar los gastos (≈ 10–12 %).</div>
          </div>
          <div data-cpane="rent" class="pro-card" hidden>
            <div class="pro-grid3">
              <label class="pro-field">Precio (€)<input id="crPrice" inputmode="decimal" value="${price0}" /></label>
              <label class="pro-field">Alquiler €/mes<input id="crAlq" inputmode="decimal" value="${alq0}" /></label>
              <label class="pro-field">Gastos de compra €<input id="crGc" inputmode="decimal" value="${Math.round(price0 * 0.12)}" /></label>
              <label class="pro-field">Comunidad €/mes<input id="crCom" inputmode="decimal" value="${rcfg.comunidad}" /></label>
              <label class="pro-field">IBI €/año<input id="crIbi" inputmode="decimal" value="${rcfg.ibi}" /></label>
              <label class="pro-field">Seguro €/año<input id="crSeg" inputmode="decimal" value="${rcfg.seguro}" /></label>
              <label class="pro-field">Vacíos %<input id="crVac" inputmode="decimal" value="5" /></label>
              <label class="pro-field">Mantenimiento %<input id="crMan" inputmode="decimal" value="5" /></label>
            </div>
            <div id="crOut"></div>
          </div>
        </div>`);
      const g = (id) => num($(`#${id}`, box)?.value);
      const recalc = () => {
        const c = $("#cgCcaa", box).value;
        $("#cgItp", box).placeholder = String(CCAA[c].itp).replace(".", ",");
        $("#cgAjd", box).placeholder = String(CCAA[c].ajd).replace(".", ",");
        const gg = calcGastos({ price: g("cgPrice") || 0, ccaa: c, nueva: $("#cgNueva", box).value === "1", itp: g("cgItp") ?? CCAA[c].itp, ajd: g("cgAjd") ?? CCAA[c].ajd,
          notaria: g("cgNot") || 0, registro: g("cgReg") || 0, gestoria: g("cgGes") || 0, tasacion: rcfg.tasacion, hipoteca: $("#cgHip", box).value === "1" });
        $("#cgOut", box).innerHTML = gg.rows.map(([k, val]) => `<div class="pro-row"><span>${esc(k)}</span><strong>${esc(eur(val))}</strong></div>`).join("")
          + `<div class="pro-row total"><span>Total gastos</span><strong>${esc(eur(gg.total))} · ${esc(pctTxt(gg.pctOfPrice))}</strong></div>`
          + `<div class="pro-row"><span>Total a pagar (precio + gastos)</span><strong>${esc(eur((g("cgPrice") || 0) + gg.total))}</strong></div>`;
        const h = calcHipoteca({ price: g("chPrice") || 0, entradaPct: g("chEnt") ?? 20, interes: g("chInt") ?? 3, anos: g("chAnos") || 30 });
        $("#chOut", box).innerHTML = `<div class="pro-row total"><span>Cuota mensual</span><strong>${esc(eur(h.cuota))}</strong></div>
          <div class="pro-row"><span>Préstamo</span><strong>${esc(eur(h.prestamo))}</strong></div><div class="pro-row"><span>Entrada</span><strong>${esc(eur(h.entrada))}</strong></div>
          <div class="pro-row"><span>Intereses totales</span><strong>${esc(eur(h.totalIntereses))}</strong></div>
          <div class="pro-row"><span>Ingresos netos recomendados (cuota ≤ 35 %)</span><strong>${esc(eur(h.cuota / 0.35))}/mes</strong></div>`;
        const r = calcRentabilidad({ price: g("crPrice") || 0, gastosCompra: g("crGc") || 0, alquiler: g("crAlq") || 0, comunidad: g("crCom") || 0, ibi: g("crIbi") || 0, seguro: g("crSeg") || 0, vacioPct: g("crVac") ?? 5, mantPct: g("crMan") ?? 5 });
        $("#crOut", box).innerHTML = `<div class="pro-row total"><span>Rentabilidad bruta</span><strong>${esc(pctTxt(r.bruta))}</strong></div>
          <div class="pro-row total"><span>Rentabilidad neta</span><strong>${esc(pctTxt(r.neta))}</strong></div>
          <div class="pro-row"><span>Inversión total</span><strong>${esc(eur(r.inversion))}</strong></div>
          <div class="pro-row"><span>Ingresos / gastos al año</span><strong>${esc(eur(r.ingresos))} / ${esc(eur(r.gastos))}</strong></div>
          <div class="pro-row"><span>PER (años de alquiler)</span><strong>${r.per ? esc(r.per.toFixed(1).replace(".", ",")) : "—"}</strong></div>`;
      };
      box.addEventListener("input", recalc);
      box.addEventListener("change", recalc);
      const showTab = (t) => {
        $$("[data-ct]", box).forEach((b) => b.classList.toggle("active", b.dataset.ct === t));
        $$("[data-cpane]", box).forEach((p) => { p.hidden = p.dataset.cpane !== t; });
      };
      $$("[data-ct]", box).forEach((b) => b.addEventListener("click", () => showTab(b.dataset.ct)));
      showTab(tab);
      recalc();
    }

    window.VVPro = { openReport, openCalculators, _internals: { calcGastos, calcHipoteca, calcRentabilidad, comparables, valuation, buildReportHtml, CCAA } };
    window.__vvProPart2?.({ VV, CFG, $, $$, LS, num, eur, eurM2, pctTxt, uid, norm, today, debounce, distKm, median, openModal, closeModal, head,
      currentPlan, requirePro, PLAN_NAMES, Store, storageNote, useRemote, checkMissing, loadRemoteProfile, saveAgent, getAgent: () => agent,
      comparables, openReport, openCalculators, DOCS, getSubscription: () => subscription });
  }

  // La parte 2 (oficina, prospección, plan) se registra abajo y se ejecuta en boot()
  if (window.VV) setTimeout(boot, 0);
  else document.addEventListener("vv:ready", () => setTimeout(boot, 0), { once: true });

  // =========================================================================
  // Parte 2: oficina (cartera, compradores, contactos), prospección y plan
  // =========================================================================
  window.__vvProPart2 = function (P) {
    const { VV, CFG, $, $$, LS, num, eur, uid, norm, debounce, distKm, openModal, closeModal, head,
      currentPlan, requirePro, PLAN_NAMES, Store, storageNote, useRemote, loadRemoteProfile, saveAgent, getAgent, DOCS } = P;
    const { state, esc, fmtInt, showToast } = VV;

    const STATUS = [["captacion", "Captación"], ["encargo", "Encargo firmado"], ["en_venta", "En venta"], ["reservado", "Reservado"], ["vendido", "Vendido"], ["descartado", "Descartado"]];
    const statusLabel = (s) => (STATUS.find(([k]) => k === s) || STATUS[0])[1];
    const TYPES = ["Cualquiera", "Piso", "Casa o chalet", "Ático", "Local o nave", "Terreno"];
    const isDemoListing = (i) => String(i?.id || "").startsWith("viv-");
    const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("es-ES") : "");
    const tel = (p) => String(p || "").replace(/[^\d+]/g, "");

    // ---------- ir a una parcela del mapa y esperar a que cargue su ficha ----------
    async function goToParcel(lat, lng, rc) {
      closeModal();
      if (state.mode !== "data") VV.setAppMode("data");
      await new Promise((r) => setTimeout(r, 150));
      VV.inspectPointData(+lat, +lng, rc ? String(rc).slice(0, 14) : "");
      VV.setDataPopupVisible?.(true);
    }
    async function waitForFicha(rc, ms = 15000) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        if (state.catastro && (!rc || String(state.rc || "").slice(0, 14) === String(rc).slice(0, 14))) return true;
        await new Promise((r) => setTimeout(r, 300));
      }
      return false;
    }

    // ---------- cartera ----------
    async function saveCurrentToCartera() {
      if (!requirePro("Cartera de inmuebles")) return;
      if (!state.catastro) { showToast("Abre primero la ficha de una parcela"); return; }
      const all = await Store.list("crm_properties").catch(() => []);
      const rc = state.rc ? String(state.rc) : "";
      const dup = rc && all.find((p) => String(p.rc || "") === rc);
      if (dup) { showToast("Este inmueble ya está en tu cartera"); openOffice("cartera"); return; }
      await Store.save("crm_properties", {
        rc, address: state.direccion || "", municipio: state.municipio || "", lat: +state.lat, lng: +state.lng,
        status: "captacion", sup: state.valSup > 0 ? Math.round(state.valSup) : null, price: null,
        owner_name: "", owner_phone: "", notes: "", docs: {}
      });
      showToast("💼 Guardado en tu cartera (Captación)");
      updateNavBadge();
    }

    function propertyForm(p = {}) {
      const st = STATUS.map(([k, l]) => `<option value="${k}" ${p.status === k ? "selected" : ""}>${esc(l)}</option>`).join("");
      const docs = DOCS.map(([k, l]) => `<label class="pro-check"><input type="checkbox" data-pdoc="${k}" ${p.docs?.[k] ? "checked" : ""}/> ${esc(l)}</label>`).join("");
      return `<form class="pro-card" id="ofPropForm">
        <h3>${p.id ? "Editar inmueble" : "Nuevo inmueble"}</h3>
        <div class="pro-grid2">
          <label class="pro-field">Dirección<input name="address" value="${esc(p.address || "")}" required /></label>
          <label class="pro-field">Municipio<input name="municipio" value="${esc(p.municipio || "")}" /></label>
          <label class="pro-field">Referencia catastral<input name="rc" value="${esc(p.rc || "")}" maxlength="20" /></label>
          <label class="pro-field">Estado<select name="status">${st}</select></label>
          <label class="pro-field">Precio (€)<input name="price" inputmode="decimal" value="${esc(p.price ?? "")}" /></label>
          <label class="pro-field">Superficie (m²)<input name="sup" inputmode="decimal" value="${esc(p.sup ?? "")}" /></label>
          <label class="pro-field">Propietario<input name="owner_name" value="${esc(p.owner_name || "")}" /></label>
          <label class="pro-field">Teléfono del propietario<input name="owner_phone" value="${esc(p.owner_phone || "")}" inputmode="tel" /></label>
        </div>
        <label class="pro-field">Notas<textarea name="notes">${esc(p.notes || "")}</textarea></label>
        <details><summary class="pro-muted" style="cursor:pointer;">Documentación aportada</summary><div class="of-docs">${docs}</div></details>
        <div class="of-item-actions"><button type="submit" class="pro-btn primary">Guardar</button><button type="button" class="pro-btn ghost" data-of-back>Cancelar</button></div>
        <div class="pro-muted">Los datos del propietario son personales: trátalos según el RGPD y solo con su consentimiento.</div>
      </form>`;
    }

    // ---------- compradores y coincidencias ----------
    function buyerMatches(b) {
      let items = [];
      try { items = VV.getAllListings() || []; } catch (_) { items = []; }
      const zones = String(b.zones || "").split(",").map(norm).filter(Boolean);
      return items.filter((i) => {
        if (i.op !== (b.op || "comprar")) return false;
        if (b.type && b.type !== "Cualquiera" && i.type !== b.type) return false;
        if (b.max_price && i.price > b.max_price) return false;
        if (b.min_area && i.area < b.min_area) return false;
        if (b.min_rooms && (i.rooms || 0) < b.min_rooms) return false;
        if (zones.length) {
          const hay = norm(`${i.city} ${i.zone} ${i.province}`);
          if (!zones.some((z) => hay.includes(z))) return false;
        }
        return true;
      });
    }
    const newMatches = (b) => buyerMatches(b).filter((i) => !(b.seen_ids || []).includes(String(i.id)));

    function buyerForm(b = {}) {
      const types = TYPES.map((t) => `<option ${b.type === t ? "selected" : ""}>${esc(t)}</option>`).join("");
      return `<form class="pro-card" id="ofBuyerForm">
        <h3>${b.id ? "Editar comprador" : "Nuevo comprador"}</h3>
        <div class="pro-grid2">
          <label class="pro-field">Nombre<input name="name" value="${esc(b.name || "")}" required /></label>
          <label class="pro-field">Teléfono<input name="phone" value="${esc(b.phone || "")}" inputmode="tel" /></label>
          <label class="pro-field">Email<input name="email" value="${esc(b.email || "")}" inputmode="email" /></label>
          <label class="pro-field">Busca<select name="op"><option value="comprar" ${b.op !== "alquilar" ? "selected" : ""}>Comprar</option><option value="alquilar" ${b.op === "alquilar" ? "selected" : ""}>Alquilar</option></select></label>
          <label class="pro-field">Tipo<select name="type">${types}</select></label>
          <label class="pro-field">Zonas (separadas por comas)<input name="zones" value="${esc(b.zones || "")}" placeholder="Alella, El Masnou" /></label>
          <label class="pro-field">Precio máximo (€)<input name="max_price" inputmode="decimal" value="${esc(b.max_price ?? "")}" /></label>
          <label class="pro-field">Superficie mínima (m²)<input name="min_area" inputmode="decimal" value="${esc(b.min_area ?? "")}" /></label>
          <label class="pro-field">Habitaciones mínimas<input name="min_rooms" inputmode="numeric" value="${esc(b.min_rooms ?? "")}" /></label>
        </div>
        <label class="pro-field">Notas<textarea name="notes">${esc(b.notes || "")}</textarea></label>
        <div class="of-item-actions"><button type="submit" class="pro-btn primary">Guardar</button><button type="button" class="pro-btn ghost" data-of-back>Cancelar</button></div>
      </form>`;
    }

    // ---------- oficina ----------
    let officeTab = "resumen";
    let cache = { props: [], buyers: [], leads: [] };
    async function refreshData() {
      const [props, buyers, leads] = await Promise.all([
        Store.list("crm_properties").catch(() => []),
        Store.list("crm_buyers").catch(() => []),
        Store.list("leads").catch(() => [])
      ]);
      cache = { props, buyers, leads };
      updateNavBadge();
      return cache;
    }
    function updateNavBadge() {
      const btn = document.getElementById("btnNavOffice");
      if (!btn) return;
      const n = cache.buyers.reduce((a, b) => a + newMatches(b).length, 0) + cache.leads.filter((l) => !l.seen).length;
      let badge = btn.querySelector(".of-nav-badge");
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "of-nav-badge";
        badge.style.cssText = "position:absolute;top:2px;right:18%;min-width:16px;height:16px;border-radius:8px;background:#dc2626;color:#fff;font-size:10px;font-weight:900;line-height:16px;padding:0 4px;";
        btn.style.position = "relative";
        btn.appendChild(badge);
      }
      badge.hidden = n === 0;
      badge.textContent = n > 9 ? "9+" : String(n);
    }

    async function openOffice(tab) {
      if (tab) officeTab = tab;
      await loadRemoteProfile();
      const box = openModal(`${head("💼 Oficina", useRemote() ? "Tu cuenta" : "Guardado en este navegador")}
        <div class="of-tabs" id="ofTabs">
          <button type="button" class="of-tab" data-oft="resumen">Resumen</button>
          <button type="button" class="of-tab" data-oft="cartera">Cartera</button>
          <button type="button" class="of-tab" data-oft="compradores">Compradores</button>
          <button type="button" class="of-tab" data-oft="contactos">Contactos web</button>
          <button type="button" class="of-tab" data-oft="herramientas">Herramientas</button>
          <button type="button" class="of-tab" data-oft="plan">Mi marca y plan</button>
        </div>
        <div class="pro-body" id="ofBody"><div class="of-empty">Cargando…</div></div>`, { wide: false });
      box.style.width = "min(980px, 100%)";
      $$("[data-oft]", box).forEach((b) => b.addEventListener("click", () => { officeTab = b.dataset.oft; renderTab(box); }));
      await refreshData();
      renderTab(box);
    }

    function renderTab(box) {
      $$("[data-oft]", box).forEach((b) => {
        b.classList.toggle("active", b.dataset.oft === officeTab);
        const n = b.dataset.oft === "compradores" ? cache.buyers.reduce((a, x) => a + newMatches(x).length, 0)
          : b.dataset.oft === "contactos" ? cache.leads.filter((l) => !l.seen).length : 0;
        b.querySelector(".badge")?.remove();
        if (n) b.insertAdjacentHTML("beforeend", `<span class="badge">${n}</span>`);
      });
      const body = $("#ofBody", box);
      const gated = { cartera: "Cartera de inmuebles", compradores: "Compradores y avisos", contactos: "Widget de captación" };
      if (gated[officeTab] && currentPlan() === "free") {
        body.innerHTML = `<div class="pro-card"><h3>🔒 ${esc(gated[officeTab])}</h3><p class="pro-muted" style="margin:0;">Disponible en el plan Pro.</p><div><button type="button" class="pro-btn primary" data-oft-go="plan">Ver planes</button></div></div>`;
        $("[data-oft-go]", body)?.addEventListener("click", () => { officeTab = "plan"; renderTab(box); });
        return;
      }
      ({ resumen: renderResumen, cartera: renderCartera, compradores: renderCompradores, contactos: renderContactos, herramientas: renderHerramientas, plan: renderPlan }[officeTab] || renderResumen)(body, box);
    }

    function renderResumen(body, box) {
      const active = cache.props.filter((p) => !["vendido", "descartado"].includes(p.status));
      const nm = cache.buyers.reduce((a, b) => a + newMatches(b).length, 0);
      const nl = cache.leads.filter((l) => !l.seen).length;
      body.innerHTML = `
        <div class="of-kpis">
          <div class="of-kpi"><b>${active.length}</b><span>Inmuebles activos</span></div>
          <div class="of-kpi"><b>${cache.props.filter((p) => p.status === "captacion").length}</b><span>En captación</span></div>
          <div class="of-kpi"><b>${cache.buyers.length}</b><span>Compradores · ${nm} coincidencias nuevas</span></div>
          <div class="of-kpi"><b>${cache.leads.length}</b><span>Contactos web · ${nl} sin ver</span></div>
        </div>
        <div class="pro-card" style="margin-top:10px;">
          <h3>Acciones rápidas</h3>
          <div class="of-item-actions">
            ${state.catastro ? `<button type="button" class="pro-btn" data-act="save">💼 Guardar la parcela abierta</button><button type="button" class="pro-btn" data-act="report">📄 Informe de la parcela abierta</button>` : ""}
            <button type="button" class="pro-btn" data-act="buyer">➕ Nuevo comprador</button>
            <button type="button" class="pro-btn" data-act="prospect">🎯 Prospección en el mapa</button>
            <button type="button" class="pro-btn" data-act="calc">🧮 Calculadoras</button>
          </div>
        </div>
        ${nm ? `<div class="pro-note" style="margin-top:10px;">🔔 Hay <strong>${nm}</strong> inmuebles nuevos que encajan con tus compradores. Míralos en <strong>Compradores</strong>.</div>` : ""}
        ${nl ? `<div class="pro-note" style="margin-top:10px;">📩 Tienes <strong>${nl}</strong> contactos nuevos desde tu widget. Míralos en <strong>Contactos web</strong>.</div>` : ""}
        <div style="margin-top:10px;">${storageNote()}</div>`;
      $$("[data-act]", body).forEach((b) => b.addEventListener("click", async () => {
        const a = b.dataset.act;
        if (a === "save") { await saveCurrentToCartera(); await refreshData(); renderTab(box); }
        else if (a === "report") { closeModal(); window.VVPro.openReport(); }
        else if (a === "buyer") { officeTab = "compradores"; renderTab(box); $("[data-new-buyer]", box)?.click(); }
        else if (a === "prospect") { closeModal(); openProspect(); }
        else if (a === "calc") window.VVPro.openCalculators();
      }));
    }

    function renderCartera(body, box) {
      const filter = body.dataset.filter || "";
      const q = body.dataset.q || "";
      const list = cache.props.filter((p) => (!filter || p.status === filter) && (!q || norm(`${p.address} ${p.municipio} ${p.rc} ${p.owner_name}`).includes(norm(q))));
      body.innerHTML = `
        <div class="of-toolbar">
          <input class="pro-input" id="ofQ" placeholder="Buscar dirección, RC, propietario…" value="${esc(q)}" />
          <select class="pro-input" id="ofF" style="max-width:180px;"><option value="">Todos los estados</option>${STATUS.map(([k, l]) => `<option value="${k}" ${filter === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
          ${state.catastro ? `<button type="button" class="pro-btn sm" id="ofAddCur">➕ Añadir la parcela abierta</button>` : ""}
          <button type="button" class="pro-btn sm ghost" id="ofAddMan">➕ Añadir a mano</button>
        </div>
        <div class="of-list">${list.length ? list.map((p) => `
          <div class="of-item" data-id="${esc(p.id)}">
            <div class="of-item-top">
              <div><div class="of-item-title">${esc(p.address || "Sin dirección")}</div>
                <div class="of-item-meta">${esc([p.municipio, p.rc, p.sup ? `${fmtInt(p.sup)} m²` : "", p.price ? eur(+p.price) : ""].filter(Boolean).join(" · "))}</div></div>
              <span class="of-status st-${esc(p.status || "captacion")}">${esc(statusLabel(p.status))}</span>
            </div>
            ${p.owner_name || p.owner_phone ? `<div class="of-item-meta">👤 ${esc(p.owner_name || "")} ${p.owner_phone ? `· <a href="tel:${esc(tel(p.owner_phone))}">${esc(p.owner_phone)}</a>` : ""}</div>` : ""}
            ${p.notes ? `<div class="of-item-meta">📝 ${esc(p.notes)}</div>` : ""}
            <div class="of-item-meta">📂 Documentos: ${Object.values(p.docs || {}).filter(Boolean).length}/${DOCS.length} · actualizado ${esc(fmtDate(p.updated_at))}</div>
            <div class="of-item-actions">
              <select class="pro-input" data-st style="max-width:170px;min-height:30px;padding:4px 8px;font-size:0.76rem;">${STATUS.map(([k, l]) => `<option value="${k}" ${p.status === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
              ${Number.isFinite(+p.lat) && p.lat ? `<button type="button" class="pro-btn sm" data-go>📍 Mapa</button><button type="button" class="pro-btn sm" data-rep>📄 Informe</button>` : ""}
              <button type="button" class="pro-btn sm ghost" data-edit>✏️ Editar</button>
              <button type="button" class="pro-btn sm danger" data-del>🗑</button>
            </div>
          </div>`).join("") : `<div class="of-empty">${cache.props.length ? "Ningún inmueble con ese filtro." : "Tu cartera está vacía. Abre una parcela en el mapa y pulsa «💼 Guardar en cartera», o añade uno a mano."}</div>`}</div>
        <div style="margin-top:10px;">${storageNote()}</div>`;
      const rerender = () => renderCartera(body, box);
      $("#ofQ", body).addEventListener("input", debounce((e) => { body.dataset.q = e.target.value; rerender(); $("#ofQ", body)?.focus(); }, 300));
      $("#ofF", body).addEventListener("change", (e) => { body.dataset.filter = e.target.value; rerender(); });
      $("#ofAddCur", body)?.addEventListener("click", async () => { await saveCurrentToCartera(); await refreshData(); rerender(); });
      $("#ofAddMan", body).addEventListener("click", () => editProperty(body, box, {}));
      $$(".of-item", body).forEach((el) => {
        const p = cache.props.find((x) => x.id === el.dataset.id);
        $("[data-st]", el)?.addEventListener("change", async (e) => { await Store.save("crm_properties", { ...p, status: e.target.value }); await refreshData(); rerender(); });
        $("[data-go]", el)?.addEventListener("click", () => goToParcel(p.lat, p.lng, p.rc));
        $("[data-rep]", el)?.addEventListener("click", async () => { await goToParcel(p.lat, p.lng, p.rc); if (await waitForFicha(p.rc)) window.VVPro.openReport(); else showToast("No se pudo cargar la ficha del Catastro"); });
        $("[data-edit]", el)?.addEventListener("click", () => editProperty(body, box, p));
        $("[data-del]", el)?.addEventListener("click", async () => { if (!confirm("¿Borrar este inmueble de tu cartera?")) return; await Store.remove("crm_properties", p.id); await refreshData(); rerender(); });
      });
    }
    function editProperty(body, box, p) {
      body.innerHTML = propertyForm(p);
      $("[data-of-back]", body).addEventListener("click", () => renderCartera(body, box));
      $("#ofPropForm", body).addEventListener("submit", async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        const docs = {};
        $$("[data-pdoc]", body).forEach((c) => { docs[c.dataset.pdoc] = c.checked; });
        try {
          await Store.save("crm_properties", { ...p, address: f.get("address"), municipio: f.get("municipio"), rc: String(f.get("rc") || "").toUpperCase().trim(),
            status: f.get("status"), price: num(f.get("price")), sup: num(f.get("sup")), owner_name: f.get("owner_name"), owner_phone: f.get("owner_phone"), notes: f.get("notes"), docs });
          showToast("Guardado");
        } catch (err) { showToast(`No se pudo guardar: ${err.message || err}`); }
        await refreshData();
        renderCartera(body, box);
      });
    }

    function renderCompradores(body, box) {
      body.innerHTML = `
        <div class="of-toolbar"><button type="button" class="pro-btn sm" data-new-buyer>➕ Nuevo comprador</button>
          <span class="pro-muted">Cada comprador se cruza con los anuncios publicados; te avisamos de las coincidencias nuevas.</span></div>
        <div class="of-list">${cache.buyers.length ? cache.buyers.map((b) => {
          const all = buyerMatches(b), nw = newMatches(b);
          const crit = [b.op === "alquilar" ? "Alquilar" : "Comprar", b.type && b.type !== "Cualquiera" ? b.type : "", b.zones, b.max_price ? `hasta ${eur(+b.max_price)}` : "", b.min_area ? `≥ ${fmtInt(b.min_area)} m²` : "", b.min_rooms ? `≥ ${b.min_rooms} hab.` : ""].filter(Boolean).join(" · ");
          return `<div class="of-item" data-id="${esc(b.id)}">
            <div class="of-item-top"><div><div class="of-item-title">${esc(b.name)}</div><div class="of-item-meta">${esc(crit)}</div></div>
              <span class="of-status" style="color:${nw.length ? "#dc2626" : "#64748b"}">${all.length} coincidencias${nw.length ? ` · ${nw.length} nuevas` : ""}</span></div>
            <div class="of-item-meta">${b.phone ? `📞 <a href="tel:${esc(tel(b.phone))}">${esc(b.phone)}</a> ` : ""}${b.email ? `✉️ <a href="mailto:${esc(b.email)}">${esc(b.email)}</a>` : ""}</div>
            ${b.notes ? `<div class="of-item-meta">📝 ${esc(b.notes)}</div>` : ""}
            <div class="of-item-actions">
              <button type="button" class="pro-btn sm" data-matches ${all.length ? "" : "disabled"}>🏠 Ver coincidencias</button>
              ${nw.length ? `<button type="button" class="pro-btn sm ghost" data-seen>✓ Marcar como vistas</button>` : ""}
              <button type="button" class="pro-btn sm ghost" data-edit>✏️ Editar</button>
              <button type="button" class="pro-btn sm danger" data-del>🗑</button>
            </div>
            <div class="of-list" data-mlist hidden></div>
          </div>`;
        }).join("") : `<div class="of-empty">Aún no tienes compradores. Añade lo que busca cada uno y te avisaremos cuando entre un inmueble que encaje.</div>`}</div>
        <div style="margin-top:10px;">${storageNote()}</div>`;
      const rerender = () => renderCompradores(body, box);
      $("[data-new-buyer]", body).addEventListener("click", () => editBuyer(body, box, {}));
      $$(".of-item", body).forEach((el) => {
        const b = cache.buyers.find((x) => x.id === el.dataset.id);
        $("[data-matches]", el)?.addEventListener("click", () => {
          const ml = $("[data-mlist]", el);
          ml.hidden = !ml.hidden;
          const seen = b.seen_ids || [];
          ml.innerHTML = buyerMatches(b).map((i) => `<div class="pro-row"><span>${seen.includes(String(i.id)) ? "" : "🆕 "}${esc(i.title || i.type)}${isDemoListing(i) ? " (ejemplo)" : ""}<br/><small>${esc(i.city || "")} · ${esc(fmtInt(i.area))} m² · ${esc(String(i.rooms ?? "—"))} hab.</small></span>
            <strong>${esc(eur(i.price))}${i.op === "alquilar" ? "/mes" : ""}<br/><button type="button" class="pro-btn sm ghost" data-golist="${esc(i.lat)},${esc(i.lng)}">📍</button></strong></div>`).join("");
          $$("[data-golist]", ml).forEach((g) => g.addEventListener("click", () => { const [la, ln] = g.dataset.golist.split(",").map(Number); closeModal(); VV.setAppMode("viviendia"); setTimeout(() => VV.map.setView([la, ln], 17), 200); }));
        });
        $("[data-seen]", el)?.addEventListener("click", async () => { await Store.save("crm_buyers", { ...b, seen_ids: buyerMatches(b).map((i) => String(i.id)) }); await refreshData(); rerender(); });
        $("[data-edit]", el)?.addEventListener("click", () => editBuyer(body, box, b));
        $("[data-del]", el)?.addEventListener("click", async () => { if (!confirm("¿Borrar este comprador?")) return; await Store.remove("crm_buyers", b.id); await refreshData(); rerender(); });
      });
    }
    function editBuyer(body, box, b) {
      body.innerHTML = buyerForm(b);
      $("[data-of-back]", body).addEventListener("click", () => renderCompradores(body, box));
      $("#ofBuyerForm", body).addEventListener("submit", async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        const rec = { ...b, name: f.get("name"), phone: f.get("phone"), email: f.get("email"), op: f.get("op"), type: f.get("type"), zones: f.get("zones"),
          max_price: num(f.get("max_price")), min_area: num(f.get("min_area")), min_rooms: num(f.get("min_rooms")), notes: f.get("notes") };
        // Un comprador nuevo empieza con lo que ya está publicado como "visto": los avisos son para lo que entre después
        if (!b.id) rec.seen_ids = buyerMatches(rec).map((i) => String(i.id));
        try { await Store.save("crm_buyers", rec); showToast("Comprador guardado"); } catch (err) { showToast(`No se pudo guardar: ${err.message || err}`); }
        await refreshData();
        renderCompradores(body, box);
      });
    }

    function renderContactos(body, box) {
      body.innerHTML = `
        <div class="pro-muted" style="margin-bottom:8px;">Propietarios que han pedido una valoración en tu widget «¿Cuánto vale tu casa?». Lo instalas en tu web desde <strong>Mi marca y plan</strong>.</div>
        <div class="of-list">${cache.leads.length ? cache.leads.map((l) => `
          <div class="of-item" data-id="${esc(l.id)}">
            <div class="of-item-top"><div><div class="of-item-title">${l.seen ? "" : "🆕 "}${esc(l.name || "Sin nombre")}</div>
              <div class="of-item-meta">${esc(l.address || "")}${l.sup ? ` · ${esc(fmtInt(l.sup))} m²` : ""}${l.estimate ? ` · estimación ${esc(eur(+l.estimate))}` : ""}</div></div>
              <span class="of-item-meta">${esc(fmtDate(l.created_at))}</span></div>
            <div class="of-item-meta">${l.phone ? `📞 <a href="tel:${esc(tel(l.phone))}">${esc(l.phone)}</a> ` : ""}${l.email ? `✉️ <a href="mailto:${esc(l.email)}">${esc(l.email)}</a>` : ""}</div>
            ${l.message ? `<div class="of-item-meta">💬 ${esc(l.message)}</div>` : ""}
            <div class="of-item-actions">
              <button type="button" class="pro-btn sm" data-tocart>💼 Pasar a cartera</button>
              ${l.seen ? "" : `<button type="button" class="pro-btn sm ghost" data-seen>✓ Visto</button>`}
              <button type="button" class="pro-btn sm danger" data-del>🗑</button>
            </div>
          </div>`).join("") : `<div class="of-empty">Aún no hay contactos. Cuando un propietario pida una valoración en tu widget, aparecerá aquí.</div>`}</div>`;
      const rerender = () => renderContactos(body, box);
      $$(".of-item", body).forEach((el) => {
        const l = cache.leads.find((x) => x.id === el.dataset.id);
        const markSeen = async () => {
          if (useRemote()) await VV.sb.from("leads").update({ seen: true }).eq("id", l.id);
          else LS.set("viviendia_leads_v1", LS.get("viviendia_leads_v1", []).map((x) => (x.id === l.id ? { ...x, seen: true } : x)));
        };
        $("[data-seen]", el)?.addEventListener("click", async () => { await markSeen(); await refreshData(); rerender(); });
        $("[data-tocart]", el)?.addEventListener("click", async () => {
          await Store.save("crm_properties", { address: l.address || "", municipio: l.municipio || "", rc: l.rc || "", lat: l.lat, lng: l.lng, status: "captacion",
            sup: l.sup || null, price: null, owner_name: l.name || "", owner_phone: l.phone || "", notes: `Contacto del widget (${fmtDate(l.created_at)}). ${l.email ? `Email: ${l.email}. ` : ""}${l.message || ""}`.trim(), docs: {} });
          await markSeen();
          showToast("Añadido a tu cartera como captación");
          await refreshData();
          rerender();
        });
        $("[data-del]", el)?.addEventListener("click", async () => {
          if (!confirm("¿Borrar este contacto?")) return;
          if (useRemote()) await VV.sb.from("leads").delete().eq("id", l.id);
          else LS.set("viviendia_leads_v1", LS.get("viviendia_leads_v1", []).filter((x) => x.id !== l.id));
          await refreshData();
          rerender();
        });
      });
    }

    function renderHerramientas(body) {
      body.innerHTML = `<div class="of-list">
        <div class="of-item"><div class="of-item-title">📄 Informe para el cliente</div><div class="of-item-meta">PDF con tu marca; eliges qué secciones imprimir. Se abre desde la ficha de una parcela.</div>
          <div class="of-item-actions"><button type="button" class="pro-btn sm" data-t="report" ${state.catastro ? "" : "disabled"}>Abrir con la parcela actual</button></div></div>
        <div class="of-item"><div class="of-item-title">🎯 Prospección</div><div class="of-item-meta">Encuentra edificios por año, uso, superficie y número de viviendas en la zona del mapa (datos del Catastro).</div>
          <div class="of-item-actions"><button type="button" class="pro-btn sm" data-t="prospect">Abrir en el mapa</button></div></div>
        <div class="of-item"><div class="of-item-title">🧮 Calculadoras</div><div class="of-item-meta">Gastos de compraventa por comunidad, cuota de hipoteca y rentabilidad.</div>
          <div class="of-item-actions"><button type="button" class="pro-btn sm" data-t="calc">Abrir</button></div></div>
      </div>`;
      $$("[data-t]", body).forEach((b) => b.addEventListener("click", () => {
        if (b.dataset.t === "report") { closeModal(); window.VVPro.openReport(); }
        else if (b.dataset.t === "prospect") { closeModal(); openProspect(); }
        else window.VVPro.openCalculators();
      }));
    }

    // ---------- mi marca, widget y plan ----------
    function widgetUrl() {
      const base = location.href.split("#")[0].split("?")[0].replace(/[^/]*$/, "");
      const a = getAgent();
      const params = new URLSearchParams();
      if (VV.user) params.set("agente", VV.user.id);
      if (a.agency || a.name) params.set("nombre", a.agency || a.name);
      if (a.color) params.set("color", a.color.replace("#", ""));
      return `${base}widget.html?${params}`;
    }
    function renderPlan(body, box) {
      const a = getAgent();
      const plan = currentPlan();
      const sub = P.getSubscription();
      const links = CFG.stripe || {};
      const payUrl = (u) => {
        if (!u) return "";
        const url = new URL(u);
        if (VV.user) { url.searchParams.set("client_reference_id", VV.user.id); if (VV.user.email) url.searchParams.set("prefilled_email", VV.user.email); }
        return url.toString();
      };
      const wUrl = widgetUrl();
      const embed = `<iframe src="${wUrl}" title="¿Cuánto vale tu casa?" style="width:100%;max-width:520px;height:640px;border:0;border-radius:16px;" loading="lazy"></iframe>`;
      body.innerHTML = `
        <div class="pro-card">
          <h3>Tus datos (aparecen en los informes y en el widget)</h3>
          <div class="pro-grid3">
            <label class="pro-field">Nombre<input data-ag="name" value="${esc(a.name)}" /></label>
            <label class="pro-field">Inmobiliaria<input data-ag="agency" value="${esc(a.agency)}" /></label>
            <label class="pro-field">Teléfono<input data-ag="phone" value="${esc(a.phone)}" inputmode="tel" /></label>
            <label class="pro-field">Email<input data-ag="email" value="${esc(a.email)}" inputmode="email" /></label>
            <label class="pro-field">Web<input data-ag="web" value="${esc(a.web)}" /></label>
            <label class="pro-field">Color de marca<input type="color" data-ag="color" value="${esc(a.color || "#6d28d9")}" /></label>
          </div>
          <div class="pro-muted">El logo se sube desde el informe (sección «Tu marca en el informe»).</div>
        </div>
        <div class="pro-card" style="margin-top:10px;">
          <h3>Widget «¿Cuánto vale tu casa?» para tu web</h3>
          <div class="pro-muted">Pega este código en tu web. El propietario obtiene una estimación y te deja su contacto, que llega a <strong>Contactos web</strong>.</div>
          ${VV.user ? "" : `<div class="pro-warn">Inicia sesión para que los contactos lleguen a tu cuenta. Sin sesión, el widget solo funciona como demostración en este navegador.</div>`}
          <div class="of-code" id="ofEmbed">${esc(embed)}</div>
          <div class="of-item-actions"><button type="button" class="pro-btn sm" id="ofCopyEmbed">📋 Copiar código</button><a class="pro-btn sm ghost" href="${esc(wUrl)}" target="_blank" rel="noopener">👁 Probar el widget</a></div>
        </div>
        <div class="pro-card" style="margin-top:10px;">
          <h3>Plan ${CFG.requirePlan ? `· actual: ${esc(PLAN_NAMES[plan] || plan)}` : ""}</h3>
          ${CFG.requirePlan ? "" : `<div class="pro-note">Todas las funciones están desbloqueadas porque el cobro aún no está activado (<code>requirePlan</code> en <code>config.js</code>). Cómo activarlo: <strong>PAGOS.md</strong>.</div>`}
          <div class="of-plan">
            <div class="pro-card ${plan === "free" && CFG.requirePlan ? "current" : ""}"><h3>Gratis</h3><ul><li>Visor de datos y portal</li><li>Ficha catastral, capas y calculadoras</li><li>Informe básico sin marca</li></ul></div>
            <div class="pro-card ${plan === "pro" && CFG.requirePlan ? "current" : ""}"><h3>Pro · agente</h3><ul><li>Informe con tu marca y secciones a medida</li><li>Prospección por filtros catastrales</li><li>Cartera, compradores y avisos</li><li>Widget de captación para tu web</li></ul>
              ${links.pro ? `<a class="pro-btn primary sm" href="${esc(payUrl(links.pro))}" target="_blank" rel="noopener">Contratar Pro</a>` : ""}</div>
            <div class="pro-card ${plan === "agencia" && CFG.requirePlan ? "current" : ""}"><h3>Agencia</h3><ul><li>Todo lo de Pro</li><li>Varios agentes con cartera compartida</li><li>Marca de la agencia</li></ul>
              ${links.agencia ? `<a class="pro-btn primary sm" href="${esc(payUrl(links.agencia))}" target="_blank" rel="noopener">Contratar Agencia</a>` : ""}</div>
          </div>
          ${sub ? `<div class="pro-muted">Suscripción: ${esc(PLAN_NAMES[sub.plan] || sub.plan)} · ${esc(sub.status)}${sub.current_period_end ? ` · hasta ${esc(fmtDate(sub.current_period_end))}` : ""}</div>` : ""}
          ${links.portal ? `<a class="pro-btn sm ghost" href="${esc(links.portal)}" target="_blank" rel="noopener">Gestionar mi suscripción</a>` : ""}
        </div>
        <div class="pro-card" style="margin-top:10px;">
          <h3>Agencia: compartir la cartera con tu equipo</h3>
          ${VV.user ? `<div class="pro-grid2">
              <label class="pro-field">Crear una agencia<input id="ofAgName" placeholder="Nombre de la agencia" /></label>
              <label class="pro-field">o unirte con un código<input id="ofAgCode" placeholder="Código de invitación" /></label>
            </div>
            <div class="of-item-actions"><button type="button" class="pro-btn sm" id="ofAgCreate">Crear agencia</button><button type="button" class="pro-btn sm ghost" id="ofAgJoin">Unirme</button></div>
            <div class="pro-muted" id="ofAgInfo"></div>`
          : `<div class="pro-muted">Inicia sesión para crear una agencia o unirte a una.</div>`}
        </div>`;
      $$("[data-ag]", body).forEach((el) => el.addEventListener("input", () => saveAgent({ [el.dataset.ag]: el.value })));
      $("#ofCopyEmbed", body)?.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(embed); showToast("Código copiado"); } catch (_) { showToast("Selecciona el código y cópialo a mano"); }
      });
      const info = $("#ofAgInfo", body);
      const loadAgency = async () => {
        if (!info || !useRemote()) { if (info) info.textContent = VV.user ? "Para usar agencias, ejecuta supabase/schema_pro.sql en tu proyecto." : ""; return; }
        const { data, error } = await VV.sb.from("agency_members").select("role, agencies(id,name,join_code)").eq("user_id", VV.user.id);
        if (error) { info.textContent = "Para usar agencias, ejecuta supabase/schema_pro.sql en tu proyecto."; return; }
        info.innerHTML = data?.length ? data.map((m) => `Agencia <strong>${esc(m.agencies?.name || "")}</strong> (${esc(m.role === "owner" ? "responsable" : "agente")})${m.role === "owner" ? ` · código para invitar: <code>${esc(m.agencies?.join_code || "")}</code>` : ""}`).join("<br/>") : "Aún no perteneces a ninguna agencia.";
      };
      $("#ofAgCreate", body)?.addEventListener("click", async () => {
        const name = $("#ofAgName", body).value.trim();
        if (!name) { showToast("Escribe el nombre de la agencia"); return; }
        const { error } = await VV.sb.rpc("create_agency", { p_name: name });
        showToast(error ? `No se pudo crear: ${error.message}` : "Agencia creada");
        loadAgency();
      });
      $("#ofAgJoin", body)?.addEventListener("click", async () => {
        const code = $("#ofAgCode", body).value.trim();
        if (!code) { showToast("Escribe el código"); return; }
        const { error } = await VV.sb.rpc("join_agency", { p_code: code });
        showToast(error ? `No se pudo unir: ${error.message}` : "Te has unido a la agencia");
        loadAgency();
      });
      loadAgency();
    }

    // =====================================================================
    // Prospección: edificios del Catastro (INSPIRE) en la zona visible
    // =====================================================================
    const USES = { "1_residential": "Residencial", "2_agriculture": "Agrario", "3_industrial": "Industrial", "4_1_office": "Oficinas", "4_2_retail": "Comercial", "4_3_publicServices": "Servicios públicos" };
    // UTM (ETRS89 ≈ WGS84) para pedir el área en el sistema que usa el Catastro
    const K0 = 0.9996, A = 6378137, F = 1 / 298.257222101, E2 = F * (2 - F), EP2 = E2 / (1 - E2);
    function ll2utm(lat, lng, zone) {
      const lon0 = ((zone - 1) * 6 - 180 + 3) * Math.PI / 180, p = lat * Math.PI / 180, l = lng * Math.PI / 180;
      const N = A / Math.sqrt(1 - E2 * Math.sin(p) ** 2), T = Math.tan(p) ** 2, C = EP2 * Math.cos(p) ** 2, Aa = Math.cos(p) * (l - lon0);
      const M = A * ((1 - E2 / 4 - 3 * E2 ** 2 / 64 - 5 * E2 ** 3 / 256) * p - (3 * E2 / 8 + 3 * E2 ** 2 / 32 + 45 * E2 ** 3 / 1024) * Math.sin(2 * p)
        + (15 * E2 ** 2 / 256 + 45 * E2 ** 3 / 1024) * Math.sin(4 * p) - (35 * E2 ** 3 / 3072) * Math.sin(6 * p));
      const x = K0 * N * (Aa + (1 - T + C) * Aa ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * EP2) * Aa ** 5 / 120) + 500000;
      const y = K0 * (M + N * Math.tan(p) * (Aa * Aa / 2 + (5 - T + 9 * C + 4 * C * C) * Aa ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * EP2) * Aa ** 6 / 720));
      return [x, y];
    }
    function utm2ll(x, y, zone) {
      const lon0 = ((zone - 1) * 6 - 180 + 3) * Math.PI / 180;
      const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
      const mu = (y / K0) / (A * (1 - E2 / 4 - 3 * E2 ** 2 / 64 - 5 * E2 ** 3 / 256));
      const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
        + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
      const N1 = A / Math.sqrt(1 - E2 * Math.sin(p1) ** 2), T1 = Math.tan(p1) ** 2, C1 = EP2 * Math.cos(p1) ** 2;
      const R1 = A * (1 - E2) / (1 - E2 * Math.sin(p1) ** 2) ** 1.5, D = (x - 500000) / (N1 * K0);
      const lat = p1 - (N1 * Math.tan(p1) / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * EP2) * D ** 4 / 24
        + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * EP2 - 3 * C1 * C1) * D ** 6 / 720);
      const lng = lon0 + (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * EP2 + 24 * T1 * T1) * D ** 5 / 120) / Math.cos(p1);
      return [lat * 180 / Math.PI, lng * 180 / Math.PI];
    }
    const utmZone = (lng) => (lng < -12 ? 28 : lng < -6 ? 29 : lng < 0 ? 30 : 31);

    function parseBuildings(text, toLatLng) {
      if (/ExceptionReport|ExceptionText/i.test(text) && !/Building/.test(text)) throw new Error("El Catastro rechazó la consulta");
      const doc = VV.parseXml(text);
      if (doc.getElementsByTagName("parsererror").length) throw new Error("Respuesta no válida del Catastro");
      return VV.xmlAll(doc, "Building").map((b) => {
        const first = (n) => VV.xmlFirst(b, n)?.textContent?.trim() || "";
        const pos = first("posList").split(/\s+/).map(Number).filter(Number.isFinite);
        const pts = [];
        for (let i = 0; i + 1 < pos.length; i += 2) pts.push(toLatLng(pos[i], pos[i + 1]));
        const c = pts.length ? [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length] : null;
        const ival = (n) => { const v = parseInt(first(n), 10); return Number.isFinite(v) ? v : null; };
        return {
          rc: first("localId"), use: first("currentUse"), year: parseInt(first("beginning").slice(0, 4), 10) || null,
          dwellings: ival("numberOfDwellings"), units: ival("numberOfBuildingUnits"),
          area: parseFloat(VV.xmlFirst(VV.xmlFirst(b, "officialArea") || b, "value")?.textContent || "") || null,
          cond: first("conditionOfConstruction"), pts, c
        };
      }).filter((b) => b.rc && b.c);
    }

    async function fetchBuildingsTile(s, w, n, e) {
      const z = utmZone((w + e) / 2);
      const [x1, y1] = ll2utm(s, w, z), [x2, y2] = ll2utm(n, e, z), [x3, y3] = ll2utm(s, e, z), [x4, y4] = ll2utm(n, w, z);
      const bb = [Math.min(x1, x4), Math.min(y1, y3), Math.max(x2, x3), Math.max(y2, y4)].map((v) => v.toFixed(1)).join(",");
      const base = `${VV.CAT_INSPIRE_BASE}/wfsBU.aspx?service=wfs&version=2.0.0&request=GetFeature&typenames=bu:Building`;
      try {
        const text = await VV.catFetch(`${base}&bbox=${bb}&srsname=EPSG::258${z}`, { json: false, timeout: 20000, retries: 1 });
        return parseBuildings(text, (a, b) => utm2ll(a, b, z));
      } catch (err) {
        // Alternativa: mismo recuadro en grados (latitud, longitud)
        const text = await VV.catFetch(`${base}&bbox=${s.toFixed(6)},${w.toFixed(6)},${n.toFixed(6)},${e.toFixed(6)}&srsname=EPSG::4326`, { json: false, timeout: 20000, retries: 1 });
        return parseBuildings(text, (a, b) => [a, b]);
      }
    }

    const PRESETS = {
      casas: { label: "🏡 Casas grandes antiguas", f: { use: "1_residential", dwMin: 1, dwMax: 1, areaMin: 200, yearMax: 1985 } },
      rehab: { label: "🏚 Edificios a rehabilitar", f: { use: "1_residential", dwMin: 4, yearMax: 1965 } },
      sinviv: { label: "🏢 Edificios de un solo dueño", f: { use: "1_residential", dwMin: 2, unitsEqDw: true, yearMax: 1990 } },
      locales: { label: "🏪 Locales y naves", f: { use: "comercial_ind" } },
      ruina: { label: "⚠️ En ruina o mal estado", f: { cond: "bad" } }
    };
    let pp = null;      // panel
    let ppLayer = null; // capa del mapa
    let ppData = [];    // edificios descargados
    let ppKey = "";
    function ppFilters() {
      const g = (id) => num($(`#${id}`, pp)?.value);
      return { use: $("#ppUse", pp).value, yearMin: g("ppYmin"), yearMax: g("ppYmax"), dwMin: g("ppDmin"), dwMax: g("ppDmax"), areaMin: g("ppAmin"), areaMax: g("ppAmax"), cond: $("#ppCond", pp).value, unitsEqDw: pp.dataset.unitsEqDw === "1" };
    }
    function applyFilters(list, f) {
      return list.filter((b) => {
        if (f.use === "comercial_ind") { if (!["3_industrial", "4_2_retail", "4_1_office"].includes(b.use)) return false; }
        else if (f.use && b.use !== f.use) return false;
        if (f.yearMin && (!b.year || b.year < f.yearMin)) return false;
        if (f.yearMax && (!b.year || b.year > f.yearMax)) return false;
        if (f.dwMin != null && (b.dwellings ?? 0) < f.dwMin) return false;
        if (f.dwMax != null && (b.dwellings ?? 0) > f.dwMax) return false;
        if (f.areaMin && (!b.area || b.area < f.areaMin)) return false;
        if (f.areaMax && (!b.area || b.area > f.areaMax)) return false;
        if (f.cond === "bad" && !["ruin", "declined"].includes(b.cond)) return false;
        return true;
      });
    }
    function openProspect() {
      if (!requirePro("Prospección")) return;
      if (state.mode !== "data") VV.setAppMode("data");
      VV.setDataPopupVisible?.(false);
      if (!pp) {
        pp = document.createElement("aside");
        pp.className = "pp-panel";
        pp.setAttribute("aria-label", "Prospección");
        document.body.appendChild(pp);
        ppLayer = L.layerGroup().addTo(VV.map);
      }
      pp.innerHTML = `${head("🎯 Prospección", "Edificios del Catastro en la zona visible")}
        <div class="pro-body">
          <div class="pp-presets">${Object.entries(PRESETS).map(([k, p]) => `<button type="button" class="pro-btn sm ghost" data-preset="${k}">${esc(p.label)}</button>`).join("")}</div>
          <div class="pro-grid2">
            <label class="pro-field">Uso<select id="ppUse"><option value="">Todos</option>${Object.entries(USES).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}<option value="comercial_ind">Comercial, oficinas o industrial</option></select></label>
            <label class="pro-field">Estado<select id="ppCond"><option value="">Cualquiera</option><option value="bad">Ruina o deficiente</option></select></label>
            <label class="pro-field">Año desde<input id="ppYmin" inputmode="numeric" /></label>
            <label class="pro-field">Año hasta<input id="ppYmax" inputmode="numeric" /></label>
            <label class="pro-field">Viviendas mín.<input id="ppDmin" inputmode="numeric" /></label>
            <label class="pro-field">Viviendas máx.<input id="ppDmax" inputmode="numeric" /></label>
            <label class="pro-field">m² construidos mín.<input id="ppAmin" inputmode="numeric" /></label>
            <label class="pro-field">m² construidos máx.<input id="ppAmax" inputmode="numeric" /></label>
          </div>
          <div class="of-item-actions"><button type="button" class="pro-btn primary" id="ppRun">🔍 Buscar en la zona visible</button><button type="button" class="pro-btn ghost sm" id="ppCsv" disabled>⬇ CSV</button><button type="button" class="pro-btn ghost sm" id="ppClear">Limpiar</button></div>
          <div class="pro-muted" id="ppStatus">Mueve el mapa a la zona que quieres trabajar (un barrio o una urbanización) y pulsa Buscar.</div>
          <div class="pp-res" id="ppRes"></div>
          <div class="pro-muted">Datos públicos del Catastro (sin titulares). Úsalos para planificar buzoneo o visitas; respeta el RGPD y las listas Robinson.</div>
        </div>`;
      pp.classList.add("open");
      $("[data-pro-close]", pp).addEventListener("click", closeProspect);
      $$("[data-preset]", pp).forEach((b) => b.addEventListener("click", () => {
        const f = PRESETS[b.dataset.preset].f;
        $("#ppUse", pp).value = f.use || ""; $("#ppCond", pp).value = f.cond || "";
        $("#ppYmin", pp).value = f.yearMin ?? ""; $("#ppYmax", pp).value = f.yearMax ?? "";
        $("#ppDmin", pp).value = f.dwMin ?? ""; $("#ppDmax", pp).value = f.dwMax ?? "";
        $("#ppAmin", pp).value = f.areaMin ?? ""; $("#ppAmax", pp).value = f.areaMax ?? "";
        pp.dataset.unitsEqDw = f.unitsEqDw ? "1" : "";
        $$("[data-preset]", pp).forEach((x) => x.classList.toggle("ghost", x !== b));
        if (ppData.length) showResults(); else runProspect();
      }));
      $$("select, input", pp).forEach((el) => el.addEventListener("input", debounce(() => { pp.dataset.unitsEqDw = ""; if (ppData.length) showResults(); }, 350)));
      $("#ppRun", pp).addEventListener("click", runProspect);
      $("#ppClear", pp).addEventListener("click", () => { ppData = []; ppKey = ""; ppLayer.clearLayers(); $("#ppRes", pp).innerHTML = ""; $("#ppStatus", pp).textContent = "Resultados borrados."; $("#ppCsv", pp).disabled = true; });
      $("#ppCsv", pp).addEventListener("click", exportCsv);
    }
    function closeProspect() {
      pp?.classList.remove("open");
      ppLayer?.clearLayers();
    }
    async function runProspect() {
      const b = VV.map.getBounds();
      const s = b.getSouth(), n = b.getNorth(), w = b.getWest(), e = b.getEast();
      const hKm = distKm(s, w, n, w), wKm = distKm(s, w, s, e);
      const area = hKm * wKm;
      const status = $("#ppStatus", pp);
      if (area > 9) { status.innerHTML = `<span style="color:var(--tx-warn)">La zona visible es muy grande (${area.toFixed(1).replace(".", ",")} km²). Acércate a un barrio o municipio pequeño (máx. ≈ 9 km²).</span>`; return; }
      const key = [s, w, n, e].map((v) => v.toFixed(4)).join(",");
      if (key !== ppKey) {
        const per = Math.max(1, Math.ceil(Math.sqrt(area / 0.8)));
        const tiles = [];
        for (let i = 0; i < per; i++) for (let j = 0; j < per; j++) tiles.push([s + (n - s) * i / per, w + (e - w) * j / per, s + (n - s) * (i + 1) / per, w + (e - w) * (j + 1) / per]);
        const byRc = new Map();
        let failed = 0;
        for (let k = 0; k < tiles.length; k++) {
          status.textContent = `Consultando el Catastro… ${k + 1}/${tiles.length}`;
          try { (await fetchBuildingsTile(...tiles[k])).forEach((bd) => byRc.set(bd.rc, bd)); } catch (_) { failed++; }
        }
        if (failed === tiles.length) { status.innerHTML = `<span style="color:var(--tx-err)">El Catastro no responde ahora mismo. Vuelve a intentarlo en unos minutos.</span>`; return; }
        ppData = [...byRc.values()];
        ppKey = key;
        if (failed) showToast(`${failed} de ${tiles.length} partes de la zona no respondieron`);
      }
      showResults();
    }
    function showResults() {
      const f = ppFilters();
      let res = applyFilters(ppData, f);
      if (f.unitsEqDw) res = res.filter((b) => b.units && b.dwellings && b.units <= b.dwellings + 2);
      res.sort((a, b) => (b.area || 0) - (a.area || 0));
      const status = $("#ppStatus", pp);
      status.textContent = `${fmtInt(res.length)} de ${fmtInt(ppData.length)} edificios cumplen los filtros${res.length > 300 ? " (se muestran los 300 más grandes)" : ""}.`;
      const shown = res.slice(0, 300);
      ppLayer.clearLayers();
      const color = getComputedStyle(document.body).getPropertyValue("--accent").trim() || "#a855f7";
      shown.forEach((bd) => {
        const poly = L.polygon(bd.pts, { color, weight: 2, fillColor: color, fillOpacity: 0.35 }).addTo(ppLayer);
        poly.on("click", (ev) => { L.DomEvent.stopPropagation(ev); pickBuilding(bd); });
        bd._poly = poly;
      });
      $("#ppRes", pp).innerHTML = shown.map((bd, i) => `<div class="pp-item" data-i="${i}">
          <b>${esc(USES[bd.use] || bd.use || "Edificio")} · ${bd.year ? esc(String(bd.year)) : "año ?"}</b>
          <div>${esc(fmtInt(bd.area || 0))} m² · ${esc(String(bd.dwellings ?? 0))} viviendas · ${esc(String(bd.units ?? "?"))} inmuebles${bd.cond && bd.cond !== "functional" ? ` · ${bd.cond === "ruin" ? "ruina" : "deficiente"}` : ""}</div>
          <div>RC ${esc(bd.rc)} <button type="button" class="pro-btn sm ghost" data-save="${i}" style="min-height:24px;padding:2px 8px;">💼</button></div>
        </div>`).join("");
      $$(".pp-item", pp).forEach((el) => el.addEventListener("click", (ev) => {
        const bd = shown[+el.dataset.i];
        if (ev.target.closest("[data-save]")) { ev.stopPropagation(); saveBuilding(bd); return; }
        pickBuilding(bd);
      }));
      $("#ppCsv", pp).disabled = !res.length;
      pp._res = res;
    }
    function pickBuilding(bd) {
      $$(".pp-item", pp).forEach((x) => x.classList.remove("hl"));
      VV.inspectPointData(bd.c[0], bd.c[1], bd.rc.slice(0, 14));
      if (window.innerWidth <= 768) pp.classList.remove("open");
    }
    async function saveBuilding(bd) {
      const all = await Store.list("crm_properties").catch(() => []);
      if (all.some((p) => String(p.rc || "").slice(0, 14) === bd.rc.slice(0, 14))) { showToast("Ya está en tu cartera"); return; }
      await Store.save("crm_properties", { rc: bd.rc, address: `Edificio ${bd.rc}`, municipio: "", lat: bd.c[0], lng: bd.c[1], status: "captacion", sup: bd.area, price: null,
        owner_name: "", owner_phone: "", notes: `Prospección: ${USES[bd.use] || bd.use}, ${bd.year || "año ?"}, ${bd.dwellings ?? 0} viviendas.`, docs: {} });
      showToast("💼 Añadido a tu cartera");
      refreshData();
    }
    function exportCsv() {
      const res = pp._res || [];
      const rows = [["referencia_catastral", "uso", "año", "m2_construidos", "viviendas", "inmuebles", "estado", "lat", "lng"],
        ...res.map((b) => [b.rc, USES[b.use] || b.use, b.year ?? "", b.area ?? "", b.dwellings ?? "", b.units ?? "", b.cond, b.c[0].toFixed(6), b.c[1].toFixed(6)])];
      const csv = "\ufeff" + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      a.download = `prospeccion-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    }

    // ---------- botones de la página ----------
    document.getElementById("btnProCalc")?.addEventListener("click", () => window.VVPro.openCalculators());
    document.getElementById("btnProSave")?.addEventListener("click", saveCurrentToCartera);
    document.getElementById("btnProspect")?.addEventListener("click", () => { document.getElementById("dataTopBar")?.classList.remove("expanded"); openProspect(); });

    Object.assign(window.VVPro, { openOffice, openProspect, closeProspect, saveCurrentToCartera, _p2: { ll2utm, utm2ll, parseBuildings, applyFilters, buyerMatches } });
    loadRemoteProfile().then(refreshData).catch(() => {});
  };
})();
