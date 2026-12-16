import { ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { StorageService } from '../evidencias/storage/storage.service';

type Db = Prisma.TransactionClient;
type Kind = 'documento' | 'evidencia';
type Target = { kind: Kind; id: string; parent: string };
type Deletion = {
  archivo_id: string;
  eliminado_en: Date | null;
  clave_privada: string | null;
  ambito_storage: string | null;
};

export async function physicalDeletionReady(db: Pick<Db, '$queryRaw'>) {
  const rows = await db.$queryRaw<Array<{ ready: boolean }>>(Prisma.sql`
    SELECT to_regclass('public.eliminaciones_archivos_finanzas') IS NOT NULL AS ready`);
  return rows?.[0]?.ready === true;
}

export async function requirePhysicalDeletion(db: Db) {
  if (!await physicalDeletionReady(db)) {
    throw new ServiceUnavailableException('La eliminación definitiva requiere instalar la migración de auditoría');
  }
}

export async function fileDeletions(db: Db, kind: Kind, parent: string) {
  if (!await physicalDeletionReady(db)) return null;
  const rows = await db.$queryRaw<Array<Pick<Deletion, 'archivo_id' | 'eliminado_en'>>>(Prisma.sql`
    SELECT archivo_id, eliminado_en FROM eliminaciones_archivos_finanzas
    WHERE tipo = ${kind} AND expediente_id = ${parent}::uuid`);
  return new Map(rows.map(row => [row.archivo_id, row]));
}

export async function fileDeletion(db: Db, target: Target) {
  const [row] = await db.$queryRaw<Deletion[]>(Prisma.sql`
    SELECT archivo_id, eliminado_en, clave_privada, ambito_storage FROM eliminaciones_archivos_finanzas
    WHERE tipo = ${target.kind} AND archivo_id = ${target.id}::uuid AND expediente_id = ${target.parent}::uuid`);
  return row;
}

export async function ensureFileDownloadable(db: Db, target: Target) {
  if (await physicalDeletionReady(db) && await fileDeletion(db, target)) {
    throw new NotFoundException('El archivo fue retirado de las descargas');
  }
}

async function ensureExclusiveKey(db: Db, target: Target, key: string) {
  const bareKey = key.replace(/^(local|s3):/i, '');
  const aliases = Prisma.join([bareKey, 'local:' + bareKey, 's3:' + bareKey]);
  const excludedDoc = target.kind === 'documento' ? target.id : null;
  const excludedEvidence = target.kind === 'evidencia' ? target.id : null;
  const [shared] = await db.$queryRaw<Array<{ present: boolean }>>(Prisma.sql`
    SELECT EXISTS (
      SELECT 1 FROM documentos_contrato WHERE clave_privada IN (${aliases}) AND id IS DISTINCT FROM ${excludedDoc}::uuid
      UNION ALL SELECT 1 FROM evidencias_pago WHERE archivo_path IN (${aliases}) AND id IS DISTINCT FROM ${excludedEvidence}::uuid
      UNION ALL SELECT 1 FROM documentos_clientes WHERE archivo_path IN (${aliases})
      UNION ALL SELECT 1 FROM versiones_documento WHERE archivo_path IN (${aliases})
      UNION ALL SELECT 1 FROM formatos_institucionales WHERE archivo_path IN (${aliases})
      UNION ALL SELECT 1 FROM dispersiones_comision WHERE comprobante_path IN (${aliases})
    ) AS present`);
  if (shared.present) throw new ConflictException('Otro registro utiliza este archivo y protege su contenido');
}

async function storageFingerprint(storage: StorageService, key: string) {
  return createHash('sha256').update(await storage.deletionScope(key)).digest('hex');
}

/** Called under the parent record lock. */
export async function reserveFileDeletion(
  db: Db, storage: StorageService, target: Target, file: { key: string; name: string | null },
  actor: string, reason: string,
) {
  await ensureExclusiveKey(db, target, file.key);
  let scope: string;
  try {
    scope = await storageFingerprint(storage, file.key);
  } catch {
    throw new ServiceUnavailableException('No se pudo identificar el almacenamiento privado del archivo');
  }
  await db.$executeRaw(Prisma.sql`
    INSERT INTO eliminaciones_archivos_finanzas
      (tipo, archivo_id, expediente_id, actor_id, nombre, motivo, clave_privada, ambito_storage)
    VALUES (${target.kind}, ${target.id}::uuid, ${target.parent}::uuid, ${actor}::uuid,
      ${file.name}, ${reason}, ${file.key}, ${scope})`);
}

function storageFailureCode(error: unknown): string {
  if (!error || typeof error !== 'object') return 'storage_no_verificado';
  const failure = error as { name?: string; code?: string; $metadata?: { httpStatusCode?: number } };
  if (failure.name === 'TimeoutError' || failure.name === 'AbortError' || failure.code === 'ETIMEDOUT') {
    return 'storage_timeout';
  }
  if (failure.code === 'EPERM' || failure.code === 'EACCES' || failure.$metadata?.httpStatusCode === 403) {
    return 'storage_sin_permiso';
  }
  return 'storage_no_verificado';
}

/** The reservation commits before storage changes, so a retry can survive a partial failure. */
export async function completeFileDeletion(
  prisma: PrismaService, storage: StorageService, target: Target, lockAndAuthorize: (tx: Db) => Promise<unknown>,
) {
  const completed = await prisma.$transaction(async tx => {
    await lockAndAuthorize(tx);
    const row = await fileDeletion(tx, target);
    if (!row) throw new NotFoundException('Eliminación no encontrada');
    if (row.eliminado_en) return true;
    const key = row.clave_privada!;
    await ensureExclusiveKey(tx, target, key);
    let failure = 'ambito_distinto';
    try {
      if (await storageFingerprint(storage, key) !== row.ambito_storage) {
        throw new Error('El almacenamiento no coincide con la solicitud original');
      }
      failure = 'storage_no_verificado';
      await storage.purge(key);
    } catch (error) {
      const code = failure === 'ambito_distinto' ? failure : storageFailureCode(error);
      await tx.$executeRaw(Prisma.sql`
        UPDATE eliminaciones_archivos_finanzas
        SET intentos = intentos + 1, ultimo_fallo_en = now(), ultimo_error = ${code}
        WHERE tipo = ${target.kind} AND archivo_id = ${target.id}::uuid`);
      return false;
    }
    await tx.$executeRaw(Prisma.sql`
      UPDATE eliminaciones_archivos_finanzas
      SET eliminado_en = now(), clave_privada = NULL, ambito_storage = NULL, intentos = intentos + 1
      WHERE tipo = ${target.kind} AND archivo_id = ${target.id}::uuid`);
    return true;
  }, { timeout: 30_000 });
  if (!completed) {
    throw new ServiceUnavailableException('La eliminación física quedó pendiente. Reintenta en el mismo archivo.');
  }
  return { id: target.id, vigente: false, eliminacion: 'eliminada' as const };
}
