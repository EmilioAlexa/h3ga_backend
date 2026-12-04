import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { exigirNoPausado, UsuarioClientes } from '../clientes/acceso-cliente';
import { clienteDelAsesor } from './acceso-asesor';
import { ActualizarCorreccionDto, CorreccionEscrita, CrearCorreccionDto } from './dto/escribir-correccion.dto';
import { errorDeDatoCorrecto } from './reglas-correcciones';

export const CORRECCION_NO_ENCONTRADA = 'Corrección no encontrada.';
export const TIPO_NO_EXISTE = 'El tipo de corrección indicado no existe.';

// Campos que el PATCH puede cambiar (el tipo y el cliente no).
const CAMPOS_EDITABLES = ['observaciones', 'tiempo_promedio', 'dato_actual', 'dato_correcto'] as const;

const SELECT_CORRECCION = {
  id: true,
  cliente_id: true,
  tipo_correccion_id: true,
  observaciones: true,
  tiempo_promedio: true,
  dato_actual: true,
  dato_correcto: true,
} as const;

// El texto de dato_correcto se guarda sin los espacios de los extremos (los demás campos tal como llegan).
const sinEspacios = (valor: string | null | undefined): string | null | undefined => (typeof valor === 'string' ? valor.trim() : valor);

@Injectable()
export class CorreccionesEscrituraService {
  constructor(private readonly prisma: PrismaService) {}

  // Registra la corrección F2. Solo el asesor dueño y en un cliente no pausado (409). Si el tipo modifica el expediente (CURP,
  // RFC, nacimiento, sexo, nombre), dato_correcto es obligatorio y se valida aquí; el expediente NO se toca (no es parte de este
  // módulo). El cliente se bloquea mientras se crea para que pausarlo no se cruce con el alta.
  async crear(usuario: UsuarioClientes, clienteId: string, dto: CrearCorreccionDto): Promise<CorreccionEscrita> {
    const cliente = await clienteDelAsesor(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    const tipo = await this.prisma.tipo_correccion.findUnique({ where: { id: dto.tipo_correccion_id }, select: { id: true, nombre: true } });
    if (!tipo) throw new BadRequestException(TIPO_NO_EXISTE);
    const error = errorDeDatoCorrecto(tipo.nombre, dto.dato_correcto);
    if (error) throw new BadRequestException(error);
    return this.prisma.$transaction(async (tx) => {
      await this.bloquearClienteNoPausado(tx, cliente.id);
      return tx.correcciones_cliente.create({
        data: {
          cliente_id: cliente.id,
          tipo_correccion_id: tipo.id,
          observaciones: dto.observaciones ?? null,
          tiempo_promedio: dto.tiempo_promedio ?? null,
          dato_actual: dto.dato_actual ?? null,
          dato_correcto: sinEspacios(dto.dato_correcto) ?? null,
        },
        select: SELECT_CORRECCION,
      });
    });
  }

  // Actualización parcial (lo omitido no se toca, null borra). Se valida el dato_correcto RESULTANTE con las mismas reglas que el
  // alta: en los tipos que modifican el expediente no puede quedar vacío ni con formato inválido. La fila se bloquea para que dos
  // PATCH simultáneos no se pisen entre la validación y el guardado. El tipo no cambia.
  async actualizar(usuario: UsuarioClientes, clienteId: string, correccionId: string, dto: ActualizarCorreccionDto): Promise<CorreccionEscrita> {
    const cliente = await clienteDelAsesor(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    return this.prisma.$transaction(async (tx) => {
      await this.bloquearClienteNoPausado(tx, cliente.id);
      await this.bloquearCorreccion(tx, cliente.id, correccionId);
      const actual = await tx.correcciones_cliente.findFirst({
        where: { id: correccionId, cliente_id: cliente.id },
        select: { ...SELECT_CORRECCION, tipo_correccion: { select: { nombre: true } } },
      });
      if (!actual) throw new NotFoundException(CORRECCION_NO_ENCONTRADA);

      const cambios: Prisma.correcciones_clienteUpdateInput = {};
      for (const campo of CAMPOS_EDITABLES) {
        if (dto[campo] !== undefined) cambios[campo] = campo === 'dato_correcto' ? sinEspacios(dto[campo]) : dto[campo];
      }
      const resultante = 'dato_correcto' in cambios ? (cambios.dato_correcto as string | null) : actual.dato_correcto;
      const error = errorDeDatoCorrecto(actual.tipo_correccion.nombre, resultante);
      if (error) throw new BadRequestException(error);
      if (Object.keys(cambios).length === 0) {
        const { tipo_correccion: _tipo, ...sinTipo } = actual;
        return sinTipo;
      }
      return tx.correcciones_cliente.update({ where: { id: correccionId }, data: cambios, select: SELECT_CORRECCION });
    });
  }

  // Quita la corrección del cliente. Si es una unificación de NSS se borran antes su detalle y sus NSS secundarios, todo en una
  // transacción y con la fila bloqueada para que un borrado simultáneo o una edición no dejen datos a medias. No revierte el
  // expediente: lo que una corrección ya hubiera aplicado a `clientes` se queda.
  async eliminar(usuario: UsuarioClientes, clienteId: string, correccionId: string): Promise<void> {
    const cliente = await clienteDelAsesor(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    await this.prisma.$transaction(async (tx) => {
      await this.bloquearClienteNoPausado(tx, cliente.id);
      await this.bloquearCorreccion(tx, cliente.id, correccionId);
      const existe = await tx.correcciones_cliente.findFirst({ where: { id: correccionId, cliente_id: cliente.id }, select: { id: true } });
      if (!existe) throw new NotFoundException(CORRECCION_NO_ENCONTRADA);
      await tx.unificacion_nss_secundarios.deleteMany({ where: { unificacion_nss_detalle: { correccion_id: correccionId } } });
      await tx.unificacion_nss_detalle.deleteMany({ where: { correccion_id: correccionId } });
      await tx.correcciones_cliente.delete({ where: { id: correccionId } });
    });
  }

  // Bloqueos (SQL controlado: Prisma no tiene FOR UPDATE; todo valor va como parámetro). Un cliente pausado no se modifica (409).
  private async bloquearClienteNoPausado(tx: Prisma.TransactionClient, clienteId: string): Promise<void> {
    const filas = await tx.$queryRaw<{ pausado: boolean }[]>(Prisma.sql`SELECT pausado FROM clientes WHERE id = ${clienteId}::uuid FOR UPDATE`);
    if (filas.length === 0) throw new NotFoundException('Cliente no encontrado.');
    exigirNoPausado(filas[0]);
  }

  private async bloquearCorreccion(tx: Prisma.TransactionClient, clienteId: string, correccionId: string): Promise<void> {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM correcciones_cliente WHERE id = ${correccionId}::uuid AND cliente_id = ${clienteId}::uuid FOR UPDATE`);
  }
}
