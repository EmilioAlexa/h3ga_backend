# Sub-colección Newman: lista, expediente y edición del F0

La colección se deriva de la colección de pruebas integrales del backend de Isaac
(`docs/pruebas-integrales/postman/coleccion.json` en `Isaac-Hernandez-A/h3ga-backend`, 464 peticiones). **No se edita
la colección de Isaac**: `generar-coleccion.mjs` solo la lee y escribe otro archivo. Es independiente de las demás
sub-colecciones.

Isaac usa `GET /clientes`, `GET /clientes/:id`, `POST /clientes` y `PATCH /clientes/:id`; en este repo esas rutas son de
Emilio (las usa Finanzas y no cambian), así que la lista, el expediente y la edición del F0 viven en
`/api/ruta/clientes`. Las peticiones de Isaac se conservan con sus pruebas y solo cambia la URL. **No incluye la
reasignación de asesor** (`PATCH …/asesor`): queda fuera de alcance, y una petición nueva comprueba que esa ruta no existe.

## Qué contiene (53 peticiones)

| Carpeta | Peticiones | Origen |
|---|---|---|
| 00 Acceso | 7 | Login de los 4 roles de Isaac (supervisor = administrador, asesor 1, asesor 2, auxiliar), el del administrador financiero (nueva) y `GET` sin token y con token inválido (Isaac) |
| 02 Matriz de acceso | 9 | `GET` lista, `GET :clienteId` y `PATCH :clienteId` por rol (Isaac) |
| 03 Clientes y etapas | 8 | Los 3 catálogos, la cartera, el alta, las 16 etapas y el `GET` del asesor 2 sobre un cliente ajeno (Isaac) |
| 10 Consultas clave (clientes) | 3 | Lista del asesor 1 y del supervisor y `GET :id` del asesor 1 (Isaac) |
| 11 Lista, expediente y edición | 24 | Nuevas: lista por rol (arreglo plano, orden, pausado), expediente por rol, edición (200, 400, 403, 404, 409 por CURP repetida), sin reasignación (404) y que `GET` y `POST /clientes` de Emilio sigan igual |
| 12 Administrador financiero | 3 | Nuevas: 403 en lista, expediente y edición |

Son 21 peticiones de Isaac con sus pruebas tal cual, 5 de login y 27 nuevas.

## Cómo correrla
Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones aplicadas y Node 24.9 o superior
(el repo usa `@nestjs/common` v12, solo ESM). Los datos y las credenciales los siembra el sembrador compartido
`scripts/postman/avisos/sembrar.mjs`; los archivos que genera se guardan **fuera del repositorio**. La colección crea
clientes propios (apellido `LecturaNewman`) con sus etapas, que el sembrador no conoce: bórralos antes de limpiar.
Además fija una CURP de prueba en el cliente sembrado, que el sembrador sí borra.

```powershell
$env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
# 1. API contra esa base, por ejemplo con PORT=3099 (el prefijo global es /api)
# 2. sembrar
node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla.json --entorno $env:TEMP\entorno.json --base-url http://localhost:3099/api
# 3. generar y correr (el ThrottlerGuard global permite 5 solicitudes por minuto por IP: de ahí el retardo)
node scripts/postman/clientes-lectura-edicion/generar-coleccion.mjs RUTA\coleccion-de-isaac.json $env:TEMP\coleccion.json --semilla $env:TEMP\semilla.json
npx newman run $env:TEMP\coleccion.json -e $env:TEMP\entorno.json --delay-request 12500
# 4. borrar los clientes de la corrida y limpiar lo sembrado
#    delete from etapas_tramite where cliente_id in (select id from clientes where apellido_paterno = 'LecturaNewman');
#    delete from clientes where apellido_paterno = 'LecturaNewman';
node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla.json
```

Si la corrida se repite sin borrar esos clientes y sin limpiar lo sembrado, la CURP de prueba ya existe y el `PATCH` que la
fija responde 409.
