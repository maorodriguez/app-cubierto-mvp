---
title: Tecnologías
description: Lenguajes, librerías y decisiones técnicas de Cubierto.
---

Las versiones son los rangos declarados en `package.json`; la versión exacta instalada la fija `pnpm-lock.yaml`.

| Pieza | Qué se usa | Versión declarada |
| --- | --- | --- |
| Entorno de ejecución | Node.js | `>=24` |
| Gestor de paquetes | pnpm | `12.31.0` |
| Lenguaje | TypeScript en modo estricto | `^7.1.2` |
| Interfaz | React | `^19.3.1` |
| Framework | TanStack Start y TanStack Router | `^1.170.3` y `^1.172.1` |
| Compilación | Vite | `~8.3.7` |
| Servidor | Nitro | `3.0.26122300` |
| Estilos | Tailwind CSS | `^4.3.5` |
| Validación | Zod | `^4.6.7` |
| Códigos QR | uqr | `0.1.3` |

## Datos

- SQLite con el módulo `node:sqlite` de Node, en modo WAL.
- Una base **de plataforma** (restaurantes y si su página pública está encendida, índice de correos, super-administradores, enlaces de recuperación) y **una base por restaurante** (usuarios, mesas, reservas, clientes, eventos, encuestas, contacto público, contadores de escaneos, configuración).
- Migraciones SQL propias en `migrations/` (restaurante) y `platform-migrations/` (plataforma).

## Otras piezas

- Tiempo real con Server-Sent Events: el mapa, los temporizadores y las notificaciones se actualizan solos.
- Sesiones con cookie firmada (HMAC) y una fila por cada inicio de sesión en un restaurante y por cada cambio de la propia contraseña; contraseñas con `scrypt`.
- Catálogo de textos propio en español e inglés, sin librería de i18n.
- Gráficas SVG propias.
- Pruebas con `node:test`.
- `Dockerfile` en dos etapas sobre `node:24-slim`.

La aplicación está pensada para **un solo proceso**: SQLite requiere un único escritor, así que no se escala en réplicas.

Este sitio de documentación usa Astro Starlight y vive en `docs-site/`, separado de las dependencias de la aplicación.
