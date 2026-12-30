---
title: Primeros pasos
description: Ingreso, recuperación de contraseña, navegación, notificaciones, idioma y apariencia.
---

## Ingresar

El personal del restaurante entra en `/login` con su correo y contraseña. El super-administrador de la plataforma tiene su propio ingreso en `/platform/login`.

Las páginas de ingreso y recuperación están **siempre en inglés**; al entrar se aplica el idioma guardado en la cuenta. Las páginas para comensales ([página pública](../pagina-publica/) y [encuesta](../encuestas/)) están siempre en español.

![Pantalla de ingreso](../../../assets/screenshots/login.png)

- La sesión dura 12 horas.
- Tras 5 intentos fallidos para una cuenta desde una misma dirección IP (o 20 desde una IP) en 15 minutos, el ingreso se bloquea un rato.
- **Salir** cierra la sesión en **todos** los dispositivos de esa cuenta.

## Cambiar la contraseña

En el menú de perfil, **Cambiar contraseña** pide la contraseña actual y la nueva (mínimo 8 caracteres). Se cierra la sesión en los demás dispositivos; el que hizo el cambio sigue dentro. Una contraseña actual equivocada cuenta como un intento de ingreso fallido.

## Recuperar la contraseña

En `/login`, "Forgot your password?" envía un enlace a la cuenta activa del personal del restaurante. El enlace vale 1 hora y una sola vez, con un máximo de 3 solicitudes por correo cada hora. La respuesta es la misma exista o no el correo.

El correo solo llega si la instalación configuró `MAIL_DRIVER=http`; con el valor por defecto (`console`) queda en el registro del servidor. El super-administrador no tiene recuperación por correo, pero sí puede cambiar la contraseña de cualquier usuario de un restaurante.

## Navegación

El menú lateral (barra inferior en el teléfono) muestra solo los módulos que permite su [rol](../../roles/):

| Módulo | Contenido |
| --- | --- |
| **Reservas** | [Mapa, lista y cronología del día](../reservas/) |
| **Clientes** | [Base de clientes y base de reservas](../clientes/) (solo administrador) |
| **Eventos** | [Calendario de eventos](../eventos/) (solo administrador) |
| **Métricas** | [Cifras de reservas, walk-ins y escaneos del QR](../metricas/) (solo administrador) |
| **Encuestas** | [Respuestas de los comensales y sus métricas](../encuestas/) (solo administrador) |
| **Configuración** | [Página pública, horarios, reglas, seguimiento y sesiones](../configuracion/) (solo administrador) |
| **Novedades** | Avisos sobre funciones nuevas y mejoradas (solo administrador) |

En la parte superior están el nombre del restaurante, el indicador **en vivo** / **sin conexión**, la campana de notificaciones y el menú de perfil. El menú lateral tiene además pantalla completa y salir. En el teléfono, los módulos que no caben van en **Más**.

![Reservas en un teléfono](../../../assets/screenshots/host-movil.png)

## Notificaciones

Se crean al crear, actualizar o cancelar una reserva, y llegan en vivo. La lista es **compartida** por todo el restaurante (muestra hasta 200); el contador de no vistas es de cada persona. Puede buscar, borrar una o borrar todas: el borrado afecta a todo el equipo.

![Panel de notificaciones](../../../assets/screenshots/notificaciones.png)

## Idioma y apariencia

En el menú de perfil (y en **Más** en el teléfono) se elige:

- **Idioma:** Español o English.
- **Tema:** Clásico, Océano, Bosque o Atardecer.
- **Modo:** Sistema, Claro u Oscuro.

Se guarda en su cuenta y solo cambia para usted.

![Menú de perfil con idioma y apariencia](../../../assets/screenshots/perfil.png)

## Novedades

Disponible para el administrador. Agrupa los avisos en "Lo nuevo", "Lo mejorado" y "Otros servicios e integraciones" (hoy sin avisos).

![Módulo Novedades](../../../assets/screenshots/novedades.png)
