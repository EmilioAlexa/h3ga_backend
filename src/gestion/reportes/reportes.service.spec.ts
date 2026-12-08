import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ReportesService } from './reportes.service';

const ID = '11111111-1111-4111-8111-111111111111';
const usuario = (nombre: string) => ({ id: ID, roles: { nombre } });
// 2026-11-15 es domingo; 09:00 en Cancún (UTC-5).
const AHORA = new Date('2026-11-15T14:00:00Z');

interface Consulta { sql: string; values: unknown[] }

function fixture(respuestas: { conteos?: unknown[]; finalizadosTotal?: unknown[]; finalizadosLista?: unknown[]; vencimientosConteo?: unknown[]; vencimientosLista?: unknown[]; nuevos?: unknown[] } = {}) {
  const consultas: Consulta[] = [];
  const prisma = {
    $queryRaw: jest.fn(async (query: { strings: string[]; values: unknown[] }) => {
      const sql = query.strings.join('?');
      consultas.push({ sql, values: query.values });
      if (sql.includes('FROM estatus_tramite ORDER BY id')) return [{ nombre: 'Por iniciar' }, { nombre: 'Finalizado' }, { nombre: 'Bloqueado' }];
      if (sql.includes('FROM etapas_proceso WHERE')) return [{ numero_paso: 0, nombre: 'Diagnóstico inicial' }, { numero_paso: 1, nombre: 'Diagnóstico especializado' }];
      if (sql.includes('GROUP BY ep.numero_paso, es.nombre')) return respuestas.conteos ?? [];
      if (sql.includes('SELECT COUNT(*) AS total')) return respuestas.finalizadosTotal ?? [{ total: 0n }];
      if (sql.includes("to_char(et.fecha_completada")) return respuestas.finalizadosLista ?? [];
      if (sql.includes('AS vencidos')) return respuestas.vencimientosConteo ?? [{ vencidos: 0n, por_vencer: 0n }];
      if (sql.includes("to_char(et.fecha_compromiso")) return respuestas.vencimientosLista ?? [];
      if (sql.includes('FROM clientes c') && sql.includes('regimen_principal')) return respuestas.nuevos ?? [];
      throw new Error(`consulta inesperada: ${sql}`);
    }),
  };
  const service = new ReportesService(prisma as never, { ahora: () => AHORA } as never);
  const con = (fragmento: string) => consultas.filter((q) => q.sql.includes(fragmento));
  return { service, prisma, consultas, con };
}
// Consultas que deben llevar el alcance del usuario (todas menos los catálogos de estatus y etapas).
const CON_ALCANCE = ['GROUP BY ep.numero_paso, es.nombre', 'SELECT COUNT(*) AS total', "to_char(et.fecha_completada", 'AS vencidos', "to_char(et.fecha_compromiso", 'regimen_principal'];

describe('ReportesService', () => {
  describe('acceso por rol', () => {
    it.each(['auxiliar administrativo', 'administrador financiero', 'desconocido'])('rechaza %s con 403 sin consultar la base', async (rol) => {
      const { service, prisma } = fixture();
      await expect(service.generar(usuario(rol), { periodo: 'mensual' })).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });
    it('rechaza a un usuario sin rol', async () => {
      const { service } = fixture();
      await expect(service.generar({ id: ID } as never, { periodo: 'mensual' })).rejects.toBeInstanceOf(ForbiddenException);
    });
    it('el asesor limita todas las consultas a sus clientes y se serializa como asesor', async () => {
      const { service, con, consultas } = fixture();
      const r = await service.generar(usuario('asesor'), { periodo: 'mensual' });
      expect(r.alcance).toBe('asesor');
      expect(consultas).toHaveLength(8);
      for (const f of CON_ALCANCE) {
        const [q] = con(f);
        expect(q.sql).toContain('c.asesor_id = ?::uuid');
        expect(q.values).toContain(ID);
      }
      expect(con('FROM estatus_tramite ORDER BY id')[0].sql).not.toContain('asesor_id');
    });
    it('el administrador ve todos los clientes y se serializa como supervisor', async () => {
      const { service, con } = fixture();
      const r = await service.generar(usuario('administrador'), { periodo: 'mensual' });
      expect(r.alcance).toBe('supervisor');
      for (const f of CON_ALCANCE) {
        const [q] = con(f);
        expect(q.sql).not.toContain('asesor_id =');
        expect(q.sql).toContain('AND TRUE');
        expect(q.values).not.toContain(ID);
      }
    });
  });

  describe('periodo y fecha', () => {
    it.each([
      ['semanal', '2026-11-09', '2026-11-15'],
      ['mensual', '2026-11-01', '2026-11-30'],
      ['trimestral', '2026-10-01', '2026-12-31'],
    ] as const)('periodo %s sin fecha usa el que contiene a hoy (2026-11-15)', async (periodo, desde, hasta) => {
      const { service, con } = fixture();
      const r = await service.generar(usuario('administrador'), { periodo });
      expect([r.periodo, r.desde, r.hasta, r.hoy]).toEqual([periodo, desde, hasta, '2026-11-15']);
      expect(con("to_char(et.fecha_completada")[0].values).toEqual(expect.arrayContaining([desde, hasta]));
      expect(con('regimen_principal')[0].values).toEqual(expect.arrayContaining([desde, hasta]));
    });
    it('usa la fecha indicada y no la de hoy para el rango, pero hoy sigue siendo la fecha del Reloj', async () => {
      const { service } = fixture();
      const r = await service.generar(usuario('administrador'), { periodo: 'trimestral', fecha: '2026-12-31' });
      expect([r.desde, r.hasta, r.hoy]).toEqual(['2026-10-01', '2026-12-31', '2026-11-15']);
    });
    it.each(['2026-02-30', '2026-13-01', '2026-11-1'])('rechaza la fecha %s con 400', async (fecha) => {
      const { service, prisma } = fixture();
      await expect(service.generar(usuario('asesor'), { periodo: 'mensual', fecha })).rejects.toThrow(new BadRequestException('fecha no es una fecha válida (AAAA-MM-DD).'));
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });
    it('la medianoche de Cancún cuenta como el día local, no el UTC', async () => {
      const { prisma } = fixture();
      const service = new ReportesService(prisma as never, { ahora: () => new Date('2026-11-16T03:30:00Z') } as never);
      expect((await service.generar(usuario('asesor'), { periodo: 'semanal' })).hoy).toBe('2026-11-15');
    });
  });

  describe('SQL de cada sección', () => {
    it('limita a las etapas 0 a 4 con <= y a 10 filas por lista', async () => {
      const { service, con } = fixture();
      await service.generar(usuario('administrador'), { periodo: 'mensual' });
      for (const f of ['GROUP BY ep.numero_paso, es.nombre', "to_char(et.fecha_completada", 'AS vencidos', "to_char(et.fecha_compromiso"]) {
        const [q] = con(f);
        expect(q.sql).toContain('ep.numero_paso <= ?');
        expect(q.values).toContain(4);
      }
      expect(con('FROM etapas_proceso WHERE')[0].sql).toContain('numero_paso <= ?');
      expect(con('FROM etapas_proceso WHERE')[0].values).toEqual([4]);
      for (const f of ["to_char(et.fecha_completada", "to_char(et.fecha_compromiso"]) {
        const [q] = con(f);
        expect(q.sql).toContain('LIMIT ?');
        expect(q.values).toContain(10);
      }
    });
    it('finalizados: BETWEEN inclusivo sobre fecha_completada, solo Finalizado y orden estable', async () => {
      const { service, con } = fixture();
      await service.generar(usuario('administrador'), { periodo: 'semanal' });
      for (const q of [...con('SELECT COUNT(*) AS total'), ...con("to_char(et.fecha_completada")]) {
        expect(q.sql).toContain('et.fecha_completada BETWEEN ?::date AND ?::date');
        expect(q.sql).toContain("es.nombre = 'Finalizado'");
        expect(q.values).toEqual(expect.arrayContaining(['2026-11-09', '2026-11-15']));
      }
      expect(con("to_char(et.fecha_completada")[0].sql).toContain('ORDER BY et.fecha_completada DESC, c.id ASC, ep.numero_paso ASC');
    });
    it('vencimientos: vencido es < hoy, por vencer llega hasta hoy + 2 días y se excluyen los estatus sin pendiente', async () => {
      const { service, con } = fixture();
      await service.generar(usuario('administrador'), { periodo: 'semanal' });
      const [conteo] = con('AS vencidos');
      expect(conteo.sql).toContain('FILTER (WHERE et.fecha_compromiso < ?::date) AS vencidos');
      expect(conteo.sql).toContain('FILTER (WHERE et.fecha_compromiso >= ?::date) AS por_vencer');
      expect(conteo.sql).toContain('et.fecha_compromiso <= ?::date');
      expect(conteo.sql).toContain('et.fecha_compromiso IS NOT NULL');
      expect(conteo.sql).toContain('es.nombre NOT IN (?,?,?)');
      expect(conteo.values).toEqual(expect.arrayContaining(['Finalizado', 'Cancelado', 'No aplica', '2026-11-15', '2026-11-17']));
      const [lista] = con("to_char(et.fecha_compromiso");
      expect(lista.sql).toContain("CASE WHEN et.fecha_compromiso < ?::date THEN 'vencido' ELSE 'por_vencer' END");
      expect(lista.sql).toContain('ORDER BY et.fecha_compromiso ASC, c.id ASC, ep.numero_paso ASC');
      expect(lista.values).toEqual(expect.arrayContaining(['2026-11-15', '2026-11-17']));
    });
    it('clientes nuevos: LEFT JOIN de régimen, BETWEEN inclusivo y sin filtrar pausados', async () => {
      const { service, con } = fixture();
      await service.generar(usuario('administrador'), { periodo: 'mensual' });
      const [q] = con('regimen_principal');
      expect(q.sql).toContain('LEFT JOIN regimen_principal r ON r.id = c.regimen_id');
      expect(q.sql).toContain('c.fecha_ingreso BETWEEN ?::date AND ?::date');
      expect(q.sql).not.toContain('pausado');
      expect(q.values).toEqual(expect.arrayContaining(['2026-11-01', '2026-11-30', 'Sin régimen']));
    });
    it('el nombre del cliente usa concat_ws para no perderlo con apellido materno nulo', async () => {
      const { service, con } = fixture();
      await service.generar(usuario('administrador'), { periodo: 'mensual' });
      for (const f of ["to_char(et.fecha_completada", "to_char(et.fecha_compromiso"]) {
        expect(con(f)[0].sql).toContain("concat_ws(' ', c.nombre, c.apellido_paterno, c.apellido_materno) AS cliente");
        expect(con(f)[0].sql).not.toContain('||');
      }
    });
  });

  describe('transformación de la respuesta', () => {
    it('devuelve las secciones en orden y sin campos de otras entregas', async () => {
      const { service } = fixture();
      const r = await service.generar(usuario('administrador'), { periodo: 'mensual' });
      expect(Object.keys(r)).toEqual(['periodo', 'desde', 'hasta', 'hoy', 'alcance', 'cartera', 'finalizados', 'vencimientos', 'clientes_nuevos']);
    });
    it('cartera: una clave por estatus aunque valga 0, total por etapa y bigint convertido a número', async () => {
      const { service } = fixture({ conteos: [
        { numero_paso: 0, estatus: 'Finalizado', total: 3n },
        { numero_paso: 0, estatus: 'Por iniciar', total: 2n },
        { numero_paso: 1, estatus: 'Bloqueado', total: 1n },
      ] });
      const { cartera } = await service.generar(usuario('administrador'), { periodo: 'mensual' });
      expect(cartera).toEqual({
        estatus: ['Por iniciar', 'Finalizado', 'Bloqueado'],
        etapas: [
          { numero_paso: 0, nombre: 'Diagnóstico inicial', total: 5, por_estatus: { 'Por iniciar': 2, Finalizado: 3, Bloqueado: 0 } },
          { numero_paso: 1, nombre: 'Diagnóstico especializado', total: 1, por_estatus: { 'Por iniciar': 0, Finalizado: 0, Bloqueado: 1 } },
        ],
      });
    });
    it('finalizados: total como número y lista con numero_paso numérico', async () => {
      const fila = { cliente: 'Rosa Pérez', numero_paso: 2n, etapa: 'Corrección', fecha_completada: '2026-11-10' };
      const { service } = fixture({ finalizadosTotal: [{ total: 12n }], finalizadosLista: [fila] });
      const { finalizados } = await service.generar(usuario('asesor'), { periodo: 'mensual' });
      expect(finalizados).toEqual({ total: 12, lista: [{ ...fila, numero_paso: 2 }] });
    });
    it('vencimientos: conteos como número y lista con situación', async () => {
      const fila = { cliente: 'Rosa Pérez', numero_paso: 1, etapa: 'Diag', fecha_compromiso: '2026-11-14', situacion: 'vencido' };
      const { service } = fixture({ vencimientosConteo: [{ vencidos: 4n, por_vencer: 7n }], vencimientosLista: [fila] });
      const { vencimientos } = await service.generar(usuario('asesor'), { periodo: 'mensual' });
      expect(vencimientos).toEqual({ vencidos: 4, por_vencer: 7, lista: [fila] });
    });
    it('clientes nuevos: total es la suma de los regímenes, incluido "Sin régimen"', async () => {
      const { service } = fixture({ nuevos: [{ regimen: 'Ley 73', total: 3n }, { regimen: 'Sin régimen', total: 1n }] });
      const { clientes_nuevos } = await service.generar(usuario('asesor'), { periodo: 'mensual' });
      expect(clientes_nuevos).toEqual({ total: 4, por_regimen: [{ regimen: 'Ley 73', total: 3 }, { regimen: 'Sin régimen', total: 1 }] });
    });
    it('periodo sin datos devuelve ceros y listas vacías', async () => {
      const { service } = fixture();
      const r = await service.generar(usuario('asesor'), { periodo: 'semanal' });
      expect(r.finalizados).toEqual({ total: 0, lista: [] });
      expect(r.vencimientos).toEqual({ vencidos: 0, por_vencer: 0, lista: [] });
      expect(r.clientes_nuevos).toEqual({ total: 0, por_regimen: [] });
      expect(r.cartera.etapas.every((e) => e.total === 0)).toBe(true);
    });
  });
});
