# RF-50: documentos de Servicios Complementarios

Fuente: especificación de endpoints documentales de Servicios Complementarios entregada para esta tarea. El archivo `docs/modulos/servicios-complementarios.md` citado por `AGENTS.md` no está en este checkout. Este módulo usa `servicios_complementarios_tramite`, `servicios_complementarios_documentos` y `documentos_clientes`; ninguna tabla de Finanzas participa.

Todos los endpoints están bajo `/gestion/servicios-complementarios`, requieren JWT y rol `asesor`, y validan que el asesor sea dueño del cliente de la solicitud. `:id` y `:documentoId` son UUID. Las claves internas de almacenamiento no se devuelven.

| Método | Ruta | Resultado |
| --- | --- | --- |
| GET | `/solicitudes/:id/documentos` | Arreglo de vínculos `{id, creado_el, documento}`; `id` es el vínculo y `documento.id` es el documento. |
| POST | `/solicitudes/:id/documentos` | Vincula un documento existente mediante `{ "documento_id": "<uuid>" }`. |
| DELETE | `/solicitudes/:id/documentos/:documentoId` | Desvincula sin borrar el registro ni el archivo; 204. |
| GET | `/solicitudes/:id/documentos/:documentoId/descargar` | Archivo adjunto. |
| POST | `/solicitudes/:id/documentos/subir` | Multipart; crea documento y vínculo; 201. |
| PATCH | `/solicitudes/:id/documentos/:documentoId` | Multipart; cambia tipo y opcionalmente archivo; 200. |
| DELETE | `/solicitudes/:id/documentos/:documentoId/eliminar` | Confirmación JSON; elimina vínculo, registro y archivo; 204 solo al terminar. |

El catálogo seleccionable para el frontend es `GET /catalogos/tipos-documento`. Devuelve un arreglo de `{id: number, nombre: string, grupo: string, orden: number}` desde `tipo_documento`, filtrado por la matriz documental existente. La migración local del catálogo debe estar aplicada antes de probarlo contra la base.

## Entradas exactas

Subida: `multipart/form-data` con `tipo_documento_id` (entero obligatorio), `cliente_id` (UUID obligatorio y debe coincidir con la solicitud) y `archivo` (PDF, JPG o PNG obligatorio, máximo 10 MiB, firma y extensión válidas). Edición: los dos identificadores obligatorios y `archivo` opcional. El archivo nuevo reemplaza el anterior; sin archivo nuevo solo cambia el tipo. El cliente propietario y la clave de almacenamiento no son editables.

```ts
const form = new FormData()
form.append('tipo_documento_id', String(tipoDocumentoId))
form.append('cliente_id', clienteId)
form.append('archivo', archivo) // omitir en PATCH si solo cambia el tipo
await fetch(`/api/gestion/servicios-complementarios/solicitudes/${solicitudId}/documentos/subir`, {
  method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form,
})
```

Para eliminar definitivamente: `DELETE /gestion/servicios-complementarios/solicitudes/:id/documentos/:documentoId/eliminar`, `Content-Type: application/json`, cuerpo `{ "confirmar": true }`. El endpoint de desvinculación no recibe ese cuerpo y conserva el archivo.

La respuesta 201 contiene `{id, creado_el, documento}`. La respuesta 200 de edición es el documento con `id`, `cliente_id`, `tipo_documento_id`, `nombre_archivo_original`, `mime_type`, `estatus`, `numero_referencia`, `fecha_carga`, `observaciones` y `tipo_documento: {nombre}`. Si la edición confirmó el nuevo archivo pero la limpieza del anterior falló, agrega `limpieza_archivo_anterior_pendiente: true` y registra la clave anterior para conciliación interna. La respuesta 204 no tiene cuerpo.

## Consistencia y reintentos

La subida guarda el archivo mediante `DocumentStorageService` y crea registro y vínculo en una transacción Prisma. Si el proveedor informa una escritura ambigua, `DocumentStorageService.save()` intenta borrar y comprobar la ausencia del objeto. Si la transacción falla después del guardado, el módulo también borra y comprueba la ausencia del archivo nuevo. La edición conserva el archivo anterior hasta confirmar la actualización; si esta falla, limpia el archivo nuevo.

La eliminación definitiva marca primero el documento con `eliminado_en` y `eliminado_por` en una transacción. Las lecturas y vínculos del módulo excluyen documentos marcados. Una segunda transacción bloquea el registro, usa `removeStrict()` y comprueba que el archivo ya no exista antes de borrar el vínculo y el registro. El bloqueo impide crear una nueva referencia entre la comprobación y el borrado físico. Un fallo físico o de persistencia final responde 503 y deja la marca y la clave para reintentar. Los documentos confirmados, ligados a etapas, envíos o múltiples solicitudes se rechazan con 409. Un reintento después de un 204 ya confirmado devuelve 404 porque el registro dejó de existir.

La migración aditiva `20261215010000_documentos_clientes_eliminacion_logica` ya existe en el árbol local y debe aplicarse antes de usar este flujo contra PostgreSQL. No se aplicó durante esta tarea: la base de pruebas también tiene dos migraciones de catálogo previas pendientes. El reemplazo cuyo archivo anterior no pudo borrarse requiere conciliación operativa; todavía no hay cola persistente de limpieza ni proceso automático para ese caso.
