import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class EditarDocumentoModalidadDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 32767 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(32767) tipo_documento_id?: number;

  @ApiPropertyOptional({ maxLength: 255, description: 'Nombre visible con extensión compatible con el archivo' })
  @IsOptional() @IsString() @MaxLength(255) nombre_archivo_original?: string;

  @ApiPropertyOptional({ enum: ['modalidad_10', 'modalidad_40', 'modalidad_40_retroactiva'] })
  @IsOptional() @IsIn(['modalidad_10', 'modalidad_40', 'modalidad_40_retroactiva']) modalidad_destino?: string;
}

export class CargarDocumentoModalidadDto {
  @ApiProperty({ minimum: 1, maximum: 32767 })
  @Type(() => Number) @IsInt() @Min(1) @Max(32767) tipo_documento_id: number;
}
