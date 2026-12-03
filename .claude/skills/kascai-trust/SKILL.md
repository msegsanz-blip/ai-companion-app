---
name: kascai-trust
description: Autenticación, seguridad, privacidad, cumplimiento y despliegue de Kascai. Úsala al trabajar en registro/sesiones, RLS, almacenamiento privado, webhooks, textos legales, verificación de edad, Preview o producción.
---

# Confianza en Kascai

- **Auth**: Supabase Auth propio de Kascai (nunca Rolkyn). Correo con OTP de 6 dígitos sin contraseña, Google con
  OAuth propio, Apple preparado pero oculto hasta verificarlo con credenciales propias. Sesión en cookies
  (`@supabase/ssr`), comprobada en servidor; nunca confiar en ids enviados por el navegador.
- **Datos**: RLS en todas las tablas con datos de usuario; Storage privado por carpeta `<user_id>/`; URLs firmadas cortas.
  Dinero y prestaciones solo mediante funciones `security definer` con `auth.uid()`.
- **Edad**: obligatoria antes de `/crear`, `/chat` y APIs; ligada a la cuenta cuando exista sesión.
- **Logs**: nunca tokens, OTP, conversaciones ni contenido íntimo.
- **Legal**: textos como borradores pendientes de revisión profesional; registrar la versión aceptada; no
  inventar datos de empresa (campos `[PENDIENTE]`).
- **Despliegue**: rama `claude/kascai-launch` → Vercel Preview. Producción solo con autorización expresa.
  Migraciones no destructivas. Revisión con `security-review` antes de cerrar auth, pagos o archivos privados.
