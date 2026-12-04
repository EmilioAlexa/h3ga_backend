import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { LoginRutaDto, SesionRutaRespuesta } from './dto/login-ruta.dto';
import { SesionService } from './sesion.service';

// Login de compatibilidad para el frontend de Isaac (Ruta). POST /api/auth/login, el de Emilio y Finanzas, no cambia.
@Controller('ruta/auth')
@ApiTags('Gestión — Sesión (Ruta)')
export class SesionController {
  constructor(private readonly service: SesionService) {}

  // Límite propio de login: 5 por minuto por IP, fijado aquí y no en el limitador general, para que siga igual de estricto
  // aunque la política general cambie.
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Iniciar sesión (contrato de Ruta)',
    description:
      'Público. Mismo token que POST /auth/login, con la respuesta del login de Isaac: access_token, expires_in y usuario { id, nombre, rol } con rol asesor, auxiliar o supervisor (auxiliar administrativo → auxiliar, administrador → supervisor). Correo inexistente, contraseña incorrecta y usuario inactivo responden el mismo 401. El administrador financiero no tiene acceso a Ruta (403).',
  })
  @ApiOkResponse({ type: SesionRutaRespuesta })
  @ApiBadRequestResponse({ description: 'Falta el correo o la contraseña, o no cumplen las validaciones.' })
  @ApiUnauthorizedResponse({ description: 'Correo o contraseña incorrectos.' })
  @ApiForbiddenResponse({ description: 'Credenciales válidas de un rol sin acceso a Ruta (administrador financiero).' })
  @ApiTooManyRequestsResponse({ description: 'Más de 5 intentos por minuto desde la misma IP.' })
  login(@Body() dto: LoginRutaDto): Promise<SesionRutaRespuesta> {
    return this.service.iniciarSesion(dto.correo_electronico, dto.contrasena);
  }
}
