# Viviendia Pro: tablas, planes y pagos

Las herramientas para agentes (informe con tu marca, prospección, cartera, compradores y widget de captación) funcionan
**sin hacer nada**: mientras no configures lo de abajo, se guardan en el navegador de cada agente y todo está desbloqueado.

Para guardarlo en la cuenta de cada agente, compartir la cartera con una agencia y cobrar por ello, sigue estos pasos.

## 1. Crear las tablas de Pro en Supabase

1. Supabase → **SQL Editor** → **New query**.
2. Pega el contenido de [`supabase/schema_pro.sql`](supabase/schema_pro.sql) y pulsa **Run**
   (después de `schema.sql`, que ya ejecutaste). Se puede volver a ejecutar sin problema.

| Tabla | Para qué sirve | Quién la ve |
| --- | --- | --- |
| `agent_profiles` | Nombre, teléfono, color y logo del agente | Solo el agente |
| `crm_properties` | Cartera de inmuebles con estado, propietario, notas y documentos | El agente y los miembros de su agencia |
| `crm_buyers` | Compradores y lo que buscan | El agente y los miembros de su agencia |
| `leads` | Contactos del widget «¿Cuánto vale tu casa?» | Cualquiera puede **enviar** uno; solo lo ve el agente al que va dirigido |
| `agencies`, `agency_members` | Agencias con varios agentes (se unen con un código) | Los miembros de la agencia |
| `subscriptions` | Plan contratado | El agente la ve; **solo** la escribe el webhook de Stripe |

## 2. Widget de captación

En la web: **Oficina → Mi marca y plan** → copia el código del widget y pégalo en la web de la inmobiliaria.
Los contactos llegan a **Oficina → Contactos web**. El agente tiene que haber iniciado sesión para que el código lleve su identificador.

## 3. Cobrar con Stripe

### 3.1 Productos y enlaces de pago

1. En <https://dashboard.stripe.com> crea dos productos con precio **recurrente mensual**: «Viviendia Pro» y «Viviendia Agencia».
   Anota el identificador de cada precio (`price_...`).
2. Para cada producto crea un **Payment Link** (Productos → Crear enlace de pago).
   En *Después del pago* puedes volver a `https://kgonzalez0092.github.io/Viviendia/`.
3. Activa el **portal de cliente** (Configuración → Facturación → Portal de cliente) y copia su enlace.
4. Pon los tres enlaces en `config.js`:

```js
stripe: {
  pro: "https://buy.stripe.com/...",
  agencia: "https://buy.stripe.com/...",
  portal: "https://billing.stripe.com/p/login/..."
}
```

La web añade sola el identificador del agente (`client_reference_id`) al enlace de pago, para saber quién ha pagado.

### 3.2 Webhook (Supabase Edge Function)

Con la [CLI de Supabase](https://supabase.com/docs/guides/cli) en tu ordenador, desde la carpeta del repositorio:

```bash
supabase login
supabase link --project-ref fcgxrvohfaofrzvqtsbc
supabase secrets set STRIPE_SECRET_KEY=sk_live_... PRICE_PRO=price_... PRICE_AGENCIA=price_...
supabase functions deploy stripe-webhook --no-verify-jwt
```

1. En Stripe → **Desarrolladores → Webhooks → Añadir endpoint**:
   - URL: `https://fcgxrvohfaofrzvqtsbc.supabase.co/functions/v1/stripe-webhook`
   - Eventos: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`
2. Copia el **secreto de firma** (`whsec_...`) y guárdalo:
   `supabase secrets set STRIPE_WEBHOOK_SECRET=whsec_...`

> ⚠️ Las claves `sk_...` y `whsec_...` son secretas: van solo en los *secrets* de Supabase, **nunca** en `config.js` ni en el repositorio.

### 3.3 Activar el cobro

Cuando lo anterior funcione (haz una compra en modo prueba con la tarjeta `4242 4242 4242 4242`), pon en `config.js`:

```js
requirePlan: true,
```

A partir de ahí, las funciones Pro piden una suscripción activa. Lo gratuito sigue igual: visor de datos, capas, ficha catastral, calculadoras y el portal.

## Qué incluye cada plan

| | Gratis | Pro | Agencia |
| --- | :---: | :---: | :---: |
| Visor catastral, capas y calculadoras | ✓ | ✓ | ✓ |
| Informe PDF básico | ✓ | ✓ | ✓ |
| Informe con tu marca y secciones a medida | | ✓ | ✓ |
| Prospección por filtros catastrales | | ✓ | ✓ |
| Cartera, compradores y avisos | | ✓ | ✓ |
| Widget de captación | | ✓ | ✓ |
| Cartera compartida entre varios agentes | | | ✓ |

> Todas las valoraciones son **estimaciones orientativas** a partir de datos públicos, no tasaciones oficiales.
