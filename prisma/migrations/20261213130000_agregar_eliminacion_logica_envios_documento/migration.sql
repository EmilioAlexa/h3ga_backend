-- AlterTable
ALTER TABLE "envios_documento" ADD COLUMN "eliminado_en" TIMESTAMPTZ(6),
ADD COLUMN "eliminado_por" UUID;

-- AddForeignKey
ALTER TABLE "envios_documento" ADD CONSTRAINT "fk_envios_documento_eliminado_por" FOREIGN KEY ("eliminado_por") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
