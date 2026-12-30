---
title: Encuestas
description: Enlaces de encuesta por reserva, la página del comensal, seguimiento y métricas.
---

El personal crea un enlace por reserva y lo comparte a mano; el comensal califica su visita una vez y el [administrador](../../roles/administrador/) hace el seguimiento en **Encuestas**. La aplicación no envía nada.

## Crear el enlace

El botón **Encuesta** aparece en la tarjeta de la reserva (panel del Mapa y Cronología) y en el menú **…** de la Lista, solo en reservas **sentadas** o **finalizadas** (nunca en walk-ins). Lo pueden usar el [host](../../roles/host/) y el administrador.

![Diálogo de encuesta con el enlace recién creado y su QR](../../../assets/screenshots/encuesta-enlace.png)

- El enlace vale **7 días** y **una sola respuesta**.
- **Solo se muestra al crearlo**: copie el enlace en ese momento. Cada reserva tiene un enlace que funciona a la vez; **Crear otro enlace** pide confirmación y deja el anterior sin efecto. Una encuesta respondida no admite otro.
- El diálogo muestra además el QR de ese enlace, si la instalación tiene una [dirección pública válida](../../instalacion/#app_url-y-los-códigos-qr). Sin ella no hay QR, pero **Copiar enlace** funciona y el enlace usa la dirección con la que usted abrió la aplicación: si es interna, el comensal no podrá abrirlo.

## La página del comensal

Está en `/r/<identificador>/survey/<código>`, en español y sin iniciar sesión. Pide cuatro calificaciones de 1 a 5 (Comida, Ambiente, Experiencia y Servicio, todas obligatorias) y un comentario opcional de hasta 1000 caracteres, y avisa que el restaurante verá la respuesta junto con la reserva. Funciona aunque la [página pública](../pagina-publica/) esté apagada.

![Página de la encuesta en un teléfono](../../../assets/screenshots/encuesta-comensal.png)

Un enlace ya usado muestra "Ya respondiste esta encuesta" y uno vencido, "Este enlace venció". Si la reserva deja de estar sentada o finalizada (por ejemplo, al deshacer), el enlace sin responder deja de funcionar hasta que vuelva a estarlo.

## La lista

Solo el administrador: el host crea enlaces, pero **nunca ve las respuestas**.

![Lista de encuestas](../../../assets/screenshots/encuestas.png)

- 10 encuestas por página. Aparecen todas las respondidas, y las que esperan respuesta mientras su reserva siga sentada o finalizada.
- Periodo: últimos 7 (por defecto), 30 o 90 días, o un rango de hasta 366 días. Filtro por estado, búsqueda por nombre, teléfono o correo, y orden por fecha o calificación.
- **Calificación general** (todas las respuestas) y **Calificación promedio** (las del periodo).
- Estados de seguimiento: **Nuevo**, **En proceso**, **Hacer seguimiento** y **Respondida**; se cambian a mano.
- Si el servidor no responde al cambiar un filtro o de página, la lista se queda en pantalla con el aviso **No se pudo actualizar la lista** y el botón **Reintentar**. Si la lista se vuelve a cargar, el aviso se quita y los filtros vuelven a mostrar lo que hay en pantalla.
- Una tarjeta que deja de cumplir el filtro se queda en pantalla si tiene un comentario sin enviar, un aviso de que algo falló, o se le guardó o eliminó un comentario estando ya fuera del filtro, hasta cerrarla con **Cerrar** o cambiar los filtros. Una tarjeta con un aviso de que algo falló (o que aún se está guardando) se queda aunque cambies los filtros, hasta cerrarla o hasta que un cambio posterior en ella termine bien. Si la sesión terminó, la aplicación lleva al inicio de sesión en unos segundos y lo escrito se pierde. En los demás casos sale de la lista, como al cambiar el estado sin nada escrito.
- **Comentarios internos** de 1 a 500 caracteres (hasta 50 por encuesta), con autor y fecha. No se editan, sí se eliminan, y el comensal nunca los ve.
- **WhatsApp** abre `wa.me` con el número del cliente en otra pestaña; no envía ningún mensaje ni datos de la encuesta.

## Métricas de encuestas

La pestaña **Métricas** resume las encuestas respondidas.

![Métricas de encuestas](../../../assets/screenshots/encuestas-metricas.png)

- Sin rango, muestra el mes hasta hoy comparado con los mismos días del mes anterior; con un rango (hasta 366 días), lo compara con los días inmediatamente anteriores. Filtros por **Calificación** y **Tipo de ingreso** (con o sin comentarios). La "calificación" de una encuesta es el promedio redondeado de las cuatro.
- Cifras de calificación, ambiente, servicio y comida, encuestas contestadas y comentarios recibidos.
- Gráficas de origen (**Reserva** o **QR**, según cómo se abrió el enlace), promedio por día (por mes si el periodo pasa de 62 días), promedio por mes del año y palabras más repetidas en los comentarios.
- **Tasa de satisfacción**: cantidad y porcentaje de respuestas por calificación, de 5 a 1; en el centro, el porcentaje de 4 y 5. **Tasa de satisfacción por tipo de encuesta** muestra ese porcentaje de 4 y 5 por separado para **Reserva** y para **QR**; un tipo sin respuestas aparece como "N/A" si el otro tipo tiene respuestas, y si no hay ninguna respuesta en el periodo, el panel muestra **Sin resultados para este periodo**. Aquí el tipo es el origen, no el filtro **Tipo de ingreso**.
- **Foco de alerta comentarios**: reparte las encuestas con comentario en **Positivos** (calificación 4 o 5), **Neutros** (3) y **Negativos** (1 o 2). Decide la calificación, nunca el texto. Debajo aparecen los 5 comentarios positivos y los 5 negativos más recientes, con fecha y calificación; no hay lista de neutros.

**Exportar CSV** descarga una fila por respuesta filtrada: fechas, origen, calificaciones, comentario y estado, sin nombre, teléfono, correo ni comentarios internos. El comentario del comensal puede contener datos personales: trate el archivo con cuidado.
