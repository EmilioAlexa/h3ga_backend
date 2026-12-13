import { Prisma } from '../../generated/prisma/client';
import { ServiceUnavailableException } from '@nestjs/common';

type SqlClient = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>;
export const CONTRACT_STATE_MIGRATION = '20261209180000_historial_estados_contrato';

export class ContractStateAudit {
  constructor(private readonly db: SqlClient) {}
  async available() {
    const rows = await this.db.$queryRaw<{ disponible: boolean }[]>(Prisma.sql`
      SELECT (EXISTS(SELECT 1 FROM public."_prisma_migrations"
        WHERE migration_name=${CONTRACT_STATE_MIGRATION} AND finished_at IS NOT NULL AND rolled_back_at IS NULL)
        AND to_regclass('public.historial_estados_contrato') IS NOT NULL
        AND (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema='public'
          AND table_name='historial_estados_contrato' AND column_name IN
          ('id','contrato_id','estado_anterior_id','estado_nuevo_id','cambiado_por','fecha_cambio','motivo','solicitud_id'))=8
        AND (SELECT COUNT(*) FROM pg_constraint WHERE conrelid=to_regclass('public.historial_estados_contrato')
          AND contype='f' AND conname IN ('fk_historial_contrato','fk_historial_contrato_estado_anterior',
            'fk_historial_contrato_estado_nuevo','fk_historial_contrato_usuario'))=4
        AND EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='public' AND tablename='historial_estados_contrato'
          AND indexname='uq_historial_contrato_solicitud' AND indexdef LIKE 'CREATE UNIQUE INDEX%')) AS disponible`);
    return rows[0]?.disponible === true;
  }
  async requireReady() {
    if (!(await this.available())) throw new ServiceUnavailableException({
      codigo: 'AUDITORIA_CONTRACTUAL_NO_DISPONIBLE',
      message: 'El cambio de estado aún no está habilitado. Puedes guardar las observaciones.',
    });
  }
  async previous(contractId: string, requestId: string) {
    const rows = await this.db.$queryRaw<{ cambiado_por: string; motivo: string | null; estado: string }[]>(Prisma.sql`
      SELECT h.cambiado_por,h.motivo,e.nombre AS estado FROM public.historial_estados_contrato h
      JOIN public.estados_contratos e ON e.id=h.estado_nuevo_id
      WHERE h.contrato_id=${contractId}::uuid AND h.solicitud_id=${requestId}::uuid`);
    return rows[0];
  }
  async append(contractId: string, before: number, after: number, actor: string, requestId: string, reason: string | null) {
    await this.db.$executeRaw(Prisma.sql`
      INSERT INTO public.historial_estados_contrato
        (contrato_id,estado_anterior_id,estado_nuevo_id,cambiado_por,solicitud_id,motivo)
      VALUES (${contractId}::uuid,${before},${after},${actor}::uuid,${requestId}::uuid,${reason})`);
  }
}
