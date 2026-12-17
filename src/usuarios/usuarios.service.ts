import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { CreateUsuarioDto } from './dto/create-usuario.dto';
import { UpdateUsuarioDto } from './dto/update-usuario.dto';

const usuarioPublicoSelect = {
  id: true,
  rol_id: true,
  nombre: true,
  apellido_paterno: true,
  apellido_materno: true,
  correo_electronico: true,
  activo: true,
  fecha_creacion: true,
  roles: {
    select: {
      id: true,
      nombre: true,
      descripcion: true,
    },
  },
} as const;

const usuarioRelationNames = [
  'retiros_documentos_contrato',
  'retiros_evidencias_pago',
  'solicitudes_alta_contrato',
  'historial_correcciones_contrato',
  'historial_estados_contrato',
  'documentos_contrato',
  'seguimientos_modalidad_creados',
  'seguimientos_modalidad_actualizados',
  'avisos',
  'clientes',
  'comisiones',
  'correcciones_pago',
  'configuracion_comisiones_obsoleta',
  'contrato_dispersion_detalle_contrato_dispersion_detalle_beneficiario_idTousuarios',
  'contrato_dispersion_detalle_contrato_dispersion_detalle_creado_porTousuarios',
  'contratos',
  'cortes_financieros_cortes_financieros_cerrado_porTousuarios',
  'cortes_financieros_cortes_financieros_creado_porTousuarios',
  'credenciales_correo_cliente',
  'detalle_prenomina',
  'diagnostico_especializado',
  'documentos_clientes',
  'documentos_clientes_eliminados',
  'envios_documento',
  'envios_documento_eliminados',
  'esquemas_dispersion',
  'etapas_tramite_historial',
  'eventos_agenda',
  'evidencias_pago',
  'cliente_auxiliares_como_auxiliar',
  'cliente_auxiliares_como_autorizador',
  'formatos_institucionales_formatos_institucionales_actualizado_porTousuarios',
  'formatos_institucionales_formatos_institucionales_creado_porTousuarios',
  'historial_estados_pago',
  'pagos',
  'pagos_programados_cancelados',
  'pagos_recibidos',
  'prenomina',
  'tareas_auxiliar_tareas_auxiliar_asignado_porTousuarios',
  'tareas_auxiliar_tareas_auxiliar_auxiliar_idTousuarios',
  'tareas_auxiliar_tareas_auxiliar_validado_porTousuarios',
  'receptores_dispersion_receptor_usuario',
  'receptores_dispersion_receptor_creador',
  'historial_configuracion_dispersion',
  'historial_referidor_cliente',
  'clientes_eliminaciones',
  'historial_estados_comisiones',
  'dispersiones_comision',
  'historial_estados_corte',
  'versiones_documento_versiones_documento_revisor_idTousuarios',
  'versiones_documento_versiones_documento_subido_porTousuarios',
  'password_reset_codes',
  'servicios_complementarios_historial',
] as const;

const usuarioHasDependenciesWhere = (
  id: string,
): Prisma.usuariosWhereInput =>
  ({
    id,
    OR: usuarioRelationNames.map((relation) => ({
      [relation]: { some: {} },
    })),
  }) as Prisma.usuariosWhereInput;

@Injectable()
export class UsuariosService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.usuarios.findMany({
      select: usuarioPublicoSelect,
      orderBy: [{ apellido_paterno: 'asc' }, { nombre: 'asc' }],
    });
  }

  async findOne(id: string) {
    const usuario = await this.prisma.usuarios.findUnique({
      where: { id },
      select: usuarioPublicoSelect,
    });

    if (!usuario) {
      throw new NotFoundException('Usuario no encontrado');
    }

    return usuario;
  }

  async create(createUsuarioDto: CreateUsuarioDto) {
    await this.ensureRoleExists(createUsuarioDto.rol_id);

    const passwordHash = await bcrypt.hash(createUsuarioDto.contrasena, 10);

    try {
      return await this.prisma.usuarios.create({
        data: {
          rol_id: createUsuarioDto.rol_id,
          nombre: createUsuarioDto.nombre,
          apellido_paterno: createUsuarioDto.apellido_paterno,
          apellido_materno: createUsuarioDto.apellido_materno,
          correo_electronico: createUsuarioDto.correo_electronico,
          password_hash: passwordHash,
        },
        select: usuarioPublicoSelect,
      });
    } catch (error) {
      this.handlePrismaError(error);
    }
  }

  async update(id: string, updateUsuarioDto: UpdateUsuarioDto) {
    if (Object.keys(updateUsuarioDto).length === 0) {
      throw new BadRequestException('Debe proporcionar al menos un campo');
    }

    try {
      return await this.prisma.usuarios.update({
        where: { id },
        data: updateUsuarioDto,
        select: usuarioPublicoSelect,
      });
    } catch (error) {
      this.handlePrismaError(error);
    }
  }

  async changeRole(id: string, rolId: number, currentUserId: string) {
    this.ensureNotChangingOwnAccess(id, currentUserId);
    await this.ensureRoleExists(rolId);

    try {
      return await this.prisma.usuarios.update({
        where: { id },
        data: { rol_id: rolId },
        select: usuarioPublicoSelect,
      });
    } catch (error) {
      this.handlePrismaError(error);
    }
  }

  async changeStatus(id: string, activo: boolean, currentUserId: string) {
    this.ensureNotChangingOwnAccess(id, currentUserId);

    try {
      return await this.prisma.usuarios.update({
        where: { id },
        data: { activo },
        select: usuarioPublicoSelect,
      });
    } catch (error) {
      this.handlePrismaError(error);
    }
  }

  async remove(id: string, currentUserId: string): Promise<void> {
    this.ensureNotChangingOwnAccess(id, currentUserId);
    try {
      await this.prisma.$transaction(async (tx) => {
        const [usuario] = await tx.$queryRaw<
          Array<{ id: string; activo: boolean }>
        >`SELECT id, activo FROM "usuarios" WHERE id = ${id}::uuid FOR UPDATE`;
        if (!usuario) throw new NotFoundException('Usuario no encontrado');
        if (usuario.activo) {
          throw new BadRequestException(
            'Solo se pueden eliminar usuarios suspendidos',
          );
        }
        const relacionada = await tx.usuarios.findFirst({
          where: usuarioHasDependenciesWhere(id),
          select: { id: true },
        });
        if (relacionada) {
          throw new ConflictException(
            'No se puede eliminar este usuario porque tiene clientes, contratos, pagos u otros registros asociados. Puedes mantener su cuenta suspendida para conservar la información.',
          );
        }
        await tx.usuarios.delete({ where: { id } });
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003'
      ) {
        throw new ConflictException(
          'No se puede eliminar este usuario porque tiene clientes, contratos, pagos u otros registros asociados. Puedes mantener su cuenta suspendida para conservar la información.',
        );
      }
      this.handlePrismaError(error);
    }
  }

  private async ensureRoleExists(rolId: number): Promise<void> {
    const role = await this.prisma.roles.findUnique({
      where: { id: rolId },
      select: { id: true },
    });

    if (!role) {
      throw new BadRequestException('El rol indicado no existe');
    }
  }

  private ensureNotChangingOwnAccess(
    targetUserId: string,
    currentUserId: string,
  ): void {
    if (targetUserId === currentUserId) {
      throw new BadRequestException(
        'No puedes cambiar tu propio rol o estado',
      );
    }
  }

  private handlePrismaError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        throw new ConflictException(
          'Ya existe un usuario con ese correo electrónico',
        );
      }

      if (error.code === 'P2003') {
        throw new BadRequestException('El rol indicado no existe');
      }

      if (error.code === 'P2025') {
        throw new NotFoundException('Usuario no encontrado');
      }
    }

    throw error;
  }
}
