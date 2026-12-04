import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, Validate } from 'class-validator';
import { CURP_FORMATO, FechaCalendario, NacimientoNoFuturo } from '../../../clientes/dto/cliente-validaciones';

// Valores de las columnas de texto del F0 (en Isaac son enums de PostgreSQL; aquí la columna es texto y el DTO los acota).
export enum EstadoCivilF0 {
  SOLTERO = 'soltero',
  CASADO = 'casado',
  DIVORCIADO = 'divorciado',
  VIUDO = 'viudo',
  CONCUBINATO = 'concubinato',
}
export enum EstadoConfirmacionF0 {
  SI = 'si',
  NO = 'no',
  POR_CONFIRMAR = 'por_confirmar',
}
export enum SexoF0 {
  HOMBRE = 'hombre',
  MUJER = 'mujer',
}
export enum ObjetivoClienteF0 {
  PENSIONARSE_ASAP = 'pensionarse_asap',
  MEJORAR_MONTO_PENSION = 'mejorar_monto_pension',
  NEGATIVA_PENSION = 'negativa_pension',
}

const INT_MAX = 2147483647; // INTEGER de PostgreSQL
const SMALLINT_MAX = 32767; // SMALLINT de PostgreSQL (catálogos)
const mayusculas = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);

// Cuerpo de POST /ruta/clientes (alta del F0). Los 23 campos del F0 son obligatorios salvo `fecha_ingreso`, que si falta el
// servidor pone la de hoy en Cancún. `asesor_id` se acepta pero se ignora (el asesor es el del token). `referido_por` es
// solo texto: el referidor por UUID (con su historial) sigue en PATCH /clientes/:id/referidor. Los límites numéricos y de
// longitud siguen a las columnas de PostgreSQL: fuera de ellos la base rechazaría el valor y sería un 500.
export class CrearClienteF0Dto {
  @ApiProperty() @IsString() nombre: string;
  @ApiProperty() @IsString() apellido_paterno: string;
  @ApiProperty() @IsString() apellido_materno: string;
  @ApiProperty({ description: 'Texto libre de quién recomendó al cliente; no asigna un UUID.' }) @IsString() referido_por: string;
  @ApiProperty() @IsString() telefono: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Se ignora: el expediente queda a nombre del asesor del token.' })
  @IsOptional()
  @IsUUID()
  asesor_id?: string;

  @ApiPropertyOptional({ type: String, format: 'date', description: 'AAAA-MM-DD. Si falta, el servidor pone la fecha de hoy en Cancún.' })
  @IsOptional()
  @Validate(FechaCalendario)
  fecha_ingreso?: string;

  @ApiProperty() @IsString() correo_electronico: string;

  @ApiPropertyOptional({ description: 'CURP de 18 caracteres (se normaliza a mayúsculas). Una CURP ya registrada responde 409.', minLength: 18, maxLength: 18 })
  @Transform(mayusculas)
  @IsOptional()
  @IsString()
  @Matches(CURP_FORMATO, { message: 'La CURP debe tener un formato válido de 18 caracteres' })
  curp?: string;

  @ApiPropertyOptional({ maxLength: 13 }) @IsOptional() @IsString() @MaxLength(13) rfc?: string;

  @ApiProperty({ type: String, format: 'date', description: 'AAAA-MM-DD, no futura.' })
  @Validate(FechaCalendario)
  @Validate(NacimientoNoFuturo)
  fecha_nacimiento: string;

  @ApiProperty({ enum: EstadoCivilF0 }) @IsEnum(EstadoCivilF0) estado_civil: EstadoCivilF0;

  @ApiProperty({ minimum: 0 }) @IsInt() @Min(0) @Max(INT_MAX) dependientes_economicos: number;

  @ApiProperty({ minimum: 1, description: 'regimen_principal.id' }) @IsInt() @Min(1) @Max(SMALLINT_MAX) regimen_id: number;

  @ApiPropertyOptional({ maxLength: 11 }) @IsOptional() @IsString() @MaxLength(11) nss?: string;

  @ApiProperty({ minimum: 1, description: 'ley_probable.id' }) @IsInt() @Min(1) @Max(SMALLINT_MAX) ley_probable_id: number;

  @ApiProperty({ minimum: 0 }) @IsInt() @Min(0) @Max(INT_MAX) semanas_imss_reconocidas: number;

  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @IsInt() @Min(0) @Max(INT_MAX) semanas_a_recuperar?: number;

  @ApiProperty({ enum: EstadoConfirmacionF0 }) @IsEnum(EstadoConfirmacionF0) tiene_issste: EstadoConfirmacionF0;

  @ApiProperty({ minimum: 1, description: 'afore.id' }) @IsInt() @Min(1) @Max(SMALLINT_MAX) afore_id: number;

  @ApiProperty() @IsString() observaciones_generales: string;

  @ApiProperty({ enum: EstadoConfirmacionF0 }) @IsEnum(EstadoConfirmacionF0) requiere_contadora: EstadoConfirmacionF0;

  @ApiProperty({ enum: SexoF0 }) @IsEnum(SexoF0) sexo: SexoF0;

  @ApiPropertyOptional() @IsOptional() @IsString() ocupacion?: string;

  @ApiProperty() @IsString() domicilio: string;
  @ApiProperty() @IsString() estado: string;
  @ApiProperty() @IsString() subdelegacion_imss_probable: string;

  @ApiProperty({ enum: EstadoConfirmacionF0 }) @IsEnum(EstadoConfirmacionF0) cambio_afore: EstadoConfirmacionF0;

  @ApiPropertyOptional({ maxLength: 18 }) @IsOptional() @IsString() @MaxLength(18) ine?: string;

  @ApiProperty({ enum: ObjetivoClienteF0 }) @IsEnum(ObjetivoClienteF0) objetivo_cliente: ObjetivoClienteF0;
}

// Respuesta del alta: el cliente con los campos del F0 (las fechas salen como AAAA-MM-DD).
export class ClienteF0Respuesta {
  @ApiProperty() id: string;
  @ApiProperty() pausado: boolean;
  @ApiProperty() nombre: string;
  @ApiProperty() apellido_paterno: string;
  @ApiProperty({ type: String, nullable: true }) apellido_materno: string | null;
  @ApiProperty({ type: String, nullable: true }) referido_por: string | null;
  @ApiProperty({ type: String, nullable: true }) telefono: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'uuid' }) asesor_id: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date' }) fecha_ingreso: string | null;
  @ApiProperty({ type: String, nullable: true }) correo_electronico: string | null;
  @ApiProperty({ type: String, nullable: true }) curp: string | null;
  @ApiProperty({ type: String, nullable: true }) rfc: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date' }) fecha_nacimiento: string | null;
  @ApiProperty({ type: String, nullable: true }) estado_civil: string | null;
  @ApiProperty({ type: Number, nullable: true }) dependientes_economicos: number | null;
  @ApiProperty({ type: Number, nullable: true }) regimen_id: number | null;
  @ApiProperty({ type: String, nullable: true }) nss: string | null;
  @ApiProperty({ type: Number, nullable: true }) ley_probable_id: number | null;
  @ApiProperty({ type: Number, nullable: true }) semanas_imss_reconocidas: number | null;
  @ApiProperty({ type: Number, nullable: true }) semanas_a_recuperar: number | null;
  @ApiProperty({ type: String, nullable: true }) tiene_issste: string | null;
  @ApiProperty({ type: Number, nullable: true }) afore_id: number | null;
  @ApiProperty({ type: String, nullable: true }) observaciones_generales: string | null;
  @ApiProperty({ type: String, nullable: true }) requiere_contadora: string | null;
  @ApiProperty({ type: String, nullable: true }) sexo: string | null;
  @ApiProperty({ type: String, nullable: true }) ocupacion: string | null;
  @ApiProperty({ type: String, nullable: true }) domicilio: string | null;
  @ApiProperty({ type: String, nullable: true }) estado: string | null;
  @ApiProperty({ type: String, nullable: true }) subdelegacion_imss_probable: string | null;
  @ApiProperty({ type: String, nullable: true }) cambio_afore: string | null;
  @ApiProperty({ type: String, nullable: true }) ine: string | null;
  @ApiProperty({ type: String, nullable: true }) objetivo_cliente: string | null;
}
