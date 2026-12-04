import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsISO8601, IsOptional, IsString, Matches } from 'class-validator';

// Cambio de estatus o de avance de una etapa. La etapa (etapa_id) no cambia. El avance solo se pide para los estatus
// En proceso; en los demás lo fija la regla de avance (reglas-avance.ts).
export class CambiarEstatusDto {
  @ApiPropertyOptional({ description: 'estatus_tramite.id (1 a 9).' })
  @IsOptional()
  @IsInt()
  estatus_id?: number;

  @ApiPropertyOptional({ description: 'Entero de 20 a 90 en los estatus En proceso; en los demás lo fija la regla.' })
  @IsOptional()
  @IsInt()
  avance_porcentaje?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  accion_a_realizar?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: '2026-11-12',
    description: 'AAAA-MM-DD (fecha real del calendario). null la borra. Si cambia, reabre el aviso atendido de la fecha resultante.',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'La fecha debe tener formato AAAA-MM-DD' })
  @IsISO8601({ strict: true }, { message: 'La fecha no es una fecha válida del calendario' })
  fecha_compromiso?: string | null;

  // Obligatorio al pasar a Bloqueado; en otros estatus se ignora.
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  motivo_rechazo?: string;
}
