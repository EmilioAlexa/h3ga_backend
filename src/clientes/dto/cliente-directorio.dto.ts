import { ApiProperty } from '@nestjs/swagger';
import { ClienteResumenRespuestaDto, ClienteDetalleRespuestaDto } from '../../openapi/response-models.dto';

class NombreAsesorDto {
  @ApiProperty()
  nombre: string;
  @ApiProperty()
  apellido_paterno: string;
  @ApiProperty({ type: String, nullable: true })
  apellido_materno: string | null;
}
class NombreServicioDto {
  @ApiProperty()
  nombre: string;
}
class ServicioContratoDto {
  @ApiProperty({ type: NombreServicioDto })
  servicios: NombreServicioDto;
}
class ConteoContratosDto {
  @ApiProperty()
  contratos: number;
}
export class ClienteDirectorioDto extends ClienteResumenRespuestaDto {
  @ApiProperty({ type: String, nullable: true })
  curp: string | null;
  @ApiProperty({ type: NombreAsesorDto, nullable: true })
  usuarios: NombreAsesorDto | null;
  @ApiProperty({ type: [ServicioContratoDto] })
  contratos: ServicioContratoDto[];
}
export class ClienteDetalleCompletoDto extends ClienteDetalleRespuestaDto {
  @ApiProperty({ type: NombreAsesorDto, nullable: true })
  usuarios: NombreAsesorDto | null;
  @ApiProperty({ type: ConteoContratosDto })
  _count: ConteoContratosDto;
}
