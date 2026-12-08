import { ContratoConCondicionesRespuestaDto } from './contrato-con-condiciones-respuesta.dto';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ContratosPaginadosRespuestaDto } from '../../../openapi/response-models.dto';
import type { ContratosResumen } from '../contratos-resumen';

export class ContratosConResumenRespuestaDto extends ContratosPaginadosRespuestaDto {
  @ApiProperty({ type: [ContratoConCondicionesRespuestaDto] })
  declare data: ContratoConCondicionesRespuestaDto[];

  @ApiPropertyOptional({
    type: Object,
    description:
      'Solo con incluir_resumen=true. Fechas civiles Cancun; importes decimales MXN como texto. Incluye saldo_por_cobrar_programado con cobertura, cancelaciones y motivos de saldo no evaluable. Una suma parcial nunca es un total definitivo.',
  })
  resumen?: ContratosResumen;
}
