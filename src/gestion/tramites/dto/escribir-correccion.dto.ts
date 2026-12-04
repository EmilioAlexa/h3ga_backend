import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Matches } from 'class-validator';

// PostgreSQL no guarda el carácter NUL en un texto: si llegara a la base sería un 500, así que se rechaza aquí con un 400.
const SIN_NUL = new RegExp(`^[^${String.fromCharCode(0)}]*$`);
const MENSAJE_NUL = 'El texto contiene caracteres no válidos.';

export class CrearCorreccionDto {
  @ApiProperty({ example: 1, description: 'Id del catálogo tipo_correccion (GET /catalogos/tipos-correccion).' })
  @IsInt()
  tipo_correccion_id: number;

  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @Matches(SIN_NUL, { message: MENSAJE_NUL })
  observaciones?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '15 días hábiles' }) @IsOptional() @IsString() @Matches(SIN_NUL, { message: MENSAJE_NUL })
  tiempo_promedio?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @Matches(SIN_NUL, { message: MENSAJE_NUL })
  dato_actual?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Obligatorio en los tipos que modifican el expediente (CURP, RFC, fecha de nacimiento, sexo y nombre) y debe tener el formato de cada uno.',
  })
  @IsOptional() @IsString() @Matches(SIN_NUL, { message: MENSAJE_NUL })
  dato_correcto?: string | null;
}

// Actualización parcial: no incluye tipo_correccion_id ni cliente_id (el tipo no se cambia; el cuerpo con campos fuera del contrato
// responde 400). Un campo enviado como null se borra; uno omitido se conserva.
export class ActualizarCorreccionDto {
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @Matches(SIN_NUL, { message: MENSAJE_NUL })
  observaciones?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @Matches(SIN_NUL, { message: MENSAJE_NUL })
  tiempo_promedio?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @Matches(SIN_NUL, { message: MENSAJE_NUL })
  dato_actual?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'En los tipos que modifican el expediente es obligatorio y no puede borrarse.',
  })
  @IsOptional() @IsString() @Matches(SIN_NUL, { message: MENSAJE_NUL })
  dato_correcto?: string | null;
}

// La corrección tal como la devuelven el alta y la edición (mismas columnas que las lecturas).
export class CorreccionEscrita {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) cliente_id: string;
  @ApiProperty({ example: 1 }) tipo_correccion_id: number;
  @ApiProperty({ type: String, nullable: true }) observaciones: string | null;
  @ApiProperty({ type: String, nullable: true }) tiempo_promedio: string | null;
  @ApiProperty({ type: String, nullable: true }) dato_actual: string | null;
  @ApiProperty({ type: String, nullable: true }) dato_correcto: string | null;
}
