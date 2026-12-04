# Sub-colección Newman: catálogos del F0 y objetivos específicos

`coleccion-clientes-catalogos-objetivos.json` se deriva de la colección de pruebas integrales del backend de Isaac
(`docs/pruebas-integrales/postman/coleccion.json` en `Isaac-Hernandez-A/h3ga-backend`, 464 peticiones). **No se edita
la colección de Isaac**: `generar-coleccion.mjs` solo la lee. Es independiente de las demás sub-colecciones.

## Qué contiene (42 peticiones)

| Carpeta | Peticiones | Origen |
|---|---|---|
| 00 Acceso | 5 | Login de los 4 roles de Isaac (supervisor = administrador, asesor 1, asesor 2, auxiliar) y, nueva, el del administrador financiero |
| 02 Matriz de acceso (catálogos y objetivos) | 18 | 4 catálogos y `GET`/`PUT /clientes/:clienteId/objetivos-especificos`, por rol (Isaac) |
| 03 Catálogos del F0 | 3 | `GET /catalogos/regimenes`, `/leyes-probables` y `/afores` con sus pruebas de datos (Isaac) |
| 11 Flujo de objetivos específicos | 10 | Nuevas: leer vacío, reemplazar, leer como administrador, auxiliar 403, ajeno 404, administrador 403 al escribir, id inexistente 400 sin cambiar nada, vaciar |
| 12 Administrador financiero | 6 | Nuevas: 403 en las 4 rutas de catálogos y las 2 de objetivos |

Son 21 peticiones de Isaac con sus pruebas tal cual, 5 de login y 16 nuevas.

## Cómo correrla
Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones aplicadas y Node 24.9 o superior
(el repo usa `@nestjs/common` v12, solo ESM). Los datos y las credenciales los siembra el sembrador compartido
`scripts/postman/avisos/sembrar.mjs` (usuarios por rol, clientes y la autorización del auxiliar); los archivos que
genera se guardan **fuera del repositorio**.

```powershell
$env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
# 1. API contra esa base, por ejemplo con PORT=3099 (el prefijo global es /api)
# 2. sembrar
node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla.json --entorno $env:TEMP\entorno.json --base-url http://localhost:3099/api
# 3. generar y correr (el ThrottlerGuard global permite 5 solicitudes por minuto por IP: de ahí el retardo)
node scripts/postman/clientes-catalogos-objetivos/generar-coleccion.mjs RUTA\coleccion-de-isaac.json $env:TEMP\coleccion.json --semilla $env:TEMP\semilla.json
npx newman run $env:TEMP\coleccion.json -e $env:TEMP\entorno.json --delay-request 12500
# 4. limpiar lo sembrado
node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla.json
```
