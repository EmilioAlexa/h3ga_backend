-- Índices de apoyo para las consultas de Finanzas y de las tareas de auxiliares por asesor, cliente y auxiliar.
-- Aprobado por Gael en el chat; solo índices, sin cambios de columnas ni constraints.
--
-- Verificado antes de crearlos (migraciones y base limpia con todas las migraciones aplicadas): contratos solo
-- tenía contratos_pkey y uq_contratos_folio_normalizado, y tareas_auxiliar solo tareas_auxiliar_pkey; ningún
-- índice simple ni compuesto empieza por asesor_id, cliente_id o auxiliar_id, así que ninguno se repite.
-- IF NOT EXISTS: se puede reaplicar sin fallar. No modifica ni borra datos, columnas ni restricciones.

CREATE INDEX IF NOT EXISTS "idx_contratos_asesor_id" ON "contratos" ("asesor_id");
CREATE INDEX IF NOT EXISTS "idx_contratos_cliente_id" ON "contratos" ("cliente_id");
CREATE INDEX IF NOT EXISTS "idx_tareas_auxiliar_cliente_id" ON "tareas_auxiliar" ("cliente_id");
CREATE INDEX IF NOT EXISTS "idx_tareas_auxiliar_auxiliar_id" ON "tareas_auxiliar" ("auxiliar_id");
