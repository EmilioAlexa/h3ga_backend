-- Auditoría independiente del ciclo de vida de Receptores. No altera relaciones financieras.
BEGIN;
CREATE TABLE public.historial_receptores_dispersion (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receptor_id UUID NOT NULL,
  concepto_id SMALLINT NOT NULL,
  operacion VARCHAR(16) NOT NULL CHECK (operacion IN ('editar','reactivar','eliminar')),
  actor_id UUID NOT NULL,
  fecha TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  motivo VARCHAR(1000) CHECK (motivo IS NULL OR length(btrim(motivo)) > 0),
  anterior JSONB NOT NULL CHECK (jsonb_typeof(anterior)='object'),
  posterior JSONB NOT NULL CHECK (jsonb_typeof(posterior) IN ('object','null'))
);
-- Identificadores históricos SIN FK: los eventos sobreviven a la eliminación de entidades.
CREATE INDEX ix_historial_receptores_fecha
  ON public.historial_receptores_dispersion (receptor_id, fecha);
COMMIT;
