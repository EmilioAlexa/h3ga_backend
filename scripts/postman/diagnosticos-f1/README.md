# Sub-colección Newman: F1 por pasos (diagnóstico especializado)

La colección se deriva de la colección de pruebas integrales del backend de Isaac
(`docs/pruebas-integrales/postman/coleccion.json` en `Isaac-Hernandez-A/h3ga-backend`, 464 peticiones). **No se edita
la colección de Isaac**: `generar-coleccion.mjs` solo la lee y escribe otro archivo. Es independiente de las demás
sub-colecciones.

Cubre el primer lote del F1: **cabecera** (`GET`, `POST` y `PATCH /clientes/:id/diagnostico`), los **8 catálogos**, las **11 listas**
completas (`GET` y `PUT /clientes/:id/diagnostico/<lista>`), la **recuperación de semanas** y la **Modalidad 40 retroactiva**, y el
**avance automático de la etapa 1**. Necesita en la API los tres PR de ese lote (cabecera y catálogos, listas, recuperación y avance).
**Deja fuera** situación patrimonial, escenarios, plan de acción, periodos de inconsistencias y el PDF (otros lotes) y la regla D3
(actualizar `clientes.semanas_imss_reconocidas`): una petición nueva comprueba que enviar ese campo da 400.

## Qué contiene (182 peticiones)

| Carpeta | Peticiones | Origen |
|---|---|---|
| 00 Acceso | 5 | Los 4 logins de Isaac (aquí `POST /auth/login` responde 201 y la prueba acepta 200 o 201) y, nueva, el del administrador financiero |
| 02 Matriz de acceso (F1: cabecera, listas, análisis y catálogos) | 111 | Las 37 rutas del lote por rol: asesor, auxiliar y supervisor (= administrador) (Isaac) |
| 06 F1 por pasos | 53 | 19 pasos de Isaac (POST, etapa 1, objetivos, PATCH, documentos, inconsistencias, recuperación, retroactivo, criterios, estrategias, avance) y 34 nuevas intercaladas |
| 12 Administrador financiero | 13 | Nuevas: 403 en la cabecera, listas, análisis y catálogos |

Son 134 peticiones de Isaac con sus pruebas, 1 de login nuevo y 47 nuevas. El F1 es solo del asesor (el auxiliar y el
administrador reciben 403); los catálogos también los leen el auxiliar y el administrador.

## Cómo correrla
Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones aplicadas y Node 24.9 o superior
(el repo usa `@nestjs/common` v12, solo ESM). Los datos y las credenciales los siembra el sembrador compartido
`scripts/postman/avisos/sembrar.mjs`; los archivos que genera se guardan **fuera del repositorio**. La corrida crea el diagnóstico del
cliente sembrado y sus listas; el sembrador borra al cliente pero no esas filas, así que bórralas antes de limpiar (consulta de abajo).

```powershell
$env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
# 1. API contra esa base, por ejemplo con PORT=3099 (el prefijo global es /api)
# 2. sembrar
node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla.json --entorno $env:TEMP\entorno.json --base-url http://localhost:3099/api
# 3. generar y correr (el ThrottlerGuard global permite 5 solicitudes por minuto por IP: de ahí el retardo; son ~40 minutos)
node scripts/postman/diagnosticos-f1/generar-coleccion.mjs RUTA\coleccion-de-isaac.json $env:TEMP\coleccion.json --semilla $env:TEMP\semilla.json
npx newman run $env:TEMP\coleccion.json -e $env:TEMP\entorno.json --delay-request 12500
# 4. borrar lo que cuelga del diagnóstico de los clientes de la corrida y limpiar lo sembrado
#    (las tablas de listas, los análisis, el diagnóstico y el historial de las etapas que el avance movió)
#    delete from diagnostico_objetivos where diagnostico_id in (select d.id from diagnostico_especializado d join clientes c on c.id = d.cliente_id where c.apellido_paterno like 'AVINEWMAN-%');
#    (igual con diagnostico_estrategias_recomendadas, diagnostico_inconsistencias_generales, diagnostico_objetivos_m10, diagnostico_objetivos_m40,
#     diagnostico_documentos, modalidad10_criterios, modalidad40_criterios; con recuperacion_gestiones y recuperacion_evidencias por analisis_id;
#     con retroactivo_evaluacion_conveniencia por retroactivo_id; luego analisis_recuperacion_semanas, analisis_modalidad40_retroactivo y
#     diagnostico_especializado)
node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla.json
```
