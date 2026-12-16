import { Prisma } from '../../generated/prisma/client';

export async function documentLifecycleReady(db: Pick<Prisma.TransactionClient, '$queryRaw'>) {
  const [row] = await db.$queryRaw<Array<{ ready: boolean }>>`
    SELECT to_regclass('public.retiros_documentos_contrato') IS NOT NULL AS ready`;
  return row?.ready === true;
}

export async function evidenceLifecycleReady(db: Pick<Prisma.TransactionClient, '$queryRaw'>) {
  const [row] = await db.$queryRaw<Array<{ ready: boolean }>>`
    SELECT to_regclass('public.retiros_evidencias_pago') IS NOT NULL AS ready`;
  return row?.ready === true;
}

export async function contractRequestReady(db: Pick<Prisma.TransactionClient, '$queryRaw'>) {
  const [row] = await db.$queryRaw<Array<{ ready: boolean }>>`
    SELECT to_regclass('public.solicitudes_alta_contrato') IS NOT NULL AS ready`;
  return row?.ready === true;
}
