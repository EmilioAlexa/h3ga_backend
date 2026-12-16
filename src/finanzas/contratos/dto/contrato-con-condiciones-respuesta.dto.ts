import { ApiPropertyOptional } from '@nestjs/swagger';
import { ContratoRespuestaDto } from '../../../openapi/response-models.dto';

export class ContratoConCondicionesRespuestaDto extends ContratoRespuestaDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Precio total pactado MXN como decimal exacto; null si no registrado.',
  })
  monto_total_pactado?: string | null;

  @ApiPropertyOptional({
    type: String,
    format: 'date',
    nullable: true,
    description: 'Fecha civil contractual explicita; APD/M40R no aplica.',
  })
  fecha_termino_estimada?: string | null;

  @ApiPropertyOptional({
    type: Boolean,
    nullable: true,
    description: 'true indefinido, false definido, null desconocido.',
  })
  plazo_indefinido?: boolean | null;

  @ApiPropertyOptional({ description: 'En listados, indica un contrato activo con término verificable dentro de los próximos 30 días en Cancún.' })
  por_finalizar?: boolean;

}
