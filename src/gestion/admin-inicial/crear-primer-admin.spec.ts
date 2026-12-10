import * as bcrypt from 'bcrypt';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { CrearUsuarioRutaDto } from '../usuarios-ruta/dto/usuarios-ruta.dto';
import {
  COSTO_BCRYPT,
  crearPrimerAdmin,
  ejecutarCli,
  leerYValidar,
  MENSAJES,
  ROL_ADMINISTRADOR,
} from './crear-primer-admin';

jest.setTimeout(60_000);

const CLAVE = 'Clave-ficticia-2026';
const envOk = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ ADMIN_EMAIL: 'Admin@Example.test', ADMIN_PASSWORD: CLAVE, ...extra });

function montar(opts: { rol?: object | null; admin?: object | null; correo?: object | null; errorAlCrear?: unknown } = {}) {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    roles: { findUnique: jest.fn().mockResolvedValue(opts.rol === undefined ? { id: 7 } : opts.rol) },
    usuarios: {
      findFirst: jest.fn().mockImplementation(({ where }: { where: { rol_id?: number } }) =>
        Promise.resolve(where.rol_id !== undefined ? (opts.admin ?? null) : (opts.correo ?? null)),
      ),
      create: jest.fn().mockImplementation(() => (opts.errorAlCrear ? Promise.reject(opts.errorAlCrear) : Promise.resolve({ id: 'u1' }))),
    },
  };
  const prisma = { $transaction: jest.fn().mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx)) };
  return { tx, prisma: prisma as never };
}

describe('leerYValidar', () => {
  it.each([
    [{}, MENSAJES.FALTAN_VARIABLES],
    [{ ADMIN_EMAIL: 'a@example.test' }, MENSAJES.FALTAN_VARIABLES],
    [{ ADMIN_PASSWORD: CLAVE }, MENSAJES.FALTAN_VARIABLES],
    [{ ADMIN_EMAIL: '   ', ADMIN_PASSWORD: CLAVE }, MENSAJES.FALTAN_VARIABLES],
    [{ ADMIN_EMAIL: 'a@example.test', ADMIN_PASSWORD: '' }, MENSAJES.FALTAN_VARIABLES],
    [envOk({ ADMIN_EMAIL: 'no-es-correo' }), MENSAJES.CORREO_INVALIDO],
    [envOk({ ADMIN_PASSWORD: '1234567' }), MENSAJES.CONTRASENA_CORTA],
    [envOk({ ADMIN_PASSWORD: 'x'.repeat(73) }), MENSAJES.CONTRASENA_LARGA],
    // 40 caracteres de 2 bytes = 80 bytes: bcrypt truncaría a 72.
    [envOk({ ADMIN_PASSWORD: 'ñ'.repeat(40) }), MENSAJES.CONTRASENA_LARGA],
    [envOk({ ADMIN_PASSWORD: ' '.repeat(10) }), MENSAJES.CONTRASENA_ESPACIOS],
    [envOk({ ADMIN_NOMBRE: '  ' }), MENSAJES.NOMBRE_VACIO],
    [envOk({ ADMIN_APELLIDO_PATERNO: '' }), MENSAJES.NOMBRE_VACIO],
  ])('rechaza %j', (env, mensaje) => {
    expect(leerYValidar(env as NodeJS.ProcessEnv)).toEqual({ error: mensaje });
  });

  it('acepta los límites 8 y 72 y normaliza el correo', () => {
    expect(leerYValidar(envOk({ ADMIN_PASSWORD: 'x'.repeat(8) }))).toHaveProperty('datos');
    expect(leerYValidar(envOk({ ADMIN_PASSWORD: 'x'.repeat(72) }))).toHaveProperty('datos');
    expect(leerYValidar(envOk({ ADMIN_EMAIL: '  Admin@Example.test ' }))).toEqual({
      datos: { correo: 'admin@example.test', contrasena: CLAVE, nombre: 'Administrador', apellidoPaterno: 'Inicial' },
    });
  });

  it('ningún mensaje de error contiene la contraseña', () => {
    const secreta = 'x'.repeat(80);
    const r = leerYValidar(envOk({ ADMIN_PASSWORD: secreta })) as { error: string };
    expect(r.error).not.toContain(secreta);
  });

  // Paridad con el alta de usuarios de Ruta: mismas fronteras que CrearUsuarioRutaDto.contrasena.
  it.each([7, 8, 72, 73])('coincide con el DTO del alta de usuarios con una contraseña de %i caracteres', async (n) => {
    const contrasena = 'x'.repeat(n);
    const dto = plainToInstance(CrearUsuarioRutaDto, {
      rol_id: 3, nombre: 'N', apellido_paterno: 'A', correo_electronico: 'a@example.test', contrasena,
    });
    const errores = (await validate(dto)).filter((e) => e.property === 'contrasena');
    expect('datos' in leerYValidar(envOk({ ADMIN_PASSWORD: contrasena }))).toBe(errores.length === 0);
  });
});

describe('crearPrimerAdmin', () => {
  it('crea el usuario con rol administrador y un hash que bcrypt.compare (el del login) acepta', async () => {
    const { prisma, tx } = montar();
    const r = await crearPrimerAdmin(prisma, envOk());
    expect(r.codigo).toBe(0);
    expect(tx.roles.findUnique).toHaveBeenCalledWith({ where: { nombre: ROL_ADMINISTRADOR }, select: { id: true } });
    const data = tx.usuarios.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ rol_id: 7, correo_electronico: 'admin@example.test', activo: true, nombre: 'Administrador' });
    expect(data.password_hash).not.toBe(CLAVE);
    expect(data.password_hash.startsWith(`$2b$${COSTO_BCRYPT}$`)).toBe(true);
    expect(await bcrypt.compare(CLAVE, data.password_hash)).toBe(true);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1); // candado antes de leer
  });

  it('nunca imprime la contraseña', async () => {
    const { prisma } = montar();
    const r = await crearPrimerAdmin(prisma, envOk());
    expect(r.mensaje).not.toContain(CLAVE);
  });

  it('falla con mensaje claro si ya existe un administrador (activo o no) y no crea nada', async () => {
    const { prisma, tx } = montar({ admin: { id: 'a1' } });
    expect(await crearPrimerAdmin(prisma, envOk())).toEqual({ codigo: 1, mensaje: MENSAJES.YA_EXISTE_ADMIN });
    expect(tx.usuarios.create).not.toHaveBeenCalled();
  });

  it('falla si el rol administrador no existe', async () => {
    const { prisma, tx } = montar({ rol: null });
    expect(await crearPrimerAdmin(prisma, envOk())).toEqual({ codigo: 1, mensaje: MENSAJES.SIN_ROL });
    expect(tx.usuarios.create).not.toHaveBeenCalled();
  });

  it('falla si el correo ya lo usa otro usuario (sin distinguir mayúsculas)', async () => {
    const { prisma, tx } = montar({ correo: { id: 'x' } });
    expect(await crearPrimerAdmin(prisma, envOk())).toEqual({ codigo: 1, mensaje: MENSAJES.CORREO_EN_USO });
    expect(tx.usuarios.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { correo_electronico: { equals: 'admin@example.test', mode: 'insensitive' } } }),
    );
  });

  it('una violación de unicidad en la carrera (P2002) se reporta como correo en uso', async () => {
    const e = new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });
    const { prisma } = montar({ errorAlCrear: e });
    expect(await crearPrimerAdmin(prisma, envOk())).toEqual({ codigo: 1, mensaje: MENSAJES.CORREO_EN_USO });
  });

  it('un error inesperado se propaga', async () => {
    const { prisma } = montar({ errorAlCrear: new Error('boom') });
    await expect(crearPrimerAdmin(prisma, envOk())).rejects.toThrow('boom');
  });

  it('con entrada inválida no toca la base', async () => {
    const { prisma } = montar();
    expect(await crearPrimerAdmin(prisma, envOk({ ADMIN_PASSWORD: 'corta' }))).toEqual({ codigo: 1, mensaje: MENSAJES.CONTRASENA_CORTA });
    expect((prisma as unknown as { $transaction: jest.Mock }).$transaction).not.toHaveBeenCalled();
  });
});

describe('ejecutarCli', () => {
  const salida = () => {
    const log: string[] = [];
    const err: string[] = [];
    return { log, err, fn: [(m: string) => log.push(m), (m: string) => err.push(m)] as const };
  };

  it('sin DATABASE_URL falla sin conectar', async () => {
    const s = salida();
    expect(await ejecutarCli(envOk(), ...s.fn)).toBe(1);
    expect(s.err).toEqual(['Falta DATABASE_URL.']);
  });

  it('sin variables de admin falla antes de conectar y no crea usuarios por defecto', async () => {
    const s = salida();
    expect(await ejecutarCli({ DATABASE_URL: 'postgresql://u:p@localhost:1/x' }, ...s.fn)).toBe(1);
    expect(s.err).toEqual([MENSAJES.FALTAN_VARIABLES]);
  });

  it('con la base inalcanzable da un error genérico sin filtrar la URL ni la contraseña', async () => {
    const s = salida();
    const url = 'postgresql://usuario:secreto-db@127.0.0.1:1/x';
    // PrismaService lee process.env.DATABASE_URL (en producción env === process.env): se sustituye solo durante la prueba.
    const original = process.env.DATABASE_URL;
    process.env.DATABASE_URL = url;
    try {
      expect(await ejecutarCli(envOk({ DATABASE_URL: url }), ...s.fn)).toBe(1);
    } finally {
      process.env.DATABASE_URL = original;
    }
    const todo = [...s.log, ...s.err].join('\n');
    expect(todo).toContain('Error inesperado');
    expect(todo).not.toContain('secreto-db');
    expect(todo).not.toContain(CLAVE);
  });
});
