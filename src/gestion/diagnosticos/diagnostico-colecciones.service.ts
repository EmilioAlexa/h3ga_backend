import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { exigirNoPausado, UsuarioClientes } from '../clientes/acceso-cliente';
import { clienteDelAsesorF1 } from './acceso-asesor';
import { ActualizarEscenarioDto, ActualizarPeriodoDto, ActualizarPlanDto, CAMPOS_DINERO_ESCENARIO, CrearEscenarioDto, CrearPeriodoDto, CrearPlanDto, EscenarioRespuesta, PeriodoRespuesta, PlanRespuesta } from './dto/colecciones.dto';

export const SIN_DIAGNOSTICO = 'Primero crea el diagnóstico especializado (F1).';
export const ORDEN_REPETIDO = 'Ya existe un escenario con ese orden.';
export const NO_ESCENARIO = 'Escenario no encontrado.';
export const NO_PERIODO = 'Periodo no encontrado.';
export const NO_PLAN = 'Acción del plan no encontrada.';

const aFecha = (texto: string): Date => new Date(`${texto.slice(0, 10)}T00:00:00.000Z`);
const definidos = (dto: object): Record<string, unknown> => Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined));
const esUnica = (error: unknown): boolean => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

// Los importes de un escenario como número (lo que entrega el backend de Isaac).
export function aRespuestaEscenario(fila: Record<string, unknown>): EscenarioRespuesta {
  const salida: Record<string, unknown> = { ...fila };
  for (const campo of CAMPOS_DINERO_ESCENARIO) {
    const valor = fila[campo] as Prisma.Decimal | null | undefined;
    if (valor !== null && valor !== undefined) salida[campo] = Number(valor);
  }
  return salida as EscenarioRespuesta;
}

const dePlan = (f: { fecha_objetivo: Date | null } & Record<string, unknown>): PlanRespuesta => ({ ...f, fecha_objetivo: f.fecha_objetivo ? f.fecha_objetivo.toISOString().slice(0, 10) : null }) as unknown as PlanRespuesta;

// Escenarios de pensión, plan de acción y periodos de inconsistencias del F1: alta, edición y baja con las rutas de Isaac. Solo el
// asesor dueño (acceso-asesor). Cada escritura bloquea la fila del cliente (SQL controlado, el id como parámetro), vuelve a comprobar
// que no se pausó y, salvo los periodos (que cuelgan del cliente), exige el diagnóstico.
@Injectable()
export class DiagnosticoColeccionesService {
  constructor(private readonly prisma: PrismaService) {}

  private async bloquearCliente(tx: Prisma.TransactionClient, clienteId: string): Promise<void> {
    const filas = await tx.$queryRaw<{ pausado: boolean }[]>(Prisma.sql`SELECT pausado FROM clientes WHERE id = ${clienteId}::uuid FOR UPDATE`);
    if (filas.length === 0) throw new NotFoundException('Cliente no encontrado.');
    exigirNoPausado(filas[0]);
  }

  private async bloquearYBuscarDiagnostico(tx: Prisma.TransactionClient, clienteId: string): Promise<string> {
    await this.bloquearCliente(tx, clienteId);
    const diagnostico = await tx.diagnostico_especializado.findUnique({ where: { cliente_id: clienteId }, select: { id: true } });
    if (!diagnostico) throw new ConflictException(SIN_DIAGNOSTICO);
    return diagnostico.id;
  }

  // ---------- Escenarios (máximo 3, con orden 1 a 3 sin repetirse) ----------

  async listarEscenarios(usuario: UsuarioClientes, clienteId: string): Promise<EscenarioRespuesta[]> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    const filas = await this.prisma.escenario_pension.findMany({ where: { diagnostico_especializado: { cliente_id: cliente.id } }, orderBy: [{ orden: 'asc' }, { id: 'asc' }] });
    return filas.map(aRespuestaEscenario);
  }

  async crearEscenario(usuario: UsuarioClientes, clienteId: string, dto: CrearEscenarioDto): Promise<EscenarioRespuesta> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    try {
      const fila = await this.prisma.$transaction(async (tx) => {
        const diagnosticoId = await this.bloquearYBuscarDiagnostico(tx, cliente.id);
        return tx.escenario_pension.create({ data: { ...(definidos(dto) as Omit<CrearEscenarioDto, never>), diagnostico_f1_id: diagnosticoId } });
      });
      return aRespuestaEscenario(fila);
    } catch (error) {
      if (esUnica(error)) throw new ConflictException(ORDEN_REPETIDO);
      throw error;
    }
  }

  async actualizarEscenario(usuario: UsuarioClientes, clienteId: string, escenarioId: string, dto: ActualizarEscenarioDto): Promise<EscenarioRespuesta> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    const cambios = definidos(dto);
    try {
      const fila = await this.prisma.$transaction(async (tx) => {
        await this.bloquearCliente(tx, cliente.id);
        const actual = await tx.escenario_pension.findFirst({ where: { id: escenarioId, diagnostico_especializado: { cliente_id: cliente.id } } });
        if (!actual) throw new NotFoundException(NO_ESCENARIO);
        return Object.keys(cambios).length === 0 ? actual : tx.escenario_pension.update({ where: { id: actual.id }, data: cambios });
      });
      return aRespuestaEscenario(fila);
    } catch (error) {
      if (esUnica(error)) throw new ConflictException(ORDEN_REPETIDO);
      throw error;
    }
  }

  async eliminarEscenario(usuario: UsuarioClientes, clienteId: string, escenarioId: string): Promise<void> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    await this.prisma.$transaction(async (tx) => {
      await this.bloquearCliente(tx, cliente.id);
      const { count } = await tx.escenario_pension.deleteMany({ where: { id: escenarioId, diagnostico_especializado: { cliente_id: cliente.id } } });
      if (count === 0) throw new NotFoundException(NO_ESCENARIO);
    });
  }

  // ---------- Periodos de inconsistencias (cuelgan del cliente, no del diagnóstico) ----------

  // En el orden de captura (la tabla no tiene fecha ni orden; ctid es SQL controlado, el id va como parámetro).
  async listarPeriodos(usuario: UsuarioClientes, clienteId: string): Promise<PeriodoRespuesta[]> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    return this.prisma.$queryRaw<PeriodoRespuesta[]>(Prisma.sql`SELECT * FROM periodos_inconsistencias WHERE cliente_id = ${cliente.id}::uuid ORDER BY ctid`);
  }

  async crearPeriodo(usuario: UsuarioClientes, clienteId: string, dto: CrearPeriodoDto): Promise<PeriodoRespuesta> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    return this.prisma.$transaction(async (tx) => {
      await this.bloquearCliente(tx, cliente.id);
      return tx.periodos_inconsistencias.create({ data: { ...definidos(dto), cliente_id: cliente.id } as Prisma.periodos_inconsistenciasUncheckedCreateInput });
    }) as Promise<PeriodoRespuesta>;
  }

  async actualizarPeriodo(usuario: UsuarioClientes, clienteId: string, periodoId: string, dto: ActualizarPeriodoDto): Promise<PeriodoRespuesta> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    const cambios = definidos(dto);
    return this.prisma.$transaction(async (tx) => {
      await this.bloquearCliente(tx, cliente.id);
      const actual = await tx.periodos_inconsistencias.findFirst({ where: { id: periodoId, cliente_id: cliente.id } });
      if (!actual) throw new NotFoundException(NO_PERIODO);
      return Object.keys(cambios).length === 0 ? actual : tx.periodos_inconsistencias.update({ where: { id: actual.id }, data: cambios });
    }) as Promise<PeriodoRespuesta>;
  }

  async eliminarPeriodo(usuario: UsuarioClientes, clienteId: string, periodoId: string): Promise<void> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    await this.prisma.$transaction(async (tx) => {
      await this.bloquearCliente(tx, cliente.id);
      const { count } = await tx.periodos_inconsistencias.deleteMany({ where: { id: periodoId, cliente_id: cliente.id } });
      if (count === 0) throw new NotFoundException(NO_PERIODO);
    });
  }

  // ---------- Plan de acción ----------

  async listarPlan(usuario: UsuarioClientes, clienteId: string): Promise<PlanRespuesta[]> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    return this.prisma.$queryRaw<PlanRespuesta[]>(Prisma.sql`
      SELECT p.id, p.diagnostico_id, p.accion, to_char(p.fecha_objetivo, 'YYYY-MM-DD') AS fecha_objetivo, p.estatus, p.observaciones
        FROM plan_accion p JOIN diagnostico_especializado d ON d.id = p.diagnostico_id
       WHERE d.cliente_id = ${cliente.id}::uuid ORDER BY p.ctid`);
  }

  async crearPlan(usuario: UsuarioClientes, clienteId: string, dto: CrearPlanDto): Promise<PlanRespuesta> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    const fila = await this.prisma.$transaction(async (tx) => {
      const diagnosticoId = await this.bloquearYBuscarDiagnostico(tx, cliente.id);
      return tx.plan_accion.create({
        data: { diagnostico_id: diagnosticoId, accion: dto.accion, fecha_objetivo: dto.fecha_objetivo ? aFecha(dto.fecha_objetivo) : null, estatus: dto.estatus ?? 'pendiente', observaciones: dto.observaciones ?? null },
      });
    });
    return dePlan(fila);
  }

  async actualizarPlan(usuario: UsuarioClientes, clienteId: string, planId: string, dto: ActualizarPlanDto): Promise<PlanRespuesta> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    const cambios = definidos(dto);
    if (typeof cambios.fecha_objetivo === 'string') cambios.fecha_objetivo = aFecha(cambios.fecha_objetivo);
    const fila = await this.prisma.$transaction(async (tx) => {
      await this.bloquearCliente(tx, cliente.id);
      const actual = await tx.plan_accion.findFirst({ where: { id: planId, diagnostico_especializado: { cliente_id: cliente.id } } });
      if (!actual) throw new NotFoundException(NO_PLAN);
      return Object.keys(cambios).length === 0 ? actual : tx.plan_accion.update({ where: { id: actual.id }, data: cambios });
    });
    return dePlan(fila);
  }

  async eliminarPlan(usuario: UsuarioClientes, clienteId: string, planId: string): Promise<void> {
    const cliente = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    await this.prisma.$transaction(async (tx) => {
      await this.bloquearCliente(tx, cliente.id);
      const { count } = await tx.plan_accion.deleteMany({ where: { id: planId, diagnostico_especializado: { cliente_id: cliente.id } } });
      if (count === 0) throw new NotFoundException(NO_PLAN);
    });
  }
}
