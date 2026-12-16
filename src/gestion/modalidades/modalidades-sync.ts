import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { CAMPOS, modalidadDeEtapa, seleccionActual, validarSeleccion } from './modalidades.rules';
import type { Modalidad } from './modalidades.rules';

export type SyncOutcome =
  | { status: 'ignored_not_modalidad_etapa' }
  | { status: 'skipped_por_iniciar' | 'skipped_no_aplica'; modalidad: Modalidad }
  | { status: 'skipped_no_diagnostico'; modalidad: Modalidad; clienteId: string }
  | { status: 'noop_already_assigned'; modalidad: Modalidad; aplicacionId: string }
  | { status: 'synced'; modalidad: Modalidad; aplicacionId: string; createdAplicacion: boolean; createdSeguimiento: boolean; tipoModalidad: string };

const ESTADOS_ACTIVADORES = new Set([
  'En proceso cliente',
  'En proceso asesor',
  'En proceso Instituto',
  'Finalizado',
  'Bloqueado',
  'Cancelado',
  'Detenido',
]);

export function debeActivarModalidad(nombreEstatus: string): boolean {
  return ESTADOS_ACTIVADORES.has(nombreEstatus);
}

export function modalidadPorPasoNombre(paso: number, nombre: string): Modalidad | null {
  return modalidadDeEtapa({ numero_paso: paso, nombre });
}

/**
 * Sincroniza la asignación de modalidad derivada de una etapa F5/F6/F7.
 * - Debe llamarse dentro de una transacción.
 * - Idempotente y segura ante concurrencia cuando el llamador serializa por cliente (este helper bloquea la fila cliente).
 * - NO desasigna ni borra nada. No toca etapas_tramite/avance/fechas/historial/docs.
 * - Si falta diagnostico_especializado para una NUEVA asignación, NO lanza: retorna skipped_no_diagnostico (para no bloquear PATCH).
 * - Si la modalidad ya está asignada, conserva asignación y solo repara seguimiento faltante (idempotente), incluso si el estatus es Por iniciar/No aplica.
 */
export async function sincronizarModalidadDesdeEtapaTx(
  tx: Prisma.TransactionClient,
  params: { clienteId: string; numeroPaso: number; nombreEtapa: string; nombreEstatus: string; usuarioId?: string | null; now?: Date },
): Promise<SyncOutcome> {
  const modalidad = modalidadPorPasoNombre(params.numeroPaso, params.nombreEtapa);
  if (!modalidad) return { status: 'ignored_not_modalidad_etapa' };

  // Lock cliente row to serialize per-client and avoid duplicate aplicaciones (no UNIQUE on cliente_id).
  await tx.$queryRaw`SELECT id FROM clientes WHERE id = ${params.clienteId}::uuid FOR UPDATE`;

  const apps = await tx.modalidades_aplicacion.findMany({
    where: { cliente_id: params.clienteId },
    include: { seguimientos: true },
    orderBy: { creado_el: 'asc' },
  });
  if (apps.length > 1) {
    throw new ConflictException('Aplicaciones de modalidades duplicadas; se requiere conciliación manual');
  }
  const original = apps[0] ?? null;

  // Si ya está asignada: conservar siempre. Reparar seguimiento faltante sin tocar otros datos.
  if (original && original[CAMPOS[modalidad].aplica]) {
    const tieneSeg = original.seguimientos.some((s) => s.modalidad === modalidad);
    if (!tieneSeg) {
      const now = params.now ?? new Date();
      const existing = await tx.modalidades_seguimiento.findUnique({
        where: { modalidad_aplicacion_id_modalidad: { modalidad_aplicacion_id: original.id, modalidad } },
        select: { modalidad_aplicacion_id: true },
      });
      if (!existing) {
        await tx.modalidades_seguimiento.create({
          data: {
            modalidad_aplicacion_id: original.id,
            modalidad,
            creado_por: params.usuarioId ?? null,
            actualizado_por: params.usuarioId ?? null,
            creado_el: now,
            actualizado_el: now,
          },
        });
      }
      return { status: 'synced', modalidad, aplicacionId: original.id, createdAplicacion: false, createdSeguimiento: true, tipoModalidad: String(original.tipo_modalidad ?? '') };
    }
    return { status: 'noop_already_assigned', modalidad, aplicacionId: original.id };
  }

  // No asignada: solo activar con estados permitidos; Por iniciar / No aplica no asignan.
  if (params.nombreEstatus === 'Por iniciar') return { status: 'skipped_por_iniciar', modalidad };
  if (params.nombreEstatus === 'No aplica') return { status: 'skipped_no_aplica', modalidad };
  if (!debeActivarModalidad(params.nombreEstatus)) return { status: 'skipped_por_iniciar', modalidad }; // defensive

  // Nueva asignación requiere diagnóstico (FK NOT NULL en esquema actual). No lanzar para no bloquear PATCH.
  const diagnostico = await tx.diagnostico_especializado.findUnique({
    where: { cliente_id: params.clienteId },
    select: { id: true },
  });
  if (!diagnostico) {
    return { status: 'skipped_no_diagnostico', modalidad, clienteId: params.clienteId };
  }

  const actuales = original ? seleccionActual(original) : [];
  const nuevaSeleccion = [...actuales, modalidad];
  // validarSeleccion rechaza M40R sola, M10+M40 y triples.
  const tipo = validarSeleccion(nuevaSeleccion);
  const set = new Set(nuevaSeleccion);
  if (set.has('modalidad_10') && set.has('modalidad_40')) {
    throw new BadRequestException('Combinación de modalidades no permitida (M10 + M40)');
  }

  const now = params.now ?? new Date();
  let aplicacionId: string;
  let createdAplicacion = false;
  if (!original) {
    const created = await tx.modalidades_aplicacion.create({
      data: {
        cliente_id: params.clienteId,
        diagnostico_id: diagnostico.id,
        tipo_modalidad: tipo as any,
        [CAMPOS[modalidad].aplica]: true,
      },
      select: { id: true },
    });
    aplicacionId = created.id;
    createdAplicacion = true;
  } else {
    await tx.modalidades_aplicacion.update({
      where: { id: original.id },
      data: {
        tipo_modalidad: tipo as any,
        actualizado_el: now,
        [CAMPOS[modalidad].aplica]: true,
      },
    });
    aplicacionId = original.id;
  }

  const existingSeg = original?.seguimientos.find((s) => s.modalidad === modalidad);
  let createdSeguimiento = false;
  if (!existingSeg) {
    const existing = await tx.modalidades_seguimiento.findUnique({
      where: { modalidad_aplicacion_id_modalidad: { modalidad_aplicacion_id: aplicacionId, modalidad } },
      select: { modalidad_aplicacion_id: true },
    });
    if (!existing) {
      await tx.modalidades_seguimiento.create({
        data: {
          modalidad_aplicacion_id: aplicacionId,
          modalidad,
          creado_por: params.usuarioId ?? null,
          actualizado_por: params.usuarioId ?? null,
          creado_el: now,
          actualizado_el: now,
        },
      });
      createdSeguimiento = true;
    }
  }

  return { status: 'synced', modalidad, aplicacionId, createdAplicacion, createdSeguimiento, tipoModalidad: tipo };
}
