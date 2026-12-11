import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { ContractActor, requireContractRole } from './contract-followup';
import { ContractCorrectionAudit } from './contract-correction-audit';
import { ContractStateAudit } from './contract-state-audit';

const labels: Record<string, string> = {
  fecha_contrato: 'Fecha contractual',
  monto_mensual: 'Monto mensual',
  salario_diario: 'Salario diario',
  periodo_contrato: 'Período contratado',
  cantidad_meses: 'Meses contratados',
  fecha_termino_estimada: 'Fecha estimada de término',
  plazo_indefinido: 'Plazo indefinido',
  tipo_venta_id: 'Tipo de venta',
  proveedor_id: 'Proveedor APD',
  modalidad_apd_id: 'Modalidad APD',
  observaciones: 'Observaciones',
  fecha_alta: 'Fecha de alta',
  fecha_baja: 'Fecha de baja',
  fecha_reingreso: 'Reingreso',
  fecha_alta_reingreso: 'Alta de reingreso',
  fecha_baja_reingreso: 'Baja de reingreso',
  fecha_solicitud_recursos: 'Solicitud de recursos',
  fecha_reflejo_recursos: 'Reflejo de recursos',
  fecha_cobro_cliente: 'Cobro al cliente',
  porcentaje_cobro: 'Porcentaje acordado',
  monto_cobro_esperado: 'Cobro estimado',
  monto_pago_inscripcion: 'Inscripción esperada',
  fecha_inicio_tramite: 'Inicio del trámite',
  fecha_tramite_pago: 'Fecha operativa del trámite',
  fecha_inicio: 'Inicio operativo',
  fecha_fin: 'Fin operativo',
  fecha_solicitud: 'Fecha de solicitud',
  fecha_inicio_retroactivo: 'Inicio retroactivo',
  fecha_fin_retroactivo: 'Fin retroactivo',
  meses_retroactivos: 'Meses retroactivos',
  monto_estimado: 'Monto estimado',
  monto_confirmado: 'Monto confirmado',
  monto_total_pactado: 'Monto pactado histórico',
};
const person = {
  nombre: true,
  apellido_paterno: true,
  apellido_materno: true,
} as const;
function scalar(value: unknown): string | number | boolean | null {
  return typeof value === 'string'
    ? value.slice(0, 4000)
    : typeof value === 'boolean' ||
        (typeof value === 'number' && Number.isFinite(value))
      ? value
      : null;
}
/** Contract audit only: never merges payment validation or Gestión histories. */
export class ContractHistory {
  constructor(private readonly db: PrismaService) {}
  async get(id: string, user: ContractActor) {
    requireContractRole(user);
    const advisor = user.roles.nombre === 'asesor';
    const authorized = await this.db.contratos.findFirst({
      where: { id, ...(advisor ? { asesor_id: user.id } : {}) },
      select: { id: true },
    });
    if (!authorized) throw new NotFoundException('Contrato no encontrado');
    const ready = await Promise.all([
      new ContractCorrectionAudit(this.db).available(),
      new ContractStateAudit(this.db).available(),
    ]);
    if (!ready.every(Boolean))
      throw new ServiceUnavailableException(
        'El historial contractual no está disponible en este entorno.',
      );
    const [states, corrections] = await Promise.all([
      this.db.historial_estados_contrato.findMany({
        where: { contrato_id: id },
        select: {
          id: true,
          fecha_cambio: true,
          motivo: true,
          estado_anterior: { select: { nombre: true } },
          estado_nuevo: { select: { nombre: true } },
          ...(!advisor ? { usuarios: { select: person } } : {}),
        },
        orderBy: [{ fecha_cambio: 'desc' }, { id: 'desc' }],
      }),
      this.db.historial_correcciones_contrato.findMany({
        where: { contrato_id: id },
        select: {
          id: true,
          fecha_cambio: true,
          cambios: true,
          motivo: true,
          ...(!advisor ? { usuarios: { select: person } } : {}),
        },
        orderBy: [{ fecha_cambio: 'desc' }, { id: 'desc' }],
      }),
    ]);
    const responsible = (row: { usuarios?: unknown }) => {
      if (advisor) return 'Administración';
      const actor = row.usuarios as Record<string, unknown> | undefined;
      return (
        [actor?.nombre, actor?.apellido_paterno, actor?.apellido_materno]
          .filter((v) => typeof v === 'string' && v)
          .join(' ') || 'No registrado'
      );
    };
    const data = [
      ...states.map((row) => ({
        id: row.id,
        fecha: row.fecha_cambio,
        tipo: 'Cambio de estado',
        responsable: responsible(row),
        motivo: advisor ? null : row.motivo,
        estado_anterior: row.estado_anterior.nombre,
        estado_nuevo: row.estado_nuevo.nombre,
        cambios: [],
      })),
      ...corrections.map((row) => {
        const changes =
          row.cambios &&
          typeof row.cambios === 'object' &&
          !Array.isArray(row.cambios)
            ? (row.cambios as Record<string, unknown>)
            : {};
        return {
          id: row.id,
          fecha: row.fecha_cambio,
          tipo: Object.keys(changes).some((k) =>
            /^seguimiento_(apd|m10|m40|m40_retroactiva)\./.test(k),
          )
            ? 'Actualización de seguimiento'
            : 'Corrección de condiciones',
          responsable: responsible(row),
          motivo: advisor ? null : row.motivo,
          estado_anterior: null,
          estado_nuevo: null,
          cambios: Object.entries(changes).flatMap(([key, raw]) => {
            const field = key.split('.').at(-1)!;
            if (
              !labels[field] ||
              !raw ||
              typeof raw !== 'object' ||
              Array.isArray(raw)
            )
              return [];
            const values = raw as Record<string, unknown>;
            const reveal = !advisor && !field.endsWith('_id');
            return [
              {
                campo: labels[field],
                ...(reveal
                  ? {
                      anterior: scalar(values.anterior),
                      nuevo: scalar(values.nuevo),
                    }
                  : {}),
              },
            ];
          }),
        };
      }),
    ];
    data.sort(
      (a, b) =>
        b.fecha.getTime() - a.fecha.getTime() || b.id.localeCompare(a.id),
    );
    return { data };
  }
}
