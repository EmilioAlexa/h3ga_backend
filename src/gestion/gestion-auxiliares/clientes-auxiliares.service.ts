import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { clienteAccesible, exigirAsesor, exigirNoPausado, UsuarioClientes } from '../clientes/acceso-cliente';
import { ClienteAuxiliarRespuesta } from './dto/cliente-auxiliar.dto';
import { GestionAuxiliaresService } from './gestion-auxiliares.service';
import type { CurrentUser } from './gestion-auxiliares.service';

export const AUTORIZACION_NO_ENCONTRADA = 'Autorización no encontrada.';

const SELECT = { id: true, cliente_id: true, auxiliar_id: true, autorizado_por: true, fecha_autorizacion: true, activo: true } as const;

// Alias con el contrato de Isaac (/clientes/:clienteId/auxiliares) sobre las asignaciones de gestión de auxiliares. Aquí solo van el
// alcance del cliente (asesor dueño; el administrador solo lee), el 409 de pausados y la forma de la respuesta; autorizar y
// activar/desactivar los hace GestionAuxiliaresService, así que lo que se escribe por aquí aparece en /gestion/auxiliares/asignaciones.
@Injectable()
export class ClientesAuxiliaresService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly asignaciones: GestionAuxiliaresService,
  ) {}

  // Todas las autorizaciones del cliente, activas o no, de la más antigua a la más reciente. Un cliente pausado se puede consultar.
  async listar(usuario: UsuarioClientes, clienteId: string): Promise<ClienteAuxiliarRespuesta[]> {
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    return this.prisma.cliente_auxiliares.findMany({ where: { cliente_id: cliente.id }, select: SELECT, orderBy: [{ fecha_autorizacion: 'asc' }, { id: 'asc' }] });
  }

  // Autoriza o reactiva (misma fila por el par cliente-auxiliar). El destino debe ser un auxiliar activo (400) y autorizado_por es el usuario del token.
  async autorizar(usuario: UsuarioClientes, clienteId: string, auxiliarId: string): Promise<ClienteAuxiliarRespuesta> {
    exigirAsesor(usuario);
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    const actual = usuario as CurrentUser;
    const dto = { cliente_id: cliente.id, auxiliar_id: auxiliarId };
    try {
      return await this.asignaciones.createAsignacion(dto, actual);
    } catch (error) {
      // Dos altas simultáneas del mismo par: la que pierde la carrera reintenta y actualiza la fila que ganó (sin duplicar).
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return this.asignaciones.createAsignacion(dto, actual);
      throw error;
    }
  }

  async cambiar(usuario: UsuarioClientes, clienteId: string, clienteAuxiliarId: string, activo: boolean): Promise<ClienteAuxiliarRespuesta> {
    exigirAsesor(usuario);
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    const fila = await this.prisma.cliente_auxiliares.findFirst({ where: { id: clienteAuxiliarId, cliente_id: cliente.id }, select: { id: true } });
    if (!fila) throw new NotFoundException(AUTORIZACION_NO_ENCONTRADA);
    return this.asignaciones.updateAsignacion(fila.id, activo, usuario as CurrentUser);
  }
}
