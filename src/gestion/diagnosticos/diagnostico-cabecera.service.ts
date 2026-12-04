import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { fechaLocal } from '../../common/fechas';
import { exigirNoPausado, UsuarioClientes } from '../clientes/acceso-cliente';
import { clienteDelAsesorF1 } from './acceso-asesor';
import { ActualizarDiagnosticoDto, CAMPOS_DINERO, CAMPOS_FECHA, CrearDiagnosticoDto, DiagnosticoRespuesta } from './dto/diagnostico-cabecera.dto';

export const SIN_DIAGNOSTICO_PARA_EDITAR = 'Diagnóstico especializado no encontrado.';
export const DIAGNOSTICO_YA_EXISTE = 'El cliente ya tiene diagnóstico especializado (F1).';

const aTexto = (fecha: Date): string => fecha.toISOString().slice(0, 10);
const aFecha = (texto: string): Date => new Date(`${texto.slice(0, 10)}T00:00:00.000Z`);

// Lectura: las columnas DATE salen como AAAA-MM-DD y las NUMERIC(10, 2) como número (lo que entrega el backend de Isaac); el
// resto de columnas, tal cual.
export function aRespuesta(fila: Record<string, unknown>): DiagnosticoRespuesta {
  const salida: Record<string, unknown> = { ...fila };
  for (const campo of CAMPOS_FECHA) {
    const valor = fila[campo];
    if (valor instanceof Date) salida[campo] = aTexto(valor);
  }
  for (const campo of CAMPOS_DINERO) {
    const valor = fila[campo] as Prisma.Decimal | null | undefined;
    if (valor !== null && valor !== undefined) salida[campo] = valor.toNumber();
  }
  return salida as DiagnosticoRespuesta;
}

// Solo los campos enviados: lo omitido (undefined) no se toca; null sí borra el campo. Las fechas pasan a Date.
function aDatos(dto: object): Record<string, unknown> {
  const datos: Record<string, unknown> = {};
  for (const [campo, valor] of Object.entries(dto)) {
    if (valor === undefined) continue;
    datos[campo] = (CAMPOS_FECHA as readonly string[]).includes(campo) && typeof valor === 'string' ? aFecha(valor) : valor;
  }
  return datos;
}

@Injectable()
export class DiagnosticoCabeceraService {
  constructor(private readonly prisma: PrismaService) {}

  // Un cliente sin diagnóstico todavía responde vacío (null); se crea con POST. Un cliente pausado se lee.
  async obtener(usuario: UsuarioClientes, clienteId: string): Promise<DiagnosticoRespuesta | null> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    const fila = await this.prisma.diagnostico_especializado.findUnique({ where: { cliente_id: cliente.id } });
    return fila ? aRespuesta(fila) : null;
  }

  // Crea el borrador: asesor_id es el asesor del cliente (el que llama: solo el asesor dueño entra) y fecha_analisis, hoy en
  // America/Cancun si no se envía. Un cliente pausado no se modifica (409) y un segundo diagnóstico tampoco (409). El cliente se
  // bloquea mientras se crea para que pausarlo o dos POST simultáneos no se crucen.
  async crear(usuario: UsuarioClientes, clienteId: string, dto: CrearDiagnosticoDto): Promise<DiagnosticoRespuesta> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    const datos = aDatos(dto);
    try {
      const fila = await this.prisma.$transaction(async (tx) => {
        await this.bloquearCliente(tx, cliente.id);
        if (await tx.diagnostico_especializado.findUnique({ where: { cliente_id: cliente.id }, select: { id: true } })) {
          throw new ConflictException(DIAGNOSTICO_YA_EXISTE);
        }
        return tx.diagnostico_especializado.create({
          data: { ...datos, fecha_analisis: (datos.fecha_analisis as Date | null | undefined) ?? aFecha(fechaLocal(new Date())), cliente_id: cliente.id, asesor_id: usuario.id },
        });
      });
      return aRespuesta(fila);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException(DIAGNOSTICO_YA_EXISTE);
      throw error;
    }
  }

  // Parcial. Con {} no hay nada que cambiar: tampoco se toca actualizado_en. 404 si todavía no hay diagnóstico.
  async actualizar(usuario: UsuarioClientes, clienteId: string, dto: ActualizarDiagnosticoDto): Promise<DiagnosticoRespuesta> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    const datos = aDatos(dto);
    const fila = await this.prisma.$transaction(async (tx) => {
      await this.bloquearCliente(tx, cliente.id);
      const actual = await tx.diagnostico_especializado.findUnique({ where: { cliente_id: cliente.id } });
      if (!actual) throw new NotFoundException(SIN_DIAGNOSTICO_PARA_EDITAR);
      if (Object.keys(datos).length === 0) return actual;
      return tx.diagnostico_especializado.update({ where: { id: actual.id }, data: { ...datos, actualizado_en: new Date() } });
    });
    return aRespuesta(fila);
  }

  // Bloqueo de la fila del cliente (SQL controlado: Prisma no tiene FOR UPDATE; el id va como parámetro) y, con ella bloqueada, se
  // vuelve a comprobar que no se pausó.
  private async bloquearCliente(tx: Prisma.TransactionClient, clienteId: string): Promise<void> {
    const filas = await tx.$queryRaw<{ pausado: boolean }[]>(Prisma.sql`SELECT pausado FROM clientes WHERE id = ${clienteId}::uuid FOR UPDATE`);
    if (filas.length === 0) throw new NotFoundException('Cliente no encontrado.');
    exigirNoPausado(filas[0]);
  }
}
