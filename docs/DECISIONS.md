# Decisiones

| Fecha | Decisión | Motivo |
| --- | --- | --- |
| 2026-12-03 | De ECC se incorporan solo `verification-loop`, `tdd-workflow`, `security-review` y `eval-harness` (copias sin scripts) | Valor directo; sin hooks ni procesos en segundo plano. `continuous-learning-v2` descartada por ejecutar scripts en cada herramienta; `backend/frontend-patterns` por genéricas; `multi-workflow` no existe en la versión 2.2.3 |
| 2026-12-03 | Skills de Kascai consolidadas en 4 (`kascai-launch`, `-architecture`, `-business`, `-trust`) y agentes en 4 | Evitar duplicidades y consumo de contexto (permitido por el documento) |
| 2026-12-03 | Toda la lógica de dinero y prestaciones en funciones SQL `security definer` ejecutables solo por `service_role` | Atomicidad, bloqueo por usuario (`FOR UPDATE`), idempotencia; el navegador no puede manipular saldos |
| 2026-12-03 | Reserva → confirmación → liberación para cada generación | No cobrar lo no entregado; devolver automáticamente si falla |
| 2026-12-03 | Prueba gratuita por cuenta en `trial_state` (no por pareja ni dispositivo) | Requisito: no reiniciar al crear otra pareja o cambiar de dispositivo |
| 2026-12-03 | Planes y packs se crean inactivos; vídeos de 10/15 s inactivos | Precios pendientes de aprobación; el proveedor actual genera 5 s |
| 2026-12-03 | El perfil deja de ser editable desde el navegador; la edad se registra con `record_age_verification` | Impedir autodesbloqueo de baneos o de la verificación de edad |
| 2026-12-03 | Pruebas de base de datos sobre PostgreSQL 16 local con una imitación mínima de Supabase | Verificación real sin servicios externos ni coste; no sustituye la validación en Supabase real |
| 2026-12-03 | Aprobado provisionalmente por el usuario: audios largos 2 créditos, 5 retratos, 50 mensajes de prueba, «Eliminar pareja», sin modo sin cuenta cuando funcione el acceso, límites de chat según costes reales | Decisiones D-C1, D-C2, D-C3, D-P3, D-P4 |
| 2026-12-03 | Acceso 100 % en servidor (rutas propias + `@supabase/ssr`), cookies de sesión `httpOnly`, sin usuarios anónimos | Tokens fuera del alcance de JavaScript; límites y mensajes controlados; sin enumeración de cuentas |
| 2026-12-03 | Google se activa con `AUTH_GOOGLE_ENABLED=true` y Apple con `AUTH_APPLE_ENABLED=true` solo tras verificar su configuración | No mostrar como funcional un proveedor no verificado |
| 2026-12-03 | Límite de intentos propio en memoria además de los de Supabase | Defensa adicional; los límites efectivos entre instancias son los de Supabase |
| 2026-12-03 | Landing: «Prueba gratuita / Basic / Premium» + Kascai Credits, con «precios provisionales» | Coherencia con el modelo y sin publicidad engañosa |
| 2026-12-09 | Stripe en modo TEST; claves y eventos LIVE rechazados en el código | Requisito del usuario: nunca pagos reales |
| 2026-12-09 | Precios de Stripe generados desde la base de datos (lookup_key) y comprobados al vender | Una sola fuente de precios; no se inventan importes |
| 2026-12-09 | Planes y packs activados en el proyecto Supabase de pruebas (precios sin cambios: los de la especificación) | Ya existe pasarela (TEST); siguen siendo provisionales |
| 2026-12-09 | Cambio de plan con prorrateo estándar de Stripe; cancelación al final del periodo | Opción más segura sin regla comercial definida |
| 2026-12-09 | Reembolsos: se marca el pago, no se retiran créditos | Regla no definida: pendiente de decisión del usuario |
| 2026-12-12 | Notas de voz de la pareja: primero la cuota de Premium (30 al mes) y, después, créditos (1 normal, 2 larga), solo con autorización única del usuario, revocable en Cuenta y sin confirmar cada nota. Sin cuota ni créditos: respuesta escrita y aviso discreto de Kascai, nunca de la pareja. Si el audio falla, no se cobra | Decisión del usuario (bloque C) |
| 2026-12-12 | Las notas de voz del usuario (Whisper) cuentan como un mensaje de texto; la cuota se comprueba antes de transcribir | Decisión del usuario (bloque C) |
| 2026-12-13 | Lanzamiento sin proveedor externo de verificación de edad: autodeclaración (fecha de nacimiento + «tengo 18 años o más») y normas de contenido en la puerta de edad; bloqueo persistente de menores. No se presenta como verificación efectiva | Decisión del usuario; riesgo legal a valorar (L-1) |
| 2026-12-13 | Términos de uso, privacidad y normas de contenido se aceptan una sola vez, al crear la cuenta en `/acceder` (versión registrada); la puerta de edad solo enlaza | Recomendación (a) del plan UX, fase 1 autorizada |
| 2026-12-13 | (e) La insignia del plan Basic es «Popular» en todas las pantallas; nunca «Recomendado» ni «Más elegido» | Decisión del usuario (fase 2 UX) |
| 2026-12-13 | (f) Mensajes de prueba restantes: en el chat solo desde el 80 % (40 de 50), siempre en `/planes` con prueba activa; datos del servidor (`trial_state` + `app_settings`); sin ventanas emergentes. Al agotarse: panel «Has terminado tu prueba gratuita» con un único CTA a planes, sin ofrecer créditos; la conversación y la pareja se conservan | Decisión del usuario (fase 2 UX) |
| 2026-12-13 | (g) Una sola fuente para planes, precios, límites y prestaciones: el catálogo de la base de datos (`plans`, `credit_packs`, `content_prices`, `app_settings`) con los textos generados en `src/lib/kascai/offer.ts`; landing (ISR, 1 h; 1 min si falla) y FAQ lo leen en servidor, `/planes` por la API. Sin catálogo: texto genérico, nunca precios escritos a mano | Decisión del usuario (fase 2 UX) |
| 2026-12-13 | (k) Correo de soporte configurable (`NEXT_PUBLIC_SUPPORT_EMAIL`); si no hay una dirección válida no se muestra. No se inventa ninguna; antes del lanzamiento debe existir una real y operativa | Decisión del usuario (fase 2 UX) |
| 2026-12-13 | (h) En el chat se cambia de pareja tocando el nombre o el retrato (con ⌄); desaparece el corazón. El retrato ampliado se abre desde el panel de información o desde la cabecera de la conversación | Decisión aprobada (fase 3 UX) |
| 2026-12-13 | (i) Sin estado bajo el nombre en móvil; «IA · disponible» (o «escribiendo…») en tablet y escritorio. Sin punto verde de «en línea». La transparencia sobre IA queda en la conversación («Personaje ficticio generado por IA») y en el panel de información | Decisión aprobada (fase 3 UX); transparencia L-5 |
| 2026-12-13 | Chat: un solo aviso visible (error > pago > oferta de voz > contador de prueba), con «N avisos más»; el siguiente aparece al cerrar el visible | Fase 3 UX (UX-018) |
| 2026-12-13 | Voz: sin botón ni muestras en el onboarding; sección «Voz» por pareja con muestras pregrabadas (bloque V, pendiente de aprobación técnica) | Decisión del usuario |
| 2026-12-13 | Correos transaccionales obligatorios antes de producción, disparados solo por eventos confirmados (webhook idempotente); sin campañas ni reactivación (bloque E, pendiente de aprobación técnica) | Decisión del usuario |
