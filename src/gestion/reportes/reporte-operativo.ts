import { ApiProperty } from '@nestjs/swagger';
import type { PeriodoReporte } from './periodos';

// Reporte operativo por periodo. Cubre solo las etapas 0 a 4 (F0 a F4). Son clases para que Swagger documente la respuesta.
// Esta entrega incluye cartera, finalizados, vencimientos y clientes nuevos; rechazo, trazabilidad y por_asesor llegan después.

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
  @ApiProperty({ type: ClientesNuevos }) clientes_nuevos!: ClientesNuevos;
}
