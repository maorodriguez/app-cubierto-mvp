---
title: Configuración
description: Página pública, horarios, reglas de reserva, excepciones, límites, seguimiento y sesiones abiertas.
---

El módulo **Configuración** es del [administrador](../../roles/administrador/). Tiene tres pestañas. Los cambios no modifican las reservas ya hechas.

## Información

![Configuración, pestaña Información](../../../assets/screenshots/configuracion-informacion.png)

| Sección | Qué define |
| --- | --- |
| **Página pública** | Encender o apagar la [página para comensales](../pagina-publica/) y sus datos de contacto |
| **Horarios de atención** | Abierto, cerrado o sin definir para cada día. Un día sin definir no restringe nada |
| **Horarios de reservas** | Van dentro del de atención; si un día no tiene, se usa el de atención |
| **Rotación y anticipación** | Minutos que una reserva ocupa la mesa (15 a 480; 120 por defecto), anticipación mínima y máximo de días de antelación (1 a 365) |
| **Rotación por tamaño, zona o día** | Reglas que sustituyen la rotación general |
| **Horarios por zona** | Restringen las reservas de una zona a ciertos intervalos y días |
| **Excepciones por fecha** | Cierran una fecha o le dan otro horario; reemplazan el horario semanal de ese día y suspenden los horarios por zona |
| **Límites de disponibilidad** | Máximo de personas o de reservas por franja, por días o por fecha, opcionalmente por zona o tamaño de grupo. No cuentan walk-ins |

Los horarios no cruzan la medianoche.

**Un restaurante nuevo empieza con 60 minutos de anticipación mínima**: una reserva para dentro de menos de una hora se rechaza. Se cambia en **Rotación y anticipación**. Vale para los creados desde `/platform`, incluido el de demostración; el primer restaurante que se registra a partir de una base `app.db` existente no recibe ese mínimo.

Si alguien cambió una sección mientras usted la editaba, no se guarda nada: la pantalla lo avisa y muestra lo guardado.

## Seguimiento

Historial de cambios de horarios, reglas y del interruptor de la página pública (quién y cuándo) y de bloqueos de mesa. Los cambios de dirección, teléfono y correo de la página no aparecen ahí.

![Configuración, pestaña Seguimiento](../../../assets/screenshots/configuracion-seguimiento.png)

## Sesiones

Lista las sesiones abiertas del personal del restaurante (usuario, sistema, navegador, IP, último uso y apertura) y permite cerrar cualquiera menos la propia. Pulse **Actualizar** para recargar la lista. Un dispositivo cerrado queda fuera en su siguiente petición.

![Configuración, pestaña Sesiones](../../../assets/screenshots/configuracion-sesiones.png)
