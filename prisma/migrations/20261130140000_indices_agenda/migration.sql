-- Índices de apoyo de la agenda (los de db/migrations/202610301008_indices.sql del backend de Isaac).
-- GET /agenda y los avisos de citas filtran los eventos por asesor y por cliente (con su alcance de clientes);
-- hoy eventos_agenda solo tiene la llave primaria. El índice por fecha lo crea la migración de avisos.
-- IF NOT EXISTS: no falla si ya existen. Solo agrega índices; no modifica ni borra datos ni columnas.

CREATE INDEX IF NOT EXISTS "idx_eventos_agenda_asesor_id" ON "eventos_agenda" ("asesor_id");
CREATE INDEX IF NOT EXISTS "idx_eventos_agenda_cliente_id" ON "eventos_agenda" ("cliente_id");
