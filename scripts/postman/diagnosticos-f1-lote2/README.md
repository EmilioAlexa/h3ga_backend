# Sub-colección Newman: F1 por pasos, lote 2 (situación patrimonial, escenarios, plan de acción, periodos y PDF)

La colección se deriva de la colección de pruebas integrales del backend de Isaac
(`docs/pruebas-integrales/postman/coleccion.json` en `Isaac-Hernandez-A/h3ga-backend`, 464 peticiones). **No se edita
la colección de Isaac**: `generar-coleccion.mjs` solo la lee y escribe otro archivo. Es independiente de las demás
sub-colecciones y complementa a la del primer lote (`scripts/postman/diagnosticos-f1`).

Cubre las **18 rutas** del segundo lote del F1: **situación patrimonial** (`GET` y `PUT`) y sus **hijos** (`GET`, `POST` y `PUT`),
**escenarios de pensión**, **plan de acción** y **periodos de inconsistencias** (`GET`, `POST`, `PATCH` y `DELETE` de cada uno) y el
**PDF** (`GET /clientes/:id/diagnostico/pdf`). Necesita en la API el primer lote del F1 (cabecera, listas y análisis) y los tres PR
de este lote (situación patrimonial, colecciones y PDF).

## Qué contiene (160 peticiones)

| Carpeta | Peticiones | Origen |
|---|---|---|
| 00 Acceso | 5 | Los 4 logins de Isaac (aquí `POST /auth/login` responde 201 y la prueba acepta 200 o 201) y, nueva, el del administrador financiero |
| 02 Matriz de acceso (F1 lote 2) | 54 | Las 18 rutas del lote por rol: asesor, auxiliar y supervisor (= administrador) (Isaac) |
| 06 F1 por pasos (lote 2) | 83 | 11 pasos de Isaac (8 de este lote y 3 de apoyo del primer lote: crear el diagnóstico, sus campos obligatorios y el retroactivo, que el PDF completo necesita) y 72 nuevas intercaladas |
| 12 Administrador financiero | 18 | Nuevas: 403 en las 18 rutas |

Son 69 peticiones de Isaac con sus pruebas, 1 de login nuevo, 72 nuevas funcionales y 18 de 403. El F1 es solo del asesor (el auxiliar y el
administrador reciben 403); un cliente ajeno responde 404.

Lo nuevo prueba lo que Isaac no prueba: lecturas vacías, 409 sin diagnóstico (escenarios, plan y situación patrimonial) y sin situación patrimonial
(hijos), los periodos sin diagnóstico (cuelgan del cliente), orden único de escenarios (409 y orden fuera de 1 a 3), valores por omisión
(estatus pendiente, 0 semanas reconocidas, inversión 0, sin discapacidad), `null` que borra y nombre u orden que no se pueden borrar, validaciones
(importes, fechas imposibles, enums, edades, ids que no son UUID), elementos inexistentes o de otro cliente, hijos que el `PUT` de la situación no
borra, la lista de faltantes del PDF (con la situación patrimonial incompleta) y el PDF completo.

## Cómo correrla
Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones aplicadas y Node 24.9 o superior
(el repo usa `@nestjs/common` v12, solo ESM). Los datos y las credenciales los siembra el sembrador compartido
`scripts/postman/avisos/sembrar.mjs`; los archivos que genera se guardan **fuera del repositorio**. La corrida crea el diagnóstico del
cliente sembrado, su situación patrimonial, escenarios, plan y periodos; el sembrador borra al cliente pero no esas filas, así que bórralas
antes de limpiar (consulta de abajo).

El `ThrottlerGuard` global limita a 120 solicitudes por minuto por IP (configurable). Para correrla rápido arranca la API con
`THROTTLE_GENERAL_LIMIT=100000`: el login conserva su límite de 5 por minuto y la colección hace exactamente 5 logins. Sin esa variable,
corre Newman con `--delay-request 12500`.

```powershell
$env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
# 1. API contra esa base, por ejemplo con PORT=3099 y THROTTLE_GENERAL_LIMIT=100000 (el prefijo global es /api)
# 2. sembrar
node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla.json --entorno $env:TEMP\entorno.json --base-url http://localhost:3099/api
# 3. generar y correr
node scripts/postman/diagnosticos-f1-lote2/generar-coleccion.mjs RUTA\coleccion-de-isaac.json $env:TEMP\coleccion.json --semilla $env:TEMP\semilla.json
npx newman run $env:TEMP\coleccion.json -e $env:TEMP\entorno.json --delay-request 150
# 4. borrar lo que cuelga de los clientes de la corrida (periodos, plan, escenarios, diagnóstico, historial y etapas) y limpiar lo sembrado
#    delete from periodos_inconsistencias where cliente_id in (select id from clientes where apellido_paterno like 'AVINEWMAN-%');
#    delete from plan_accion where diagnostico_id in (select d.id from diagnostico_especializado d join clientes c on c.id = d.cliente_id where c.apellido_paterno like 'AVINEWMAN-%');
#    delete from escenario_pension where diagnostico_f1_id in (select d.id from diagnostico_especializado d join clientes c on c.id = d.cliente_id where c.apellido_paterno like 'AVINEWMAN-%');
#    (la situación patrimonial y sus hijos se borran en cascada con el diagnóstico)
#    delete from diagnostico_especializado where cliente_id in (select id from clientes where apellido_paterno like 'AVINEWMAN-%');
#    delete from etapas_tramite_historial where etapa_tramite_id in (select e.id from etapas_tramite e join clientes c on c.id = e.cliente_id where c.apellido_paterno like 'AVINEWMAN-%');
#    delete from etapas_tramite where cliente_id in (select id from clientes where apellido_paterno like 'AVINEWMAN-%');
node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla.json
```

Si el cliente sembrado ya tiene listas del primer lote guardadas, aplica además los borrados de `scripts/postman/diagnosticos-f1/README.md`.
