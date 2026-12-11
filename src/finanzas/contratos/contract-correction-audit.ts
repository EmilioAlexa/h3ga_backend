import { Prisma } from '../../generated/prisma/client';
import { ServiceUnavailableException } from '@nestjs/common';
type Db = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>;
export const CORRECTION_MIGRATION =
  '20261209190000_auditoria_correcciones_contrato';
export class ContractCorrectionAudit {
  constructor(private readonly db: Db) {}
  async available() {
    const rows = await this.db.$queryRaw<{ disponible: boolean }[]>(Prisma.sql`
   SELECT (EXISTS(SELECT 1 FROM public."_prisma_migrations" WHERE migration_name=${CORRECTION_MIGRATION}
    AND finished_at IS NOT NULL AND rolled_back_at IS NULL)
    AND to_regclass('public.historial_correcciones_contrato') IS NOT NULL
    AND (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='historial_correcciones_contrato'
      AND column_name IN ('id','contrato_id','cambiado_por','fecha_cambio','motivo','solicitud_id','version_anterior','huella_solicitud','cambios'))=9
    AND (SELECT count(*) FROM pg_constraint WHERE conrelid=to_regclass('public.historial_correcciones_contrato') AND contype='f')=2
    AND EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='public' AND tablename='historial_correcciones_contrato'
      AND indexname='uq_correccion_contrato_solicitud' AND indexdef LIKE 'CREATE UNIQUE INDEX%')) AS disponible`);
    return rows[0]?.disponible === true;
  }
  async requireReady() {
    if (!(await this.available()))
      throw new ServiceUnavailableException(
        'La corrección de condiciones aún no está habilitada. Puedes guardar observaciones.',
      );
  }
  async previous(id: string, key: string) {
    return (
      await this.db.$queryRaw<
        { huella_solicitud: string; cambiado_por: string }[]
      >(Prisma.sql`
  SELECT huella_solicitud,cambiado_por FROM public.historial_correcciones_contrato WHERE contrato_id=${id}::uuid AND solicitud_id=${key}::uuid`)
    )[0];
  }
  async append(
    id: string,
    actor: string,
    key: string,
    version: string,
    fingerprint: string,
    reason: string,
    changes: unknown,
  ) {
    await this.db
      .$executeRaw(Prisma.sql`INSERT INTO public.historial_correcciones_contrato
    (contrato_id,cambiado_por,solicitud_id,version_anterior,huella_solicitud,motivo,cambios)
    VALUES (${id}::uuid,${actor}::uuid,${key}::uuid,${version},${fingerprint},${reason},${JSON.stringify(changes)}::jsonb)`);
  }
}
