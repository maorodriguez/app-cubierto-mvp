---
title: Eventos
description: Calendario de eventos del restaurante.
---

**Eventos** es el calendario de eventos del restaurante. Es solo del [administrador](../../roles/administrador/); el host no ve los eventos en ninguna parte.

Los eventos son información para el equipo: **no cambian** la disponibilidad, las reservas ni los límites, y no aparecen en la [página pública](../pagina-publica/). Para cerrar o limitar un día, use [Configuración](../configuracion/).

![Calendario de eventos con los próximos y los del día elegido](../../../assets/screenshots/eventos.png)

## La pantalla

- **Calendario** del mes (semanas de lunes a domingo): un punto marca los días con eventos. Al elegir un día se listan sus eventos, ordenados por hora de inicio.
- **Próximos:** hasta 10 eventos activos, desde los de hoy que no han terminado.
- **Buscar** por nombre en todas las fechas (25 por página): primero de hoy en adelante y luego los pasados.
- **Filtro:** Todos, Activos o Inactivos.

Los cambios hechos en otro dispositivo aparecen al navegar o recargar la página.

## Crear y editar

| Campo | Regla |
| --- | --- |
| Nombre | Obligatorio, hasta 100 caracteres |
| Fecha | Obligatoria, no pasada y máximo 730 días adelante. Al editar, se puede conservar la que ya tenía |
| Hora de inicio y de fin | Obligatorias, inicio antes del fin. Un evento no cruza la medianoche |
| Capacidad (personas) | Opcional, de 1 a 5000. No limita las reservas |
| Valor | Opcional, texto libre de hasta 60 caracteres |
| Descripción | Opcional, hasta 1000 caracteres |
| Activo | Marcado al crear |

- No se admiten dos eventos con el mismo nombre, fecha y hora de inicio.
- Si alguien cambió el evento mientras usted lo editaba, no se guarda nada y la pantalla lo avisa.
- Los eventos **no se borran**, se desactivan: siguen en el calendario y en la búsqueda con la marca "Inactivo", pero no salen en "Próximos".
