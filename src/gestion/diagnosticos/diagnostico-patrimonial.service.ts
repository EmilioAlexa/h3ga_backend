import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { exigirNoPausado, UsuarioClientes } from '../clientes/acceso-cliente';
import { clienteDelAsesorF1 } from './acceso-asesor';
import { CAMPOS_DINERO_PATRIMONIAL, CAMPOS_PATRIMONIAL, GuardarPatrimonialDto, HijoDto, HijoRespuesta, PatrimonialRespuesta } from './dto/patrimonial.dto';

export const SIN_DIAGNOSTICO = 'Primero crea el diagnóstico especializado (F1).';
export const SIN_PATRIMONIAL = 'Primero registra la situación patrimonial.';

const SELECT_HIJO = { id: true, situacion_patrimonial_id: true, edad: true, tiene_discapacidad: true } as const;

// Lectura de la situación patrimonial: los importes como número (lo que entrega el backend de Isaac).
export function aRespuestaPatrimonial(fila: Record<string, unknown>): PatrimonialRespuesta {
  const salida: Record<string, unknown> = { ...fila };
  for (const campo of CAMPOS_DINERO_PATRIMONIAL) {
    const valor = fila[campo] as Prisma.Decimal | null | undefined;
    if (valor !== null && valor !== undefined) salida[campo] = Number(valor);
  }
  return salida as PatrimonialRespuesta;
}

// Situación patrimonial (1:1 con el diagnóstico) y sus hijos (una fila por hijo). Solo el asesor dueño (acceso-asesor).
@Injectable()
export class DiagnosticoPatrimonialService {
  constructor(private readonly prisma: PrismaService) {}

  // Sin registro todavía responde vacío (null). Un cliente pausado se lee.
  async obtener(usuario: UsuarioClientes, clienteId: string): Promise<PatrimonialRespuesta | null> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    const fila = await this.prisma.situacion_patrimonial.findFirst({ where: { diagnostico_especializado: { cliente_id: cliente.id } } });
    return fila ? aRespuestaPatrimonial(fila) : null;
  }

  // PUT: crea o reemplaza el registro (1:1 con el diagnóstico, por la unicidad de diagnostico_f1_id); lo no enviado queda vacío y
  // el id se conserva. Requiere el diagnóstico (409).
  async guardar(usuario: UsuarioClientes, clienteId: string, dto: GuardarPatrimonialDto): Promise<PatrimonialRespuesta> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    const datos: Record<string, unknown> = {};
    for (const campo of CAMPOS_PATRIMONIAL) datos[campo] = dto[campo] ?? null;
    const fila = await this.prisma.$transaction(async (tx) => {
      const diagnosticoId = await this.bloquearYBuscarDiagnostico(tx, cliente.id);
      return tx.situacion_patrimonial.upsert({
        where: { diagnostico_f1_id: diagnosticoId },
        create: { diagnostico_f1_id: diagnosticoId, ...datos },
        update: datos,
      });
    });
    return aRespuestaPatrimonial(fila);
  }

  // Los hijos en el orden de captura (la tabla no tiene fecha ni orden; ctid es SQL controlado, el id va como parámetro).
  async listarHijos(usuario: UsuarioClientes, clienteId: string): Promise<HijoRespuesta[]> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    const patrimonial = await this.prisma.situacion_patrimonial.findFirst({ where: { diagnostico_especializado: { cliente_id: cliente.id } }, select: { id: true } });
    if (!patrimonial) return [];
    return this.prisma.$queryRaw<HijoRespuesta[]>(
      Prisma.sql`SELECT id, situacion_patrimonial_id, edad, tiene_discapacidad FROM situacion_patrimonial_hijos WHERE situacion_patrimonial_id = ${patrimonial.id}::uuid ORDER BY ctid`,
    );
  }

  // POST: agrega un hijo. Sin la situación patrimonial, 409.
  async agregarHijo(usuario: UsuarioClientes, clienteId: string, dto: HijoDto): Promise<HijoRespuesta> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    return this.prisma.$transaction(async (tx) => {
      const patrimonialId = await this.bloquearYBuscarPatrimonial(tx, cliente.id);
      return tx.situacion_patrimonial_hijos.create({
        data: { situacion_patrimonial_id: patrimonialId, edad: dto.edad, tiene_discapacidad: dto.tiene_discapacidad ?? false },
        select: SELECT_HIJO,
      });
    });
  }

  // PUT: reemplaza la lista completa de hijos en una transacción. Sin la situación patrimonial, 409.
  async reemplazarHijos(usuario: UsuarioClientes, clienteId: string, items: HijoDto[]): Promise<HijoRespuesta[]> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    await this.prisma.$transaction(async (tx) => {
      const patrimonialId = await this.bloquearYBuscarPatrimonial(tx, cliente.id);
      await tx.situacion_patrimonial_hijos.deleteMany({ where: { situacion_patrimonial_id: patrimonialId } });
      for (const hijo of items) {
        await tx.situacion_patrimonial_hijos.create({ data: { situacion_patrimonial_id: patrimonialId, edad: hijo.edad, tiene_discapacidad: hijo.tiene_discapacidad ?? false } });
      }
    });
    return this.listarHijos(usuario, clienteId);
  }

  // Bloquea la fila del cliente (SQL controlado; el id va como parámetro) para serializar escrituras simultáneas, vuelve a comprobar
  // que no se pausó y devuelve el id de su diagnóstico. Sin diagnóstico, 409.
  private async bloquearYBuscarDiagnostico(tx: Prisma.TransactionClient, clienteId: string): Promise<string> {
    const filas = await tx.$queryRaw<{ pausado: boolean }[]>(Prisma.sql`SELECT pausado FROM clientes WHERE id = ${clienteId}::uuid FOR UPDATE`);
    if (filas.length === 0) throw new NotFoundException('Cliente no encontrado.');
    exigirNoPausado(filas[0]);
    const diagnostico = await tx.diagnostico_especializado.findUnique({ where: { cliente_id: clienteId }, select: { id: true } });
    if (!diagnostico) throw new ConflictException(SIN_DIAGNOSTICO);
    return diagnostico.id;
  }

  private async bloquearYBuscarPatrimonial(tx: Prisma.TransactionClient, clienteId: string): Promise<string> {
    const diagnosticoId = await this.bloquearYBuscarDiagnostico(tx, clienteId);
    const patrimonial = await tx.situacion_patrimonial.findUnique({ where: { diagnostico_f1_id: diagnosticoId }, select: { id: true } });
    if (!patrimonial) throw new ConflictException(SIN_PATRIMONIAL);
    return patrimonial.id;
  }
}
