import { OmitType, PartialType } from '@nestjs/swagger';
import { CrearClienteF0Dto } from './crear-cliente-f0.dto';

// Cuerpo de PATCH /ruta/clientes/:clienteId: cualquier campo del F0, todos opcionales y con las mismas validaciones y
// límites que el alta (CURP con el formato de Emilio, rangos de INTEGER y SMALLINT, enums). asesor_id no se acepta: se
// rechaza con 400 (no hay reasignación en este PR). `null` tampoco se acepta (el servicio responde 400): las columnas
// del F0 que el alta exige no se pueden vaciar.
export class ActualizarClienteF0Dto extends PartialType(OmitType(CrearClienteF0Dto, ['asesor_id'] as const)) {}
