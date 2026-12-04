import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';

// Cuerpo de POST /ruta/auth/login: mismas validaciones que el login de Isaac (a diferencia del de Emilio, la contraseña no
// tiene longitud mínima: cualquier contraseña no vacía se compara con el hash).
export class LoginRutaDto {
  @ApiProperty({ example: 'usuario@ejemplo.com', maxLength: 254 })
  @IsEmail()
  @MaxLength(254)
  correo_electronico: string;

  @ApiProperty({ maxLength: 128, writeOnly: true })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  contrasena: string;
}

export class UsuarioSesionRespuesta {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ description: 'Nombre y apellido paterno.' }) nombre: string;
  @ApiProperty({ enum: ['asesor', 'auxiliar', 'supervisor'] }) rol: 'asesor' | 'auxiliar' | 'supervisor';
}

export class SesionRutaRespuesta {
  @ApiProperty({ description: 'El mismo JWT que emite POST /auth/login (claims sub y rol_id).' }) access_token: string;
  @ApiProperty({ example: 3600, description: 'Vigencia en segundos, tomada del exp real del token.' }) expires_in: number;
  @ApiProperty({ type: UsuarioSesionRespuesta }) usuario: UsuarioSesionRespuesta;
}
