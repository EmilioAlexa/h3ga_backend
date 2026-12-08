import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { exigirNoPausado, UsuarioClientes } from '../clientes/acceso-cliente';
import { clienteDelAsesorF1 } from './acceso-asesor';
import { CAMPOS_DINERO_RETROACTIVO, CAMPOS_FECHA_RETROACTIVO, GuardarRecuperacionSemanasDto, GuardarRetroactivoDto, RecuperacionSemanasRespuesta, RetroactivoRespuesta } from './dto/analisis.dto';

export const SIN_DIAGNOSTICO = 'El cliente aún no tiene diagnóstico especializado (F1).';

const aFecha = (texto: string): Date => new Date(`${texto.slice(0, 10)}T00:00:00.000Z`);
const CAMPOS_RETROACTIVO = [
  'fecha_propuesta_inicio_m40',
  'fecha_solicitud',
  'meses_retroactivos_estimados',
  'salario_diario_propuesto',
  'cuotas_estimadas',
  'recargos_actualizaciones_estimadas',
  'total_estimado_pagar',
  'baja_por_mora_previa',
  'dentro_de_plazo_reingreso',
  'conclusion_retroactivo',
  'comentarios',
] as const;

// Lectura del retroactivo: las columnas DATE como AAAA-MM-DD y los importes como número (lo que entrega el backend de Isaac).
export function aRespuestaRetroactivo(fila: Record<string, unknown>): RetroactivoRespuesta {
  const salida: Record<string, unknown> = { ...fila };
  for (const campo of CAMPOS_FECHA_RETROACTIVO) {
    const valor = fila[campo];
    if (valor instanceof Date) salida[campo] = valor.toISOString().slice(0, 10);
  }
  for (const campo of CAMPOS_DINERO_RETROACTIVO) {
    const valor = fila[campo] as Prisma.Decimal | null | undefined;
    if (valor !== null && valor !== undefined) salida[campo] = Number(valor);
  }
  return salida as RetroactivoRespuesta;
}

@Injectable()
export class DiagnosticoAnalisisService {
  constructor(private readonly prisma: PrismaService) {}

  // Sin análisis todavía responde vacío (null). Un cliente pausado se lee.
  async obtenerRecuperacion(usuario: UsuarioClientes, clienteId: string): Promise<RecuperacionSemanasRespuesta | null> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    return this.prisma.analisis_recuperacion_semanas.findFirst({ where: { diagnostico_especializado: { cliente_id: cliente.id } }, select: { id: true, diagnostico_id: true, aplica: true, observaciones: true } });
  }

  // PUT idempotente (1:1 con el diagnóstico, por la unicidad de diagnostico_id). Requiere el diagnóstico (409). NO actualiza
  // clientes.semanas_imss_reconocidas (regla D3): eso espera el aviso a Gael.
  async guardarRecuperacion(usuario: UsuarioClientes, clienteId: string, dto: GuardarRecuperacionSemanasDto): Promise<RecuperacionSemanasRespuesta> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    return this.prisma.$transaction(async (tx) => {
      const diagnosticoId = await this.diagnosticoBloqueado(tx, cliente.id);
      const datos = { aplica: dto.aplica, observaciones: dto.observaciones ?? null };
      return tx.analisis_recuperacion_semanas.upsert({
        where: { diagnostico_id: diagnosticoId },
        create: { diagnostico_id: diagnosticoId, ...datos },
        update: datos,
        select: { id: true, diagnostico_id: true, aplica: true, observaciones: true },
      });
    });
  }

  async obtenerRetroactivo(usuario: UsuarioClientes, clienteId: string): Promise<RetroactivoRespuesta | null> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    const fila = await this.prisma.analisis_modalidad40_retroactivo.findFirst({ where: { diagnostico_especializado: { cliente_id: cliente.id } } });
    return fila ? aRespuestaRetroactivo(fila) : null;
  }

  // PUT: crea o reemplaza el análisis (1:1 con el diagnóstico). Todo es opcional: lo no enviado queda vacío. Requiere el diagnóstico.
  async guardarRetroactivo(usuario: UsuarioClientes, clienteId: string, dto: GuardarRetroactivoDto): Promise<RetroactivoRespuesta> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    const datos: Record<string, unknown> = {};
    for (const campo of CAMPOS_RETROACTIVO) {
      const valor = dto[campo] ?? null;
      datos[campo] = (CAMPOS_FECHA_RETROACTIVO as readonly string[]).includes(campo) && typeof valor === 'string' ? aFecha(valor) : valor;
    }
    const fila = await this.prisma.$transaction(async (tx) => {
      const diagnosticoId = await this.diagnosticoBloqueado(tx, cliente.id);
      return tx.analisis_modalidad40_retroactivo.upsert({
        where: { diagnostico_id: diagnosticoId },
        create: { diagnostico_id: diagnosticoId, ...datos },
        update: datos,
      });
    });
    return aRespuestaRetroactivo(fila);
  }

  // Bloquea la fila del cliente (SQL controlado; el id va como parámetro), vuelve a comprobar que no se pausó y devuelve el id de su
  // diagnóstico. Sin diagnóstico, 409.
  private async diagnosticoBloqueado(tx: Prisma.TransactionClient, clienteId: string): Promise<string> {
    const filas = await tx.$queryRaw<{ pausado: boolean }[]>(Prisma.sql`SELECT pausado FROM clientes WHERE id = ${clienteId}::uuid FOR UPDATE`);
    if (filas.length === 0) throw new NotFoundException('Cliente no encontrado.');
    exigirNoPausado(filas[0]);
    const diagnostico = await tx.diagnostico_especializado.findUnique({ where: { cliente_id: clienteId }, select: { id: true } });
    if (!diagnostico) throw new ConflictException(SIN_DIAGNOSTICO);
    return diagnostico.id;
  }
}
