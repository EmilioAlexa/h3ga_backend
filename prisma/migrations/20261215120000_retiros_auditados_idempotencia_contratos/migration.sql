BEGIN;

CREATE TABLE "documentos_contrato_auxiliares" (
  "documento_id" uuid PRIMARY KEY REFERENCES "documentos_contrato"("id")
);

CREATE TABLE "retiros_documentos_contrato" (
  "documento_id" uuid PRIMARY KEY REFERENCES "documentos_contrato"("id"),
  "actor_id" uuid NOT NULL REFERENCES "usuarios"("id"),
  "fecha" timestamptz(6) NOT NULL DEFAULT now(),
  "motivo" varchar(1000) NOT NULL CHECK (length(btrim("motivo")) > 0),
  "sustituto_id" uuid UNIQUE REFERENCES "documentos_contrato"("id"),
  CHECK ("sustituto_id" IS NULL OR "documento_id" <> "sustituto_id")
);

CREATE TABLE "retiros_evidencias_pago" (
  "evidencia_id" uuid PRIMARY KEY REFERENCES "evidencias_pago"("id"),
  "actor_id" uuid NOT NULL REFERENCES "usuarios"("id"),
  "estado_pago_id" smallint NOT NULL REFERENCES "estados_pago"("id"),
  "fecha" timestamptz(6) NOT NULL DEFAULT now(),
  "motivo" varchar(1000) NOT NULL CHECK (length(btrim("motivo")) > 0)
);

ALTER TABLE "evidencias_pago" ADD COLUMN "retiro_manual_id" uuid UNIQUE
  REFERENCES "retiros_evidencias_pago"("evidencia_id");

ALTER TABLE "evidencias_pago" DROP CONSTRAINT "ck_evidencias_vigencia_correccion";
ALTER TABLE "evidencias_pago" ADD CONSTRAINT "ck_evidencias_vigencia_correccion"
  CHECK (("vigente" AND "correccion_sustitucion_id" IS NULL AND "retiro_manual_id" IS NULL)
      OR (NOT "vigente" AND (("correccion_sustitucion_id" IS NULL) <> ("retiro_manual_id" IS NULL))
        AND ("retiro_manual_id" IS NULL OR "retiro_manual_id" = "id")));

CREATE TABLE "solicitudes_alta_contrato" (
  "actor_id" uuid NOT NULL REFERENCES "usuarios"("id"),
  "solicitud_id" uuid NOT NULL,
  "huella" varchar(64) NOT NULL,
  "contrato_id" uuid UNIQUE REFERENCES "contratos"("id"),
  "creado_en" timestamptz(6) NOT NULL DEFAULT now(),
  PRIMARY KEY ("actor_id", "solicitud_id")
);

COMMIT;
