import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { Prisma } from '../../generated/prisma/client';
import { UsuariosRutaService } from './usuarios-ruta.service';

const ID = '11111111-1111-4111-8111-111111111111';
const ACTOR = '99999999-9999-4999-8999-999999999999';
const fila = (extra: Record<string, unknown> = {}) => ({
  id: ID,
  tipo_asesor_id: null,
  nombre: 'Ana',
  apellido_paterno: 'Pérez',
  apellido_materno: null,
  correo_electronico: 'ana@example.test',
  activo: true,
  fecha_creacion: new Date('2026-12-01T10:00:00Z'),
  roles: { nombre: 'asesor' },
  ...extra,
});

function armar() {
  const prisma = {
    usuarios: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    roles: { findUnique: jest.fn(), findMany: jest.fn() },
    tipos_asesor: { findUnique: jest.fn(), findMany: jest.fn() },
    contratos: { count: jest.fn().mockResolvedValue(0) },
    clientes: { count: jest.fn().mockResolvedValue(0) },
    cliente_auxiliares: { count: jest.fn().mockResolvedValue(0) },
    tareas_auxiliar: { count: jest.fn().mockResolvedValue(0) },
    // Los administradores activos bloqueados (además del usuario): por defecto uno más.
    $queryRaw: jest.fn().mockResolvedValue([{ id: ID }, { id: 'otro-admin' }]),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(prisma));
  prisma.roles.findUnique.mockImplementation(async ({ where }: { where: { nombre: string } }) => ({ id: { asesor: 3, 'auxiliar administrativo': 4, administrador: 2 }[where.nombre] }));
  prisma.tipos_asesor.findUnique.mockResolvedValue({ id: 5 });
  return { prisma, service: new UsuariosRutaService(prisma as never) };
}
const dtoAlta = (extra: Record<string, unknown> = {}) => ({
  rol_id: 1,
  nombre: 'Ana',
  apellido_paterno: 'Pérez',
  apellido_materno: 'Gómez',
  correo_electronico: ' Ana@Example.Test ',
  contrasena: 'Contrasena-1',
  ...extra,
});

describe('UsuariosRutaService', () => {
  describe('listar y obtener', () => {
    it('lista solo los roles de Ruta (nunca el administrador financiero), con ids de Ruta y sin hash', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findMany.mockResolvedValue([fila(), fila({ id: 'b', roles: { nombre: 'administrador' }, apellido_materno: 'X', tipo_asesor_id: null }), fila({ id: 'c', roles: { nombre: 'auxiliar administrativo' } })]);
      const r = await service.listar({});
      expect(prisma.usuarios.findMany.mock.calls[0][0].where).toEqual({ roles: { nombre: { in: ['asesor', 'auxiliar administrativo', 'administrador'] } } });
      expect(r.map((u) => u.rol_id)).toEqual([1, 3, 2]);
      expect(r[0].apellido_materno).toBe('');
      expect(JSON.stringify(r)).not.toMatch(/hash|password/i);
      expect(prisma.usuarios.findMany.mock.calls[0][0].select.password_hash).toBeUndefined();
    });

    it('el filtro activo se agrega al where', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findMany.mockResolvedValue([]);
      await service.listar({ activo: false });
      expect(prisma.usuarios.findMany.mock.calls[0][0].where).toMatchObject({ activo: false });
    });

    it('un rol fuera del mapa que llegara a la respuesta se trata como inexistente', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findFirst.mockResolvedValue(fila({ roles: { nombre: 'administrador financiero' } }));
      await expect(service.obtener(ID)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('obtener busca restringido a roles de Ruta; sin resultado es 404', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findFirst.mockResolvedValue(null);
      await expect(service.obtener(ID)).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.usuarios.findFirst.mock.calls[0][0].where).toEqual({ id: ID, roles: { nombre: { in: ['asesor', 'auxiliar administrativo', 'administrador'] } } });
    });
  });

  describe('crear', () => {
    it('rol_id que no es de Ruta (4, 0, 999) responde 400 sin consultar ni escribir', async () => {
      const { prisma, service } = armar();
      for (const rol_id of [4, 0, 999, -1]) {
        await expect(service.crear(dtoAlta({ rol_id }) as never)).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(prisma.usuarios.create).not.toHaveBeenCalled();
      expect(prisma.roles.findUnique).not.toHaveBeenCalled();
    });

    it('traduce el id de Ruta al rol de la base, normaliza el correo, hashea con costo 10 y guarda NULL en el apellido materno vacío', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findFirst.mockResolvedValue(null);
      prisma.usuarios.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => fila({ roles: { nombre: 'auxiliar administrativo' }, correo_electronico: data.correo_electronico }));
      const r = await service.crear(dtoAlta({ rol_id: 2, apellido_materno: '  ' }) as never);
      const data = prisma.usuarios.create.mock.calls[0][0].data;
      expect(data).toMatchObject({ rol_id: 4, correo_electronico: 'ana@example.test', apellido_materno: null, tipo_asesor_id: null, activo: true });
      expect(data.password_hash).toMatch(/^\$2[aby]\$10\$/);
      expect(await bcrypt.compare('Contrasena-1', data.password_hash)).toBe(true);
      expect(data.contrasena).toBeUndefined();
      expect(r.rol_id).toBe(2);
      expect(JSON.stringify(r)).not.toMatch(/hash|password|Contrasena/i);
    });

    it('tipo_asesor_id solo para asesor y debe existir', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findFirst.mockResolvedValue(null);
      await expect(service.crear(dtoAlta({ rol_id: 2, tipo_asesor_id: 5 }) as never)).rejects.toThrow(/solo aplica a usuarios con rol asesor/);
      await expect(service.crear(dtoAlta({ rol_id: 3, tipo_asesor_id: 5 }) as never)).rejects.toBeInstanceOf(BadRequestException);
      prisma.tipos_asesor.findUnique.mockResolvedValue(null);
      await expect(service.crear(dtoAlta({ tipo_asesor_id: 5 }) as never)).rejects.toThrow(/no existe/);
      expect(prisma.usuarios.create).not.toHaveBeenCalled();
    });

    it('correo ya usado (búsqueda sin distinguir mayúsculas) es 409; también si la base lo rechaza (P2002)', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findFirst.mockResolvedValueOnce({ id: 'otro' });
      await expect(service.crear(dtoAlta() as never)).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.usuarios.findFirst.mock.calls[0][0].where.correo_electronico).toEqual({ equals: 'ana@example.test', mode: 'insensitive' });
      prisma.usuarios.findFirst.mockResolvedValue(null);
      prisma.usuarios.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
      await expect(service.crear(dtoAlta() as never)).rejects.toBeInstanceOf(ConflictException);
    });

    it('otros errores de la base no se disfrazan de 409', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findFirst.mockResolvedValue(null);
      prisma.usuarios.create.mockRejectedValue(new Error('caída'));
      await expect(service.crear(dtoAlta() as never)).rejects.toThrow('caída');
    });
  });

  describe('actualizar', () => {
    it('sin ningún campo es 400', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findFirst.mockResolvedValue(fila());
      await expect(service.actualizar(ID, {}, ACTOR)).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.usuarios.update).not.toHaveBeenCalled();
    });

    it('rol_id que no es de Ruta (4, 0, 999) es 400 y no escribe ni abre transacción', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findFirst.mockResolvedValue(fila());
      for (const rol_id of [4, 0, 999]) await expect(service.actualizar(ID, { rol_id, nombre: 'X' }, ACTOR)).rejects.toThrow(/rol_id no existe/);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.usuarios.update).not.toHaveBeenCalled();
    });

    it('el mismo rol y el mismo estado no cambian nada: sin transacción ni bloqueo', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findFirst.mockResolvedValue(fila());
      prisma.usuarios.update.mockResolvedValue(fila({ nombre: 'X' }));
      await expect(service.actualizar(ID, { rol_id: 1, activo: true, nombre: 'X' }, ACTOR)).resolves.toMatchObject({ rol_id: 1, nombre: 'X' });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    describe('cambio de rol y de estado', () => {
      const dataEscrita = (prisma: ReturnType<typeof armar>['prisma']) => prisma.usuarios.update.mock.calls[0][0].data;

      it('uno mismo: cambiar el propio rol o estado es 400 sin abrir transacción; mandar los mismos valores se acepta', async () => {
        const { prisma, service } = armar();
        prisma.usuarios.findFirst.mockResolvedValue(fila({ id: ACTOR, roles: { nombre: 'administrador' } }));
        await expect(service.actualizar(ACTOR, { activo: false }, ACTOR)).rejects.toThrow(/propio rol ni su propio estado/);
        await expect(service.actualizar(ACTOR, { rol_id: 1 }, ACTOR)).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma.$transaction).not.toHaveBeenCalled();
        prisma.usuarios.update.mockResolvedValue(fila({ id: ACTOR, roles: { nombre: 'administrador' } }));
        await expect(service.actualizar(ACTOR, { rol_id: 3, activo: true, nombre: 'Yo' }, ACTOR)).resolves.toMatchObject({ rol_id: 3 });
      });

      it('desactivar y reactivar a un asesor o auxiliar con datos asociados se permite: solo escribe activo, sin contar nada', async () => {
        const { prisma, service } = armar();
        prisma.usuarios.findFirst.mockResolvedValue(fila({ activo: true }));
        prisma.usuarios.update.mockResolvedValue(fila({ activo: false }));
        prisma.clientes.count.mockResolvedValue(9);
        prisma.contratos.count.mockResolvedValue(9);
        await expect(service.actualizar(ID, { activo: false }, ACTOR)).resolves.toMatchObject({ activo: false });
        expect(dataEscrita(prisma)).toEqual({ activo: false });
        prisma.usuarios.update.mockClear();
        prisma.usuarios.findFirst.mockResolvedValue(fila({ activo: false, roles: { nombre: 'auxiliar administrativo' } }));
        prisma.usuarios.update.mockResolvedValue(fila({ activo: true }));
        await service.actualizar(ID, { activo: true }, ACTOR);
        expect(dataEscrita(prisma)).toEqual({ activo: true });
        for (const c of [prisma.clientes.count, prisma.contratos.count, prisma.cliente_auxiliares.count, prisma.tareas_auxiliar.count]) expect(c).not.toHaveBeenCalled();
      });

      it('bloquea las filas (FOR UPDATE) del usuario y de los administradores activos antes de escribir', async () => {
        const { prisma, service } = armar();
        const orden: string[] = [];
        prisma.$queryRaw.mockImplementation(async (...args: unknown[]) => {
          orden.push('bloqueo');
          expect((args[0] as string[]).join('?')).toMatch(/FOR UPDATE/);
          return [{ id: ID }, { id: 'otro-admin' }];
        });
        prisma.usuarios.findFirst.mockResolvedValue(fila({ activo: true }));
        prisma.usuarios.update.mockImplementation(async () => (orden.push('update'), fila({ activo: false })));
        await service.actualizar(ID, { activo: false }, ACTOR);
        expect(orden).toEqual(['bloqueo', 'update']);
      });

      describe('último administrador', () => {
        const admin = (extra: Record<string, unknown> = {}) => fila({ roles: { nombre: 'administrador' }, ...extra });

        it('desactivar a un administrador activo sin otros administradores activos es 409 y no escribe', async () => {
          const { prisma, service } = armar();
          prisma.$queryRaw.mockResolvedValue([{ id: ID }]);
          prisma.usuarios.findFirst.mockResolvedValue(admin());
          await expect(service.actualizar(ID, { activo: false }, ACTOR)).rejects.toThrow(/sin administradores activos/);
          await expect(service.actualizar(ID, { activo: false }, ACTOR)).rejects.toBeInstanceOf(ConflictException);
          expect(prisma.usuarios.update).not.toHaveBeenCalled();
        });

        it('quitarle el rol de administrador al último activo también es 409', async () => {
          const { prisma, service } = armar();
          prisma.$queryRaw.mockResolvedValue([{ id: ID }]);
          prisma.usuarios.findFirst.mockResolvedValue(admin());
          await expect(service.actualizar(ID, { rol_id: 2 }, ACTOR)).rejects.toThrow(/sin administradores activos/);
          expect(prisma.usuarios.update).not.toHaveBeenCalled();
        });

        it('con otro administrador activo se permite desactivar y cambiar de rol', async () => {
          const { prisma, service } = armar();
          prisma.usuarios.findFirst.mockResolvedValue(admin());
          prisma.usuarios.update.mockResolvedValue(admin({ activo: false }));
          await service.actualizar(ID, { activo: false }, ACTOR);
          expect(dataEscrita(prisma)).toEqual({ activo: false });
          prisma.usuarios.update.mockClear();
          prisma.usuarios.update.mockResolvedValue(fila({ roles: { nombre: 'auxiliar administrativo' } }));
          await service.actualizar(ID, { rol_id: 2 }, ACTOR);
          expect(dataEscrita(prisma).roles).toEqual({ connect: { id: 4 } });
        });

        it('un administrador ya inactivo se puede reactivar o reasignar aunque no haya otros activos', async () => {
          const { prisma, service } = armar();
          prisma.$queryRaw.mockResolvedValue([{ id: ID }]);
          prisma.usuarios.findFirst.mockResolvedValue(admin({ activo: false }));
          prisma.usuarios.update.mockResolvedValue(admin({ activo: true }));
          await expect(service.actualizar(ID, { activo: true }, ACTOR)).resolves.toMatchObject({ activo: true });
          await expect(service.actualizar(ID, { rol_id: 1 }, ACTOR)).resolves.toBeDefined();
        });

        it('promover a un asesor sin datos a administrador no depende del conteo de administradores', async () => {
          const { prisma, service } = armar();
          prisma.$queryRaw.mockResolvedValue([{ id: ID }]);
          prisma.usuarios.findFirst.mockResolvedValue(fila());
          prisma.usuarios.update.mockResolvedValue(admin());
          await expect(service.actualizar(ID, { rol_id: 3 }, ACTOR)).resolves.toMatchObject({ rol_id: 3 });
          expect(dataEscrita(prisma).roles).toEqual({ connect: { id: 2 } });
        });
      });

      describe('cambio de rol de un asesor', () => {
        it('con clientes es 409 y no escribe', async () => {
          const { prisma, service } = armar();
          prisma.usuarios.findFirst.mockResolvedValue(fila());
          prisma.clientes.count.mockResolvedValue(1);
          await expect(service.actualizar(ID, { rol_id: 2 }, ACTOR)).rejects.toThrow(/tiene clientes o contratos/);
          await expect(service.actualizar(ID, { rol_id: 2 }, ACTOR)).rejects.toBeInstanceOf(ConflictException);
          expect(prisma.clientes.count).toHaveBeenCalledWith({ where: { asesor_id: ID } });
          expect(prisma.usuarios.update).not.toHaveBeenCalled();
        });

        it('con contratos (sin clientes) es 409', async () => {
          const { prisma, service } = armar();
          prisma.usuarios.findFirst.mockResolvedValue(fila());
          prisma.contratos.count.mockResolvedValue(3);
          await expect(service.actualizar(ID, { rol_id: 3 }, ACTOR)).rejects.toBeInstanceOf(ConflictException);
          expect(prisma.contratos.count).toHaveBeenCalledWith({ where: { asesor_id: ID } });
          expect(prisma.usuarios.update).not.toHaveBeenCalled();
        });

        it('sin clientes ni contratos: cambia el rol, traduce el id de Ruta y pone tipo_asesor_id en NULL', async () => {
          const { prisma, service } = armar();
          prisma.usuarios.findFirst.mockResolvedValue(fila({ tipo_asesor_id: 5 }));
          prisma.usuarios.update.mockResolvedValue(fila({ roles: { nombre: 'auxiliar administrativo' }, tipo_asesor_id: null }));
          await expect(service.actualizar(ID, { rol_id: 2 }, ACTOR)).resolves.toMatchObject({ rol_id: 2, tipo_asesor_id: null });
          expect(dataEscrita(prisma)).toEqual({ roles: { connect: { id: 4 } }, tipos_asesor: { disconnect: true } });
        });

        it('al salir de asesor un tipo_asesor_id distinto de null en el mismo cuerpo es 400', async () => {
          const { prisma, service } = armar();
          prisma.usuarios.findFirst.mockResolvedValue(fila());
          await expect(service.actualizar(ID, { rol_id: 2, tipo_asesor_id: 5 }, ACTOR)).rejects.toThrow(/solo aplica a usuarios con rol asesor/);
          expect(prisma.usuarios.update).not.toHaveBeenCalled();
        });
      });

      describe('cambio de rol de un auxiliar', () => {
        const aux = (extra: Record<string, unknown> = {}) => fila({ roles: { nombre: 'auxiliar administrativo' }, ...extra });

        it('con autorizaciones activas es 409', async () => {
          const { prisma, service } = armar();
          prisma.usuarios.findFirst.mockResolvedValue(aux());
          prisma.cliente_auxiliares.count.mockResolvedValue(2);
          await expect(service.actualizar(ID, { rol_id: 1 }, ACTOR)).rejects.toThrow(/autorizaciones activas o tareas abiertas/);
          expect(prisma.cliente_auxiliares.count).toHaveBeenCalledWith({ where: { auxiliar_id: ID, activo: true } });
          expect(prisma.usuarios.update).not.toHaveBeenCalled();
        });

        it('con tareas abiertas (todas menos validada y cancelada) es 409', async () => {
          const { prisma, service } = armar();
          prisma.usuarios.findFirst.mockResolvedValue(aux());
          prisma.tareas_auxiliar.count.mockResolvedValue(1);
          await expect(service.actualizar(ID, { rol_id: 3 }, ACTOR)).rejects.toBeInstanceOf(ConflictException);
          expect(prisma.tareas_auxiliar.count).toHaveBeenCalledWith({ where: { auxiliar_id: ID, estatus: { notIn: ['validada', 'cancelada'] } } });
        });

        it('sin autorizaciones ni tareas abiertas: cambia a asesor y acepta tipo_asesor_id en el mismo cuerpo', async () => {
          const { prisma, service } = armar();
          prisma.usuarios.findFirst.mockResolvedValue(aux());
          prisma.usuarios.update.mockResolvedValue(fila({ tipo_asesor_id: 5 }));
          await service.actualizar(ID, { rol_id: 1, tipo_asesor_id: 5 }, ACTOR);
          expect(dataEscrita(prisma)).toEqual({ roles: { connect: { id: 3 } }, tipos_asesor: { connect: { id: 5 } } });
          expect(prisma.contratos.count).not.toHaveBeenCalled();
        });
      });

      it('el financiero (fuera de Ruta) es 404 también al cambiar rol o estado: sin transacción ni escritura', async () => {
        const { prisma, service } = armar();
        prisma.usuarios.findFirst.mockResolvedValue(null);
        await expect(service.actualizar(ID, { activo: false }, ACTOR)).rejects.toBeInstanceOf(NotFoundException);
        await expect(service.actualizar(ID, { rol_id: 3 }, ACTOR)).rejects.toBeInstanceOf(NotFoundException);
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(prisma.usuarios.update).not.toHaveBeenCalled();
      });

      it('si el usuario cambió entre la lectura y el bloqueo, decide con el estado vigente (ya inactivo: no hay cambio de estado)', async () => {
        const { prisma, service } = armar();
        prisma.usuarios.findFirst.mockResolvedValueOnce(fila({ activo: true })).mockResolvedValue(fila({ activo: false }));
        prisma.usuarios.update.mockResolvedValue(fila({ activo: false, nombre: 'N' }));
        await service.actualizar(ID, { activo: false, nombre: 'N' }, ACTOR);
        expect(dataEscrita(prisma)).toEqual({ nombre: 'N' });
      });
    });

    it('solo escribe datos: nunca rol, activo ni contraseña, aunque lleguen iguales', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findFirst.mockResolvedValue(fila());
      prisma.usuarios.update.mockResolvedValue(fila());
      await service.actualizar(ID, { rol_id: 1, activo: true, nombre: 'N', apellido_materno: '' }, ACTOR);
      const data = prisma.usuarios.update.mock.calls[0][0].data;
      expect(Object.keys(data).sort()).toEqual(['apellido_materno', 'nombre']);
      expect(data.apellido_materno).toBeNull();
    });

    it('correo: se normaliza, no choca consigo mismo y otro usuario con él es 409', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findFirst.mockResolvedValueOnce(fila()); // buscar
      prisma.usuarios.update.mockResolvedValue(fila());
      await service.actualizar(ID, { correo_electronico: ' ANA@example.test ' }, ACTOR); // mismo correo, otras mayúsculas
      expect(prisma.usuarios.findFirst).toHaveBeenCalledTimes(1); // sin comprobación de duplicado
      expect(prisma.usuarios.update.mock.calls[0][0].data.correo_electronico).toBe('ana@example.test');
      prisma.usuarios.findFirst.mockResolvedValueOnce(fila()).mockResolvedValueOnce({ id: 'otro' });
      await expect(service.actualizar(ID, { correo_electronico: 'otra@example.test' }, ACTOR)).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.usuarios.findFirst.mock.calls.at(-1)![0].where).toMatchObject({ id: { not: ID } });
    });

    it('tipo_asesor_id: conecta, desconecta con null y se rechaza si el usuario no es asesor', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findFirst.mockResolvedValue(fila());
      prisma.usuarios.update.mockResolvedValue(fila({ tipo_asesor_id: 5 }));
      await service.actualizar(ID, { tipo_asesor_id: 5 }, ACTOR);
      expect(prisma.usuarios.update.mock.calls[0][0].data.tipos_asesor).toEqual({ connect: { id: 5 } });
      await service.actualizar(ID, { tipo_asesor_id: null }, ACTOR);
      expect(prisma.usuarios.update.mock.calls[1][0].data.tipos_asesor).toEqual({ disconnect: true });
      prisma.usuarios.findFirst.mockResolvedValue(fila({ roles: { nombre: 'auxiliar administrativo' } }));
      await expect(service.actualizar(ID, { tipo_asesor_id: 5 }, ACTOR)).rejects.toBeInstanceOf(BadRequestException);
    });

    describe('tipo_asesor_id con contratos asociados', () => {
      const conTipo = (tipo: number | null) => fila({ tipo_asesor_id: tipo });

      it('con contratos, un valor distinto del actual (incluido quitarlo con null) es 409 y no escribe', async () => {
        const { prisma, service } = armar();
        prisma.usuarios.findFirst.mockResolvedValue(conTipo(5));
        prisma.tipos_asesor.findUnique.mockResolvedValue({ id: 6 });
        prisma.contratos.count.mockResolvedValue(2);
        await expect(service.actualizar(ID, { tipo_asesor_id: 6 }, ACTOR)).rejects.toThrow(/ya tiene contratos asociados/);
        await expect(service.actualizar(ID, { tipo_asesor_id: 6 }, ACTOR)).rejects.toBeInstanceOf(ConflictException);
        await expect(service.actualizar(ID, { tipo_asesor_id: null }, ACTOR)).rejects.toBeInstanceOf(ConflictException);
        expect(prisma.contratos.count).toHaveBeenCalledWith({ where: { asesor_id: ID } });
        expect(prisma.usuarios.update).not.toHaveBeenCalled();
      });

      it('con contratos, el mismo valor se permite (y ni siquiera consulta los contratos); también otros campos sin tipo', async () => {
        const { prisma, service } = armar();
        prisma.usuarios.findFirst.mockResolvedValue(conTipo(5));
        prisma.usuarios.update.mockResolvedValue(conTipo(5));
        prisma.contratos.count.mockResolvedValue(3);
        await expect(service.actualizar(ID, { tipo_asesor_id: 5, nombre: 'N' }, ACTOR)).resolves.toMatchObject({ tipo_asesor_id: 5 });
        await expect(service.actualizar(ID, { nombre: 'Otro' }, ACTOR)).resolves.toBeDefined();
        expect(prisma.contratos.count).not.toHaveBeenCalled();
        expect(prisma.usuarios.update).toHaveBeenCalledTimes(2);
      });

      it('sin contratos, el cambio se permite (de un valor a otro, de null a un valor y a null)', async () => {
        const { prisma, service } = armar();
        prisma.usuarios.update.mockResolvedValue(conTipo(6));
        prisma.contratos.count.mockResolvedValue(0);
        prisma.usuarios.findFirst.mockResolvedValue(conTipo(5));
        await service.actualizar(ID, { tipo_asesor_id: 6 }, ACTOR);
        prisma.usuarios.findFirst.mockResolvedValue(conTipo(null));
        await service.actualizar(ID, { tipo_asesor_id: 6 }, ACTOR);
        prisma.usuarios.findFirst.mockResolvedValue(conTipo(5));
        await service.actualizar(ID, { tipo_asesor_id: null }, ACTOR);
        expect(prisma.contratos.count).toHaveBeenCalledTimes(3);
        expect(prisma.usuarios.update).toHaveBeenCalledTimes(3);
      });

      it('con contratos, de null a un valor también es un cambio (409)', async () => {
        const { prisma, service } = armar();
        prisma.usuarios.findFirst.mockResolvedValue(conTipo(null));
        prisma.contratos.count.mockResolvedValue(1);
        await expect(service.actualizar(ID, { tipo_asesor_id: 5 }, ACTOR)).rejects.toBeInstanceOf(ConflictException);
      });

      it('la validación del tipo (400) va antes que la regla de contratos', async () => {
        const { prisma, service } = armar();
        prisma.usuarios.findFirst.mockResolvedValue(conTipo(5));
        prisma.tipos_asesor.findUnique.mockResolvedValue(null);
        prisma.contratos.count.mockResolvedValue(4);
        await expect(service.actualizar(ID, { tipo_asesor_id: 99 }, ACTOR)).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma.contratos.count).not.toHaveBeenCalled();
      });

      it('en el alta no se consultan contratos', async () => {
        const { prisma, service } = armar();
        prisma.usuarios.findFirst.mockResolvedValue(null);
        prisma.usuarios.create.mockResolvedValue(fila({ tipo_asesor_id: 5 }));
        await service.crear(dtoAlta({ tipo_asesor_id: 5 }) as never);
        expect(prisma.contratos.count).not.toHaveBeenCalled();
      });
    });

    it('un usuario fuera de Ruta (financiero) no se edita: 404 sin escribir', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findFirst.mockResolvedValue(null);
      await expect(service.actualizar(ID, { nombre: 'X' }, ACTOR)).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.usuarios.update).not.toHaveBeenCalled();
    });
  });

  describe('restablecerContrasena', () => {
    it('guarda un hash bcrypt de costo 12 solo de password_hash', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findFirst.mockResolvedValue(fila());
      prisma.usuarios.update.mockResolvedValue({});
      await expect(service.restablecerContrasena(ID, 'Clave-Nueva-99')).resolves.toBeUndefined();
      const { where, data } = prisma.usuarios.update.mock.calls[0][0];
      expect(where).toEqual({ id: ID });
      expect(Object.keys(data)).toEqual(['password_hash']);
      expect(data.password_hash).toMatch(/^\$2[aby]\$12\$/);
      expect(await bcrypt.compare('Clave-Nueva-99', data.password_hash)).toBe(true);
    });

    it('un usuario fuera de Ruta o inexistente es 404 y no escribe', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findFirst.mockResolvedValue(null);
      await expect(service.restablecerContrasena(ID, 'Clave-Nueva-99')).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.usuarios.update).not.toHaveBeenCalled();
    });
  });

  describe('catálogos y auxiliares', () => {
    it('auxiliares: solo rol auxiliar administrativo, sin campos de acceso y con "" en el apellido materno nulo', async () => {
      const { prisma, service } = armar();
      prisma.usuarios.findMany.mockResolvedValue([{ id: 'a', nombre: 'A', apellido_paterno: 'B', apellido_materno: null, correo_electronico: 'a@b.c', activo: true }]);
      const r = await service.listarAuxiliares();
      expect(prisma.usuarios.findMany.mock.calls[0][0].where).toEqual({ roles: { nombre: 'auxiliar administrativo' } });
      expect(Object.keys(prisma.usuarios.findMany.mock.calls[0][0].select).sort()).toEqual(['activo', 'apellido_materno', 'apellido_paterno', 'correo_electronico', 'id', 'nombre']);
      expect(r[0].apellido_materno).toBe('');
    });

    it('roles: ids de Ruta ordenados, etiquetas de Isaac y sin el financiero', async () => {
      const { prisma, service } = armar();
      prisma.roles.findMany.mockResolvedValue([{ nombre: 'administrador', descripcion: null }, { nombre: 'asesor', descripcion: 'd' }, { nombre: 'auxiliar administrativo', descripcion: null }]);
      const r = await service.listarRoles();
      expect(prisma.roles.findMany.mock.calls[0][0].where).toEqual({ nombre: { in: ['asesor', 'auxiliar administrativo', 'administrador'] } });
      expect(r.map((x) => [x.id, x.nombre])).toEqual([[1, 'Asesor'], [2, 'Auxiliar Administrativo'], [3, 'Supervisor Operativo (Admin)']]);
    });

    it('tipos de asesor: solo lectura ordenada por id', async () => {
      const { prisma, service } = armar();
      prisma.tipos_asesor.findMany.mockResolvedValue([{ id: 1, nombre: 'N', descripcion: null, activo: true }]);
      expect(await service.listarTiposAsesor()).toEqual([{ id: 1, nombre: 'N', descripcion: null, activo: true }]);
      expect(prisma.tipos_asesor.findMany.mock.calls[0][0].orderBy).toEqual({ id: 'asc' });
    });
  });
});
