import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class ChangeEstadoContratoDto {
  @ApiProperty({ enum: ['Finalizado', 'Cancelado'] })
  @IsIn(['Finalizado', 'Cancelado'])
  estado: 'Finalizado' | 'Cancelado';

  @ApiProperty({ format: 'uuid', description: 'Identidad estable de la operación para reintentos idempotentes.' })
  @IsUUID('4')
  solicitud_id: string;

  @ApiPropertyOptional({ maxLength: 1000, description: 'Obligatorio y no vacío al cancelar.' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  motivo?: string;
}
