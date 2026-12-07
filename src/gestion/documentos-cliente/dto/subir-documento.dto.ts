import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

// PostgreSQL no guarda el carácter NUL en un texto: se rechaza con 400 en vez de dejar que llegue como un 500.
const SIN_NUL = new RegExp(`^[^${String.fromCharCode(0)}]*$`);

// Campos de texto del formulario multipart de subida; el archivo va en el campo "archivo". estatus, fecha_carga y subido_por no se
// piden: el documento nace «por_confirmar» y los llena el servidor.
export class SubirDocumentoDto {
  @ApiProperty({ minimum: 1, maximum: 32767 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(32767)
  tipo_documento_id: number;

  @ApiPropertyOptional({ maxLength: 200 }) @IsOptional() @IsString() @MaxLength(200) @Matches(SIN_NUL, { message: 'El texto contiene caracteres no válidos.' }) numero_referencia?: string;
  @ApiPropertyOptional({ maxLength: 2000 }) @IsOptional() @IsString() @MaxLength(2000) @Matches(SIN_NUL, { message: 'El texto contiene caracteres no válidos.' }) observaciones?: string;
}
