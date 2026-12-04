-- Índices de apoyo de clientes: asesor_id (filtro de casi todo el módulo de gestión y de Ruta) y unicidad de la CURP.
-- NO MERGEAR hasta el OK escrito de Gael (dueño de Finanzas): toca la tabla clientes.
--
-- No cambia columnas ni constraints existentes ni borra o modifica datos.
--  1. idx_clientes_asesor_id: btree sobre clientes.asesor_id (no existía ningún índice que lo cubriera).
--  2. uq_clientes_curp_normalizada: índice ÚNICO PARCIAL sobre la CURP normalizada (mayúsculas y sin espacios en los
--     extremos). Ignora los NULL y los vacíos, así que varios clientes sin CURP siguen siendo válidos. Rechaza un
--     duplicado aunque difiera en mayúsculas o espacios.
-- Prisma no expresa índices sobre expresión ni parciales: el segundo no aparecerá en `prisma migrate diff` (desfase
-- aceptado, igual que los índices únicos parciales de avisos). El primero sí está declarado en schema.prisma.
--
-- Antes de crear el índice único, un bloque DO revisa si ya hay CURP duplicadas. Si las hay, ABORTA con un mensaje claro
-- y la lista de ids para corregirlos a mano y volver a ejecutar la migración (no se borra nada). Es idempotente:
-- reaplicarla no falla (IF NOT EXISTS).

DO $$
DECLARE
  grupos BIGINT;
  detalle TEXT;
BEGIN
  SELECT count(*), string_agg(g.linea, E'\n' ORDER BY g.curp_norm)
    INTO grupos, detalle
  FROM (
    SELECT n.curp_norm,
           n.curp_norm || ' (' || count(*) || ' clientes): ' || string_agg(n.id::text, ', ' ORDER BY n.id) AS linea
    FROM (
      SELECT c.id, upper(btrim(c.curp)) AS curp_norm
      FROM clientes c
      WHERE c.curp IS NOT NULL AND btrim(c.curp) <> ''
    ) n
    GROUP BY n.curp_norm
    HAVING count(*) > 1
  ) g;

  IF grupos > 0 THEN
    RAISE EXCEPTION E'No se puede crear uq_clientes_curp_normalizada: hay % CURP duplicada(s) (comparadas en mayúsculas y sin espacios en los extremos). Corrígelas manualmente (unifica o corrige el dato) y vuelve a ejecutar la migración. CURP (clientes): ids\n%',
      grupos, detalle;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_clientes_asesor_id ON clientes (asesor_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_clientes_curp_normalizada
  ON clientes (upper(btrim(curp)))
  WHERE curp IS NOT NULL AND btrim(curp) <> '';
