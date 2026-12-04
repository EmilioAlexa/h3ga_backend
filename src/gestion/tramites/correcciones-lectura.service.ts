import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { UsuarioClientes } from '../clientes/acceso-cliente';
import { clienteDelAsesor, exigirAsesorDeTramites } from './acceso-asesor';
import {
  ClienteCorrecciones,
  CorreccionesListadoRespuesta,
  CorreccionRespuesta,
  FaseCorreccion,
  TipoCorreccionRespuesta,
} from './dto/correccion-respuesta.dto';

export const CORRECCION_NO_ENCONTRADA = 'Corrección no encontrada.';
export const LIMITE_LISTADO_CORRECCIONES = 500;
export const TIPO_UNIFICACION_NSS = 'Unificación de NSS (Duplicidad / Multiplicidad)';

// Documentos del catálogo tipo_documento que usa el módulo «Correcciones» (se buscan por nombre).
export const DOCUMENTO_UNIFICACION_NSS = 'Certificación de regularización y/o corrección de datos personales del asegurado (IMSS)';
export const DOCUMENTOS_RECUPERACION = ['Constancia de Aclaración de Semanas Cotizadas (IMSS)', 'Solicitud de Reintegro de Recursos (AFORE)'];

const FASES = [2, 3, 4] as const;
// Cancún no tiene horario de verano: UTC-5 todo el año. Un cliente sin etapas usa su fecha de ingreso a las 00:00 de Cancún.
const medianocheCancun = (fecha: Date): Date => new Date(`${fecha.toISOString().slice(0, 10)}T00:00:00-05:00`);

const SELECT_CORRECCION = {
  id: true,
  cliente_id: true,
  tipo_correccion_id: true,
  observaciones: true,
  tiempo_promedio: true,
  dato_actual: true,
  dato_correcto: true,
} as const;

@Injectable()
export class CorreccionesLecturaService {
  constructor(private readonly prisma: PrismaService) {}

  // Las correcciones van en el orden de inserción (el del PDF del F0): la tabla no tiene fecha y Prisma no permite ordenar por
  // ctid, así que es la única consulta en SQL controlado (cliente_id como parámetro). Una corrección editada pasa al final.
  async listar(usuario: UsuarioClientes, clienteId: string): Promise<CorreccionRespuesta[]> {
    const cliente = await clienteDelAsesor(this.prisma, usuario, clienteId);
    return this.prisma.$queryRaw<CorreccionRespuesta[]>(Prisma.sql`
      SELECT id, cliente_id, tipo_correccion_id, observaciones, tiempo_promedio, dato_actual, dato_correcto
        FROM correcciones_cliente WHERE cliente_id = ${cliente.id}::uuid ORDER BY ctid`);
  }

  // La corrección debe ser de ESE cliente (404 si es de otro o no existe).
  async obtener(usuario: UsuarioClientes, clienteId: string, correccionId: string): Promise<CorreccionRespuesta> {
    const cliente = await clienteDelAsesor(this.prisma, usuario, clienteId);
    const fila = await this.prisma.correcciones_cliente.findFirst({ where: { id: correccionId, cliente_id: cliente.id }, select: SELECT_CORRECCION });
    if (!fila) throw new NotFoundException(CORRECCION_NO_ENCONTRADA);
    return fila;
  }

  // Catálogo completo (12 tipos), ordenado por id.
  listarTipos(): Promise<TipoCorreccionRespuesta[]> {
    return this.prisma.tipo_correccion.findMany({ select: { id: true, nombre: true }, orderBy: { id: 'asc' } });
  }

  // Módulo «Correcciones»: los clientes del asesor que REQUIEREN al menos una fase, con sus etapas 2, 3 y 4. F2: tiene alguna
  // corrección que no es de unificación de NSS; F3: tiene una de unificación de NSS; F4: su diagnóstico especializado tiene un
  // análisis de recuperación de semanas con aplica «si» o «requiere_mas_evidencia». El resumen cuenta todos los que cumplen,
  // aunque la lista se corte en 500. Los tipos se identifican por nombre, no por id.
  async listarTramites(usuario: UsuarioClientes): Promise<CorreccionesListadoRespuesta> {
    exigirAsesorDeTramites(usuario);
    const clientes = await this.prisma.clientes.findMany({
      where: {
        asesor_id: usuario.id,
        OR: [
          { correcciones_cliente: { some: {} } },
          { diagnostico_especializado: { is: { analisis_recuperacion_semanas: { is: { aplica: { in: ['si', 'requiere_mas_evidencia'] } } } } } },
        ],
      },
      select: {
        id: true,
        nombre: true,
        apellido_paterno: true,
        apellido_materno: true,
        fecha_ingreso: true,
        correcciones_cliente: { select: { tipo_correccion: { select: { nombre: true } } } },
        diagnostico_especializado: { select: { analisis_recuperacion_semanas: { select: { aplica: true } } } },
        etapas_tramite: {
          where: { etapas_proceso: { numero_paso: { in: [...FASES] } } },
          select: {
            id: true,
            estatus_id: true,
            avance_porcentaje: true,
            fecha_compromiso: true,
            accion_a_realizar: true,
            actualizado_el: true,
            estatus_tramite: { select: { nombre: true } },
            etapas_proceso: { select: { numero_paso: true } },
          },
        },
        documentos_clientes: {
          where: { tipo_documento: { nombre: { in: [DOCUMENTO_UNIFICACION_NSS, ...DOCUMENTOS_RECUPERACION] } } },
          select: { tipo_documento: { select: { nombre: true } } },
        },
      },
    });

    const filas = clientes.map((c): ClienteCorrecciones & { porSubir: number } => {
      const nF3 = c.correcciones_cliente.filter((x) => x.tipo_correccion.nombre === TIPO_UNIFICACION_NSS).length;
      const nF2 = c.correcciones_cliente.length - nF3;
      const aplica = c.diagnostico_especializado?.analisis_recuperacion_semanas?.aplica;
      const r4 = aplica === 'si' || aplica === 'requiere_mas_evidencia';
      const dF3 = c.documentos_clientes.filter((d) => d.tipo_documento.nombre === DOCUMENTO_UNIFICACION_NSS).length;
      const dF4 = c.documentos_clientes.filter((d) => DOCUMENTOS_RECUPERACION.includes(d.tipo_documento.nombre)).length;
      const requiere = { 2: nF2 > 0, 3: nF3 > 0, 4: r4 };
      const ultima = c.etapas_tramite.reduce<Date | null>((m, e) => (m === null || e.actualizado_el > m ? e.actualizado_el : m), null);
      const fases: FaseCorreccion[] = FASES.map((n) => {
        const e = c.etapas_tramite.find((x) => x.etapas_proceso.numero_paso === n);
        return {
          numero_paso: n,
          etapa_tramite_id: e?.id ?? null,
          estatus_id: e?.estatus_id ?? null,
          estatus: e?.estatus_tramite.nombre ?? null,
          avance_porcentaje: e?.avance_porcentaje ?? 0,
          fecha_compromiso: e?.fecha_compromiso ? e.fecha_compromiso.toISOString().slice(0, 10) : null,
          accion_a_realizar: e?.accion_a_realizar ?? null,
          requiere: requiere[n],
          correcciones: n === 2 ? nF2 : null,
          documentos_cargados: n === 3 ? dF3 : n === 4 ? dF4 : null,
        };
      });
      return {
        cliente_id: c.id,
        cliente_nombre: [c.nombre, c.apellido_paterno, c.apellido_materno].filter((p) => p !== null).join(' '),
        actualizado_el: ultima ?? (c.fecha_ingreso ? medianocheCancun(c.fecha_ingreso) : null),
        fases,
        porSubir: (requiere[3] && dF3 === 0 ? 1 : 0) + (r4 && dF4 === 0 ? 1 : 0),
      };
    });

    // Por actualizado_el descendente (sin fecha primero, como PostgreSQL con DESC), luego nombre e id.
    filas.sort((a, b) => {
      const ta = a.actualizado_el?.getTime() ?? Infinity;
      const tb = b.actualizado_el?.getTime() ?? Infinity;
      return tb - ta || a.cliente_nombre.localeCompare(b.cliente_nombre, 'es') || a.cliente_id.localeCompare(b.cliente_id);
    });
    return {
      resumen: { clientes_con_correcciones: filas.length, documentos_por_subir: filas.reduce((s, f) => s + f.porSubir, 0) },
      clientes: filas.slice(0, LIMITE_LISTADO_CORRECCIONES).map(({ porSubir: _porSubir, ...resto }) => resto),
    };
  }
}
