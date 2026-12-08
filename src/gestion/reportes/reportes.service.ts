import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { DIAS_ANTES_AVISO, fechaLocal, Reloj } from '../../common/fechas';
import { PrismaService } from '../../database/prisma.service';
import { alcanceClientes, ROL_ADMINISTRADOR, ROL_ASESOR } from '../avisos/alcance-clientes';
import { PeriodoReporte, rangoDePeriodo, sumarDias } from './periodos';
import { Cartera, ClientesNuevos, EtapaFinalizada, EtapaPorVencer, Finalizados, ReporteOperativo, Vencimientos } from './reporte-operativo';

export interface UsuarioReporte { id: string; roles: { nombre: string } }

// El reporte cubre solo las etapas 0 a 4 (F0 a F4); las demás pertenecen a otro módulo.
export const ULTIMA_ETAPA = 4;
export const LIMITE_LISTA = 10;
export const SIN_REGIMEN = 'Sin régimen';
// Una etapa en estos estatus no está pendiente: no cuenta como vencida ni por vencer.
const ESTATUS_SIN_PENDIENTE = ['Finalizado', 'Cancelado', 'No aplica'];

const NOMBRE_CLIENTE = Prisma.sql`concat_ws(' ', c.nombre, c.apellido_paterno, c.apellido_materno)`;
type Rango = { desde: string; hasta: string };
// COUNT llega de $queryRaw como bigint: se convierte a Number.
const entero = (valor: unknown): number => Number(valor ?? 0);

@Injectable()
export class ReportesService {
  constructor(private readonly prisma: PrismaService, private readonly reloj: Reloj) {}

  // Reporte operativo del periodo (semanal, mensual o trimestral) que contiene a `fecha` (por defecto, hoy en Cancún).
  // Solo asesor (sus clientes) y administrador (todos, serializado como 'supervisor'); cualquier otro rol, incluidos
  // auxiliar administrativo y administrador financiero, recibe 403 (el RolesGuard ya lo niega; aquí se repite por defensa).
  async generar(usuario: UsuarioReporte, entrada: { periodo: PeriodoReporte; fecha?: string }): Promise<ReporteOperativo> {
    const rol = usuario.roles?.nombre;
    if (rol !== ROL_ASESOR && rol !== ROL_ADMINISTRADOR) throw new ForbiddenException('Tu rol no tiene acceso a los reportes');
    const alcance = alcanceClientes(usuario);
    const hoy = fechaLocal(this.reloj.ahora());
    let rango: Rango;
    try {
      rango = rangoDePeriodo(entrada.periodo, entrada.fecha ?? hoy);
    } catch {
      throw new BadRequestException('fecha no es una fecha válida (AAAA-MM-DD).');
    }
    const [cartera, finalizados, vencimientos, clientesNuevos] = await Promise.all([
      this.cartera(alcance),
      this.finalizados(alcance, rango),
      this.vencimientos(alcance, hoy),
      this.clientesNuevos(alcance, rango),
    ]);
    return {
      periodo: entrada.periodo,
      desde: rango.desde,
      hasta: rango.hasta,
      hoy,
      alcance: rol === ROL_ADMINISTRADOR ? 'supervisor' : 'asesor',
      cartera,
      finalizados,
      vencimientos,
      clientes_nuevos: clientesNuevos,
    };
  }

  // Matriz de conteo de etapas por estatus: una fila por etapa 0 a 4 y una columna por estatus (todas, aunque valgan 0).
  private async cartera(alcance: Prisma.Sql): Promise<Cartera> {
    const [estatus, etapas, conteos] = await Promise.all([
      this.prisma.$queryRaw<{ nombre: string }[]>(Prisma.sql`SELECT nombre FROM estatus_tramite ORDER BY id`),
      this.prisma.$queryRaw<{ numero_paso: number; nombre: string }[]>(Prisma.sql`
        SELECT numero_paso, nombre FROM etapas_proceso WHERE numero_paso <= ${ULTIMA_ETAPA} ORDER BY numero_paso`),
      this.prisma.$queryRaw<{ numero_paso: number; estatus: string; total: bigint | number }[]>(Prisma.sql`
        SELECT ep.numero_paso, es.nombre AS estatus, COUNT(*) AS total
        FROM etapas_tramite et
        JOIN etapas_proceso ep ON ep.id = et.etapa_id
        JOIN estatus_tramite es ON es.id = et.estatus_id
        JOIN clientes c ON c.id = et.cliente_id
        WHERE ep.numero_paso <= ${ULTIMA_ETAPA} AND ${alcance}
        GROUP BY ep.numero_paso, es.nombre`),
    ]);
    const nombres = estatus.map((e) => e.nombre);
    return {
      estatus: nombres,
      etapas: etapas.map((etapa) => {
        const porEstatus: Record<string, number> = Object.fromEntries(nombres.map((n) => [n, 0]));
        for (const c of conteos) if (Number(c.numero_paso) === Number(etapa.numero_paso)) porEstatus[c.estatus] = entero(c.total);
        return {
          numero_paso: Number(etapa.numero_paso),
          nombre: etapa.nombre,
          total: Object.values(porEstatus).reduce((suma, n) => suma + n, 0),
          por_estatus: porEstatus,
        };
      }),
    };
  }

  // Etapas finalizadas con fecha de término dentro del rango (límites incluidos), las 10 más recientes.
  private async finalizados(alcance: Prisma.Sql, { desde, hasta }: Rango): Promise<Finalizados> {
    const donde = Prisma.sql`
        FROM etapas_tramite et
        JOIN etapas_proceso ep ON ep.id = et.etapa_id
        JOIN estatus_tramite es ON es.id = et.estatus_id
        JOIN clientes c ON c.id = et.cliente_id
        WHERE ep.numero_paso <= ${ULTIMA_ETAPA} AND ${alcance}
          AND es.nombre = 'Finalizado'
          AND et.fecha_completada BETWEEN ${desde}::date AND ${hasta}::date`;
    const [total, lista] = await Promise.all([
      this.prisma.$queryRaw<{ total: bigint | number }[]>(Prisma.sql`SELECT COUNT(*) AS total ${donde}`),
      this.prisma.$queryRaw<EtapaFinalizada[]>(Prisma.sql`
        SELECT ${NOMBRE_CLIENTE} AS cliente, ep.numero_paso, ep.nombre AS etapa,
               to_char(et.fecha_completada, 'YYYY-MM-DD') AS fecha_completada
        ${donde}
        ORDER BY et.fecha_completada DESC, c.id ASC, ep.numero_paso ASC
        LIMIT ${LIMITE_LISTA}`),
    ]);
    return {
      total: entero(total[0]?.total),
      lista: lista.map((f) => ({ cliente: f.cliente, numero_paso: Number(f.numero_paso), etapa: f.etapa, fecha_completada: f.fecha_completada })),
    };
  }

  // Vencida: fecha_compromiso anterior a hoy. Por vencer: de hoy a hoy + 2 días. Sin Finalizado, Cancelado ni No aplica.
  private async vencimientos(alcance: Prisma.Sql, hoy: string): Promise<Vencimientos> {
    const limite = sumarDias(hoy, DIAS_ANTES_AVISO);
    const donde = Prisma.sql`
        FROM etapas_tramite et
        JOIN etapas_proceso ep ON ep.id = et.etapa_id
        JOIN estatus_tramite es ON es.id = et.estatus_id
        JOIN clientes c ON c.id = et.cliente_id
        WHERE ep.numero_paso <= ${ULTIMA_ETAPA} AND ${alcance}
          AND et.fecha_compromiso IS NOT NULL
          AND es.nombre NOT IN (${Prisma.join(ESTATUS_SIN_PENDIENTE)})
          AND et.fecha_compromiso <= ${limite}::date`;
    const [conteo, lista] = await Promise.all([
      this.prisma.$queryRaw<{ vencidos: bigint | number; por_vencer: bigint | number }[]>(Prisma.sql`
        SELECT COUNT(*) FILTER (WHERE et.fecha_compromiso < ${hoy}::date) AS vencidos,
               COUNT(*) FILTER (WHERE et.fecha_compromiso >= ${hoy}::date) AS por_vencer
        ${donde}`),
      this.prisma.$queryRaw<EtapaPorVencer[]>(Prisma.sql`
        SELECT ${NOMBRE_CLIENTE} AS cliente, ep.numero_paso, ep.nombre AS etapa,
               to_char(et.fecha_compromiso, 'YYYY-MM-DD') AS fecha_compromiso,
               CASE WHEN et.fecha_compromiso < ${hoy}::date THEN 'vencido' ELSE 'por_vencer' END AS situacion
        ${donde}
        ORDER BY et.fecha_compromiso ASC, c.id ASC, ep.numero_paso ASC
        LIMIT ${LIMITE_LISTA}`),
    ]);
    return {
      vencidos: entero(conteo[0]?.vencidos),
      por_vencer: entero(conteo[0]?.por_vencer),
      lista: lista.map((f) => ({ cliente: f.cliente, numero_paso: Number(f.numero_paso), etapa: f.etapa, fecha_compromiso: f.fecha_compromiso, situacion: f.situacion })),
    };
  }

  // Clientes con fecha de ingreso dentro del rango (límites incluidos) y su distribución por régimen. Los clientes
  // sin régimen se cuentan como "Sin régimen". No se filtran los pausados (el reporte es de cartera, no de avisos).
  private async clientesNuevos(alcance: Prisma.Sql, { desde, hasta }: Rango): Promise<ClientesNuevos> {
    const filas = await this.prisma.$queryRaw<{ regimen: string; total: bigint | number }[]>(Prisma.sql`
      SELECT COALESCE(r.nombre, ${SIN_REGIMEN}) AS regimen, COUNT(*) AS total
      FROM clientes c
      LEFT JOIN regimen_principal r ON r.id = c.regimen_id
      WHERE c.fecha_ingreso BETWEEN ${desde}::date AND ${hasta}::date AND ${alcance}
      GROUP BY 1
      ORDER BY COUNT(*) DESC, 1 ASC`);
    const porRegimen = filas.map((f) => ({ regimen: f.regimen, total: entero(f.total) }));
    return { total: porRegimen.reduce((suma, f) => suma + f.total, 0), por_regimen: porRegimen };
  }
}
