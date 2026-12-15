import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { GestionDocumentalService } from '../gestion-documental/gestion-documental.service';
import { CreateAsignacionDto } from './dto/create-asignacion.dto';
import { CreateTareaDto } from './dto/create-tarea.dto';
import { QueryAsignacionesDto } from './dto/query-asignaciones.dto';
import { QueryTareasDto } from './dto/query-tareas.dto';
import { UpdateTareaDto } from './dto/update-tarea.dto';
import { filtrosIngreso } from '../../clientes/dto/filtros-ingreso.dto';
import { Prisma } from '../../generated/prisma/client';

export type CurrentUser = { id: string; roles: { nombre: string } };

const clienteAsignacionSelect = {
  id: true, nombre: true, apellido_paterno: true, apellido_materno: true,
  asesor_id: true, fecha_ingreso: true, afore_id: true,
  afore: { select: { id: true, nombre: true } },
  usuarios: { select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true } },
} satisfies Prisma.clientesSelect;

@Injectable()
export class GestionAuxiliaresService {
  constructor(private readonly prisma: PrismaService, private readonly documental: GestionDocumentalService) {}

  async listAuxiliares(user: CurrentUser) {
    this.requireAsesor(user);
    return this.prisma.usuarios.findMany({
      where: { activo: true, roles: { nombre: 'auxiliar administrativo' } },
      select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true, correo_electronico: true },
      orderBy: [{ apellido_paterno: 'asc' }, { nombre: 'asc' }],
    });
  }

  async createAsignacion(dto: CreateAsignacionDto, user: CurrentUser) {
    this.requireAsesor(user);
    await this.assertClienteDelAsesor(dto.cliente_id, user.id);
    await this.assertAuxiliar(dto.auxiliar_id);
    const existing = await this.prisma.cliente_auxiliares.findUnique({
      where: { cliente_id_auxiliar_id: { cliente_id: dto.cliente_id, auxiliar_id: dto.auxiliar_id } },
    });
    if (existing) {
      return this.prisma.cliente_auxiliares.update({
        where: { id: existing.id },
        data: { activo: dto.activo ?? true, autorizado_por: user.id, fecha_autorizacion: new Date() },
      });
    }
    return this.prisma.cliente_auxiliares.create({
      data: { cliente_id: dto.cliente_id, auxiliar_id: dto.auxiliar_id, autorizado_por: user.id, activo: dto.activo ?? true },
    });
  }

  async findAsignaciones(query: QueryAsignacionesDto, user: CurrentUser) {
    const filtros = filtrosIngreso(query);
    const where: Prisma.cliente_auxiliaresWhereInput = user.roles.nombre === 'asesor'
      ? { activo: query.activo, auxiliar_id: query.auxiliar_id, clientes: { ...filtros, asesor_id: user.id, ...(query.cliente_id ? { id: query.cliente_id } : {}) } }
      : user.roles.nombre === 'auxiliar administrativo'
        ? { auxiliar_id: user.id, activo: true, ...(query.cliente_id ? { cliente_id: query.cliente_id } : {}), clientes: filtros }
        : (() => { throw new ForbiddenException('No tienes acceso a asignaciones de auxiliares'); })();
    const asignaciones = await this.prisma.cliente_auxiliares.findMany({
      where,
      include: { clientes: { select: clienteAsignacionSelect }, usuario_auxiliar: { select: { id: true, nombre: true, apellido_paterno: true, correo_electronico: true } } },
    });
    return asignaciones.map(({ clientes: { usuarios, ...cliente }, ...asignacion }) => ({
      ...asignacion, clientes: { ...cliente, asesor: usuarios },
    }));
  }

  async updateAsignacion(id: string, activo: boolean, user: CurrentUser) {
    this.requireAsesor(user);
    const asignacion = await this.prisma.cliente_auxiliares.findFirst({ where: { id, clientes: { asesor_id: user.id } }, select: { id: true } });
    if (!asignacion) throw new NotFoundException('Asignación no encontrada o fuera de tu alcance');
    return this.prisma.cliente_auxiliares.update({ where: { id }, data: { activo, autorizado_por: user.id, fecha_autorizacion: new Date() } });
  }

  async createTarea(dto: CreateTareaDto, user: CurrentUser) {
    this.requireAsesor(user);
    await this.assertClienteDelAsesor(dto.cliente_id, user.id);
    await this.assertAsignacionActiva(dto.cliente_id, dto.auxiliar_id);
    if (dto.etapa_tramite_id) await this.assertEtapaDelCliente(dto.etapa_tramite_id, dto.cliente_id);
    return this.prisma.tareas_auxiliar.create({ data: { ...dto, asignado_por: user.id } });
  }

  async findTareas(query: QueryTareasDto, user: CurrentUser) {
    const where = user.roles.nombre === 'asesor'
      ? { asignado_por: user.id, ...(query.cliente_id ? { cliente_id: query.cliente_id } : {}), ...(query.auxiliar_id ? { auxiliar_id: query.auxiliar_id } : {}), ...(query.estatus ? { estatus: query.estatus } : {}) }
      : user.roles.nombre === 'auxiliar administrativo'
        ? { auxiliar_id: user.id, ...(query.cliente_id ? { cliente_id: query.cliente_id } : {}), ...(query.estatus ? { estatus: query.estatus } : {}) }
        : null;
    if (!where) throw new ForbiddenException('No tienes acceso a tareas');
    return this.prisma.tareas_auxiliar.findMany({
      where,
      include: { clientes: { select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true } }, usuarios_tareas_auxiliar_asignado_porTousuarios: { select: { id: true, nombre: true, apellido_paterno: true } }, usuarios_tareas_auxiliar_auxiliar_idTousuarios: { select: { id: true, nombre: true, apellido_paterno: true } } },
      orderBy: { creado_en: 'desc' },
    });
  }

  async updateTarea(id: string, dto: UpdateTareaDto, user: CurrentUser) {
    this.requireAsesor(user);
    if (!dto || (dto.titulo === undefined && dto.instrucciones === undefined && dto.etapa_tramite_id === undefined)) {
      throw new BadRequestException('Se requiere al menos un campo para actualizar');
    }
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM tareas_auxiliar WHERE id = ${id}::uuid FOR UPDATE`;
      if (!locked.length) throw new NotFoundException('Tarea no encontrada o fuera de tu alcance');
      const tarea = await tx.tareas_auxiliar.findFirst({ where: { id, asignado_por: user.id, clientes: { asesor_id: user.id } }, select: { id: true, cliente_id: true, estatus: true } });
      if (!tarea) throw new NotFoundException('Tarea no encontrada o fuera de tu alcance');
      if (!['pendiente', 'en_proceso', 'correcciones'].includes(tarea.estatus)) throw new ConflictException('El estado de la tarea impide editarla');
      if (dto.etapa_tramite_id) {
        const etapa = await tx.etapas_tramite.findFirst({ where: { id: dto.etapa_tramite_id, cliente_id: tarea.cliente_id }, select: { id: true } });
        if (!etapa) throw new BadRequestException('La etapa no pertenece al cliente o no existe');
      }
      return tx.tareas_auxiliar.update({
        where: { id },
        data: {
          ...(dto.titulo !== undefined ? { titulo: dto.titulo } : {}),
          ...(dto.instrucciones !== undefined ? { instrucciones: dto.instrucciones } : {}),
          ...(dto.etapa_tramite_id !== undefined ? { etapa_tramite_id: dto.etapa_tramite_id } : {}),
        },
        select: { id: true, cliente_id: true, auxiliar_id: true, titulo: true, instrucciones: true, etapa_tramite_id: true, estatus: true },
      });
    });
  }

  async deleteTarea(id: string, user: CurrentUser) {
    this.requireAsesor(user);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM tareas_auxiliar WHERE id = ${id}::uuid FOR UPDATE`;
        if (!locked.length) throw new NotFoundException('Tarea no encontrada o fuera de tu alcance');
        const tarea = await tx.tareas_auxiliar.findFirst({ where: { id, asignado_por: user.id, clientes: { asesor_id: user.id } }, select: { id: true, estatus: true } });
        if (!tarea) throw new NotFoundException('Tarea no encontrada o fuera de tu alcance');
        if (!['pendiente', 'en_proceso', 'correcciones'].includes(tarea.estatus)) throw new ConflictException('El estado de la tarea impide eliminarla');
        if (await tx.envios_documento.count({ where: { tarea_id: id } }) > 0) throw new ConflictException('La tarea tiene envíos asociados');
        await tx.tareas_auxiliar.delete({ where: { id } });
        return { id, eliminada: true as const };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') throw new ConflictException('La tarea tiene relaciones asociadas');
      throw error;
    }
  }

  async updateEstadoTarea(id: string, estatus: 'pendiente' | 'en_proceso' | 'en_revision' | 'correcciones' | 'validada' | 'cancelada', user: CurrentUser) {
    const tarea = await this.getTareaAccesible(id, user);
    if (user.roles.nombre === 'auxiliar administrativo' && !['en_proceso', 'en_revision'].includes(estatus)) throw new ForbiddenException('El auxiliar solo puede iniciar o enviar a revisión una tarea propia');
    if (user.roles.nombre === 'asesor' && !['correcciones', 'validada', 'cancelada'].includes(estatus)) throw new ForbiddenException('El asesor solo puede corregir, validar o cancelar una tarea propia');
    return this.prisma.tareas_auxiliar.update({ where: { id: tarea.id }, data: { estatus, completado_en: ['validada', 'cancelada'].includes(estatus) ? new Date() : null, validado_por: estatus === 'validada' ? user.id : null, validado_en: estatus === 'validada' ? new Date() : null } });
  }

  async findEnviosTarea(id: string, user: CurrentUser) {
    await this.getTareaAccesible(id, user);
    const where: Prisma.envios_documentoWhereInput = { tarea_id: id };
    // La tabla de revisión del asesor solo conserva lo que aún requiere acción; los envíos validados o
    // cancelados permanecen consultables en el historial y en la consulta documental del cliente.
    if (user.roles.nombre === 'asesor') {
      where.documento_cliente_id = null;
      where.estatus_envio_documento = { es_final: false };
    }
    return this.prisma.envios_documento.findMany({ where, include: { estatus_envio_documento: true, versiones_documento: { orderBy: { numero_version: 'desc' }, take: 1 } }, orderBy: { actualizado_en: 'desc' } });
  }

  async revisarEnvio(id: string, resultado: 'validado' | 'no_validado' | 'cancelado', comentario: string | undefined, user: CurrentUser) {
    this.requireAsesor(user);
    if (resultado === 'no_validado' && !comentario?.trim()) throw new BadRequestException('La observación es obligatoria cuando el documento no es validado');
    const where = this.envioDelAsesor(id, user);
    const autorizado = await this.prisma.envios_documento.findFirst({ where, select: { id: true } });
    if (!autorizado) throw new NotFoundException('Envío no encontrado o fuera de tu alcance');
    const statusName = resultado === 'validado' ? 'Validado' : resultado === 'no_validado' ? 'No validado' : 'Cancelado';
    const status = await this.prisma.estatus_envio_documento.findUnique({ where: { nombre: statusName } });
    if (!status) throw new ServiceUnavailableException('El catálogo de estatus de envío está incompleto');
    const ahora = new Date();
    const revision = await this.prisma.$transaction(async (tx) => {
      // Serializa revisiones concurrentes del mismo envío: una segunda validación no crea otro documento.
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM envios_documento WHERE id = ${id}::uuid FOR UPDATE`;
      if (!locked.length) throw new NotFoundException('Envío no encontrado o fuera de tu alcance');
      const envio = await tx.envios_documento.findFirst({
        where,
        include: {
          versiones_documento: { orderBy: { numero_version: 'desc' }, take: 1 },
          documentos_clientes: { select: { id: true, cliente_id: true } },
          estatus_envio_documento: { select: { nombre: true, es_final: true } },
        },
      });
      if (!envio) throw new NotFoundException('Envío no encontrado o fuera de tu alcance');
      if (envio.eliminado_en) throw new NotFoundException('Envío no encontrado o fuera de tu alcance');
      if (envio.estatus_envio_documento?.nombre === 'Cancelado') throw new ConflictException('El envío está cancelado');
      if (resultado === 'cancelado') {
        if (envio.documento_cliente_id || envio.cerrado_en || envio.estatus_envio_documento?.es_final) throw new ConflictException('El envío está cerrado y no puede cancelarse');
        await tx.envios_documento.update({ where: { id: envio.id }, data: { estatus_id: status.id, actualizado_en: ahora, cerrado_en: ahora } });
        return { respuesta: { id: envio.id, estatus: 'Cancelado', cerrado_en: ahora }, archivosReemplazados: [] as string[] };
      }
      if (envio.cerrado_en && !envio.documento_cliente_id) throw new ConflictException('El envío está cerrado');
      const version = envio.versiones_documento[0];
      if (!version) throw new BadRequestException('No existe una versión pendiente de revisión');

      // Validación idempotente: si el envío ya apunta a un documento del mismo cliente, no se duplica.
      if (envio.documento_cliente_id) {
        if (!envio.documentos_clientes || envio.documentos_clientes.cliente_id !== envio.cliente_id) {
          throw new ConflictException('El envío está vinculado a un documento de otro cliente o inexistente; requiere conciliación');
        }
        if (resultado === 'no_validado') throw new ConflictException('El envío ya está validado y no puede marcarse como no validado');
        return { respuesta: await this.respuestaRevision(tx, envio.tarea_id, envio.id), archivosReemplazados: [] as string[] };
      }
      if (version.resultado === 'no_validado') throw new BadRequestException('No existe una versión pendiente de revisión');
      if (resultado === 'no_validado' && version.resultado === 'validado') throw new ConflictException('La versión ya fue validada; se requiere una nueva versión para rechazarla');

      // La versión validada se incorpora al expediente reutilizando su archivo. Los envíos no validados
      // conservan únicamente su historial de versiones y observaciones.
      const incorporado = resultado === 'validado'
        ? await this.documental.incorporarVersionAprobada(tx, envio, version, comentario)
        : null;
      const documento = incorporado?.documento ?? null;
      const archivosReemplazados = incorporado?.archivosReemplazados ?? [];

      // Una versión ya validada previamente conserva su revisor y fecha originales; solo se completa su vínculo.
      if (version.resultado === null) {
        await tx.versiones_documento.update({ where: { id: version.id }, data: { resultado, comentario: comentario?.trim(), revisor_id: user.id, fecha_revision: ahora } });
      }
      await tx.envios_documento.update({
        where: { id: envio.id },
        data: { estatus_id: status.id, actualizado_en: ahora, cerrado_en: resultado === 'validado' ? ahora : null, ...(documento ? { documento_cliente_id: documento.id } : {}) },
      });

      // Los envíos sin tarea no alteran el seguimiento de tareas.
      if (!envio.tarea_id) {
        return { respuesta: await tx.envios_documento.findUnique({ where: { id: envio.id } }), archivosReemplazados };
      }

      const envios = await tx.envios_documento.findMany({ where: { tarea_id: envio.tarea_id }, include: { estatus_envio_documento: { select: { nombre: true } }, versiones_documento: { orderBy: { numero_version: 'desc' }, take: 1 } } });
      const activos = envios.filter((item) => !item.eliminado_en && item.estatus_envio_documento?.nombre !== 'Cancelado');
      const todosValidados = activos.length > 0 && activos.every((item) => item.versiones_documento[0]?.resultado === 'validado');
      const estadoTarea = resultado === 'no_validado' ? 'correcciones' : todosValidados ? 'validada' : 'en_revision';
      const respuesta = await tx.tareas_auxiliar.update({ where: { id: envio.tarea_id }, data: { estatus: estadoTarea, validado_por: estadoTarea === 'validada' ? user.id : null, validado_en: estadoTarea === 'validada' ? ahora : null, completado_en: estadoTarea === 'validada' ? ahora : null } });
      return { respuesta, archivosReemplazados };
    });

    // Los archivos sustituidos se borran solo cuando la transacción ya quedó confirmada.
    if (revision.archivosReemplazados.length > 0) {
      await this.documental.limpiarArchivosReemplazados(revision.archivosReemplazados);
    }
    return revision.respuesta;
  }

  async guardarObservacionesEnvio(id: string, comentario: string, user: CurrentUser) {
    this.requireAsesor(user);
    const texto = comentario.trim();
    if (!texto || texto.length > 4000) throw new BadRequestException('El comentario debe contener entre 1 y 4000 caracteres');
    return this.prisma.$transaction(async (tx) => {
      // Comparte el bloqueo de la revisión y de la edición del envío. La inserción de una
      // versión también espera este bloqueo por su clave foránea a envios_documento.
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM envios_documento WHERE id = ${id}::uuid FOR UPDATE`;
      if (!locked.length) throw new NotFoundException('Envío no encontrado o fuera de tu alcance');
      const envio = await tx.envios_documento.findFirst({
        where: this.envioDelAsesor(id, user),
        select: {
          id: true, eliminado_en: true, cerrado_en: true, documento_cliente_id: true,
          estatus_envio_documento: { select: { nombre: true, es_final: true } },
          versiones_documento: { select: { id: true, resultado: true }, orderBy: { numero_version: 'desc' }, take: 1 },
        },
      });
      if (!envio || envio.eliminado_en) throw new NotFoundException('Envío no encontrado o fuera de tu alcance');
      if (envio.cerrado_en || envio.documento_cliente_id || envio.estatus_envio_documento.es_final || ['Cancelado', 'Validado'].includes(envio.estatus_envio_documento.nombre)) {
        throw new ConflictException('El envío está cerrado y no admite observaciones');
      }
      const version = envio.versiones_documento[0];
      if (!version) throw new BadRequestException('El envío no tiene versiones');
      if (version.resultado !== null) throw new ConflictException('La última versión ya fue revisada');
      return tx.versiones_documento.update({
        where: { id: version.id },
        data: { comentario: texto },
        select: { id: true, comentario: true },
      });
    });
  }

  async assertTareaAuxiliar(id: string, auxiliarId: string) { return this.prisma.tareas_auxiliar.findFirst({ where: { id, auxiliar_id: auxiliarId, estatus: { notIn: ['validada', 'cancelada'] } } }); }

  private envioDelAsesor(id: string, user: CurrentUser): Prisma.envios_documentoWhereInput {
    return { id, OR: [{ tareas_auxiliar: { asignado_por: user.id } }, { tarea_id: null, clientes: { asesor_id: user.id } }] };
  }

  private respuestaRevision(tx: Prisma.TransactionClient, tareaId: string | null, envioId: string) {
    return tareaId
      ? tx.tareas_auxiliar.findUnique({ where: { id: tareaId } })
      : tx.envios_documento.findUnique({ where: { id: envioId } });
  }

  private async getTareaAccesible(id: string, user: CurrentUser) {
    const where = user.roles.nombre === 'asesor' ? { id, asignado_por: user.id } : user.roles.nombre === 'auxiliar administrativo' ? { id, auxiliar_id: user.id } : null;
    if (!where) throw new ForbiddenException('No tienes acceso a tareas');
    const tarea = await this.prisma.tareas_auxiliar.findFirst({ where });
    if (!tarea) throw new NotFoundException('Tarea no encontrada o fuera de tu alcance');
    return tarea;
  }
  private requireAsesor(user: CurrentUser) { if (user.roles.nombre !== 'asesor') throw new ForbiddenException('Solo el asesor puede realizar esta operación'); }
  private async assertClienteDelAsesor(clienteId: string, asesorId: string) { const cliente = await this.prisma.clientes.findFirst({ where: { id: clienteId, asesor_id: asesorId }, select: { id: true } }); if (!cliente) throw new NotFoundException('Cliente no encontrado o fuera de tu alcance'); }
  private async assertAuxiliar(id: string) { const auxiliar = await this.prisma.usuarios.findFirst({ where: { id, activo: true, roles: { nombre: 'auxiliar administrativo' } }, select: { id: true } }); if (!auxiliar) throw new BadRequestException('El usuario indicado no es un auxiliar administrativo activo'); }
  private async assertAsignacionActiva(clienteId: string, auxiliarId: string) { const a = await this.prisma.cliente_auxiliares.findFirst({ where: { cliente_id: clienteId, auxiliar_id: auxiliarId, activo: true } }); if (!a) throw new BadRequestException('El auxiliar no tiene una asignación activa para este cliente'); }
  private async assertEtapaDelCliente(etapaId: string, clienteId: string) { const etapa = await this.prisma.etapas_tramite.findFirst({ where: { id: etapaId, cliente_id: clienteId }, select: { id: true } }); if (!etapa) throw new BadRequestException('La etapa no pertenece al cliente indicado'); }
}
