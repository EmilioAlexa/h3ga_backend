import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../../generated/prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { evidenceLifecycleReady } from '../shared/document-lifecycle';
import {
  completeFileDeletion, ensureFileDownloadable, fileDeletion, fileDeletions,
  physicalDeletionReady, requirePhysicalDeletion, reserveFileDeletion,
} from '../shared/physical-file-deletion';
import { StorageService, StoredObject } from './storage/storage.service';
import {
  UploadedEvidenceFile,
  validateEvidenceFile,
} from './evidence-file.validator';

type AuthenticatedUser = {
  id: string;
  activo: boolean;
  roles: { nombre: string };
};

const ALLOWED_ROLES = ['administrador', 'administrador financiero', 'asesor'];

type EvidenceMetadata = {
  id: string;
  pago_id: string;
  tipo_evidencia_id: number | null;
  nombre_original: string | null;
  tipo_archivo: string | null;
  tamano_bytes: number | null;
  hash_archivo: string | null;
  subido_por: string | null;
  fecha_carga: Date;
  vigente: boolean;
  correccion_origen_id: string | null;
  correccion_sustitucion_id: string | null;
  tipos_evidencia_pago: { id: number; nombre: string } | null;
  usuarios: {
    id: string;
    nombre: string;
    apellido_paterno: string;
    apellido_materno: string | null;
  } | null;
};

const evidenceSelect = {
  id: true,
  pago_id: true,
  tipo_evidencia_id: true,
  nombre_original: true,
  tipo_archivo: true,
  tamano_bytes: true,
  hash_archivo: true,
  subido_por: true,
  fecha_carga: true,
  vigente: true,
  correccion_origen_id: true,
  correccion_sustitucion_id: true,
  tipos_evidencia_pago: { select: { id: true, nombre: true } },
  usuarios: {
    select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true },
  },
} as const;

const evidenceWithPaymentSelect = {
  ...evidenceSelect,
  archivo_path: true,
  pagos: {
    select: {
      id: true,
      forma_pago_id: true,
      formas_pago: { select: { id: true, nombre: true } },
      contratos: { select: { asesor_id: true } },
    },
  },
} as const;

export interface EvidenceDownload {
  metadata: EvidenceMetadata;
  object: StoredObject;
}

@Injectable()
export class EvidenciasService {
  private readonly logger = new Logger(EvidenciasService.name);
  private readonly maxSizeBytes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    config: ConfigService,
  ) {
    this.maxSizeBytes = config.getOrThrow<number>('storage.maxFileSizeMb') * 1024 * 1024;
  }

  async upload(
    pagoId: string,
    file: UploadedEvidenceFile | undefined,
    usuario: AuthenticatedUser,
    correctionMethodId?: number,
  ) {
    this.ensureCanUpload(usuario);
    const pago = await this.findAccessiblePayment(pagoId, usuario);
    this.ensurePaymentAcceptsEvidence(pago.estados_pago?.nombre);
    const coordinated = await physicalDeletionReady(this.prisma);
    if (correctionMethodId !== undefined) await requirePhysicalDeletion(this.prisma);
    if (coordinated && pago.estados_pago?.nombre === 'Rechazado' &&
        (usuario.roles.nombre !== 'asesor' || pago.registrado_por !== usuario.id)) {
      throw new ForbiddenException('Solo el asesor registrante puede adjuntar comprobantes para el reenvío');
    }
    const method = correctionMethodId === undefined ? pago.formas_pago :
      await this.prisma.formas_pago.findUnique({ where: { id: correctionMethodId, activo: true } });
    if (!method) {
      throw new ConflictException('El pago no tiene una forma de pago válida');
    }
    const requiredEvidenceName = this.evidenceTypeForMethod(method.nombre);
    const validated = validateEvidenceFile(file, this.maxSizeBytes);
    const evidenceType = await this.prisma.tipos_evidencia_pago.findUnique({
      where: { nombre: requiredEvidenceName },
      select: { id: true, nombre: true },
    });
    if (!evidenceType) {
      throw new ConflictException(
        `No está configurado el tipo de evidencia requerido: ${requiredEvidenceName}`,
      );
    }
    const correctionAtStart = await this.prisma.correcciones_pago.findFirst({
      where: { pago_id: pago.id },
      orderBy: [{ fecha_correccion: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });

    const hash = createHash('sha256').update(validated.buffer).digest('hex');
    const key = await this.storage.save(validated.buffer, validated.contentType);
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "pagos" WHERE "id" = ${pago.id}::uuid FOR UPDATE`,
        );
        const actual = await tx.pagos.findFirst({
          where: {
            id: pago.id,
            ...(usuario.roles.nombre === 'asesor'
              ? { contratos: { is: { asesor_id: usuario.id } } }
              : {}),
          },
          select: {
            id: true,
            estados_pago: { select: { nombre: true } },
            formas_pago: { select: { nombre: true } },
          },
        });
        if (!actual) throw new NotFoundException('Pago no encontrado');
        this.ensurePaymentAcceptsEvidence(actual.estados_pago?.nombre);
        const rejected = actual.estados_pago?.nombre === 'Rechazado';
        if (correctionMethodId !== undefined && !rejected) {
          throw new ConflictException('Solo se puede preparar evidencia para un pago rechazado');
        }
        if (coordinated && rejected) await this.lockEditablePayment(tx, pagoId, usuario);
        const currentMethod = correctionMethodId === undefined ? actual.formas_pago :
          await tx.formas_pago.findUnique({ where: { id: correctionMethodId, activo: true } });
        if (!currentMethod || this.evidenceTypeForMethod(currentMethod.nombre) !== requiredEvidenceName) {
          throw new ConflictException('La forma de pago cambió durante la carga de evidencia');
        }
        const latestCorrection = await tx.correcciones_pago.findFirst({
          where: { pago_id: pago.id },
          orderBy: [{ fecha_correccion: 'desc' }, { id: 'desc' }],
          select: { id: true },
        });
        if (coordinated && latestCorrection && !rejected) {
          throw new ConflictException('La evidencia del pago reenviado está en revisión');
        }
        if ((latestCorrection?.id ?? null) !== (correctionAtStart?.id ?? null)) {
          throw new ConflictException('El pago se corrigió durante la carga de evidencia');
        }
        const existing = await tx.evidencias_pago.findFirst({
          where: {
            pago_id: pago.id, tipo_evidencia_id: evidenceType.id, hash_archivo: hash,
            vigente: true,
            ...(!coordinated ? { correccion_origen_id: latestCorrection?.id ?? null } : {}),
          },
          select: evidenceSelect,
          orderBy: [{ fecha_carga: 'asc' }, { id: 'asc' }],
        });
        if (existing && !coordinated) return { evidence: existing, reused: true };
        if (existing) {
          const persisted = await tx.evidencias_pago.findUnique({
            where: { id: existing.id }, select: { archivo_path: true },
          });
          if (persisted && await this.storage.exists(persisted.archivo_path)) {
            return { evidence: existing, reused: true };
          }
        }
        const evidence = await tx.evidencias_pago.create({
          data: {
            pago_id: pago.id,
            tipo_evidencia_id: evidenceType.id,
            archivo_path: key,
            nombre_original: validated.originalName,
            tipo_archivo: validated.contentType,
            tamano_bytes: validated.size,
            hash_archivo: hash,
            subido_por: usuario.id,
            correccion_origen_id: latestCorrection?.id ?? null,
          },
          select: evidenceSelect,
        });
        return { evidence, reused: false };
      });
      if (result.reused) await this.discardUpload(key);
      return publicEvidence(result.evidence);
    } catch (error) {
      // A connection failure during COMMIT leaves the result uncertain.
      let committed: EvidenceMetadata | null;
      try {
        committed = await this.prisma.evidencias_pago.findFirst({
          where: { pago_id: pago.id, archivo_path: key }, select: evidenceSelect,
        });
      } catch {
        this.logger.error('No se pudo conciliar la carga de evidencia con PostgreSQL');
        throw error;
      }
      if (committed) return publicEvidence(committed);
      await this.discardUpload(key);
      this.handlePrismaError(error);
    }
  }

  private async discardUpload(key: string) {
    try {
      await this.storage.delete(key);
    } catch {
      this.logger.error('No se pudo compensar una carga sin metadatos en PostgreSQL');
    }
  }

  async findForPayment(pagoId: string, usuario: AuthenticatedUser) {
    this.ensureCanRead(usuario);
    const payment = await this.findAccessiblePayment(pagoId, usuario);
    const evidences = await this.prisma.evidencias_pago.findMany({
      where: { pago_id: pagoId },
      select: evidenceSelect,
      orderBy: [{ fecha_carga: 'desc' }, { id: 'desc' }],
    });
    if (!evidences.length || !await evidenceLifecycleReady(this.prisma)) {
      return evidences.map(publicEvidence);
    }
    const audit = await this.prisma.$queryRaw<Array<{ evidencia_id: string; fecha: Date; motivo: string; actor_nombre: string; estado_pago_id: number; vigente_anterior: boolean; vigente_nuevo: boolean }>>(
      Prisma.sql`SELECT r.evidencia_id, r.fecha, r.motivo, r.estado_pago_id, true AS vigente_anterior, false AS vigente_nuevo,
        concat_ws(' ', u.nombre, u.apellido_paterno, u.apellido_materno) AS actor_nombre
        FROM retiros_evidencias_pago r JOIN evidencias_pago e ON e.id = r.evidencia_id
        JOIN usuarios u ON u.id = r.actor_id WHERE e.pago_id = ${pagoId}::uuid`,
    );
    const history = new Map(audit.map(item => [item.evidencia_id, item]));
    const deletions = await fileDeletions(this.prisma, 'evidencia', pagoId);
    const editable = usuario.activo &&
      this.canEditEvidence(payment.estados_pago?.nombre, payment.registrado_por, usuario) &&
      !payment._count.comisiones && !payment._count.detalle_corte && !payment.cortes_pagos_reservados;
    return evidences.map(item => {
      const deletion = deletions?.get(item.id);
      return {
        ...publicEvidence(item),
        vigente: item.vigente && !deletion,
        retiro: history.get(item.id) ?? null,
        eliminacion: deletion ? (deletion.eliminado_en ? 'eliminada' : 'pendiente') : null,
        puede_eliminar: deletions !== null && editable && item.vigente && !deletion,
        puede_reintentar_eliminacion: editable && !!deletion && !deletion.eliminado_en,
      };
    });
  }

  async eliminate(pagoId: string, evidenceId: string, reason: string, usuario: AuthenticatedUser) {
    this.ensureCanUpload(usuario);
    await this.findAccessiblePayment(pagoId, usuario);
    const motive = reason?.trim();
    if (!motive) throw new BadRequestException('Indica el motivo de la eliminación');
    await requirePhysicalDeletion(this.prisma);
    const target = { kind: 'evidencia' as const, id: evidenceId, parent: pagoId };
    await this.prisma.$transaction(async tx => {
      const payment = await this.lockEditablePayment(tx, pagoId, usuario);
      const evidence = await tx.evidencias_pago.findFirst({
        where: { id: evidenceId, pago_id: pagoId },
        select: { vigente: true, archivo_path: true, nombre_original: true },
      });
      if (!evidence) throw new NotFoundException('Evidencia no encontrada');
      if (await fileDeletion(tx, target)) return;
      if (!evidence.vigente) throw new ConflictException('La evidencia ya es histórica');
      await reserveFileDeletion(tx, this.storage, target, {
        key: evidence.archivo_path, name: evidence.nombre_original,
      }, usuario.id, motive);
      await tx.$executeRaw(Prisma.sql`INSERT INTO retiros_evidencias_pago
        (evidencia_id, actor_id, estado_pago_id, motivo)
        VALUES (${evidenceId}::uuid, ${usuario.id}::uuid, ${payment.estado_pago_id}, ${motive})`);
      await tx.$executeRaw(Prisma.sql`UPDATE evidencias_pago SET vigente = false, retiro_manual_id = ${evidenceId}::uuid
        WHERE id = ${evidenceId}::uuid AND pago_id = ${pagoId}::uuid`);
    });
    return completeFileDeletion(this.prisma, this.storage, target,
      tx => this.lockEditablePayment(tx, pagoId, usuario));
  }

  private async lockEditablePayment(tx: Prisma.TransactionClient, pagoId: string, usuario: AuthenticatedUser) {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM pagos WHERE id = ${pagoId}::uuid FOR UPDATE`);
    const payment = await tx.pagos.findFirst({
      where: { id: pagoId, ...(usuario.roles.nombre === 'asesor'
        ? { contratos: { asesor_id: usuario.id } } : {}) },
      select: {
        registrado_por: true, estado_pago_id: true, estados_pago: { select: { nombre: true } },
        _count: { select: { comisiones: true, detalle_corte: true } },
        cortes_pagos_reservados: { select: { pago_id: true } },
      },
    });
    if (!payment) throw new NotFoundException('Pago no encontrado');
    if (usuario.roles.nombre === 'asesor' && payment.registrado_por !== usuario.id) {
      throw new ForbiddenException('Solo el asesor registrante puede modificar evidencias');
    }
    if (payment.estado_pago_id == null ||
        !this.canEditEvidence(payment.estados_pago?.nombre, payment.registrado_por, usuario) ||
        payment._count.comisiones || payment._count.detalle_corte || payment.cortes_pagos_reservados) {
      throw new ConflictException('El estado o las relaciones financieras del pago protegen la evidencia');
    }
    return payment;
  }

  private canEditEvidence(state: string | undefined, creator: string | null, actor: AuthenticatedUser) {
    return state === 'Rechazado' && (actor.roles.nombre !== 'asesor' || creator === actor.id);
  }

  async findOne(id: string, usuario: AuthenticatedUser) {
    const evidence = await this.findAccessibleEvidence(id, usuario);
    return publicEvidence(evidence);
  }

  async download(id: string, usuario: AuthenticatedUser): Promise<EvidenceDownload> {
    const evidence = await this.findAccessibleEvidence(id, usuario);
    await ensureFileDownloadable(this.prisma, { kind: 'evidencia', id, parent: evidence.pago_id });
    let object: StoredObject;
    try {
      object = await this.storage.get(evidence.archivo_path);
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw new NotFoundException('El archivo de evidencia no está disponible');
      }
      throw error;
    }
    return { metadata: publicEvidence(evidence), object };
  }

  private async findAccessiblePayment(pagoId: string, usuario: AuthenticatedUser) {
    const payment = await this.prisma.pagos.findFirst({
      where: {
        id: pagoId,
        ...(usuario.roles.nombre === 'asesor'
          ? { contratos: { is: { asesor_id: usuario.id } } }
          : {}),
      },
      select: {
        id: true,
        registrado_por: true,
        _count: { select: { comisiones: true, detalle_corte: true } },
        cortes_pagos_reservados: { select: { pago_id: true } },
        formas_pago: { select: { id: true, nombre: true } },
        estados_pago: { select: { nombre: true } },
      },
    });
    if (!payment) throw new NotFoundException('Pago no encontrado');
    return payment;
  }

  private async findAccessibleEvidence(id: string, usuario: AuthenticatedUser) {
    this.ensureCanRead(usuario);
    const evidence = await this.prisma.evidencias_pago.findFirst({
      where: {
        id,
        ...(usuario.roles.nombre === 'asesor'
          ? { pagos: { is: { contratos: { is: { asesor_id: usuario.id } } } } }
          : {}),
      },
      select: evidenceWithPaymentSelect,
    });
    if (!evidence) throw new NotFoundException('Evidencia no encontrada');
    return evidence;
  }

  private ensureCanRead(usuario: AuthenticatedUser) {
    if (!ALLOWED_ROLES.includes(usuario?.roles?.nombre)) {
      throw new ForbiddenException('No tienes acceso a evidencias de pago');
    }
  }

  private ensureCanUpload(usuario: AuthenticatedUser) {
    this.ensureCanRead(usuario);
    if (!usuario.activo) throw new ForbiddenException('La cuenta no está activa');
  }

  private ensurePaymentAcceptsEvidence(state: string | undefined) {
    if (state === 'Validado' || state === 'Cancelado' || state === 'Pendiente de autorización') {
      throw new ConflictException('El estado del pago no admite nuevas evidencias');
    }
    if (!state) throw new ConflictException('El pago no tiene un estado válido');
  }

  private evidenceTypeForMethod(method: string): string {
    const normalized = method
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase('es-MX');
    if (normalized.includes('efectivo')) return 'Comprobante de efectivo';
    if (normalized.includes('transferencia') || normalized.includes('deposito')) {
      return 'Comprobante bancario';
    }
    if (normalized.includes('cheque')) return 'Comprobante de cheque';
    throw new BadRequestException(
      'La forma de pago no corresponde a efectivo, transferencia, depósito o cheque',
    );
  }

  private handlePrismaError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2003') {
        throw new ConflictException('El pago o tipo de evidencia cambió durante la carga');
      }
      if (error.code === 'P2025') throw new NotFoundException('Pago no encontrado');
    }
    throw error;
  }
}

function publicEvidence<T extends EvidenceMetadata & { archivo_path?: string }>(
  evidence: T,
): EvidenceMetadata {
  const { archivo_path: _privateKey, ...metadata } = evidence;
  return metadata as EvidenceMetadata;
}
