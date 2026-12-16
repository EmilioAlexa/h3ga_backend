import { ConflictException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';

type Db = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>;

export const RECEIVER_AUDIT_MIGRATION = '20261213120000_historial_receptores_dispersion';

/** Require the official migration; never create schema or reuse financial histories at runtime. */
export class ReceiverAudit {
  constructor(private readonly db: Db) {}

  async requireReady() {
    const rows = await this.db.$queryRaw<{ ready: boolean }[]>(Prisma.sql`
      SELECT (
        to_regclass('public.historial_receptores_dispersion') IS NOT NULL
        AND (SELECT count(*) FROM information_schema.columns
          WHERE table_schema='public' AND table_name='historial_receptores_dispersion'
          AND column_name IN ('id','receptor_id','concepto_id','operacion','actor_id',
            'fecha','motivo','anterior','posterior'))=9
        AND EXISTS (SELECT 1 FROM public."_prisma_migrations"
          WHERE migration_name=${RECEIVER_AUDIT_MIGRATION} AND finished_at IS NOT NULL AND rolled_back_at IS NULL)
        AND EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema='public' AND table_name='historial_receptores_dispersion'
            AND column_name='motivo' AND is_nullable='YES')
        AND EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public'
          AND tablename='historial_receptores_dispersion' AND indexname='ix_historial_receptores_fecha')
        AND EXISTS (SELECT 1 FROM pg_constraint
          WHERE conrelid=to_regclass('public.historial_receptores_dispersion') AND contype='p')
        AND NOT EXISTS (SELECT 1 FROM pg_constraint
          WHERE conrelid=to_regclass('public.historial_receptores_dispersion')
          AND confrelid='public.receptores_dispersion'::regclass AND contype='f')
      ) AS ready`);
    if (rows[0]?.ready !== true) {
      throw new ConflictException('Falta aplicar la migración de auditoría de receptores en esta base de datos. No se guardó ningún cambio.');
    }
  }

  async append(id: string, conceptId: number, operation: 'editar' | 'reactivar' | 'eliminar',
    actor: string, reason: string | null, before: unknown, after: unknown) {
    await this.db.$executeRaw(Prisma.sql`
      INSERT INTO public.historial_receptores_dispersion
        (receptor_id,concepto_id,operacion,actor_id,motivo,anterior,posterior)
      VALUES (${id}::uuid,${conceptId},${operation},${actor}::uuid,${reason},
        ${JSON.stringify(before)}::jsonb,${JSON.stringify(after)}::jsonb)`);
  }
}
