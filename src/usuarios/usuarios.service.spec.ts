import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { UsuariosService } from './usuarios.service';

const usuarioId = 'b7598e4a-9925-4e40-9e81-581aee42a906';

const usuarioSeguro = {
  id: usuarioId,
  rol_id: 1,
  nombre: 'Ana',
  apellido_paterno: 'Prueba',
  apellido_materno: null,
  correo_electronico: 'ana@example.test',
  activo: true,
  fecha_creacion: new Date('2026-01-01T00:00:00.000Z'),
  roles: { id: 1, nombre: 'administrador', descripcion: null },
};

describe('UsuariosService', () => {
  let service: UsuariosService;
  let prisma: {
    usuarios: {
      findMany: jest.Mock;
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      delete: jest.Mock;
    };
    roles: { findUnique: jest.Mock };
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
  };

  beforeEach(() => {
    prisma = {
      usuarios: {
        findMany: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      roles: { findUnique: jest.fn() },
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ id: usuarioId, activo: false }]),
      $transaction: jest.fn(async (callback: (tx: unknown) => unknown) =>
        callback(prisma),
      ),
    };
    service = new UsuariosService(prisma as unknown as PrismaService);
  });

  it('selects and returns user fields without password_hash', async () => {
    prisma.usuarios.findMany.mockResolvedValue([usuarioSeguro]);

    const result = await service.findAll();

    expect(result).toEqual([usuarioSeguro]);
    const query = prisma.usuarios.findMany.mock.calls[0][0];
    expect(query.select).not.toHaveProperty('password_hash');
    expect(result[0]).not.toHaveProperty('password_hash');
  });

  it('stores a bcrypt hash and returns only the safe user selection', async () => {
    prisma.roles.findUnique.mockResolvedValue({ id: 1 });
    prisma.usuarios.create.mockResolvedValue(usuarioSeguro);

    const result = await service.create({
      rol_id: 1,
      nombre: 'Ana',
      apellido_paterno: 'Prueba',
      correo_electronico: 'ana@example.test',
      contrasena: 'PruebaSegura123!',
    });

    const createArgs = prisma.usuarios.create.mock.calls[0][0];
    expect(createArgs.data.password_hash).not.toBe('PruebaSegura123!');
    await expect(
      bcrypt.compare('PruebaSegura123!', createArgs.data.password_hash),
    ).resolves.toBe(true);
    expect(createArgs.select).not.toHaveProperty('password_hash');
    expect(result).not.toHaveProperty('password_hash');
  });

  it('rejects creating a user with a role that does not exist', async () => {
    prisma.roles.findUnique.mockResolvedValue(null);

    await expect(
      service.create({
        rol_id: 99,
        nombre: 'Ana',
        apellido_paterno: 'Prueba',
        correo_electronico: 'ana@example.test',
        contrasena: 'PruebaSegura123!',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.usuarios.create).not.toHaveBeenCalled();
  });

  it('deletes a suspended account only when all relationships are empty', async () => {
    prisma.usuarios.delete.mockResolvedValue({ id: usuarioId });

    await expect(service.remove(usuarioId, 'otro-usuario')).resolves.toBeUndefined();
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.usuarios.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: usuarioId,
          OR: expect.arrayContaining([
            { clientes: { some: {} } },
            { contratos: { some: {} } },
            { pagos: { some: {} } },
            { historial_estados_pago: { some: {} } },
          ]),
        }),
        select: { id: true },
      }),
    );
    expect(prisma.usuarios.findFirst.mock.calls[0][0].where).not.toHaveProperty(
      '_count',
    );
    expect(prisma.usuarios.delete).toHaveBeenCalledWith({
      where: { id: usuarioId },
    });
  });

  it('blocks deletion if any historical or financial relationship exists', async () => {
    prisma.usuarios.findFirst.mockResolvedValue({ id: usuarioId });

    await expect(service.remove(usuarioId, 'otro-usuario')).rejects.toThrow(
      'No se puede eliminar este usuario porque tiene clientes, contratos, pagos u otros registros asociados. Puedes mantener su cuenta suspendida para conservar la información.',
    );
    expect(prisma.usuarios.delete).not.toHaveBeenCalled();
  });

  it('does not delete active or nonexistent accounts', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ id: usuarioId, activo: true }]);
    await expect(
      service.remove(usuarioId, 'otro-usuario'),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      service.remove(usuarioId, 'otro-usuario'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.usuarios.delete).not.toHaveBeenCalled();
  });

  it('maps a concurrent foreign-key conflict to the protected-dependency response', async () => {
    prisma.usuarios.delete.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Foreign key constraint failed', {
        code: 'P2003',
        clientVersion: 'test',
      }),
    );
    await expect(service.remove(usuarioId, 'otro-usuario')).rejects.toThrow(
      'No se puede eliminar este usuario porque tiene clientes, contratos, pagos u otros registros asociados. Puedes mantener su cuenta suspendida para conservar la información.',
    );
  });

  it('maps a duplicate email database error to HTTP 409', async () => {
    prisma.roles.findUnique.mockResolvedValue({ id: 1 });
    prisma.usuarios.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    await expect(
      service.create({
        rol_id: 1,
        nombre: 'Ana',
        apellido_paterno: 'Prueba',
        correo_electronico: 'ana@example.test',
        contrasena: 'PruebaSegura123!',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects role and status changes to the authenticated administrator account', async () => {
    await expect(
      service.changeRole(usuarioId, 2, usuarioId),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.changeStatus(usuarioId, false, usuarioId),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.roles.findUnique).not.toHaveBeenCalled();
    expect(prisma.usuarios.update).not.toHaveBeenCalled();
  });

  it('returns 404 for a missing user', async () => {
    prisma.usuarios.findUnique.mockResolvedValue(null);

    await expect(service.findOne(usuarioId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
