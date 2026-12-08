import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { calcularAvance } from '../etapas/reglas-avance';

export const SECCIONES_DEL_F1 = 13;

// Avance de la etapa 1 (Diagnóstico especializado) según las secciones del F1 que están completas: con N de 13 (N >= 1) la etapa 1
// está «En proceso asesor» con avance 20 + floor(70 x N / 13), de 25 % (una sección) a 90 % (las 13).
export function avanceDeSecciones(completas: number): number {
  return 20 + Math.floor((70 * completas) / SECCIONES_DEL_F1);
}

interface Conteo {
  completas: number;
  asesor_id: string;
}

@Injectable()
export class AvanceEtapa1Service {
  constructor(private readonly prisma: PrismaService) {}

  // Cuenta las 13 secciones capturables del F1 que están completas (la 14, aviso de alcance y firmas, es texto fijo del PDF). Una
  // sola consulta con EXISTS por sección (SQL controlado: Prisma no agrega subconsultas por sección; el id va como parámetro).
  async contarSecciones(db: Pick<PrismaService, '$queryRaw'>, clienteId: string): Promise<Conteo | null> {
    const filas = await db.$queryRaw<Conteo[]>(Prisma.sql`
      SELECT
        (EXISTS (SELECT 1 FROM diagnostico_objetivos x WHERE x.diagnostico_id = d.id))::int
        + (EXISTS (SELECT 1 FROM diagnostico_documentos x WHERE x.diagnostico_id = d.id AND x.recibido IS NOT NULL))::int
        + (d.tipo_pension_probable IS NOT NULL AND d.edad_objetivo_pension IS NOT NULL AND d.cotizo_antes_julio_1997 IS NOT NULL)::int
        + (d.semanas_efectivas_pension IS NOT NULL)::int
        + (d.tiene_conservacion_derechos IS NOT NULL AND d.dentro_de_conservacion IS NOT NULL AND d.conviene_pensionar_ahora IS NOT NULL)::int
        + (EXISTS (SELECT 1 FROM analisis_recuperacion_semanas x WHERE x.diagnostico_id = d.id))::int
        + (d.conclusion_modalidad_10 IS NOT NULL)::int
        + (d.conclusion_modalidad_40 IS NOT NULL AND d.dado_de_baja_regimen_obligatorio IS NOT NULL)::int
        + (EXISTS (SELECT 1 FROM analisis_modalidad40_retroactivo x WHERE x.diagnostico_id = d.id AND x.conclusion_retroactivo IS NOT NULL))::int
        + (EXISTS (SELECT 1 FROM escenario_pension x WHERE x.diagnostico_f1_id = d.id))::int
        + (EXISTS (SELECT 1 FROM situacion_patrimonial x WHERE x.diagnostico_f1_id = d.id))::int
        + (COALESCE(btrim(d.justificacion_estrategia), '') <> ''
            AND EXISTS (SELECT 1 FROM diagnostico_estrategias_recomendadas x WHERE x.diagnostico_id = d.id))::int
        + (EXISTS (SELECT 1 FROM plan_accion x WHERE x.diagnostico_id = d.id))::int AS completas,
        d.asesor_id
      FROM diagnostico_especializado d WHERE d.cliente_id = ${clienteId}::uuid`);
    return filas[0] ?? null;
  }

  // Con 0 secciones no se toca la etapa. Solo se mueve una etapa «Por iniciar» (pasa a «En proceso asesor» y deja su fila en la
  // bitácora, a nombre del asesor) o ya «En proceso asesor» (solo cambia el avance): Finalizado, Cancelado, Bloqueado, Detenido y
  // las demás no se tocan. Finalizar la etapa sigue siendo una decisión del asesor en la pantalla de etapas. La fila de la etapa se
  // bloquea (el mismo bloqueo que usa el cambio de estatus) para no pisar un cambio simultáneo del asesor.
  async actualizar(clienteId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const conteo = await this.contarSecciones(tx, clienteId);
      if (!conteo || conteo.completas < 1) return;
      const bloqueada = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT et.id FROM etapas_tramite et JOIN etapas_proceso p ON p.id = et.etapa_id
         WHERE et.cliente_id = ${clienteId}::uuid AND p.numero_paso = 1 FOR UPDATE OF et`);
      if (bloqueada.length === 0) return;
      const etapa = await tx.etapas_tramite.findUniqueOrThrow({ where: { id: bloqueada[0].id }, select: { id: true, estatus_id: true, avance_porcentaje: true, estatus_tramite: { select: { nombre: true } } } });
      const nombre = etapa.estatus_tramite.nombre;
      if (nombre !== 'Por iniciar' && nombre !== 'En proceso asesor') return;
      const avance = calcularAvance({ estatusNuevo: 'En proceso asesor', avancePrevio: etapa.avance_porcentaje, avanceSolicitado: avanceDeSecciones(conteo.completas) });
      if (nombre === 'En proceso asesor') {
        if (etapa.avance_porcentaje !== avance) await tx.etapas_tramite.update({ where: { id: etapa.id }, data: { avance_porcentaje: avance, actualizado_el: new Date() } });
        return;
      }
      const enProceso = await tx.estatus_tramite.findFirstOrThrow({ where: { nombre: 'En proceso asesor' }, select: { id: true } });
      await tx.etapas_tramite.update({ where: { id: etapa.id }, data: { estatus_id: enProceso.id, avance_porcentaje: avance, actualizado_el: new Date() } });
      await tx.etapas_tramite_historial.create({
        data: { etapa_tramite_id: etapa.id, estatus_anterior_id: etapa.estatus_id, estatus_nuevo_id: enProceso.id, motivo_rechazo: null, cambiado_por: conteo.asesor_id, fecha_cambio: new Date() },
      });
    });
  }
}
