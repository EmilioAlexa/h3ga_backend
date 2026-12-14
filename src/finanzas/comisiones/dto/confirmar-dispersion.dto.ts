import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsUUID, Matches, MaxLength, IsOptional } from 'class-validator';

export class ConfirmarDispersionDto {
  @IsOptional()
  @Matches(/^[a-f0-9]{64}$/)
  version_linea?: string;

  @ApiProperty({ format: 'uuid', description: 'Clave estable de la operación para reconocer reintentos.' })
  @IsUUID()
  idempotency_key: string;

  @ApiProperty({ maxLength: 120, description: 'Referencia real de la transferencia total.' })
  @IsString()
  @MaxLength(120)
  @Matches(/\S/)
  referencia_transferencia: string;
}
