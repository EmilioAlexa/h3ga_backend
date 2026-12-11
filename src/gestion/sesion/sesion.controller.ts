import { Body, Controller, HttpCode, Post, UseGuards, UseInterceptors } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { LimiteLoginRutaGuard, LimiteLoginRutaInterceptor } from './limite-login-ruta';
import { LoginRutaDto, SesionRutaRespuesta } from './dto/login-ruta.dto';
import { SesionService } from './sesion.service';

// Login de compatibilidad para el frontend de Isaac (Ruta). POST /api/auth/login, el de Emilio y Finanzas, no cambia.
@Controller('ruta/auth')
@ApiTags('Gestión — Sesión (Ruta)')
export class SesionController {
  constructor(private readonly service: SesionService) {}

  // Límite propio de login: 5 intentos FALLIDOS (401) por minuto por IP; los logins correctos no cuentan ni reinician el
  // contador. Va aparte del limitador general (por eso @SkipThrottle) para que siga igual de estricto aunque la política
  // general cambie. Ver limite-login-ruta.ts.
  @Post('login')
  @HttpCode(200)
  @SkipThrottle()
  @UseGuards(LimiteLoginRutaGuard)
  @UseInterceptors(LimiteLoginRutaInterceptor)
  @ApiOperation({
    summary: 'Iniciar sesión (contrato de Ruta)',
    description:
      'Público. Mismo token que POST /auth/login, con la respuesta del login de Isaac: access_token, expires_in y usuario { id, nombre, rol } con rol asesor, auxiliar o supervisor (auxiliar administrativo → auxiliar, administrador → supervisor). Correo inexistente, contraseña incorrecta y usuario inactivo responden el mismo 401. El administrador financiero no tiene acceso a Ruta (403).',
  })
  @ApiOkResponse({ type: SesionRutaRespuesta })
  @ApiBadRequestResponse({ description: 'Falta el correo o la contraseña, o no cumplen las validaciones.' })
  @ApiUnauthorizedResponse({ description: 'Correo o contraseña incorrectos.' })
  @ApiForbiddenResponse({ description: 'Credenciales válidas de un rol sin acceso a Ruta (administrador financiero).' })
  @ApiTooManyRequestsResponse({ description: 'Más de 5 intentos fallidos (401) por minuto desde la misma IP; los logins correctos no cuentan.' })
  login(@Body() dto: LoginRutaDto): Promise<SesionRutaRespuesta> {
    return this.service.iniciarSesion(dto.correo_electronico, dto.contrasena);
  }
}
