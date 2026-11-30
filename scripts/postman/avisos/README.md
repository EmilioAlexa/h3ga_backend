# Sub-colección Newman de avisos y agenda

`scripts/postman/avisos/coleccion-avisos.json` se deriva de la colección de pruebas integrales del backend de Isaac
(`docs/pruebas-integrales/postman/coleccion.json` en `Isaac-Hernandez-A/h3ga-backend`, 464 peticiones). **No se
edita la colección de Isaac**: `scripts/postman/avisos/generar-coleccion.mjs` solo la lee.

## Qué contiene (44 peticiones)

| Carpeta | Peticiones | Origen |
|---|---|---|
| 00 Acceso | 5 | Login de los 4 roles de Isaac (supervisor = administrador, asesor 1, asesor 2, auxiliar) y, nueva, el del administrador financiero |
| 02 Matriz de acceso (avisos y agenda) | 21 | 9 de avisos (`GET /avisos`, `GET /avisos/:avisoId`, `PATCH /avisos/:avisoId/atender` por rol) y 12 de agenda (`GET /agenda`, `POST /agenda`, `GET /agenda/:eventoId`, `PATCH /agenda/:eventoId` por rol), todas de Isaac |
| 07 Agenda y avisos | 9 | Las 7 de `/avisos` y 2 de agenda: `GET /agenda` con 1,000 eventos y `POST /agenda` (cita a dos días), de Isaac, con sus pruebas |
| 10 Consultas clave | 2 | `GET /avisos (Supervisor)` y `GET /agenda (Supervisor)` (Isaac) |
| 11 Administrador financiero | 7 | Nuevas de este repo: 403 en las 3 rutas de avisos y las 4 de agenda |

Son 32 peticiones de Isaac con sus pruebas tal cual (17 de avisos y 15 de agenda), 5 de login y 7 nuevas.

## Qué no se corre (bloqueado por módulos no portados)

Una petición de la carpeta 07 de Isaac prepara datos con una ruta que este repo aún no tiene:
`PATCH /clientes/:id/etapas/:id` (compromiso de la etapa 5 a dos días, módulo de etapas). Su efecto lo reemplaza
`scripts/postman/avisos/sembrar.mjs`, que siembra la etapa directo en la base. Tampoco se corren aquí CP-196 y la
parte de etapa de CP-197 (reapertura por el `PATCH` genérico de etapas).

## Cómo correrla

Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones aplicadas y Node 24.9 o
superior (el repo usa `@nestjs/common` v12, solo ESM).

1. Arranca la API contra esa base, por ejemplo con `PORT=3099` (el prefijo global es `/api`).
2. Siembra datos y credenciales de esta corrida (los dos archivos se guardan **fuera del repositorio**). Siembra
   usuarios por rol, dos clientes, la etapa con compromiso y las 1,000 citas que exige `GET /agenda`:

   ```powershell
   $env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
   node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla-avisos.json --entorno $env:TEMP\entorno-avisos.json --base-url http://localhost:3099/api
   ```

3. Genera la colección con los ids sembrados y córrela con Newman. El `ThrottlerGuard` global de la API limita a
   5 solicitudes por minuto por IP en todas las rutas, por eso el retardo entre peticiones (44 peticiones tardan
   unos 9 minutos):

   ```powershell
   node scripts/postman/avisos/generar-coleccion.mjs RUTA\coleccion-de-isaac.json $env:TEMP\coleccion-avisos.json --semilla $env:TEMP\semilla-avisos.json
   npx newman run $env:TEMP\coleccion-avisos.json -e $env:TEMP\entorno-avisos.json --delay-request 12500
   ```

4. Limpia lo sembrado (borra por id lo que creó y las citas que creó `POST /agenda` en sus clientes):

   ```powershell
   node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla-avisos.json
   ```

`coleccion-avisos.json` en esta carpeta (`scripts/postman/avisos/`) es la versión sin ids sembrados (sirve para
revisarla o regenerarla).
