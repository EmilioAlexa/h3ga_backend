import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../database/prisma.service';
import { SesionRutaRespuesta } from './dto/login-ruta.dto';
import { rolDeRuta } from './roles-ruta';

export const MENSAJE_CREDENCIALES = 'Correo o contraseña incorrectos.';
export const MENSAJE_SIN_ACCESO_RUTA = 'Tu rol no tiene acceso a Ruta.';

// Hash bcrypt (costo 10) de una contraseña que nadie usa: cuando el correo no existe se compara contra él para que el
// tiempo de respuesta no delate si el correo está registrado.
const HASH_FICTICIO = '$2b$10$6t/wXXD7wBuXB.Nrmgae7uuqlyAAOGSMp51X4TJwWH92lWVznsA/K';

@Injectable()
export class SesionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  // Login con el contrato de Isaac, sobre el mismo usuario, el mismo hash y el MISMO token que POST /auth/login (claims
  // sub y rol_id, firmados con la misma configuración), así que JwtAuthGuard lo acepta en todas las rutas.
  //  - El correo no distingue mayúsculas; con dos que solo difieren en ellas gana el más antiguo.
  //  - Correo inexistente, contraseña incorrecta, usuario inactivo o sin contraseña responden el mismo 401.
  //  - Con credenciales válidas, un rol sin equivalente en Ruta (administrador financiero) recibe 403 y no se emite token.
  async iniciarSesion(correo: string, contrasena: string): Promise<SesionRutaRespuesta> {
    const usuario = await this.prisma.usuarios.findFirst({
      where: { correo_electronico: { equals: correo, mode: 'insensitive' } },
      orderBy: { fecha_creacion: 'asc' },
      select: { id: true, rol_id: true, nombre: true, apellido_paterno: true, password_hash: true, activo: true, roles: { select: { nombre: true } } },
    });

    const coincide = await bcrypt.compare(contrasena, usuario?.password_hash ?? HASH_FICTICIO);
    if (!usuario || !usuario.password_hash || !usuario.activo || !coincide) {
      throw new UnauthorizedException(MENSAJE_CREDENCIALES);
    }
    const rolRuta = rolDeRuta(usuario.roles?.nombre);
    if (!rolRuta) throw new ForbiddenException(MENSAJE_SIN_ACCESO_RUTA);

    const accessToken = await this.jwt.signAsync({ sub: usuario.id, rol_id: usuario.rol_id });
    const { exp, iat } = this.jwt.decode<{ exp: number; iat: number }>(accessToken);
    return {
      access_token: accessToken,
      expires_in: exp - iat,
      usuario: { id: usuario.id, nombre: `${usuario.nombre} ${usuario.apellido_paterno}`, rol: rolRuta.rol },
    };
  }
}
