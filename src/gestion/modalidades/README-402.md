# Modalidades 4.0.2: contratos y despliegue pendiente

> Documento histórico de la etapa 4.0.2. El contrato vigente y el despliegue aplicado se describen en [README-4042.md](README-4042.md).

## Seguimiento

`GET /api/gestion/modalidades/catalogos` consulta `fase_modalidad` y `estatus_tramite` y exige seis fases ordenadas (Prospecto, Documentación, En análisis, Cotización, Autorizado, Concluido) y ocho estados con esos seis nombres más No procede y No interesado. Devuelve identificadores reales, `terminal` para Concluido y `alternativo` para los dos estados de cancelación. No se insertaron catálogos. Hasta que existan los registros, devuelve 409. Los estados compartidos anteriores se conservan; las referencias históricas a ellos requieren conciliación de datos antes de que todas las consultas de seguimiento funcionen con el nuevo contrato.

`PATCH /clientes/:clienteId/modalidades/:modalidad` admite `fase_id`, `estatus_id`, `fecha_cita_imss` y `ultimo_salario_diario_registrado` en JSON. Un cambio de fase establece el estado normal correspondiente; un estado normal establece su fase. Dos valores normales incompatibles producen 400 y la transacción no escribe. No procede y No interesado conservan la fase previa y pueden alternarse. Una fase o estado normal reactiva la misma modalidad. Se permiten saltos y retrocesos desde Concluido. La respuesta contiene el seguimiento individual confirmado. JWT, rol asesor, cliente propio y modalidad asignada son obligatorios. Los errores principales son 400, 401, 403, 404 y 409.

`GET /clientes` conserva filtros y paginación. `GET /clientes/:clienteId` y `GET /clientes/:clienteId/modalidades/:modalidad` conservan el seguimiento individual. Cada aplicación expone `estado_general`, calculado sin columna. CANCELADO significa todas alternativas; FINALIZADO, todas concluidas o alternativas y al menos una concluida; PENDIENTE, todas en análisis o una sola en Prospecto; EN PROCESO cubre cualquier otra combinación activa, según aclaración del responsable. Una aplicación vacía o con estado desconocido devuelve `null`. Los documentos de las consultas activas excluyen `eliminado_en` distinto de nulo.

## Documentos

Las rutas siguen el prefijo `/api/gestion/modalidades` y exigen JWT, rol asesor, cliente propio y modalidad asignada. El tipo se obtiene del catálogo general `GET /api/catalogos/tipos-documento`.

| Método | Ruta relativa | Entrada y respuesta |
| --- | --- | --- |
| GET | `/clientes/:clienteId/modalidades/:modalidad/documentos` | Metadatos activos de esa modalidad; 200 |
| POST | `/clientes/:clienteId/modalidades/:modalidad/documentos` | Multipart `archivo`, `tipo_documento_id`; 201 |
| PATCH | `/clientes/:clienteId/modalidades/:modalidad/documentos/:documentoId` | Multipart con tipo, nombre, modalidad destino o archivo opcional; 200 |
| DELETE | `/clientes/:clienteId/modalidades/:modalidad/documentos/:documentoId` | Sin cuerpo; marca `eliminado_en` y `eliminado_por`; 204 incluso si ya estaba eliminado |
| GET | `…/documentos/:documentoId/visualizar` | Archivo activo en línea para PDF o imagen; 200 |
| GET | `…/documentos/:documentoId/descargar` | Archivo activo como adjunto; 200 |

La carga y el reemplazo validan extensión, MIME, firma y límite de 10 MiB. La edición conserva id y cliente; la modalidad destino debe estar asignada. Documentos confirmados o referenciados siguen protegidos frente a edición. DELETE sí permite esos casos: bloquea cliente y documento, conserva registro, archivo y referencias, y repeticiones conservan fecha y actor originales. Las lecturas y operaciones ordinarias filtran eliminados. Errores documentales: 400, 401, 403, 404, 409, 413 y 503 según el caso.

## Dependencias antes de usar contra PostgreSQL

La migración preparada `20261215010000_documentos_clientes_eliminacion_logica` añade únicamente `eliminado_en`, `eliminado_por` y la clave foránea al usuario. No se ejecutó. La base actual carece de esas columnas: las consultas filtradas fallarán hasta aplicarla. Se generó el cliente Prisma sin conectar a bases. No se prepararon inserciones de fases ni estados porque están prohibidas en esta etapa. Deben incorporarse los registros reales a los catálogos y conciliar los identificadores históricos de seguimiento antes de probar o integrar con la base local. Las pruebas de esta etapa usan mocks y no validan PostgreSQL real.
