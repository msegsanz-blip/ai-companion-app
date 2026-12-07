# Bloqueos externos y decisiones pendientes

## Bloqueos (necesitan una acción del usuario)
| ID | Bloqueo | Qué hace falta | Bloquea |
| --- | --- | --- | --- |
| B-1 | ~~Proyecto Supabase de Kascai~~ **Resuelto 2026-12-07**: proyecto `qqgsakmfmgzttwwoweog` (Frankfurt), migraciones 0001-0013 aplicadas, SMTP propio, código de 6 dígitos, `SUPABASE_SERVICE_ROLE_KEY` (Sensitive, solo Preview de `claude/kascai-diseno`) y `AUTH_GOOGLE_ENABLED` en Vercel | — |
| B-2 | Google OAuth: activado en Supabase (cliente propio) y en la Preview; la redirección de Supabase a Google es correcta. **Falta que una persona inicie sesión con Google en la Preview** para verificar la configuración de Google Cloud | Probar «Continuar con Google» en la Preview | AUTH-10 |
| B-3 | Apple Sign in | Cuenta Apple Developer Program (99 $/año), Services ID, clave `.p8`, Team ID, Key ID | AUTH-11 |
| B-4 | Correo transaccional | SMTP propio (p. ej. Resend) con dominio verificado | EMAIL-1, OTP para usuarios reales |
| B-5 | Pasarela de pagos | Elegir proveedor que admita expresamente la actividad; cuenta sandbox | SUB-2, PAY-2 (real) |
| B-6 | Datos empresariales | Razón social, NIF, domicilio, contacto, DPO si aplica | LEG-1/2, facturación |
| B-7 | Verificación de edad certificada | Elegir proveedor (contratación) | AGE-1 |
| B-8 | Dominio comercial | Dominio y DNS | Producción, correo |

Al resolver B-1, añade también en Vercel (Preview): `AUTH_GOOGLE_ENABLED=true` solo cuando Google esté configurado y
probado. Supabase → Authentication → URL Configuration: Site URL de la Preview y Redirect URL `<preview>/auth/callback`.

| B-10 | Prueba automática sobre la Preview desplegada | El sistema de permisos bloqueó crear un permiso temporal de Vercel para saltar la protección de la Preview. Alternativas: prueba manual del usuario o autorización expresa | Validación de la Preview desplegada |

## Decisiones comerciales (aprobadas provisionalmente el 2026-12-03; ver DECISIONS.md)
| ID | Decisión | Propuesta |
| --- | --- | --- |
| D-C1 | Coste de la nota de voz | 1 crédito hasta ~600 caracteres; 2 créditos por encima (ver `UNIT_ECONOMICS.md`) |
| D-C2 | Retratos gratuitos al crear la pareja | Máximo 5 |
| D-C3 | Mensajes de la prueba gratuita | 50 (valor configurado, ya mostrado en la landing anterior) |
| D-C4 | Uso razonable del chat en Basic/Premium | Medir antes de fijar; propuesta inicial 300 mensajes/día |
| D-P3 | «Crear otra pareja en su lugar» frente a «una sola pareja» | Sustituir por «Eliminar pareja» con confirmación |
| D-P4 | Modo sin cuenta | Desactivarlo al tener registro; usarlo solo para importar |
