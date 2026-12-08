import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsDateString, IsEnum, IsInt, IsNumber, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { aplicabilidad_recuperacion, evaluacion_retroactivo, validacion_estado } from '../../../generated/prisma/enums';

// PostgreSQL no guarda el carácter NUL en un texto: se rechaza con 400 en vez de dejar que llegue como un 500.
const SIN_NUL = new RegExp(`^[^${String.fromCharCode(0)}]*$`);
const texto = () => applyDecorators(IsOptional(), IsString(), Matches(SIN_NUL, { message: 'El texto contiene caracteres no válidos.' }));
const dinero = (maximo: number) => applyDecorators(IsOptional(), IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }), Min(0), Max(maximo));

export const CAMPOS_FECHA_RETROACTIVO = ['fecha_propuesta_inicio_m40', 'fecha_solicitud'] as const;
export const CAMPOS_DINERO_RETROACTIVO = ['salario_diario_propuesto', 'cuotas_estimadas', 'recargos_actualizaciones_estimadas', 'total_estimado_pagar'] as const;

// Análisis de recuperación de semanas (F4 del F1, sección 5): PUT idempotente, 1:1 con el diagnóstico. `aplica` es obligatorio.
// No recibe semanas_imss_reconocidas: actualizar clientes.semanas_imss_reconocidas (regla D3) espera el aviso a Gael, así que
// enviarlo da 400.
export class GuardarRecuperacionSemanasDto {
  @ApiProperty({ enum: aplicabilidad_recuperacion }) @IsEnum(aplicabilidad_recuperacion) aplica: aplicabilidad_recuperacion;
  @texto() observaciones?: string | null;
}

// Modalidad 40 con pago retroactivo (sección 9): PUT que crea o reemplaza el análisis; todo es opcional y lo no enviado queda vacío.
export class GuardarRetroactivoDto {
  @IsOptional() @IsDateString({ strict: true }) fecha_propuesta_inicio_m40?: string | null;
  @IsOptional() @IsDateString({ strict: true }) fecha_solicitud?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(32767) meses_retroactivos_estimados?: number | null;
  @dinero(99999999.99) salario_diario_propuesto?: number | null; // NUMERIC(10, 2)
  @dinero(9999999999.99) cuotas_estimadas?: number | null; // NUMERIC(12, 2)
  @dinero(9999999999.99) recargos_actualizaciones_estimadas?: number | null;
  @dinero(9999999999.99) total_estimado_pagar?: number | null;
  @IsOptional() @IsBoolean() baja_por_mora_previa?: boolean | null;
  @IsOptional() @IsEnum(validacion_estado) dentro_de_plazo_reingreso?: validacion_estado | null;
  @IsOptional() @IsEnum(evaluacion_retroactivo) conclusion_retroactivo?: evaluacion_retroactivo | null;
  @texto() comentarios?: string | null;
}

export class RecuperacionSemanasRespuesta {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) diagnostico_id: string;
  @ApiProperty({ enum: aplicabilidad_recuperacion, nullable: true }) aplica: aplicabilidad_recuperacion | null;
  @ApiProperty({ type: String, nullable: true }) observaciones: string | null;
}

export class RetroactivoRespuesta {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) diagnostico_id: string;
  // Además salen las columnas de analisis_modalidad40_retroactivo (ver GuardarRetroactivoDto): las fechas como AAAA-MM-DD y los
  // importes como número.
  [campo: string]: unknown;
}
