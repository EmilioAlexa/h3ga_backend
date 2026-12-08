# Sub-colección Newman: documento recibido y dashboard con estatus nulo

Cubre dos cambios aprobados por Gael:

- **A.** `PATCH /clientes/:clienteId/documentos/:documentoId/recibido` marca un documento como recibido (estatus `si`). Mismas reglas
  de rol que la subida: asesor dueño y auxiliar con autorización activa; el administrador (supervisor) y el administrador financiero
  reciben 403. Sin cuerpo, idempotente, 409 si el cliente está pausado. No registra quién ni cuándo: la tabla no tiene columnas para eso.
- **B.** El dashboard cuenta los documentos con estatus nulo como `por_confirmar` (conteos, resumen y lista de pendientes).

A diferencia de las demás sub-colecciones, **no se deriva de la colección de Isaac**: la ruta es nueva de este repo, así que las 21
peticiones son nuevas y los logins los arma el generador con las variables del sembrador compartido (`scripts/postman/avisos/sembrar.mjs`).

| Carpeta | Peticiones |
|---|---|
| 00 Acceso | 5 logins (asesor 1, asesor 2, auxiliar, supervisor, administrador financiero) |
| 01 Preparación y dashboard con estatus nulo (B) | 2 subidas (una sin estatus por gestión documental, otra `por_confirmar`), lectura del nulo y dashboard (2 por confirmar, 0 en si) |
| 02 Permisos y errores (A) | 401, 403 financiero y supervisor, 404 asesor ajeno, 400 id no UUID, 404 inexistente, y que nada cambió |
| 03 Marcar recibido (A) | asesor 200, repetir (idempotente), auxiliar autorizado 200, lectura y dashboard (0 por confirmar, 2 en si) |

## Cómo correrla
Igual que las demás: base **de pruebas local** con las migraciones aplicadas, API con `PORT=3099`, sembrar, generar, correr y limpiar.
El archivo ficticio está en `archivos/`, por eso `--working-dir`.

```powershell
$env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla.json --entorno $env:TEMP\entorno.json --base-url http://localhost:3099/api
node scripts/postman/clientes-documentos-recibido/generar-coleccion.mjs $env:TEMP\coleccion.json --semilla $env:TEMP\semilla.json
npx newman run $env:TEMP\coleccion.json -e $env:TEMP\entorno.json --delay-request 12500 --working-dir scripts/postman/clientes-documentos-recibido
# borrar los documentos de la corrida y limpiar lo sembrado
#    delete from documentos_clientes where cliente_id in (select id from clientes where apellido_paterno like 'AVINEWMAN-%');
node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla.json
```
Resultado verificado: 21 peticiones, 41 aserciones, 0 fallos.
