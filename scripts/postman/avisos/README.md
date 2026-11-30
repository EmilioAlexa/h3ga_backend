# Sub-colección Newman de avisos

`scripts/postman/avisos/coleccion-avisos.json` se deriva de la colección de pruebas integrales del backend de Isaac
(`docs/pruebas-integrales/postman/coleccion.json` en `Isaac-Hernandez-A/h3ga-backend`, 464 peticiones). **No se
edita la colección de Isaac**: `scripts/postman/avisos/generar-coleccion.mjs` solo la lee.

## Qué contiene (25 peticiones)

| Carpeta | Peticiones | Origen |
|---|---|---|
| 00 Acceso | 5 | Login de los 4 roles de Isaac (supervisor = administrador, asesor 1, asesor 2, auxiliar) y, nueva, el del administrador financiero |
| 02 Matriz de acceso (avisos) | 9 | `GET /avisos`, `GET /avisos/:avisoId` y `PATCH /avisos/:avisoId/atender` por rol (Isaac) |
| 07 Agenda y avisos | 7 | Las 7 peticiones de `/avisos` de la carpeta 07 (Isaac), con sus pruebas |
| 10 Consultas clave | 1 | `GET /avisos (Supervisor)` (Isaac) |
| 11 Administrador financiero | 3 | Nuevas de este repo: 403 en las tres rutas |

Las 17 peticiones de avisos de Isaac (9 + 7 + 1) conservan sus pruebas tal cual.

## Qué no se corre (bloqueado por módulos no portados)

Tres peticiones de la carpeta 07 de Isaac preparan datos con rutas que este repo aún no tiene: `GET /agenda` con
1,000 eventos, `POST /agenda` (cita a dos días) y `PATCH /clientes/:id/etapas/:id` (compromiso de la etapa 5 a dos
días). Su efecto lo reemplaza `scripts/postman/avisos/sembrar.mjs` (siembra la cita, la etapa y las 1,000 citas
directamente en la base). Cuando se porten agenda y etapas se pueden volver a incluir. Tampoco se corren aquí
CP-194 a CP-197 (reapertura por HTTP de agenda y etapas).

## Cómo correrla

Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones aplicadas y Node 24.9 o
superior (el repo usa `@nestjs/common` v12, solo ESM).

1. Arranca la API contra esa base, por ejemplo con `PORT=3099` (el prefijo global es `/api`).
2. Siembra datos y credenciales de esta corrida (los dos archivos se guardan **fuera del repositorio**):

   ```powershell
   $env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
   node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla-avisos.json --entorno $env:TEMP\entorno-avisos.json --base-url http://localhost:3099/api
   ```

3. Genera la colección con los ids sembrados y córrela con Newman. El `ThrottlerGuard` global de la API limita a
   5 solicitudes por minuto por IP en todas las rutas, por eso el retardo entre peticiones:

   ```powershell
   node scripts/postman/avisos/generar-coleccion.mjs RUTA\coleccion-de-isaac.json $env:TEMP\coleccion-avisos.json --semilla $env:TEMP\semilla-avisos.json
   npx newman run $env:TEMP\coleccion-avisos.json -e $env:TEMP\entorno-avisos.json --delay-request 12500
   ```

4. Limpia lo sembrado (solo borra por id lo que creó):

   ```powershell
   node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla-avisos.json
   ```

`coleccion-avisos.json` en esta carpeta (`scripts/postman/avisos/`) es la versión sin ids sembrados (sirve para revisarla o regenerarla).
