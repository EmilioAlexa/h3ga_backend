import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';
import { estado_confirmacion } from '../../../generated/prisma/client';

// Cuerpo de PUT /clientes/:clienteId/historial-laboral (Isaac). Los límites numéricos (INTEGER y NUMERIC(10,2)) se
// acotan aquí: fuera de ellos PostgreSQL rechaza el valor y sería un 500.
export class GuardarHistorialLaboralDto {
  @ApiProperty({ minimum: 0, example: 520 })
  @IsInt()
  @Min(0)
  @Max(2147483647)
  semanas_issste: number;

  @ApiProperty({ type: Number, minimum: 0, maximum: 99999999.99, example: 18500.5, description: 'NUMERIC(10,2): máximo 2 decimales.' })
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(99999999.99)
  salario_promedio: number;

  @ApiProperty({ example: 'Patrón Ficticio S.A. de C.V.' })
  @IsString()
  ultimo_patron: string;

  @ApiProperty({ enum: estado_confirmacion, enumName: 'estado_confirmacion' })
  @IsEnum(estado_confirmacion)
  vigencia_derechos: estado_confirmacion;

  @ApiPropertyOptional({ default: true, description: 'Por omisión true.' })
  @IsOptional()
  @IsBoolean()
  activo?: boolean;
}

export class HistorialLaboralRespuesta {
  @ApiProperty() id: string;
  @ApiProperty() cliente_id: string;
  @ApiProperty({ type: Number, nullable: true }) semanas_issste: number | null;
  @ApiProperty({ type: Number, nullable: true, example: 18500.5 }) salario_promedio: number | null;
  @ApiProperty({ type: String, nullable: true }) ultimo_patron: string | null;
  @ApiProperty({ enum: estado_confirmacion, enumName: 'estado_confirmacion', nullable: true }) vigencia_derechos: estado_confirmacion | null;
  @ApiProperty() activo: boolean;
}
