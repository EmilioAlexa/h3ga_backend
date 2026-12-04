import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, Matches } from 'class-validator';

// El NSS tiene exactamente 11 dígitos.
export const NSS_FORMATO = /^[0-9]{11}$/;

// Valores de los enums criterio_seleccion_nss y etapa_institucional_nss de la base.
export const CRITERIOS_SELECCION_NSS = ['vinculo_curp', 'antiguedad', 'credito_infonavit', 'estatus_pension'] as const;
export const ETAPAS_INSTITUCIONALES_NSS = ['ingreso_validacion', 'dictaminacion_imss', 'migracion_historial', 'notificacion_consar_infonavit'] as const;
export type CriterioSeleccionNss = (typeof CRITERIOS_SELECCION_NSS)[number];
export type EtapaInstitucionalNss = (typeof ETAPAS_INSTITUCIONALES_NSS)[number];

// PostgreSQL no guarda el carácter NUL en un texto: se rechaza con 400 en vez de un 500.
const SIN_NUL = new RegExp(`^[^${String.fromCharCode(0)}]*$`);

export class GuardarUnificacionNssDto {
  @ApiProperty({ example: '12345678901', description: '11 dígitos.' })
  @Matches(NSS_FORMATO, { message: 'nss_principal_elegido debe tener 11 dígitos.' })
  nss_principal_elegido: string;

  @ApiProperty({ enum: CRITERIOS_SELECCION_NSS })
  @IsEnum(CRITERIOS_SELECCION_NSS)
  criterio_seleccion: CriterioSeleccionNss;

  @ApiProperty({ enum: ETAPAS_INSTITUCIONALES_NSS })
  @IsEnum(ETAPAS_INSTITUCIONALES_NSS)
  etapa_institucional_actual: EtapaInstitucionalNss;
}

export class AgregarNssSecundarioDto {
  @ApiProperty({ example: '10987654321', description: '11 dígitos.' })
  @Matches(NSS_FORMATO, { message: 'nss debe tener 11 dígitos.' })
  nss: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(SIN_NUL, { message: 'El texto contiene caracteres no válidos.' })
  observaciones?: string | null;
}

export class UnificacionNssRespuesta {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) correccion_id: string;
  @ApiProperty({ type: String, nullable: true }) nss_principal_elegido: string | null;
  @ApiProperty({ enum: CRITERIOS_SELECCION_NSS, nullable: true }) criterio_seleccion: CriterioSeleccionNss | null;
  @ApiProperty({ enum: ETAPAS_INSTITUCIONALES_NSS, nullable: true }) etapa_institucional_actual: EtapaInstitucionalNss | null;
}

export class NssSecundarioRespuesta {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) unificacion_id: string;
  @ApiProperty({ type: String, nullable: true }) nss: string | null;
  @ApiProperty({ type: String, nullable: true }) observaciones: string | null;
}
