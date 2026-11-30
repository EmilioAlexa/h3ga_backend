-- Índices de apoyo de las etapas del trámite y su historial (los de db/migrations/202610301008_indices.sql del
-- backend de Isaac). Las lecturas por cliente usan el único (cliente_id, etapa_id) que ya existe; estos cubren
-- el resto de los filtros y uniones: etapa del catálogo, estatus, y el historial por etapa (el listado del
-- historial filtra por etapa_tramite_id y ordena por fecha_cambio) y por usuario y estatus.
-- El índice por fecha_compromiso lo crea la migración de avisos.
-- IF NOT EXISTS: no falla si ya existen. Solo agrega índices; no modifica ni borra datos, columnas ni
-- restricciones.

CREATE INDEX IF NOT EXISTS "idx_etapas_tramite_etapa_id" ON "etapas_tramite" ("etapa_id");
CREATE INDEX IF NOT EXISTS "idx_etapas_tramite_estatus_id" ON "etapas_tramite" ("estatus_id");

CREATE INDEX IF NOT EXISTS "idx_etapas_tramite_historial_etapa_tramite_id" ON "etapas_tramite_historial" ("etapa_tramite_id");
CREATE INDEX IF NOT EXISTS "idx_etapas_tramite_historial_estatus_anterior_id" ON "etapas_tramite_historial" ("estatus_anterior_id");
CREATE INDEX IF NOT EXISTS "idx_etapas_tramite_historial_estatus_nuevo_id" ON "etapas_tramite_historial" ("estatus_nuevo_id");
CREATE INDEX IF NOT EXISTS "idx_etapas_tramite_historial_cambiado_por" ON "etapas_tramite_historial" ("cambiado_por");
CREATE INDEX IF NOT EXISTS "idx_etapas_tramite_historial_fecha_cambio" ON "etapas_tramite_historial" ("fecha_cambio");
