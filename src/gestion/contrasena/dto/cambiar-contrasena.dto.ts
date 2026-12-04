import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';

// Cuerpo de PATCH /ruta/auth/contrasena (mismas reglas que el cambio de contraseña de Isaac).
export class CambiarContrasenaDto {
  @ApiProperty({ maxLength: 128, writeOnly: true, description: 'Contraseña actual del usuario autenticado.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  contrasena_actual: string;

  @ApiProperty({ minLength: 8, maxLength: 72, writeOnly: true, description: 'Nueva contraseña; distinta de la actual. bcrypt solo usa los primeros 72 bytes, así que también se rechaza una que los pase.' })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  contrasena_nueva: string;
}
