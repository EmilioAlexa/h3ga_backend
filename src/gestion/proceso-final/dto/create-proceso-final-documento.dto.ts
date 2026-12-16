import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsUUID, Max, Min } from 'class-validator';

export class CreateProcesoFinalDocumentoDto {
  @ApiProperty({ minimum: 1, maximum: 32767 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(32767)
  tipo_documento_id: number;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  etapa_tramite_id: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  cliente_id: string;
}
