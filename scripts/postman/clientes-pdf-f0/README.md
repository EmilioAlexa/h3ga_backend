# Sub-colección Newman: PDF del F0

La colección se deriva de la colección de pruebas integrales del backend de Isaac
(`docs/pruebas-integrales/postman/coleccion.json` en `Isaac-Hernandez-A/h3ga-backend`, 464 peticiones). **No se edita
la colección de Isaac**: `generar-coleccion.mjs` solo la lee y escribe otro archivo. Es independiente de las demás
sub-colecciones.

## Qué contiene (15 peticiones)

| Carpeta | Peticiones | Origen |
|---|---|---|
| 00 Acceso | 5 | Login de los 4 roles de Isaac (supervisor = administrador, asesor 1, asesor 2, auxiliar) y, nueva, el del administrador financiero |
| 02 Matriz de acceso (PDF del F0) | 3 | `GET /clientes/:clienteId/diagnostico-inicial/pdf` por rol (Isaac) |
| 05 F0 | 4 | PDF del asesor (200), del auxiliar autorizado (200), del auxiliar de un cliente no autorizado (403/404) y sin token (401), con las pruebas `%PDF-` y `application/pdf` (Isaac) |
| 12 Administrador, ajeno y financiero | 3 | Nuevas: administrador 200, asesor de otro cliente 404, administrador financiero 403 |

Son 7 peticiones de Isaac con sus pruebas tal cual, 5 de login y 3 nuevas.

## Cómo correrla
Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones aplicadas y Node 24.9 o superior
(el repo usa `@nestjs/common` v12, solo ESM). Los datos y las credenciales los siembra el sembrador compartido
`scripts/postman/avisos/sembrar.mjs` (usuarios por rol, clientes y la autorización del auxiliar); los archivos que
genera se guardan **fuera del repositorio**. Esta colección no crea datos propios, así que la limpieza del sembrador basta.

```powershell
$env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
# 1. API contra esa base, por ejemplo con PORT=3099 (el prefijo global es /api)
# 2. sembrar
node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla.json --entorno $env:TEMP\entorno.json --base-url http://localhost:3099/api
# 3. generar y correr (el ThrottlerGuard global permite 5 solicitudes por minuto por IP: de ahí el retardo)
node scripts/postman/clientes-pdf-f0/generar-coleccion.mjs RUTA\coleccion-de-isaac.json $env:TEMP\coleccion.json --semilla $env:TEMP\semilla.json
npx newman run $env:TEMP\coleccion.json -e $env:TEMP\entorno.json --delay-request 12500
# 4. limpiar lo sembrado
node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla.json
```
