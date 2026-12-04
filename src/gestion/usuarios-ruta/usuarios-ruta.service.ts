import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../database/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { ROLES_RUTA } from '../sesion/roles-ruta';
import {
  ActualizarUsuarioRutaDto,
  AuxiliarRutaRespuesta,
  CrearUsuarioRutaDto,
  RolRutaRespuesta,
  TipoAsesorRutaRespuesta,
  UsuarioRutaRespuesta,
} from './dto/usuarios-ruta.dto';

// Mismos costos que ya usa src/usuarios: 10 al dar de alta, 12 al restablecer.
const COSTO_ALTA = 10;
const COSTO_RESTABLECER = 12;

export const MENSAJE_USUARIO_NO_ENCONTRADO = 'Usuario no encontrado.';
export const MENSAJE_CORREO_REPETIDO = 'Ya existe un usuario con ese correo electrónico.';
export const MENSAJE_ROL_NO_EXISTE = 'rol_id no existe.';
export const MENSAJE_CAMBIO_ROL = 'El cambio de rol de un usuario no está habilitado todavía.';
export const MENSAJE_CAMBIO_ESTADO = 'Activar o desactivar a un usuario no está habilitado todavía.';
export const MENSAJE_TIPO_SOLO_ASESOR = 'tipo_asesor_id solo aplica a usuarios con rol asesor.';
export const MENSAJE_TIPO_NO_EXISTE = 'tipo_asesor_id no existe.';
export const MENSAJE_TIPO_CON_CONTRATOS = 'No se puede cambiar el tipo de asesor: el asesor ya tiene contratos asociados.';
export const MENSAJE_SIN_CAMBIOS = 'Debe indicar al menos un campo.';

// Nombres de rol de este repo que Ruta puede gestionar (asesor, auxiliar administrativo, administrador). El administrador
// financiero queda fuera: ni se lista, ni se consulta, ni se crea ni se edita (aparece como inexistente).
const NOMBRES_ROL_RUTA = Object.keys(ROLES_RUTA);

const ETIQUETA_ROL: Record<number, string> = { 1: 'Asesor', 2: 'Auxiliar Administrativo', 3: 'Supervisor Operativo (Admin)' };

const SELECT_USUARIO = {
  id: true,
  tipo_asesor_id: true,
  nombre: true,
  apellido_paterno: true,
  apellido_materno: true,
  correo_electronico: true,
  activo: true,
  fecha_creacion: true,
  roles: { select: { nombre: true } },
} as const;
type FilaUsuario = Prisma.usuariosGetPayload<{ select: typeof SELECT_USUARIO }>;

function aRespuesta(u: FilaUsuario): UsuarioRutaRespuesta {
  const rol = Object.hasOwn(ROLES_RUTA, u.roles.nombre) ? ROLES_RUTA[u.roles.nombre] : null;
  // Los select acotan a roles de Ruta; si aun así llegara otro, no se devuelve.
  if (!rol) throw new NotFoundException(MENSAJE_USUARIO_NO_ENCONTRADO);
  return {
    id: u.id,
    rol_id: rol.id,
    tipo_asesor_id: u.tipo_asesor_id ?? null,
    nombre: u.nombre,
    apellido_paterno: u.apellido_paterno,
    apellido_materno: u.apellido_materno ?? '',
    correo_electronico: u.correo_electronico,
    activo: u.activo,
    fecha_creacion: u.fecha_creacion,
  };
}

const esUnicoViolado = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
const vacioANull = (v: string | undefined) => (v === undefined ? undefined : v.trim() === '' ? null : v.trim());

@Injectable()
export class UsuariosRutaService {
  constructor(private readonly prisma: PrismaService) {}

  async listar(filtro: { activo?: boolean }): Promise<UsuarioRutaRespuesta[]> {
    const filas = await this.prisma.usuarios.findMany({
      where: { roles: { nombre: { in: NOMBRES_ROL_RUTA } }, ...(filtro.activo === undefined ? {} : { activo: filtro.activo }) },
      select: SELECT_USUARIO,
      orderBy: [{ correo_electronico: 'asc' }, { id: 'asc' }],
    });
    return filas.map(aRespuesta);
  }

  async obtener(id: string): Promise<UsuarioRutaRespuesta> {
    return aRespuesta(await this.buscar(id));
  }

  async crear(dto: CrearUsuarioRutaDto): Promise<UsuarioRutaRespuesta> {
    const nombreRol = this.nombreDeRolRuta(dto.rol_id);
    if (!nombreRol) throw new BadRequestException(MENSAJE_ROL_NO_EXISTE);
    const rol = await this.prisma.roles.findUnique({ where: { nombre: nombreRol }, select: { id: true } });
    if (!rol) throw new BadRequestException(MENSAJE_ROL_NO_EXISTE);
    await this.validarTipoAsesor(dto.rol_id, dto.tipo_asesor_id ?? null);
    const correo = dto.correo_electronico.trim().toLowerCase();
    await this.exigirCorreoLibre(correo);

    try {
      const creado = await this.prisma.usuarios.create({
        data: {
          rol_id: rol.id,
          tipo_asesor_id: dto.tipo_asesor_id ?? null,
          nombre: dto.nombre,
          apellido_paterno: dto.apellido_paterno,
          apellido_materno: vacioANull(dto.apellido_materno) ?? null,
          correo_electronico: correo,
          password_hash: await bcrypt.hash(dto.contrasena, COSTO_ALTA),
          activo: dto.activo ?? true,
        },
        select: SELECT_USUARIO,
      });
      return aRespuesta(creado);
    } catch (e) {
      if (esUnicoViolado(e)) throw new ConflictException(MENSAJE_CORREO_REPETIDO);
      throw e;
    }
  }

  // Solo datos del usuario. rol_id y activo se aceptan únicamente si no cambian (la pantalla de Isaac manda el formulario
  // completo); cambiarlos es la entrega A4, que espera el aviso a Gael porque afecta contratos y comisiones.
  async actualizar(id: string, dto: ActualizarUsuarioRutaDto): Promise<UsuarioRutaRespuesta> {
    const actual = await this.buscar(id);
    const rolActual = ROLES_RUTA[actual.roles.nombre];
    if (Object.values(dto).every((v) => v === undefined)) throw new BadRequestException(MENSAJE_SIN_CAMBIOS);
    if (dto.rol_id !== undefined && dto.rol_id !== rolActual.id) throw new BadRequestException(MENSAJE_CAMBIO_ROL);
    if (dto.activo !== undefined && dto.activo !== actual.activo) throw new BadRequestException(MENSAJE_CAMBIO_ESTADO);
    if (dto.tipo_asesor_id !== undefined) await this.validarTipoAsesor(rolActual.id, dto.tipo_asesor_id);
    // El tipo de asesor alimenta la configuración de comisiones: con contratos a su nombre (contratos.asesor_id) no se cambia a
    // un valor distinto del actual (quitarlo con null también es un cambio). Con el mismo valor, o sin contratos, se permite.
    if (dto.tipo_asesor_id !== undefined && dto.tipo_asesor_id !== (actual.tipo_asesor_id ?? null)) {
      if ((await this.prisma.contratos.count({ where: { asesor_id: id } })) > 0) throw new ConflictException(MENSAJE_TIPO_CON_CONTRATOS);
    }

    const data: Prisma.usuariosUpdateInput = {};
    if (dto.nombre !== undefined) data.nombre = dto.nombre;
    if (dto.apellido_paterno !== undefined) data.apellido_paterno = dto.apellido_paterno;
    if (dto.apellido_materno !== undefined) data.apellido_materno = vacioANull(dto.apellido_materno);
    if (dto.tipo_asesor_id !== undefined) {
      data.tipos_asesor = dto.tipo_asesor_id === null ? { disconnect: true } : { connect: { id: dto.tipo_asesor_id } };
    }
    if (dto.correo_electronico !== undefined) {
      const correo = dto.correo_electronico.trim().toLowerCase();
      if (correo !== actual.correo_electronico.toLowerCase()) await this.exigirCorreoLibre(correo, id);
      data.correo_electronico = correo;
    }

    try {
      const guardado = await this.prisma.usuarios.update({ where: { id }, data, select: SELECT_USUARIO });
      return aRespuesta(guardado);
    } catch (e) {
      if (esUnicoViolado(e)) throw new ConflictException(MENSAJE_CORREO_REPETIDO);
      throw e;
    }
  }

  // Fija la contraseña de un usuario de Ruta (también inactivo) sin pedir la actual. No devuelve nada.
  async restablecerContrasena(id: string, contrasena: string): Promise<void> {
    const usuario = await this.buscar(id);
    await this.prisma.usuarios.update({ where: { id: usuario.id }, data: { password_hash: await bcrypt.hash(contrasena, COSTO_RESTABLECER) } });
  }

  async listarAuxiliares(): Promise<AuxiliarRutaRespuesta[]> {
    const filas = await this.prisma.usuarios.findMany({
      where: { roles: { nombre: 'auxiliar administrativo' } },
      select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true, correo_electronico: true, activo: true },
      orderBy: [{ nombre: 'asc' }, { apellido_paterno: 'asc' }, { apellido_materno: 'asc' }, { id: 'asc' }],
    });
    return filas.map((u) => ({ ...u, apellido_materno: u.apellido_materno ?? '' }));
  }

  async listarRoles(): Promise<RolRutaRespuesta[]> {
    const filas = await this.prisma.roles.findMany({ where: { nombre: { in: NOMBRES_ROL_RUTA } }, select: { nombre: true, descripcion: true } });
    return filas
      .map((r) => ({ id: ROLES_RUTA[r.nombre].id, nombre: ETIQUETA_ROL[ROLES_RUTA[r.nombre].id], descripcion: r.descripcion ?? null }))
      .sort((a, b) => a.id - b.id);
  }

  // tipos_asesor es de Finanzas: aquí solo se lee.
  async listarTiposAsesor(): Promise<TipoAsesorRutaRespuesta[]> {
    const filas = await this.prisma.tipos_asesor.findMany({ select: { id: true, nombre: true, descripcion: true, activo: true }, orderBy: { id: 'asc' } });
    return filas.map((t) => ({ ...t, descripcion: t.descripcion ?? null }));
  }

  private nombreDeRolRuta(idRuta: number): string | null {
    return NOMBRES_ROL_RUTA.find((n) => ROLES_RUTA[n].id === idRuta) ?? null;
  }

  // Un usuario del administrador financiero (o de cualquier rol fuera de Ruta) se trata como inexistente.
  private async buscar(id: string): Promise<FilaUsuario> {
    const usuario = await this.prisma.usuarios.findFirst({ where: { id, roles: { nombre: { in: NOMBRES_ROL_RUTA } } }, select: SELECT_USUARIO });
    if (!usuario) throw new NotFoundException(MENSAJE_USUARIO_NO_ENCONTRADO);
    return usuario;
  }

  // tipo_asesor_id solo aplica a asesores (id de Ruta 1) y debe existir.
  private async validarTipoAsesor(rolRutaId: number, tipoAsesorId: number | null): Promise<void> {
    if (tipoAsesorId === null) return;
    if (rolRutaId !== ROLES_RUTA.asesor.id) throw new BadRequestException(MENSAJE_TIPO_SOLO_ASESOR);
    if (!(await this.prisma.tipos_asesor.findUnique({ where: { id: tipoAsesorId }, select: { id: true } }))) {
      throw new BadRequestException(MENSAJE_TIPO_NO_EXISTE);
    }
  }

  // El login de Ruta no distingue mayúsculas: dos correos que solo difieren en ellas serían ambiguos.
  private async exigirCorreoLibre(correo: string, exceptoId?: string): Promise<void> {
    const existe = await this.prisma.usuarios.findFirst({
      where: { correo_electronico: { equals: correo, mode: 'insensitive' }, ...(exceptoId ? { id: { not: exceptoId } } : {}) },
      select: { id: true },
    });
    if (existe) throw new ConflictException(MENSAJE_CORREO_REPETIDO);
  }
}
