-- Unicidad y origen único de los avisos, más índices de apoyo para generarlos y listarlos.
-- Definiciones tomadas del repo de Isaac (db/migrations/202611061000_avisos_indices_unicos.sql,
-- 202610301004_seguimiento_agenda_avisos.sql y 202610301008_indices.sql).
--
-- Los avisos se generan al consultar la bandeja con INSERT ... ON CONFLICT (...) WHERE ... DO NOTHING,
-- que exige estos índices únicos parciales; además impiden duplicados cuando dos consultas llegan a la vez.
-- Son parciales porque exactamente uno de los dos orígenes (etapa_tramite_id o evento_id) está lleno.
-- Prisma no expresa índices parciales ni CHECK: no aparecerán en `prisma migrate diff`.
--
-- No borra ni modifica datos: si ya hay avisos que violan alguna regla, aborta con un mensaje claro
-- para corregirlos a mano y volver a ejecutar la migración.

DO $$
DECLARE
  duplicados_etapa BIGINT;
  duplicados_evento BIGINT;
  origen_invalido BIGINT;
BEGIN
  SELECT count(*) INTO duplicados_etapa FROM (
    SELECT 1 FROM avisos WHERE etapa_tramite_id IS NOT NULL
    GROUP BY etapa_tramite_id, fecha_alerta HAVING count(*) > 1
  ) d;
  SELECT count(*) INTO duplicados_evento FROM (
    SELECT 1 FROM avisos WHERE evento_id IS NOT NULL
    GROUP BY evento_id, fecha_alerta HAVING count(*) > 1
  ) d;
  SELECT count(*) INTO origen_invalido FROM avisos
  WHERE (etapa_tramite_id IS NOT NULL) = (evento_id IS NOT NULL);

  IF duplicados_etapa > 0 OR duplicados_evento > 0 THEN
    RAISE EXCEPTION 'No se pueden crear los índices únicos de avisos: hay % grupo(s) duplicado(s) por (etapa_tramite_id, fecha_alerta) y % por (evento_id, fecha_alerta). Corrígelos manualmente y vuelve a ejecutar la migración.',
      duplicados_etapa, duplicados_evento;
  END IF;
  IF origen_invalido > 0 THEN
    RAISE EXCEPTION 'No se puede crear ck_avisos_un_origen: hay % aviso(s) con ambos orígenes llenos (etapa_tramite_id y evento_id) o ambos vacíos. Corrígelos manualmente y vuelve a ejecutar la migración.',
      origen_invalido;
  END IF;
END
$$;

-- Un aviso por etapa y fecha de alerta.
CREATE UNIQUE INDEX "uq_avisos_etapa_fecha_alerta"
  ON "avisos" ("etapa_tramite_id", "fecha_alerta")
  WHERE "etapa_tramite_id" IS NOT NULL;

-- Un aviso por evento de agenda y fecha de alerta.
CREATE UNIQUE INDEX "uq_avisos_evento_fecha_alerta"
  ON "avisos" ("evento_id", "fecha_alerta")
  WHERE "evento_id" IS NOT NULL;

-- Exactamente uno de los dos orígenes.
ALTER TABLE "avisos"
  ADD CONSTRAINT "ck_avisos_un_origen"
  CHECK (("etapa_tramite_id" IS NOT NULL) <> ("evento_id" IS NOT NULL));

-- Índices de apoyo (como en Isaac): la generación filtra por fecha_compromiso y por fecha del evento.
CREATE INDEX IF NOT EXISTS "idx_etapas_tramite_fecha_compromiso" ON "etapas_tramite" ("fecha_compromiso");
CREATE INDEX IF NOT EXISTS "idx_eventos_agenda_fecha" ON "eventos_agenda" ("fecha");
