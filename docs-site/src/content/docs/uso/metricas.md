---
title: Métricas
description: Cifras de reservas, walk-ins y escaneos del QR por año o rango de fechas.
---

El módulo **Métricas** es del [administrador](../../roles/administrador/). Tiene dos pestañas, **Métricas de reservas** y **Métricas QR**; al cambiar de pestaña se conservan el año y el rango.

## Métricas de reservas

![Métricas de reservas](../../../assets/screenshots/metricas.png)

### Filtros

- **Año** y, opcionalmente, un rango **Desde / Hasta** dentro de ese año.
- **Segmento:** Reservas, Walk-in o General.
- **Unidad:** reservas o personas.
- **Estado:** totales, efectivas, canceladas, no llegaron o pendientes.

### Qué significa cada estado

- **Efectivas:** reservas sentadas o finalizadas, y todos los walk-ins.
- **Canceladas:** reservas canceladas.
- **No llegaron:** reservas que siguen como próximas con fecha anterior a hoy.
- **Pendientes:** próximas desde hoy.

### Contenido

Tarjetas de totales y efectivas, origen de las reservas, evolución (por mes, o por día si el rango es de 62 días o menos) y distribución por día de la semana.

**Exportar CSV** descarga las cifras agrupadas por fecha, tipo, estado y origen, sin datos personales.

## Métricas QR

![Pestaña Métricas QR](../../../assets/screenshots/metricas-qr.png)

Arriba está la tarjeta **Código QR** del restaurante: la vista previa y **Descargar**, que guarda `qr-<identificador>.png` (al menos 1000 px), listo para imprimir. Lleva a la [página pública](../pagina-publica/).

- Si la página pública está apagada, la tarjeta lo avisa; si además muestra un código, dice que no lleva a ninguna parte hasta que se encienda.
- Sin una [dirección pública válida](../../instalacion/#app_url-y-los-códigos-qr) no hay código ni descarga.

Debajo, los escaneos del periodo (año, rango y **Quitar filtros**): total, hora con más escaneos, evolución (por mes, o por día si el rango es de 62 días o menos), día de la semana y hora. Vea [qué cuenta como escaneo](../pagina-publica/#qué-cuenta-como-escaneo). No hay CSV de escaneos.
