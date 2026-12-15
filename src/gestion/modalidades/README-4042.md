# Modalidades: contrato posterior a 4.0.4.2

## Estructura y despliegue

`fase_modalidad` contiene Prospecto, Documentación, En análisis, Cotización, Autorizado y Concluido. `estatus_modalidad` contiene esos seis estados vinculados mediante `fase_id`, más No procede y No interesado con `fase_id = NULL`. Las columnas existentes `modalidades_aplicacion.estatus_m10_id`, `estatus_m40_id` y `estatus_m40r_id` referencian el catálogo propio. `estatus_tramite` conserva sus nueve estados compartidos. La fase y el estado individuales se guardan en `modalidades_aplicacion`; fecha IMSS, salario y auditoría individuales se guardan en `modalidades_seguimiento`.

La migración `20261215150000_estatus_modalidad_independiente` crea el catálogo propio, incorpora Concluido, concilia estados antiguos inequívocos por fase y redirige las tres claves foráneas dentro de una transacción. Abortará si encuentra estados históricos ambiguos; en otra instalación se deben inspeccionar y conciliar esos registros antes de aplicarla. En la base local `h3ga_gestion_pruebas` se aplicó el 15 de diciembre de 2026. Requiere desplegar el cliente Prisma y el backend actualizados junto con la migración.

## Reglas y endpoints

Todas las rutas bajo `/api/gestion/modalidades` requieren JWT y rol asesor. Las rutas de cliente validan pertenencia y modalidad asignada. Errores comunes: 400 por entrada o pareja incompatible, 401/403 por acceso, 404 por recurso ajeno y 409 por catálogo o datos persistidos inconsistentes.

| Método | Ruta relativa | Entrada / respuesta |
| --- | --- | --- |
| GET | `/catalogos` | `{fases:[{id,nombre,orden}],estatus:[{id,nombre,fase_id,terminal,alternativo}]}` |
| GET | `/clientes` | Filtros `page`, `limit`, `q`, `modalidad`, `combinacion`, `estatus_id`, fechas y orden; `{data,pagination}`. El ID de estado corresponde a `estatus_modalidad`. |
| GET | `/clientes/:clienteId` | Perfil, seguimiento, agenda y documentos activos. |
| PUT | `/clientes/:clienteId/modalidades` | JSON `modalidades` (una o dos); nuevas selecciones inician en Prospecto. |
| GET | `/clientes/:clienteId/modalidades/:modalidad` | Seguimiento individual y referencias del diagnóstico. |
| PATCH | `/clientes/:clienteId/modalidades/:modalidad` | JSON opcional `fase_id`, `estatus_id`, `fecha_cita_imss`, `ultimo_salario_diario_registrado`; devuelve seguimiento confirmado. |
| GET | `/clientes/:clienteId/modalidades/:modalidad/documentos` | Documentos activos de esa modalidad. |
| POST | `/clientes/:clienteId/modalidades/:modalidad/documentos` | Multipart `archivo`, `tipo_documento_id`; devuelve metadatos (201). |
| PATCH | `/clientes/:clienteId/modalidades/:modalidad/documentos/:documentoId` | Multipart: tipo, nombre, modalidad destino o archivo opcional; conserva ID. |
| DELETE | `/clientes/:clienteId/modalidades/:modalidad/documentos/:documentoId` | Eliminado lógico idempotente; 204. |
| GET | `…/documentos/:documentoId/visualizar` | PDF/imagen en línea; Word como adjunto. |
| GET | `…/documentos/:documentoId/descargar` | Binario como adjunto. |

La fase elegida establece su estado normal; un estado normal establece su fase relacionada. No procede y No interesado conservan la fase. Se permiten saltos, retrocesos y reactivación desde cualquier estado. El estado general se calcula así: todas alternativas = CANCELADO; todas terminales con una Concluido = FINALIZADO; todas En análisis = PENDIENTE; cualquier otra combinación válida = EN PROCESO. Una modalidad única en Prospecto es EN PROCESO. Los datos persistidos incompatibles producen 409.

Los documentos usan `GET /api/catalogos/tipos-documento`, aceptan PDF/JPG/PNG/DOC/DOCX hasta 10 MiB y validan extensión, MIME y firma. El eliminado lógico conserva registro, archivo y referencias; las lecturas activas lo excluyen. La edición de documentos confirmados o referenciados permanece restringida.

## Validación local (15 de diciembre de 2026)

Se confirmó `current_database() = h3ga_gestion_pruebas` en PostgreSQL local `localhost:5433` antes de escribir. `prisma validate`, generación del cliente, compilación TypeScript y `prisma migrate status` finalizaron correctamente; las 48 migraciones registradas están aplicadas. La suite de Modalidades pasó 114 pruebas unitarias y con mocks; la prueba optativa de bloqueo PostgreSQL pasó al ejecutarse contra la base autorizada. Se ejecutaron solicitudes HTTP reales de las doce rutas de Modalidades y del catálogo general de tipos de documento: catálogo (6/8), lista y detalle, asignación idempotente, consulta y actualización individual, carga, edición, reemplazo, traslado, visualización, descarga y eliminado lógico idempotente. Se comprobaron respuestas 400, 401, 403, 404 y paginación/filtro de estados. Un segundo asesor sintético obtuvo lista vacía y 404 al consultar un cliente ajeno.

La base conserva siete clientes sintéticos con diez seguimientos que cubren las seis fases, los ocho estados individuales y los cuatro estados generales, además de un segundo asesor sin clientes para probar aislamiento. El documento ficticio creado para la prueba quedó eliminado lógicamente y su archivo físico permanece conservado.
