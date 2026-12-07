import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsUUID } from 'class-validator';

// Cuerpo de POST /clientes/:clienteId/auxiliares (Isaac). autorizado_por y fecha_autorizacion no se piden: salen del token y de la hora del servidor.
export class CreateClienteAuxiliarDto {
  @ApiProperty({ format: 'uuid', description: 'Usuario con rol auxiliar administrativo activo.' })
  @IsUUID()
  auxiliar_id: string;
}

// Cuerpo de PATCH /clientes/:clienteId/auxiliares/:clienteAuxiliarId: solo activa o desactiva; el auxiliar de la fila no cambia.
export class UpdateClienteAuxiliarDto {
  @ApiProperty()
  @IsBoolean()
  activo: boolean;
}

export class ClienteAuxiliarRespuesta {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) cliente_id: string;
  @ApiProperty({ format: 'uuid' }) auxiliar_id: string;
  @ApiProperty({ format: 'uuid' }) autorizado_por: string;
  @ApiProperty({ type: String, format: 'date-time' }) fecha_autorizacion: Date;
  @ApiProperty() activo: boolean;
}
