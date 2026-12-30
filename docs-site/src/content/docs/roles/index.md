---
title: Roles y permisos
description: Quién puede hacer qué en Cubierto.
---

Hay dos roles dentro de cada restaurante, **Host** y **Administrador**, y un **super-administrador** de la plataforma con ingreso propio. No hay ingreso para comensales: la [página pública](../uso/pagina-publica/) y la [encuesta](../uso/encuestas/) se abren sin sesión.

| Permiso | Qué cubre | Host | Administrador |
| --- | --- | --- | --- |
| Cuenta propia | Idioma, apariencia y cambio de la propia contraseña | Sí | Sí |
| Sala | Reservas, walk-ins, mesas, notificaciones, crear enlaces de encuesta | Sí | Sí |
| Clientes | Base de clientes, base de reservas y sus CSV | No | Sí |
| Métricas | Cifras de reservas y su CSV, escaneos y código QR | No | Sí |
| Configuración | Página pública, horarios, reglas, seguimiento y sesiones | No | Sí |
| Extras | [Eventos](../uso/eventos/), Novedades y [Encuestas](../uso/encuestas/) (respuestas, métricas y CSV) | No | Sí |

El servidor comprueba el permiso en cada operación; la interfaz además oculta lo que no corresponde. Un cambio de rol se aplica en la siguiente petición, sin cerrar la sesión. Los roles son fijos: no se pueden crear ni configurar otros.

- [Host](host/)
- [Administrador](administrador/)
- [Super-administrador de la plataforma](super-administrador/)

En el código: `src/lib/permissions.ts` (roles del restaurante), `src/server/access.ts` (permiso de cada operación) y `src/server/platform-ops.ts` (plataforma).
