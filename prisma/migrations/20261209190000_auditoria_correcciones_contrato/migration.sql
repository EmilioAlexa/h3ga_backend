-- PROPUESTA: requiere autorización posterior. No transforma datos existentes.
CREATE TABLE "historial_correcciones_contrato" (
 "id" UUID NOT NULL DEFAULT gen_random_uuid(),
 "contrato_id" UUID NOT NULL,
 "cambiado_por" UUID NOT NULL,
 "fecha_cambio" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "motivo" VARCHAR(1000) NOT NULL,
 "solicitud_id" UUID NOT NULL,
 "version_anterior" CHAR(64) NOT NULL,
 "huella_solicitud" CHAR(64) NOT NULL,
 "cambios" JSONB NOT NULL,
 CONSTRAINT "historial_correcciones_contrato_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "ck_correccion_contrato_motivo" CHECK(length(btrim("motivo"))>0),
 CONSTRAINT "ck_correccion_contrato_cambios" CHECK(jsonb_typeof("cambios")='object' AND "cambios"<>'{}'::jsonb),
 CONSTRAINT "fk_correccion_contrato" FOREIGN KEY ("contrato_id") REFERENCES "contratos"("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
 CONSTRAINT "fk_correccion_contrato_actor" FOREIGN KEY ("cambiado_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX "uq_correccion_contrato_solicitud" ON "historial_correcciones_contrato"("contrato_id","solicitud_id");
CREATE INDEX "ix_correccion_contrato_fecha" ON "historial_correcciones_contrato"("contrato_id","fecha_cambio");
