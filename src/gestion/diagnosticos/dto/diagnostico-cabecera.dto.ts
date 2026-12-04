import { applyDecorators } from '@nestjs/common';
import { ApiProperty, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsDateString, IsEnum, IsInt, IsNumber, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { conveniencia_pension, evaluacion_modalidad, si_no_parcial, tipo_pension, validacion_estado } from '../../../generated/prisma/enums';

const MAX_ENTERO = 2147483647;
const MAX_DINERO = 99999999.99; // NUMERIC(10, 2)

// PostgreSQL no guarda el carácter NUL en un texto: se rechaza con 400 en vez de dejar que llegue como un 500.
const SIN_NUL = new RegExp(`^[^${String.fromCharCode(0)}]*$`);
const texto = () => applyDecorators(IsOptional(), IsString(), Matches(SIN_NUL, { message: 'El texto contiene caracteres no válidos.' }));
// Fecha calendario real (AAAA-MM-DD, con hora opcional): 2026-02-30 se rechaza.
const fecha = () => applyDecorators(IsOptional(), IsDateString({ strict: true }));
const dinero = () => applyDecorators(IsOptional(), IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }), Min(0), Max(MAX_DINERO));
const entero = (maximo = MAX_ENTERO) => applyDecorators(IsOptional(), IsInt(), Min(0), Max(maximo));

// Columnas DATE de la cabecera y columnas NUMERIC(10, 2): la lectura las devuelve como texto (AAAA-MM-DD) y como número, como el
// backend de Isaac.
export const CAMPOS_FECHA = ['fecha_analisis', 'fecha_primera_cotizacion', 'fecha_ultima_baja', 'fecha_vencimiento_conservacion'] as const;
export const CAMPOS_DINERO = ['ultimo_salario_cotizado', 'ingreso_mensual_aproximado', 'salario_propuesto_m40'] as const;

// Cabecera del F1. El asistente del frontend la guarda por pasos, así que TODOS los campos son opcionales (y se pueden borrar con
// null); que el formato esté completo se valida al descargar el PDF. asesor_id no se recibe: es el asesor del cliente.
export class CrearDiagnosticoDto {
  @fecha() fecha_analisis?: string | null;
  @fecha() fecha_primera_cotizacion?: string | null;
  @IsOptional() @IsBoolean() cotizo_antes_julio_1997?: boolean | null;
  @IsOptional() @IsEnum(tipo_pension) tipo_pension_probable?: tipo_pension | null;
  @entero(120) edad_objetivo_pension?: number | null;
  @texto() comentarios_cliente?: string | null;
  @texto() observaciones_regimen?: string | null;
  @fecha() fecha_ultima_baja?: string | null;
  @dinero() ultimo_salario_cotizado?: number | null;
  @fecha() fecha_vencimiento_conservacion?: string | null;
  @IsOptional() @IsEnum(validacion_estado) tiene_conservacion_derechos?: validacion_estado | null;
  @entero() tiempo_estimado_conservacion_meses?: number | null;
  @IsOptional() @IsEnum(validacion_estado) dentro_de_conservacion?: validacion_estado | null;
  @IsOptional() @IsBoolean() requiere_reactivacion?: boolean;
  @IsOptional() @IsEnum(conveniencia_pension) conviene_pensionar_ahora?: conveniencia_pension | null;
  @texto() comentarios_conservacion?: string | null;
  @entero() semanas_reconocidas_al_baja?: number | null;
  @entero() semanas_descontadas?: number;
  @entero() semanas_reintegradas?: number;
  @entero() semanas_efectivas_pension?: number | null;
  @entero() semanas_requeridas_pension?: number | null;
  @IsOptional() @IsEnum(si_no_parcial) trabaja_cuenta_propia?: si_no_parcial | null;
  @texto() actividad_economica?: string | null;
  @dinero() ingreso_mensual_aproximado?: number | null;
  @IsOptional() @IsEnum(evaluacion_modalidad) conclusion_modalidad_10?: evaluacion_modalidad | null;
  @texto() comentarios_modalidad_10?: string | null;
  @IsOptional() @IsEnum(validacion_estado) dado_de_baja_regimen_obligatorio?: validacion_estado | null;
  @IsOptional() @IsEnum(evaluacion_modalidad) conclusion_modalidad_40?: evaluacion_modalidad | null;
  @dinero() salario_propuesto_m40?: number | null;
  @entero(32767) meses_propuestos_m40?: number | null;
  @IsOptional() @IsBoolean() evalua_retroactivo_m40?: boolean;
  @texto() comentarios_modalidad_40?: string | null;
  @texto() justificacion_estrategia?: string | null;
  @texto() siguiente_paso_sugerido?: string | null;
  @texto() conclusion_financiera?: string | null;
}

// Parcial: lo omitido no se toca y null borra el campo.
export class ActualizarDiagnosticoDto extends PartialType(CrearDiagnosticoDto) {}

export class DiagnosticoRespuesta {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) cliente_id: string;
  @ApiProperty({ format: 'uuid', description: 'El asesor del cliente al crear el diagnóstico.' }) asesor_id: string;
  // Además salen todas las columnas de diagnostico_especializado (ver CrearDiagnosticoDto): las DATE como AAAA-MM-DD y las NUMERIC
  // como número, más firma_cliente_path, firma_asesor_path, fecha_firma, creado_en y actualizado_en.
  [campo: string]: unknown;
}
