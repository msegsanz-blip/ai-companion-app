---
name: kascai-business
description: Reglas de monetización de Kascai (prueba gratuita, Basic, Premium, Kascai Credits, desbloqueo de contenido, monedero, rentabilidad). Úsala al tocar precios, límites, consumo de créditos, prestaciones, desbloqueos o cálculos de coste.
---

# Negocio de Kascai

- Solo dos planes de pago: **Basic** y **Premium**. Nada de VIP/Gold. Todo precio, límite, pack y tarifa vive
  en la tabla de configuración (`billing_settings`), nunca en el código. Cambios comerciales: aprobación del usuario.
- Orden de consumo: prestación mensual del plan → créditos comprados (con confirmación del coste) → nada.
  Nunca saldo negativo, doble cobro ni cobro por contenido no entregado. Reserva al generar, confirma al entregar,
  libera si falla. Operaciones atómicas e idempotentes en la base de datos (funciones SQL), nunca en el navegador.
- Prueba gratuita por **cuenta** (no por dispositivo ni pareja): 1 foto visible + N difuminadas (configurable).
  Desbloquear muestra la imagen original exacta; la vista difuminada se genera en servidor; el original nunca
  llega al navegador sin derecho de acceso.
- Sin presión emocional ni manipulación para vender: lo comercial es interfaz de Kascai, nunca el personaje.
- Costes reales de Venice en `docs/UNIT_ECONOMICS.md`. No inventar costes de proveedores.
