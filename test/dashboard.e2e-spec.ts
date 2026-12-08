import { Reloj } from '../src/common/fechas';
import { BaseF1, iniciarBaseF1 } from './f1-base';

// Dashboard de gestión con la aplicación real y PostgreSQL de pruebas, con la hora fijada por el Reloj compartido
// (hoy = 2026-11-15 en Cancún). Portadas de las 13 e2e de Isaac (CP-153 a CP-161 y CP-170 a CP-173) y llamadas por las dos
// rutas: la propia (/gestion/dashboard) y el alias de compatibilidad (/ruta/dashboard). Solo datos ficticios; crea y borra lo suyo.
jest.setTimeout(240_000);

const HOY = '2026-11-15';
type Estatus = 'Por iniciar' | 'En proceso cliente' | 'En proceso asesor' | 'En proceso Instituto' | 'Bloqueado' | 'Detenido' | 'Finalizado' | 'Cancelado' | 'No aplica';

interface Dashboard {
  fecha: string;
  resumen: {
    clientes_activos: number;
    clientes_pensionados: number;
    asesores_activos: number | null;
    acciones_proximas_mes: number;
    documentos_por_confirmar: number;
    documentos_con_observaciones: number;
    clientes_avance_detenido: number;
  };
  clientes_por_etapa: { numero_paso: number; nombre: string; clientes: number }[];
  documentos_por_estatus: { si: number; por_confirmar: number; no: number };
  acciones_del_mes: Record<string, unknown>[];
  total_acciones_del_mes: number;
  documentos_pendientes: Record<string, unknown>[];
  total_documentos_pendientes: number;
  clientes_detenidos: Record<string, unknown>[];
  carga_por_asesor: Record<string, unknown>[] | null;
  avance_por_cliente: AvanceCliente[] | null;
  total_avance_por_cliente: number | null;
}
interface AvanceCliente {
  cliente_id: string;
  cliente_nombre: string;
  etapas: { numero_paso: number; avance_porcentaje: number; estatus_id: number | null }[];
}

describe.each(['/gestion/dashboard', '/ruta/dashboard'])('Dashboard %s (aplicación real y base de pruebas)', (RUTA) => {
  let base: BaseF1;
  let idEstatus: Record<string, number>;
  let tipoDocumento: { id: number; nombre: string };
  const extras: string[] = []; // clientes sin hijos creados en bloque (se borran antes de limpiar)
  const c: Record<string, string> = {};
  const nombres: Record<string, string> = {};
  const elena = 'Elena Rivas';

  async function pedir(ruta: string, token?: string) {
    const r = await base.get(ruta, token);
    return { estado: r.status, json: r.body };
  }
  const dashboard = async (token: string, query = '') => {
    const r = await pedir(`${RUTA}${query}`, token);
    expect(r.estado).toBe(200);
    return r.json as Dashboard;
  };

  // Cliente nuevo con las etapas indicadas (paso → estatus). `actualizado` es el instante de actualizado_el.
  async function cliente(dueno: string, etapas: Record<number, Estatus>, actualizado = '2026-11-14T12:00:00-05:00') {
    const id = await base.cliente(dueno, `d${Object.keys(nombres).length}`);
    const porPaso: Record<number, string> = {};
    for (const [paso, estatus] of Object.entries(etapas)) porPaso[Number(paso)] = await base.etapa(id, Number(paso), estatus, 50);
    await base.prisma.$executeRaw`UPDATE etapas_tramite SET actualizado_el = ${actualizado}::timestamptz WHERE cliente_id = ${id}::uuid`;
    const [fila] = await base.prisma.$queryRaw<{ n: string }[]>`SELECT concat_ws(' ', nombre, apellido_paterno, apellido_materno) AS n FROM clientes WHERE id = ${id}::uuid`;
    nombres[id] = fila.n;
    return { id, porPaso };
  }
  const compromiso = (etapaId: string, fecha: string, completada: string | null = null) =>
    base.prisma.$executeRaw`UPDATE etapas_tramite SET fecha_compromiso = ${fecha}::date, fecha_completada = ${completada}::date,
      accion_a_realizar = 'Acción ficticia' WHERE id = ${etapaId}::uuid`;
  const documento = (clienteId: string, estatus: 'si' | 'no' | 'por_confirmar' | null, fechaCarga: string, subidoPor: string) =>
    base.prisma.documentos_clientes.create({
      data: { cliente_id: clienteId, tipo_documento_id: tipoDocumento.id, archivo_path: 'ficticio/ruta.pdf', nombre_archivo_original: 'ruta.pdf', mime_type: 'application/pdf', estatus, fecha_carga: new Date(fechaCarga), subido_por: subidoPor },
    });
  const finalizadas = (hasta: number): Record<number, Estatus> => Object.fromEntries(Array.from({ length: hasta + 1 }, (_, i) => [i, 'Finalizado' as Estatus]));
  const etapaDe = async (clienteId: string, paso: number) =>
    (await base.prisma.etapas_tramite.findFirstOrThrow({ where: { cliente_id: clienteId, etapas_proceso: { numero_paso: paso } }, select: { id: true } })).id;

  let asesor: string, auxiliar: string;
  let tAsesor: string, tAux: string, tSup: string;

  beforeAll(async () => {
    base = await iniciarBaseF1('dashboard');
    jest.spyOn(base.app.get(Reloj), 'ahora').mockReturnValue(new Date(`${HOY}T09:00:00-05:00`));
    idEstatus = Object.fromEntries((await base.prisma.estatus_tramite.findMany({ select: { id: true, nombre: true } })).map((e) => [e.nombre, e.id]));
    tipoDocumento = await base.prisma.tipo_documento.findFirstOrThrow({ orderBy: { id: 'asc' }, select: { id: true, nombre: true } });
    asesor = base.asesorA;
    auxiliar = base.auxiliar;
    [tAsesor, tAux, tSup] = [base.tokens.A, base.tokens.aux, base.tokens.admin];
    await base.prisma.usuarios.update({ where: { id: asesor }, data: { nombre: 'Elena', apellido_paterno: 'Rivas', apellido_materno: 'Soto' } });

    // c1: pensionado (etapa 15 Finalizado).
    c.pensionado = (await cliente(asesor, finalizadas(15))).id;
    // c2: etapa actual 1 (En proceso asesor); la 2 por iniciar no cuenta.
    const c2 = await cliente(asesor, { 0: 'Finalizado', 1: 'En proceso asesor', 2: 'Por iniciar' });
    c.enProceso = c2.id;
    // c3: bloqueada en la 3; el bloqueo gana a la 2 "Por iniciar".
    const c3 = await cliente(asesor, { 0: 'Finalizado', 1: 'Finalizado', 2: 'Por iniciar', 3: 'Bloqueado' });
    c.bloqueada = c3.id;
    // c4: detenida en la 1.
    const c4 = await cliente(asesor, { 0: 'Finalizado', 1: 'Detenido' });
    c.detenida = c4.id;
    // c5: solo por iniciar: la de menor paso (0).
    const c5 = await cliente(asesor, { 0: 'Por iniciar', 1: 'Cancelado' });
    c.porIniciar = c5.id;
    // c6: todo finalizado salvo la 15 por iniciar: etapa actual 15.
    c.final = (await cliente(asesor, { ...finalizadas(14), 15: 'Por iniciar' })).id;
    // c7: 15 días sin actividad (último 2026-10-31) → detenido; c8: 14 días → no.
    c.quince = (await cliente(asesor, { 1: 'En proceso cliente' }, '2026-10-31T12:00:00-05:00')).id;
    c.catorce = (await cliente(asesor, { 0: 'No aplica', 1: 'En proceso cliente' }, '2026-11-01T12:00:00-05:00')).id;

    // Acciones del mes (noviembre de 2026; hoy 15).
    await compromiso(c2.porPaso[1], '2026-11-20'); // próxima
    await compromiso(c2.porPaso[2], '2026-12-01'); // otro mes
    await compromiso(c3.porPaso[3], '2026-11-10'); // vencida
    await compromiso(c3.porPaso[0], '2026-11-05'); // completada (Finalizada)
    await compromiso(c4.porPaso[1], '2026-11-15'); // próxima (hoy no es anterior a hoy)
    await compromiso(c5.porPaso[0], '2026-11-30', '2026-11-14'); // completada (tiene fecha_completada)
    await compromiso(c5.porPaso[1], '2026-11-12'); // Cancelado: excluida
    await compromiso(await etapaDe(c.catorce, 0), '2026-11-12'); // No aplica: excluida
    await compromiso(await etapaDe(c.final, 14), '2026-10-30'); // otro mes
    await compromiso(await etapaDe(c.pensionado, 0), '2026-11-20'); // cliente pensionado: excluida

    // Documentos: solo cuentan los de clientes activos.
    await documento(c.enProceso, 'si', '2026-11-01T10:00:00-05:00', asesor);
    await documento(c.enProceso, 'por_confirmar', '2026-11-03T10:00:00-05:00', asesor);
    await documento(c.enProceso, 'no', '2026-11-02T10:00:00-05:00', asesor);
    await documento(c.porIniciar, 'por_confirmar', '2026-11-04T10:00:00-05:00', asesor);
    await documento(c.pensionado, 'por_confirmar', '2026-11-01T08:00:00-05:00', asesor);
    await documento(c.pensionado, 'no', '2026-11-01T09:00:00-05:00', asesor);

    // El auxiliar solo ve c2 y c4 (la autorización de c5 está inactiva).
    await base.autorizar(c.enProceso, auxiliar, true);
    await base.autorizar(c.detenida, auxiliar, true);
    await base.autorizar(c.porIniciar, auxiliar, false);
  });

  afterAll(async () => {
    if (!base) return;
    jest.restoreAllMocks();
    await base.prisma.clientes.deleteMany({ where: { id: { in: extras } } });
    await base.limpiar();
  });

  it('CP-153 cliente activo vs pensionado, resumen y fecha de hoy en Cancún', async () => {
    const d = await dashboard(tAsesor);
    expect(d.fecha).toBe(HOY);
    expect(d.resumen).toMatchObject({
      clientes_activos: 7,
      clientes_pensionados: 1,
      asesores_activos: null,
      acciones_proximas_mes: 2,
      documentos_por_confirmar: 2,
      documentos_con_observaciones: 1,
      clientes_avance_detenido: 2,
    });
  });

  it('CP-154 etapa actual: en proceso, bloqueada, detenida, por iniciar y todo finalizado; 16 filas que suman los activos', async () => {
    const d = await dashboard(tAsesor);
    expect(d.clientes_por_etapa).toHaveLength(16);
    expect(d.clientes_por_etapa.map((e) => e.numero_paso)).toEqual(Array.from({ length: 16 }, (_, i) => i));
    expect(d.clientes_por_etapa[1].nombre).toBe('Diagnóstico especializado');
    const porPaso = Object.fromEntries(d.clientes_por_etapa.map((e) => [e.numero_paso, e.clientes]));
    // paso 0: c5 (por iniciar); paso 1: c2, c4 (detenida), c7 y c8 (en proceso cliente); 3: c3 (bloqueada); 15: c6.
    expect(porPaso).toEqual({ 0: 1, 1: 4, 2: 0, 3: 1, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0, 10: 0, 11: 0, 12: 0, 13: 0, 14: 0, 15: 1 });
    expect(d.clientes_por_etapa.reduce((s, e) => s + e.clientes, 0)).toBe(d.resumen.clientes_activos);
  });

  it('CP-155 avance detenido: etapa Detenido o 15 días sin actividad (14 días no cuenta); más días primero', async () => {
    const d = await dashboard(tAsesor);
    expect(d.resumen.clientes_avance_detenido).toBe(2);
    expect(d.clientes_detenidos).toHaveLength(2);
    expect(d.clientes_detenidos[0]).toEqual({
      cliente_id: c.quince,
      cliente_nombre: nombres[c.quince],
      asesor_id: asesor,
      asesor_nombre: elena,
      etapa_actual: 'Diagnóstico especializado',
      estatus_id: idEstatus['En proceso cliente'],
      estatus: 'En proceso cliente',
      ultima_actividad: '2026-10-31',
      dias_sin_actividad: 15,
    });
    expect(d.clientes_detenidos[1]).toMatchObject({ cliente_id: c.detenida, estatus_id: idEstatus.Detenido, estatus: 'Detenido', ultima_actividad: '2026-11-14', dias_sin_actividad: 1 });
    expect(d.clientes_detenidos.map((x) => x.cliente_id)).not.toContain(c.catorce);
  });

  it('CP-156 acciones del mes: tres estados, excluye Cancelado, No aplica, otros meses y pensionados; orden y límite con total completo', async () => {
    const d = await dashboard(tAsesor);
    expect(d.total_acciones_del_mes).toBe(5);
    expect(d.acciones_del_mes.map((a) => [a.fecha_compromiso, a.estado])).toEqual([
      ['2026-11-05', 'completada'],
      ['2026-11-10', 'vencida'],
      ['2026-11-15', 'proxima'],
      ['2026-11-20', 'proxima'],
      ['2026-11-30', 'completada'],
    ]);
    expect(d.acciones_del_mes[1]).toEqual({
      cliente_id: c.bloqueada,
      cliente_nombre: nombres[c.bloqueada],
      asesor_id: asesor,
      asesor_nombre: elena,
      numero_paso: 3,
      etapa: 'Unificación de NSS',
      fecha_compromiso: '2026-11-10',
      accion_a_realizar: 'Acción ficticia',
      estado: 'vencida',
    });
    const corto = await dashboard(tAsesor, '?limite=2');
    expect(corto.acciones_del_mes).toHaveLength(2);
    expect(corto.total_acciones_del_mes).toBe(5);
    expect(corto.resumen.acciones_proximas_mes).toBe(2);
  });

  it('CP-157 documentos: conteos solo de clientes activos, pendientes por fecha de carga con total, y límite', async () => {
    const d = await dashboard(tAsesor);
    expect(d.documentos_por_estatus).toEqual({ si: 1, por_confirmar: 2, no: 1 });
    expect(d.total_documentos_pendientes).toBe(3);
    expect(d.documentos_pendientes.map((x) => x.estatus)).toEqual(['no', 'por_confirmar', 'por_confirmar']);
    expect(d.documentos_pendientes[0]).toMatchObject({
      cliente_id: c.enProceso,
      cliente_nombre: nombres[c.enProceso],
      tipo_documento_id: tipoDocumento.id,
      tipo_documento: tipoDocumento.nombre,
      estatus: 'no',
      subido_por_id: asesor,
      subido_por_nombre: elena,
      etapa_actual: 'Diagnóstico especializado',
    });
    expect(d.documentos_pendientes[0].documento_id).toEqual(expect.any(String));
    expect(new Date(d.documentos_pendientes[0].fecha_carga as string).toISOString()).toBe('2026-11-02T15:00:00.000Z');
    expect(d.documentos_pendientes.map((x) => x.cliente_id)).not.toContain(c.pensionado);

    const corto = await dashboard(tAsesor, '?limite=1');
    expect(corto.documentos_pendientes).toHaveLength(1);
    expect(corto.total_documentos_pendientes).toBe(3);
    expect(corto.resumen.documentos_por_confirmar).toBe(2);
    const dos = await dashboard(tAsesor, '?limite=1');
    expect(dos.clientes_detenidos).toHaveLength(1);
    expect(dos.resumen.clientes_avance_detenido).toBe(2);
  });

  it('CP-157b documentos con estatus nulo cuentan como por_confirmar (COALESCE) en conteos, resumen y pendientes', async () => {
    const dueno = await base.usuario('asesor', 'nulos');
    const x = await cliente(dueno, { 0: 'Finalizado', 1: 'En proceso asesor' });
    await documento(x.id, null, '2026-11-01T10:00:00-05:00', dueno);
    await documento(x.id, 'por_confirmar', '2026-11-02T10:00:00-05:00', dueno);
    await documento(x.id, 'si', '2026-11-03T10:00:00-05:00', dueno);
    await documento(x.id, 'no', '2026-11-04T10:00:00-05:00', dueno);
    const d = await dashboard(await base.tokenDe(dueno));
    expect(d.documentos_por_estatus).toEqual({ si: 1, por_confirmar: 2, no: 1 });
    expect(d.resumen.documentos_por_confirmar).toBe(2);
    expect(d.resumen.documentos_con_observaciones).toBe(1);
    expect(d.total_documentos_pendientes).toBe(3);
    // El nulo sale como por_confirmar (nunca null) y entra en el orden por fecha de carga.
    expect(d.documentos_pendientes.map((p) => p.estatus)).toEqual(['por_confirmar', 'por_confirmar', 'no']);
    // Solo nulos: antes quedaban fuera de todo.
    const solo = await base.usuario('asesor', 'solonulos');
    const y = await cliente(solo, { 0: 'Finalizado', 1: 'En proceso asesor' });
    await documento(y.id, null, '2026-11-01T10:00:00-05:00', solo);
    const dn = await dashboard(await base.tokenDe(solo));
    expect(dn.documentos_por_estatus).toEqual({ si: 0, por_confirmar: 1, no: 0 });
    expect(dn.total_documentos_pendientes).toBe(1);
    expect(dn.documentos_pendientes[0].estatus).toBe('por_confirmar');
  });

  it('CP-158 alcance por rol: el auxiliar solo ve sus clientes autorizados activos; el administrador ve todo con asesores y carga', async () => {
    const aux = await dashboard(tAux);
    expect(aux.resumen).toMatchObject({
      clientes_activos: 2,
      clientes_pensionados: 0,
      asesores_activos: null,
      clientes_avance_detenido: 1,
      documentos_por_confirmar: 1,
      documentos_con_observaciones: 1,
    });
    expect(aux.carga_por_asesor).toBeNull();
    expect(aux.documentos_por_estatus).toEqual({ si: 1, por_confirmar: 1, no: 1 });
    expect(aux.acciones_del_mes.map((a) => a.cliente_id).sort()).toEqual([c.enProceso, c.detenida].sort());
    expect(aux.acciones_del_mes[0].asesor_nombre).toBe(elena);

    const otro = await base.usuario('asesor', 'otro');
    const vacio = await dashboard(await base.tokenDe(otro));
    expect(vacio.resumen.clientes_activos).toBe(0);
    expect(vacio.carga_por_asesor).toBeNull();

    const sup = await dashboard(tSup);
    expect(sup.resumen.asesores_activos).toBeGreaterThanOrEqual(2);
    expect(sup.resumen.clientes_activos).toBeGreaterThanOrEqual(7);
    expect(sup.clientes_por_etapa).toHaveLength(16);
    const mia = sup.carga_por_asesor!.find((f) => f.asesor_id === asesor);
    expect(mia).toEqual({ asesor_id: asesor, asesor_nombre: elena, clientes_activos: 7, clientes_detenidos: 2, clientes_pensionados: 1 });
    expect(sup.carga_por_asesor!.map((f) => f.asesor_id)).not.toContain(otro);
  });

  it('CP-159 un asesor sin clientes recibe todo en cero: 16 etapas, listas vacías y totales 0', async () => {
    const d = await dashboard(await base.tokenDe(await base.usuario('asesor', 'nuevo')));
    expect(d.resumen).toEqual({
      clientes_activos: 0,
      clientes_pensionados: 0,
      asesores_activos: null,
      acciones_proximas_mes: 0,
      documentos_por_confirmar: 0,
      documentos_con_observaciones: 0,
      clientes_avance_detenido: 0,
    });
    expect(d.clientes_por_etapa).toHaveLength(16);
    expect(d.clientes_por_etapa.every((e) => e.clientes === 0)).toBe(true);
    expect(d.documentos_por_estatus).toEqual({ si: 0, por_confirmar: 0, no: 0 });
    expect(d.acciones_del_mes).toEqual([]);
    expect(d.total_acciones_del_mes).toBe(0);
    expect(d.documentos_pendientes).toEqual([]);
    expect(d.total_documentos_pendientes).toBe(0);
    expect(d.clientes_detenidos).toEqual([]);
    expect(d.carga_por_asesor).toBeNull();
  });

  it('CP-160 ?limite inválido (0, 51, "x", 1.5) responde 400 en español; 1 y 50 son válidos; sin token 401', async () => {
    for (const malo of ['0', '51', 'x', '1.5', '-3']) {
      const r = await pedir(`${RUTA}?limite=${malo}`, tAsesor);
      expect(r.estado).toBe(400);
      expect(JSON.stringify(r.json.message)).toMatch(/limite/);
    }
    expect((await pedir(`${RUTA}?limite=1`, tAsesor)).estado).toBe(200);
    expect((await pedir(`${RUTA}?limite=50`, tAsesor)).estado).toBe(200);
    expect((await pedir(RUTA)).estado).toBe(401);
  });

  it('CP-161 sin N+1: el número de consultas no crece con el número de clientes', async () => {
    const pocos = await base.usuario('asesor', 'pocos');
    const muchos = await base.usuario('asesor', 'muchos');
    await cliente(pocos, { 0: 'Finalizado', 1: 'En proceso asesor' });
    for (let i = 0; i < 12; i++) {
      const x = await cliente(muchos, { 0: 'Finalizado', 1: 'Detenido' });
      await documento(x.id, 'por_confirmar', '2026-11-03T10:00:00-05:00', muchos);
      await compromiso(x.porPaso[1], '2026-11-20');
    }
    const tPocos = await base.tokenDe(pocos);
    const tMuchos = await base.tokenDe(muchos);
    const espia = jest.spyOn(base.prisma, '$queryRaw');
    await dashboard(tPocos);
    const conUno = espia.mock.calls.length;
    espia.mockClear();
    const grande = await dashboard(tMuchos);
    const conDoce = espia.mock.calls.length;
    espia.mockRestore();
    expect(grande.resumen.clientes_activos).toBe(12);
    expect(grande.avance_por_cliente).toHaveLength(12);
    expect(conUno).toBeGreaterThan(0);
    expect(conUno).toBeLessThanOrEqual(8);
    expect(conDoce).toBe(conUno);
  });

  it('CP-170 avance_por_cliente (asesor): solo clientes activos propios, ordenados por nombre, con las 16 etapas en orden', async () => {
    const d = await dashboard(tAsesor);
    const lista = d.avance_por_cliente!;
    expect(d.total_avance_por_cliente).toBe(7);
    expect(lista).toHaveLength(7);
    const ids = lista.map((x) => x.cliente_id);
    expect(ids).not.toContain(c.pensionado);
    expect([...ids].sort()).toEqual([c.enProceso, c.bloqueada, c.detenida, c.porIniciar, c.final, c.quince, c.catorce].sort());
    // Orden por cliente_nombre (y id si empatan).
    const esperado = [...lista].sort((a, b) => (a.cliente_nombre < b.cliente_nombre ? -1 : a.cliente_nombre > b.cliente_nombre ? 1 : 0) || (a.cliente_id < b.cliente_id ? -1 : 1));
    expect(ids).toEqual(esperado.map((x) => x.cliente_id));

    const enProceso = lista.find((x) => x.cliente_id === c.enProceso)!;
    expect(enProceso.cliente_nombre).toBe(nombres[c.enProceso]);
    expect(enProceso.etapas).toHaveLength(16);
    expect(enProceso.etapas.map((e) => e.numero_paso)).toEqual(Array.from({ length: 16 }, (_, i) => i));
    // Etapas 0 (Finalizado), 1 (En proceso asesor) y 2 (Por iniciar) sembradas con avance 50; el resto sin fila.
    expect(enProceso.etapas.slice(0, 4)).toEqual([
      { numero_paso: 0, avance_porcentaje: 50, estatus_id: idEstatus.Finalizado },
      { numero_paso: 1, avance_porcentaje: 50, estatus_id: idEstatus['En proceso asesor'] },
      { numero_paso: 2, avance_porcentaje: 50, estatus_id: idEstatus['Por iniciar'] },
      { numero_paso: 3, avance_porcentaje: 0, estatus_id: null },
    ]);
    // `limite` no recorta esta lista.
    expect((await dashboard(tAsesor, '?limite=1')).avance_por_cliente).toHaveLength(7);
  });

  it('CP-171 un cliente sin etapas devuelve las 16 con avance 0 y estatus_id null', async () => {
    const dueno = await base.usuario('asesor', 'sinetapas');
    const id = await base.cliente(dueno, 'sinetapas');
    const d = await dashboard(await base.tokenDe(dueno));
    expect(d.avance_por_cliente).toHaveLength(1);
    expect(d.avance_por_cliente![0].cliente_id).toBe(id);
    expect(d.avance_por_cliente![0].etapas).toEqual(Array.from({ length: 16 }, (_, i) => ({ numero_paso: i, avance_porcentaje: 0, estatus_id: null })));
  });

  it('CP-172 tope de 200 clientes con total_avance_por_cliente completo', async () => {
    const dueno = await base.usuario('asesor', 'tope');
    await base.prisma.clientes.createMany({ data: Array.from({ length: 205 }, (_, i) => ({ nombre: 'Rosa', apellido_paterno: `${base.prefix}-tope-${i}`, asesor_id: dueno })) });
    extras.push(...(await base.prisma.clientes.findMany({ where: { asesor_id: dueno }, select: { id: true } })).map((x) => x.id));
    const d = await dashboard(await base.tokenDe(dueno));
    expect(d.avance_por_cliente).toHaveLength(200);
    expect(d.total_avance_por_cliente).toBe(205);
    expect(d.resumen.clientes_activos).toBe(205);
    expect(d.avance_por_cliente!.every((x) => x.etapas.length === 16)).toBe(true);
  });

  it('CP-173 avance_por_cliente es null para el auxiliar y el administrador', async () => {
    for (const token of [tAux, tSup]) {
      const d = await dashboard(token);
      expect(d.avance_por_cliente).toBeNull();
      expect(d.total_avance_por_cliente).toBeNull();
    }
  });
});
