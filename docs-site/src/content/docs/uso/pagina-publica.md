---
title: Página pública y QR
description: La página para comensales de cada restaurante, cómo encenderla y qué cuenta su código QR.
---

Cada restaurante tiene una página para comensales en `/r/<identificador>`: nombre, dirección, horario de atención, teléfono y correo. Está en español, es de solo lectura (no se puede reservar) y no pide iniciar sesión. Los [eventos](../eventos/) no aparecen en ella.

![Página pública en un teléfono](../../../assets/screenshots/pagina-publica.png)

## Encenderla

**La página nace apagada.** El [administrador](../../roles/administrador/) la enciende en [Configuración](../configuracion/) → Información → **Página pública**.

- El interruptor **Página visible para cualquiera** se guarda al usarlo, sin confirmación. Apagada, la dirección responde como si no existiera. Cada cambio queda en Seguimiento.
- Dirección, teléfono y correo son opcionales y se guardan aparte con **Guardar**.
- El horario es el **de atención** (no el de reservas, y sin las excepciones por fecha). Si no hay ningún día definido, no se muestra; los días sin definir aparecen como "Por confirmar".

La página de un restaurante suspendido o eliminado no existe.

## El código QR

El QR del restaurante se descarga en [Métricas → Métricas QR](../metricas/#métricas-qr) y lleva a `/r/<identificador>?src=qr`. Antes de imprimirlo, encienda la página y lea [qué direcciones admite](../../instalacion/#app_url-y-los-códigos-qr): **un código impreso conserva la dirección con la que se hizo**.

## Qué cuenta como escaneo

Cada carga de la página con la marca del QR suma uno al contador de esa fecha y hora. Cada nuevo escaneo cuenta, aunque sea de la misma persona. Recargar la página no es un escaneo nuevo: una vez mostrada, la página quita la marca de la dirección. Solo se guardan fecha, hora y número: ni IP, ni cookies, ni identificador del visitante. No se cuentan las visitas sin la marca, los robots ni las vistas previas (por ejemplo, la de WhatsApp), ni nada mientras la página está apagada.
