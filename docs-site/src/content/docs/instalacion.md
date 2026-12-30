---
title: Instalación
description: Requisitos, variables de entorno, migraciones, compilación y arranque.
---

## Requisitos

- Node.js 24 o superior.
- pnpm 12.31.0 (fijado en `packageManager` de `package.json`).

## Instalar

Desde la raíz del repositorio:

```bash
pnpm install
```

## Desarrollo

```bash
pnpm dev   # http://localhost:3000
```

`pnpm dev` usa `NODE_ENV=development`: `SESSION_SECRET` puede quedar vacío y el super-administrador inicial es `platform@example.com` con contraseña `platform1234`. Esos valores **solo** sirven en desarrollo. Si quiere cambiar la configuración, copie `.env.example` a `.env`: `pnpm dev` lo lee.

## Variables de entorno

La plantilla es `.env.example`, en la raíz del repositorio.

Se considera **producción** cualquier `NODE_ENV` distinto de `development` o `test`, incluido no definirlo.

| Variable | Para qué sirve | Valor por defecto |
| --- | --- | --- |
| `SESSION_SECRET` | Firma las sesiones. Mínimo 32 caracteres. Obligatoria en producción. Para rotar: `"nuevo,viejo"` | ninguno en producción |
| `TRUST_PROXY` | `0` sin proxy delante; `1` con exactamente un proxy de confianza. Obligatoria en producción | ninguno en producción |
| `PLATFORM_ADMIN_EMAIL`, `PLATFORM_ADMIN_PASSWORD` | Super-administrador inicial. Obligatorias en producción para crearlo. Contraseña de 8 a 500 caracteres, nunca `platform1234` | solo en desarrollo |
| `DATABASE_PATH` | Base del primer restaurante; las demás rutas se calculan a partir de ella | `./data/app.db` |
| `PLATFORM_DB_PATH` | Base de la plataforma | `platform.db` junto a `DATABASE_PATH` |
| `TENANTS_DIR` | Carpeta de las bases de restaurantes nuevos | `tenants/` junto a `DATABASE_PATH` |
| `DEFAULT_TENANT_NAME` | Nombre del primer restaurante al registrar una base ya existente | `Restaurante` |
| `TIMEZONE` | Zona horaria (IANA) de los restaurantes nuevos | `America/Bogota` |
| `PORT` | Puerto del servidor compilado | `3000` |
| `HOST` | Dirección en la que escucha el servidor compilado, por ejemplo `127.0.0.1` | todas las interfaces |
| `APP_URL` | Dirección pública, usada en los enlaces de los correos y en los códigos QR (vea [abajo](#app_url-y-los-códigos-qr)) | `http://localhost:3000` en desarrollo |
| `MAIL_DRIVER` | `console` (solo registra el correo en el log; **nadie lo recibe**) o `http` | `console` |
| `MAIL_HTTP_URL`, `MAIL_HTTP_TOKEN`, `MAIL_FROM` | Requeridas con `MAIL_DRIVER=http`, además de `APP_URL` en producción | — |

No guarde secretos reales en el repositorio: `.env` está en `.gitignore`.

### `TRUST_PROXY` y proxy inverso

El bloqueo de ingresos fallidos cuenta por dirección IP del cliente, así que este valor debe describir la instalación real:

- **`0`:** no hay proxy; se usa la dirección de la conexión. Detrás de un proxy, todos los clientes compartirían la del proxy y cualquiera podría bloquear todos los ingresos con 20 intentos fallidos en 15 minutos.
- **`1`:** hay **exactamente un** proxy de confianza. La aplicación toma la última entrada de `X-Forwarded-For`, que debe añadir el proxy; en nginx: `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`. Con dos o más saltos, todos los clientes quedarían contados con la dirección de un proxy.

Con `1`, el puerto de la aplicación debe ser accesible **solo a través del proxy** (`HOST=127.0.0.1` si el proxy está en la misma máquina; en Docker, `-p 127.0.0.1:3000:3000`). Si se puede llegar directamente, un cliente puede falsificar la cabecera y saltarse el límite por IP.

### Límites de las páginas para comensales

La [página pública](../uso/pagina-publica/) y la [encuesta](../uso/encuestas/) no piden sesión y tienen un límite por dirección IP del cliente:

- **120 cargas por minuto**, contando juntas la página pública y la de la encuesta.
- **60 envíos de respuestas de encuesta cada 15 minutos.**

Pasado el límite, la petición recibe `429` y el comensal ve un aviso para intentarlo más tarde. Los comensales conectados al Wi-Fi de un restaurante comparten dirección. Con `TRUST_PROXY=0` detrás de un proxy, **todos** los comensales de todos los restaurantes compartirían un mismo límite.

### `APP_URL` y los códigos QR

Los códigos QR (el [del restaurante](../uso/pagina-publica/#el-código-qr) y el de cada [encuesta](../uso/encuestas/)) solo se crean si `APP_URL` es una dirección pública:

- Empieza por `https://` y contiene **solo** un nombre de equipo (se admite la barra final): sin usuario, puerto (tampoco `:443`), ruta, `?` ni `#`.
- El nombre lleva al menos un punto y no es local ni de red privada: se rechazan `localhost`, las direcciones IP, los nombres terminados en `.local`, `.lan`, `.internal`, `.home`, `.test`, `.example` o `.ts.net`, y otros similares (la lista está en `src/server/public-address.ts`).

Si no cumple, no hay QR ni descarga; el enlace de encuesta se puede copiar igual. La aplicación no comprueba que el nombre resuelva: revíselo antes de imprimir.

**Un código impreso conserva la dirección con la que se hizo.** Si cambia de dominio, solo seguirá funcionando mientras la dirección anterior llegue a la aplicación. Elija el dominio definitivo antes de imprimir.

## Migraciones

No hay un comando aparte: **las migraciones se aplican solas al arrancar el servidor**, antes de atender peticiones. Primero la base de plataforma y luego la de cada restaurante; cada archivo se aplica una sola vez.

Haga copia de seguridad de las bases antes de actualizar. La aplicación no hace copias de seguridad por sí sola.

## Si falta la base de plataforma

Al arrancar, la base de plataforma (`platform.db`) se crea solo si la carpeta `TENANTS_DIR` no tiene ninguna base de restaurante: una instalación nueva o la actualización de un único `app.db`. Si ya hay bases de restaurantes y `platform.db` no está, **el servidor no arranca**, indica las rutas y no crea nada. Restaure el archivo desde una copia de seguridad o revise `PLATFORM_DB_PATH`, `TENANTS_DIR` y el volumen de datos.

**Riesgo aceptado:** un volumen de datos que no está montado se ve como una instalación nueva y el servidor arranca vacío. Después de desplegar o mover la aplicación, compruebe el montaje y que `/platform` muestre los restaurantes. Haga la misma comprobación si su único restaurante es el `app.db` original: si se pierde `platform.db`, ese `app.db` se vuelve a registrar como primer restaurante, activo y con el nombre de `DEFAULT_TENANT_NAME`.

## Si falta la base de un restaurante

Si un restaurante registrado y no eliminado no tiene su archivo de base, **el servidor no arranca** (`Missing database of restaurant`, con la ruta): restaure el archivo desde una copia de seguridad. En cambio, si el archivo existe pero no se puede abrir o migrar, el servidor arranca, lo anota en el registro y solo ese restaurante queda no disponible.

## Compilar y arrancar

```bash
pnpm build   # genera .output/
pnpm start   # node .output/server/index.mjs
```

`pnpm start` es un arranque de producción y **no lee el archivo `.env`**. Las variables deben venir del entorno (terminal, gestor de procesos, proveedor) o cargarse con la opción de Node:

```bash
node --env-file=.env .output/server/index.mjs
```

Para producción, como mínimo en el primer arranque:

```bash
SESSION_SECRET="$(openssl rand -hex 32)" \
TRUST_PROXY=0 \
PLATFORM_ADMIN_EMAIL="usted@example.com" \
PLATFORM_ADMIN_PASSWORD="cambiar" \
pnpm start
```

Cambie `cambiar` por una contraseña propia antes de ejecutarlo (por ejemplo, la salida de `openssl rand -base64 18`; guárdela). Tal como está, el primer arranque falla a propósito: tiene 7 caracteres y el mínimo es 8.

El ejemplo genera un secreto nuevo en cada ejecución, lo que cierra las sesiones al reiniciar; en un servidor real guarde el secreto y reutilícelo.

Las cookies de sesión son `Secure` en producción: sirva la aplicación por HTTPS (los navegadores también las aceptan en `localhost`).

**El proxy TLS debe servir HTTP/2.** Con HTTP/1.1 el navegador abre como máximo 6 conexiones por origen y cada pestaña abierta ocupa una con las actualizaciones en vivo, así que con varias pestañas las páginas y las peticiones quedan esperando. HTTP/2 las lleva todas por una sola conexión.

El servidor responde `200` en `/healthz` cuando la aplicación y la base abren.

## Con Docker

```bash
docker build -t cubierto .
docker run -p 127.0.0.1:3000:3000 -v cubierto-data:/data --env-file .env cubierto
```

La imagen ya define `NODE_ENV=production`, `PORT=3000` y `DATABASE_PATH=/data/app.db`. **No ponga `DATABASE_PATH` en el archivo de entorno**: las bases quedarían fuera del volumen. Defina `TRUST_PROXY` (`1` con exactamente un proxy delante, `0` sin proxy; vea [arriba](#trust_proxy-y-proxy-inverso)).

## Comprobaciones para desarrollo

```bash
pnpm test
pnpm typecheck
```

## Primer restaurante

1. Entre en `/platform/login` con el super-administrador.
2. Cree el restaurante y su primer administrador (vea [Super-administrador](../roles/super-administrador/)). Para probar la aplicación, en una plataforma vacía puede usar [Cargar datos de demostración](../roles/super-administrador/#datos-de-demostración).
3. El administrador entra en `/login`.
