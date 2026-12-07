import { randomUUID } from 'node:crypto';
import { BaseTramites, iniciarBase } from './tramites-base';

// Lectura de los trámites de corrección (rutas de Isaac) contra PostgreSQL de pruebas real. Portadas de CP-174 a CP-177,
// CP-185 a CP-187 (listado «Correcciones») y de las lecturas del CRUD de correcciones, más: solo el asesor (auxiliar,
// administrador y administrador financiero 403), cliente ajeno 404, pausados, orden de inserción y catálogo. Crea sus datos y
// los borra.
jest.setTimeout(180_000);

const NSS = 'Unificación de NSS (Duplicidad / Multiplicidad)';
const DOC_NSS = 'Certificación de regularización y/o corrección de datos personales del asegurado (IMSS)';
const DOC_CONSTANCIA = 'Constancia de Aclaración de Semanas Cotizadas (IMSS)';
const DOC_REINTEGRO = 'Solicitud de Reintegro de Recursos (AFORE)';

interface Fase {
  numero_paso: number;
  etapa_tramite_id: string | null;
  estatus_id: number | null;
  estatus: string | null;
  avance_porcentaje: number;
  fecha_compromiso: string | null;
  accion_a_realizar: string | null;
  requiere: boolean;
  correcciones: number | null;
  documentos_cargados: number | null;
}
interface Listado {
  resumen: { clientes_con_correcciones: number; documentos_por_subir: number };
  clientes: Array<{ cliente_id: string; cliente_nombre: string; actualizado_el: string | null; fases: Fase[] }>;
}

describe('Trámites: lectura de correcciones con PostgreSQL de pruebas', () => {
  let b: BaseTramites;

  const listado = async (token: string) => (await b.get('/correcciones', token).expect(200)).body as Listado;
  const sembrarF1 = async (clienteId: string, asesor: string, aplica: 'si' | 'no' | 'requiere_mas_evidencia' | null) => {
    const d = await b.prisma.diagnostico_especializado.create({ data: { cliente_id: clienteId, asesor_id: asesor }, select: { id: true } });
    if (aplica) await b.prisma.analisis_recuperacion_semanas.create({ data: { diagnostico_id: d.id, aplica } });
  };
  const sembrarDocumento = async (clienteId: string, tipo: string, subidoPor: string) => {
    const t = await b.prisma.tipo_documento.findUniqueOrThrow({ where: { nombre: tipo }, select: { id: true } });
    await b.prisma.documentos_clientes.create({ data: { cliente_id: clienteId, tipo_documento_id: t.id, archivo_path: 'ficticio/ruta.pdf', nombre_archivo_original: 'ruta.pdf', mime_type: 'application/pdf', subido_por: subidoPor } });
  };
  const clienteConF2 = async (asesor: string, sufijo: string) => {
    const id = await b.cliente(asesor, sufijo);
    await b.corregir(id, 'Corrección de CURP');
    return id;
  };

  beforeAll(async () => {
    b = await iniciarBase('LECT');
  }, 90_000);
  afterAll(async () => {
    if (b) await b.limpiar();
  }, 180_000);

  describe('GET /correcciones (listado de los tres módulos)', () => {
    it('CP-174 solo el asesor y solo sus clientes que requieren una fase; auxiliar, administrador y financiero 403, sin token 401', async () => {
      const mio = await clienteConF2(b.asesorA, 'l174-mio');
      const sinFase = await b.cliente(b.asesorA, 'l174-sin');
      await b.autorizar(mio, b.auxiliar, true);
      const otro = await b.usuario('asesor', 'l174-otro');
      const ajeno = await clienteConF2(otro, 'l174-ajeno');
      const l = await listado(b.tokens.A);
      expect(l.clientes.map((c) => c.cliente_id)).toContain(mio);
      expect(l.clientes.map((c) => c.cliente_id)).not.toContain(sinFase);
      expect(l.clientes.map((c) => c.cliente_id)).not.toContain(ajeno);
      expect(l.clientes.find((c) => c.cliente_id === mio)?.cliente_nombre).toBe(`Rosa ${b.prefix}-l174-mio`);
      expect((await listado(await b.tokenDe(otro))).clientes.map((c) => c.cliente_id)).toEqual([ajeno]);
      for (const t of [b.tokens.aux, b.tokens.admin, b.tokens.fin]) await b.get('/correcciones', t).expect(403);
      await b.get('/correcciones').expect(401);
    });

    it('CP-175 reglas de requiere: F2 con correcciones que no son de unificación, F3 con una de NSS, F4 con análisis si o requiere_mas_evidencia', async () => {
      const dueno = await b.usuario('asesor', 'l175');
      const t = await b.tokenDe(dueno);
      const nuevo = (s: string) => b.cliente(dueno, `l175-${s}`);
      const soloF2 = await nuevo('f2');
      await b.corregir(soloF2, 'Corrección de CURP');
      await b.corregir(soloF2, 'Corrección de RFC');
      const soloF3 = await nuevo('f3');
      await b.corregir(soloF3, NSS);
      const f2yF3 = await nuevo('f2f3');
      await b.corregir(f2yF3, NSS);
      await b.corregir(f2yF3, 'Otro');
      const f4Si = await nuevo('f4si');
      await sembrarF1(f4Si, dueno, 'si');
      const f4Ev = await nuevo('f4ev');
      await sembrarF1(f4Ev, dueno, 'requiere_mas_evidencia');
      const f4No = await nuevo('f4no');
      await sembrarF1(f4No, dueno, 'no');
      const f4Sin = await nuevo('f4sin');
      await sembrarF1(f4Sin, dueno, null);
      const sinDiag = await nuevo('sindiag');
      const todas = await nuevo('todas');
      await b.corregir(todas, 'Corrección de Domicilio');
      await b.corregir(todas, NSS);
      await sembrarF1(todas, dueno, 'si');

      const l = await listado(t);
      const por = (id: string) => l.clientes.find((c) => c.cliente_id === id);
      const reqs = (id: string) => por(id)!.fases.map((f) => f.requiere);
      expect(reqs(soloF2)).toEqual([true, false, false]);
      expect(reqs(soloF3)).toEqual([false, true, false]);
      expect(reqs(f2yF3)).toEqual([true, true, false]);
      expect(reqs(f4Si)).toEqual([false, false, true]);
      expect(reqs(f4Ev)).toEqual([false, false, true]);
      expect(reqs(todas)).toEqual([true, true, true]);
      for (const id of [f4No, f4Sin, sinDiag]) expect(por(id)).toBeUndefined();
      expect(l.clientes).toHaveLength(6);
      expect(por(soloF2)!.fases.map((f) => f.correcciones)).toEqual([2, null, null]);
      expect(por(f2yF3)!.fases.map((f) => f.correcciones)).toEqual([1, null, null]);
      expect(por(soloF3)!.fases.map((f) => f.correcciones)).toEqual([0, null, null]);
    });

    it('CP-176 documentos_cargados: F3 cuenta la certificación, F4 la constancia y el reintegro, F2 es null', async () => {
      const dueno = await b.usuario('asesor', 'l176');
      const t = await b.tokenDe(dueno);
      const id = await b.cliente(dueno, 'l176');
      await b.corregir(id, NSS);
      await b.corregir(id, 'Corrección de CURP');
      await sembrarF1(id, dueno, 'si');
      const docs = (l: Listado) => l.clientes[0].fases.map((f) => f.documentos_cargados);
      expect(docs(await listado(t))).toEqual([null, 0, 0]);
      for (const tipo of [DOC_NSS, DOC_NSS, DOC_CONSTANCIA, DOC_REINTEGRO, DOC_REINTEGRO, DOC_REINTEGRO, 'CURP', 'Constancia de Semanas Cotizadas (IMSS)']) {
        await sembrarDocumento(id, tipo, dueno);
      }
      expect(docs(await listado(t))).toEqual([null, 2, 4]);
    });

    it('CP-177 las 3 fases en orden con los campos de la etapa; sin etapa: estatus null y avance 0; orden por actualizado_el; sin etapas usa la fecha de ingreso (Cancún)', async () => {
      const dueno = await b.usuario('asesor', 'l177');
      const t = await b.tokenDe(dueno);
      const completo = await clienteConF2(dueno, 'l177-completo');
      const sinEtapas34 = await clienteConF2(dueno, 'l177-parcial');
      const sinNada = await b.cliente(dueno, 'l177-nada', { fecha_ingreso: new Date('2026-03-10T00:00:00Z') });
      await b.corregir(sinNada, 'Corrección de RFC');
      const e2 = await b.etapa(completo, 2, 'En proceso asesor', 40, { fecha_compromiso: new Date('2026-12-01T00:00:00Z'), accion_a_realizar: 'Pedir acta', actualizado_el: new Date('2026-11-01T15:00:00Z') });
      await b.etapa(completo, 3, 'Bloqueado', 20, { actualizado_el: new Date('2026-11-01T15:00:00Z') });
      await b.etapa(completo, 4, 'Finalizado', 100, { actualizado_el: new Date('2026-11-10T15:00:00Z') });
      await b.etapa(completo, 5, 'Por iniciar', 0, { actualizado_el: new Date('2026-11-30T15:00:00Z') }); // fuera de 2 a 4
      await b.etapa(sinEtapas34, 2, 'Por iniciar', 10, { actualizado_el: new Date('2026-11-05T15:00:00Z') });

      const l = await listado(t);
      expect(l.clientes.map((c) => c.cliente_id)).toEqual([completo, sinEtapas34, sinNada]);
      for (const c of l.clientes) expect(c.fases.map((f) => f.numero_paso)).toEqual([2, 3, 4]);
      expect(new Date(l.clientes[0].actualizado_el!).toISOString()).toBe('2026-11-10T15:00:00.000Z');
      expect(new Date(l.clientes[1].actualizado_el!).toISOString()).toBe('2026-11-05T15:00:00.000Z');
      const [f2, f3, f4] = l.clientes[0].fases;
      const estatus = await b.prisma.estatus_tramite.findFirstOrThrow({ where: { nombre: 'En proceso asesor' }, select: { id: true } });
      expect(f2).toEqual({ numero_paso: 2, etapa_tramite_id: e2, estatus_id: estatus.id, estatus: 'En proceso asesor', avance_porcentaje: 40, fecha_compromiso: '2026-12-01', accion_a_realizar: 'Pedir acta', requiere: true, correcciones: 1, documentos_cargados: null });
      expect(f3).toMatchObject({ estatus: 'Bloqueado', avance_porcentaje: 20, requiere: false });
      expect(f4).toMatchObject({ estatus: 'Finalizado', avance_porcentaje: 100, requiere: false });
      expect(l.clientes[1].fases[1]).toEqual({ numero_paso: 3, etapa_tramite_id: null, estatus_id: null, estatus: null, avance_porcentaje: 0, fecha_compromiso: null, accion_a_realizar: null, requiere: false, correcciones: null, documentos_cargados: 0 });
      expect(l.clientes[2].fases.every((f) => f.estatus_id === null && f.avance_porcentaje === 0)).toBe(true);
      expect(new Date(l.clientes[2].actualizado_el!).toISOString()).toBe('2026-03-10T05:00:00.000Z');
    });

    it('CP-185 resumen: clientes_con_correcciones y documentos_por_subir (F3 o F4 requeridas sin documentos); asesor sin nada ve el listado vacío', async () => {
      const dueno = await b.usuario('asesor', 'l185');
      const t = await b.tokenDe(dueno);
      const a = await b.cliente(dueno, 'l185-a');
      await b.corregir(a, NSS); // F3 sin documento
      await sembrarF1(a, dueno, 'si'); // F4 sin documento
      const bb = await b.cliente(dueno, 'l185-b');
      await b.corregir(bb, NSS);
      await sembrarDocumento(bb, DOC_NSS, dueno); // F3 con documento: no cuenta
      const c = await b.cliente(dueno, 'l185-c');
      await sembrarF1(c, dueno, 'requiere_mas_evidencia'); // F4 sin documento
      const d = await b.cliente(dueno, 'l185-d');
      await b.corregir(d, 'Corrección de CURP'); // solo F2
      const e = await b.cliente(dueno, 'l185-e');
      await sembrarF1(e, dueno, 'si');
      await sembrarDocumento(e, DOC_CONSTANCIA, dueno); // F4 con documento
      await b.cliente(dueno, 'l185-nada');
      const r = await b.get('/correcciones', t).expect(200);
      expect(r.body.resumen).toEqual({ clientes_con_correcciones: 5, documentos_por_subir: 3 });
      expect(await listado(await b.tokenDe(await b.usuario('asesor', 'l185-vacio')))).toEqual({ resumen: { clientes_con_correcciones: 0, documentos_por_subir: 0 }, clientes: [] });
    });

    it('CP-186 máximo 500 filas, las más recientes primero; el resumen cuenta todos los que cumplen', async () => {
      const dueno = await b.usuario('asesor', 'l186');
      const tipo = await b.tipo(NSS);
      const clientes = await Promise.all(
        Array.from({ length: 503 }, (_, i) => b.prisma.clientes.create({ data: { nombre: 'Rosa', apellido_paterno: `${b.prefix}-l186-${i}`, asesor_id: dueno, fecha_ingreso: new Date(Date.UTC(2026, 0, 1 + (i % 300))) }, select: { id: true } })),
      );
      await b.prisma.correcciones_cliente.createMany({ data: clientes.map((c) => ({ cliente_id: c.id, tipo_correccion_id: tipo })) });
      try {
        const l = await listado(await b.tokenDe(dueno));
        expect(l.clientes).toHaveLength(500);
        expect(l.resumen).toEqual({ clientes_con_correcciones: 503, documentos_por_subir: 503 });
        const instantes = l.clientes.map((c) => new Date(c.actualizado_el!).getTime());
        expect([...instantes].sort((x, y) => y - x)).toEqual(instantes);
      } finally {
        await b.prisma.correcciones_cliente.deleteMany({ where: { cliente_id: { in: clientes.map((c) => c.id) } } });
        await b.prisma.clientes.deleteMany({ where: { id: { in: clientes.map((c) => c.id) } } });
      }
    });

    it('CP-187 sin N+1: el listado hace las mismas consultas con 1 cliente que con 15', async () => {
      const pocos = await b.usuario('asesor', 'l187-pocos');
      const muchos = await b.usuario('asesor', 'l187-muchos');
      await clienteConF2(pocos, 'l187-p');
      for (let i = 0; i < 15; i++) {
        const c = await clienteConF2(muchos, `l187-m${i}`);
        await b.corregir(c, NSS);
        await sembrarF1(c, muchos, 'si');
        await sembrarDocumento(c, DOC_NSS, muchos);
        await b.etapa(c, 3, 'En proceso asesor', 10);
      }
      const tPocos = await b.tokenDe(pocos);
      const tMuchos = await b.tokenDe(muchos);
      const contar = async (token: string) => {
        const espias = [b.prisma.clientes, b.prisma.etapas_tramite, b.prisma.correcciones_cliente, b.prisma.documentos_clientes, b.prisma.diagnostico_especializado, b.prisma.tipo_correccion].map((d) => ({
          findMany: jest.spyOn(d as never as { findMany: () => unknown }, 'findMany'),
          findFirst: jest.spyOn(d as never as { findFirst: () => unknown }, 'findFirst'),
        }));
        const r = await listado(token);
        const n = espias.reduce((s, e) => s + e.findMany.mock.calls.length + e.findFirst.mock.calls.length, 0);
        espias.forEach((e) => (e.findMany.mockRestore(), e.findFirst.mockRestore()));
        return { r, n };
      };
      const uno = await contar(tPocos);
      const quince = await contar(tMuchos);
      expect(quince.r.clientes).toHaveLength(15);
      expect(uno.n).toBeGreaterThan(0);
      expect(quince.n).toBe(uno.n);
    });
  });

  describe('lecturas por cliente', () => {
    it('lista vacía sin correcciones; después, en el orden de inserción y sin el campo cliente de otros', async () => {
      const c = await b.cliente(b.asesorA, 'ord');
      expect((await b.get(`/clientes/${c}/correcciones`, b.tokens.A).expect(200)).body).toEqual([]);
      const ids = [
        await b.corregir(c, 'Corrección de RFC', { dato_correcto: 'AAAA800101AB1' }),
        await b.corregir(c, 'Otro', { observaciones: 'segunda' }),
        await b.corregir(c, NSS),
      ];
      const lista = (await b.get(`/clientes/${c}/correcciones`, b.tokens.A).expect(200)).body as Array<Record<string, unknown>>;
      expect(lista.map((x) => x.id)).toEqual(ids);
      expect(lista[0]).toEqual({ id: ids[0], cliente_id: c, tipo_correccion_id: await b.tipo('Corrección de RFC'), observaciones: null, tiempo_promedio: null, dato_actual: null, dato_correcto: 'AAAA800101AB1' });
      expect(lista[1]).toMatchObject({ observaciones: 'segunda' });
    });

    it('una corrección editada conserva su lugar en la lista (orden de captura, no el físico de la fila)', async () => {
      const c = await b.cliente(b.asesorA, 'ctid');
      const primera = await b.corregir(c, 'Corrección de CURP');
      const segunda = await b.corregir(c, 'Otro');
      await b.prisma.correcciones_cliente.update({ where: { id: primera }, data: { observaciones: 'reescrita' } });
      const lista = (await b.get(`/clientes/${c}/correcciones`, b.tokens.A).expect(200)).body as Array<{ id: string }>;
      expect(lista.map((x) => x.id)).toEqual([primera, segunda]);
    });

    it('obtener una corrección: la de ese cliente 200; de otro cliente, inexistente o con id inválido 404 y 400', async () => {
      const c = await b.cliente(b.asesorA, 'get1');
      const otro = await b.cliente(b.asesorA, 'get2');
      const id = await b.corregir(c, 'Corrección de Domicilio', { observaciones: 'Calle 1', tiempo_promedio: '2 semanas', dato_actual: 'Calle 1', dato_correcto: 'Calle 2' });
      const r = await b.get(`/clientes/${c}/correcciones/${id}`, b.tokens.A).expect(200);
      expect(r.body).toEqual({ id, cliente_id: c, tipo_correccion_id: await b.tipo('Corrección de Domicilio'), observaciones: 'Calle 1', tiempo_promedio: '2 semanas', dato_actual: 'Calle 1', dato_correcto: 'Calle 2' });
      await b.get(`/clientes/${otro}/correcciones/${id}`, b.tokens.A).expect(404);
      await b.get(`/clientes/${c}/correcciones/${randomUUID()}`, b.tokens.A).expect(404);
      await b.get(`/clientes/${c}/correcciones/no-es-uuid`, b.tokens.A).expect(400);
    });

    it('el alcance: asesor ajeno 404; auxiliar (aun autorizado), administrador y financiero 403; sin token 401; cliente inexistente o id inválido 404', async () => {
      const c = await b.cliente(b.asesorA, 'alcance');
      const id = await b.corregir(c, 'Otro');
      await b.autorizar(c, b.auxiliar, true);
      for (const ruta of [`/clientes/${c}/correcciones`, `/clientes/${c}/correcciones/${id}`]) {
        await b.get(ruta, b.tokens.B).expect(404);
        for (const t of [b.tokens.aux, b.tokens.admin, b.tokens.fin]) await b.get(ruta, t).expect(403);
        await b.get(ruta).expect(401);
        await b.get(ruta, b.tokens.A).expect(200);
      }
      await b.get(`/clientes/${randomUUID()}/correcciones`, b.tokens.A).expect(404);
      await b.get('/clientes/no-es-uuid/correcciones', b.tokens.A).expect(404);
    });

    it('un cliente pausado se lee (las correcciones siguen visibles)', async () => {
      const c = await b.cliente(b.asesorA, 'pausado', { pausado: true });
      const id = await b.corregir(c, 'Otro');
      expect(((await b.get(`/clientes/${c}/correcciones`, b.tokens.A).expect(200)).body as Array<{ id: string }>).map((x) => x.id)).toEqual([id]);
      await b.get(`/clientes/${c}/correcciones/${id}`, b.tokens.A).expect(200);
    });
  });

  describe('GET /catalogos/tipos-correccion', () => {
    it('CP-101 devuelve los 12 tipos ordenados por id para asesor, auxiliar y administrador; el financiero 403 y sin token 401', async () => {
      for (const t of [b.tokens.aux, b.tokens.admin]) expect((await b.get('/catalogos/tipos-correccion', t).expect(200)).body).toHaveLength(12);
      const r = await b.get('/catalogos/tipos-correccion', b.tokens.A).expect(200);
      const tipos = r.body as Array<{ id: number; nombre: string }>;
      expect(tipos).toHaveLength(12);
      expect(tipos.map((t) => t.id)).toEqual(tipos.map((t) => t.id).sort((x, y) => x - y));
      expect(tipos.find((t) => t.nombre === NSS)).toBeDefined();
      expect(Object.keys(tipos[0]).sort()).toEqual(['id', 'nombre']);
      await b.get('/catalogos/tipos-correccion', b.tokens.fin).expect(403);
      await b.get('/catalogos/tipos-correccion').expect(401);
    });
  });

  it('las rutas de lectura no modifican nada: el conteo de correcciones y clientes no cambia', async () => {
    const antes = [await b.prisma.correcciones_cliente.count(), await b.prisma.clientes.count()];
    await b.get('/correcciones', b.tokens.A).expect(200);
    await b.get('/catalogos/tipos-correccion', b.tokens.A).expect(200);
    expect([await b.prisma.correcciones_cliente.count(), await b.prisma.clientes.count()]).toEqual(antes);
  });
});
