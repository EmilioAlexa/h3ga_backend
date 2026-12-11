import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

// roles.id y tipos_asesor.id son SMALLINT: fuera de este rango PostgreSQL rechazaría el valor (sería un 500).
const ID_MIN = 1;
const ID_MAX = 32767;
const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class ListarUsuariosRutaQueryDto {
  @ApiPropertyOptional({ description: 'Filtra por estado: true o false.' })
  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  activo?: boolean;
}

// Cuerpo de POST /ruta/usuarios (CrearUsuarioDto de Isaac). rol_id es el id que expone Ruta (1 asesor, 2 auxiliar, 3 supervisor).
export class CrearUsuarioRutaDto {
  @ApiProperty({ description: 'Id de rol de Ruta: 1 asesor, 2 auxiliar, 3 supervisor.' })
  @IsInt()
  @Min(ID_MIN)
  @Max(ID_MAX)
  rol_id: number;

  @ApiPropertyOptional({ nullable: true, description: 'Solo aplica a asesores; para los demás debe omitirse o ser null.' })
  @IsOptional()
  @IsInt()
  @Min(ID_MIN)
  @Max(ID_MAX)
  tipo_asesor_id?: number | null;

  @ApiProperty() @Transform(recortar) @IsString() @IsNotEmpty() @MaxLength(100) nombre: string;
  @ApiProperty() @Transform(recortar) @IsString() @IsNotEmpty() @MaxLength(100) apellido_paterno: string;

  @ApiPropertyOptional({ description: 'Puede ir vacío: hay personas sin segundo apellido.' })
  @IsOptional()
  @Transform(recortar)
  @IsString()
  @MaxLength(100)
  apellido_materno?: string;

  @ApiProperty({ maxLength: 254 }) @Transform(recortar) @IsEmail() @MaxLength(254) correo_electronico: string;

  @ApiProperty({ minLength: 8, maxLength: 72, writeOnly: true, description: 'Solo de entrada; se guarda cifrada.' })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  contrasena: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  activo?: boolean;
}

// Cuerpo de PATCH /ruta/usuarios/:id (misma forma que el formulario de Isaac). rol_id y activo cambian el rol y el estado con
// las reglas de protección del servicio; mandarlos con el valor actual no cambia nada.
export class ActualizarUsuarioRutaDto {
  @ApiPropertyOptional({ description: 'Id de rol de Ruta: 1 asesor, 2 auxiliar, 3 supervisor.' }) @IsOptional() @IsInt() @Min(ID_MIN) @Max(ID_MAX) rol_id?: number;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(ID_MIN) @Max(ID_MAX) tipo_asesor_id?: number | null;
  @ApiPropertyOptional() @IsOptional() @Transform(recortar) @IsString() @IsNotEmpty() @MaxLength(100) nombre?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(recortar) @IsString() @IsNotEmpty() @MaxLength(100) apellido_paterno?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(recortar) @IsString() @MaxLength(100) apellido_materno?: string;
  @ApiPropertyOptional({ maxLength: 254 }) @IsOptional() @Transform(recortar) @IsEmail() @MaxLength(254) correo_electronico?: string;
  @ApiPropertyOptional({ description: 'false desactiva (el token vigente deja de servir de inmediato); true reactiva.' }) @IsOptional() @IsBoolean() activo?: boolean;
}

export class RestablecerContrasenaRutaDto {
  @ApiProperty({ minLength: 8, maxLength: 72, writeOnly: true, description: 'Nueva contraseña en texto plano.' })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  contrasena: string;
}

// Usuario tal como sale de la API: nunca incluye la contraseña ni su hash.
export class UsuarioRutaRespuesta {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ description: 'Id de rol de Ruta: 1 asesor, 2 auxiliar, 3 supervisor.' }) rol_id: number;
  @ApiProperty({ nullable: true }) tipo_asesor_id: number | null;
  @ApiProperty() nombre: string;
  @ApiProperty() apellido_paterno: string;
  @ApiProperty({ description: 'Cadena vacía si no tiene.' }) apellido_materno: string;
  @ApiProperty() correo_electronico: string;
  @ApiProperty() activo: boolean;
  @ApiProperty({ type: String, format: 'date-time' }) fecha_creacion: Date;
}

export class AuxiliarRutaRespuesta {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() nombre: string;
  @ApiProperty() apellido_paterno: string;
  @ApiProperty() apellido_materno: string;
  @ApiProperty() correo_electronico: string;
  @ApiProperty() activo: boolean;
}

export class RolRutaRespuesta {
  @ApiProperty({ description: '1 asesor, 2 auxiliar, 3 supervisor.' }) id: number;
  @ApiProperty() nombre: string;
  @ApiProperty({ nullable: true }) descripcion: string | null;
}

export class TipoAsesorRutaRespuesta {
  @ApiProperty() id: number;
  @ApiProperty() nombre: string;
  @ApiProperty({ nullable: true }) descripcion: string | null;
  @ApiProperty() activo: boolean;
}
