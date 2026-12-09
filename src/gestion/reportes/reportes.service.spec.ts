import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ReportesService } from './reportes.service';

const ID = '11111111-1111-4111-8111-111111111111';
const usuario = (nombre: string) => ({ id: ID, roles: { nombre } });
// 2026-11-15 es domingo; 09:00 en Cancún (UTC-5).
const AHORA = new Date('2026-11-15T14:00:00Z');

interface Consulta { sql: string; values: unknown[] }

function fixture(respuestas: { conteos?: unknown[]; finalizadosTotal?: unknown[]; finalizadosLista?: unknown[]; vencimientosConteo?: unknown[]; vencimientosLista?: unknown[]; nuevos?: unknown[]; rechazoTotales?: unknown[]; motivos?: unknown[]; trazabilidad?: unknown[]; porAsesor?: unknown[] } = {}) {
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
      if (sql.includes('AS etapas')) return respuestas.rechazoTotales ?? [{ etapas: 0n, bloqueos: 0n }];
      if (sql.includes('AS motivo')) return respuestas.motivos ?? [];
      if (sql.includes('COUNT(*) OVER ()')) return respuestas.trazabilidad ?? [];
      if (sql.includes('AS promedio')) return respuestas.porAsesor ?? [];
      throw new Error(`consulta inesperada: ${sql}`);
    }),
  };
  const service = new ReportesService(prisma as never, { ahora: () => AHORA } as never);
  const con = (fragmento: string) => consultas.filter((q) => q.sql.includes(fragmento));
  return { service, prisma, consultas, con };
}
// Consultas que deben llevar el alcance del usuario (todas menos los catálogos de estatus y etapas).
const CON_ALCANCE = ['GROUP BY ep.numero_paso, es.nombre', 'SELECT COUNT(*) AS total', "to_char(et.fecha_completada", 'AS vencidos', "to_char(et.fecha_compromiso", 'regimen_principal', 'AS etapas', 'AS motivo', 'OVER ()'];
const SOLO_ADMIN = 'AS promedio';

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
      expect(consultas).toHaveLength(11); // 3 de catálogo y cartera, 2 de finalizados, 2 de vencimientos, 1 de nuevos, 2 de rechazo, 1 de trazabilidad
      expect(con(SOLO_ADMIN)).toHaveLength(0);
      for (const f of CON_ALCANCE) {
        const [q] = con(f);
        expect(q.sql).toContain('c.asesor_id = ?::uuid');
        expect(q.values).toContain(ID);
      }
      expect(con('FROM estatus_tramite ORDER BY id')[0].sql).not.toContain('asesor_id');
      expect('por_asesor' in r).toBe(false);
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
      expect(con(SOLO_ADMIN)).toHaveLength(1);
      expect(r.por_asesor).toEqual([]);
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
    it('devuelve las secciones en orden (por_asesor al final, solo administrador)', async () => {
      const { service } = fixture();
      const r = await service.generar(usuario('administrador'), { periodo: 'mensual' });
      expect(Object.keys(r)).toEqual(['periodo', 'desde', 'hasta', 'hoy', 'alcance', 'cartera', 'finalizados', 'vencimientos', 'rechazo', 'clientes_nuevos', 'trazabilidad', 'por_asesor']);
    });
    it('para el asesor la clave por_asesor no existe', async () => {
      const { service } = fixture();
      const r = await service.generar(usuario('asesor'), { periodo: 'mensual' });
      expect(Object.keys(r)).toEqual(['periodo', 'desde', 'hasta', 'hoy', 'alcance', 'cartera', 'finalizados', 'vencimientos', 'rechazo', 'clientes_nuevos', 'trazabilidad']);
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

  describe('SQL de rechazo, trazabilidad y por asesor', () => {
    it('rechazo: periodo en días de Cancún, solo Bloqueado con motivo no vacío, 5 motivos ordenados', async () => {
      const { service, con } = fixture();
      await service.generar(usuario('administrador'), { periodo: 'semanal' });
      const [totales] = con('AS etapas');
      const [motivos] = con('AS motivo');
      for (const q of [totales, motivos]) {
        expect(q.sql).toContain('h.fecha_cambio >= (?::date)::timestamp AT TIME ZONE ?');
        expect(q.sql).toContain('h.fecha_cambio < ((?::date + 1))::timestamp AT TIME ZONE ?');
        expect(q.sql).toContain('ep.numero_paso <= ?');
        expect(q.values).toEqual(expect.arrayContaining(['2026-11-09', '2026-11-15', 'America/Cancun', 4]));
        expect(q.sql).toContain("en.nombre = 'Bloqueado' AND btrim(COALESCE(h.motivo_rechazo, '')) <> ''");
      }
      expect(totales.sql).toContain("COUNT(DISTINCT et.id) AS etapas, COUNT(*) FILTER (WHERE en.nombre = 'Bloqueado' AND btrim(COALESCE(h.motivo_rechazo, '')) <> '') AS bloqueos");
      expect(motivos.sql).toContain('GROUP BY btrim(h.motivo_rechazo)');
      expect(motivos.sql).toContain('ORDER BY COUNT(*) DESC, btrim(h.motivo_rechazo) ASC');
      expect(motivos.sql).toContain('LIMIT ?');
      expect(motivos.values).toContain(5);
      expect(motivos.sql).not.toContain('pausado');
    });
    it('trazabilidad: una sola consulta con COUNT(*) OVER () antes de LIMIT 20, orden estable y LEFT JOIN de asesor', async () => {
      const { service, con, consultas } = fixture();
      await service.generar(usuario('administrador'), { periodo: 'semanal' });
      expect(con('OVER ()')).toHaveLength(1);
      const [q] = con('OVER ()');
      expect(q.sql).toContain('LEFT JOIN usuarios u ON u.id = c.asesor_id');
      expect(q.sql).toContain('LEFT JOIN estatus_tramite ea ON ea.id = h.estatus_anterior_id');
      expect(q.sql).toContain('ORDER BY h.fecha_cambio DESC, h.id DESC');
      expect(q.sql).toContain('LIMIT ?');
      expect(q.values).toContain(20);
      expect(q.sql).toContain("to_char(h.fecha_cambio AT TIME ZONE ?, 'YYYY-MM-DD') AS fecha");
      expect(q.sql).toContain("concat_ws(' ', u.nombre, u.apellido_paterno)");
      expect(q.values).toContain('Sin asesor');
      expect(q.sql).not.toContain('||');
      expect(consultas.filter((c) => c.sql.includes('etapas_tramite_historial'))).toHaveLength(3);
    });
    it('por_asesor: LEFT JOIN, FILTER sin No aplica y fuera de etapas > 4, "Sin asesor" al final, sin filtrar pausados', async () => {
      const { service, con } = fixture();
      await service.generar(usuario('administrador'), { periodo: 'mensual' });
      const [q] = con(SOLO_ADMIN);
      expect(q.sql).toContain("AVG(et.avance_porcentaje) FILTER (WHERE ep.id IS NOT NULL AND es.categoria <> 'no_aplica')::float8 AS promedio");
      expect(q.sql).toContain('LEFT JOIN usuarios u ON u.id = c.asesor_id');
      expect(q.sql).toContain('LEFT JOIN etapas_proceso ep ON ep.id = et.etapa_id AND ep.numero_paso <= ?');
      expect(q.sql).toContain('COUNT(DISTINCT c.id) AS clientes');
      expect(q.sql).toContain('ORDER BY (u.id IS NULL) ASC, u.nombre ASC, u.id ASC');
      expect(q.sql).not.toContain('pausado');
      expect(q.values).toContain(4);
    });
  });

  describe('transformación de rechazo, trazabilidad y por asesor', () => {
    const rechazo = (etapas: bigint, bloqueos: bigint, motivos: unknown[] = []) => ({ rechazoTotales: [{ etapas, bloqueos }], motivos });
    it('rechazo: tasa = bloqueos / etapas redondeada a 4 y bigint convertido', async () => {
      const { service } = fixture(rechazo(3n, 1n, [{ motivo: 'Falta CURP', total: 1n }]));
      expect((await service.generar(usuario('asesor'), { periodo: 'mensual' })).rechazo).toEqual({
        tasa: 0.3333, bloqueos: 1, etapas_con_cambios: 3, motivos: [{ motivo: 'Falta CURP', total: 1 }],
      });
    });
    it.each([[3n, 2n, 0.6667], [7n, 1n, 0.1429], [1n, 1n, 1], [8n, 0n, 0], [100000n, 1n, 0]])('rechazo: %s etapas y %s bloqueos dan tasa %s', async (etapas, bloqueos, tasa) => {
      const { service } = fixture(rechazo(etapas, bloqueos));
      expect((await service.generar(usuario('asesor'), { periodo: 'mensual' })).rechazo.tasa).toBe(tasa);
    });
    it('rechazo: sin etapas con cambios la tasa es 0 (sin dividir entre cero)', async () => {
      const { service } = fixture(rechazo(0n, 0n));
      expect((await service.generar(usuario('asesor'), { periodo: 'mensual' })).rechazo).toEqual({ tasa: 0, bloqueos: 0, etapas_con_cambios: 0, motivos: [] });
    });
    it('trazabilidad: total sale de la primera fila (COUNT OVER), numero_paso numérico y estatus_anterior nulo se conserva', async () => {
      const fila = { cliente: 'Rosa Pérez', numero_paso: 1n, etapa: 'Diag', estatus_anterior: null, estatus_nuevo: 'Bloqueado', fecha: '2026-11-14', asesor: 'Sin asesor', total: 57n };
      const { service } = fixture({ trazabilidad: [fila, { ...fila, estatus_anterior: 'Por iniciar', numero_paso: 2n }] });
      const { trazabilidad } = await service.generar(usuario('asesor'), { periodo: 'mensual' });
      expect(trazabilidad.total).toBe(57);
      expect(trazabilidad.lista).toEqual([
        { cliente: 'Rosa Pérez', numero_paso: 1, etapa: 'Diag', estatus_anterior: null, estatus_nuevo: 'Bloqueado', fecha: '2026-11-14', asesor: 'Sin asesor' },
        { cliente: 'Rosa Pérez', numero_paso: 2, etapa: 'Diag', estatus_anterior: 'Por iniciar', estatus_nuevo: 'Bloqueado', fecha: '2026-11-14', asesor: 'Sin asesor' },
      ]);
      expect(Object.keys(trazabilidad.lista[0])).not.toContain('total');
    });
    it('trazabilidad vacía: total 0 y lista vacía', async () => {
      const { service } = fixture();
      expect((await service.generar(usuario('asesor'), { periodo: 'mensual' })).trazabilidad).toEqual({ total: 0, lista: [] });
    });
    it('por_asesor: promedio redondeado a 1 decimal, nulo es 0 y conteos como número', async () => {
      const { service } = fixture({ porAsesor: [
        { asesor_id: ID, asesor: 'Ana Ruiz', clientes: 3n, promedio: 33.349999 },
        { asesor_id: '22222222-2222-4222-8222-222222222222', asesor: 'Luis Paz', clientes: 1n, promedio: 66.25 },
        { asesor_id: '33333333-3333-4333-8333-333333333333', asesor: 'Eva Sol', clientes: 2n, promedio: null },
        { asesor_id: null, asesor: 'Sin asesor', clientes: 4n, promedio: '12.04' },
      ] });
      expect((await service.generar(usuario('administrador'), { periodo: 'mensual' })).por_asesor).toEqual([
        { asesor_id: ID, asesor: 'Ana Ruiz', clientes: 3, avance_promedio: 33.3 },
        { asesor_id: '22222222-2222-4222-8222-222222222222', asesor: 'Luis Paz', clientes: 1, avance_promedio: 66.3 },
        { asesor_id: '33333333-3333-4333-8333-333333333333', asesor: 'Eva Sol', clientes: 2, avance_promedio: 0 },
        { asesor_id: null, asesor: 'Sin asesor', clientes: 4, avance_promedio: 12 },
      ]);
    });
    it('por_asesor: el asesor no lo recibe aunque la base devolviera filas', async () => {
      const { service, con } = fixture({ porAsesor: [{ asesor_id: ID, asesor: 'Ana', clientes: 1n, promedio: 50 }] });
      const r = await service.generar(usuario('asesor'), { periodo: 'mensual' });
      expect(r.por_asesor).toBeUndefined();
      expect(con(SOLO_ADMIN)).toHaveLength(0);
    });
  });
});
