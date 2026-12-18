# Textos legales de Kascai (borrador del 18-12-2026)

> **Estado:** borrador redactado a partir del funcionamiento real de Kascai y de los textos de Rolkyn. **Pendiente de
> datos corporativos y de revisión jurídica profesional.** No se declara cumplimiento normativo.

## 1. Documentos y dónde están

| Documento | URL | Código |
| --- | --- | --- |
| Aviso legal | `/legal/aviso-legal` | `src/lib/legal/docs/aviso-legal.ts` |
| Términos de uso | `/legal/terminos` | `src/lib/legal/docs/terminos.ts` |
| Condiciones de contratación | `/legal/contratacion` | `src/lib/legal/docs/contratacion.ts` (catálogo leído de la base de datos) |
| Política de privacidad | `/legal/privacidad` | `src/lib/legal/docs/privacidad.ts` |
| Política de cookies | `/legal/cookies` | `src/lib/legal/docs/cookies.ts` |
| Normas de contenido | `/legal/contenido` | `src/lib/legal/docs/contenido.ts` |

- Datos del titular: un solo lugar, `src/lib/legal/company.ts`. Solo contiene datos confirmados. Las páginas públicas
  no muestran campos vacíos, textos provisionales ni referencias a datos pendientes: lo que falta se sigue aquí y en
  `docs/LEGAL_CHECKLIST.md` como revisión interna.
- Versión registrada al aceptar: `LEGAL_VERSION = "2026-12-18-borrador"` (`src/lib/auth/config.ts`).
- Página: `src/app/legal/[doc]/page.tsx`, con índice y anclas, y tablas que en móvil se muestran como fichas.

## 2. Fuente: textos de Rolkyn (consultados el 18-12-2026)

Rolkyn publica **solo tres** documentos legales: `rolkyn.com/privacidad` (10-09-2026), `rolkyn.com/terminos`
(14-09-2026) y `rolkyn.com/cookies` (10-09-2026).

- No existen aviso legal ni condiciones de contratación propias. `/aviso-legal`, `/legal`, `/condiciones`,
  `/contratacion`, `/reembolsos` y `/desistimiento` devuelven 404, y el sitio solo enlaza esas tres páginas.

### Datos corporativos usados

| Dato | Valor en Kascai | Fuente |
| --- | --- | --- |
| Denominación | GAMINGDO, S.L. | Los tres textos de Rolkyn |
| Domicilio | Calle Rosa Leveroni 10, Planta Baja, Sant Just Desvern (Barcelona), España | Los tres textos |
| Código postal | 08960 (Rolkyn publicaba la errata «608960») | Confirmado por el titular (18-12-2026) |
| NIF | B16937187 (dígito de control válido) | Confirmado por el titular (18-12-2026); Rolkyn no lo publica |
| Registro | **No se publica por ahora** (decisión del titular, 18-12-2026). Rolkyn indica «Registro Mercantil de Barcelona»; tomo, folio, hoja e inscripción quedan en revisión interna | Privacidad y cookies de Rolkyn |
| Correo | `help@kascai.com`, el buzón que ya usan los correos de Kascai como dirección de respuesta (`src/lib/email/config.ts`). No se usa `contacto@rolkyn.com` | Repositorio de Kascai |
| Delegado de protección de datos | No se menciona en los textos públicos; queda en revisión interna si se designa | — |

## 3. Cambios principales respecto a Rolkyn

**Qué se ha eliminado o corregido**

| Rolkyn | Kascai |
| --- | --- |
| Roles (amistad, mentor…), plan Excellence, App Store y Google Play, mensajes espontáneos, periodos trimestrales y anuales, 60/90 min de audio | Se elimina: no existe en Kascai. Se describen los planes reales: Basic y Premium mensuales, con horas de conversación, fotos, notas de voz y vídeos, y la prueba de 30 min |
| «Al registrarte, aceptas recibir comunicaciones comerciales» | Se elimina. Kascai no envía publicidad y solo manda correos sobre la cuenta |
| Licencia sobre tu contenido «perpetua, irrevocable, sublicenciable» y para «promocionar» | Solo el permiso necesario para prestar el servicio, sin publicidad |
| Responsabilidad limitada a 100 € o 6 meses; «tu único remedio es dejar de usarlos» | Se elimina (posible cláusula abusiva con consumidores). Se aplica la responsabilidad legal y no se excluyen el dolo ni la culpa grave |
| Cambios de términos aceptados «por uso continuado»; cierre «por cualquier motivo, sin aviso» | Aviso previo y posibilidad de cancelar. Suspensión solo por incumplimiento, con información del motivo y posibilidad de respuesta |
| «Al contratar, prestas ese consentimiento» al desistimiento (implícito) | Casilla expresa, sin marcar por defecto, que el servidor exige y registra |
| Pierdes el desistimiento en todas las compras | Suscripción: puedes desistir pagando la parte proporcional (art. 108 TRLGDCU). Créditos: pérdida del desistimiento con consentimiento expreso (art. 103.m) |
| «Al continuar navegando aceptas las cookies»; analítica y píxeles | Inventario real: solo cookies técnicas, por eso no hay banner. Sin analítica |
| Los proveedores de IA «no conservan tus mensajes ni los usan para entrenar»; datos «en la UE»; cifrado en reposo | Lo que **publica Venice**, atribuido a Venice y no verificable por Kascai. Venice y Resend están en EE. UU. Se dice expresamente que **no** hay cifrado de extremo a extremo |
| Borrado de cuenta «en un plazo máximo de 30 días» | El proceso real: cancelación inmediata, borrado de archivos y datos, comprobación final. También se indica lo que se conserva sin vínculo personal |
| Copyright con procedimiento DMCA (EE. UU.) | Se elimina |
| Plataforma europea de resolución de litigios en línea | Se elimina: la Comisión la cerró en 2025 |

**Qué se ha añadido**

- Aviso de que la pareja es una IA, en los términos, la privacidad y el aviso legal.
- Línea 024 de atención a la conducta suicida.
- Datos sensibles (art. 9 RGPD) en conversaciones íntimas.
- Memoria automática, igual en todos los planes y aún no editable.
- Moderación automática, con revisión humana a petición.
- Procedencia de las imágenes (hash).
- Bajada de plan con elección de parejas.
- Estado tras cancelar: conservas tus parejas y conversas con una usando créditos.
- Créditos que no caducan y reservas que solo se cobran si se entrega el contenido.
- Formulario modelo de desistimiento.
- Normas de contenido propias para adultos.

## 4. Integración en la aplicación

| Lugar | Enlaces y consentimientos |
| --- | --- |
| Pie de la portada | Los 6 documentos (se añade el Aviso legal) |
| `/verificar-edad` | Normas de contenido, términos y privacidad (sin cambios) |
| `/acceder` | Casilla obligatoria: términos, privacidad y normas. Se registra `terms`, `privacy` y `adult_policy` con la versión (sin cambios en la autenticación) |
| `/cuenta` | Nueva sección «Información legal» con los 6 documentos |
| `/planes` (suscripción) | Casilla obligatoria, sin marcar, **antes** de los botones: aceptación de las condiciones e inicio inmediato. Botones de pago desactivados hasta marcarla |
| `/planes` (créditos) | Casilla obligatoria, sin marcar: aceptación y pérdida del desistimiento |
| `POST /api/billing/checkout` | Sin `accept: true` responde 400 y no crea cliente ni sesión de Stripe. Registra `contract` o `credits` en `legal_acceptances` (con la sesión del usuario) y guarda `legal_version` y `consent_at` en los metadatos del pago en Stripe |
| Correos (pie) | Privacidad, Términos, Contratación y Aviso legal, y la línea del titular |

**Consentimientos opcionales:** no se ha añadido ninguno obligatorio que deba ser opcional. No hay casilla de marketing
porque no hay marketing, y no hay banner de cookies porque solo hay cookies técnicas.

## 5. Carencias detectadas

**Legales**

1. Los datos de inscripción registral no se publican por ahora (decisión del titular). El art. 10 LSSI-CE pide los datos
   de inscripción en el Registro Mercantil: conviene añadirlos tras la revisión interna. No bloquea el desarrollo.
2. **Datos de categoría especial (art. 9 RGPD).** La privacidad se basa en el consentimiento explícito, pero el registro
   lo recoge dentro de la casilla general de términos y privacidad. Un profesional debe decidir si hace falta una casilla
   separada y explícita. No se ha cambiado porque implica modificar el registro, que es parte del sistema de
   autenticación.
3. Probablemente hace falta una **evaluación de impacto (EIPD)** y valorar la designación de un **DPO**: hay tratamiento a
   gran escala de datos íntimos.
4. Hay que firmar o verificar los **contratos de encargado** (art. 28) y las **garantías de transferencia** (DPF o
   cláusulas contractuales tipo) con Venice, Resend, Vercel, Supabase y Stripe.
5. La comprobación de edad es una **autodeclaración** (bloqueo B-7). No es una verificación efectiva.
6. Falta el texto formal del art. 50 del Reglamento de IA, aunque los avisos de «personaje ficticio generado por IA»
   ya existen.
7. **Desistimiento de créditos:** que la pérdida empiece al abonarse el saldo, y no al consumirlo, es discutible. Una
   alternativa más favorable sería permitir el desistimiento de los créditos no usados.

**Técnicas**

1. **La purga de parejas retiradas en una bajada no está programada.** `/api/partners/purge-retired` no tiene ninguna
   tarea programada en Vercel ni en pg_cron. El texto dice «tras un margen de al menos 7 días», pero sin esa tarea el
   borrado no llega a ocurrir. Hoy no hay ninguna pareja pendiente.
2. Correos de confirmación de compra (LSSI art. 28): existen, pero en Producción dependen de activar los correos
   (`EMAIL_NOTIFICATIONS`).
3. Facturas: Stripe no tiene configurados impuestos ni datos fiscales del emisor (`docs/PAYMENTS.md`).
4. **Reembolsos por desistimiento:** no hay automatismo; se harán a mano desde Stripe. Además, `charge.refunded` no
   retira créditos.
5. No hay exportación de datos en la app (portabilidad). Se atenderá por correo.
6. La memoria no se puede consultar ni editar (D2).
7. `profiles.is_banned` existe, pero no se aplica: la suspensión de cuentas sería manual.
8. Venice no lista en su catálogo público el modelo de conversación `gemma-4-uncensored`, así que no he podido confirmar
   su nivel de privacidad. La política no afirma nada sobre él; queda en revisión interna.

## 6. Puntos que requieren tu confirmación o revisión profesional

- [x] NIF y código postal (confirmados el 18-12-2026).
- [ ] Tomo, folio, hoja e inscripción de GAMINGDO, S.L. (revisión interna; no se publican por ahora y no bloquea el desarrollo).
- [ ] Que `help@kascai.com` es el buzón de soporte y de privacidad.
- [ ] Si se designa un DPO.
- [ ] Garantías de transferencia por proveedor.
- [ ] Plazo de rotación de las copias de seguridad de Supabase.
- [ ] Nivel de privacidad del modelo de conversación.
- [ ] Casilla separada para datos sensibles en el registro (requiere cambiar `/acceder`: necesito tu autorización).
- [ ] Criterio de desistimiento de los créditos (al abonarse o al consumirse).
- [ ] Plazo de conservación de los pagos: el texto dice «hasta 6 años» con carácter general.
- [ ] Compromisos comerciales de preaviso: cambios de precio, de prestaciones y de términos («con antelación razonable»).
- [ ] La redacción completa de los seis textos, por un abogado.

## 7. Pruebas

- `tests/unit/legal.test.ts` (9 pruebas):
  - el catálogo real coincide con contratación;
  - no hay referencias a Rolkyn;
  - no hay NIF inventado;
  - no hay datos registrales, campos vacíos, textos provisionales ni referencias a pendientes en ningún documento;
  - el inventario de cookies coincide con el código;
  - los enlaces y las anclas existen;
  - los consentimientos son válidos según la migración 0007.
- `tests/unit/email.test.ts`: pie legal completo en los correos.
- `tests/e2e/legal-e2e.js` (simulado):
  - 6 páginas a 320 px, en iPhone y en escritorio;
  - sin desbordamiento y letra de al menos 15 px;
  - índice y tablas o fichas;
  - enlaces de portada, edad, acceso y planes;
  - sección legal en la cuenta;
  - casillas y botones de pago;
  - el servidor rechaza el pago sin aceptación;
  - metadatos de Stripe;
  - registro de las aceptaciones.
- Las pruebas con Supabase y Stripe TEST reales (`stripe-e2e.js` y `account-deletion-e2e.js`) se han adaptado
  (`accept: true` y la casilla), pero **no se han ejecutado**.
