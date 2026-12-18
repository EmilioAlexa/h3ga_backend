import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdatePrenominaObservacionesDto {
  @ApiPropertyOptional({ nullable: true, description: 'Valor leído al abrir el formulario; se usa para evitar sobrescribir una edición concurrente.' })
  @IsOptional()
  @IsString()
  observaciones_esperadas?: string | null;

  @ApiPropertyOptional({ maxLength: 2000, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  observaciones?: string | null;
}
