import { ApiProperty } from '@nestjs/swagger';

// Fila de un catálogo del F0 (régimen, ley probable, AFORE u objetivo específico inicial).
export class CatalogoClienteRespuesta {
  @ApiProperty({ example: 1 }) id: number;
  @ApiProperty({ example: 'IMSS' }) nombre: string;
}

export class ClienteObjetivoEspecificoRespuesta {
  @ApiProperty() cliente_id: string;
  @ApiProperty({ description: 'objetivo_especifico_inicial.id.' }) objetivo_id: number;
}
