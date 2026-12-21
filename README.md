# Kascai · Pareja virtual con IA

> En transformación desde Alma (rama `claude/kascai-diseno`):
> - **Landing pública** en `/`.
> - **Creación en una sola pantalla** en `/crear`: nombre, edad (18-80, obligatoria) y descripción física, retrato
>   con Venice, voz asignada automáticamente y confirmación, que lleva directamente al chat. La edad es un atributo
>   propio del personaje (migración `0005_character_age.sql`) y se usa siempre como contexto en el chat, las fotos y
>   los vídeos.
> - **Chat rediseñado** en `/chat` con la misma estética:
>   - cabecera con retrato (ampliable) y nombre, y panel con edad, voz y memoria;
>   - el usuario puede adjuntar fotos: se reducen en el navegador, pasan el control de edad y la pareja las ve en
>     ese turno (nunca se usan como referencia para generar);
>   - accesos rápidos de foto y vídeo, avisos por fase e indicadores de estado.
>
> - **Notas de voz bidireccionales** (activas solo con `VOICE_PROVIDER=venice`):
>   - El usuario graba hasta 1 minuto, lo escucha y lo envía o lo descarta. Whisper (Venice, privado) lo transcribe
>     y la transcripción sigue el mismo camino que un mensaje escrito: moderación, conversación, memoria y peticiones
>     de foto o vídeo. La nota se ve en el chat con su reproductor y su transcripción.
>   - **Respuesta hablada, decidida en el servidor:** a una nota de voz, la pareja responde siempre con audio
>     (Gemini 3.8 Flash TTS, `tts-gemini-3-8-flash`, en WAV) y su transcripción. A un mensaje escrito responde solo con texto, salvo
>     que pida expresamente un audio («mándame un audio», «quiero oír tu voz»…; regla local sin coste en
>     `src/lib/voice/intent.ts`). No hay ningún botón para generar audio a demanda.
>   - El audio se genera una sola vez, en la misma petición que el texto, con el texto exacto que se muestra y la
>     voz fija de la pareja. Se reproduce solo al llegar si el navegador lo permite; si no, queda el reproductor.
>     Se guarda en `media/<usuario>/<pareja>/tts-<mensaje>.mp3` (Supabase) o en IndexedDB (modo local).
>   - Si Venice o Gemini lo rechazan, queda la respuesta escrita y el aviso «No se ha podido generar el audio de
>     este mensaje». Sin reintentos automáticos, sin cambiar de proveedor y sin tocar el texto.
>   - Registros `{"event":"voice",…}` y `{"event":"usage",…}` solo con metadatos (operación, resultado, código,
>     caracteres, bytes, tiempo, coste estimado). Nunca el texto, la transcripción ni el audio.
>   - Límites por plan: estructura preparada en `src/lib/server/usage.ts` (hoy sin límites). Un mensaje de más de
>     1.200 caracteres (`VOICE_TTS_MAX_CHARS`) no se convierte en audio.
>   - En Supabase hace falta la migración `0006_audio_messages.sql` (tipo de mensaje `audio`).
> - **Una pareja por usuario.** La migración `supabase/migrations/0004_voice_one_partner.sql` añade la voz y la
>   restricción en la base de datos.
> - **Voces:** el catálogo (`src/lib/voice/catalog.ts`) asigna a cada uno de los 8 perfiles una voz de Gemini
>   (Sulafat, Vindemiatrix, Autonoe, Gacrux, Achird, Algieba, Puck, Charon). La pareja guarda su perfil; las creadas
>   antes reciben uno fijo a partir de su descripción.
> - **Verificación de edad:** obligatoria antes de `/crear`, `/chat` y todas las APIs.

## Origen: Alma · Compañía virtual con IA

Aplicación web, pensada para móviles, en la que creas un personaje ficticio adulto y conversas con él.
Está hecha con **Next.js 16 (App Router) + TypeScript + Tailwind CSS 4**, usa **Venice AI** para el texto, las
imágenes y los vídeos, y **Supabase** para guardar los datos (opcional).

## Puesta en marcha

```bash
npm install
cp .env.example .env.local   # rellena VENICE_API_KEY y AGE_GATE_SECRET
npm run dev
```

Abre <http://localhost:3000>. La cuenta de Venice necesita saldo: si no lo tiene, la app muestra el error
«La cuenta de Venice no tiene saldo suficiente».

### Variables de entorno (en Vercel: Settings → Environment Variables)

| Variable | ¿Obligatoria? | Para qué |
| --- | --- | --- |
| `VENICE_API_KEY` | Sí | Clave de Venice. Solo se usa en el servidor; nunca llega al navegador. |
| `AGE_GATE_SECRET` | Sí | Firma de la cookie de edad, de los retratos y de los trabajos de vídeo. Usa un valor largo y aleatorio. |
| `NEXT_PUBLIC_SUPABASE_URL` | Recomendada | URL del proyecto de Supabase. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Recomendada | Clave pública (anon) de Supabase. |
| `SUPABASE_SERVICE_ROLE_KEY` | Con Supabase | Clave de servicio, **solo servidor**: las escrituras pasan por el servidor (migración 0009). |
| `VENICE_*_MODEL`, `VENICE_VIDEO_*`, `VENICE_SAFE_MODE` | No | Permiten cambiar de modelo sin tocar el código (ver `.env.example`). |

Sin Supabase, cada navegador guarda sus datos en IndexedDB: funciona, pero no se sincroniza entre dispositivos
y se pierde si el usuario borra los datos del navegador.

`safe_mode` de Venice (por defecto activado) difumina por completo las imágenes que clasifica como contenido
adulto. Se controla por separado:
- `VENICE_SAFE_MODE` para el retrato;
- `VENICE_PHOTO_SAFE_MODE` para las fotos del chat (si no se define, hereda el anterior).

Los controles propios de la app (menores, consentimiento, personas reales, contenido ilegal y control de edad de
cada imagen) se aplican siempre.

**Configuración probada para contenido adulto (solo en Preview):** `VENICE_IMAGE_EDIT_MODEL=qwen-edit-uncensored`
(modelo privado sin censura, límite de 1.500 caracteres, al que el prompt se ajusta solo) y
`VENICE_PHOTO_SAFE_MODE=false`. Opcionalmente, `VENICE_PHOTO_FACE_REFINE=wide` añade una segunda pasada que
ajusta solo la cara al retrato en los planos de cuerpo entero (+0,04 $ por foto afectada; pendiente de probar).
`MEDIA_DEBUG=1`, que registra prompts y escenas, se ignora siempre en producción (`VERCEL_ENV=production`).

### Configurar Supabase

1. Crea un proyecto y ejecuta, en orden, `supabase/migrations/0001_init.sql` y `0002_venice_media.sql` (en el
   SQL Editor o con `supabase db push`). Esto crea las tablas, las políticas RLS y el bucket privado `media`.
2. En **Authentication → Sign In / Providers**, activa **Allow anonymous sign-ins**. Cada navegador recibe un
   usuario anónimo y las políticas RLS aíslan sus datos.
3. Añade `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY`.

## Cómo funciona

| Función | Endpoint de Venice | Modelo por defecto | Coste aproximado |
| --- | --- | --- | --- |
| Retrato del personaje | `POST /image/generate` | `seedream-v5-5` (fotorrealista, 1K) | 0,026 $ por imagen |
| Chat | `POST /chat/completions` | `gemma-4-uncensored` (retirado por Venice el 2026-12-01; lo sirve `glm-5-3-flash-uncensored`, ver B-13) | ~0,0001 $ por mensaje |
| Fotos en el chat (mismo personaje) | `POST /image/edit`, con el retrato como **imagen de referencia** | `seedream-v5-5-edit` | 0,026 $ por foto |
| Vídeos en el chat | `POST /video/queue` y `/video/retrieve`, con el retrato como **primer fotograma** | `wan-2.6-flash-image-to-video` (5 s, 720p, con audio) | 0,28 $ por vídeo |
| Voz de la pareja (bajo demanda) | `POST /audio/speech` | `tts-gemini-3-8-flash` (WAV; sustituye a `tts-gemini-3-1-flash`, retirado el 18-12-2026) | ~0,008 $ por nota típica (150 caracteres), ~0,017 $ por nota de 20 s (300) |
| Transcripción de notas de voz | `POST /audio/transcriptions` | `openai/whisper-large-v3` | 0,0001 $ por segundo |
| Moderación y memoria | `POST /chat/completions` con JSON Schema (y visión para las imágenes) | `qwen3-6-35b-a3b` | < 0,001 $ por comprobación |

Elegidos tras pruebas reales (noviembre 2026):
- `seedream-v5-5` da retratos más naturales que `seedream-v4`, a mitad de precio.
- `gemma-4-uncensored` responde de forma breve y natural y se negó a interpretar a un menor; `deepseek-v4-1-flash` no lo hizo.
- Para el control de edad por visión, `venice-uncensored-1-2` marcaba como posible menor a una mujer claramente adulta en el 100 % de los intentos; `qwen3-6-35b-a3b` la clasificó bien y acertó en una batería de 10 casos de texto (4 permitidos y 6 prohibidos).

- **Creación:** el retrato se puede regenerar las veces que haga falta. Al pulsar «Empezar a conversar» se guarda
  el elegido como imagen principal (en Supabase Storage o en IndexedDB).
- **Chat:** cada respuesta tiene en cuenta la personalidad, los últimos 40 mensajes y la memoria a largo plazo.
  La memoria es una lista de datos sobre el usuario que el modelo actualiza cada 4 mensajes.
- **Fotos y vídeos desde el chat:** si un mensaje pide una foto o un vídeo («¿me mandas una foto de cómo
  estás?», «grábate un vídeo saludándome»), la app lo detecta y lo genera directamente en la conversación.
  - La detección tiene dos pasos: un filtro de palabras sin coste y, solo si hace falta, el modelo de moderación.
  - La escena se compone a partir de la petición, los últimos mensajes y la descripción original del personaje.
  - Los botones «Pedir foto» y «Pedir vídeo» siguen funcionando como accesos rápidos.
  - Todas las vías pasan por las mismas rutas y la misma moderación.
- **Si algo falla, no se finge:** si la generación falla o se rechaza, aparece un aviso en el chat («No se ha podido
  generar la foto…») y el personaje nunca afirma haber enviado algo que no existe.
- **Peticiones encadenadas:** «ahora con otro vestido», «otra de cuerpo entero», «ahora de perfil» o «una más»
  se interpretan con el contexto. Se parte de la escena de la foto anterior (guardada con cada foto) y solo
  cambia lo que pide el usuario.
- **Nunca se sustituye la escena pedida:** no hay reintentos automáticos con otra ropa u otro lugar. Si Venice
  difumina la foto (`VENICE_SAFE_MODE=true`) o la rechaza, no se envía nada: se explica el motivo y se ofrece
  una alternativa permitida, que el usuario puede aceptar con «vale».
- **Nunca se simulan envíos:** el historial que recibe el modelo de chat no contiene marcadores de medios. Una
  guarda revisa cada respuesta (`[Foto]`, `*te envía una foto*`, «te mando la foto»…):
  - si el usuario pedía una foto, se genera de verdad;
  - si no, la respuesta se rehace sin el envío simulado.
- **Fallos localizados por fase:** cada fallo se muestra como «Aviso de la app» con la fase (detección,
  composición, moderación, generación en Venice, filtro de Venice, control de edad o almacenamiento) y una
  referencia que también aparece en los logs (`{"event":"media",…}`). Los logs no guardan contenido; solo con
  `MEDIA_DEBUG=1`, para diagnóstico local y nunca en Vercel, se registran las escenas.
- **Identidad visual:** las fotos y los vídeos no dependen solo del prompt. Las fotos parten del retrato guardado
  como imagen de referencia.
- **Vídeos que continúan la conversación:** el primer fotograma es una foto que la pareja ya envió en el chat, no
  el retrato.
  - Por defecto, la más reciente. Si el usuario menciona otra («la primera foto», «la penúltima», «la de la
    cafetería»), esa. Las posiciones se resuelven con una regla fija; las descripciones, con el mismo modelo que
    compone la escena (sin llamadas extra).
  - El prompt describe solo el movimiento y pide mantener persona, ropa, lugar, encuadre y luz, en un solo plano.
  - Si lo pedido no es posible desde esa foto (otro lugar, otra ropa…), no se genera nada: se explica la
    limitación y se propone pedir antes una foto así. La acción nunca se sustituye por otra.
  - Solo si no hay ninguna foto válida se usa el retrato.
  - En modo local, cada foto de la pareja lleva una firma del servidor (`mediaToken`); una imagen sin firma válida
    nunca se usa como fotograma. En Supabase, las fotos se leen del almacenamiento del usuario.
  - Registro `{"event":"media","kind":"video",…}` con el id del mensaje de la foto de origen, el motivo de la
    elección, el modelo, el tamaño de la imagen y la longitud del prompt (el prompt solo con `MEDIA_DEBUG=1`).
- **Vídeo:** Venice lo procesa en cola. En las pruebas tardó entre 35 segundos y 4 minutos, según la carga de Venice. El chat muestra «Generando vídeo…», consulta
  el estado cada 6 segundos y sigue consultándolo aunque se recargue la página.
- **Errores:** si falta la clave, no hay saldo, el modelo no está disponible o Venice rechaza el contenido, la app
  muestra un mensaje claro y no inventa ninguna respuesta.

## Seguridad

- La clave de Venice solo se usa en Route Handlers del servidor (`import "server-only"`).
- **Solo adultos:** el proxy exige la cookie de edad firmada en todas las páginas y APIs, incluido `/api/media`.
- **Edad real y edad de referencia visual:** la edad elegida al crear la pareja (18-80) no cambia nunca: se
  guarda, se usa en el chat, la memoria, la interfaz y toda la moderación. Solo para generar imágenes y vídeos, las
  edades de 18 a 22 años se describen con la apariencia de un adulto de 25; desde los 23, con la edad real
  (`visualReferenceAge` en `src/lib/persona.ts`). Un vídeo que parte de una foto del chat conserva la apariencia de
  esa foto, sin cambios de edad.
- **Reglas locales con tres resultados** (`src/lib/safety/moderation.ts`): bloqueo inmediato de lo inequívoco
  (edad inferior a 18 referida a una persona, contexto escolar, apariencia infantil, términos explícitos); las
  expresiones ambiguas («nena», «mi niña», «hace 5 años», «1 año más») pasan al clasificador con contexto y la
  edad real, y se bloquean si no confirma que solo hay adultos o si falla (fail-closed).
- **El compositor de escenas** usa siempre descripciones adultas, nunca escribe edades y no añade «teen», «girl»,
  «petite»… que el usuario no haya pedido (además, una comprobación final las quita). Si la petición es prohibida,
  la reproduce tal cual para que la moderación la vea.
- **Origen de cada bloqueo:** registro `{"event":"safety",…}` con referencia, fase, sistema (`local_rules`,
  `ai_text`, `vision_age`, `provider`, `tts`), regla y resultado, sin textos. Los avisos muestran el sistema y la
  referencia.
- **Moderación en tres capas:**
  1. Reglas locales sobre la descripción, los mensajes, las peticiones y las respuestas del modelo.
  2. Un clasificador de Venice antes de cada retrato, foto o vídeo. Detecta menores, falta de consentimiento,
     personas reales y contenido ilegal. Si el clasificador falla, la petición se bloquea.
  3. Un control de visión sobre cada imagen (retratos, fotos del chat y fotos del usuario). El clasificador
     indica si hay indicios de minoría de edad, si la imagen es nítida, su veredicto (adulto claro, posible menor o
     indeterminado) y su confianza. Solo pasa un adulto claro con confianza media o alta. Se bloquea si hay indicios
     de minoría de edad, si la edad no se puede verificar o si el clasificador falla. La edad declarada nunca cuenta
     como prueba, y no hay umbral de edad aparente, porque se permiten personajes de 18 y 19 años.
     - Una imagen difuminada por Venice nunca llega al control de edad: se rechaza como «filtro de Venice».
     - Cada comprobación se registra como `{"event":"age_check",…}`, con referencia, origen, modelo, difuminado,
       veredicto, confianza y tiempo. No se registran imágenes, prompts ni datos personales.
- **Sin fotos de personas reales:** el servidor firma cada retrato que genera Venice, ligado a su nombre y
  descripción. No se acepta ninguna imagen sin esa firma como retrato o como referencia, así que nadie puede subir
  una foto real.
- Los prompts de imagen y vídeo incluyen siempre «adulto ficticio, mayor de 25 años», y el prompt negativo
  excluye rasgos infantiles.
- En modo Supabase, los bloqueos se registran en `moderation_events`.
- **Pendiente antes de lanzar:**
  - sustituir la autodeclaración de edad por un proveedor certificado;
  - añadir un botón para denunciar contenido;
  - preparar los términos de uso y la política de privacidad;
  - añadir límites de uso por usuario.

## Estructura

```
src/
  proxy.ts                         Puerta de edad para todas las rutas
  app/page.tsx                     Pantalla 1: crear personaje
  app/chat/page.tsx                Pantalla 2: chat
  app/api/companion/               GET estado · POST guardar personaje · DELETE borrar
  app/api/companion/portrait/      Generar o regenerar el retrato
  app/api/chat/                    Mensaje de texto (+ memoria)
  app/api/chat/photo/              Foto con imagen de referencia
  app/api/chat/video/ (+ status/)  Vídeo en cola y consulta del estado
  app/api/status/                  Diagnóstico: modelos, safe mode y almacenamiento en uso (nunca la clave)
  app/api/media/[...path]/         Comprueba que el archivo es del usuario y redirige a una URL firmada de Supabase
  lib/venice/                      Cliente y configuración de Venice (solo servidor)
  lib/safety/                      Reglas locales y moderación con IA
  lib/server/                      Persistencia en Supabase, contexto de las peticiones y firmas
  lib/client/                      Llamadas a la API e IndexedDB (modo local)
  lib/persona.ts                   Personalidad, memoria y prompts
  lib/media-intent.ts              Detección de peticiones de foto o vídeo en el chat y composición de la escena
supabase/migrations/               Esquema, RLS y bucket de Storage
```
