import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class EditarDocumentoModalidadDto {
  @ApiPropertyOptional({ nullable: true, maxLength: 4000 })
  @IsOptional() @IsString() @MaxLength(4000) observaciones?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 200 })
  @IsOptional() @IsString() @MaxLength(200) numero_referencia?: string | null;
}

export class CargarDocumentoModalidadDto extends EditarDocumentoModalidadDto {
  @ApiProperty({ minimum: 1, maximum: 32767 })
  @Type(() => Number) @IsInt() @Min(1) @Max(32767) tipo_documento_id: number;
}
