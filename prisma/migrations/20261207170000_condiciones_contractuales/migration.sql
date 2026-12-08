-- Contractual conditions only. Nullable, no defaults, no backfill.
BEGIN;
ALTER TABLE "contratos"
  ADD COLUMN "monto_total_pactado" NUMERIC(18,2),
  ADD COLUMN "fecha_termino_estimada" DATE,
  ADD COLUMN "plazo_indefinido" BOOLEAN;
ALTER TABLE "contratos"
  ADD CONSTRAINT "ck_contratos_monto_total_pactado_no_negativo"
  CHECK ("monto_total_pactado" IS NULL OR "monto_total_pactado" >= 0);
COMMIT;
