import { CONTRACT_STORAGE } from './contract-storage.provider';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '../../../generated/prisma/client';
import { documentLifecycleReady } from '../../shared/document-lifecycle';
import {
  completeFileDeletion, ensureFileDownloadable, fileDeletion, fileDeletions,
  physicalDeletionReady, requirePhysicalDeletion, reserveFileDeletion,
} from '../../shared/physical-file-deletion';
import { PrismaService } from '../../../database/prisma.service';
import { StorageService } from '../../evidencias/storage/storage.service';
import { UploadedEvidenceFile } from '../../evidencias/evidence-file.validator';
import { ContractSchemaService } from '../contract-schema.service';
import { validateContractDocument } from './contract-document.validator';

type Retirement = { documento_id: string; fecha: Date; motivo: string; sustituto_id: string | null; actor_nombre: string | null };
type Replacement = { id: string; reason: string };
type StoredContractDocument = { id: string; clave_privada: string; nombre_original: string };
type Actor = { id: string; activo: boolean; roles: { nombre: string } };
const visible = {
  id: true,
  contrato_id: true,
  subido_por: true,
  solicitud_id: true,
  nombre_original: true,
  mime_type: true,
  tamano_bytes: true,
  sha256: true,
  creado_en: true,
} as const;
@Injectable()
export class ContractDocumentsService {
  private readonly logger = new Logger(ContractDocumentsService.name);
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CONTRACT_STORAGE) private readonly storage: StorageService,
    private readonly schema: ContractSchemaService,
  ) {}
  private scope(id: string, user: Actor) {
    if (
      !user?.activo ||
      !['administrador', 'administrador financiero', 'asesor'].includes(
        user.roles?.nombre,
      )
    )
      throw new ForbiddenException('Acceso no autorizado');
    return {
      id,
      ...(user.roles.nombre === 'asesor' ? { asesor_id: user.id } : {}),
    };
  }
  private async access(id: string, user: Actor) {
    const where = this.scope(id, user);
    if (
      !(await this.prisma.contratos.findFirst({ where, select: { id: true } }))
    )
      throw new NotFoundException('Contrato no encontrado');
    await this.schema.requireDocuments();
  }
  async list(id: string, user: Actor) {
    await this.access(id, user);
    const documents = await this.prisma.documentos_contrato.findMany({
      where: { contrato_id: id },
      select: visible,
      orderBy: [{ creado_en: 'desc' }, { id: 'desc' }],
    });
    if (!documents.length || !await documentLifecycleReady(this.prisma)) return documents;
    const [retirements, protection, deletions] = await Promise.all([
      this.prisma.$queryRaw<Retirement[]>(Prisma.sql`
        SELECT r.documento_id, r.fecha, r.motivo, r.sustituto_id,
               concat_ws(' ', u.nombre, u.apellido_paterno, u.apellido_materno) AS actor_nombre
        FROM retiros_documentos_contrato r JOIN documentos_contrato d ON d.id = r.documento_id
        JOIN usuarios u ON u.id = r.actor_id WHERE d.contrato_id = ${id}::uuid`),
      this.contractFileProtection(this.prisma, id, user),
      fileDeletions(this.prisma, 'documento', id),
    ]);
    const history = new Map(retirements.map(row => [row.documento_id, row]));
    return documents.map(document => {
      const deletion = deletions?.get(document.id);
      const documentProtection = protection ?? (user.roles.nombre === 'asesor' && document.subido_por !== user.id
        ? 'El documento pertenece a otro autor.' : null);
      const eligible = documentProtection === null;
      return {
        ...document,
        vigente: !history.has(document.id) && !deletion,
        retiro: history.get(document.id) ?? null,
        eliminacion: deletion ? (deletion.eliminado_en ? 'eliminada' : 'pendiente') : null,
        puede_eliminar: deletions !== null && eligible && !history.has(document.id) && !deletion,
        motivo_proteccion: deletion?.eliminado_en || (!deletion && history.has(document.id))
          ? null : documentProtection,
        puede_reintentar_eliminacion: eligible && !!deletion && !deletion.eliminado_en,
      };
    });
  }

  private async contractFileProtection(db: Prisma.TransactionClient, id: string, user: Actor) {
    const contract = await db.contratos.findFirst({
      where: this.scope(id, user),
      select: {
        estados_contratos: { select: { nombre: true } },
        pagos: {
          where: {
            OR: [
              { estados_pago: { nombre: 'Validado' } },
              { detalle_corte: { some: { cortes_financieros: { estados_corte: { nombre: 'Cerrado' } } } } },
              { comisiones: { some: { OR: [
                { estados_comisiones: { nombre: 'Dispersada' } },
                { dispersiones_comision: { isNot: null } },
              ] } } },
            ],
          },
          take: 1,
          select: { estados_pago: { select: { nombre: true } } },
        },
      },
    });
    if (!contract) throw new NotFoundException('Contrato no encontrado');
    if (contract.estados_contratos.nombre !== 'Activo') {
      return 'Solo se pueden eliminar documentos de contratos Activos.';
    }
    const [protectedPayment] = contract.pagos;
    if (!protectedPayment) return null;
    return protectedPayment.estados_pago?.nombre === 'Validado'
      ? 'El contrato tiene un pago Validado.'
      : 'El contrato está vinculado a un corte cerrado o una dispersión confirmada.';
  }

  private async lockRetirableFile(
    tx: Prisma.TransactionClient, contractId: string, fileId: string, user: Actor,
  ) {
    // Payment validation and contract transitions lock payments before the contract.
    const lockedPayments = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id FROM pagos WHERE contrato_id = ${contractId}::uuid ORDER BY id FOR UPDATE`);
    await tx.$queryRaw(Prisma.sql`SELECT id FROM contratos WHERE id = ${contractId}::uuid FOR UPDATE`);
    const protection = await this.contractFileProtection(tx, contractId, user);
    if (protection) throw new ConflictException(protection);
    if (await tx.pagos.count({ where: { contrato_id: contractId } }) !== lockedPayments.length) {
      throw new ConflictException('Los pagos del contrato cambiaron durante la operación. Vuelve a intentarlo.');
    }
    const doc = await tx.documentos_contrato.findFirst({
      where: { id: fileId, contrato_id: contractId,
        ...(user.roles.nombre === 'asesor' ? { subido_por: user.id } : {}) },
      select: { id: true, clave_privada: true, nombre_original: true },
    });
    if (!doc) throw new NotFoundException('Documento no encontrado');
    return doc;
  }

  private async stageDeletion(
    tx: Prisma.TransactionClient, contractId: string, doc: StoredContractDocument, user: Actor,
    reason: string, replacementId: string | null,
  ) {
    const fileId = doc.id;
    const target = { kind: 'documento' as const, id: fileId, parent: contractId };
    if (await fileDeletion(tx, target)) {
      if (replacementId) throw new ConflictException('Ya hay una eliminación para este documento');
      return;
    }
    const [history] = await tx.$queryRaw<Array<{ exists: boolean }>>(Prisma.sql`
      SELECT EXISTS(SELECT 1 FROM retiros_documentos_contrato WHERE documento_id = ${fileId}::uuid) AS exists`);
    if (history.exists) throw new ConflictException('El documento ya es histórico');
    await reserveFileDeletion(tx, this.storage, target, {
      key: doc.clave_privada, name: doc.nombre_original,
    }, user.id, reason);
    await this.recordRetirement(tx, fileId, user, reason, replacementId);
  }

  private finishDeletion(contractId: string, fileId: string, user: Actor) {
    return completeFileDeletion(this.prisma, this.storage, { kind: 'documento', id: fileId, parent: contractId },
      tx => this.lockRetirableFile(tx, contractId, fileId, user));
  }

  private async recordRetirement(
    tx: Prisma.TransactionClient, id: string, user: Actor, reason: string, replacementId: string | null,
  ) {
    await tx.$executeRaw(Prisma.sql`INSERT INTO retiros_documentos_contrato
      (documento_id, actor_id, motivo, sustituto_id)
      VALUES (${id}::uuid, ${user.id}::uuid, ${reason}, ${replacementId}::uuid)`);
  }

  async eliminate(contractId: string, fileId: string, reason: string, user: Actor) {
    await this.access(contractId, user);
    if (!reason?.trim()) throw new BadRequestException('Indica el motivo de la eliminación');
    await requirePhysicalDeletion(this.prisma);
    await this.prisma.$transaction(async tx => {
      const doc = await this.lockRetirableFile(tx, contractId, fileId, user);
      await this.stageDeletion(tx, contractId, doc, user, reason.trim(), null);
    });
    return this.finishDeletion(contractId, fileId, user);
  }

  async upload(
    id: string,
    requestId: string,
    file: UploadedEvidenceFile | undefined,
    user: Actor,
    replacement?: Replacement,
  ) {
    await this.access(id, user);
    if (replacement && !replacement.reason?.trim()) throw new BadRequestException('Indica el motivo de la sustitución');
    if (replacement) await requirePhysicalDeletion(this.prisma);
    if (replacement) {
      if (!await documentLifecycleReady(this.prisma)) {
        throw new ServiceUnavailableException('La sustitución requiere instalar la migración de auditoría');
      }
    }
    const data = validateContractDocument(file);
    const hash = createHash('sha256').update(data.bytes).digest('hex');
    const prior = await this.prisma.documentos_contrato.findFirst({
      where: { contrato_id: id, solicitud_id: requestId },
      select: visible,
    });
    const same = async (r: typeof prior) => {
      if (!r || r.sha256 !== hash || r.mime_type !== data.mime ||
          r.nombre_original !== data.name || r.subido_por !== user.id) return false;
      if (await physicalDeletionReady(this.prisma) &&
          await fileDeletion(this.prisma, { kind: 'documento', id: r.id, parent: id })) return false;
      if (!replacement && !await documentLifecycleReady(this.prisma)) return true;
      const [metadata] = await this.prisma.$queryRaw<
        Array<{ documento_id: string | null; motivo: string | null }>
      >(Prisma.sql`
        SELECT r.documento_id, r.motivo FROM documentos_contrato d
          LEFT JOIN retiros_documentos_contrato r ON r.sustituto_id = d.id WHERE d.id = ${r.id}::uuid`);
      if (!metadata) return false;
      return replacement
        ? metadata.documento_id === replacement.id && metadata.motivo === replacement.reason.trim()
        : metadata.documento_id === null;
    };
    if (prior) {
      if (!await same(prior))
        throw new ConflictException('Solicitud reutilizada con otro documento');
      if (replacement) await this.finishDeletion(id, replacement.id, user);
      return prior;
    }
    const key = await this.storage.save(data.bytes, data.mime);
    let result: Prisma.documentos_contratoGetPayload<{ select: typeof visible }>;
    try {
      result = await this.prisma.$transaction(async (tx) => {
        if (
          !(await tx.contratos.findFirst({
            where: this.scope(id, user),
            select: { id: true },
          }))
        )
          throw new NotFoundException('Contrato no encontrado');
        const original = replacement ? await this.lockRetirableFile(tx, id, replacement.id, user) : null;
        const created = await tx.documentos_contrato.create({
          data: {
            contrato_id: id,
            subido_por: user.id,
            solicitud_id: requestId,
            nombre_original: data.name,
            mime_type: data.mime,
            tamano_bytes: data.size,
            sha256: hash,
            clave_privada: key,
          },
          select: visible,
        });
        if (original && replacement) {
          await this.stageDeletion(tx, id, original, user, replacement.reason.trim(), created.id);
        }
        return created;
      });
    } catch (error) {
      // Resolve uncertain commit before deleting an object that may already be referenced.
      let saved: (Prisma.documentos_contratoGetPayload<{ select: typeof visible }> & { clave_privada: string }) | null;
      try {
        saved = await this.prisma.documentos_contrato.findFirst({
          where: { contrato_id: id, solicitud_id: requestId },
          select: { ...visible, clave_privada: true },
        });
      } catch {
        this.logger.error(
          `Conciliacion de almacenamiento requerida para solicitud ${requestId}; objeto privado ${key}`,
        );
        throw error;
      }
      if (saved?.clave_privada !== key) {
        try {
          await this.storage.delete(key);
        } catch {
          this.logger.error(
            `Limpieza pendiente para solicitud ${requestId}; objeto privado ${key}`,
          );
        }
      }
      if (saved && await same(saved)) {
        const { clave_privada: _, ...metadata } = saved;
        result = metadata;
      } else {
        if (saved) throw new ConflictException('Solicitud reutilizada con otro documento');
        throw error;
      }
    }
    if (replacement) await this.finishDeletion(id, replacement.id, user);
    return result;
  }
  async download(id: string, documentId: string, user: Actor) {
    await this.access(id, user);
    const row = await this.prisma.documentos_contrato.findFirst({
      where: { id: documentId, contrato_id: id },
      select: { nombre_original: true, mime_type: true, tamano_bytes: true, sha256: true, clave_privada: true },
    });
    if (!row) throw new NotFoundException('Documento no encontrado');
    await ensureFileDownloadable(this.prisma, { kind: 'documento', id: documentId, parent: id });
    const object = await this.storage.get(row.clave_privada);
    if (object.size !== row.tamano_bytes) {
      object.stream.destroy();
      throw new ConflictException('Integridad del documento no verificada');
    }
    // Verify full digest before serving; documents have a bounded 10 MiB size.
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of object.stream) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > 10485760)
        throw new BadRequestException('Documento excede el limite');
      chunks.push(bytes);
    }
    const bytes = Buffer.concat(chunks);
    if (createHash('sha256').update(bytes).digest('hex') !== row.sha256)
      throw new ConflictException('Integridad del documento no verificada');
    return { bytes, name: row.nombre_original, mime: row.mime_type };
  }
}
