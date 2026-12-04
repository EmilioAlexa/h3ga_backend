import { Body, Controller, HttpCode, Patch, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { CambiarContrasenaDto } from './dto/cambiar-contrasena.dto';
import { ContrasenaService } from './contrasena.service';

// Cambio de la contraseña propia (equivale a PATCH /auth/contrasena de Isaac; va bajo /api/ruta porque src/auth no cambia).
// Los tres roles de Ruta, solo sobre su propio usuario (el id sale del token); el administrador financiero no tiene acceso a
// Ruta (403).
@Controller('ruta/auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor', 'auxiliar administrativo', 'administrador')
@ApiTags('Gestión — Sesión (Ruta)')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado, o usuario inactivo o sin contraseña.' })
@ApiForbiddenResponse({ description: 'Rol sin acceso a Ruta (administrador financiero).' })
export class ContrasenaController {
  constructor(private readonly service: ContrasenaService) {}

  // Comprueba la contraseña actual: límite propio de 5 por minuto por IP, igual que el login, fijado en la ruta.
  @Patch('contrasena')
  @HttpCode(204)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Cambiar la contraseña propia',
    description:
      'Sobre el usuario del token. Una contraseña actual incorrecta responde 400 (no 401) para no cerrar la sesión del frontend. La nueva debe ser distinta de la actual y tener de 8 a 72 caracteres (y no pasar de 72 bytes).',
  })
  @ApiNoContentResponse({ description: 'Contraseña cambiada; sin cuerpo.' })
  @ApiBadRequestResponse({ description: 'Cuerpo inválido, contraseña actual incorrecta o nueva igual a la actual.' })
  @ApiConflictResponse({ description: 'La contraseña cambió mientras se procesaba la solicitud.' })
  @ApiTooManyRequestsResponse({ description: 'Más de 5 intentos por minuto desde la misma IP.' })
  cambiar(@CurrentUser() usuario: { id: string }, @Body() dto: CambiarContrasenaDto): Promise<void> {
    return this.service.cambiar(usuario.id, dto.contrasena_actual, dto.contrasena_nueva);
  }
}
