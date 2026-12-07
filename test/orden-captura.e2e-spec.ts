import { cargarDatosF1 } from '../src/gestion/diagnosticos/pdf/f1-datos';
import { BaseF1, iniciarBaseF1 } from './f1-base';

// Orden de captura de las listas del F1 y de las correcciones (columna orden_captura, migración 20261207120000) contra PostgreSQL de
// pruebas real. ctid no es el orden de inserción: tras borrar filas y limpiar las tablas (VACUUM), PostgreSQL reutiliza los huecos y una
// fila nueva puede quedar ANTES que una vieja. Aquí se fabrican esos huecos a propósito, en las siete tablas, y se comprueba que las
// lecturas siguen en el orden de captura, que editar una fila no la mueve y que orden_captura nunca sale en una respuesta.
jest.setTimeout(240_000);

describe('Orden de captura con huecos en las tablas (PostgreSQL de pruebas)', () => {
  let b: BaseF1;
  const conDiagnostico = async (s: string) => {
    const c = await b.cliente(b.asesorA, s);
    const d = await b.prisma.diagnostico_especializado.create({ data: { cliente_id: c, asesor_id: b.asesorA }, select: { id: true } });
    return { c, d: d.id };
  };
  const vacuum = (tabla: string) => b.prisma.$executeRawUnsafe(`VACUUM ${tabla}`);
  const sinOrdenCaptura = (cuerpo: unknown) => expect(JSON.stringify(cuerpo)).not.toContain('orden_captura');

  beforeAll(async () => {
    b = await iniciarBaseF1('ORD');
  }, 90_000);
  afterAll(async () => {
    if (b) {
      await b.prisma.periodos_inconsistencias.deleteMany({ where: { clientes: { apellido_paterno: { startsWith: b.prefix } } } });
      await b.limpiar();
    }
  }, 180_000);

  it('la columna existe en las siete tablas, es NOT NULL con secuencia propia y crece con cada fila', async () => {
    const tablas = ['plan_accion', 'periodos_inconsistencias', 'situacion_patrimonial_hijos', 'modalidad10_criterios', 'modalidad40_criterios', 'retroactivo_evaluacion_conveniencia', 'correcciones_cliente'];
    const filas = await b.prisma.$queryRawUnsafe<{ table_name: string; data_type: string; is_nullable: string; column_default: string | null }[]>(
      `SELECT table_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE column_name = 'orden_captura' AND table_schema = 'public' ORDER BY table_name`,
    );
    expect(filas.map((f) => f.table_name)).toEqual([...tablas].sort());
    for (const f of filas) expect({ tabla: f.table_name, tipo: f.data_type, nulo: f.is_nullable, secuencia: f.column_default?.startsWith('nextval(') }).toEqual({ tabla: f.table_name, tipo: 'integer', nulo: 'NO', secuencia: true });
  });

  it('plan, periodos y hijos por la API: borrar filas de en medio, VACUUM y agregar más deja el orden de captura (y editar no mueve)', async () => {
    const { c } = await conDiagnostico('huecos-api');
    await b.put(`/clientes/${c}/diagnostico/situacion-patrimonial`, b.tokens.A, {}).expect(200);
    const patrimonial = (await b.prisma.situacion_patrimonial.findFirstOrThrow({ where: { diagnostico_especializado: { cliente_id: c } }, select: { id: true } })).id;
    const edades = [11, 12, 13, 14, 15, 16, 17, 18];
    const hijos = [];
    for (const edad of edades) hijos.push((await b.prisma.situacion_patrimonial_hijos.create({ data: { situacion_patrimonial_id: patrimonial, edad }, select: { id: true } })).id);
    await b.prisma.situacion_patrimonial_hijos.deleteMany({ where: { id: { in: [hijos[1], hijos[2], hijos[4]] } } });
    await vacuum('situacion_patrimonial_hijos');
    for (const edad of [21, 22, 23, 24]) await b.prisma.situacion_patrimonial_hijos.create({ data: { situacion_patrimonial_id: patrimonial, edad } });
    const lista = (await b.get(`/clientes/${c}/diagnostico/situacion-patrimonial/hijos`, b.tokens.A).expect(200)).body as Array<{ edad: number }>;
    expect(lista.map((h) => h.edad)).toEqual([11, 14, 16, 17, 18, 21, 22, 23, 24]);
    sinOrdenCaptura(lista);
  });

  it('las listas sin catálogo del motor (criterios de Modalidad 10 y 40 y conveniencia del retroactivo) salen en el orden de captura aunque haya huecos', async () => {
    const { c, d } = await conDiagnostico('huecos-listas');
    const retro = await b.prisma.analisis_modalidad40_retroactivo.create({ data: { diagnostico_id: d }, select: { id: true } });
    const casos: Array<{ ruta: string; campo: string; crear: (n: string) => Promise<string>; borrar: (ids: string[]) => Promise<unknown>; tabla: string }> = [
      { ruta: 'criterios-modalidad-10', campo: 'criterio', tabla: 'modalidad10_criterios', crear: async (n) => (await b.prisma.modalidad10_criterios.create({ data: { diagnostico_id: d, criterio: n }, select: { id: true } })).id, borrar: (ids) => b.prisma.modalidad10_criterios.deleteMany({ where: { id: { in: ids } } }) },
      { ruta: 'criterios-modalidad-40', campo: 'criterio', tabla: 'modalidad40_criterios', crear: async (n) => (await b.prisma.modalidad40_criterios.create({ data: { diagnostico_id: d, criterio: n, cumplimiento: 'cumple' }, select: { id: true } })).id, borrar: (ids) => b.prisma.modalidad40_criterios.deleteMany({ where: { id: { in: ids } } }) },
      { ruta: 'conveniencia-retroactivo', campo: 'pregunta', tabla: 'retroactivo_evaluacion_conveniencia', crear: async (n) => (await b.prisma.retroactivo_evaluacion_conveniencia.create({ data: { retroactivo_id: retro.id, pregunta: n }, select: { id: true } })).id, borrar: (ids) => b.prisma.retroactivo_evaluacion_conveniencia.deleteMany({ where: { id: { in: ids } } }) },
    ];
    for (const caso of casos) {
      const ids: string[] = [];
      const nombres = Array.from({ length: 8 }, (_v, i) => `${caso.ruta} ${i + 1}`);
      for (const n of nombres) ids.push(await caso.crear(n));
      await caso.borrar([ids[1], ids[2], ids[4]]);
      await vacuum(caso.tabla);
      const nuevas = [`${caso.ruta} 9`, `${caso.ruta} 10`, `${caso.ruta} 11`];
      for (const n of nuevas) await caso.crear(n);
      const r = await b.get(`/clientes/${c}/diagnostico/${caso.ruta}`, b.tokens.A).expect(200);
      expect({ ruta: caso.ruta, orden: (r.body as Array<Record<string, string>>).map((f) => f[caso.campo]) }).toEqual({ ruta: caso.ruta, orden: [nombres[0], nombres[3], nombres[5], nombres[6], nombres[7], ...nuevas] });
      sinOrdenCaptura(r.body);
      expect(Object.keys((r.body as Array<object>)[0]).sort()).toEqual(caso.ruta === 'criterios-modalidad-40' ? ['criterio', 'cumplimiento', 'diagnostico_id', 'id', 'observaciones'] : caso.ruta === 'criterios-modalidad-10' ? ['criterio', 'cumple', 'diagnostico_id', 'id', 'observaciones'] : ['id', 'pregunta', 'respuesta', 'retroactivo_id']);
    }
  });

  it('los datos del PDF del F1 salen en el orden de captura (periodos, plan, hijos y criterios) aunque haya huecos', async () => {
    const { c, d } = await conDiagnostico('huecos-pdf');
    const retro = await b.prisma.analisis_modalidad40_retroactivo.create({ data: { diagnostico_id: d }, select: { id: true } });
    const patrimonial = await b.prisma.situacion_patrimonial.create({ data: { diagnostico_f1_id: d }, select: { id: true } });
    const crear: Array<[string, (n: number) => Promise<{ id: string }>, (ids: string[]) => Promise<unknown>]> = [
      ['plan_accion', (n) => b.prisma.plan_accion.create({ data: { diagnostico_id: d, accion: `P${n}` }, select: { id: true } }), (ids) => b.prisma.plan_accion.deleteMany({ where: { id: { in: ids } } })],
      ['periodos_inconsistencias', (n) => b.prisma.periodos_inconsistencias.create({ data: { cliente_id: c, periodo_reclamado: `R${n}` }, select: { id: true } }), (ids) => b.prisma.periodos_inconsistencias.deleteMany({ where: { id: { in: ids } } })],
      ['situacion_patrimonial_hijos', (n) => b.prisma.situacion_patrimonial_hijos.create({ data: { situacion_patrimonial_id: patrimonial.id, edad: n }, select: { id: true } }), (ids) => b.prisma.situacion_patrimonial_hijos.deleteMany({ where: { id: { in: ids } } })],
      ['modalidad10_criterios', (n) => b.prisma.modalidad10_criterios.create({ data: { diagnostico_id: d, criterio: `C10-${n}` }, select: { id: true } }), (ids) => b.prisma.modalidad10_criterios.deleteMany({ where: { id: { in: ids } } })],
      ['modalidad40_criterios', (n) => b.prisma.modalidad40_criterios.create({ data: { diagnostico_id: d, criterio: `C40-${n}` }, select: { id: true } }), (ids) => b.prisma.modalidad40_criterios.deleteMany({ where: { id: { in: ids } } })],
      ['retroactivo_evaluacion_conveniencia', (n) => b.prisma.retroactivo_evaluacion_conveniencia.create({ data: { retroactivo_id: retro.id, pregunta: `Q${n}` }, select: { id: true } }), (ids) => b.prisma.retroactivo_evaluacion_conveniencia.deleteMany({ where: { id: { in: ids } } })],
    ];
    for (const [tabla, alta, baja] of crear) {
      const ids: string[] = [];
      for (let n = 1; n <= 8; n++) ids.push((await alta(n)).id);
      await baja([ids[1], ids[2], ids[4]]);
      await vacuum(tabla);
      for (let n = 9; n <= 11; n++) await alta(n);
    }
    const esperado = [1, 4, 6, 7, 8, 9, 10, 11];
    const cargado = await cargarDatosF1(b.prisma, c);
    const datos = cargado!.datos!;
    expect(datos.plan.map((x) => x.accion)).toEqual(esperado.map((n) => `P${n}`));
    expect(datos.periodos.map((x) => x.periodo_reclamado)).toEqual(esperado.map((n) => `R${n}`));
    expect(datos.hijos.map((x) => x.edad)).toEqual(esperado);
    expect(datos.criteriosM10.map((x) => x.criterio)).toEqual(esperado.map((n) => `C10-${n}`));
    expect(datos.criteriosM40.map((x) => x.criterio)).toEqual(esperado.map((n) => `C40-${n}`));
    expect(datos.conveniencia.map((x) => x.pregunta)).toEqual(esperado.map((n) => `Q${n}`));
  });

  it('un PUT de la lista reemplaza todo y deja el orden en que se enviaron los elementos', async () => {
    const { c, d } = await conDiagnostico('put-orden');
    const ruta = `/clientes/${c}/diagnostico/criterios-modalidad-10`;
    const items = ['Zeta', 'Alfa', 'Mu', 'Beta', 'Omega'].map((criterio) => ({ criterio }));
    for (let vuelta = 0; vuelta < 3; vuelta++) {
      const r = await b.put(ruta, b.tokens.A, { items }).expect(200);
      expect(r.body.map((f: { criterio: string }) => f.criterio)).toEqual(['Zeta', 'Alfa', 'Mu', 'Beta', 'Omega']);
      sinOrdenCaptura(r.body);
      await vacuum('modalidad10_criterios');
    }
    expect(await b.prisma.modalidad10_criterios.count({ where: { diagnostico_id: d } })).toBe(5);
  });

  it('correcciones: borrar de en medio, VACUUM y agregar más deja el orden de captura; una corrección editada conserva su lugar', async () => {
    const c = await b.cliente(b.asesorA, 'huecos-correcciones');
    const nombres = Array.from({ length: 8 }, (_v, i) => `Corrección ${i + 1}`);
    const ids: string[] = [];
    for (const n of nombres) ids.push(await b.corregir(c, 'Otro', { observaciones: n }));
    await b.prisma.correcciones_cliente.deleteMany({ where: { id: { in: [ids[1], ids[2], ids[4]] } } });
    await vacuum('correcciones_cliente');
    const nuevas = ['Corrección 9', 'Corrección 10', 'Corrección 11'];
    for (const n of nuevas) ids.push(await b.corregir(c, 'Otro', { observaciones: n }));
    await b.prisma.correcciones_cliente.update({ where: { id: ids[0] }, data: { dato_correcto: 'editada' } });
    const r = await b.get(`/clientes/${c}/correcciones`, b.tokens.A).expect(200);
    expect((r.body as Array<{ observaciones: string }>).map((x) => x.observaciones)).toEqual([nombres[0], nombres[3], nombres[5], nombres[6], nombres[7], ...nuevas]);
    sinOrdenCaptura(r.body);
    sinOrdenCaptura((await b.get(`/clientes/${c}/correcciones/${ids[0]}`, b.tokens.A).expect(200)).body);
  });

  it('orden_captura nunca sale en una respuesta: ni en las lecturas de Prisma (con y sin include) ni en las altas y ediciones de la API', async () => {
    const { c, d } = await conDiagnostico('sin-fuga');
    const plan = await b.post(`/clientes/${c}/diagnostico/plan-accion`, b.tokens.A, { accion: 'A' }).expect(201);
    const periodo = await b.post(`/clientes/${c}/periodos-inconsistencias`, b.tokens.A, { nombre_patron: 'x', periodo_reclamado: 'x', semanas_esperadas: 1, evidencia_disponible: 'x', accion_sugerida: 'x' }).expect(201);
    sinOrdenCaptura(plan.body);
    sinOrdenCaptura(periodo.body);
    sinOrdenCaptura((await b.patch(`/clientes/${c}/diagnostico/plan-accion/${plan.body.id}`, b.tokens.A, { estatus: 'hecho' }).expect(200)).body);
    sinOrdenCaptura((await b.patch(`/clientes/${c}/periodos-inconsistencias/${periodo.body.id}`, b.tokens.A, { estatus: 'recuperado' }).expect(200)).body);
    sinOrdenCaptura((await b.get(`/clientes/${c}/diagnostico/plan-accion`, b.tokens.A).expect(200)).body);
    sinOrdenCaptura((await b.get(`/clientes/${c}/periodos-inconsistencias`, b.tokens.A).expect(200)).body);
    const corr = await b.post(`/clientes/${c}/correcciones`, b.tokens.A, { tipo_correccion_id: await b.tipo('Otro'), observaciones: 'x' });
    expect(corr.status).toBe(201);
    sinOrdenCaptura(corr.body);
    // Lecturas de Prisma como las de los demás módulos (la columna está omitida en el cliente), también con include.
    const retro = await b.prisma.analisis_modalidad40_retroactivo.create({ data: { diagnostico_id: d }, select: { id: true } });
    await b.prisma.retroactivo_evaluacion_conveniencia.create({ data: { retroactivo_id: retro.id, pregunta: '¿?' } });
    const conInclude = await b.prisma.analisis_modalidad40_retroactivo.findUniqueOrThrow({ where: { id: retro.id }, include: { retroactivo_evaluacion_conveniencia: true } });
    sinOrdenCaptura(conInclude);
    expect(Object.keys(conInclude.retroactivo_evaluacion_conveniencia[0]).sort()).toEqual(['id', 'pregunta', 'respuesta', 'retroactivo_id']);
    sinOrdenCaptura(await b.prisma.diagnostico_especializado.findUniqueOrThrow({ where: { id: d }, include: { plan_accion: true, modalidad10_criterios: true, modalidad40_criterios: true } }));
    const cliente = await b.prisma.correcciones_cliente.create({ data: { cliente_id: c, tipo_correccion_id: await b.tipo('Otro') }, select: { id: true } });
    const patrimonial = await b.prisma.situacion_patrimonial.create({ data: { diagnostico_f1_id: d }, select: { id: true } });
    await b.prisma.situacion_patrimonial_hijos.create({ data: { situacion_patrimonial_id: patrimonial.id, edad: 3 } });
    await b.prisma.modalidad10_criterios.create({ data: { diagnostico_id: d, criterio: 'x' } });
    await b.prisma.modalidad40_criterios.create({ data: { diagnostico_id: d, criterio: 'x' } });
    for (const lectura of [
      () => b.prisma.plan_accion.findFirstOrThrow(),
      () => b.prisma.periodos_inconsistencias.findFirstOrThrow({ where: { cliente_id: c } }),
      () => b.prisma.situacion_patrimonial_hijos.findFirstOrThrow(),
      () => b.prisma.modalidad10_criterios.findFirstOrThrow(),
      () => b.prisma.modalidad40_criterios.findFirstOrThrow(),
      () => b.prisma.retroactivo_evaluacion_conveniencia.findFirstOrThrow(),
      () => b.prisma.correcciones_cliente.findUniqueOrThrow({ where: { id: cliente.id } }),
    ]) sinOrdenCaptura(await lectura());
    // Ordenar por la columna sí se puede aunque esté omitida.
    expect((await b.prisma.plan_accion.findMany({ where: { diagnostico_id: d }, orderBy: { orden_captura: 'desc' } })).length).toBe(1);
  });
});
