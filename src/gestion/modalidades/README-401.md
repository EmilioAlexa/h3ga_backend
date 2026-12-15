# Modalidades 4.0.1: estado de los contratos

Registro histórico de la etapa 4.0.1. El estado vigente se documenta en `README-402.md`.

La solicitud 4.0.1 aprueba seis fases y ocho estados. La especificación anterior `docs/03-endpoints/modalidades-pension.md` describe cinco fases y Concluido separado; queda superada en este punto. La persistencia del nuevo seguimiento requiere autorización de esquema, migración y catálogos.

Todas las rutas usan el prefijo `/api/gestion/modalidades`, JWT y rol `asesor`. Validan cliente propio y modalidad asignada. `GET /api/catalogos/tipos-documento` sigue siendo el catálogo documental general.

| Método y ruta relativa | Entrada | Respuesta y estado actual |
| --- | --- | --- |
| `GET /clientes/:clienteId` | UUID | Cliente, seguimiento y documentos del expediente |
| `GET /clientes/:clienteId/modalidades/:modalidad/documentos` | Modalidad | Metadatos sin clave de almacenamiento |
| `POST /clientes/:clienteId/modalidades/:modalidad/documentos` | Multipart: `archivo`, `tipo_documento_id` obligatorios | 201, metadatos del documento |
| `PATCH /clientes/:clienteId/modalidades/:modalidad/documentos/:documentoId` | Multipart: uno o más de `tipo_documento_id`, `nombre_archivo_original`, `modalidad_destino`, `archivo` | 200, metadatos del mismo documento |
| `DELETE /clientes/:clienteId/modalidades/:modalidad/documentos/:documentoId` | Sin cuerpo | 409 hasta autorizar eliminado lógico |
| `GET /clientes/:clienteId/modalidades/:modalidad/documentos/:documentoId/visualizar` | UUID | Binario en línea para PDF/JPG/PNG, Word adjunto |
| `GET /clientes/:clienteId/modalidades/:modalidad/documentos/:documentoId/descargar` | UUID | Binario adjunto |

La subida y el reemplazo validan PDF, JPG, PNG, DOC y DOCX, máximo 10 MiB, extensión, MIME y firma. El tipo debe existir en el catálogo general. El origen documental es la modalidad de la ruta; `modalidad_destino` debe estar asignada al mismo cliente. El nombre visible conserva extensión compatible y rechaza rutas, caracteres peligrosos y controles. `cliente_id`, `fase_id`, `observaciones` y `numero_referencia` no se aceptan en los formularios. Un documento confirmado o referenciado en envíos o servicios complementarios no admite edición. Los errores son 400, 401, 403, 404, 409, 413 o 503 según validación, acceso, conflicto, tamaño o almacenamiento.

El reemplazo guarda primero el nuevo archivo y actualiza después el registro. Nunca elimina el archivo anterior; ante resultado incierto de base de datos, tampoco elimina el nuevo. Puede requerirse conciliación de un archivo sin referencia porque PostgreSQL y el almacenamiento no comparten transacción distribuida.

El eliminado lógico, su filtro en consultas activas, las seis fases, los ocho estados y su sincronización **siguen pendientes**. `DELETE` devuelve 409 para impedir la eliminación física actual. La respuesta 204 queda reservada para el eliminado lógico autorizado.
