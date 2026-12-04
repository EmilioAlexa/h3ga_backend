import { ApiProperty } from '@nestjs/swagger';

// Fila de un catálogo del F1 (id y nombre).
export class CatalogoF1Respuesta {
  @ApiProperty({ example: 1 }) id: number;
  @ApiProperty({ example: 'Pensión por cesantía' }) nombre: string;
}
