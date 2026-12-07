import { BadRequestException, ConflictException, ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '../../generated/prisma/client';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { CONTROLADORES_LISTAS } from './diagnostico-listas.controller';
import { DiagnosticoListasService, LLAVE_FORANEA, MENSAJE_SIN_DUENO } from './diagnostico-listas.service';

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const DUENO = '77777777-7777-4777-8777-777777777777';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });
const sqlTexto = (s: Prisma.Sql) => s.strings.join('?');

interface Opciones {
  acceso?: { id: string; pausado: boolean } | null;
  dueno?: string | null;
  pausadoEnBloqueo?: boolean;
  errorAlInsertar?: unknown;
}
function montar(o: Opciones = {}) {
  const acceso = o.acceso === undefined ? { id: CLIENTE, pausado: false } : o.acceso;
  const duenoFila = (o.dueno === undefined ? DUENO : o.dueno) ? { id: o.dueno === undefined ? DUENO : o.dueno } : null;
  const db: Record<string, unknown> = {
    $queryRaw: jest.fn().mockImplementation((s: Prisma.Sql) => (sqlTexto(s).includes('pausado') ? Promise.resolve([{ pausado: o.pausadoEnBloqueo ?? false }]) : Promise.resolve([{ ok: 1 }]))),
    $executeRaw: jest.fn().mockImplementation((s: Prisma.Sql) => (o.errorAlInsertar && sqlTexto(s).startsWith('INSERT') ? Promise.reject(o.errorAlInsertar) : Promise.resolve(1))),
    diagnostico_especializado: { findUnique: jest.fn().mockResolvedValue(duenoFila) },
    analisis_recuperacion_semanas: { findFirst: jest.fn().mockResolvedValue(duenoFila) },
    analisis_modalidad40_retroactivo: { findFirst: jest.fn().mockResolvedValue(duenoFila) },
    clientes: { findFirst: jest.fn().mockResolvedValue(acceso) },
  };
  db.$transaction = jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(db));
  return { db: db as Record<string, jest.Mock> & Record<string, Record<string, jest.Mock>>, service: new DiagnosticoListasService(db as never) };
}

describe('DiagnosticoListasService', () => {
  describe('acceso (solo el asesor)', () => {
    it.each(['auxiliar administrativo', 'administrador', 'administrador financiero', 'supervisor'])('el rol "%s" recibe 403 en leer y reemplazar sin tocar la base', async (rol) => {
      const { service, db } = montar();
      await expect(service.leer(usuario(rol), CLIENTE, 'objetivos')).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.reemplazar(usuario(rol), CLIENTE, 'objetivos', [])).rejects.toBeInstanceOf(ForbiddenException);
      expect(db.clientes.findFirst).not.toHaveBeenCalled();
      expect(db.$transaction).not.toHaveBeenCalled();
    });

    it('cliente ajeno: 404 sin escribir; pausado: se lee y 409 al escribir (también si se pausó durante el bloqueo)', async () => {
      const ajeno = montar({ acceso: null });
      await expect(ajeno.service.leer(usuario('asesor'), CLIENTE, 'objetivos')).rejects.toBeInstanceOf(NotFoundException);
      await expect(ajeno.service.reemplazar(usuario('asesor'), CLIENTE, 'objetivos', [])).rejects.toBeInstanceOf(NotFoundException);
      const pausado = montar({ acceso: { id: CLIENTE, pausado: true } });
      await expect(pausado.service.leer(usuario('asesor'), CLIENTE, 'objetivos')).resolves.toBeDefined();
      await expect(pausado.service.reemplazar(usuario('asesor'), CLIENTE, 'objetivos', [])).rejects.toBeInstanceOf(ConflictException);
      expect(pausado.db.$transaction).not.toHaveBeenCalled();
      const carrera = montar({ pausadoEnBloqueo: true });
      await expect(carrera.service.reemplazar(usuario('asesor'), CLIENTE, 'objetivos', [{ objetivo_id: 1 }])).rejects.toBeInstanceOf(ConflictException);
      expect(carrera.db.$executeRaw).not.toHaveBeenCalled();
    });
  });

  describe('leer', () => {
    it('sin el dueño responde [] sin consultar la tabla; con él, lee la tabla de la lista por la columna del dueño', async () => {
      const sin = montar({ dueno: null });
      expect(await sin.service.leer(usuario('asesor'), CLIENTE, 'objetivos')).toEqual([]);
      expect(sin.db.$queryRaw).not.toHaveBeenCalled();
      const con = montar();
      await con.service.leer(usuario('asesor'), CLIENTE, 'recuperacion-gestiones');
      const sql = con.db.$queryRaw.mock.calls[0][0] as Prisma.Sql;
      expect(sqlTexto(sql)).toBe('SELECT * FROM recuperacion_gestiones WHERE analisis_id = ?::uuid ORDER BY tipo_gestion_id');
      expect(sql.values).toEqual([DUENO]);
    });

    it('el dueño se busca por el cliente del alcance y según el tipo de lista (diagnóstico, recuperación, retroactivo)', async () => {
      const a = montar();
      await a.service.leer(usuario('asesor'), CLIENTE, 'objetivos');
      expect(a.db.diagnostico_especializado.findUnique.mock.calls[0][0].where).toEqual({ cliente_id: CLIENTE });
      await a.service.leer(usuario('asesor'), CLIENTE, 'recuperacion-evidencias');
      expect(a.db.analisis_recuperacion_semanas.findFirst.mock.calls[0][0].where).toEqual({ diagnostico_especializado: { cliente_id: CLIENTE } });
      await a.service.leer(usuario('asesor'), CLIENTE, 'conveniencia-retroactivo');
      expect(a.db.analisis_modalidad40_retroactivo.findFirst.mock.calls[0][0].where).toEqual({ diagnostico_especializado: { cliente_id: CLIENTE } });
    });

    it('las listas sin catálogo salen en el orden de captura (orden_captura) y piden sus columnas una por una (no devuelven orden_captura)', async () => {
      const { service, db } = montar();
      await service.leer(usuario('asesor'), CLIENTE, 'criterios-modalidad-10');
      expect(sqlTexto(db.$queryRaw.mock.calls[0][0] as Prisma.Sql)).toBe('SELECT id, diagnostico_id, criterio, cumple, observaciones FROM modalidad10_criterios WHERE diagnostico_id = ?::uuid ORDER BY orden_captura');
    });

    it('las listas con catálogo siguen ordenadas por su columna del catálogo', async () => {
      const { service, db } = montar();
      await service.leer(usuario('asesor'), CLIENTE, 'objetivos');
      expect(sqlTexto(db.$queryRaw.mock.calls[0][0] as Prisma.Sql)).toBe('SELECT * FROM diagnostico_objetivos WHERE diagnostico_id = ?::uuid ORDER BY objetivo_id');
    });
  });

  describe('reemplazar', () => {
    it('sin el dueño: 409 con el mensaje de qué falta, según la lista; no borra ni inserta', async () => {
      for (const [clave, dueno] of [['objetivos', 'diagnostico'], ['recuperacion-gestiones', 'recuperacion'], ['conveniencia-retroactivo', 'retroactivo']] as const) {
        const { service, db } = montar({ dueno: null });
        await expect(service.reemplazar(usuario('asesor'), CLIENTE, clave, [])).rejects.toThrow(MENSAJE_SIN_DUENO[dueno]);
        expect(db.$executeRaw).not.toHaveBeenCalled();
      }
    });

    it('bloquea al dueño, borra la lista anterior y luego inserta cada elemento con valores como parámetros', async () => {
      const { service, db } = montar();
      await service.reemplazar(usuario('asesor'), CLIENTE, 'objetivos', [{ objetivo_id: 1, detalle_otro: "x'); DROP TABLE clientes;--" }, { objetivo_id: 2 }]);
      const bloqueo = db.$queryRaw.mock.calls.map((c) => sqlTexto(c[0] as Prisma.Sql)).find((s) => s.includes('FOR UPDATE') && s.includes('diagnostico_especializado'));
      expect(bloqueo).toBe('SELECT id FROM diagnostico_especializado WHERE id = ?::uuid FOR UPDATE');
      const ejec = db.$executeRaw.mock.calls.map((c) => c[0] as Prisma.Sql);
      expect(sqlTexto(ejec[0])).toBe('DELETE FROM diagnostico_objetivos WHERE diagnostico_id = ?::uuid');
      expect(ejec[0].values).toEqual([DUENO]);
      expect(sqlTexto(ejec[1])).toBe('INSERT INTO diagnostico_objetivos (diagnostico_id,objetivo_id,detalle_otro) VALUES (?::uuid,?,?)');
      expect(ejec[1].values).toEqual([DUENO, 1, "x'); DROP TABLE clientes;--"]);
      expect(ejec[2].values).toEqual([DUENO, 2, null]);
      expect(ejec).toHaveLength(3);
      expect(sqlTexto(ejec[1])).not.toContain('DROP');
    });

    it('un enumerado se castea a su tipo de la lista blanca; las listas sin catálogo no mandan id (lo genera la base)', async () => {
      const { service, db } = montar();
      await service.reemplazar(usuario('asesor'), CLIENTE, 'criterios-modalidad-40', [{ criterio: 'Edad', cumplimiento: 'cumple' }]);
      const insert = (db.$executeRaw.mock.calls.map((c) => c[0] as Prisma.Sql)).find((s) => sqlTexto(s).startsWith('INSERT'))!;
      expect(sqlTexto(insert)).toBe('INSERT INTO modalidad40_criterios (diagnostico_id,criterio,cumplimiento,observaciones) VALUES (?::uuid,?,?::cumplimiento_criterio,?)');
      expect(sqlTexto(insert)).not.toMatch(/\(id,|, id,/);
    });

    it('[] borra y no inserta; un cuerpo inválido da 400 sin abrir transacción', async () => {
      const vacio = montar();
      await vacio.service.reemplazar(usuario('asesor'), CLIENTE, 'objetivos', []);
      expect(vacio.db.$executeRaw).toHaveBeenCalledTimes(1);
      const mal = montar();
      await expect(mal.service.reemplazar(usuario('asesor'), CLIENTE, 'objetivos', [{ objetivo_id: 'x' }])).rejects.toBeInstanceOf(BadRequestException);
      await expect(mal.service.reemplazar(usuario('asesor'), CLIENTE, 'objetivos', 'no-lista')).rejects.toBeInstanceOf(BadRequestException);
      expect(mal.db.$transaction).not.toHaveBeenCalled();
    });

    it('un id de catálogo inexistente (llave foránea, P2010/23503 o P2003) da 400; los errores desconocidos se propagan', async () => {
      const fk = new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2010', clientVersion: 'x', meta: { driverAdapterError: { cause: { originalCode: '23503' } } } });
      const fkMeta = new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2010', clientVersion: 'x', meta: { code: '23503' } });
      await expect(montar({ errorAlInsertar: fkMeta }).service.reemplazar(usuario('asesor'), CLIENTE, 'objetivos', [{ objetivo_id: 99 }])).rejects.toThrow(LLAVE_FORANEA);
      await expect(montar({ errorAlInsertar: fk }).service.reemplazar(usuario('asesor'), CLIENTE, 'objetivos', [{ objetivo_id: 99 }])).rejects.toThrow(LLAVE_FORANEA);
      const p2003 = new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2003', clientVersion: 'x' });
      await expect(montar({ errorAlInsertar: p2003 }).service.reemplazar(usuario('asesor'), CLIENTE, 'objetivos', [{ objetivo_id: 99 }])).rejects.toBeInstanceOf(BadRequestException);
      const unica = new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2010', clientVersion: 'x', meta: { code: '23505' } });
      await expect(montar({ errorAlInsertar: unica }).service.reemplazar(usuario('asesor'), CLIENTE, 'objetivos', [{ objetivo_id: 1 }])).rejects.toBeInstanceOf(ConflictException);
      await expect(montar({ errorAlInsertar: new Error('boom') }).service.reemplazar(usuario('asesor'), CLIENTE, 'objetivos', [{ objetivo_id: 1 }])).rejects.toThrow('boom');
    });
  });
});

describe('controladores de las listas', () => {
  const guard = new RolesGuard(new Reflector());
  const contexto = (clase: unknown, handler: unknown, rol: string): ExecutionContext =>
    ({ getHandler: () => handler, getClass: () => clase, switchToHttp: () => ({ getRequest: () => ({ user: usuario(rol) }) }) }) as unknown as ExecutionContext;

  it('hay un controlador por lista (11), con ruta propia, nombre propio y solo GET y PUT', () => {
    expect(CONTROLADORES_LISTAS).toHaveLength(11);
    expect(new Set(CONTROLADORES_LISTAS.map((c) => c.name)).size).toBe(11);
    const rutas = CONTROLADORES_LISTAS.map((c) => Reflect.getMetadata('path', c));
    expect(new Set(rutas).size).toBe(11);
    for (const r of rutas) expect(r).toMatch(/^clientes\/:clienteId\/diagnostico\/[a-z0-9-]+$/);
    for (const c of CONTROLADORES_LISTAS) expect(Object.getOwnPropertyNames(c.prototype).filter((n) => n !== 'constructor').sort()).toEqual(['leer', 'reemplazar']);
  });

  it('todas son solo del asesor: auxiliar, administrador y financiero reciben 403', () => {
    for (const c of CONTROLADORES_LISTAS) {
      expect(Reflect.getMetadata(ROLES_KEY, c)).toEqual(['asesor']);
      for (const m of [c.prototype.leer, c.prototype.reemplazar]) {
        expect(guard.canActivate(contexto(c, m, 'asesor'))).toBe(true);
        for (const rol of ['auxiliar administrativo', 'administrador', 'administrador financiero']) expect(() => guard.canActivate(contexto(c, m, rol))).toThrow(ForbiddenException);
      }
    }
  });
});
