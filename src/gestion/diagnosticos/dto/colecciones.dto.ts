import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { estatus_inconsistencia, estatus_plan_accion } from '../../../generated/prisma/enums';

// PostgreSQL no guarda el carácter NUL en un texto: se rechaza con 400 en vez de dejar que llegue como un 500.
const SIN_NUL = new RegExp(`^[^${String.fromCharCode(0)}]*$`);
const SIN_NUL_MENSAJE = { message: 'El texto contiene caracteres no válidos.' };
// Texto opcional (puede ir null para borrarlo).
const textoOpcional = () => applyDecorators(IsOptional(), IsString(), Matches(SIN_NUL, SIN_NUL_MENSAJE));
// Texto obligatorio al crear; al editar, si viene, no puede ir vacío ni null (la columna es parte del renglón).
const textoRequerido = (max: number) => applyDecorators(IsString(), IsNotEmpty(), MaxLength(max), Matches(SIN_NUL, SIN_NUL_MENSAJE));
const textoSiViene = (max: number) => applyDecorators(ValidateIf((_o, v) => v !== undefined), IsString(), IsNotEmpty(), MaxLength(max), Matches(SIN_NUL, SIN_NUL_MENSAJE));
const dinero = (maximo: number) => applyDecorators(IsOptional(), IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }), Min(0), Max(maximo));
const entero = (maximo: number) => applyDecorators(IsOptional(), IsInt(), Min(0), Max(maximo));

export const CAMPOS_DINERO_ESCENARIO = [
  'salario_promedio_proyectado', 'inversion_total_estimada', 'pension_mensual_estimada', 'incremento_mensual', 'meses_recuperacion_inversion',
  'beneficio_a_5_anios', 'beneficio_a_10_anios', 'beneficio_a_15_anios', 'salario_modalidad_40', 'costo_mensual_estimado',
] as const;

// Escenario de pensión (secciones 10 y 11). nombre_escenario y orden (1 a 3, sin repetirse) lo identifican; el resto es opcional para
// guardar por pasos. En PATCH lo omitido no se toca y null borra (salvo nombre y orden, que no pueden quedar vacíos).
export class CrearEscenarioDto {
  @textoRequerido(200) nombre_escenario: string;
  @IsInt() @Min(1) @Max(3) orden: number;
  @entero(2147483647) semanas_proyectadas?: number | null;
  @dinero(99999999.99) salario_promedio_proyectado?: number | null; // NUMERIC(10, 2)
  @dinero(9999999999.99) inversion_total_estimada?: number | null; // NUMERIC(12, 2)
  @dinero(9999999999.99) pension_mensual_estimada?: number | null;
  @dinero(9999999999.99) incremento_mensual?: number | null;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 1, allowNaN: false, allowInfinity: false }) @Min(0) @Max(99999.9) meses_recuperacion_inversion?: number | null; // NUMERIC(6, 1)
  @dinero(9999999999.99) beneficio_a_5_anios?: number | null;
  @dinero(9999999999.99) beneficio_a_10_anios?: number | null;
  @dinero(9999999999.99) beneficio_a_15_anios?: number | null;
  @dinero(99999999.99) salario_modalidad_40?: number | null;
  @entero(32767) meses_modalidad_10?: number | null;
  @entero(32767) meses_modalidad_40?: number | null;
  @dinero(9999999999.99) costo_mensual_estimado?: number | null;
}
export class ActualizarEscenarioDto {
  @textoSiViene(200) nombre_escenario?: string;
  @ValidateIf((_o, v) => v !== undefined) @IsInt() @Min(1) @Max(3) orden?: number;
  @entero(2147483647) semanas_proyectadas?: number | null;
  @dinero(99999999.99) salario_promedio_proyectado?: number | null;
  @dinero(9999999999.99) inversion_total_estimada?: number | null;
  @dinero(9999999999.99) pension_mensual_estimada?: number | null;
  @dinero(9999999999.99) incremento_mensual?: number | null;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 1, allowNaN: false, allowInfinity: false }) @Min(0) @Max(99999.9) meses_recuperacion_inversion?: number | null;
  @dinero(9999999999.99) beneficio_a_5_anios?: number | null;
  @dinero(9999999999.99) beneficio_a_10_anios?: number | null;
  @dinero(9999999999.99) beneficio_a_15_anios?: number | null;
  @dinero(99999999.99) salario_modalidad_40?: number | null;
  @entero(32767) meses_modalidad_10?: number | null;
  @entero(32767) meses_modalidad_40?: number | null;
  @dinero(9999999999.99) costo_mensual_estimado?: number | null;
}

// Fila de «Detalle de periodos a revisar» (sección 4). Cuelga del cliente. Se crea con los cinco textos y las semanas esperadas.
export class CrearPeriodoDto {
  @textoRequerido(500) nombre_patron: string;
  @textoRequerido(500) periodo_reclamado: string;
  @IsInt() @Min(0) @Max(2147483647) semanas_esperadas: number;
  @IsOptional() @IsInt() @Min(0) @Max(2147483647) semanas_reconocidas?: number;
  @textoRequerido(2000) evidencia_disponible: string;
  @textoRequerido(2000) accion_sugerida: string;
  @ApiPropertyOptional({ enum: estatus_inconsistencia }) @IsOptional() @IsEnum(estatus_inconsistencia) estatus?: estatus_inconsistencia;
}
export class ActualizarPeriodoDto {
  @textoSiViene(500) nombre_patron?: string;
  @textoSiViene(500) periodo_reclamado?: string;
  @ValidateIf((_o, v) => v !== undefined) @IsInt() @Min(0) @Max(2147483647) semanas_esperadas?: number;
  @ValidateIf((_o, v) => v !== undefined) @IsInt() @Min(0) @Max(2147483647) semanas_reconocidas?: number;
  @textoSiViene(2000) evidencia_disponible?: string;
  @textoSiViene(2000) accion_sugerida?: string;
  @ApiPropertyOptional({ enum: estatus_inconsistencia }) @ValidateIf((_o, v) => v !== undefined) @IsEnum(estatus_inconsistencia) estatus?: estatus_inconsistencia;
}

// Fila del plan de acción (sección 13). El estatus por omisión es pendiente.
export class CrearPlanDto {
  @textoRequerido(2000) accion: string;
  @IsOptional() @IsDateString({ strict: true }) fecha_objetivo?: string | null;
  @ApiPropertyOptional({ enum: estatus_plan_accion }) @IsOptional() @IsEnum(estatus_plan_accion) estatus?: estatus_plan_accion;
  @textoOpcional() observaciones?: string | null;
}
export class ActualizarPlanDto {
  @textoSiViene(2000) accion?: string;
  @IsOptional() @IsDateString({ strict: true }) fecha_objetivo?: string | null;
  @ApiPropertyOptional({ enum: estatus_plan_accion }) @ValidateIf((_o, v) => v !== undefined) @IsEnum(estatus_plan_accion) estatus?: estatus_plan_accion;
  @textoOpcional() observaciones?: string | null;
}

export class EscenarioRespuesta {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) diagnostico_f1_id: string;
  @ApiProperty() nombre_escenario: string;
  @ApiProperty({ type: Number, nullable: true }) orden: number | null;
  // Además salen las columnas de escenario_pension (ver CrearEscenarioDto), con los importes como número.
  [campo: string]: unknown;
}
export class PeriodoRespuesta {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) cliente_id: string;
  @ApiProperty({ type: String, nullable: true }) nombre_patron: string | null;
  @ApiProperty({ type: String, nullable: true }) periodo_reclamado: string | null;
  @ApiProperty({ type: Number, nullable: true }) semanas_esperadas: number | null;
  @ApiProperty({ type: Number, nullable: true }) semanas_reconocidas: number | null;
  @ApiProperty({ type: String, nullable: true }) evidencia_disponible: string | null;
  @ApiProperty({ type: String, nullable: true }) accion_sugerida: string | null;
  @ApiProperty({ enum: estatus_inconsistencia }) estatus: estatus_inconsistencia;
}
export class PlanRespuesta {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) diagnostico_id: string;
  @ApiProperty() accion: string;
  @ApiProperty({ type: String, nullable: true, description: 'AAAA-MM-DD' }) fecha_objetivo: string | null;
  @ApiProperty({ enum: estatus_plan_accion, nullable: true }) estatus: estatus_plan_accion | null;
  @ApiProperty({ type: String, nullable: true }) observaciones: string | null;
}
