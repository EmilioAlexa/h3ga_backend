-- PROPUESTA: ejecutar únicamente con autorización posterior.
-- No altera contratos, estados históricos ni registros financieros.
CREATE TABLE "historial_estados_contrato" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "contrato_id" UUID NOT NULL,
  "estado_anterior_id" SMALLINT NOT NULL,
  "estado_nuevo_id" SMALLINT NOT NULL,
  "cambiado_por" UUID NOT NULL,
  "fecha_cambio" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "motivo" VARCHAR(1000),
  "solicitud_id" UUID NOT NULL,
  CONSTRAINT "historial_estados_contrato_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ck_historial_contrato_cambio" CHECK ("estado_anterior_id" <> "estado_nuevo_id"),
  CONSTRAINT "ck_historial_contrato_motivo" CHECK ("motivo" IS NULL OR length(btrim("motivo")) > 0),
  CONSTRAINT "fk_historial_contrato" FOREIGN KEY ("contrato_id") REFERENCES "contratos"("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
  CONSTRAINT "fk_historial_contrato_estado_anterior" FOREIGN KEY ("estado_anterior_id") REFERENCES "estados_contratos"("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
  CONSTRAINT "fk_historial_contrato_estado_nuevo" FOREIGN KEY ("estado_nuevo_id") REFERENCES "estados_contratos"("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
  CONSTRAINT "fk_historial_contrato_usuario" FOREIGN KEY ("cambiado_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX "uq_historial_contrato_solicitud" ON "historial_estados_contrato"("contrato_id", "solicitud_id");
CREATE INDEX "ix_historial_contrato_fecha" ON "historial_estados_contrato"("contrato_id", "fecha_cambio");
