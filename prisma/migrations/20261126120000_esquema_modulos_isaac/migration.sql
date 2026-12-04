-- Esquema de los módulos de Isaac (cruce Isaac vs Prisma, sección 1).
-- Solo agrega; no elimina ni modifica columnas existentes.
-- Pendiente de decisión (no incluido): usuarios.contrasena_hash vs password_hash.

-- Columna de escenarios de Modalidad 10.
ALTER TABLE "escenario_pension" ADD COLUMN "meses_modalidad_10" SMALLINT;

-- Escenarios: máximo 3 por diagnóstico, con orden 1 a 3 sin repetirse.
-- (definición copiada de db/migrations/202611111000_f1_guardado_por_pasos.sql de Isaac;
-- la columna que referencia el diagnóstico es diagnostico_f1_id). Prisma no expresa el CHECK.
CREATE UNIQUE INDEX "uq_escenario_pension_orden" ON "escenario_pension"("diagnostico_f1_id", "orden");
ALTER TABLE "escenario_pension" ADD CONSTRAINT "ck_escenario_pension_orden" CHECK ("orden" BETWEEN 1 AND 3);

-- Tipo de asesor del usuario.
ALTER TABLE "usuarios" ADD COLUMN "tipo_asesor_id" SMALLINT;
CREATE INDEX "idx_usuarios_tipo_asesor_id" ON "usuarios"("tipo_asesor_id");
ALTER TABLE "usuarios" ADD CONSTRAINT "fk_usuarios_tipo_asesor" FOREIGN KEY ("tipo_asesor_id") REFERENCES "tipos_asesor"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Documentos requeridos del diagnóstico F1.
CREATE TABLE "tipo_documento_diagnostico" (
    "id" SMALLSERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    CONSTRAINT "tipo_documento_diagnostico_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "tipo_documento_diagnostico_nombre_key" ON "tipo_documento_diagnostico"("nombre");

INSERT INTO "tipo_documento_diagnostico" ("nombre") VALUES
  ('Constancia de semanas cotizadas IMSS'),
  ('Reporte de semanas cotizadas'),
  ('Historial laboral IMSS'),
  ('Estado de cuenta AFORE'),
  ('Comprobantes de pagos Modalidad 10'),
  ('Resoluciones, negativas o trámites previos'),
  ('Recibos de nómina / pruebas laborales'),
  ('Semanas ISSSTE o portabilidad'),
  ('Comprobantes de pagos Modalidad 40 / 40 retroactivo');

CREATE TABLE "diagnostico_documentos" (
    "diagnostico_id" UUID NOT NULL,
    "tipo_documento_id" SMALLINT NOT NULL,
    "recibido" BOOLEAN,
    "observaciones" TEXT,
    CONSTRAINT "diagnostico_documentos_pkey" PRIMARY KEY ("diagnostico_id", "tipo_documento_id")
);
ALTER TABLE "diagnostico_documentos" ADD CONSTRAINT "fk_diagnostico_documentos_diagnostico" FOREIGN KEY ("diagnostico_id") REFERENCES "diagnostico_especializado"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "diagnostico_documentos" ADD CONSTRAINT "fk_diagnostico_documentos_tipo" FOREIGN KEY ("tipo_documento_id") REFERENCES "tipo_documento_diagnostico"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
