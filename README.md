# Alma · Compañía virtual con IA (demo)

Aplicación web, pensada para móviles, en la que creas un personaje ficticio adulto y conversas con él.
Está hecha con **Next.js 16 (App Router) + TypeScript + Tailwind CSS 4**. Más adelante se conectará a **Venice AI**
(texto, imagen y vídeo) y a **Supabase** (datos).

> **Estado actual: demostración navegable.** Venice y Supabase todavía **no** están conectados.
> Las respuestas, los retratos y los vídeos son simulados, y los datos se guardan en el `localStorage` del navegador.

## Ver la app en el navegador

```bash
npm install
npm run dev
```

Abre <http://localhost:3000>. Para probarla en el móvil, conecta el teléfono a la misma red Wi‑Fi y abre
`http://IP-DE-TU-ORDENADOR:3000`.

Build de producción (en este modo `AGE_GATE_SECRET` es obligatorio):

```bash
cp .env.example .env.local   # y pon un AGE_GATE_SECRET largo y aleatorio
npm run build
npm start
```

### Recorrido de la demo

1. **Verificación de edad** (`/verificar-edad`): fecha de nacimiento y dos casillas de aceptación. Si la persona es
   menor de edad, se la redirige a `/bloqueado` y se guarda una cookie de bloqueo que impide volver a intentarlo.
2. **Crear personaje** (`/`): nombre y descripción de su apariencia. Luego *Generar retrato*, *Regenerar* y
   *Empezar a conversar*.
3. **Chat** (`/chat`): mensajes, indicador de «escribiendo…», botones *Pedir foto* y *Pedir vídeo* (el texto que
   haya en el campo de escritura se usa como detalle de la petición) y un panel de memoria (icono del cerebro).
   Prueba a escribir «me llamo Ana y me gusta el cine». El historial sigue ahí al recargar la página.

Para volver a ver la verificación de edad, borra las cookies de `localhost`.

## Estructura

```
src/
  proxy.ts                      Puerta de acceso +18: sin cookie firmada → /verificar-edad (las APIs devuelven 403)
  app/
    verificar-edad/             Pantalla de verificación de edad
    bloqueado/                  Pantalla para menores
    page.tsx                    Pantalla 1: crear personaje
    chat/page.tsx               Pantalla 2: chat
    api/verificar-edad/         Valida la edad y emite una cookie httpOnly firmada con HMAC
    api/venice/{chat,image,video}/  Endpoints del servidor: moderación + Venice (simulado)
  lib/
    venice/client.ts            Cliente de Venice: modo demo y TODOs para la integración real
    venice/placeholder.ts       Retratos SVG generativos para la demo
    safety/moderation.ts        Reglas fijas: menores, contenido no consentido, personas reales, contenido ilegal
    persona.ts                  Personalidad predefinida (prompt de sistema) y límites
    age/token.ts                Firma y verificación del token de edad
    demo/store.ts               Persistencia en localStorage, con la misma forma que las tablas de Supabase
    supabase/{client,server}.ts Clientes de Supabase, preparados (devuelven null si no hay configuración)
supabase/migrations/0001_init.sql   Tablas profiles, characters, conversations, messages, memories y moderation_events, con RLS
```

## Seguridad y contenido

- **Solo para adultos:** el proxy bloquea todas las páginas y APIs sin un token de edad válido, firmado y que no
  haya caducado. La base de datos rechaza fechas de nacimiento de menores (`constraint adult_only`).
- **Moderación en ambos sentidos:** se aplica a la descripción del personaje, a los mensajes del usuario, a las
  peticiones de foto y vídeo y también a las respuestas del modelo. Corre en el servidor, aunque el cliente también
  la usa para avisar al momento.
- **Prompts protegidos:** todos los prompts de imagen y vídeo llevan un sufijo fijo que exige un adulto ficticio y
  consentimiento. La personalidad incluye límites que no se pueden saltar.
- **Pendiente antes de lanzar:**
  - sustituir la autodeclaración de edad por un proveedor de verificación certificado;
  - añadir un clasificador de moderación de texto e imagen además de las reglas actuales;
  - registrar los bloqueos en `moderation_events`;
  - añadir un botón para denunciar contenido;
  - preparar los términos de uso y la política de privacidad.

## Próximos pasos

1. Venice: rellenar los `TODO` de `src/lib/venice/client.ts` y definir `VENICE_API_KEY`.
2. Supabase: ejecutar la migración, añadir autenticación (Supabase Auth) y sustituir `demoStore` por consultas a las
   tablas.
3. Memoria a largo plazo: resumir la conversación con el modelo y guardar el resultado en `conversations.summary` y en
   `memories`.
