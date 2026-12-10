import { ApiProperty } from '@nestjs/swagger';
import type { PeriodoReporte } from './periodos';

// Reporte operativo por periodo. Cubre solo las etapas 0 a 4 (F0 a F4). Son clases para que Swagger documente la respuesta.

export class FilaCartera {
  @ApiProperty() numero_paso!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty() total!: number;
  // Una clave por cada estatus (en el orden de `cartera.estatus`), aunque valga 0.
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } }) por_estatus!: Record<string, number>;
}
export class Cartera {
  @ApiProperty({ type: [String] }) estatus!: string[];
  @ApiProperty({ type: [FilaCartera] }) etapas!: FilaCartera[];
}
export class EtapaFinalizada {
  @ApiProperty() cliente!: string;
  @ApiProperty() numero_paso!: number;
  @ApiProperty() etapa!: string;
  @ApiProperty() fecha_completada!: string;
}
export class Finalizados {
  @ApiProperty() total!: number;
  // Las 10 más recientes.
  @ApiProperty({ type: [EtapaFinalizada] }) lista!: EtapaFinalizada[];
}
export class EtapaPorVencer {
  @ApiProperty() cliente!: string;
  @ApiProperty() numero_paso!: number;
  @ApiProperty() etapa!: string;
  @ApiProperty() fecha_compromiso!: string;
  @ApiProperty({ enum: ['vencido', 'por_vencer'] }) situacion!: 'vencido' | 'por_vencer';
}
export class Vencimientos {
  @ApiProperty() vencidos!: number;
  @ApiProperty() por_vencer!: number;
  // Las 10 más atrasadas o más próximas.
  @ApiProperty({ type: [EtapaPorVencer] }) lista!: EtapaPorVencer[];
}
export class ClientesPorRegimen {
  @ApiProperty() regimen!: string;
  @ApiProperty() total!: number;
}
export class ClientesNuevos {
  @ApiProperty() total!: number;
  @ApiProperty({ type: [ClientesPorRegimen] }) por_regimen!: ClientesPorRegimen[];
}
export class MotivoRechazo {
  @ApiProperty() motivo!: string;
  @ApiProperty() total!: number;
}
export class Rechazo {
  // Fracción de 0 a 1 redondeada a 4 decimales: bloqueos con motivo entre etapas con algún cambio de estatus en el periodo.
  @ApiProperty() tasa!: number;
  @ApiProperty() bloqueos!: number;
  @ApiProperty() etapas_con_cambios!: number;
  // Los 5 motivos más frecuentes.
  @ApiProperty({ type: [MotivoRechazo] }) motivos!: MotivoRechazo[];
}
export class CambioDeEstatus {
  @ApiProperty() cliente!: string;
  @ApiProperty() numero_paso!: number;
  @ApiProperty() etapa!: string;
  // Nulo en el primer registro de la etapa.
  @ApiProperty({ type: String, nullable: true }) estatus_anterior!: string | null;
  @ApiProperty() estatus_nuevo!: string;
  @ApiProperty() fecha!: string;
  // "Sin asesor" cuando el cliente no tiene asesor asignado.
  @ApiProperty() asesor!: string;
}
export class Trazabilidad {
  // Cuenta todos los cambios del periodo aunque la lista traiga solo los 20 más recientes.
  @ApiProperty() total!: number;
  @ApiProperty({ type: [CambioDeEstatus] }) lista!: CambioDeEstatus[];
}
export class AvanceDeAsesor {
  // Nulo en la fila "Sin asesor" (clientes sin asesor asignado), que va al final.
  @ApiProperty({ type: String, nullable: true }) asesor_id!: string | null;
  @ApiProperty() asesor!: string;
  @ApiProperty() clientes!: number;
  // Promedio de avance de sus etapas 0 a 4 (sin "No aplica"), redondeado a 1 decimal; 0 si no tiene etapas.
  @ApiProperty() avance_promedio!: number;
}
export class ReporteOperativo {
  @ApiProperty({ enum: ['semanal', 'mensual', 'trimestral'] }) periodo!: PeriodoReporte;
  @ApiProperty() desde!: string;
  @ApiProperty() hasta!: string;
  // Fecha de hoy en Cancún (referencia de vencidos y por vencer).
  @ApiProperty() hoy!: string;
  // El administrador se serializa como 'supervisor' (contrato del frontend de Isaac).
  @ApiProperty({ enum: ['asesor', 'supervisor'] }) alcance!: 'asesor' | 'supervisor';
  @ApiProperty({ type: Cartera }) cartera!: Cartera;
  @ApiProperty({ type: Finalizados }) finalizados!: Finalizados;
  @ApiProperty({ type: Vencimientos }) vencimientos!: Vencimientos;
  @ApiProperty({ type: Rechazo }) rechazo!: Rechazo;
  @ApiProperty({ type: ClientesNuevos }) clientes_nuevos!: ClientesNuevos;
  @ApiProperty({ type: Trazabilidad }) trazabilidad!: Trazabilidad;
  // Solo para el administrador (supervisor); el asesor no recibe la clave.
  @ApiProperty({ type: [AvanceDeAsesor], required: false }) por_asesor?: AvanceDeAsesor[];
}
