ALTER TABLE "documentos_clientes"
  ADD COLUMN "eliminado_en" TIMESTAMPTZ(6),
  ADD COLUMN "eliminado_por" UUID;

ALTER TABLE "documentos_clientes"
  ADD CONSTRAINT "fk_documentos_clientes_eliminado_por"
  FOREIGN KEY ("eliminado_por") REFERENCES "usuarios"("id")
  ON DELETE NO ACTION ON UPDATE NO ACTION;
