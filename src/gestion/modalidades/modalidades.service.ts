import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { DocumentStorageService } from '../almacenamiento-documentos/document-storage.service';
import {
  CargarDocumentoModalidadDto,
  EditarDocumentoModalidadDto,
} from './dto/documentos-modalidad.dto';
import {
  validarArchivoModalidad,
  validarNombreDocumentoModalidad,
} from './documento-modalidad.validator';
import {
  ActualizarModalidadDto,
  GuardarModalidadesDto,
  QueryModalidadesAgendaDto,
  QueryModalidadesClientesDto,
} from './dto/modalidades.dto';

import {
  assertAsesor,
  CAMPOS,
  clasificarEvento,
  clasificarFecha,
  estadoGeneral,
  ESTADOS_ALTERNATIVOS,
  ESTADOS_LEGIBLES,
  ESTADOS_SEGUIMIENTO,
  modalidadDeEtapa,
  modalidadValida,
  MODALIDADES,
  seleccionActual,
  tipoSeleccion,
  validarSeleccion,
} from './modalidades.rules';
import type {
  Modalidad,
  NombreEstatusLegible,
  UsuarioModalidades,
} from './modalidades.rules';

import {
  AvanceInvalidoError,
  calcularAvance,
  esReactivacion,
} from '../etapas/reglas-avance';
import type { NombreEstatus } from '../etapas/reglas-avance';
import { fechaLocal, Reloj } from '../../common/fechas';
import { exigirTipoEnCatalogo } from '../documentos-cliente/folio-documento';

const appInclude = {
  seguimientos: true,
  diagnostico_especializado: { select: { cliente_id: true } },
} satisfies Prisma.modalidades_aplicacionInclude;
type Aplicacion = Prisma.modalidades_aplicacionGetPayload<{
  include: typeof appInclude;
}>;
const clienteSelect = {
  id: true,
  nombre: true,
  apellido_paterno: true,
  apellido_materno: true,
  fecha_ingreso: true,
  nss: true,
  semanas_imss_reconocidas: true,
  afore: { select: { id: true, nombre: true } },
  regimen_principal: { select: { id: true, nombre: true } },
} satisfies Prisma.clientesSelect;
const documentoSelect = {
  id: true,
  cliente_id: true,
  tipo_documento_id: true,
  nombre_archivo_original: true,
  mime_type: true,
  estatus: true,
  numero_referencia: true,
  fecha_carga: true,
  observaciones: true,
  subido_por: true,
  etapa_tramite_id: true,
  tipo_documento: { select: { nombre: true } },
  etapa_tramite: {
    select: {
      cliente_id: true,
      etapas_proceso: { select: { numero_paso: true, nombre: true } },
    },
  },
} satisfies Prisma.documentos_clientesSelect;

type EtapaModalidadRow = {
  id: string;
  cliente_id: string;
  estatus_id: number;
  avance_porcentaje: number;
  accion_a_realizar: string | null;
  fecha_compromiso: Date | null;
  fecha_completada: Date | null;
  motivo_rechazo: string | null;
  estatus_tramite: {
    id: number;
    nombre: string;
    categoria: string;
  };
};

@Injectable()
export class ModalidadesService {
  private readonly logger = new Logger(ModalidadesService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: DocumentStorageService,
    private readonly reloj: Reloj,
  ) {}

  private async etapaModalidad(
    clienteId: string,
    modalidad: Modalidad,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const app = await this.aplicacion(clienteId, db);
    if (!app?.[CAMPOS[modalidad].aplica])
      throw new NotFoundException('Modalidad no seleccionada');
    const etapa = await this.obtenerEtapaModalidad(clienteId, modalidad, db);
    if (!etapa)
      throw new NotFoundException('Etapa de la modalidad no encontrada');
    return etapa.id;
  }

  private async obtenerEtapaModalidad(
    clienteId: string,
    modalidad: Modalidad,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<EtapaModalidadRow | null> {
    const cfg = CAMPOS[modalidad];
    const etapas = await (db as any).etapas_tramite.findMany({
      where: {
        cliente_id: clienteId,
        etapas_proceso: { numero_paso: cfg.paso, nombre: cfg.etapa },
      },
      select: {
        id: true,
        cliente_id: true,
        estatus_id: true,
        avance_porcentaje: true,
        accion_a_realizar: true,
        fecha_compromiso: true,
        fecha_completada: true,
        motivo_rechazo: true,
        estatus_tramite: {
          select: { id: true, nombre: true, categoria: true },
        },
      },
      take: 2,
    });
    if (etapas.length > 1)
      throw new ConflictException(
        'Etapas duplicadas; se requiere conciliación',
      );
    return (etapas[0] as EtapaModalidadRow | undefined) ?? null;
  }

  private async asegurarEtapaModalidad(
    clienteId: string,
    modalidad: Modalidad,
    tx: Prisma.TransactionClient,
  ): Promise<EtapaModalidadRow> {
    const existente = await this.obtenerEtapaModalidad(
      clienteId,
      modalidad,
      tx,
    );
    if (existente) return existente;
    const cfg = CAMPOS[modalidad];
    const proceso = await tx.etapas_proceso.findFirst({
      where: { numero_paso: cfg.paso, nombre: cfg.etapa },
      select: { id: true },
    });
    if (!proceso)
      throw new ConflictException(
        'Catálogo de etapas de proceso incompatible para Modalidades',
      );
    const porIniciar = await tx.estatus_tramite.findFirst({
      where: { nombre: 'Por iniciar' },
      select: {
        id: true,
        nombre: true,
        categoria: true,
        avance_porcentaje_fijo: true,
      },
    });
    if (!porIniciar)
      throw new ConflictException('Falta el estatus de trámite Por iniciar');
    await tx.etapas_tramite.createMany({
      data: [
        {
          cliente_id: clienteId,
          etapa_id: proceso.id,
          estatus_id: porIniciar.id,
          avance_porcentaje: porIniciar.avance_porcentaje_fijo ?? 10,
        },
      ],
      skipDuplicates: true,
    });
    const creada = await this.obtenerEtapaModalidad(clienteId, modalidad, tx);
    if (!creada)
      throw new ConflictException(
        'No se pudo asegurar la etapa de la modalidad',
      );
    return creada;
  }

  private async obtenerEtapasSeleccionadas(
    clienteId: string,
    row: Aplicacion,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const seleccion = seleccionActual(row);
    const entries = await Promise.all(
      seleccion.map(
        async (m) =>
          [m, await this.obtenerEtapaModalidad(clienteId, m, db)] as const,
      ),
    );
    return Object.fromEntries(entries) as Partial<
      Record<Modalidad, EtapaModalidadRow | null>
    >;
  }

  private async documentoModalidad(
    clienteId: string,
    etapaId: string,
    documentoId: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const doc = await db.documentos_clientes.findFirst({
      where: {
        id: documentoId,
        cliente_id: clienteId,
        etapa_tramite_id: etapaId,
        eliminado_en: null,
      },
      select: {
        ...documentoSelect,
        archivo_path: true,
        _count: {
          select: {
            envios_documento: true,
            serviciosComplementariosDocumentos: true,
          },
        },
      },
    });
    if (!doc)
      throw new NotFoundException('Documento no encontrado en la modalidad');
    if (doc.etapa_tramite?.cliente_id !== clienteId)
      throw new ConflictException('Documento asociado a etapa de otro cliente');
    return doc;
  }

  private metadatosDocumento(
    doc: Awaited<ReturnType<ModalidadesService['documentoModalidad']>>,
    modalidad: Modalidad,
  ) {
    const {
      archivo_path: _archivoPath,
      _count: _references,
      ...metadatos
    } = doc;
    void _archivoPath;
    void _references;
    return {
      ...metadatos,
      estatus: doc.estatus ?? 'por_confirmar',
      modalidad,
      general: false,
    };
  }

  private async documentosCliente(clienteId: string) {
    const rows = await this.prisma.documentos_clientes.findMany({
      where: { cliente_id: clienteId, eliminado_en: null },
      select: documentoSelect,
      orderBy: [{ fecha_carga: 'desc' }, { id: 'asc' }],
    });
    return rows.map((doc) => {
      if (doc.etapa_tramite && doc.etapa_tramite.cliente_id !== clienteId)
        throw new ConflictException(
          'Documento asociado a etapa de otro cliente',
        );
      return {
        ...doc,
        estatus: doc.estatus ?? 'por_confirmar',
        modalidad: doc.etapa_tramite
          ? modalidadDeEtapa(doc.etapa_tramite.etapas_proceso)
          : null,
        general: doc.etapa_tramite_id === null,
      };
    });
  }

  async listarDocumentos(
    clienteId: string,
    modalidad: string,
    user: UsuarioModalidades,
  ) {
    await this.cliente(clienteId, user);
    const m = modalidadValida(modalidad);
    const etapaId = await this.etapaModalidad(clienteId, m);
    const rows = await this.prisma.documentos_clientes.findMany({
      where: {
        cliente_id: clienteId,
        etapa_tramite_id: etapaId,
        eliminado_en: null,
      },
      select: documentoSelect,
      orderBy: [{ fecha_carga: 'desc' }, { id: 'asc' }],
    });
    return rows.map((doc) => {
      if (
        doc.etapa_tramite?.cliente_id !== clienteId ||
        modalidadDeEtapa(doc.etapa_tramite.etapas_proceso) !== m
      )
        throw new ConflictException('Relación documental inconsistente');
      return {
        ...doc,
        estatus: doc.estatus ?? 'por_confirmar',
        modalidad: m,
        general: false,
      };
    });
  }

  async cargarDocumento(
    clienteId: string,
    modalidad: string,
    dto: CargarDocumentoModalidadDto,
    file: Express.Multer.File | undefined,
    user: UsuarioModalidades,
  ) {
    assertAsesor(user);
    const m = modalidadValida(modalidad);
    validarArchivoModalidad(file);
    if (
      !Number.isInteger(dto.tipo_documento_id) ||
      dto.tipo_documento_id < 1 ||
      dto.tipo_documento_id > 32767
    )
      throw new BadRequestException('Tipo de documento inválido');
    let key: string | undefined;
    try {
      return await this.conBloqueo(clienteId, user, async (tx) => {
        const etapaId = await this.etapaModalidad(clienteId, m, tx);
        await exigirTipoEnCatalogo(tx, dto.tipo_documento_id);
        try {
          key = await this.storage.save(file);
        } catch {
          throw new ServiceUnavailableException(
            'No se pudo almacenar el archivo',
          );
        }
        const doc = await tx.documentos_clientes.create({
          data: {
            cliente_id: clienteId,
            etapa_tramite_id: etapaId,
            tipo_documento_id: dto.tipo_documento_id,
            archivo_path: key,
            nombre_archivo_original: file.originalname,
            mime_type: file.mimetype,
            subido_por: user.id,
          },
          select: documentoSelect,
        });
        return {
          ...doc,
          estatus: doc.estatus ?? 'por_confirmar',
          modalidad: m,
          general: false,
        };
      });
    } catch (error) {
      if (key) {
        await this.storage.remove(key);
        try {
          const remaining = await this.storage.get(key);
          remaining.stream.destroy();
          throw new ServiceUnavailableException(
            'No se pudo confirmar la limpieza del archivo; requiere conciliación',
          );
        } catch (cleanupError) {
          if (!(cleanupError instanceof NotFoundException))
            throw new ServiceUnavailableException(
              'No se pudo confirmar la limpieza del archivo; requiere conciliación',
            );
        }
      }
      throw error;
    }
  }

  async editarDocumento(
    clienteId: string,
    modalidad: string,
    documentoId: string,
    dto: EditarDocumentoModalidadDto,
    file: Express.Multer.File | undefined,
    user: UsuarioModalidades,
  ) {
    assertAsesor(user);
    const m = modalidadValida(modalidad);
    if (!file && !Object.keys(dto).length)
      throw new BadRequestException('Se requiere al menos un cambio');
    if (
      Object.keys(dto).some(
        (key) =>
          ![
            'tipo_documento_id',
            'nombre_archivo_original',
            'modalidad_destino',
          ].includes(key),
      )
    )
      throw new BadRequestException('Metadatos no admitidos');
    if (dto.nombre_archivo_original === null || dto.modalidad_destino === null)
      throw new BadRequestException('Los campos de edición no admiten null');
    if (file) validarArchivoModalidad(file);
    if (
      dto.tipo_documento_id !== undefined &&
      (!Number.isInteger(dto.tipo_documento_id) ||
        dto.tipo_documento_id < 1 ||
        dto.tipo_documento_id > 32767)
    )
      throw new BadRequestException('Tipo de documento inválido');
    return this.conBloqueo(clienteId, user, async (tx) => {
      const etapaId = await this.etapaModalidad(clienteId, m, tx);
      const locked = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM documentos_clientes WHERE id = ${documentoId}::uuid AND cliente_id = ${clienteId}::uuid AND etapa_tramite_id = ${etapaId}::uuid AND eliminado_en IS NULL FOR UPDATE`;
      if (!locked.length)
        throw new NotFoundException('Documento no encontrado en la modalidad');
      const doc = await this.documentoModalidad(
        clienteId,
        etapaId,
        documentoId,
        tx,
      );
      if (
        doc.estatus === 'si' ||
        doc._count.envios_documento ||
        doc._count.serviciosComplementariosDocumentos
      )
        throw new ConflictException('Documento confirmado o referenciado');
      const destino = dto.modalidad_destino
        ? modalidadValida(dto.modalidad_destino)
        : m;
      const etapaDestinoId =
        destino === m
          ? etapaId
          : await this.etapaModalidad(clienteId, destino, tx);
      if (dto.tipo_documento_id !== undefined)
        await exigirTipoEnCatalogo(tx, dto.tipo_documento_id);
      const nombre =
        dto.nombre_archivo_original === undefined
          ? file
            ? validarNombreDocumentoModalidad(file.originalname, file.mimetype)
            : undefined
          : validarNombreDocumentoModalidad(
              dto.nombre_archivo_original,
              file?.mimetype ?? doc.mime_type,
            );
      let nuevaClave: string | undefined;
      if (file) {
        try {
          nuevaClave = await this.storage.save(file);
        } catch {
          throw new ServiceUnavailableException(
            'No se pudo almacenar el archivo de reemplazo',
          );
        }
      }
      try {
        const updated = await tx.documentos_clientes.update({
          where: { id: documentoId },
          data: {
            ...(dto.tipo_documento_id !== undefined
              ? { tipo_documento_id: dto.tipo_documento_id }
              : {}),
            ...(nombre !== undefined
              ? { nombre_archivo_original: nombre }
              : {}),
            ...(etapaDestinoId !== etapaId
              ? { etapa_tramite_id: etapaDestinoId }
              : {}),
            ...(nuevaClave
              ? { archivo_path: nuevaClave, mime_type: file!.mimetype }
              : {}),
          },
          select: {
            ...documentoSelect,
            archivo_path: true,
            _count: {
              select: {
                envios_documento: true,
                serviciosComplementariosDocumentos: true,
              },
            },
          },
        });
        return this.metadatosDocumento(updated, destino);
      } catch (error) {
        if (nuevaClave)
          this.logger.error(
            `Reemplazo documental sin confirmar; conciliar archivo nuevo y anterior. documento=${documentoId} actor=${user.id}`,
          );
        throw error;
      }
    });
  }

  async eliminarDocumento(
    clienteId: string,
    modalidad: string,
    documentoId: string,
    user: UsuarioModalidades,
  ): Promise<void> {
    assertAsesor(user);
    const m = modalidadValida(modalidad);
    await this.conBloqueo(clienteId, user, async (tx) => {
      const etapaId = await this.etapaModalidad(clienteId, m, tx);
      const locked = await tx.$queryRaw<
        { id: string; eliminado_en: Date | null }[]
      >`SELECT id, eliminado_en FROM documentos_clientes WHERE id = ${documentoId}::uuid AND cliente_id = ${clienteId}::uuid AND etapa_tramite_id = ${etapaId}::uuid FOR UPDATE`;
      if (!locked.length)
        throw new NotFoundException('Documento no encontrado en la modalidad');
      if (locked[0].eliminado_en !== null) return;
      await tx.documentos_clientes.update({
        where: { id: documentoId },
        data: { eliminado_en: new Date(), eliminado_por: user.id },
      });
    });
  }

  async obtenerDocumento(
    clienteId: string,
    modalidad: string,
    documentoId: string,
    user: UsuarioModalidades,
  ) {
    await this.cliente(clienteId, user);
    const m = modalidadValida(modalidad);
    const etapaId = await this.etapaModalidad(clienteId, m);
    const doc = await this.documentoModalidad(clienteId, etapaId, documentoId);
    let file: Awaited<ReturnType<DocumentStorageService['get']>>;
    try {
      file = await this.storage.get(doc.archivo_path);
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      throw new ServiceUnavailableException('No se pudo recuperar el archivo');
    }
    return {
      file,
      filename: doc.nombre_archivo_original ?? 'documento',
      contentType: doc.mime_type ?? 'application/octet-stream',
    };
  }

  async catalogos(
    user: UsuarioModalidades,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    assertAsesor(user);
    const rows = await (db as any).estatus_tramite.findMany({
      select: { id: true, nombre: true, categoria: true, avance_min: true },
    });
    const porNombre = new Map(rows.map((e: any) => [e.nombre, e]));
    const faltantes = [...ESTADOS_SEGUIMIENTO].filter((n) => !porNombre.has(n));
    if (faltantes.length)
      throw new ConflictException(
        'Catálogo de estatus de trámite incompatible para Modalidades',
      );
    const estatus = [...ESTADOS_SEGUIMIENTO].map((nombre) => {
      const row: any = porNombre.get(nombre)!;
      return {
        id: row.id as number,
        nombre: row.nombre as string,
        categoria: row.categoria as string,
        terminal: nombre === 'Finalizado',
        alternativo: (ESTADOS_ALTERNATIVOS as readonly string[]).includes(
          nombre,
        ),
      };
    });
    return { estatus };
  }

  private async conBloqueo<T>(
    clienteId: string,
    user: UsuarioModalidades,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    assertAsesor(user);
    return this.prisma.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM clientes WHERE id = ${clienteId}::uuid AND asesor_id = ${user.id}::uuid FOR UPDATE`;
        if (rows.length !== 1)
          throw new NotFoundException(
            'Cliente no encontrado o fuera de tu alcance',
          );
        return work(tx);
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 10000,
        timeout: 15000,
      },
    );
  }

  private async cliente(clienteId: string, user: UsuarioModalidades) {
    assertAsesor(user);
    const cliente = await this.prisma.clientes.findFirst({
      where: { id: clienteId, asesor_id: user.id },
      select: clienteSelect,
    });
    if (!cliente)
      throw new NotFoundException(
        'Cliente no encontrado o fuera de tu alcance',
      );
    return cliente;
  }

  private async aplicacion(
    clienteId: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
    asesorId?: string,
  ) {
    const rows = await (db as any).modalidades_aplicacion.findMany({
      where: {
        cliente_id: clienteId,
        ...(asesorId ? { clientes: { asesor_id: asesorId } } : {}),
      },
      include: appInclude,
      take: 2,
    });
    if (rows.length > 1)
      throw new ConflictException(
        'Existen aplicaciones duplicadas; se requiere conciliación',
      );
    const row = rows[0] as Aplicacion | undefined;
    if (row) this.validarAplicacion(row);
    return row ?? null;
  }

  private validarAplicacion(row: Aplicacion) {
    let tipo: string;
    try {
      tipo = tipoSeleccion(seleccionActual(row));
    } catch {
      throw new ConflictException('Selección histórica inconsistente');
    }
    if (
      tipo !== row.tipo_modalidad ||
      row.diagnostico_especializado.cliente_id !== row.cliente_id
    )
      throw new ConflictException('Aplicación o diagnóstico inconsistente');
    for (const m of MODALIDADES) {
      if (
        row[CAMPOS[m].aplica] &&
        !row.seguimientos.some((s) => s.modalidad === m)
      )
        throw new ConflictException(
          'Falta seguimiento individual; revisar migración',
        );
    }
  }

  private nombreEstatus(etapa: EtapaModalidadRow): NombreEstatusLegible | null {
    const nombre = etapa.estatus_tramite?.nombre;

    if (!nombre) return null;

    return (ESTADOS_LEGIBLES as readonly string[]).includes(nombre)
      ? (nombre as NombreEstatusLegible)
      : null;
  }

  private resumen(
  row: Aplicacion,
  etapas: Partial<Record<Modalidad, EtapaModalidadRow | null>>,
) {
    const modalidades = seleccionActual(row).map((m) => {
      const etapa = etapas[m];
      if (!etapa)
        throw new NotFoundException('Etapa de la modalidad no encontrada');
      const nombre = this.nombreEstatus(etapa);
      if (!nombre)
        throw new ConflictException(
          'La modalidad contiene un estatus fuera del catálogo compartido compatible',
        );
      const datos = row.seguimientos.find((s) => s.modalidad === m)!;
      return {
        modalidad: m,
        etapa_tramite_id: etapa.id,
        estatus: { id: etapa.estatus_id, nombre },
        avance_porcentaje: etapa.avance_porcentaje,
        fecha_compromiso: etapa.fecha_compromiso,
        fecha_completada: etapa.fecha_completada,
        accion_a_realizar: etapa.accion_a_realizar,
        fecha_cita_imss: datos.fecha_cita_imss,
        ultimo_salario_diario_registrado:
          datos.ultimo_salario_diario_registrado,
        motivo_cierre: nombre === 'Bloqueado' ? etapa.motivo_rechazo : null,
        creado_el: datos.creado_el,
        actualizado_el: datos.actualizado_el,
        creado_por: datos.creado_por,
        actualizado_por: datos.actualizado_por,
        auditoria_historica_sin_autor: datos.creado_por === null,
      };
    });
    return {
      id: row.id,
      cliente_id: row.cliente_id,
      tipo_modalidad: row.tipo_modalidad,
      estado_general: estadoGeneral(modalidades.map((m) => m.estatus.nombre)),
      creado_el: row.creado_el,
      actualizado_el: row.actualizado_el,
      valores_historicos_compartidos: {
        fecha_cita_imss: row.fecha_cita_imss,
        ultimo_salario_diario_registrado: row.ultimo_salario_diario_registrado,
        motivo_cierre: row.motivo_cierre,
        atribucion_modalidad: null,
      },
      modalidades,
    };
  }

  async findModalidades(clienteId: string, user: UsuarioModalidades) {
    await this.cliente(clienteId, user);
    const row = await this.aplicacion(clienteId, this.prisma, user.id);
    if (!row) return null;
    const [, etapas] = await Promise.all([
      this.catalogos(user),
      this.obtenerEtapasSeleccionadas(clienteId, row, this.prisma),
    ]);
    return this.resumen(row, etapas);
  }

  private async validarClienteNoPausado(
    clienteId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const cliente = await tx.clientes.findFirst({
      where: { id: clienteId },
      select: { pausado: true },
    });

    if (!cliente) {
      throw new NotFoundException('Cliente no encontrado');
    }

    if (cliente.pausado) {
      throw new ConflictException('El cliente está pausado');
    }
  }

  async guardar(
    clienteId: string,
    dto: GuardarModalidadesDto,
    user: UsuarioModalidades,
  ) {
    assertAsesor(user);
    const tipo = validarSeleccion(dto.modalidades);

    return this.conBloqueo(clienteId, user, async (tx) => {
      await this.validarClienteNoPausado(clienteId, tx);

      const original = await this.aplicacion(clienteId, tx);

      if (
    original &&
    seleccionActual(original).some(
      (m) => !dto.modalidades.includes(m),
    )
  ) {
    throw new ConflictException(
      'Retirar o sustituir modalidades requiere una política aprobada',
    );
  }

      const diagnostico = await tx.diagnostico_especializado.findUnique({
        where: { cliente_id: clienteId },
        select: { id: true },
      });

      if (!diagnostico)
        throw new ConflictException(
          'Se requiere el diagnóstico especializado del cliente',
        );

      await this.catalogos(user, tx);
const now = new Date();

      const flags = {
        aplica_m10: dto.modalidades.includes('modalidad_10'),
        aplica_m40: dto.modalidades.includes('modalidad_40'),
        aplica_m40r: dto.modalidades.includes('modalidad_40_retroactiva'),
      };

      let rowId = original?.id;

      if (!original) {
        const created = await tx.modalidades_aplicacion.create({
          data: {
            cliente_id: clienteId,
            diagnostico_id: diagnostico.id,
            tipo_modalidad: tipo as any,
            ...flags,
          },
          select: { id: true },
        });

        rowId = created.id;
      } else if (
        original.tipo_modalidad !== tipo ||
        original.aplica_m10 !== flags.aplica_m10 ||
        original.aplica_m40 !== flags.aplica_m40 ||
        original.aplica_m40r !== flags.aplica_m40r
      ) {
        await tx.modalidades_aplicacion.update({
          where: { id: original.id },
          data: {
            tipo_modalidad: tipo as any,
            actualizado_el: now,
            ...flags,
          },
        });

        rowId = original.id;
      }

      for (const m of dto.modalidades) {
        await tx.modalidades_seguimiento.createMany({
          data: [
            {
              modalidad_aplicacion_id: rowId!,
              modalidad: m,
              creado_por: user.id,
              actualizado_por: user.id,
              creado_el: now,
              actualizado_el: now,
            },
          ],
          skipDuplicates: true,
        });

        await this.asegurarEtapaModalidad(clienteId, m, tx);
      }

      const actual = (await this.aplicacion(clienteId, tx))!;

      const etapas = await this.obtenerEtapasSeleccionadas(
        clienteId,
        actual,
        tx,
      );

      return this.resumen(actual, etapas);
    });
  }

  async actualizar(
    clienteId: string,
    modalidad: string,
    dto: ActualizarModalidadDto,
    user: UsuarioModalidades,
  ) {
    assertAsesor(user);
    const m = modalidadValida(modalidad);
    const allowed = [
      'estatus_id',
      'avance_porcentaje',
      'fecha_cita_imss',
      'ultimo_salario_diario_registrado',
      'motivo_rechazo',
    ];
    if (
      !Object.keys(dto).length ||
      Object.keys(dto).some((k) => !allowed.includes(k))
    )
      throw new BadRequestException('Campos de seguimiento no admitidos');
    if (
      dto.avance_porcentaje !== undefined &&
      (!Number.isInteger(dto.avance_porcentaje) ||
        dto.avance_porcentaje < 0 ||
        dto.avance_porcentaje > 100)
    )
      throw new BadRequestException('Porcentaje de avance inválido');

    return this.conBloqueo(clienteId, user, async (tx) => {
      await this.validarClienteNoPausado(clienteId, tx);

      const row = await this.aplicacion(clienteId, tx);
      if (!row?.[CAMPOS[m].aplica])
        throw new NotFoundException('Modalidad no seleccionada');
      await this.catalogos(user, tx);
      const etapa = await this.asegurarEtapaModalidad(clienteId, m, tx);
      await tx.$queryRaw`SELECT id FROM etapas_tramite WHERE id = ${etapa.id}::uuid FOR UPDATE`;
      const etapaActual = (await tx.etapas_tramite.findUnique({
        where: { id: etapa.id },
        select: {
          id: true,
          cliente_id: true,
          estatus_id: true,
          avance_porcentaje: true,
          accion_a_realizar: true,
          fecha_compromiso: true,
          fecha_completada: true,
          motivo_rechazo: true,
          estatus_tramite: {
            select: { id: true, nombre: true, categoria: true },
          },
        },
      })) as EtapaModalidadRow | null;
      if (!etapaActual)
        throw new NotFoundException('Etapa de la modalidad no encontrada');

      const todos = await tx.estatus_tramite.findMany({
        select: { id: true, nombre: true },
      });

      const nombrePorId = new Map(
        todos.map((e) => [e.id, e.nombre as NombreEstatus]),
      );
      // Mantener las reglas de transición de estatus equivalentes
// a las de EtapasService.cambiarEstatus.
// Por acuerdo del PR #132, no se modifica el módulo de Etapas.
// del PR #132, para evitar modificaciones fuera de Modalidades.
// Ambos módulos deben conservar las mismas reglas de avance,
// fecha_completada y reapertura de avisos.
// La unificación se realizará en un PR independiente.

      if (dto.estatus_id !== undefined || dto.avance_porcentaje !== undefined) {
        const estatusId =
          dto.estatus_id === undefined ? etapaActual.estatus_id : dto.estatus_id;
        const nombreSolicitado = nombrePorId.get(estatusId);
        if (!nombreSolicitado)
          throw new BadRequestException('Estatus inexistente');
        if (
          !(ESTADOS_SEGUIMIENTO as readonly string[]).includes(nombreSolicitado)
        )
          throw new BadRequestException(
            'Estatus no permitido para seguimiento de modalidad',
          );
        const anterior = (etapaActual.estatus_tramite?.nombre ??
          nombrePorId.get(etapaActual.estatus_id)) as NombreEstatus | undefined;
        const nuevo = nombreSolicitado;
        if (!anterior)
          throw new ConflictException(
            'La etapa de la modalidad tiene un estatus incompatible',
          );
        const cambiaEstatus = estatusId !== etapaActual.estatus_id;

        const motivo = dto.motivo_rechazo?.trim();

        if (cambiaEstatus && nuevo === 'Bloqueado' && !motivo) {
          throw new BadRequestException('Bloqueado requiere motivo_rechazo.');
        }
        const cambios: Prisma.etapas_tramiteUncheckedUpdateInput = {
          actualizado_el: new Date(),
        };
        if (cambiaEstatus || dto.avance_porcentaje !== undefined) {
          try {
            cambios.avance_porcentaje = calcularAvance({
              estatusNuevo: nuevo,
              avancePrevio: etapaActual.avance_porcentaje,
              avanceSolicitado: dto.avance_porcentaje,
            });
          } catch (error) {
            if (error instanceof AvanceInvalidoError) {
              throw new BadRequestException(error.message);
            }

            throw error;
          }
        }
        if (cambiaEstatus) {
          cambios.estatus_id = estatusId;

          if (nuevo === 'Finalizado') {
            cambios.fecha_completada = new Date(
              `${fechaLocal(this.reloj.ahora())}T00:00:00.000Z`,
            );
          }

          if (esReactivacion(anterior, nuevo)) {
            cambios.reactivado_en = new Date();
          }
        }

        if (cambiaEstatus && nuevo === 'Bloqueado') {
          cambios.motivo_rechazo = motivo;
        }
        await tx.etapas_tramite.update({
          where: { id: etapaActual.id },
          data: cambios,
        });
        if (cambiaEstatus) {
          await tx.etapas_tramite_historial.create({
            data: {
              etapa_tramite_id: etapaActual.id,
              estatus_anterior_id: etapaActual.estatus_id,
              estatus_nuevo_id: estatusId,
              motivo_rechazo: nuevo === 'Bloqueado' ? (motivo ?? null) : null,
              cambiado_por: user.id,
              fecha_cambio: new Date(),
            },
          });
        }
      }

      if (
        dto.fecha_cita_imss !== undefined ||
        dto.ultimo_salario_diario_registrado !== undefined
      ) {
        const now = new Date();
        await tx.modalidades_seguimiento.update({
          where: {
            modalidad_aplicacion_id_modalidad: {
              modalidad_aplicacion_id: row.id,
              modalidad: m,
            },
          },
          data: {
            actualizado_el: now,
            actualizado_por: user.id,
            ...(dto.fecha_cita_imss !== undefined
              ? {
                  fecha_cita_imss:
                    dto.fecha_cita_imss === null
                      ? null
                      : new Date(`${dto.fecha_cita_imss}T00:00:00Z`),
                }
              : {}),
            ...(dto.ultimo_salario_diario_registrado !== undefined
              ? {
                  ultimo_salario_diario_registrado:
                    dto.ultimo_salario_diario_registrado,
                }
              : {}),
          },
        });
        await tx.modalidades_aplicacion.update({
          where: { id: row.id },
          data: { actualizado_el: now },
        });
      }

      const actual = (await this.aplicacion(clienteId, tx))!;
      const etapas = await this.obtenerEtapasSeleccionadas(
        clienteId,
        actual,
        tx,
      );
      return this.resumen(actual, etapas).modalidades.find(
        (s) => s.modalidad === m,
      )!;
    });
  }

  private intervalo(desde?: string, hasta?: string) {
    if (desde && hasta && desde > hasta)
      throw new BadRequestException(
        'El inicio del intervalo es posterior al fin',
      );
    return {
      ...(desde ? { gte: new Date(`${desde}T00:00:00Z`) } : {}),
      ...(hasta ? { lte: new Date(`${hasta}T00:00:00Z`) } : {}),
    };
  }

  private normalizarBusqueda(texto: string): string {
    return texto
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  private async clientesIdsPorBusqueda(
    asesorId: string,
    q: string,
  ): Promise<string[] | null> {
    const tokens = this.normalizarBusqueda(q).split(/\s+/).filter(Boolean);
    if (!tokens.length) return null;
    // Búsqueda insensible a mayúsculas/acentos sin depender de extensión unaccent.
    const conditions = tokens.map((token) => {
      const like = '%' + token + '%';
      return Prisma.sql`(
      translate(lower(coalesce(nombre,'')), 'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunaeiouun') LIKE ${like}
      OR translate(lower(coalesce(apellido_paterno,'')), 'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunaeiouun') LIKE ${like}
      OR translate(lower(coalesce(apellido_materno,'')), 'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunaeiouun') LIKE ${like}
    )`;
    });
    const rows = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id FROM clientes
      WHERE asesor_id = ${asesorId}::uuid
      AND ${Prisma.join(conditions, ' AND ')}
    `);
    return rows.map((r) => r.id);
  }

  async findClientes(q: QueryModalidadesClientesDto, user: UsuarioModalidades) {
    assertAsesor(user);
    const rango = this.intervalo(q.fecha_desde, q.fecha_hasta);
    if (q.modalidad && q.combinacion)
      throw new BadRequestException(
        'Utilice modalidad o combinación, no ambos filtros',
      );
    const cats = await this.catalogos(user);
    if (
      q.estatus_id !== undefined &&
      !cats.estatus.some((e) => e.id === q.estatus_id)
    )
      throw new BadRequestException(
        'Estatus inexistente o no permitido para modalidades',
      );
    const modes = q.modalidad ? [q.modalidad] : [...MODALIDADES];
    const filtro: Prisma.modalidades_aplicacionWhereInput = {
      ...(q.combinacion === 'mixto'
        ? {
            AND: [
              {
                OR: [
                  { aplica_m10: true, aplica_m40: false, aplica_m40r: true },
                  { aplica_m10: false, aplica_m40: true, aplica_m40r: true },
                ],
              },
            ],
          }
        : q.combinacion
          ? {
              aplica_m40r: true,
              aplica_m10: q.combinacion === 'm10_m40r',
              aplica_m40: q.combinacion === 'm40_m40r',
            }
          : {}),
      OR: modes.map((m) => {
        const cfg = CAMPOS[m];
        return {
          [cfg.aplica]: true,
          ...(q.estatus_id
            ? {
                clientes: {
                  etapas_tramite: {
                    some: {
                      estatus_id: q.estatus_id,
                      etapas_proceso: {
                        numero_paso: cfg.paso,
                        nombre: cfg.etapa,
                      },
                    },
                  },
                },
              }
            : {}),
          ...(q.fecha_desde || q.fecha_hasta
            ? {
                seguimientos: {
                  some: { modalidad: m, fecha_cita_imss: rango },
                },
              }
            : {}),
        };
      }),
    };
    const idsBusqueda = q.q
      ? await this.clientesIdsPorBusqueda(user.id, q.q)
      : null;
    const where: Prisma.clientesWhereInput = {
      asesor_id: user.id,
      modalidades_aplicacion: { some: filtro },
      ...(idsBusqueda ? { id: { in: idsBusqueda } } : {}),
    };
    const [clientes, total] = await Promise.all([
      this.prisma.clientes.findMany({
        where,
        select: {
          ...clienteSelect,
          modalidades_aplicacion: { include: appInclude },
        },
        orderBy:
          q.orden === 'ingreso'
            ? [{ fecha_ingreso: 'desc' }, { id: 'asc' }]
            : [{ apellido_paterno: 'asc' }, { nombre: 'asc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
      this.prisma.clientes.count({ where }),
    ]);
    const data = await Promise.all(
      clientes.map(async ({ modalidades_aplicacion: apps, ...cliente }) => {
        if (apps.length !== 1)
          throw new ConflictException(
            'Aplicaciones duplicadas; se requiere conciliación',
          );
        this.validarAplicacion(apps[0]);
        const etapas = await this.obtenerEtapasSeleccionadas(
          cliente.id,
          apps[0],
          this.prisma,
        );
        return { ...cliente, seguimiento: this.resumen(apps[0], etapas) };
      }),
    );
    return {
      data,
      pagination: {
        page: q.page,
        limit: q.limit,
        total,
        totalPages: Math.ceil(total / q.limit),
      },
    };
  }

  async findCliente(clienteId: string, user: UsuarioModalidades) {
    const cliente = await this.cliente(clienteId, user);
    const [seguimiento, agenda, documentos] = await Promise.all([
      this.findModalidades(clienteId, user),
      this.agenda({ cliente_id: clienteId }, user),
      this.documentosCliente(clienteId),
    ]);
    return { cliente, seguimiento, agenda, documentos };
  }

  async findModalidad(
    clienteId: string,
    modalidad: string,
    user: UsuarioModalidades,
  ) {
    const m = modalidadValida(modalidad);
    const resumen = await this.findModalidades(clienteId, user);
    const seguimiento = resumen?.modalidades.find((s) => s.modalidad === m);
    if (!seguimiento) throw new NotFoundException('Modalidad no seleccionada');
    const diagnostico = await this.prisma.diagnostico_especializado.findUnique({
      where: { cliente_id: clienteId },
      select: {
        id: true,
        fecha_analisis: true,
        observaciones_regimen: true,
        semanas_reconocidas_al_baja: true,
        ...(m === 'modalidad_10'
          ? {
              trabaja_cuenta_propia: true,
              actividad_economica: true,
              ingreso_mensual_aproximado: true,
              conclusion_modalidad_10: true,
              comentarios_modalidad_10: true,
              diagnostico_objetivos_m10: {
                include: { objetivo_modalidad_10: true },
              },
              modalidad10_criterios: true,
            }
          : {}),
        ...(m === 'modalidad_40'
          ? {
              fecha_ultima_baja: true,
              ultimo_salario_cotizado: true,
              dado_de_baja_regimen_obligatorio: true,
              salario_propuesto_m40: true,
              meses_propuestos_m40: true,
              conclusion_modalidad_40: true,
              comentarios_modalidad_40: true,
              diagnostico_objetivos_m40: {
                include: { objetivo_modalidad_40: true },
              },
              modalidad40_criterios: true,
            }
          : {}),
        ...(m === 'modalidad_40_retroactiva'
          ? {
              analisis_modalidad40_retroactivo: {
                include: { retroactivo_evaluacion_conveniencia: true },
              },
            }
          : {}),
      },
    });
    const etapa = await this.obtenerEtapaModalidad(clienteId, m, this.prisma);
    return {
      cliente: await this.cliente(clienteId, user),
      seguimiento,
      diagnostico_referencia: diagnostico,
      etapa_referencia: etapa
        ? {
            id: etapa.id,
            avance_porcentaje: etapa.avance_porcentaje,
            accion_a_realizar: etapa.accion_a_realizar,
            fecha_compromiso: etapa.fecha_compromiso,
            fecha_completada: etapa.fecha_completada,
            estatus_id: etapa.estatus_id,
          }
        : null,
      valores_historicos_compartidos: resumen!.valores_historicos_compartidos,
      limitaciones: {
        etapa_no_disponible: !etapa,
        sincronizacion_etapa_modalidad: false,
        finales_alternativos_pendientes: false,
      },
    };
  }

  async agenda(q: QueryModalidadesAgendaDto, user: UsuarioModalidades) {
    assertAsesor(user);
    if (q.cliente_id) await this.cliente(q.cliente_id, user);
    const fecha = this.intervalo(q.fecha_desde, q.fecha_hasta);
    const clienteWhere: Prisma.clientesWhereInput = {
      asesor_id: user.id,
      ...(q.cliente_id ? { id: q.cliente_id } : {}),
      modalidades_aplicacion: { some: {} },
    };
    const [eventos, etapas, aplicaciones] = await Promise.all([
      this.prisma.eventos_agenda.findMany({
        where: {
          asesor_id: user.id,
          clientes: clienteWhere,
          fecha,
          ...(q.estatus ? { estatus: q.estatus } : {}),
        },
        select: {
          id: true,
          cliente_id: true,
          fecha: true,
          hora: true,
          motivo: true,
          estatus: true,
        },
        orderBy: [{ fecha: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.etapas_tramite.findMany({
        where: {
          clientes: clienteWhere,
          fecha_compromiso: { not: null, ...fecha },
          etapas_proceso: { numero_paso: { in: [5, 6, 7] } },
        },
        select: {
          id: true,
          cliente_id: true,
          fecha_compromiso: true,
          accion_a_realizar: true,
          etapas_proceso: true,
          estatus_tramite: { select: { nombre: true, categoria: true } },
        },
      }),
      this.prisma.modalidades_aplicacion.findMany({
        where: { clientes: clienteWhere },
        include: appInclude,
      }),
    ]);
    const now = new Date();
    const selected = new Map<string, string[]>();
    for (const app of aplicaciones) {
      this.validarAplicacion(app);
      if (selected.has(app.cliente_id))
        throw new ConflictException('Aplicaciones duplicadas');
      selected.set(app.cliente_id, seleccionActual(app));
    }
    return {
      zona_horaria: 'America/Cancun',
      eventos: eventos.map((e) => {
        return {
          ...e,
          modalidad: null,
          clasificacion:
            e.estatus === 'pendiente'
              ? clasificarEvento(e.fecha, e.hora, now)
              : null,
        };
      }),
      compromisos: etapas
        .filter((e) => {
          const m = modalidadDeEtapa(e.etapas_proceso);
          return m && selected.get(e.cliente_id)?.includes(m);
        })
        .map((e) => ({
          ...e,
          modalidad: modalidadDeEtapa(e.etapas_proceso),
          clasificacion: ['pendiente', 'en_proceso'].includes(
            e.estatus_tramite.categoria,
          )
            ? clasificarFecha(e.fecha_compromiso!, now)
            : null,
        })),
      citas_imss: aplicaciones.flatMap((app) =>
        app.seguimientos
          .filter(
            (s) =>
              selected.get(app.cliente_id)!.includes(s.modalidad) &&
              s.fecha_cita_imss &&
              (!fecha.gte || s.fecha_cita_imss >= fecha.gte) &&
              (!fecha.lte || s.fecha_cita_imss <= fecha.lte),
          )
          .map((s) => ({
            cliente_id: app.cliente_id,
            modalidad: s.modalidad,
            fecha: s.fecha_cita_imss,
            clasificacion_fecha: clasificarFecha(s.fecha_cita_imss!, now),
            cumplimiento: null,
          })),
      ),
    };
  }

  async alertas(q: QueryModalidadesAgendaDto, user: UsuarioModalidades) {
    const agenda = await this.agenda(q, user);
    const eventoIds = agenda.eventos.map((e) => e.id),
      etapaIds = agenda.compromisos.map((e) => e.id);
    const avisos = await this.prisma.avisos.findMany({
      where: {
        atendido: false,
        OR: [
          { evento_id: { in: eventoIds }, etapa_tramite_id: null },
          { etapa_tramite_id: { in: etapaIds }, evento_id: null },
        ],
      },
      select: {
        id: true,
        tipo: true,
        evento_id: true,
        etapa_tramite_id: true,
        fecha_alerta: true,
        atendido: true,
      },
      orderBy: { fecha_alerta: 'asc' },
    });
    return {
      ...agenda,
      avisos: avisos.map((a) => ({
        ...a,
        vigente: a.fecha_alerta <= new Date(),
      })),
      umbral_proximidad_dias: null,
    };
  }

  async indicadores(user: UsuarioModalidades) {
    assertAsesor(user);
    const [apps, , agenda] = await Promise.all([
      this.prisma.modalidades_aplicacion.findMany({
        where: { clientes: { asesor_id: user.id } },
        include: appInclude,
      }),
      this.catalogos(user),
      this.agenda({}, user),
    ]);
    const clientes = new Set<string>();
    const cantidades = Object.fromEntries(MODALIDADES.map((m) => [m, 0]));
    const porEstatus: Record<string, number> = {};
    let mixtas = 0,
      concluidas = 0;
    for (const app of apps) {
      this.validarAplicacion(app);
      if (clientes.has(app.cliente_id))
        throw new ConflictException('Aplicaciones duplicadas');
      clientes.add(app.cliente_id);
      if (app.tipo_modalidad === 'mixto') mixtas++;
      const etapas = await this.obtenerEtapasSeleccionadas(
        app.cliente_id,
        app,
        this.prisma,
      );
      for (const m of seleccionActual(app)) {
        cantidades[m]++;
        const etapa = etapas[m];
        const nombre = etapa ? this.nombreEstatus(etapa) : null;

        const key = nombre ?? 'sin_estatus';

        porEstatus[key] = (porEstatus[key] ?? 0) + 1;

        if (nombre === 'Finalizado') concluidas++;
      }
    }
    return {
      total_clientes: clientes.size,
      por_modalidad: cantidades,
      estrategias_mixtas: mixtas,
      por_estatus: porEstatus,
      modalidades_concluidas: concluidas,
      citas_futuras: agenda.eventos.filter((e) => e.clasificacion === 'futuro')
        .length,
      citas_vencidas: agenda.eventos.filter(
        (e) => e.clasificacion === 'vencido',
      ).length,
      compromisos_pendientes: agenda.compromisos.filter(
        (e) => e.clasificacion !== null,
      ).length,
      compromisos_vencidos: agenda.compromisos.filter(
        (e) => e.clasificacion === 'vencido',
      ).length,
      umbral_proximidad_dias: null,
    };
  }
}
