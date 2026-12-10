import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LimiteLoginRutaGuard, LimiteLoginRutaInterceptor } from './limite-login-ruta';
import { LoginRutaDto } from './dto/login-ruta.dto';
import { rolDeRuta, ROLES_RUTA } from './roles-ruta';
import { SesionController } from './sesion.controller';
import { MENSAJE_CREDENCIALES, SesionService } from './sesion.service';

const ID = '11111111-1111-4111-8111-111111111111';
const CLAVE = 'Clave-ficticia-1';
jest.setTimeout(30_000);

let hash: string;
beforeAll(async () => {
  hash = await bcrypt.hash(CLAVE, 4);
});

const usuario = (extra: object = {}) => ({
  id: ID,
  rol_id: 3,
  nombre: 'Ana',
  apellido_paterno: 'Pérez',
  password_hash: hash,
  activo: true,
  roles: { nombre: 'asesor' },
  ...extra,
});

function montar(fila: object | null) {
  const prisma = { usuarios: { findFirst: jest.fn().mockResolvedValue(fila) } };
  const jwt = new JwtService({ secret: 'secreto-ficticio-de-al-menos-32-caracteres', signOptions: { expiresIn: '1h' } });
  return { prisma, jwt, service: new SesionService(prisma as never, jwt) };
}

describe('SesionService.iniciarSesion', () => {
  it('con credenciales válidas devuelve access_token, expires_in y el usuario con el contrato de Isaac', async () => {
    const { service } = montar(usuario());
    const r = await service.iniciarSesion('ana@example.test', CLAVE);
    expect(Object.keys(r).sort()).toEqual(['access_token', 'expires_in', 'usuario']);
    expect(r.usuario).toEqual({ id: ID, nombre: 'Ana Pérez', rol: 'asesor' });
    expect(typeof r.access_token).toBe('string');
  });

  it('el token es el de Emilio: claims sub y rol_id (sin rol), y expires_in coincide con su exp real', async () => {
    const { service, jwt } = montar(usuario({ rol_id: 3 }));
    const r = await service.iniciarSesion('ana@example.test', CLAVE);
    const payload = jwt.decode<Record<string, number | string>>(r.access_token);
    expect(payload).toMatchObject({ sub: ID, rol_id: 3 });
    expect(payload).not.toHaveProperty('rol');
    expect(r.expires_in).toBe(3600);
    expect(r.expires_in).toBe((payload.exp as number) - (payload.iat as number));
    await expect(jwt.verifyAsync(r.access_token)).resolves.toBeDefined();
  });

  it.each([
    ['asesor', 'asesor'],
    ['auxiliar administrativo', 'auxiliar'],
    ['administrador', 'supervisor'],
  ])('el rol "%s" se expone como "%s"', async (nombre, esperado) => {
    const { service } = montar(usuario({ roles: { nombre } }));
    expect((await service.iniciarSesion('a@example.test', CLAVE)).usuario.rol).toBe(esperado);
  });

  it('el administrador financiero con credenciales válidas recibe 403 y no se emite token', async () => {
    const { service, jwt } = montar(usuario({ roles: { nombre: 'administrador financiero' } }));
    const firmar = jest.spyOn(jwt, 'signAsync');
    await expect(service.iniciarSesion('f@example.test', CLAVE)).rejects.toBeInstanceOf(ForbiddenException);
    expect(firmar).not.toHaveBeenCalled();
  });

  it('el administrador financiero con contraseña incorrecta recibe 401 (no se revela su rol)', async () => {
    const { service } = montar(usuario({ roles: { nombre: 'administrador financiero' } }));
    await expect(service.iniciarSesion('f@example.test', 'otra')).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('un usuario sin rol o con un rol desconocido recibe 403', async () => {
    for (const roles of [null, { nombre: 'supervisor' }]) {
      const { service } = montar(usuario({ roles }));
      await expect(service.iniciarSesion('x@example.test', CLAVE)).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('correo inexistente, contraseña incorrecta, usuario inactivo y usuario sin contraseña dan el mismo 401', async () => {
    const casos = [montar(null), montar(usuario()), montar(usuario({ activo: false })), montar(usuario({ password_hash: null }))];
    const contrasenas = [CLAVE, 'incorrecta', CLAVE, CLAVE];
    const mensajes: string[] = [];
    for (const [i, { service }] of casos.entries()) {
      const error = await service.iniciarSesion('x@example.test', contrasenas[i]).catch((e: UnauthorizedException) => e);
      expect(error).toBeInstanceOf(UnauthorizedException);
      mensajes.push((error as UnauthorizedException).message);
    }
    expect(new Set(mensajes)).toEqual(new Set([MENSAJE_CREDENCIALES]));
  });

  it('con un correo inexistente (aunque la contraseña sea cualquiera) responde 401 y no firma token', async () => {
    const { service, jwt } = montar(null);
    const firmar = jest.spyOn(jwt, 'signAsync');
    await expect(service.iniciarSesion('nadie@example.test', CLAVE)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(firmar).not.toHaveBeenCalled();
  });

  it('busca el correo sin distinguir mayúsculas y elige el más antiguo; solo selecciona lo necesario', async () => {
    const { service, prisma } = montar(usuario());
    await service.iniciarSesion('ANA@Example.test', CLAVE);
    const args = prisma.usuarios.findFirst.mock.calls[0][0];
    expect(args.where).toEqual({ correo_electronico: { equals: 'ANA@Example.test', mode: 'insensitive' } });
    expect(args.orderBy).toEqual({ fecha_creacion: 'asc' });
    expect(Object.keys(args.select).sort()).toEqual(['activo', 'apellido_paterno', 'id', 'nombre', 'password_hash', 'rol_id', 'roles']);
  });

  it('la respuesta nunca incluye el hash ni la contraseña', async () => {
    const { service } = montar(usuario());
    const texto = JSON.stringify(await service.iniciarSesion('ana@example.test', CLAVE));
    expect(texto).not.toContain(hash);
    expect(texto).not.toContain(CLAVE);
    expect(texto).not.toMatch(/hash|contrasena/i);
  });
});

describe('mapa de roles de Ruta', () => {
  it('asesor 1, auxiliar 2 y supervisor 3; el administrador financiero no está', () => {
    expect(ROLES_RUTA).toEqual({
      asesor: { rol: 'asesor', id: 1 },
      'auxiliar administrativo': { rol: 'auxiliar', id: 2 },
      administrador: { rol: 'supervisor', id: 3 },
    });
    expect(rolDeRuta('administrador financiero')).toBeNull();
    expect(rolDeRuta(undefined)).toBeNull();
    expect(rolDeRuta('constructor')).toBeNull();
  });
});

describe('LoginRutaDto', () => {
  const errores = (cuerpo: object) => validate(plainToInstance(LoginRutaDto, cuerpo), { whitelist: true, forbidNonWhitelisted: true });

  it('acepta cualquier contraseña no vacía de hasta 128 caracteres (sin mínimo de 8, como Isaac)', async () => {
    expect(await errores({ correo_electronico: 'a@b.co', contrasena: 'x' })).toHaveLength(0);
    expect(await errores({ correo_electronico: 'a@b.co', contrasena: 'x'.repeat(128) })).toHaveLength(0);
  });

  it.each([
    ['sin cuerpo', {}],
    ['sin contraseña', { correo_electronico: 'a@b.co' }],
    ['sin correo', { contrasena: 'x' }],
    ['correo inválido', { correo_electronico: 'no-es-correo', contrasena: 'x' }],
    ['contraseña vacía', { correo_electronico: 'a@b.co', contrasena: '' }],
    ['contraseña de 129', { correo_electronico: 'a@b.co', contrasena: 'x'.repeat(129) }],
    ['campo extra', { correo_electronico: 'a@b.co', contrasena: 'x', rol: 'supervisor' }],
  ])('rechaza %s', async (_caso, cuerpo) => {
    expect((await errores(cuerpo)).length).toBeGreaterThan(0);
  });
});

describe('SesionController', () => {
  it('el login queda fuera del conteo global y lleva su propio guard e interceptor (5 fallos por minuto)', () => {
    const login = SesionController.prototype.login;
    expect(Reflect.getMetadata('THROTTLER:SKIPdefault', login)).toBe(true);
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', login)).toBeUndefined();
    expect(Reflect.getMetadata('__guards__', login)).toEqual([LimiteLoginRutaGuard]);
    expect(Reflect.getMetadata('__interceptors__', login)).toEqual([LimiteLoginRutaInterceptor]);
  });

  it('responde 200 (como el login de Isaac) y es público (sin JwtAuthGuard ni roles)', () => {
    expect(Reflect.getMetadata('__httpCode__', SesionController.prototype.login)).toBe(200);
    expect(Reflect.getMetadata('__guards__', SesionController)).toBeUndefined();
    expect(Reflect.getMetadata('roles', SesionController)).toBeUndefined();
  });
});
