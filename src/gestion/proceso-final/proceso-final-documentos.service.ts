import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { DocumentStorageService } from '../almacenamiento-documentos/document-storage.service';
import { validarDocumento } from '../gestion-documental/documento-expediente.validator';
import { exigirTipoEnCatalogo } from '../documentos-cliente/folio-documento';
import { Reloj } from '../../common/fechas';
import { CreateProcesoFinalDocumentoDto } from './dto/create-proceso-final-documento.dto';
import { UpdateProcesoFinalDocumentoDto } from './dto/update-proceso-final-documento.dto';

const PASO_INICIAL = 8;
const PASO_FINAL = 14;

const documentoSelect = {
  id: true,
  cliente_id: true,
  tipo_documento_id: true,
  etapa_tramite_id: true,
  archivo_path: true,
  nombre_archivo_original: true,
  mime_type: true,
  estatus: true,
  numero_referencia: true,
  fecha_carga: true,
  observaciones: true,
  subido_por: true,
  eliminado_en: true,
  clientes: { select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true } },
  tipo_documento: { select: { id: true, nombre: true } },
  etapa_tramite: {
    select: {
      id: true,
      cliente_id: true,
      estatus_id: true,
      etapas_proceso: { select: { id: true, numero_paso: true, nombre: true } },
      estatus_tramite: { select: { id: true, nombre: true, categoria: true } },
    },
  },
} satisfies Prisma.documentos_clientesSelect;

type DocumentoConRelaciones = Prisma.documentos_clientesGetPayload<{ select: typeof documentoSelect }>;

export interface UsuarioProcesoFinal {
  id: string;
  roles: { nombre: string };
}

@Injectable()
export class ProcesoFinalDocumentosService {
  private readonly logger = new Logger(ProcesoFinalDocumentosService.name);
  constructor(private readonly prisma: PrismaService, private readonly storage: DocumentStorageService, private readonly reloj: Reloj = new Reloj()) {}

  async create(dto: CreateProcesoFinalDocumentoDto, file: Express.Multer.File | undefined, user: UsuarioProcesoFinal) {
    this.assertAsesor(user);
    validarDocumento(file);
    let key: string | undefined;
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.assertClienteAutorizadoTx(tx, dto.cliente_id, user.id);
        await exigirTipoEnCatalogo(tx, dto.tipo_documento_id);
        await this.assertEtapaAplicableTx(tx, dto.etapa_tramite_id, dto.cliente_id);
        key = await this.storage.save(file!);
        const documento = await tx.documentos_clientes.create({
          data: {
            cliente_id: dto.cliente_id,
            tipo_documento_id: dto.tipo_documento_id,
            etapa_tramite_id: dto.etapa_tramite_id,
            archivo_path: key,
            nombre_archivo_original: file!.originalname,
            mime_type: file!.mimetype,
            subido_por: user.id,
            fecha_carga: this.reloj.ahora(),
          },
          select: documentoSelect,
        });
        return this.toResponse(documento);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 15000 });
    } catch (error) {
      if (key) {
        await this.storage.remove(key);
        try {
          const remaining = await this.storage.get(key);
          remaining.stream.destroy();
          throw new ServiceUnavailableException('No se pudo confirmar la limpieza del archivo; requiere revisión del almacenamiento');
        } catch (cleanupError) {
          if (!(cleanupError instanceof NotFoundException)) throw new ServiceUnavailableException('No se pudo confirmar la limpieza del archivo; requiere revisión del almacenamiento');
        }
      }
      throw error;
    }
  }

  async findOne(documentoId: string, user: UsuarioProcesoFinal) {
    this.assertAsesor(user);
    const documento = await this.getDocumentoAutorizado(documentoId, user.id);
    return this.toResponse(documento);
  }

  async obtenerArchivo(documentoId: string, user: UsuarioProcesoFinal) {
    this.assertAsesor(user);
    const documento = await this.getDocumentoAutorizado(documentoId, user.id);
    const filename = documento.nombre_archivo_original ?? 'documento';
    const contentType = documento.mime_type ?? 'application/octet-stream';
    const file = await this.storage.get(documento.archivo_path);
    return { file, filename, contentType };
  }

  async update(documentoId: string, dto: UpdateProcesoFinalDocumentoDto, file: Express.Multer.File | undefined, user: UsuarioProcesoFinal) {
    this.assertAsesor(user);
    const hasMetadataChange = dto.tipo_documento_id !== undefined || dto.etapa_tramite_id !== undefined || dto.cliente_id !== undefined;
    if (!hasMetadataChange && !file) throw new BadRequestException('Debe proporcionar al menos un campo para actualizar');

    const actual = await this.getDocumentoAutorizado(documentoId, user.id);

    const targetClienteId = dto.cliente_id ?? actual.cliente_id;
    const clienteCambio = targetClienteId !== actual.cliente_id;
    const etapaCambio = dto.etapa_tramite_id !== undefined && dto.etapa_tramite_id !== actual.etapa_tramite_id;
    const tipoCambio = dto.tipo_documento_id !== undefined && dto.tipo_documento_id !== actual.tipo_documento_id;

    if (file) validarDocumento(file);

    let newKey: string | undefined;
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT d.id FROM documentos_clientes d JOIN clientes c ON c.id = d.cliente_id WHERE d.id = ${documentoId}::uuid AND c.asesor_id = ${user.id}::uuid AND d.eliminado_en IS NULL FOR UPDATE OF c, d`);
        if (!locked.length) throw new NotFoundException('Documento no encontrado o fuera de tu alcance');

        const vigente = await tx.documentos_clientes.findFirst({ where: { id: documentoId, eliminado_en: null }, select: documentoSelect });
        if (!vigente) throw new NotFoundException('Documento no encontrado');
        this.assertDocumentoProcesoFinal(vigente);

        if (clienteCambio) await this.assertClienteAutorizadoTx(tx, targetClienteId, user.id);
        if (tipoCambio) await exigirTipoEnCatalogo(tx, dto.tipo_documento_id!);

        let targetEtapaId = dto.etapa_tramite_id ?? vigente.etapa_tramite_id;
        if (!targetEtapaId) throw new ConflictException('El documento no tiene una etapa de Proceso Final asociada');

        if (clienteCambio && dto.etapa_tramite_id === undefined) {
          const pasoActual = vigente.etapa_tramite?.etapas_proceso.numero_paso;
          if (!pasoActual) throw new ConflictException('No se puede determinar la etapa actual del documento');
          const equivalente = await tx.etapas_tramite.findFirst({
            where: { cliente_id: targetClienteId, etapas_proceso: { numero_paso: pasoActual } },
            select: { id: true, cliente_id: true, estatus_tramite: { select: { categoria: true } }, etapas_proceso: { select: { numero_paso: true, nombre: true } } },
          });
          if (!equivalente) throw new ConflictException('No existe una etapa equivalente de Proceso Final para el cliente destino');
          this.assertEtapaAplicableRow(equivalente);
          targetEtapaId = equivalente.id;
        } else {
          const etapaObjetivo = await this.getEtapaProcesoFinalTx(tx, targetEtapaId);
          if (etapaObjetivo.cliente_id !== targetClienteId) {
            throw new BadRequestException('La etapa indicada no pertenece al cliente destino');
          }
          this.assertEtapaAplicableRow(etapaObjetivo);
        }

        if (clienteCambio || etapaCambio) {
          await this.assertEtapaAplicableTx(tx, targetEtapaId, targetClienteId);
        }

        let archivo_path: string | undefined;
        let nombre_archivo_original: string | undefined;
        let mime_type: string | undefined;
        if (file) {
          newKey = await this.storage.save(file);
          archivo_path = newKey;
          nombre_archivo_original = file.originalname;
          mime_type = file.mimetype;
        }

        const actualizado = await tx.documentos_clientes.update({
          where: { id: documentoId },
          data: {
            ...(tipoCambio ? { tipo_documento_id: dto.tipo_documento_id } : {}),
            ...(clienteCambio ? { cliente_id: targetClienteId } : {}),
            ...(targetEtapaId !== vigente.etapa_tramite_id ? { etapa_tramite_id: targetEtapaId } : {}),
            ...(archivo_path ? { archivo_path, nombre_archivo_original, mime_type } : {}),
          },
          select: documentoSelect,
        });
        return { actualizado, oldKey: vigente.archivo_path, newKey };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 15000 });

      if (file && result.oldKey && result.oldKey !== result.newKey) {
        try { await this.storage.remove(result.oldKey); } catch { this.logger.warn(`No se pudo borrar archivo anterior ${result.oldKey} del documento ${documentoId}.`); }
      }
      return this.toResponse(result.actualizado);
    } catch (error) {
      if (newKey) {
        await this.storage.remove(newKey);
        try {
          const remaining = await this.storage.get(newKey);
          remaining.stream.destroy();
          throw new ServiceUnavailableException('No se pudo confirmar la limpieza del archivo nuevo; requiere revisión del almacenamiento');
        } catch (cleanupError) {
          if (!(cleanupError instanceof NotFoundException)) throw new ServiceUnavailableException('No se pudo confirmar la limpieza del archivo nuevo; requiere revisión del almacenamiento');
        }
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new ConflictException('El documento tiene referencias que impiden el cambio solicitado');
      }
      throw error;
    }
  }

  async remove(documentoId: string, user: UsuarioProcesoFinal): Promise<void> {
    this.assertAsesor(user);
    await this.getDocumentoAutorizado(documentoId, user.id);

    const refs = await this.prisma.documentos_clientes.findUnique({
      where: { id: documentoId },
      select: { _count: { select: { envios_documento: true, serviciosComplementariosDocumentos: true } } },
    });
    if ((refs?._count.envios_documento ?? 0) > 0 || (refs?._count.serviciosComplementariosDocumentos ?? 0) > 0) {
      throw new ConflictException('El documento tiene referencias y no puede eliminarse');
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT d.id FROM documentos_clientes d JOIN clientes c ON c.id = d.cliente_id WHERE d.id = ${documentoId}::uuid AND c.asesor_id = ${user.id}::uuid AND d.eliminado_en IS NULL FOR UPDATE OF c, d`);
        if (!locked.length) throw new NotFoundException('Documento no encontrado o fuera de tu alcance');
        const current = await tx.documentos_clientes.findUnique({ where: { id: documentoId }, select: { id: true, eliminado_en: true, _count: { select: { envios_documento: true, serviciosComplementariosDocumentos: true } } } });
        if (!current || current.eliminado_en) throw new NotFoundException('Documento no encontrado');
        if (current._count.envios_documento > 0 || current._count.serviciosComplementariosDocumentos > 0) {
          throw new ConflictException('El documento tiene referencias y no puede eliminarse');
        }
        await tx.documentos_clientes.update({ where: { id: documentoId }, data: { eliminado_en: this.reloj.ahora(), eliminado_por: user.id } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new ConflictException('El documento tiene referencias y no puede eliminarse');
      }
      throw error;
    }
  }

  private assertAsesor(user: UsuarioProcesoFinal) {
    if (user.roles?.nombre !== 'asesor') throw new ForbiddenException('Solo el asesor puede operar documentos de Proceso Final');
  }

  private async getDocumentoAutorizado(documentoId: string, asesorId: string) {
    const documento = await this.prisma.documentos_clientes.findFirst({ where: { id: documentoId, eliminado_en: null }, select: documentoSelect });
    if (!documento) throw new NotFoundException('Documento no encontrado');
    this.assertDocumentoProcesoFinal(documento);
    await this.assertClienteAutorizado(documento.cliente_id, asesorId);
    return documento;
  }

  private async assertClienteAutorizado(clienteId: string, asesorId: string) {
    const cliente = await this.prisma.clientes.findFirst({ where: { id: clienteId, asesor_id: asesorId }, select: { id: true } });
    if (!cliente) throw new NotFoundException('Cliente no encontrado o fuera de tu alcance');
  }

  private async assertClienteAutorizadoTx(tx: Prisma.TransactionClient, clienteId: string, asesorId: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM clientes WHERE id = ${clienteId}::uuid AND asesor_id = ${asesorId}::uuid FOR UPDATE`);
    if (!rows.length) throw new NotFoundException('Cliente no encontrado o fuera de tu alcance');
  }

  private assertDocumentoProcesoFinal(documento: Pick<DocumentoConRelaciones, 'etapa_tramite'>) {
    const paso = documento.etapa_tramite?.etapas_proceso.numero_paso;
    if (!paso || paso < PASO_INICIAL || paso > PASO_FINAL) {
      throw new NotFoundException('Documento no encontrado o fuera de Proceso Final');
    }
  }

  private async getEtapaProcesoFinalTx(tx: Prisma.TransactionClient, etapaTramiteId: string) {
    const etapa = await tx.etapas_tramite.findUnique({
      where: { id: etapaTramiteId },
      select: { id: true, cliente_id: true, etapas_proceso: { select: { id: true, numero_paso: true, nombre: true } }, estatus_tramite: { select: { id: true, nombre: true, categoria: true } } },
    });
    if (!etapa) throw new NotFoundException('Etapa no encontrada');
    const paso = etapa.etapas_proceso.numero_paso;
    if (paso < PASO_INICIAL || paso > PASO_FINAL) throw new BadRequestException('La etapa no corresponde a Proceso Final');
    return etapa;
  }

  private async assertEtapaAplicableTx(tx: Prisma.TransactionClient, etapaTramiteId: string, clienteId: string) {
    const etapa = await this.getEtapaProcesoFinalTx(tx, etapaTramiteId);
    if (etapa.cliente_id !== clienteId) throw new BadRequestException('La etapa indicada no pertenece al cliente');
    this.assertEtapaAplicableRow(etapa);
    return etapa;
  }

  private assertEtapaAplicableRow(etapa: { estatus_tramite: { categoria: string }; etapas_proceso: { numero_paso: number } }) {
    // Centralizada: rechaza etapas explícitamente no aplicables. F8-F10 opcionales: si están marcadas no_aplica, se rechaza.
    // No se inventan registros de aceptación; se permite operar cuando la etapa existe para el cliente y no está no_aplica.
    if (etapa.estatus_tramite.categoria === 'no_aplica') {
      throw new ConflictException('La etapa está marcada como no aplicable');
    }
    const paso = etapa.etapas_proceso.numero_paso;
    if (paso < PASO_INICIAL || paso > PASO_FINAL) throw new BadRequestException('La etapa no corresponde a Proceso Final');
    return true;
  }

  toResponse(documento: DocumentoConRelaciones) {
    if (!documento.etapa_tramite) throw new ConflictException('El documento no tiene etapa asociada');
    return {
      id: documento.id,
      cliente: {
        id: documento.clientes.id,
        nombre_completo: [documento.clientes.nombre, documento.clientes.apellido_paterno, documento.clientes.apellido_materno].filter(Boolean).join(' '),
      },
      fase: {
        id: documento.etapa_tramite.id,
        numero_paso: documento.etapa_tramite.etapas_proceso.numero_paso,
        nombre: documento.etapa_tramite.etapas_proceso.nombre,
      },
      tipo_documento: {
        id: documento.tipo_documento.id,
        nombre: documento.tipo_documento.nombre,
      },
      archivo: {
        nombre: documento.nombre_archivo_original,
        mime_type: documento.mime_type,
        disponible: !documento.eliminado_en,
      },
      fecha_carga: documento.fecha_carga,
      // Compatibilidad con campos de listado existentes.
      cliente_id: documento.cliente_id,
      tipo_documento_id: documento.tipo_documento_id,
      etapa_tramite_id: documento.etapa_tramite_id,
      nombre_archivo_original: documento.nombre_archivo_original,
      mime_type: documento.mime_type,
      estatus: documento.estatus,
      numero_referencia: documento.numero_referencia,
      observaciones: documento.observaciones,
    };
  }
}
