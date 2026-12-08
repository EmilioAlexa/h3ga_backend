# Sub-colección Newman: trámites (correcciones F2 y unificación de NSS F3)

La colección se deriva de la colección de pruebas integrales del backend de Isaac
(`docs/pruebas-integrales/postman/coleccion.json` en `Isaac-Hernandez-A/h3ga-backend`, 464 peticiones). **No se edita
la colección de Isaac**: `generar-coleccion.mjs` solo la lee y escribe otro archivo. Es independiente de las demás
sub-colecciones.

Prueba las 11 rutas de trámites con la misma URL que en Isaac (`GET /correcciones`; `GET`, `POST`, `PATCH` y `DELETE` de
`/clientes/:id/correcciones`; `GET` y `PUT` de `…/unificacion-nss`; `GET` y `POST` de `…/unificacion-nss/secundarios`;
`GET /catalogos/tipos-correccion`). **Necesita en la API los PR de trámites** (lectura, escritura y unificación de NSS); no
incluye el dictamen F4; la regla D2 (copia al cliente al finalizar la etapa 2) tiene su propia sub-colección en `scripts/postman/tramites-copia-cliente`.

## Qué contiene (95 peticiones)

| Carpeta | Peticiones | Origen |
|---|---|---|
| 00 Acceso | 5 | Los 4 logins de Isaac (aquí `POST /auth/login` responde 201 y la prueba acepta 200 o 201) y, nueva, el del administrador financiero |
| 02 Matriz de acceso (trámites) | 33 | Las 11 rutas por rol: asesor, auxiliar y supervisor (= administrador) (Isaac) |
| 10 Consultas clave (trámites) | 1 | `GET /correcciones` (Asesor 1) (Isaac) |
| 11 Trámites: F2 y F3 | 45 | Nuevas: catálogo, alta (validación del dato corregido), lectura, edición, unificación de NSS con sus secundarios, alcance de los otros roles, baja y el listado «Correcciones» que lo refleja |
| 12 Administrador financiero | 11 | Nuevas: 403 en las 11 rutas |

Son 38 peticiones de Isaac con sus pruebas, 1 de login nuevo y 56 nuevas. Los trámites son solo del asesor (el auxiliar y el
administrador reciben 403); la excepción es el catálogo de tipos de corrección, que también leen el auxiliar y el administrador.

## Cómo correrla
Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones aplicadas y Node 24.9 o superior
(el repo usa `@nestjs/common` v12, solo ESM). Los datos y las credenciales los siembra el sembrador compartido
`scripts/postman/avisos/sembrar.mjs`; los archivos que genera se guardan **fuera del repositorio**. El flujo funcional crea
correcciones del cliente sembrado y las borra al final; si la corrida se interrumpe quedan filas colgantes y el sembrador no puede
borrar al cliente, así que bórralas antes de limpiar (consulta de abajo).

```powershell
$env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
# 1. API contra esa base, por ejemplo con PORT=3099 (el prefijo global es /api)
# 2. sembrar
node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla.json --entorno $env:TEMP\entorno.json --base-url http://localhost:3099/api
# 3. generar y correr (el ThrottlerGuard global permite 5 solicitudes por minuto por IP: de ahí el retardo; son ~20 minutos)
node scripts/postman/tramites/generar-coleccion.mjs RUTA\coleccion-de-isaac.json $env:TEMP\coleccion.json --semilla $env:TEMP\semilla.json
npx newman run $env:TEMP\coleccion.json -e $env:TEMP\entorno.json --delay-request 12500
# 4. borrar las correcciones de la corrida (con su unificación de NSS) y limpiar lo sembrado
#    delete from unificacion_nss_secundarios where unificacion_id in (select d.id from unificacion_nss_detalle d join correcciones_cliente c on c.id = d.correccion_id join clientes cl on cl.id = c.cliente_id where cl.apellido_paterno like 'AVINEWMAN-%');
#    delete from unificacion_nss_detalle where correccion_id in (select c.id from correcciones_cliente c join clientes cl on cl.id = c.cliente_id where cl.apellido_paterno like 'AVINEWMAN-%');
#    delete from correcciones_cliente where cliente_id in (select id from clientes where apellido_paterno like 'AVINEWMAN-%');
node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla.json
```
