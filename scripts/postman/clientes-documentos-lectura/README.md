# Sub-colección Newman: lectura de documentos del cliente

La colección se deriva de la colección de pruebas integrales del backend de Isaac
(`docs/pruebas-integrales/postman/coleccion.json` en `Isaac-Hernandez-A/h3ga-backend`, 464 peticiones). **No se edita
la colección de Isaac**: `generar-coleccion.mjs` solo la lee y escribe otro archivo. Es independiente de las demás
sub-colecciones.

Las rutas de lectura de Isaac (`GET /clientes/:id/documentos…` y `GET /catalogos/tipos-documento`) existen aquí con la misma
URL, así que sus peticiones se conservan con sus pruebas y sin cambiar la URL. Como la subida de Isaac todavía no existe, el
documento de prueba se sube con la ruta de gestión documental de Emilio. **La revisión (`PATCH`) y la subida (`POST`) ya existen (#91)**: dos peticiones
nuevas comprueban que respetan el alcance (el asesor del cliente ajeno recibe 404 al revisar) y que la subida sin archivo responde 400.

## Qué contiene (39 peticiones)

| Carpeta | Peticiones | Origen |
|---|---|---|
| 00 Acceso | 5 | Los 4 logins de Isaac (aquí `POST /auth/login` responde 201 y la prueba acepta 200 o 201) y, nueva, el del administrador financiero |
| 02 Matriz de acceso (lectura de documentos) | 12 | Listar, obtener, descargar y catálogo, por rol (Isaac) |
| 04 Documentos | 5 | Auxiliar sin autorización, subida del PDF ficticio (por gestión documental), el subido aparece, el auxiliar autorizado lo ve, descargar es un PDF y descargar sin token 401 (Isaac) |
| 11 Lectura de documentos | 12 | Nuevas: lista (arreglo plano, `por_confirmar`, sin `archivo_path`), obtener por rol, asesor 2 ajeno 404, descarga adjunta, id inválido 400, que la revisión y la subida de Isaac todavía no existan (404) y el catálogo |
| 12 Administrador financiero | 4 | Nuevas: 403 en listar, obtener, descargar y el catálogo |

Son 22 peticiones de Isaac con sus pruebas (una con una prueba menos: ya no exige `por_confirmar` en la subida), 1 de login nuevo y 16 nuevas.

## Cómo correrla
Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones aplicadas y Node 24.9 o superior
(el repo usa `@nestjs/common` v12, solo ESM). Los datos y las credenciales los siembra el sembrador compartido
`scripts/postman/avisos/sembrar.mjs`; los archivos que genera se guardan **fuera del repositorio**. La subida del PDF ficticio
(`archivos/documento-ficticio.pdf`) crea un documento y un archivo del cliente sembrado: el sembrador borra al cliente, pero no
su fila de documento ni el archivo; bórralos antes de limpiar (consulta de abajo) y revisa la carpeta de almacenamiento.

```powershell
$env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
# 1. API contra esa base, por ejemplo con PORT=3099 (el prefijo global es /api)
# 2. sembrar
node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla.json --entorno $env:TEMP\entorno.json --base-url http://localhost:3099/api
# 3. generar y correr (el ThrottlerGuard global permite 5 solicitudes por minuto por IP: de ahí el retardo; --working-dir
#    para que encuentre el archivo ficticio)
node scripts/postman/clientes-documentos-lectura/generar-coleccion.mjs RUTA\coleccion-de-isaac.json $env:TEMP\coleccion.json --semilla $env:TEMP\semilla.json
npx newman run $env:TEMP\coleccion.json -e $env:TEMP\entorno.json --delay-request 12500 --working-dir scripts/postman/clientes-documentos-lectura
# 4. borrar los documentos de la corrida y limpiar lo sembrado
#    delete from documentos_clientes where cliente_id in (select id from clientes where apellido_paterno like 'AVINEWMAN-%');
node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla.json
```
