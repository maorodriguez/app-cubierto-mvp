---
title: Clientes
description: Base de clientes, VIP, lista negra, etiquetas, base de reservas y exportación.
---

El módulo **Clientes** es del [administrador](../../roles/administrador/). Tiene dos pestañas: **Base de datos** y **Base de reservas**.

## Base de datos

![Listado de clientes](../../../assets/screenshots/clientes.png)

- Tarjetas con el total de clientes, recurrentes (dos o más visitas), nuevos, VIP y lista negra.
- Búsqueda por nombre, teléfono o correo; filtros por VIP, lista negra, etiqueta, correo y cumpleaños del mes; orden por nombre, más reservas o última reserva.
- 25 clientes por página.
- **Crear cliente**: nombre, indicativo, teléfono, correo, cumpleaños (día y mes, sin año), notas, VIP y etiquetas. No se admite un teléfono repetido.

Los clientes también se crean solos al hacer una reserva.

## Detalle del cliente

Muestra datos, cifras (reservas, llegadas, última y próxima) e historial. Desde aquí se edita, se marca o quita **VIP**, se maneja la lista negra y las etiquetas.

![Detalle de un cliente](../../../assets/screenshots/cliente-detalle.png)

## Lista negra

A un cliente en la lista negra (con motivo opcional) **no se le pueden crear reservas nuevas** con ese indicativo y teléfono. Las reservas que ya tiene no cambian y los walk-ins no se ven afectados.

## Etiquetas

El botón **Etiquetas** permite crear, renombrar y eliminar etiquetas. Máximo 30 por restaurante y 10 por cliente, con nombres de hasta 30 caracteres.

## Base de reservas

Todas las reservas (sin walk-ins), de cualquier fecha y estado, con quién las creó. Se filtra por texto, rango de fechas, estado, zona, mesa, origen, número de personas y cumpleaños del mes.

![Base de reservas](../../../assets/screenshots/base-de-reservas.png)

## Exportar CSV

**Exportar CSV**, en las dos pestañas, descarga lo que muestran los filtros (todas las páginas, hasta 50 000 filas). El archivo usa punto y coma como separador y UTF-8, listo para una hoja de cálculo en español. A los textos que una hoja de cálculo podría tomar como fórmula se les antepone un apóstrofo.

Son datos personales: trate los archivos descargados con cuidado.
