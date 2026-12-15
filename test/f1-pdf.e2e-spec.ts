import { randomUUID } from 'node:crypto';
import { BaseF1, iniciarBaseF1 } from './f1-base';
import { textoDePdf, textosPorPagina } from './texto-de-pdf';

// GET /api/clientes/:clienteId/diagnostico/pdf del F1 por HTTP contra PostgreSQL de pruebas real. Portada de CP-137 a CP-140 de Isaac
// (PDF incompleto 409, completo, fórmula, roles) más: sin diagnóstico (409), lista de faltantes, nombre del archivo, cliente pausado,
// que el PDF no escribe nada, contenido leído de vuelta con pdf-parse y que ninguna entrada dé 500. Crea sus datos y los borra.
jest.setTimeout(240_000);

describe('F1: PDF con PostgreSQL de pruebas', () => {
  let b: BaseF1;
  const url = (c: string) => `/clientes/${c}/diagnostico/pdf`;
  const pedir = (c: string, token?: string) => {
    const r = b.get(url(c), token).buffer(true).parse((res, cb) => {
      const partes: Buffer[] = [];
      res.on('data', (p: Buffer) => partes.push(p));
      res.on('end', () => cb(null, Buffer.concat(partes)));
    });
    return r;
  };
  const DATOS_ESCENARIO = { semanas_proyectadas: 1000, salario_promedio_proyectado: 500, pension_mensual_estimada: 9000, incremento_mensual: 1000 };
  const json = (cuerpo: unknown) => JSON.parse((cuerpo as Buffer).toString('utf8')) as { message: string; faltantes?: Array<{ seccion: string; campo: string; etiqueta: string }> };

  // Un F1 completo en lo que el formato exige.
  const completo = async (sufijo: string, extra: Record<string, unknown> = {}) => {
    const c = await b.cliente(b.asesorA, sufijo, { nombre: 'José Ángel', apellido_paterno: `${b.prefix}-Pérez`, ...extra });
    const d = await b.prisma.diagnostico_especializado.create({
      data: {
        cliente_id: c, asesor_id: b.asesorA, cotizo_antes_julio_1997: true, tipo_pension_probable: 'cesantia', edad_objetivo_pension: 60, tiene_conservacion_derechos: 'si', dentro_de_conservacion: 'si',
        conviene_pensionar_ahora: 'si', semanas_efectivas_pension: 1000, trabaja_cuenta_propia: 'no', conclusion_modalidad_10: 'aplica', dado_de_baja_regimen_obligatorio: 'si', conclusion_modalidad_40: 'aplica',
        justificacion_estrategia: 'Porque conviene al cliente',
      },
      select: { id: true },
    });
    await b.prisma.situacion_patrimonial.create({
      data: { diagnostico_f1_id: d.id, saldo_cuenta_individual: 100, aportaciones_voluntarias: 0, ahorros_inversiones_adicionales: 0, bienes_patrimoniales: 'Casa', creditos_deudas_vigentes: 'Ninguno', ingreso_mensual: 8000, otras_fuentes_ingreso: 'Renta', ingreso_conyuge: 0, seguros: 'GMM', estado_salud: 'bueno', padecimientos: 'Ninguno', estado_civil: 'casado' },
    });
    await b.prisma.escenario_pension.create({ data: { diagnostico_f1_id: d.id, nombre_escenario: 'Modalidad 40 media', orden: 1, semanas_proyectadas: 1200, salario_promedio_proyectado: 900, pension_mensual_estimada: 12345.5, incremento_mensual: 2000, inversion_total_estimada: 50000, meses_recuperacion_inversion: 25 } });
    await b.prisma.analisis_modalidad40_retroactivo.create({ data: { diagnostico_id: d.id, dentro_de_plazo_reingreso: 'si', conclusion_retroactivo: 'conviene' } });
    await b.prisma.plan_accion.create({ data: { diagnostico_id: d.id, accion: 'Pedir constancia de semanas', estatus: 'pendiente' } });
    const patrimonial = await b.prisma.situacion_patrimonial.findUniqueOrThrow({ where: { diagnostico_f1_id: d.id }, select: { id: true } });
    for (const edad of [10, 4, 7, 2, 15]) await b.prisma.situacion_patrimonial_hijos.create({ data: { situacion_patrimonial_id: patrimonial.id, edad, tiene_discapacidad: edad === 7 } });
    return { c, d: d.id };
  };

  beforeAll(async () => {
    b = await iniciarBaseF1('PDF');
  }, 90_000);
  afterAll(async () => {
    if (b) {
      await b.prisma.periodos_inconsistencias.deleteMany({ where: { clientes: { apellido_paterno: { startsWith: b.prefix } } } });
      await b.limpiar();
    }
  }, 180_000);

  it('CP-138 completo: 200, application/pdf, %PDF-, nombre de archivo sin acentos y el contenido leído de vuelta (14 secciones, firmas, fórmula)', async () => {
    const { c } = await completo('ok');
    const r = await pedir(c, b.tokens.A).expect(200);
    expect(r.headers['content-type']).toContain('application/pdf');
    expect(r.headers['content-disposition']).toMatch(/^attachment; filename="Diagnostico-especializado-F1-Jose-Angel-F1-PDF-[A-Za-z0-9-]+-Perez\.pdf"$/);
    const pdf = r.body as Buffer;
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(Number(r.headers['content-length'])).toBe(pdf.length);
    const texto = await textoDePdf(pdf);
    for (const s of ['1. Objetivo del cliente', '2. Documentos requeridos', '4. Diagnóstico de semanas', '9. Análisis de Modalidad 40 con pago retroactivo', '10. Cálculo de escenarios', '11. Análisis financiero', '12. Recomendación final', '13. Plan de acción', '14. Aviso de alcance']) expect(texto).toContain(s);
    expect(texto).toContain('Firma del cliente');
    expect(texto).toContain('Firma del asesor');
    expect(texto).toContain('Inversión total ÷ incremento mensual de pensión'); // CP-139
    expect(texto).toContain('Pedir constancia de semanas');
    expect(texto).toContain('Modalidad 40 media');
    expect(texto).toContain('$12,345.50');
    expect(texto).toContain('Porque conviene al cliente');
    expect(texto).toContain('10, 4, 7, 2, 15'); // edad de cada hijo, en orden de captura
    expect(texto).toMatch(/Hijos con discapacidad\s*1/);
    expect(texto).toContain('asesorA'); // el asesor del diagnóstico
    expect(texto).toContain('Documento diseñado para control interno y seguimiento de clientes.');
    expect(texto).toContain('LFPDPPP'); // aviso de privacidad
    expect(texto).toContain('Los cálculos son estimados');
    const cola = texto.replace(/\s+/g, ' ').slice(texto.replace(/\s+/g, ' ').indexOf('14. Aviso de alcance'));
    expect(cola.indexOf('Los cálculos son estimados')).toBeLessThan(cola.indexOf('Documento diseñado'));
    expect(cola.indexOf('LFPDPPP')).toBeLessThan(cola.indexOf('Firma del cliente')); // las firmas van al final, tras el aviso de privacidad
    expect(cola.indexOf('Firma del cliente')).toBeLessThan(cola.indexOf('Firma del asesor'));
    expect(texto).not.toMatch(/\bnull\b|\bundefined\b|NaN/);
  });

  it('CP-137 incompleto: 409 con { message, faltantes: [{ seccion, campo, etiqueta }] } y sin PDF', async () => {
    const c = await b.cliente(b.asesorA, 'inc');
    await b.prisma.diagnostico_especializado.create({ data: { cliente_id: c, asesor_id: b.asesorA, tipo_pension_probable: 'vejez' } });
    const r = await pedir(c, b.tokens.A).expect(409);
    expect(r.headers['content-type']).not.toContain('application/pdf');
    const cuerpo = json(r.body);
    expect(cuerpo.message).toBe('El diagnóstico F1 está incompleto: faltan 11 campos.');
    expect(cuerpo.faltantes).toHaveLength(11);
    expect(cuerpo.faltantes![0]).toEqual({ seccion: 'diagnostico', campo: 'cotizo_antes_julio_1997', etiqueta: '¿Cotizó antes del 1 de julio de 1997? (sección 3)' });
    expect(cuerpo.faltantes!.map((f) => f.campo)).not.toContain('tipo_pension_probable'); // el capturado ya no falta
  });

  it('el incompleto también reporta lo que falta en la situación patrimonial, los escenarios y el retroactivo, y se corrige al completarlo', async () => {
    const { c, d } = await completo('faltas');
    await b.prisma.situacion_patrimonial.update({ where: { diagnostico_f1_id: d }, data: { seguros: null, estado_salud: null } });
    await b.prisma.escenario_pension.updateMany({ where: { diagnostico_f1_id: d }, data: { pension_mensual_estimada: null } });
    await b.prisma.analisis_modalidad40_retroactivo.update({ where: { diagnostico_id: d }, data: { conclusion_retroactivo: null } });
    const r = await pedir(c, b.tokens.A).expect(409);
    expect(json(r.body).faltantes).toEqual([
      { seccion: 'situacion_patrimonial', campo: 'seguros', etiqueta: 'Seguros' },
      { seccion: 'situacion_patrimonial', campo: 'estado_salud', etiqueta: 'Estado de salud' },
      { seccion: 'escenarios', campo: 'pension_mensual_estimada', etiqueta: 'Escenario 1: Pensión mensual proyectada' },
      { seccion: 'retroactivo', campo: 'conclusion_retroactivo', etiqueta: 'Conclusión preliminar sobre retroactivo (sección 9)' },
    ]);
    await b.prisma.situacion_patrimonial.update({ where: { diagnostico_f1_id: d }, data: { seguros: 'GMM', estado_salud: 'regular' } });
    await b.prisma.escenario_pension.updateMany({ where: { diagnostico_f1_id: d }, data: { pension_mensual_estimada: 1000 } });
    await b.prisma.analisis_modalidad40_retroactivo.update({ where: { diagnostico_id: d }, data: { conclusion_retroactivo: 'conviene' } });
    await pedir(c, b.tokens.A).expect(200);
  });

  it('sin diagnóstico: 409 "Primero crea el diagnóstico especializado (F1)."', async () => {
    const c = await b.cliente(b.asesorA, 'sin');
    const r = await pedir(c, b.tokens.A).expect(409);
    expect(json(r.body).message).toBe('Primero crea el diagnóstico especializado (F1).');
  });

  it('CP-140 roles: asesor dueño 200; auxiliar (aun autorizado), administrador y financiero 403; sin token 401; asesor ajeno e inexistente 404', async () => {
    const { c } = await completo('roles');
    await b.autorizar(c, b.auxiliar, true);
    const estados = {
      dueno: (await pedir(c, b.tokens.A)).status,
      aux: (await pedir(c, b.tokens.aux)).status,
      admin: (await pedir(c, b.tokens.admin)).status,
      fin: (await pedir(c, b.tokens.fin)).status,
      sin: (await pedir(c)).status,
      ajeno: (await pedir(c, b.tokens.B)).status,
      inexistente: (await pedir(randomUUID(), b.tokens.A)).status,
    };
    expect(estados).toEqual({ dueno: 200, aux: 403, admin: 403, fin: 403, sin: 401, ajeno: 404, inexistente: 404 });
  });

  it('un cliente pausado sí se descarga (es una lectura)', async () => {
    const { c } = await completo('pausado', { pausado: true });
    await pedir(c, b.tokens.A).expect(200);
  });

  it('el PDF no escribe nada: ni el diagnóstico, ni las listas, ni la etapa 1', async () => {
    const { c, d } = await completo('solo-lectura');
    await b.etapa(c, 1, 'Por iniciar', 0);
    const antes = await b.prisma.diagnostico_especializado.findUniqueOrThrow({ where: { id: d } });
    await pedir(c, b.tokens.A).expect(200);
    await pedir(c, b.tokens.A).expect(200);
    expect(await b.prisma.diagnostico_especializado.findUniqueOrThrow({ where: { id: d } })).toEqual(antes);
    const etapa = await b.prisma.etapas_tramite.findFirstOrThrow({ where: { cliente_id: c, etapas_proceso: { numero_paso: 1 } }, select: { avance_porcentaje: true, estatus_tramite: { select: { nombre: true } } } });
    expect(etapa).toEqual({ avance_porcentaje: 0, estatus_tramite: { nombre: 'Por iniciar' } });
  });

  it('sección 2: lista los 15 tipos de documento del F1 (los 9 de siempre y los 6 de la matriz), sin duplicados, con su estado y sin romper la paginación', async () => {
    const { c, d } = await completo('doc15');
    const tipos = await b.prisma.tipo_documento_diagnostico.findMany({ orderBy: { id: 'asc' } });
    expect(tipos).toHaveLength(15);
    // El diagnóstico ya tenía documentos de los viejos y ahora también de los nuevos.
    await b.prisma.diagnostico_documentos.createMany({ data: [{ diagnostico_id: d, tipo_documento_id: tipos[0].id, recibido: true }, { diagnostico_id: d, tipo_documento_id: tipos[9].id, recibido: false, observaciones: 'Falta acta certificada' }, { diagnostico_id: d, tipo_documento_id: tipos[14].id, recibido: true }] });
    const r = await pedir(c, b.tokens.A).expect(200);
    const pdf = r.body as Buffer;
    const paginas = (await textosPorPagina(pdf)).map((p) => p.replace(/\s+/g, ' '));
    const texto = paginas.join(' ');
    const seccion2 = texto.slice(texto.indexOf('2. Documentos requeridos'), texto.indexOf('3. Determinación del régimen'));
    let desde = 0;
    for (const t of tipos) {
      const donde = seccion2.indexOf(t.nombre.replace(/\s+/g, ' '), desde);
      expect({ nombre: t.nombre, donde: donde >= 0 }).toEqual({ nombre: t.nombre, donde: true });
      desde = donde + t.nombre.length;
    }
    expect(seccion2).toContain('Falta acta certificada');
    expect(paginas.findIndex((p) => p.includes('Firma del cliente'))).toBe(paginas.findIndex((p) => p.includes('Firma del asesor')));
    expect(paginas.findIndex((p) => p.includes('LFPDPPP'))).toBe(paginas.findIndex((p) => p.includes('Firma del cliente')));
  });

  it('muchos datos: varias páginas, listas largas y textos largos sin romper ni responder 500', async () => {
    const { c, d } = await completo('largo');
    const periodos = Array.from({ length: 25 }, (_v, i) => ({ cliente_id: c, nombre_patron: `Patrón ${i}`, periodo_reclamado: `${2000 + i}`, semanas_esperadas: 10 + i, evidencia_disponible: 'x'.repeat(300), accion_sugerida: 'y'.repeat(300) }));
    await b.prisma.escenario_pension.createMany({ data: [{ diagnostico_f1_id: d, nombre_escenario: 'Esc-tres', orden: 3, ...DATOS_ESCENARIO }, { diagnostico_f1_id: d, nombre_escenario: 'Esc-dos', orden: 2, ...DATOS_ESCENARIO }] });
    await b.prisma.periodos_inconsistencias.createMany({ data: periodos });
    await b.prisma.plan_accion.createMany({ data: Array.from({ length: 20 }, (_v, i) => ({ diagnostico_id: d, accion: `Acción ${i} ${'z'.repeat(200)}`, estatus: 'hecho' as const })) });
    await b.prisma.diagnostico_especializado.update({ where: { id: d }, data: { justificacion_estrategia: 'Justificación larga. '.repeat(300) } });
    const r = await pedir(c, b.tokens.A).expect(200);
    const texto = await textoDePdf(r.body as Buffer);
    expect(texto.search(/Escenario\s+1\s+Modalidad 40 media\s+Escenario\s+2\s+Esc-dos\s+Escenario\s+3\s+Esc-tres/)).toBeGreaterThanOrEqual(0); // escenarios por orden
    expect(texto).toContain('Patrón 24');
    expect(texto).toContain('Acción 19');
    const posiciones = (...trozos: string[]) => trozos.map((t) => texto.indexOf(t));
    const enOrden = (v: number[]) => v.every((x, k) => x >= 0 && (k === 0 || v[k - 1] < x)); // todos aparecen y en orden de captura
    expect(posiciones('Patrón 3 13 0', 'Patrón 11 21 0', 'Patrón 20 30 0', 'Patrón 24 34 0').map((x) => x >= 0)).toEqual([true, true, true, true]);
    expect(enOrden(posiciones('Patrón 3 13 0', 'Patrón 11 21 0', 'Patrón 20 30 0', 'Patrón 24 34 0'))).toBe(true);
    expect(enOrden(posiciones('Acción 2 z', 'Acción 9 z', 'Acción 12 z', 'Acción 18 z'))).toBe(true);
    await b.prisma.periodos_inconsistencias.deleteMany({ where: { cliente_id: c } });
  });

  it('ninguna entrada responde 500: ids inválidos y métodos no permitidos', async () => {
    const { c } = await completo('sin500');
    const estados: Array<[string, number]> = [];
    for (const id of ['no-es-uuid', '%00', '0', 'x'.repeat(5000)]) estados.push([`GET ${id.slice(0, 10)}`, (await pedir(id, b.tokens.A)).status]);
    estados.push(['POST', (await b.post(url(c), b.tokens.A, {})).status]);
    estados.push(['DELETE', (await b.del(url(c), b.tokens.A)).status]);
    for (const [caso, estado] of estados) expect({ caso, quinientos: estado >= 500 }).toEqual({ caso, quinientos: false });
    expect(estados.find(([caso]) => caso === 'POST')![1]).toBe(404);
  });
});
