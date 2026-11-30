import { ApiProperty } from '@nestjs/swagger';
import { categoria_tramite } from '../../../generated/prisma/client';

// Una etapa del cliente. fecha_compromiso y fecha_completada son AAAA-MM-DD (texto); las marcas de tiempo, ISO 8601.
export class EtapaTramiteRespuesta {
  @ApiProperty() id: string;
  @ApiProperty() cliente_id: string;
  @ApiProperty({ description: 'etapas_proceso.id (no es el número de paso).' }) etapa_id: number;
  @ApiProperty({ description: 'estatus_tramite.id.' }) estatus_id: number;
  @ApiProperty() avance_porcentaje: number;
  @ApiProperty({ type: String, nullable: true }) accion_a_realizar: string | null;
  @ApiProperty({ type: String, nullable: true, example: '2026-11-12' }) fecha_compromiso: string | null;
  @ApiProperty({ type: String, nullable: true, example: '2026-11-12' }) fecha_completada: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) reactivado_en: Date | null;
  @ApiProperty({ type: String, format: 'date-time' }) creado_el: Date;
  @ApiProperty({ type: String, format: 'date-time' }) actualizado_el: Date;
  @ApiProperty({ type: String, nullable: true }) motivo_rechazo: string | null;
}

// Una etapa del cliente con los datos del catálogo (número de paso y nombre) para mostrarla completa.
export class EtapaDelClienteRespuesta extends EtapaTramiteRespuesta {
  @ApiProperty({ minimum: 0, maximum: 15 }) numero_paso: number;
  @ApiProperty() nombre: string;
}

// Las etapas del cliente (0 a 15) y su avance global (promedio de las que no son "No aplica").
export class EtapasClienteRespuesta {
  @ApiProperty() avance_global: number;
  @ApiProperty({ type: [EtapaDelClienteRespuesta] }) etapas: EtapaDelClienteRespuesta[];
}

export class HistorialEtapaRespuesta {
  @ApiProperty() id: string;
  @ApiProperty() etapa_tramite_id: string;
  @ApiProperty({ type: Number, nullable: true }) estatus_anterior_id: number | null;
  @ApiProperty() estatus_nuevo_id: number;
  @ApiProperty({ type: String, nullable: true }) motivo_rechazo: string | null;
  @ApiProperty() cambiado_por: string;
  @ApiProperty({ type: String, format: 'date-time' }) fecha_cambio: Date;
}

export class EstatusTramiteRespuesta {
  @ApiProperty() id: number;
  @ApiProperty() nombre: string;
  @ApiProperty({ type: String, nullable: true }) descripcion: string | null;
  @ApiProperty({ enum: categoria_tramite, enumName: 'categoria_tramite' }) categoria: categoria_tramite;
  @ApiProperty({ type: Number, nullable: true }) avance_porcentaje_fijo: number | null;
  @ApiProperty() avance_editable: boolean;
  @ApiProperty({ type: Number, nullable: true }) avance_min: number | null;
  @ApiProperty({ type: Number, nullable: true }) avance_max: number | null;
}
