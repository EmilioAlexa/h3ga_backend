import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../database/prisma.service';

export const MENSAJE_CONTRASENA_ACTUAL = 'La contraseña actual es incorrecta.';
export const MENSAJE_CONTRASENA_IGUAL = 'La contraseña nueva debe ser distinta de la actual.';
export const MENSAJE_CONTRASENA_LARGA = 'La contraseña nueva no debe pasar de 72 bytes.';
export const MENSAJE_SESION_INVALIDA = 'La sesión ya no es válida.';
export const MENSAJE_CONTRASENA_CAMBIO = 'La contraseña cambió mientras se procesaba la solicitud; inténtalo de nuevo.';

// Mismo costo que el restablecimiento por código de src/auth (el alta de usuarios usa 10).
const COSTO_BCRYPT = 12;

@Injectable()
export class ContrasenaService {
  constructor(private readonly prisma: PrismaService) {}

  // Cambia la contraseña del usuario del token (solo la propia). Un usuario inexistente, inactivo o sin contraseña no tiene
  // sesión válida: 401. La actual incorrecta es 400 y no 401: el token es válido y el frontend de Isaac cierra la sesión
  // ante cualquier 401 con token. La actualización compara el hash leído, así que dos cambios simultáneos no se pisan: el
  // segundo responde 409.
  async cambiar(usuarioId: string, actual: string, nueva: string): Promise<void> {
    const usuario = await this.prisma.usuarios.findUnique({ where: { id: usuarioId }, select: { password_hash: true, activo: true } });
    if (!usuario || !usuario.activo || !usuario.password_hash) throw new UnauthorizedException(MENSAJE_SESION_INVALIDA);
    if (!(await bcrypt.compare(actual, usuario.password_hash))) throw new BadRequestException(MENSAJE_CONTRASENA_ACTUAL);
    if (nueva === actual) throw new BadRequestException(MENSAJE_CONTRASENA_IGUAL);
    if (Buffer.byteLength(nueva, 'utf8') > 72) throw new BadRequestException(MENSAJE_CONTRASENA_LARGA);

    const { count } = await this.prisma.usuarios.updateMany({
      where: { id: usuarioId, activo: true, password_hash: usuario.password_hash },
      data: { password_hash: await bcrypt.hash(nueva, COSTO_BCRYPT) },
    });
    if (count !== 1) throw new ConflictException(MENSAJE_CONTRASENA_CAMBIO);
  }
}
