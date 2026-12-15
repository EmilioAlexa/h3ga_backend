import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { CurrentUser } from '../gestion-auxiliares/gestion-auxiliares.service';
import { CreateEnvioDto } from './dto/create-envio.dto';
import { UpdateEnvioDto } from './dto/update-envio.dto';
import { DocumentStorageService } from '../almacenamiento-documentos/document-storage.service';
import { CargarDocumentoDto, MetadatosDocumentoDto, QueryDocumentosDto } from './dto/documento-expediente.dto';
import { validarDocumento } from './documento-expediente.validator';
import { assertAsesor, CAMPOS, modalidadDeEtapa, seleccionActual } from '../modalidades/modalidades.rules';
import { REEMPLAZO_BLOQUEADO } from '../documentos-cliente/documentos-subir.service';
import { TIPOS_DOCUMENTO_UNICOS } from '../documentos-cliente/reglas-archivo';
import { Reloj } from '../../common/fechas';
import { exigirTipoEnCatalogo, siguienteFolio } from '../documentos-cliente/folio-documento';

const documentoSelect = { id: true, cliente_id: true, tipo_documento_id: true, nombre_archivo_original: true, mime_type: true, estatus: true, numero_referencia: true, fecha_carga: true, observaciones: true, subido_por: true, etapa_tramite_id: true, tipo_documento: { select: { nombre: true } }, etapa_tramite: { select: { cliente_id: true, etapas_proceso: { select: { numero_paso: true, nombre: true } } } } } satisfies Prisma.documentos_clientesSelect;

@Injectable()
export class GestionDocumentalService {
  private readonly logger = new Logger(GestionDocumentalService.name);
  constructor(private readonly prisma: PrismaService, private readonly storage: DocumentStorageService, private readonly reloj: Reloj = new Reloj()) {}

  async findTareas(user: CurrentUser) {
    this.requireAuxiliar(user);
    return this.prisma.tareas_auxiliar.findMany({ where: { auxiliar_id: user.id }, include: { clientes: { select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true } } }, orderBy: { creado_en: 'desc' } });
  }

  async findExpediente(clienteId: string, user: CurrentUser) {
    await this.assertClienteAutorizado(clienteId, user);
    const cliente = await this.prisma.clientes.findUnique({ where: { id: clienteId }, select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true, asesor_id: true, documentos_clientes: { where: { eliminado_en: null }, select: { id: true, tipo_documento_id: true, nombre_archivo_original: true, mime_type: true, estatus: true, fecha_carga: true, observaciones: true, tipo_documento: { select: { nombre: true } } }, orderBy: { fecha_carga: 'desc' } } } });
    if (!cliente || user.roles.nombre !== 'asesor') return cliente;
    const etapas = await this.prisma.etapas_tramite.findMany({
      where: { cliente_id: clienteId, clientes: { asesor_id: user.id }, etapas_proceso: { numero_paso: { gte: 8, lte: 14 } }, pension_final_datos_tramite: { isNot: null } },
      select: { id: true, etapas_proceso: { select: { numero_paso: true, nombre: true } }, pension_final_datos_tramite: { select: { fecha_solicitud: true, fecha_resolucion: true } } },
      orderBy: [{ etapas_proceso: { numero_paso: 'asc' } }, { id: 'asc' }],
    });
    return { ...cliente, fechas_institucionales: etapas.map((etapa) => ({
      etapa_tramite_id: etapa.id, etapa: etapa.etapas_proceso,
      fecha_solicitud: etapa.pension_final_datos_tramite?.fecha_solicitud ?? null,
      fecha_resolucion: etapa.pension_final_datos_tramite?.fecha_resolucion ?? null,
    })) };
  }

  // Consulta de solo lectura que consolida los datos institucionales ya existentes del cliente.
  // La fecha de cita IMSS se toma de los seguimientos de las modalidades seleccionadas; si las
  // modalidades seleccionadas no comparten una única fecha se devuelve null para no atribuir una cita.
  async findDatosInstitucionales(clienteId: string, user: CurrentUser) {
    await this.assertClienteAutorizado(clienteId, user);
    const cliente = await this.prisma.clientes.findUnique({
      where: { id: clienteId },
      select: {
        regimen_principal: { select: { id: true, nombre: true } },
        subdelegacion_imss_probable: true,
        semanas_a_recuperar: true,
        semanas_imss_reconocidas: true,
        diagnostico_especializado: { select: { fecha_primera_cotizacion: true, fecha_ultima_baja: true, fecha_vencimiento_conservacion: true, tiene_conservacion_derechos: true, dentro_de_conservacion: true, semanas_efectivas_pension: true } },
        historial_laboral: { select: { ultimo_patron: true } },
        modalidades_aplicacion: { select: { aplica_m10: true, aplica_m40: true, aplica_m40r: true, seguimientos: { select: { modalidad: true, fecha_cita_imss: true } } } },
      },
    });
    if (!cliente) throw new NotFoundException('Cliente no encontrado o fuera de tu alcance');
    // Misma regla que ModalidadesService: más de una aplicación exige conciliación.
    if (cliente.modalidades_aplicacion.length > 1) throw new ConflictException('Existen aplicaciones de modalidad duplicadas; se requiere conciliación');
    const aplicacion = cliente.modalidades_aplicacion[0];
    const seleccion = new Set<string>(aplicacion ? seleccionActual(aplicacion) : []);
    const fechasCita = aplicacion
      ? [...new Set(aplicacion.seguimientos.flatMap((s) => (s.fecha_cita_imss && seleccion.has(s.modalidad) ? [s.fecha_cita_imss.toISOString()] : [])))]
      : [];
    const diagnostico = cliente.diagnostico_especializado;
    return {
      cliente_id: clienteId,
      regimen: cliente.regimen_principal ?? null,
      primer_alta_imss: diagnostico?.fecha_primera_cotizacion ?? null,
      ultima_baja_laboral: {
        fecha: diagnostico?.fecha_ultima_baja ?? null,
        ultimo_patron: cliente.historial_laboral?.ultimo_patron ?? null,
      },
      conservacion_derechos: {
        fecha_vencimiento: diagnostico?.fecha_vencimiento_conservacion ?? null,
        tiene_conservacion_derechos: diagnostico?.tiene_conservacion_derechos ?? null,
        dentro_de_conservacion: diagnostico?.dentro_de_conservacion ?? null,
      },
      cita_imss: {
        subdelegacion: cliente.subdelegacion_imss_probable ?? null,
        fecha: fechasCita.length === 1 ? new Date(fechasCita[0]) : null,
      },
      semanas: {
        a_recuperar: cliente.semanas_a_recuperar ?? null,
        efectivas_pension: diagnostico?.semanas_efectivas_pension ?? null,
        imss_reconocidas: cliente.semanas_imss_reconocidas ?? null,
      },
    };
  }

  async findDocumentos(clienteId: string, user: CurrentUser, query: QueryDocumentosDto = {}) {
    await this.assertClienteAutorizado(clienteId, user);
    if (query.etapa_tramite_id) {
      const etapa = await this.prisma.etapas_tramite.findFirst({ where: { id: query.etapa_tramite_id, cliente_id: clienteId }, select: { id: true } });
      if (!etapa) throw new NotFoundException('Etapa no encontrada en el cliente');
    }
    const rows = await this.prisma.documentos_clientes.findMany({ where: { cliente_id: clienteId, eliminado_en: null, ...(query.etapa_tramite_id ? { etapa_tramite_id: query.etapa_tramite_id } : {}) }, select: documentoSelect, orderBy: [{ fecha_carga: 'desc' }, { id: 'asc' }] });
    return rows.map((d) => {
      if (d.etapa_tramite && d.etapa_tramite.cliente_id !== d.cliente_id) throw new ConflictException('Documento asociado a una etapa de otro cliente; requiere conciliación');
      return { ...d, estatus: d.estatus ?? 'por_confirmar', modalidad: d.etapa_tramite ? modalidadDeEtapa(d.etapa_tramite.etapas_proceso) : null, general: d.etapa_tramite_id === null };
    });
  }

  // Incorpora al expediente la versión aprobada por el asesor reutilizando la misma clave de
  // almacenamiento de versiones_documento: no se copia ni se vuelve a guardar el archivo.
  //
  // Los tipos únicos (los mismos de la subida) no deben quedar duplicados en el expediente. Si ya
  // existe uno del mismo tipo y es general: se bloquea cuando está confirmado o referenciado, y se
  // reemplaza cuando es un borrador sin referencias. Los archivos reemplazados se devuelven para que
  // el llamador los limpie DESPUÉS del commit (nunca dentro de la transacción).
  async incorporarVersionAprobada(
    tx: Prisma.TransactionClient,
    envio: { cliente_id: string; tipo_documento_id: number },
    version: { archivo_path: string; nombre_archivo_original: string | null; mime_type: string | null; subido_por: string; fecha_carga: Date },
    comentario: string | undefined,
  ): Promise<{ documento: { id: string }; archivosReemplazados: string[] }> {
    const tipo = await tx.tipo_documento.findUnique({ where: { id: envio.tipo_documento_id }, select: { nombre: true } });
    if (!tipo) throw new BadRequestException('El tipo de documento no existe');

    let archivosReemplazados: string[] = [];
    if (TIPOS_DOCUMENTO_UNICOS.includes(tipo.nombre)) {
      const vigentes = await tx.documentos_clientes.findMany({
        where: { cliente_id: envio.cliente_id, tipo_documento_id: envio.tipo_documento_id, etapa_tramite_id: null, eliminado_en: null },
        select: { id: true, archivo_path: true, estatus: true, _count: { select: { envios_documento: true, serviciosComplementariosDocumentos: true } } },
      });
      if (vigentes.some((v) => v.estatus === 'si' || v._count.envios_documento > 0 || v._count.serviciosComplementariosDocumentos > 0)) {
        throw new ConflictException(REEMPLAZO_BLOQUEADO);
      }
      if (vigentes.length > 0) {
        await tx.documentos_clientes.deleteMany({ where: { id: { in: vigentes.map((v) => v.id) } } });
        archivosReemplazados = vigentes.map((v) => v.archivo_path);
      }
    }

    const documento = await tx.documentos_clientes.create({
      data: {
        cliente_id: envio.cliente_id,
        tipo_documento_id: envio.tipo_documento_id,
        archivo_path: version.archivo_path,
        nombre_archivo_original: version.nombre_archivo_original,
        mime_type: version.mime_type,
        // La validación del asesor confirma el documento; queda protegido frente a reemplazos y borrados.
        estatus: 'si',
        observaciones: comentario?.trim() || null,
        subido_por: version.subido_por,
        fecha_carga: version.fecha_carga,
        numero_referencia: await siguienteFolio(tx, this.reloj.ahora()),
      },
      select: { id: true, cliente_id: true, tipo_documento_id: true, nombre_archivo_original: true, mime_type: true, estatus: true, fecha_carga: true, observaciones: true, subido_por: true },
    });
    return { documento, archivosReemplazados };
  }

  // Limpieza best-effort de los archivos sustituidos: un huérfano no debe tumbar una validación que
  // ya se confirmó en PostgreSQL. Se invoca solo después del commit de la transacción.
  async limpiarArchivosReemplazados(claves: string[]): Promise<void> {
    for (const clave of claves) {
      try {
        await this.storage.remove(clave);
      } catch {
        this.logger.warn(`No se pudo borrar el archivo reemplazado ${clave}.`);
      }
    }
  }

  async cargarDocumento(clienteId: string, dto: CargarDocumentoDto, file: Express.Multer.File | undefined, user: CurrentUser) {
    assertAsesor(user);
    await this.assertClienteAutorizado(clienteId, user);
    validarDocumento(file);
    let key: string | undefined;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const own = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM clientes WHERE id = ${clienteId}::uuid AND asesor_id = ${user.id}::uuid FOR UPDATE`;
        if (!own.length) throw new NotFoundException('Cliente no encontrado o fuera de tu alcance');
        if (dto.etapa_tramite_id) {
          const etapa = await tx.etapas_tramite.findFirst({ where: { id: dto.etapa_tramite_id, cliente_id: clienteId }, include: { etapas_proceso: true } });
          const m = etapa && modalidadDeEtapa(etapa.etapas_proceso);
          if (!etapa || !m) throw new BadRequestException('Etapa de modalidad inexistente o sin correspondencia verificada');
          const apps = await tx.modalidades_aplicacion.findMany({ where: { cliente_id: clienteId }, take: 2 });
          if (apps.length !== 1 || !apps[0][CAMPOS[m].aplica]) throw new ConflictException('La etapa no corresponde a una modalidad seleccionada inequívoca');
        }
        await exigirTipoEnCatalogo(tx, dto.tipo_documento_id);
        key = await this.storage.save(file!);
        return tx.documentos_clientes.create({ data: { cliente_id: clienteId, tipo_documento_id: dto.tipo_documento_id, etapa_tramite_id: dto.etapa_tramite_id,
          archivo_path: key, nombre_archivo_original: file!.originalname, mime_type: file!.mimetype, subido_por: user.id,
          observaciones: dto.observaciones, numero_referencia: await siguienteFolio(tx, this.reloj.ahora()), // el folio lo genera el servidor; el del cliente se ignora
        }, select: documentoSelect });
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

  async obtenerDocumento(documentoId: string, user: CurrentUser) {
    // Alcance comprobado antes de recuperar cualquier contenido físico.
    if (!['asesor', 'auxiliar administrativo'].includes(user.roles?.nombre)) throw new ForbiddenException('Rol sin acceso documental');
    const doc = await this.prisma.documentos_clientes.findUnique({ where: { id: documentoId, eliminado_en: null }, select: { ...documentoSelect, archivo_path: true } });
    if (!doc) throw new NotFoundException('Documento no encontrado');
    await this.assertClienteAutorizado(doc.cliente_id, user);
    if (doc.etapa_tramite && doc.etapa_tramite.cliente_id !== doc.cliente_id) throw new ConflictException('Documento asociado a una etapa de otro cliente');
    return { file: await this.storage.get(doc.archivo_path), filename: doc.nombre_archivo_original ?? 'documento', contentType: doc.mime_type ?? 'application/octet-stream' };
  }

  async actualizarMetadatos(documentoId: string, dto: MetadatosDocumentoDto, user: CurrentUser) {
    assertAsesor(user);
    if (!Object.keys(dto).length || Object.keys(dto).some((k) => !['observaciones', 'numero_referencia'].includes(k))) throw new BadRequestException('Metadatos no admitidos');
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT d.id FROM documentos_clientes d JOIN clientes c ON c.id = d.cliente_id WHERE d.id = ${documentoId}::uuid AND c.asesor_id = ${user.id}::uuid AND d.eliminado_en IS NULL FOR UPDATE OF c, d`;
      if (!rows.length) throw new NotFoundException('Documento no encontrado o fuera de tu alcance');
      const doc = await tx.documentos_clientes.findUnique({ where: { id: documentoId }, select: { estatus: true, _count: { select: { envios_documento: true, serviciosComplementariosDocumentos: true } } } });
      if (doc?.estatus === 'si' || doc?._count.envios_documento || doc?._count.serviciosComplementariosDocumentos) throw new ConflictException('Documento confirmado o referenciado; se requiere una política de modificación');
      return tx.documentos_clientes.update({ where: { id: documentoId }, data: { ...(dto.observaciones !== undefined ? { observaciones: dto.observaciones } : {}) }, select: documentoSelect }); // el folio (numero_referencia) es inmutable: se acepta pero se ignora
    });
  }

  async eliminarDocumento(documentoId: string, user: CurrentUser): Promise<void> {
    assertAsesor(user);
    let deleteAttempted = false;
    try {
      await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ id: string }[]>`SELECT d.id FROM documentos_clientes d JOIN clientes c ON c.id = d.cliente_id WHERE d.id = ${documentoId}::uuid AND c.asesor_id = ${user.id}::uuid AND d.eliminado_en IS NULL FOR UPDATE OF c, d`;
        if (!rows.length) throw new NotFoundException('Documento no encontrado o fuera de tu alcance');
        const doc = await tx.documentos_clientes.findUnique({ where: { id: documentoId }, select: { estatus: true, _count: { select: { envios_documento: true, serviciosComplementariosDocumentos: true } } } });
        if (!doc) throw new NotFoundException('Documento no encontrado o fuera de tu alcance');
        if (doc.estatus === 'si' || doc._count.envios_documento || doc._count.serviciosComplementariosDocumentos) throw new ConflictException('Documento confirmado o referenciado');
        // Se registra antes del DELETE: una caída durante el commit requiere conciliación.
        this.logger.warn(`Eliminación documental iniciada; conciliar almacenamiento. documento=${documentoId} actor=${user.id}`);
        deleteAttempted = true;
        await tx.documentos_clientes.delete({ where: { id: documentoId } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') throw new ConflictException('Documento referenciado');
      if (error instanceof NotFoundException || error instanceof ConflictException) throw error;
      if (deleteAttempted) this.logger.error(`Resultado de eliminación documental no confirmado; conciliar almacenamiento y registro. documento=${documentoId} actor=${user.id}`);
      throw new ServiceUnavailableException('No se pudo confirmar la eliminación; requiere revisión');
    }
    // Ningún protocolo compartido impide que se cree una referencia concurrente al archivo.
    this.logger.warn(`Registro documental eliminado; archivo conservado para conciliación. documento=${documentoId} actor=${user.id}`);
  }

  async createEnvio(dto: CreateEnvioDto, user: CurrentUser) {
    this.requireAuxiliar(user);
    let clienteId: string;
    let tareaId: string | null = null;
    if (dto.tarea_id) {
      const tarea = await this.prisma.tareas_auxiliar.findFirst({ where: { id: dto.tarea_id, auxiliar_id: user.id, estatus: { notIn: ['validada', 'cancelada'] } } });
      if (!tarea) throw new NotFoundException('Tarea no encontrada o no disponible para entrega');
      // El cliente siempre proviene de la tarea; un cliente_id distinto es una combinación contradictoria.
      if (dto.cliente_id && dto.cliente_id.toLowerCase() !== tarea.cliente_id.toLowerCase()) throw new BadRequestException('El cliente no corresponde a la tarea indicada');
      clienteId = tarea.cliente_id;
      tareaId = tarea.id;
    } else {
      if (!dto.cliente_id) throw new BadRequestException('Se requiere cliente_id cuando el envío no tiene tarea');
      clienteId = dto.cliente_id;
    }
    await this.assertAsignacionActiva(clienteId, user.id);
    const tipo = await this.prisma.tipo_documento.findUnique({ where: { id: dto.tipo_documento_id } });
    if (!tipo) throw new BadRequestException('El tipo de documento no existe');
    try {
      return await this.prisma.envios_documento.create({ data: { cliente_id: clienteId, tarea_id: tareaId, titulo: dto.titulo, tipo_documento_id: dto.tipo_documento_id, creado_por: user.id } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') throw new ConflictException('Una relación del envío ya no está disponible');
      throw error;
    }
  }

  async updateEnvio(envioId: string, dto: UpdateEnvioDto, user: CurrentUser) {
    this.requireAuxiliar(user);
    if (dto.titulo === undefined && dto.tipo_documento_id === undefined && dto.tarea_id === undefined) throw new BadRequestException('Se requiere al menos un campo para actualizar');

    return this.prisma.$transaction(async (tx) => {
      // Revisión/cierre usa el mismo bloqueo para serializar la edición con el cambio de estado final.
      const bloqueado = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM envios_documento WHERE id = ${envioId}::uuid FOR UPDATE`;
      if (!bloqueado.length) throw new NotFoundException('Envío no encontrado o fuera de tu alcance');

      const envio = await tx.envios_documento.findFirst({
        where: { id: envioId, creado_por: user.id },
        select: { id: true, cliente_id: true, documento_cliente_id: true, eliminado_en: true, cerrado_en: true, estatus_envio_documento: { select: { es_final: true } } },
      });
      if (!envio) throw new NotFoundException('Envío no encontrado o fuera de tu alcance');
      if (envio.eliminado_en || envio.cerrado_en || envio.documento_cliente_id || envio.estatus_envio_documento?.es_final) {
        throw new ConflictException('El envío ya está cerrado y no admite cambios de metadatos');
      }

      const asignacion = await tx.cliente_auxiliares.findFirst({ where: { cliente_id: envio.cliente_id, auxiliar_id: user.id, activo: true }, select: { id: true } });
      if (!asignacion) throw new ForbiddenException('No tienes una asignación activa para este cliente');

      if (dto.tipo_documento_id !== undefined && !await tx.tipo_documento.findUnique({ where: { id: dto.tipo_documento_id }, select: { id: true } })) {
        throw new BadRequestException('El tipo de documento no existe');
      }

      if (dto.tarea_id !== undefined && dto.tarea_id !== null) {
        const tarea = await tx.tareas_auxiliar.findFirst({
          where: { id: dto.tarea_id, cliente_id: envio.cliente_id, auxiliar_id: user.id, estatus: { notIn: ['validada', 'cancelada'] } },
          select: { id: true },
        });
        if (!tarea) throw new NotFoundException('Tarea no encontrada o no disponible para este envío');
      }

      const data = {
        ...(dto.titulo !== undefined ? { titulo: dto.titulo } : {}),
        ...(dto.tipo_documento_id !== undefined ? { tipo_documento_id: dto.tipo_documento_id } : {}),
        ...(dto.tarea_id !== undefined ? { tarea_id: dto.tarea_id } : {}),
        actualizado_en: new Date(),
      };
      return tx.envios_documento.update({
        where: { id: envioId },
        data,
        select: {
          id: true, cliente_id: true, tarea_id: true, titulo: true, tipo_documento_id: true, actualizado_en: true,
          tipo_documento: { select: { id: true, nombre: true } },
        },
      });
    }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') throw new ConflictException('Una relación del envío ya no está disponible');
      throw error;
    });
  }

  async addVersion(envioId: string, file: Express.Multer.File, user: CurrentUser) {
    this.requireAuxiliar(user);
    const envio = await this.prisma.envios_documento.findFirst({
      where: { id: envioId, creado_por: user.id },
      select: { id: true, cliente_id: true, tarea_id: true, documento_cliente_id: true, eliminado_en: true, estatus_envio_documento: { select: { es_final: true } } },
    });
    if (!envio) throw new NotFoundException('Envío no encontrado o no disponible para una nueva versión');
    // Una vez validado (documento incorporado) o cerrado, el envío conserva su historial y no admite más versiones.
    if (envio.eliminado_en || envio.documento_cliente_id || envio.estatus_envio_documento?.es_final) throw new ConflictException('El envío ya está cerrado y no admite nuevas versiones');
    // Los envíos con tarea conservan la validación de pertenencia y disponibilidad de la tarea.
    if (envio.tarea_id) {
      const tarea = await this.prisma.tareas_auxiliar.findFirst({ where: { id: envio.tarea_id, auxiliar_id: user.id, estatus: { notIn: ['validada', 'cancelada'] } }, select: { id: true } });
      if (!tarea) throw new NotFoundException('Envío no encontrado o no disponible para una nueva versión');
    }
    await this.assertAsignacionActiva(envio.cliente_id, user.id);
    // Reutiliza la validación documental existente antes de tocar el almacenamiento.
    validarDocumento(file);
    const archivo_path = await this.storage.save(file);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM envios_documento WHERE id = ${envioId}::uuid FOR UPDATE`;
        if (!locked.length) throw new NotFoundException('Envío no encontrado o no disponible para una nueva versión');
        const actual = await tx.envios_documento.findFirst({
          where: { id: envioId, creado_por: user.id },
          select: { id: true, cliente_id: true, tarea_id: true, documento_cliente_id: true, eliminado_en: true, cerrado_en: true, estatus_envio_documento: { select: { es_final: true } } },
        });
        if (!actual) throw new NotFoundException('Envío no encontrado o no disponible para una nueva versión');
        if (actual.eliminado_en || actual.cerrado_en || actual.documento_cliente_id || actual.estatus_envio_documento.es_final) throw new ConflictException('El envío ya está cerrado y no admite nuevas versiones');
        if (actual.tarea_id && !await tx.tareas_auxiliar.findFirst({ where: { id: actual.tarea_id, auxiliar_id: user.id, estatus: { notIn: ['validada', 'cancelada'] } }, select: { id: true } })) {
          throw new NotFoundException('Envío no encontrado o no disponible para una nueva versión');
        }
        if (!await tx.cliente_auxiliares.findFirst({ where: { cliente_id: actual.cliente_id, auxiliar_id: user.id, activo: true }, select: { id: true } })) {
          throw new ForbiddenException('No tienes una asignación activa para este cliente');
        }
        const latest = await tx.versiones_documento.aggregate({ where: { envio_id: envioId }, _max: { numero_version: true } });
        const version = await tx.versiones_documento.create({ data: { envio_id: envioId, numero_version: (latest._max.numero_version ?? 0) + 1, archivo_path, subido_por: user.id, nombre_archivo_original: file.originalname, mime_type: file.mimetype } });
        const pendiente = await tx.estatus_envio_documento.findUnique({ where: { nombre: 'Pendiente' } });
        if (pendiente) await tx.envios_documento.update({ where: { id: envioId }, data: { estatus_id: pendiente.id, actualizado_en: new Date(), cerrado_en: null } });
        if (actual.tarea_id) await tx.tareas_auxiliar.update({ where: { id: actual.tarea_id }, data: { estatus: 'en_revision' } });
        return version;
      });
    } catch (error) { await this.storage.remove(archivo_path); throw error; }
  }

  // Envíos del cliente, incluidos los que no tienen tarea; consulta independiente de la bandeja de tareas.
  async findEnvios(clienteId: string, user: CurrentUser) {
    await this.assertClienteAutorizado(clienteId, user);
    return this.prisma.envios_documento.findMany({
      where: { cliente_id: clienteId },
      select: {
        id: true, cliente_id: true, tarea_id: true, titulo: true, tipo_documento_id: true, creado_por: true, creado_en: true, actualizado_en: true, cerrado_en: true,
        estatus_envio_documento: { select: { id: true, nombre: true, orden: true, es_final: true } },
        tipo_documento: { select: { id: true, nombre: true } },
        versiones_documento: { select: { id: true, numero_version: true, nombre_archivo_original: true, mime_type: true, fecha_carga: true, resultado: true, comentario: true, fecha_revision: true, subido_por: true, revisor_id: true }, orderBy: { numero_version: 'desc' }, take: 1 },
      },
      orderBy: { actualizado_en: 'desc' },
    });
  }

  async findVersiones(envioId: string, user: CurrentUser) {
    const envio = await this.getEnvioAutorizado(envioId, user);
    return this.prisma.versiones_documento.findMany({ where: { envio_id: envio.id }, select: { id: true, numero_version: true, nombre_archivo_original: true, mime_type: true, fecha_carga: true, resultado: true, comentario: true, fecha_revision: true, subido_por: true, revisor_id: true }, orderBy: { numero_version: 'desc' } });
  }

  async downloadVersion(versionId: string, user: CurrentUser) {
    const version = await this.prisma.versiones_documento.findUnique({ where: { id: versionId }, include: { envios_documento: true } });
    if (!version) throw new NotFoundException('Versión no encontrada');
    await this.getEnvioAutorizado(version.envio_id, user);
    return { file: await this.storage.get(version.archivo_path), filename: version.nombre_archivo_original ?? `documento-${version.numero_version}` , contentType: version.mime_type ?? 'application/octet-stream' };
  }

  private async getEnvioAutorizado(id: string, user: CurrentUser) {
    const where: Prisma.envios_documentoWhereInput = { id };
    // Los envíos con tarea conservan el alcance por asignación de la tarea; los que no tienen tarea
    // se autorizan por creador (auxiliar) o propiedad del cliente (asesor).
    if (user.roles.nombre === 'asesor') {
      where.OR = [{ tareas_auxiliar: { asignado_por: user.id } }, { tarea_id: null, clientes: { asesor_id: user.id } }];
    } else if (user.roles.nombre === 'auxiliar administrativo') {
      where.OR = [{ tareas_auxiliar: { auxiliar_id: user.id } }, { tarea_id: null, creado_por: user.id, clientes: { cliente_auxiliares: { some: { auxiliar_id: user.id, activo: true } } } }];
    }
    const envio = await this.prisma.envios_documento.findFirst({ where });
    if (!envio) throw new NotFoundException('Envío no encontrado o fuera de tu alcance');
    return envio;
  }
  private requireAuxiliar(user: CurrentUser) { if (user.roles.nombre !== 'auxiliar administrativo') throw new ForbiddenException('Solo el auxiliar administrativo puede realizar esta operación'); }
  private async assertClienteAutorizado(clienteId: string, user: CurrentUser) {
    if (user.roles.nombre === 'asesor') {
      const cliente = await this.prisma.clientes.findFirst({ where: { id: clienteId, asesor_id: user.id }, select: { id: true } });
      if (!cliente) throw new NotFoundException('Cliente no encontrado o fuera de tu alcance');
      return;
    }
    this.requireAuxiliar(user);
    await this.assertAsignacionActiva(clienteId, user.id);
  }
  private async assertAsignacionActiva(clienteId: string, auxiliarId: string) { const a = await this.prisma.cliente_auxiliares.findFirst({ where: { cliente_id: clienteId, auxiliar_id: auxiliarId, activo: true }, select: { id: true } }); if (!a) throw new ForbiddenException('No tienes una asignación activa para este cliente'); }
}
