import { BadRequestException, ConflictException, ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as bcrypt from 'bcrypt';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { ContrasenaController } from './contrasena.controller';
import { ContrasenaService, MENSAJE_CONTRASENA_ACTUAL, MENSAJE_CONTRASENA_IGUAL, MENSAJE_SESION_INVALIDA } from './contrasena.service';
import { CambiarContrasenaDto } from './dto/cambiar-contrasena.dto';

jest.setTimeout(60_000);

const ID = '11111111-1111-4111-8111-111111111111';
const ACTUAL = 'Actual-ficticia-1';
const NUEVA = 'Nueva-ficticia-2';

let hashActual: string;
beforeAll(async () => {
  hashActual = await bcrypt.hash(ACTUAL, 4);
});

function montar(fila: object | null, count = 1) {
  const prisma = {
    usuarios: {
      findUnique: jest.fn().mockResolvedValue(fila),
      updateMany: jest.fn().mockResolvedValue({ count }),
    },
  };
  return { prisma, service: new ContrasenaService(prisma as never) };
}
const usuario = (extra: object = {}) => ({ password_hash: hashActual, activo: true, ...extra });

describe('ContrasenaService.cambiar', () => {
  it('CP-86 con la actual correcta guarda el hash bcrypt de la nueva en password_hash y nada más', async () => {
    const { service, prisma } = montar(usuario());
    await expect(service.cambiar(ID, ACTUAL, NUEVA)).resolves.toBeUndefined();
    const args = prisma.usuarios.updateMany.mock.calls[0][0];
    expect(Object.keys(args.data)).toEqual(['password_hash']);
    expect(args.data.password_hash).toMatch(/^\$2[aby]\$12\$/);
    expect(await bcrypt.compare(NUEVA, args.data.password_hash)).toBe(true);
    expect(args.data.password_hash).not.toContain(NUEVA);
  });

  it('actualiza solo al usuario del token, activo y con el hash que se leyó (dos cambios simultáneos no se pisan)', async () => {
    const { service, prisma } = montar(usuario());
    await service.cambiar(ID, ACTUAL, NUEVA);
    expect(prisma.usuarios.updateMany.mock.calls[0][0].where).toEqual({ id: ID, activo: true, password_hash: hashActual });
  });

  it('CP-87 la actual incorrecta responde 400 con su mensaje y no guarda nada', async () => {
    const { service, prisma } = montar(usuario());
    const error = await service.cambiar(ID, 'otra-incorrecta', NUEVA).catch((e: BadRequestException) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(MENSAJE_CONTRASENA_ACTUAL);
    expect(prisma.usuarios.updateMany).not.toHaveBeenCalled();
  });

  it('CP-88 la nueva igual a la actual responde 400 y no guarda nada', async () => {
    const { service, prisma } = montar(usuario());
    await expect(service.cambiar(ID, ACTUAL, ACTUAL)).rejects.toThrow(MENSAJE_CONTRASENA_IGUAL);
    expect(prisma.usuarios.updateMany).not.toHaveBeenCalled();
  });

  it('CP-91 usuario inexistente, inactivo o sin contraseña responde 401 y no guarda nada', async () => {
    for (const fila of [null, usuario({ activo: false }), usuario({ password_hash: null })]) {
      const { service, prisma } = montar(fila);
      const error = await service.cambiar(ID, ACTUAL, NUEVA).catch((e: UnauthorizedException) => e);
      expect(error).toBeInstanceOf(UnauthorizedException);
      expect((error as UnauthorizedException).message).toBe(MENSAJE_SESION_INVALIDA);
      expect(prisma.usuarios.updateMany).not.toHaveBeenCalled();
    }
  });

  it('una nueva que pasa de 72 bytes (aunque tenga menos de 72 caracteres) responde 400: bcrypt la truncaría', async () => {
    const { service, prisma } = montar(usuario());
    await expect(service.cambiar(ID, ACTUAL, 'ñ'.repeat(40))).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.usuarios.updateMany).not.toHaveBeenCalled();
  });

  it('si otro cambio ganó la carrera (0 filas actualizadas) responde 409', async () => {
    const { service } = montar(usuario(), 0);
    await expect(service.cambiar(ID, ACTUAL, NUEVA)).rejects.toBeInstanceOf(ConflictException);
  });

  it('solo lee la contraseña, el estado y nada más del usuario', async () => {
    const { service, prisma } = montar(usuario());
    await service.cambiar(ID, ACTUAL, NUEVA);
    expect(prisma.usuarios.findUnique.mock.calls[0][0]).toEqual({ where: { id: ID }, select: { password_hash: true, activo: true } });
  });
});

describe('CambiarContrasenaDto', () => {
  const errores = (cuerpo: object) => validate(plainToInstance(CambiarContrasenaDto, cuerpo), { whitelist: true, forbidNonWhitelisted: true });

  it('acepta una nueva de 8 y una de 72 caracteres', async () => {
    expect(await errores({ contrasena_actual: 'x', contrasena_nueva: 'x'.repeat(8) })).toHaveLength(0);
    expect(await errores({ contrasena_actual: 'x', contrasena_nueva: 'x'.repeat(72) })).toHaveLength(0);
  });

  it.each([
    ['sin cuerpo', {}],
    ['sin la actual', { contrasena_nueva: 'x'.repeat(8) }],
    ['sin la nueva', { contrasena_actual: 'x' }],
    ['la actual vacía', { contrasena_actual: '', contrasena_nueva: 'x'.repeat(8) }],
    ['la actual de 129', { contrasena_actual: 'x'.repeat(129), contrasena_nueva: 'x'.repeat(8) }],
    ['la nueva de 7', { contrasena_actual: 'x', contrasena_nueva: 'x'.repeat(7) }],
    ['la nueva de 73', { contrasena_actual: 'x', contrasena_nueva: 'x'.repeat(73) }],
    ['tipos erróneos', { contrasena_actual: 1, contrasena_nueva: 2 }],
    ['un campo extra (usuario_id)', { contrasena_actual: 'x', contrasena_nueva: 'x'.repeat(8), usuario_id: ID }],
  ])('rechaza %s', async (_caso, cuerpo) => {
    expect((await errores(cuerpo)).length).toBeGreaterThan(0);
  });
});

describe('ContrasenaController', () => {
  const guard = new RolesGuard(new Reflector());
  const cambiar = ContrasenaController.prototype.cambiar;
  const contexto = (rol: string): ExecutionContext =>
    ({
      getHandler: () => cambiar,
      getClass: () => ContrasenaController,
      switchToHttp: () => ({ getRequest: () => ({ user: { id: ID, roles: { nombre: rol } } }) }),
    }) as unknown as ExecutionContext;

  it('declara los tres roles de Ruta; el administrador financiero recibe 403', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ContrasenaController)).toEqual(['asesor', 'auxiliar administrativo', 'administrador']);
    for (const rol of ['asesor', 'auxiliar administrativo', 'administrador']) expect(guard.canActivate(contexto(rol))).toBe(true);
    expect(() => guard.canActivate(contexto('administrador financiero'))).toThrow(ForbiddenException);
  });

  it('responde 204 y tiene su propio límite de 5 por minuto, fijado en la ruta', () => {
    expect(Reflect.getMetadata('__httpCode__', cambiar)).toBe(204);
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', cambiar)).toBe(5);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', cambiar)).toBe(60_000);
  });

  it('el id sale del token: el controlador solo pasa el usuario autenticado y las dos contraseñas', async () => {
    const servicio = { cambiar: jest.fn().mockResolvedValue(undefined) };
    const controlador = new ContrasenaController(servicio as never);
    await controlador.cambiar({ id: ID }, { contrasena_actual: 'a', contrasena_nueva: 'b'.repeat(8) });
    expect(servicio.cambiar).toHaveBeenCalledWith(ID, 'a', 'b'.repeat(8));
  });
});
