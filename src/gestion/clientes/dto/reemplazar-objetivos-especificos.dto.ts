import { ApiProperty } from '@nestjs/swagger';
import { ArrayUnique, IsArray, IsInt, Max, Min } from 'class-validator';

// objetivo_especifico_inicial.id es SMALLINT: fuera de ese rango PostgreSQL rechaza el valor (sería un 500), por
// eso se acota aquí (Isaac solo pedía enteros sin repetir).
export class ReemplazarObjetivosEspecificosDto {
  @ApiProperty({
    type: [Number],
    example: [1, 4, 5],
    description: 'ids del catálogo GET /catalogos/objetivos-especificos, sin repetir. [] los quita todos.',
  })
  @IsArray()
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(32767, { each: true })
  objetivo_ids: number[];
}
