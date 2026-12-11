import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';

// PostgreSQL no guarda el carácter NUL en un texto: se rechaza con 400 en vez de dejar que llegue como un 500.
const SIN_NUL = new RegExp(`^[^${String.fromCharCode(0)}]*$`);

export const ESTATUS_DOCUMENTO = ['si', 'no', 'por_confirmar'] as const;
export type EstatusDocumento = (typeof ESTATUS_DOCUMENTO)[number];

// Revisión parcial de un documento del expediente con la ruta del frontend de Isaac: solo se envían los
// campos que cambian. `null` limpia observaciones o número de referencia; estatus no admite null.
export class RevisarDocumentoDto {
  @ApiPropertyOptional({ enum: ESTATUS_DOCUMENTO, description: 'Nuevo estatus del documento.' })
  // No se admite null: para quitar el estatus se envía uno de los valores del catálogo.
  @ValidateIf((_dto, valor) => valor !== undefined)
  @IsIn(ESTATUS_DOCUMENTO)
  estatus?: EstatusDocumento;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Matches(SIN_NUL, { message: 'El texto contiene caracteres no válidos.' })
  observaciones?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(SIN_NUL, { message: 'El texto contiene caracteres no válidos.' })
  numero_referencia?: string | null;
}
