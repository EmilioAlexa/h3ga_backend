import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsISO8601, IsOptional, IsString, Matches } from 'class-validator';

// La ruta POST responde 501 (como en Isaac): las etapas se crean con asegurarEtapasDeCliente. El DTO se conserva
// para que el contrato de la ruta no cambie.
export class CreateEtapaTramiteDto {
  @ApiProperty()
  @IsInt()
  etapa_id: number;

  @ApiProperty()
  @IsInt()
  estatus_id: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  avance_porcentaje?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  accion_a_realizar?: string;

  @ApiPropertyOptional({ example: '2026-11-12' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'La fecha debe tener formato AAAA-MM-DD' })
  @IsISO8601({ strict: true }, { message: 'La fecha no es una fecha válida del calendario' })
  fecha_compromiso?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  motivo_rechazo?: string;
}
