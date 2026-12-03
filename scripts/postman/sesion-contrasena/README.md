# Sub-colección Newman: cambio de la contraseña propia

La colección se deriva de la colección de pruebas integrales del backend de Isaac
(`docs/pruebas-integrales/postman/coleccion.json` en `Isaac-Hernandez-A/h3ga-backend`, 464 peticiones). **No se edita
la colección de Isaac**: `generar-coleccion.mjs` solo la lee y escribe otro archivo. Es independiente de las demás
sub-colecciones.

Isaac cambia la contraseña con `PATCH /auth/contrasena`; en este repo esa ruta no existe y el cambio vive en
`PATCH /api/ruta/auth/contrasena`. Las peticiones de Isaac se conservan con sus pruebas y solo cambia la URL.

## Qué contiene (19 peticiones)

| Carpeta | Peticiones | Origen |
|---|---|---|
| 01 Acceso | 5 | Los 4 logins de Isaac (supervisor, asesor 1, asesor 2, auxiliar; aquí `POST /auth/login` responde 201 y la prueba acepta 200 o 201) y, nueva, el del administrador financiero |
| 02 Matriz de acceso (cambio de contraseña) | 3 | `PATCH` por rol, "supera los guards" (Isaac, con la URL de la ruta nueva) |
| 11 Cambio de la contraseña propia | 10 | Nuevas: actual incorrecta 400 (no 401), nueva igual 400, nueva corta 400, campo extra 400, sin token 401, cambio 204 sin cuerpo, la vieja ya no entra, la nueva sí, y se restablece la inicial |
| 12 Administrador financiero | 1 | Nueva: 403 |

Son 7 peticiones de Isaac con sus pruebas tal cual, 1 de login nuevo y 11 nuevas.

## Cómo correrla
Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones aplicadas y Node 24.9 o superior
(el repo usa `@nestjs/common` v12, solo ESM). Los datos y las credenciales los siembra el sembrador compartido
`scripts/postman/avisos/sembrar.mjs`; los archivos que genera se guardan **fuera del repositorio**. El flujo cambia y vuelve
a poner la contraseña del asesor 1 sembrado (que el sembrador borra al limpiar), así que no deja datos propios.

```powershell
$env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
# 1. API contra esa base, por ejemplo con PORT=3099 (el prefijo global es /api)
# 2. sembrar
node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla.json --entorno $env:TEMP\entorno.json --base-url http://localhost:3099/api
# 3. generar y correr (el login y el cambio de contraseña tienen un límite de 5 por minuto por IP: de ahí el retardo)
node scripts/postman/sesion-contrasena/generar-coleccion.mjs RUTA\coleccion-de-isaac.json $env:TEMP\coleccion.json
npx newman run $env:TEMP\coleccion.json -e $env:TEMP\entorno.json --delay-request 12500
# 4. limpiar lo sembrado
node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla.json
```
