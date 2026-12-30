---
title: Mesas, walk-ins y bloqueos
description: El plano del restaurante, sentar sin reserva y sacar mesas de servicio.
---

## El plano

Las mesas se organizan en zonas. Cada restaurante nuevo empieza con un plano de ejemplo (Salón Principal, Segundo Piso y Terraza). **No hay un editor de plano** en la aplicación: cambiar mesas o zonas requiere una migración de base de datos.

Al tocar una mesa se abre su detalle, con las acciones según su estado. Al final aparecen las reservas canceladas de esa mesa para la fecha elegida.

![Detalle de una mesa ocupada](../../../assets/screenshots/mesa-detalle.png)

## Walk-ins

Un walk-in es un grupo sin reserva. Se sienta desde el detalle de una mesa libre o con **Walk-in +** (solo hoy): se indican las personas y una mesa libre, sin bloqueo y donde quepan.

![Sentar un walk-in](../../../assets/screenshots/walk-in.png)

## Bloquear mesas

El detalle de una mesa libre ofrece **Bloquear mesa**, con motivo opcional (hasta 200 caracteres).

- Sin rango, el bloqueo dura hasta que alguien pulse **Desbloquear mesa**.
- Con **Programar rango** se define desde y hasta cuándo (hasta 365 días adelante); al terminar, la mesa vuelve a estar disponible sola. Los bloqueos programados se pueden cancelar.
- Una mesa bloqueada no admite walk-ins ni grupos movidos, no se puede sentar en ella una reserva que ya tenía, y no se crean reservas que coincidan con el bloqueo. Las reservas que ya tenía se conservan.
- No se puede bloquear de inmediato una mesa ocupada.

El historial de bloqueos se ve en [Configuración → Seguimiento](../configuracion/#seguimiento).
