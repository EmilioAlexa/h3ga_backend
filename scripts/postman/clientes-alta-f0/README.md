# Sub-colección Newman: alta del F0

La colección se deriva de la colección de pruebas integrales del backend de Isaac
(`docs/pruebas-integrales/postman/coleccion.json` en `Isaac-Hernandez-A/h3ga-backend`, 464 peticiones). **No se edita
la colección de Isaac**: `generar-coleccion.mjs` solo la lee y escribe otro archivo. Es independiente de las demás
sub-colecciones.

Isaac da de alta con `POST /clientes`; en este repo esa ruta es el alta mínima de Emilio (la usa Finanzas y no cambia),
así que el alta del F0 vive en `POST /api/ruta/clientes`. Las peticiones de Isaac se conservan con sus pruebas y solo
cambia la URL (y el apellido del cliente de prueba, para poder limpiarlo).

## Qué contiene (25 peticiones)

| Carpeta | Peticiones | Origen |
|---|---|---|
| 00 Acceso | 5 | Login de los 4 roles de Isaac (supervisor = administrador, asesor 1, asesor 2, auxiliar) y, nueva, el del administrador financiero |
| 02 Matriz de acceso (alta del F0) | 3 | `POST` por rol: asesor supera los guards, auxiliar y supervisor 403 (Isaac, con la URL de la ruta nueva) |
| 03 Alta del F0 y sus 16 etapas | 5 | Los 3 catálogos, el alta del asesor 1 y `GET /clientes/:id/etapas` con las 16 etapas en Por iniciar con avance 10 (Isaac) |
| 11 Flujo del alta | 11 | Nuevas: CURP inválida 400, campo obligatorio faltante 400, `referido_por_cliente_id` 400, régimen inexistente 400, alta con CURP y sin `fecha_ingreso` 201, CURP repetida 409 (también en minúsculas y de otro asesor), sus 16 etapas, y que `POST /clientes` y `GET /clientes/:id` de Emilio sigan igual |
| 12 Administrador financiero | 1 | Nueva: 403 |

Son 8 peticiones de Isaac con sus pruebas tal cual, 5 de login y 12 nuevas.

## Cómo correrla
Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones aplicadas y Node 24.9 o superior
(el repo usa `@nestjs/common` v12, solo ESM). Los datos y las credenciales los siembra el sembrador compartido
`scripts/postman/avisos/sembrar.mjs`; los archivos que genera se guardan **fuera del repositorio**. Esta colección crea
clientes propios (apellido `AltaNewman`) con sus etapas, que el sembrador no conoce: bórralos antes de limpiar.

```powershell
$env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
# 1. API contra esa base, por ejemplo con PORT=3099 (el prefijo global es /api)
# 2. sembrar
node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla.json --entorno $env:TEMP\entorno.json --base-url http://localhost:3099/api
# 3. generar y correr (el ThrottlerGuard global permite 5 solicitudes por minuto por IP: de ahí el retardo)
node scripts/postman/clientes-alta-f0/generar-coleccion.mjs RUTA\coleccion-de-isaac.json $env:TEMP\coleccion.json
npx newman run $env:TEMP\coleccion.json -e $env:TEMP\entorno.json --delay-request 12500
# 4. borrar los clientes de la corrida y limpiar lo sembrado
#    delete from etapas_tramite where cliente_id in (select id from clientes where apellido_paterno = 'AltaNewman');
#    delete from clientes where apellido_paterno = 'AltaNewman';
node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla.json
```

Si la corrida se repite sin borrar esos clientes, el alta con CURP responde 409 porque la CURP de prueba ya existe.
