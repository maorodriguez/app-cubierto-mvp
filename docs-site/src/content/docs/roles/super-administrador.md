---
title: Super-administrador de la plataforma
description: Alta y gestión de restaurantes y de sus usuarios.
---

Quien administra la plataforma entra por `/platform/login`, con una sesión separada de la de los restaurantes. **No opera la sala** ni ve reservas o clientes. El primero se crea al arrancar el servidor (vea [Instalación](../../instalacion/#variables-de-entorno)).

![Ingreso de la plataforma](../../../assets/screenshots/plataforma-login.png)

## Restaurantes

![Lista de restaurantes](../../../assets/screenshots/plataforma-restaurantes.png)

- **Nuevo restaurante:** nombre, identificador (opcional; se deriva del nombre y no cambia después), zona horaria y primer administrador con su contraseña.
- Un restaurante nuevo empieza con [60 minutos de anticipación mínima](../../uso/configuracion/#información).
- **Editar** nombre y zona horaria.
- **Suspender** y **Reactivar:** mientras está suspendido, su personal no puede usarlo; no se borra nada.
- **Eliminar** (escribiendo el nombre exacto) y **Restaurar** desde "Eliminados".

### Datos de demostración

En una plataforma vacía aparece **Cargar datos de demostración**. Pide el correo y la contraseña (mínimo 8 caracteres) del administrador; no hay contraseña por defecto.

![Plataforma vacía con el botón de datos de demostración](../../../assets/screenshots/plataforma-demo.png)

Crea "Restaurante de demostración" con 8 clientes (apellido "Demo", correos `@example.com`, teléfonos ficticios) y 10 reservas entre hoy y los tres días siguientes. El botón solo aparece si **nunca** hubo un restaurante: los eliminados también cuentan. Si en `TENANTS_DIR` ya hay un archivo `restaurante-de-demostracion.db`, la carga se rechaza.

## Usuarios de un restaurante

![Usuarios de un restaurante](../../../assets/screenshots/plataforma-usuarios.png)

- Crear usuarios con rol **Host** o **Administrador** (contraseña de al menos 8 caracteres).
- Cambiar el rol.
- Cambiar la contraseña: cierra las sesiones de ese usuario.
- **Desactivar** y **Reactivar**.
- **Eliminar** y **Restaurar**.

No se puede desactivar, degradar ni eliminar al último administrador activo. Un correo solo puede pertenecer a un restaurante en toda la plataforma.

Eliminar es **lógico**: no se borran datos, y el identificador y los correos quedan reservados.

También puede elegir su propio idioma y apariencia. No hay recuperación de contraseña para el super-administrador.
