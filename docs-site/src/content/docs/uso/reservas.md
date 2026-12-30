---
title: Reservas
description: Indicadores, vistas del día, crear y gestionar reservas, deshacer.
---

**Reservas** es la pantalla de trabajo en sala. La pueden usar los dos roles del restaurante.

## Indicadores

- **Ahora** (según el plano, no cambia al mirar otra fecha): personas sentadas sobre la capacidad total y walk-ins activos.
- **Del día** (de la fecha elegida): reservas próximas, sentadas y canceladas.

El botón **+** crea una reserva o, solo en el día de hoy, un walk-in.

## Tres vistas

### Mapa

El plano por zonas y, al lado, el panel del día con las pestañas **Próximas**, **Sentadas** y **Finalizadas** (esta incluye las canceladas). El panel se puede plegar.

![Vista de mapa](../../../assets/screenshots/reservas-mapa.png)

### Lista

Reservas y walk-ins agrupados por hora, con un resumen por zona. El menú **…** de cada fila tiene las acciones.

![Vista de lista](../../../assets/screenshots/reservas-lista.png)

### Cronología

Una fila por mesa y columnas de 30 minutos. Los cruces en una misma mesa quedan marcados como **conflicto**, y una línea indica la hora actual.

![Vista de cronología](../../../assets/screenshots/reservas-cronologia.png)

En las tres vistas se cambia de fecha y se filtra por texto (nombre, teléfono, notas, mesa, zona o VIP), tipo y zona; en Lista y Cronología, también por estado. Los filtros se pierden al recargar.

## Estados

`Próxima` → `Sentada` → `Finalizada`, o `Próxima` → `Cancelada`.

## Crear una reserva

**Reserva +** abre el formulario: nombre, indicativo y teléfono del cliente, correo (opcional), fecha, hora, personas, mesa, origen (teléfono, Instagram, web, Google, Meta Ads o restaurante) y notas (opcional, hasta 500 caracteres).

![Formulario de nueva reserva](../../../assets/screenshots/reserva-formulario.png)

El cliente se identifica por indicativo y teléfono. Si ya existe, se reutiliza sin cambiarle el nombre; solo se completa el correo si faltaba.

La reserva se rechaza si:

- la fecha u hora ya pasaron;
- el grupo supera la capacidad de la mesa;
- la mesa está ocupada por otra reserva dentro del tiempo de rotación, o bloqueada en ese horario;
- no cumple los [horarios, anticipación, excepciones o límites configurados](../configuracion/);
- el cliente está en la [lista negra](../clientes/).

## Editar, sentar y cancelar

- **Editar** (solo próximas): fecha, hora, personas, mesa, origen y notas. El cliente no se cambia desde aquí.
- **Sentar**: solo reservas de hoy y con la mesa libre y sin bloqueo.
- **Cancelar** (solo próximas): pide confirmación.
- **Liberar mesa**: la reserva sentada pasa a finalizada.
- **Encuesta** (sentadas y finalizadas): crea el [enlace de la encuesta](../encuestas/#crear-el-enlace). Los walk-ins (sin cita previa) no tienen encuesta.
- **Mover mesa**: pasa un grupo sentado a otra mesa libre, sin bloqueo y con capacidad, sin reiniciar su tiempo. Si es una reserva, se rechaza cuando en la mesa de destino se cruza con otra reserva dentro del tiempo de rotación.

## Deshacer

- Una reserva **sentada** vuelve a Próximas.
- Un **walk-in** sentado se **borra** (pide confirmación) y no queda en las métricas.
- Una liberación se puede deshacer durante **10 minutos**, si la mesa sigue libre y sin bloqueo.
