# Sub-colección Newman: auxiliares del cliente

La colección se deriva de la colección de pruebas integrales del backend de Isaac
(`docs/pruebas-integrales/postman/coleccion.json` en `Isaac-Hernandez-A/h3ga-backend`, 464 peticiones). **No se edita
la colección de Isaac**: `generar-coleccion.mjs` solo la lee y escribe otro archivo. Es independiente de las demás
sub-colecciones.

Las rutas de Isaac (`GET` y `POST /clientes/:clienteId/auxiliares`, `PATCH /clientes/:clienteId/auxiliares/:clienteAuxiliarId`)
existen aquí con la misma URL, como alias de `/gestion/auxiliares/asignaciones`: sus peticiones se conservan con sus pruebas y sin
cambiar la URL. **No incluye** las 3 de `GET /auxiliares` de la matriz de Isaac: aquí esa ruta es `/ruta/auxiliares`, de otro módulo.

## Qué contiene (44 peticiones)

| Carpeta | Peticiones | Origen |
|---|---|---|
| 00 Acceso | 5 | Los 4 logins de Isaac (aquí `POST /auth/login` responde 201 y la prueba acepta 200 o 201) y, nueva, el del administrador financiero |
| 02 Matriz de acceso (auxiliares del cliente) | 9 | `GET`, `POST` y `PATCH` de `/clientes/:clienteId/auxiliares`, por rol: asesor, auxiliar y supervisor (Isaac) |
| 04 Autorización del auxiliar | 1 | "POST /clientes/:id/auxiliares: el Asesor 1 autoriza al Auxiliar" (Isaac); el sembrador ya lo trae autorizado, así que reactiva la fila y responde 201 |
| 11 Auxiliares del cliente | 26 | Nuevas: forma de la respuesta, lectura por rol, asesor ajeno 404, repetir el par sin duplicar, destino que no es auxiliar 400, CP-20 (desactivar quita el acceso del auxiliar y reactivar lo devuelve), la lista incluye las desactivadas, las asignaciones de `/gestion/auxiliares/asignaciones` y errores de id y cuerpo |
| 12 Administrador financiero | 3 | Nuevas: 403 en `GET`, `POST` y `PATCH` |

Son 14 peticiones de Isaac con sus pruebas, 1 de login nuevo y 29 nuevas. La petición de Isaac usa `{{auxiliarId}}`, que Isaac
obtiene de `GET /usuarios`; aquí lo fija la semilla (`--semilla`), igual que `clienteId` y `asesor2Id`.

## Cómo correrla
Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones aplicadas y Node 24.9 o superior
(el repo usa `@nestjs/common` v12, solo ESM). Los datos y las credenciales los siembra el sembrador compartido
`scripts/postman/avisos/sembrar.mjs`; los archivos que genera se guardan **fuera del repositorio**.

```powershell
$env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
# 1. API contra esa base, por ejemplo con PORT=3099 (el prefijo global es /api)
# 2. sembrar
node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla.json --entorno $env:TEMP\entorno.json --base-url http://localhost:3099/api
# 3. generar y correr (el ThrottlerGuard global permite 5 solicitudes por minuto por IP: de ahí el retardo)
node scripts/postman/clientes-auxiliares/generar-coleccion.mjs RUTA\coleccion-de-isaac.json $env:TEMP\coleccion.json --semilla $env:TEMP\semilla.json
npx newman run $env:TEMP\coleccion.json -e $env:TEMP\entorno.json --delay-request 12500
# 4. limpiar lo sembrado
node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla.json
```
