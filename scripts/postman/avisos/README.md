# Sub-colección Newman de avisos, agenda y etapas

`scripts/postman/avisos/coleccion-avisos.json` se deriva de la colección de pruebas integrales del backend de Isaac
(`docs/pruebas-integrales/postman/coleccion.json` en `Isaac-Hernandez-A/h3ga-backend`, 464 peticiones). **No se
edita la colección de Isaac**: `scripts/postman/avisos/generar-coleccion.mjs` solo la lee.

## Qué contiene (78 peticiones)

| Carpeta | Peticiones | Origen |
|---|---|---|
| 00 Acceso | 5 | Login de los 4 roles de Isaac (supervisor = administrador, asesor 1, asesor 2, auxiliar) y, nueva, el del administrador financiero |
| 02 Matriz de acceso (avisos, agenda y etapas) | 39 | 9 de avisos, 12 de agenda, 12 de etapas (`GET/POST/PATCH /clientes/:clienteId/etapas…` y el historial) y 6 de catálogos (`GET /catalogos/etapas` y `/catalogos/estatus`), por rol, todas de Isaac |
| 03 Clientes y etapas | 8 | `GET /clientes/:id/etapas` ×2 (las 16 etapas y el estado tras los cambios), el historial y 5 `PATCH` de la etapa 3 (Bloqueado sin y con motivo, avance 10, 95 y 50), de Isaac |
| 07 Agenda y avisos | 10 | Las 10 de la carpeta: las 7 de `/avisos`, `GET /agenda` con 1,000 eventos, `POST /agenda` (cita a dos días) y `PATCH` de la etapa 5 (compromiso a dos días), de Isaac, con sus pruebas |
| 10 Consultas clave | 3 | `GET /avisos`, `GET /agenda` y `GET /clientes/:id/etapas` (Isaac) |
| 11 Administrador financiero | 13 | Nuevas de este repo: 403 en las 3 rutas de avisos, las 4 de agenda y las 6 de etapas y catálogos |

Son 60 peticiones de Isaac con sus pruebas tal cual (17 de avisos, 15 de agenda y 28 de etapas), 5 de login y 13
nuevas.

## Qué no se corre

- De la carpeta 03 de Isaac solo se toman las 8 de etapas: el alta de cliente, los catálogos de régimen, ley y
  afore y la reasignación de asesor dependen de módulos que no son de estos ports. Su efecto lo reemplaza
  `scripts/postman/avisos/sembrar.mjs` (crea los clientes).
- A diferencia del alta de cliente de Isaac, el de este repo no crea las 16 etapas: el cliente sembrado no las tiene
  y `GET /clientes/:id/etapas` las crea la primera vez que se consulta (`asegurarEtapasDeCliente`), así que la prueba
  "trae las 16 etapas" ejercita esa función.
- `GET /catalogos/etapas` y `POST /clientes/:id/etapas` responden 501, igual que en Isaac; la matriz de acceso los
  acepta como "supera los guards".

## Cómo correrla

Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones aplicadas, las 16 etapas del
catálogo (el sembrador las crea si faltan) y Node 24.9 o superior (el repo usa `@nestjs/common` v12, solo ESM).

1. Arranca la API contra esa base, por ejemplo con `PORT=3099` (el prefijo global es `/api`).
2. Siembra datos y credenciales de esta corrida (los dos archivos se guardan **fuera del repositorio**). Siembra
   usuarios por rol, tres clientes (sin etapas) y las 1,000 citas que exige `GET /agenda`:

   ```powershell
   $env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
   node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla-avisos.json --entorno $env:TEMP\entorno-avisos.json --base-url http://localhost:3099/api
   ```

3. Genera la colección con los ids sembrados y córrela con Newman. El `ThrottlerGuard` global de la API limita a
   5 solicitudes por minuto por IP en todas las rutas, por eso el retardo entre peticiones (78 peticiones tardan
   unos 16 minutos):

   ```powershell
   node scripts/postman/avisos/generar-coleccion.mjs RUTA\coleccion-de-isaac.json $env:TEMP\coleccion-avisos.json --semilla $env:TEMP\semilla-avisos.json
   npx newman run $env:TEMP\coleccion-avisos.json -e $env:TEMP\entorno-avisos.json --delay-request 12500
   ```

4. Limpia lo sembrado (borra por id lo que creó y, en los clientes sembrados, las citas, etapas, historial y avisos
   que crearon las pruebas):

   ```powershell
   node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla-avisos.json
   ```

`coleccion-avisos.json` en esta carpeta (`scripts/postman/avisos/`) es la versión sin ids sembrados (sirve para
revisarla o regenerarla).
