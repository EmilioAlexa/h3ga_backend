BEGIN;

CREATE TABLE "eliminaciones_archivos_finanzas" (
  "tipo" varchar(12) NOT NULL CHECK ("tipo" IN ('documento', 'evidencia')),
  "archivo_id" uuid NOT NULL,
  "expediente_id" uuid NOT NULL,
  "actor_id" uuid NOT NULL,
  "nombre" text,
  "motivo" varchar(1000) NOT NULL CHECK (length(btrim("motivo")) > 0),
  "solicitado_en" timestamptz(6) NOT NULL DEFAULT now(),
  "eliminado_en" timestamptz(6),
  "clave_privada" text,
  "ambito_storage" varchar(64),
  "intentos" integer NOT NULL DEFAULT 0 CHECK ("intentos" >= 0),
  "ultimo_fallo_en" timestamptz(6),
  "ultimo_error" varchar(32) CHECK ("ultimo_error" IN ('ambito_distinto', 'storage_timeout', 'storage_sin_permiso', 'storage_no_verificado')),
  PRIMARY KEY ("tipo", "archivo_id"),
  CONSTRAINT "ck_eliminacion_archivo_pendiente" CHECK (
    ("eliminado_en" IS NULL AND "clave_privada" IS NOT NULL AND "ambito_storage" IS NOT NULL) OR
    ("eliminado_en" IS NOT NULL AND "clave_privada" IS NULL AND "ambito_storage" IS NULL))
);
CREATE INDEX "ix_eliminaciones_archivos_expediente" ON "eliminaciones_archivos_finanzas" ("tipo", "expediente_id");

COMMIT;
