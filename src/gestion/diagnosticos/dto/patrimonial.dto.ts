import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, IsString, Matches, Max, Min, ValidateNested } from 'class-validator';
import { estado_civil, estado_salud } from '../../../generated/prisma/enums';

// PostgreSQL no guarda el carácter NUL en un texto: se rechaza con 400 en vez de dejar que llegue como un 500.
const SIN_NUL = new RegExp(`^[^${String.fromCharCode(0)}]*$`);
const texto = () => applyDecorators(IsOptional(), IsString(), Matches(SIN_NUL, { message: 'El texto contiene caracteres no válidos.' }));
const dinero = () => applyDecorators(IsOptional(), IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }), Min(0), Max(9999999999.99)); // NUMERIC(12, 2)

export const CAMPOS_PATRIMONIAL = [
  'saldo_cuenta_individual',
  'aportaciones_voluntarias',
  'ahorros_inversiones_adicionales',
  'bienes_patrimoniales',
  'creditos_deudas_vigentes',
  'ingreso_mensual',
  'otras_fuentes_ingreso',
  'ingreso_conyuge',
  'seguros',
  'estado_salud',
  'padecimientos',
  'estado_civil',
  'edad_conyuge',
  'actividad_economica_conyuge',
] as const;
export const CAMPOS_DINERO_PATRIMONIAL = ['saldo_cuenta_individual', 'aportaciones_voluntarias', 'ahorros_inversiones_adicionales', 'ingreso_mensual', 'ingreso_conyuge'] as const;

// Situación patrimonial y de ahorro para el retiro (sección 11). Todo es opcional: se guarda por pasos y el PUT reemplaza el
// registro (lo no enviado queda vacío).
export class GuardarPatrimonialDto {
  @dinero() saldo_cuenta_individual?: number | null;
  @dinero() aportaciones_voluntarias?: number | null;
  @dinero() ahorros_inversiones_adicionales?: number | null;
  @texto() bienes_patrimoniales?: string | null;
  @texto() creditos_deudas_vigentes?: string | null;
  @dinero() ingreso_mensual?: number | null;
  @texto() otras_fuentes_ingreso?: string | null;
  @dinero() ingreso_conyuge?: number | null;
  @texto() seguros?: string | null;
  @IsOptional() @IsEnum(estado_salud) estado_salud?: estado_salud | null;
  @texto() padecimientos?: string | null;
  @IsOptional() @IsEnum(estado_civil) estado_civil?: estado_civil | null;
  @IsOptional() @IsInt() @Min(0) @Max(120) edad_conyuge?: number | null;
  @texto() actividad_economica_conyuge?: string | null;
}

// Un hijo (una fila por hijo): el número de hijos es el número de filas.
export class HijoDto {
  @ApiProperty({ minimum: 0, maximum: 120 }) @IsInt() @Min(0) @Max(120) edad: number;
  @ApiProperty({ required: false, default: false }) @IsOptional() @IsBoolean() tiene_discapacidad?: boolean;
}

// Cuerpo del PUT de hijos: la lista COMPLETA (lo que no venga se borra; [] la deja vacía).
export class ReemplazarHijosDto {
  @ApiProperty({ type: [HijoDto], maxItems: 100 })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => HijoDto)
  items: HijoDto[];
}

export class PatrimonialRespuesta {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) diagnostico_f1_id: string;
  // Además salen las columnas de situacion_patrimonial (ver GuardarPatrimonialDto), con los importes como número.
  [campo: string]: unknown;
}

export class HijoRespuesta {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) situacion_patrimonial_id: string;
  @ApiProperty({ type: Number, nullable: true }) edad: number | null;
  @ApiProperty({ type: Boolean, nullable: true }) tiene_discapacidad: boolean | null;
}
