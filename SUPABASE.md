# Configurar Supabase para Viviendia

Viviendia usa **GitHub Pages** para servir la web y **Supabase** para los usuarios, los anuncios y las fotos.
Sin configurar Supabase, la web funciona en **modo demo**: los anuncios se guardan solo en el navegador.

## 1. Crear el proyecto

1. Entra en <https://supabase.com> → **New project**.
2. Elige un nombre (por ejemplo `viviendia`), una contraseña para la base de datos y la región **West EU** (la más cercana a España).

## 2. Crear las tablas, la seguridad y el espacio de fotos

1. En el proyecto: **SQL Editor** → **New query**.
2. Copia todo el contenido de [`supabase/schema.sql`](supabase/schema.sql), pégalo y pulsa **Run**.

Esto crea:

| Elemento | Para qué sirve | Quién puede verlo |
| --- | --- | --- |
| Tabla `listings` | Anuncios publicados | Cualquiera. Solo el dueño puede editarlo o borrarlo |
| Tabla `listing_private` | Dirección exacta y coordenadas reales | Solo el dueño del anuncio |
| Bucket `listing-photos` | Fotos de los anuncios (máx. 5 MB, JPEG/PNG/WebP) | Lectura pública. Cada usuario sube solo a su carpeta |

> Si el anunciante elige **"Mostrar solo zona aproximada"**, ni la dirección exacta ni la referencia catastral se publican, y la chincheta se desplaza unos metros.

El script se puede volver a ejecutar sin problema si cambia algo.

## 3. Inicio de sesión por enlace al correo

1. **Authentication** → **Sign In / Providers** → comprueba que **Email** está activado.
2. **Authentication** → **URL Configuration**:
   - **Site URL**: `https://kgonzalez0092.github.io/Viviendia/`
   - **Redirect URLs**: añade también `https://kgonzalez0092.github.io/Viviendia/**`
     (y `http://localhost:8000/**` si pruebas en local).

> El servidor de correo gratuito de Supabase envía pocos correos por hora. Para producción conviene
> configurar un SMTP propio en **Authentication → Emails → SMTP Settings**.

## 4. Conectar la web

1. **Project Settings** → **API** (o el botón **Connect**) y copia:
   - **Project URL**
   - **anon / publishable key**
2. Pégalos en [`config.js`](config.js):

```js
window.VIVIENDIA_CONFIG = {
  supabaseUrl: "https://xxxxxxxx.supabase.co",
  supabaseAnonKey: "eyJ... o sb_publishable_...",
  showDemoListings: true
};
```

La clave **anon / publishable** está pensada para ir en el navegador: la seguridad la ponen las
políticas del paso 2. **Nunca** pongas en `config.js` la clave **service_role / secret**.

## 5. Probar

1. Abre la web → botón **+** (Publicar) → te pedirá el correo → abre el enlace que llega.
2. Publica un anuncio con fotos: debe aparecer en **Table Editor → listings** y en **Storage → listing-photos**.
3. Abre tu anuncio: verás **"Eliminar mi anuncio"**. En anuncios de otras personas no aparece.
