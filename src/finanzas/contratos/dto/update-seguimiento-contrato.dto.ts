import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class UpdateSeguimientoContratoDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') solicitud_id: string;
  @ApiProperty() @Matches(/^[a-f0-9]{64}$/) version: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(1000) motivo: string;
  @ApiPropertyOptional({ nullable: true, format: 'date' })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_alta?: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date' })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_baja?: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date' })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_reingreso?: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date' })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_alta_reingreso?: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date' })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_baja_reingreso?: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date' })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_solicitud_recursos?: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date' })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_reflejo_recursos?: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date' })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_cobro_cliente?: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date' })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_inicio_tramite?: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date' })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_tramite_pago?: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date' })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_inicio?: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date' })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_fin?: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date' })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_solicitud?: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date' })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_inicio_retroactivo?: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'date' })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_fin_retroactivo?: string | null;
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'Importe de inscripción acordado; no registra un pago ni crea obligación.',
  })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @Matches(/^\d{1,10}(?:\.\d{1,2})?$/)
  monto_pago_inscripcion?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @Matches(/^\d{1,10}(?:\.\d{1,2})?$/)
  monto_cobro_esperado?: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @Matches(/^\d{1,10}(?:\.\d{1,2})?$/)
  monto_estimado?: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @Matches(/^\d{1,10}(?:\.\d{1,2})?$/)
  monto_confirmado?: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @Matches(/^\d{1,3}(?:\.\d{1,2})?$/)
  porcentaje_cobro?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsInt()
  @Min(1)
  @Max(32767)
  proveedor_id?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsInt()
  @Min(1)
  @Max(32767)
  modalidad_apd_id?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsInt()
  @Min(0)
  @Max(32767)
  meses_retroactivos?: number | null;
  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsString()
  @MaxLength(4000)
  observaciones?: string | null;
}

export class CreateProveedorApdDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(100) nombre: string;
  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsString()
  @MaxLength(4000)
  descripcion?: string | null;
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsBoolean()
  activo?: boolean;
}
export class UpdateProveedorApdDto {
  @ApiProperty() @Matches(/^[a-f0-9]{64}$/) version: string;
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  nombre?: string;
  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsString()
  @MaxLength(4000)
  descripcion?: string | null;
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsBoolean()
  activo?: boolean;
}
