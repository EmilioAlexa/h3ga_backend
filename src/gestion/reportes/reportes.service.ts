import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { DIAS_ANTES_AVISO, fechaLocal, Reloj, ZONA } from '../../common/fechas';
import { PrismaService } from '../../database/prisma.service';
import { alcanceClientes, ROL_ADMINISTRADOR, ROL_ASESOR } from '../avisos/alcance-clientes';
import { PeriodoReporte, rangoDePeriodo, sumarDias } from './periodos';
import {
  AvanceDeAsesor, CambioDeEstatus, Cartera, ClientesNuevos, EtapaFinalizada, EtapaPorVencer, Finalizados, Rechazo, ReporteOperativo, Trazabilidad,
  Vencimientos,
} from './reporte-operativo';

export interface UsuarioReporte { id: string; roles: { nombre: string } }

// El reporte cubre solo las etapas 0 a 4 (F0 a F4); las demás pertenecen a otro módulo.
export const ULTIMA_ETAPA = 4;
export const LIMITE_LISTA = 10;
export const SIN_REGIMEN = 'Sin régimen';
export const SIN_ASESOR = 'Sin asesor';
export const LIMITE_MOTIVOS = 5;
export const LIMITE_TRAZABILIDAD = 20;
// Una etapa en estos estatus no está pendiente: no cuenta como vencida ni por vencer.
const ESTATUS_SIN_PENDIENTE = ['Finalizado', 'Cancelado', 'No aplica'];

const NOMBRE_CLIENTE = Prisma.sql`concat_ws(' ', c.nombre, c.apellido_paterno, c.apellido_materno)`;
type Rango = { desde: string; hasta: string };
// COUNT llega de $queryRaw como bigint: se convierte a Number.
const entero = (valor: unknown): number => Number(valor ?? 0);
const redondear = (valor: number, decimales: number): number => {
  const k = 10 ** decimales;
  return Math.round(valor * k) / k;
};
// El rango [desde, hasta] se interpreta como días calendario de Cancún sobre timestamptz: desde las 00:00 del primer día
// hasta antes de las 00:00 del día siguiente al último.
const INICIO_PERIODO = (desde: string) => Prisma.sql`(${desde}::date)::timestamp AT TIME ZONE ${ZONA}`;
const FIN_PERIODO = (hasta: string) => Prisma.sql`((${hasta}::date + 1))::timestamp AT TIME ZONE ${ZONA}`;
// Un asesor se muestra con nombre y primer apellido; si el cliente no tiene asesor (columna opcional) se muestra "Sin asesor".
const NOMBRE_ASESOR = Prisma.sql`CASE WHEN u.id IS NULL THEN ${SIN_ASESOR} ELSE concat_ws(' ', u.nombre, u.apellido_paterno) END`;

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
    const esAdministrador = rol === ROL_ADMINISTRADOR;
    const [cartera, finalizados, vencimientos, rechazo, clientesNuevos, trazabilidad, porAsesor] = await Promise.all([
      this.cartera(alcance),
      this.finalizados(alcance, rango),
      this.vencimientos(alcance, hoy),
      this.rechazo(alcance, rango),
      this.clientesNuevos(alcance, rango),
      this.trazabilidad(alcance, rango),
      esAdministrador ? this.porAsesor(alcance) : Promise.resolve(undefined),
    ]);
    const reporte: ReporteOperativo = {
      periodo: entrada.periodo,
      desde: rango.desde,
      hasta: rango.hasta,
      hoy,
      alcance: esAdministrador ? 'supervisor' : 'asesor',
      cartera,
      finalizados,
      vencimientos,
      rechazo,
      clientes_nuevos: clientesNuevos,
      trazabilidad,
    };
    // Solo el administrador (supervisor) recibe el desglose por asesor; para el asesor la clave no existe.
    if (porAsesor) reporte.por_asesor = porAsesor;
    return reporte;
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

  // Tasa de rechazo: cambios a Bloqueado con motivo (filas del historial) entre las etapas distintas con algún cambio de
  // estatus en el periodo. Un motivo vacío o solo de espacios no cuenta como rechazo. No se filtran clientes pausados.
  private async rechazo(alcance: Prisma.Sql, { desde, hasta }: Rango): Promise<Rechazo> {
    const motivoValido = Prisma.sql`en.nombre = 'Bloqueado' AND btrim(COALESCE(h.motivo_rechazo, '')) <> ''`;
    const donde = Prisma.sql`
        FROM etapas_tramite_historial h
        JOIN etapas_tramite et ON et.id = h.etapa_tramite_id
        JOIN etapas_proceso ep ON ep.id = et.etapa_id
        JOIN estatus_tramite en ON en.id = h.estatus_nuevo_id
        JOIN clientes c ON c.id = et.cliente_id
        WHERE ep.numero_paso <= ${ULTIMA_ETAPA} AND ${alcance}
          AND h.fecha_cambio >= ${INICIO_PERIODO(desde)} AND h.fecha_cambio < ${FIN_PERIODO(hasta)}`;
    const [totales, motivos] = await Promise.all([
      this.prisma.$queryRaw<{ etapas: bigint | number; bloqueos: bigint | number }[]>(Prisma.sql`
        SELECT COUNT(DISTINCT et.id) AS etapas, COUNT(*) FILTER (WHERE ${motivoValido}) AS bloqueos
        ${donde}`),
      this.prisma.$queryRaw<{ motivo: string; total: bigint | number }[]>(Prisma.sql`
        SELECT btrim(h.motivo_rechazo) AS motivo, COUNT(*) AS total
        ${donde} AND ${motivoValido}
        GROUP BY btrim(h.motivo_rechazo)
        ORDER BY COUNT(*) DESC, btrim(h.motivo_rechazo) ASC
        LIMIT ${LIMITE_MOTIVOS}`),
    ]);
    const etapas = entero(totales[0]?.etapas);
    const bloqueos = entero(totales[0]?.bloqueos);
    return {
      tasa: etapas > 0 ? redondear(bloqueos / etapas, 4) : 0,
      bloqueos,
      etapas_con_cambios: etapas,
      motivos: motivos.map((m) => ({ motivo: m.motivo, total: entero(m.total) })),
    };
  }

  // Cambios de estatus de etapas 0 a 4 dentro del rango, del más reciente al más antiguo. Una sola consulta: el total sale
  // de COUNT(*) OVER () antes del LIMIT (sin consultas por etapa). LEFT JOIN de asesor: un cliente sin asesor sale como "Sin asesor".
  private async trazabilidad(alcance: Prisma.Sql, { desde, hasta }: Rango): Promise<Trazabilidad> {
    const filas = await this.prisma.$queryRaw<(CambioDeEstatus & { total: bigint | number })[]>(Prisma.sql`
      SELECT ${NOMBRE_CLIENTE} AS cliente, ep.numero_paso, ep.nombre AS etapa,
             ea.nombre AS estatus_anterior, en.nombre AS estatus_nuevo,
             to_char(h.fecha_cambio AT TIME ZONE ${ZONA}, 'YYYY-MM-DD') AS fecha,
             ${NOMBRE_ASESOR} AS asesor,
             COUNT(*) OVER () AS total
      FROM etapas_tramite_historial h
      JOIN etapas_tramite et ON et.id = h.etapa_tramite_id
      JOIN etapas_proceso ep ON ep.id = et.etapa_id
      JOIN estatus_tramite en ON en.id = h.estatus_nuevo_id
      LEFT JOIN estatus_tramite ea ON ea.id = h.estatus_anterior_id
      JOIN clientes c ON c.id = et.cliente_id
      LEFT JOIN usuarios u ON u.id = c.asesor_id
      WHERE ep.numero_paso <= ${ULTIMA_ETAPA} AND ${alcance}
        AND h.fecha_cambio >= ${INICIO_PERIODO(desde)} AND h.fecha_cambio < ${FIN_PERIODO(hasta)}
      ORDER BY h.fecha_cambio DESC, h.id DESC
      LIMIT ${LIMITE_TRAZABILIDAD}`);
    return {
      total: entero(filas[0]?.total),
      lista: filas.map((f) => ({
        cliente: f.cliente,
        numero_paso: Number(f.numero_paso),
        etapa: f.etapa,
        estatus_anterior: f.estatus_anterior,
        estatus_nuevo: f.estatus_nuevo,
        fecha: f.fecha,
        asesor: f.asesor,
      })),
    };
  }

  // Solo administrador: clientes y avance promedio (etapas 0 a 4, sin "No aplica") de cada asesor. LEFT JOIN: los clientes
  // sin asesor forman una fila "Sin asesor" (asesor_id nulo) al final. No se filtran clientes pausados.
  private async porAsesor(alcance: Prisma.Sql): Promise<AvanceDeAsesor[]> {
    const filas = await this.prisma.$queryRaw<{ asesor_id: string | null; asesor: string; clientes: bigint | number; promedio: number | string | null }[]>(Prisma.sql`
      SELECT u.id AS asesor_id, ${NOMBRE_ASESOR} AS asesor, COUNT(DISTINCT c.id) AS clientes,
             AVG(et.avance_porcentaje) FILTER (WHERE ep.id IS NOT NULL AND es.categoria <> 'no_aplica')::float8 AS promedio
      FROM clientes c
      LEFT JOIN usuarios u ON u.id = c.asesor_id
      LEFT JOIN etapas_tramite et ON et.cliente_id = c.id
      LEFT JOIN etapas_proceso ep ON ep.id = et.etapa_id AND ep.numero_paso <= ${ULTIMA_ETAPA}
      LEFT JOIN estatus_tramite es ON es.id = et.estatus_id
      WHERE ${alcance}
      GROUP BY u.id, u.nombre, u.apellido_paterno
      ORDER BY (u.id IS NULL) ASC, u.nombre ASC, u.id ASC`);
    return filas.map((f) => ({
      asesor_id: f.asesor_id,
      asesor: f.asesor,
      clientes: entero(f.clientes),
      avance_promedio: f.promedio === null ? 0 : redondear(Number(f.promedio), 1),
    }));
  }
}
