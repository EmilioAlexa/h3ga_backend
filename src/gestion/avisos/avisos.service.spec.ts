import { ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Reloj } from '../../common/fechas';
import { Prisma } from '../../generated/prisma/client';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { AvisosController } from './avisos.controller';
import { AvisosService } from './avisos.service';

const ID = '11111111-1111-4111-8111-111111111111';
const AVISO = '22222222-2222-4222-8222-222222222222';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });

function fila(extra: Record<string, unknown> = {}) {
  return {
    id: AVISO,
    tipo: 'tramite',
    etapa_tramite_id: '33333333-3333-4333-8333-333333333333',
    evento_id: null,
    fecha_alerta: new Date('2026-11-10T05:00:00Z'),
    atendido: false,
    atendido_por: null,
    fecha_atencion: null,
    cliente_id: '44444444-4444-4444-8444-444444444444',
    cliente_nombre: 'Rosa Pérez',
    asesor_id: ID,
    asesor_nombre: 'Elena Rivas',
    titulo: 'Revisión',
    descripcion: null,
    fecha_compromiso: '2026-11-12',
    hora: null,
    numero_paso: '5',
    avance_porcentaje: '40',
    estatus_id: '4',
    ...extra,
  };
}

function montar(filas: unknown[][] = []) {
  const prisma = {
    $executeRaw: jest.fn().mockResolvedValue(0),
    $queryRaw: jest.fn(),
    avisos: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  for (const f of filas) prisma.$queryRaw.mockResolvedValueOnce(f);
  const reloj = new Reloj();
  jest.spyOn(reloj, 'ahora').mockReturnValue(new Date('2026-11-10T23:30:00-05:00'));
  const service = new AvisosService(prisma as never, reloj);
  const sql = (llamada: number, metodo: '$executeRaw' | '$queryRaw'): Prisma.Sql => prisma[metodo].mock.calls[llamada][0];
  return { prisma, reloj, service, sql };
}

describe('AvisosService', () => {
  describe('roles y alcance', () => {
    it.each(['administrador financiero', 'supervisor', 'cualquier otro'])(
      'el rol "%s" recibe ForbiddenException y no toca la base',
      async (rol) => {
        const { service, prisma } = montar();
        await expect(service.listar(usuario(rol), {})).rejects.toBeInstanceOf(ForbiddenException);
        await expect(service.obtenerAviso(usuario(rol), AVISO)).rejects.toBeInstanceOf(ForbiddenException);
        await expect(service.atender(usuario(rol), AVISO)).rejects.toBeInstanceOf(ForbiddenException);
        expect(prisma.$executeRaw).not.toHaveBeenCalled();
        expect(prisma.$queryRaw).not.toHaveBeenCalled();
        expect(prisma.avisos.updateMany).not.toHaveBeenCalled();
      },
    );

    it('un usuario sin rol recibe ForbiddenException', async () => {
      const { service } = montar();
      await expect(service.listar(usuario(), {})).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('asesor: la generación y la consulta filtran por asesor_id con su id como parámetro', async () => {
      const { service, sql } = montar([[]]);
      await service.listar(usuario('asesor'), {});
      for (const s of [sql(0, '$executeRaw'), sql(1, '$executeRaw'), sql(0, '$queryRaw')]) {
        expect(s.sql).toContain('c.asesor_id = ?::uuid');
        expect(s.values).toContain(ID);
      }
    });

    it('auxiliar administrativo: filtra por autorización activa en cliente_auxiliares', async () => {
      const { service, sql } = montar([[]]);
      await service.listar(usuario('auxiliar administrativo'), {});
      for (const s of [sql(0, '$executeRaw'), sql(1, '$executeRaw'), sql(0, '$queryRaw')]) {
        expect(s.sql).toContain('cliente_auxiliares');
        expect(s.sql).toContain('ca_alcance.activo = true');
        expect(s.values).toContain(ID);
      }
    });

    it('administrador: sin filtro por asesor ni por auxiliar', async () => {
      const { service, sql } = montar([[]]);
      await service.listar(usuario('administrador'), {});
      for (const s of [sql(0, '$executeRaw'), sql(1, '$executeRaw'), sql(0, '$queryRaw')]) {
        expect(s.sql).not.toContain('c.asesor_id = ?');
        expect(s.sql).not.toContain('cliente_auxiliares');
        expect(s.values).not.toContain(ID);
      }
    });
  });

  describe('clientes pausados', () => {
    it('la generación de avisos de etapas y de citas excluye clientes pausados', async () => {
      const { service, sql } = montar([[]]);
      await service.listar(usuario('administrador'), {});
      expect(sql(0, '$executeRaw').sql).toContain('INSERT INTO avisos (tipo, etapa_tramite_id, fecha_alerta)');
      expect(sql(0, '$executeRaw').sql).toContain('NOT c.pausado');
      expect(sql(1, '$executeRaw').sql).toContain('INSERT INTO avisos (tipo, evento_id, fecha_alerta)');
      expect(sql(1, '$executeRaw').sql).toContain('NOT c.pausado');
    });

    it('GET /avisos, GET /avisos/:id y atender usan el fragmento común que excluye pausados', async () => {
      const lista = montar([[]]);
      await lista.service.listar(usuario('administrador'), {});
      expect(lista.sql(0, '$queryRaw').sql).toContain('NOT c.pausado');

      const uno = montar([[fila()]]);
      await uno.service.obtenerAviso(usuario('administrador'), AVISO);
      expect(uno.sql(0, '$queryRaw').sql).toContain('NOT c.pausado');

      const atender = montar([[fila()], [fila({ atendido: true })]]);
      await atender.service.atender(usuario('asesor'), AVISO);
      expect(atender.sql(0, '$queryRaw').sql).toContain('NOT c.pausado');
      expect(atender.sql(1, '$queryRaw').sql).toContain('NOT c.pausado');
    });

    it('un aviso de un cliente pausado (la consulta no lo devuelve) da 404 en obtener y en atender, sin actualizar', async () => {
      const uno = montar([[]]);
      await expect(uno.service.obtenerAviso(usuario('administrador'), AVISO)).rejects.toBeInstanceOf(NotFoundException);

      const atender = montar([[]]);
      await expect(atender.service.atender(usuario('asesor'), AVISO)).rejects.toBeInstanceOf(NotFoundException);
      expect(atender.prisma.avisos.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('listar', () => {
    it('genera con la fecha local de Cancún y consulta con la hora fijada por el Reloj', async () => {
      const { service, sql } = montar([[]]);
      await service.listar(usuario('administrador'), {});
      // 23:30 del 10 de noviembre en Cancún es el 11 en UTC: debe usarse el día de Cancún.
      expect(sql(0, '$executeRaw').values).toContain('2026-11-10');
      expect(sql(1, '$executeRaw').values).toContain('2026-11-10');
      expect(sql(0, '$queryRaw').values.some((v) => v instanceof Date && v.toISOString() === '2026-11-11T04:30:00.000Z')).toBe(true);
    });

    it('usa ON CONFLICT parcial con DO NOTHING y ordena por id al insertar', async () => {
      const { service, sql } = montar([[]]);
      await service.listar(usuario('administrador'), {});
      expect(sql(0, '$executeRaw').sql).toContain('ORDER BY et.id');
      expect(sql(0, '$executeRaw').sql).toContain(
        'ON CONFLICT (etapa_tramite_id, fecha_alerta) WHERE etapa_tramite_id IS NOT NULL DO NOTHING',
      );
      expect(sql(1, '$executeRaw').sql).toContain('ORDER BY ev.id');
      expect(sql(1, '$executeRaw').sql).toContain('ON CONFLICT (evento_id, fecha_alerta) WHERE evento_id IS NOT NULL DO NOTHING');
    });

    it('excluye etapas Finalizado, Cancelado y No aplica y limita eventos a pendiente y reagendado', async () => {
      const { service, sql } = montar([[]]);
      await service.listar(usuario('administrador'), {});
      expect(sql(0, '$executeRaw').sql).toContain("NOT IN ('Finalizado', 'Cancelado', 'No aplica')");
      expect(sql(1, '$executeRaw').sql).toContain("IN ('pendiente', 'reagendado')");
      expect(sql(0, '$queryRaw').sql).toContain("NOT IN ('Finalizado', 'Cancelado', 'No aplica')");
      expect(sql(0, '$queryRaw').sql).toContain("IN ('pendiente', 'reagendado')");
    });

    it('conserva los to_char y la alerta a 00:00 de Cancún (compromiso − 2 días)', async () => {
      const { service, sql } = montar([[]]);
      await service.listar(usuario('administrador'), {});
      const consulta = sql(0, '$queryRaw').sql;
      expect(consulta).toContain("to_char(COALESCE(et.fecha_compromiso, ev.fecha), 'YYYY-MM-DD') AS fecha_compromiso");
      expect(consulta).toContain("to_char(ev.hora, 'HH24:MI:SS')");
      expect(consulta).toContain("AT TIME ZONE 'America/Cancun'");
      expect(consulta).toContain('- 2 AS timestamp');
      expect(consulta).toContain('ORDER BY a.fecha_alerta ASC, a.id ASC');
    });

    it('el filtro atendido solo se agrega cuando viene en la consulta', async () => {
      const sin = montar([[]]);
      await sin.service.listar(usuario('administrador'), {});
      expect(sin.sql(0, '$queryRaw').sql).not.toContain('a.atendido = ?');

      const con = montar([[]]);
      await con.service.listar(usuario('administrador'), { atendido: false });
      expect(con.sql(0, '$queryRaw').sql).toContain('a.atendido = ?');
      expect(con.sql(0, '$queryRaw').values).toContain(false);
    });

    it('convierte numero_paso, avance_porcentaje y estatus_id a número y deja los nulos', async () => {
      const { service } = montar([[fila(), fila({ id: 'x', numero_paso: null, avance_porcentaje: null, estatus_id: null })]]);
      const [a, b] = await service.listar(usuario('administrador'), {});
      expect(a).toMatchObject({ numero_paso: 5, avance_porcentaje: 40, estatus_id: 4 });
      expect(b).toMatchObject({ numero_paso: null, avance_porcentaje: null, estatus_id: null });
      expect(Object.keys(a)).toHaveLength(19); // los mismos 19 campos de la respuesta de Isaac
    });
  });

  describe('atender', () => {
    it('marca atendido con el id del usuario y la hora del Reloj, solo si seguía pendiente', async () => {
      const { service, prisma } = montar([[fila()], [fila({ atendido: true })]]);
      const resultado = await service.atender(usuario('asesor'), AVISO);
      expect(prisma.avisos.updateMany).toHaveBeenCalledWith({
        where: { id: AVISO, atendido: false },
        data: { atendido: true, atendido_por: ID, fecha_atencion: new Date('2026-11-11T04:30:00.000Z') },
      });
      expect(resultado.atendido).toBe(true);
    });

    it('el administrador ve los avisos pero no los atiende: 403 sin consultar ni actualizar', async () => {
      const { service, prisma } = montar();
      await expect(service.atender(usuario('administrador'), AVISO)).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(prisma.avisos.updateMany).not.toHaveBeenCalled();
    });

    it('si ya estaba atendido no lo vuelve a actualizar (conserva quién y cuándo)', async () => {
      const { service, prisma } = montar([[fila({ atendido: true })], [fila({ atendido: true })]]);
      await service.atender(usuario('asesor'), AVISO);
      expect(prisma.avisos.updateMany).not.toHaveBeenCalled();
    });
  });
});

describe('AvisosController (roles)', () => {
  const guard = new RolesGuard(new Reflector());
  const contexto = (rol: string): ExecutionContext =>
    ({
      getHandler: () => AvisosController.prototype.listarAvisos,
      getClass: () => AvisosController,
      switchToHttp: () => ({ getRequest: () => ({ user: { id: ID, roles: { nombre: rol } } }) }),
    }) as unknown as ExecutionContext;

  it('declara exactamente asesor, auxiliar administrativo y administrador', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AvisosController)).toEqual(['asesor', 'auxiliar administrativo', 'administrador']);
  });

  it.each(['asesor', 'auxiliar administrativo', 'administrador'])('el rol "%s" pasa el guard', (rol) => {
    expect(guard.canActivate(contexto(rol))).toBe(true);
  });

  describe('atender (PATCH /avisos/:id/atender)', () => {
    const contextoAtender = (rol: string): ExecutionContext =>
      ({
        getHandler: () => AvisosController.prototype.atenderAviso,
        getClass: () => AvisosController,
        switchToHttp: () => ({ getRequest: () => ({ user: { id: ID, roles: { nombre: rol } } }) }),
      }) as unknown as ExecutionContext;

    it('declara solo asesor y auxiliar administrativo', () => {
      expect(Reflect.getMetadata(ROLES_KEY, AvisosController.prototype.atenderAviso)).toEqual(['asesor', 'auxiliar administrativo']);
    });
    it.each(['asesor', 'auxiliar administrativo'])('el rol "%s" pasa el guard', (rol) => {
      expect(guard.canActivate(contextoAtender(rol))).toBe(true);
    });
    it.each(['administrador', 'administrador financiero'])('el rol "%s" recibe 403 en el guard', (rol) => {
      expect(() => guard.canActivate(contextoAtender(rol))).toThrow(ForbiddenException);
    });
  });

  it('administrador financiero recibe 403 en el guard', () => {
    expect(() => guard.canActivate(contexto('administrador financiero'))).toThrow(ForbiddenException);
  });
});
