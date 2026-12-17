import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { textoDePdf, textosPorPagina, textosPorPaginaEnLote } from '../../../../test/texto-de-pdf';
import { cargarDatosF1, DatosF1, faltantesF1, plano } from './f1-datos';
import { dibujarF1 } from './f1-dibujo';
import { F1PdfService, nombreArchivoF1, SIN_DIAGNOSTICO } from './f1-pdf.service';

jest.setTimeout(120_000);
// La sección 14 no se dibuja como tabla: se espía `tabla` para ver qué filas recibe.
const tablasDibujadas: { texto?: string }[][][] = [];
jest.mock('../../clientes/pdf/pdf-base', () => {
  const real = jest.requireActual('../../clientes/pdf/pdf-base');
  return { ...real, tabla: (...a: unknown[]) => { tablasDibujadas.push(a[2] as never); return real.tabla(...a); } };
});
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const usuario = (nombre?: string) => ({ id: '11111111-1111-4111-8111-111111111111', roles: nombre ? { nombre } : null });

// Un F1 completo en lo que el formato exige (los 12 campos del diagnóstico, los 12 de la situación patrimonial, los 4 de cada
// escenario y los 2 del retroactivo).
function completos(): DatosF1 {
  const cat = (n: number, prefijo: string) => Array.from({ length: n }, (_v, i) => ({ id: i + 1, nombre: `${prefijo} ${i + 1}` }));
  return {
    cliente: { id: CLIENTE, nombre: 'Rosa', apellido_paterno: 'Pérez', apellido_materno: 'Gómez', fecha_nacimiento: '1970-05-10' },
    asesor: 'Ana Asesora',
    ley: 'Ley 73',
    afore: 'Afore X',
    ultimoPatron: 'Patrón SA',
    diagnostico: {
      id: 'd', cliente_id: CLIENTE, asesor_id: 'a', fecha_analisis: '2026-12-01', fecha_primera_cotizacion: '1990-01-01',
      cotizo_antes_julio_1997: true, tipo_pension_probable: 'cesantia', edad_objetivo_pension: 60, tiene_conservacion_derechos: 'si',
      dentro_de_conservacion: 'si', conviene_pensionar_ahora: 'si', semanas_efectivas_pension: 1000, semanas_requeridas_pension: 500,
      semanas_reconocidas_al_baja: 900, semanas_descontadas: 0, semanas_reintegradas: 0, trabaja_cuenta_propia: 'no',
      conclusion_modalidad_10: 'aplica', dado_de_baja_regimen_obligatorio: 'si', conclusion_modalidad_40: 'aplica',
      justificacion_estrategia: 'Porque conviene', tiempo_estimado_conservacion_meses: 30, ultimo_salario_cotizado: 1234.5,
      requiere_reactivacion: false, conclusion_financiera: 'Conviene', siguiente_paso_sugerido: 'Firmar',
    } as unknown as DatosF1['diagnostico'],
    catalogos: { objetivos: cat(3, 'Objetivo'), documentos: cat(2, 'Documento'), inconsistencias: cat(2, 'Inconsistencia'), gestiones: cat(2, 'Gestión'), evidencias: cat(2, 'Evidencia'), m10: cat(2, 'M10'), m40: cat(2, 'M40'), estrategias: cat(2, 'Estrategia') },
    objetivos: new Map([[1, null], [3, 'Otro: viajar']]),
    inconsistencias: new Map(),
    gestiones: new Map(),
    evidencias: new Map(),
    objetivosM10: new Map(),
    objetivosM40: new Map(),
    estrategias: new Map([[2, null]]),
    documentos: new Map([[1, { recibido: true, observaciones: 'ok' }]]),
    recuperacion: { id: 'r', diagnostico_id: 'd', aplica: 'si', observaciones: 'Revisar' },
    criteriosM10: [{ criterio: 'Edad mínima', cumple: true, observaciones: null }],
    criteriosM40: [{ criterio: 'Baja del régimen', cumplimiento: 'cumple', observaciones: null }],
    retroactivo: { dentro_de_plazo_reingreso: 'si', conclusion_retroactivo: 'conviene', total_estimado_pagar: 5000 } as unknown as DatosF1['retroactivo'],
    conveniencia: [{ pregunta: '¿Conviene?', respuesta: true }],
    escenarios: [
      { id: 'e1', orden: 1, nombre_escenario: 'Base', semanas_proyectadas: 1000, salario_promedio_proyectado: 500, pension_mensual_estimada: 9000, incremento_mensual: 1500, inversion_total_estimada: 30000, meses_recuperacion_inversion: 20, beneficio_a_5_anios: 1, beneficio_a_10_anios: 2, beneficio_a_15_anios: 3, meses_modalidad_10: 12 },
      { id: 'e2', orden: 2, nombre_escenario: 'Mixto', semanas_proyectadas: 1100, salario_promedio_proyectado: 600, pension_mensual_estimada: 12000, incremento_mensual: 3000, inversion_total_estimada: 60000, meses_recuperacion_inversion: 20, beneficio_a_5_anios: null, beneficio_a_10_anios: null, beneficio_a_15_anios: null, meses_modalidad_10: null },
    ] as unknown as DatosF1['escenarios'],
    periodos: [{ id: 'p', periodo_reclamado: '2001', nombre_patron: 'Patrón SA', semanas_esperadas: 10, semanas_reconocidas: 5, evidencia_disponible: 'Recibos', accion_sugerida: 'Aclarar', estatus: 'pendiente' }] as unknown as DatosF1['periodos'],
    plan: [{ id: 'a', accion: 'Pedir constancia', fecha_objetivo: '2027-03-15', estatus: 'en_proceso', observaciones: null }] as unknown as DatosF1['plan'],
    patrimonial: { saldo_cuenta_individual: 100, aportaciones_voluntarias: 0, ahorros_inversiones_adicionales: 0, bienes_patrimoniales: 'Casa', creditos_deudas_vigentes: 'Ninguno', ingreso_mensual: 8000, otras_fuentes_ingreso: 'Renta', ingreso_conyuge: 0, seguros: 'GMM', estado_salud: 'bueno', padecimientos: 'Ninguno', estado_civil: 'casado', edad_conyuge: 55, actividad_economica_conyuge: 'Maestra' } as unknown as DatosF1['patrimonial'],
    hijos: [{ edad: 10, tiene_discapacidad: false }, { edad: 4, tiene_discapacidad: true }],
  };
}

describe('faltantesF1', () => {
  it('un F1 completo no tiene faltantes', () => {
    expect(faltantesF1(completos())).toEqual([]);
  });
  it('lista cada campo vacío del diagnóstico con sección, campo y etiqueta (null, undefined y texto en blanco)', () => {
    const d = completos();
    Object.assign(d.diagnostico, { tipo_pension_probable: null, justificacion_estrategia: '   ', edad_objetivo_pension: undefined });
    const f = faltantesF1(d);
    expect(f.map((x) => x.campo).sort()).toEqual(['edad_objetivo_pension', 'justificacion_estrategia', 'tipo_pension_probable']);
    expect(f[0]).toEqual({ seccion: 'diagnostico', campo: expect.any(String), etiqueta: expect.stringContaining('(sección') });
  });
  it('revisa la situación patrimonial, los escenarios (con su número) y el retroactivo solo si existen', () => {
    const d = completos();
    Object.assign(d.patrimonial!, { seguros: null });
    Object.assign(d.escenarios[1], { pension_mensual_estimada: null });
    Object.assign(d.retroactivo!, { conclusion_retroactivo: null });
    expect(faltantesF1(d)).toEqual([
      { seccion: 'situacion_patrimonial', campo: 'seguros', etiqueta: 'Seguros' },
      { seccion: 'escenarios', campo: 'pension_mensual_estimada', etiqueta: 'Escenario 2: Pensión mensual proyectada' },
      { seccion: 'retroactivo', campo: 'conclusion_retroactivo', etiqueta: expect.stringContaining('retroactivo') },
    ]);
    const sin = completos();
    sin.patrimonial = null;
    sin.retroactivo = null;
    sin.escenarios = [];
    expect(faltantesF1(sin)).toEqual([]);
  });
  it('el cero y false cuentan como dato (no faltan)', () => {
    const d = completos();
    Object.assign(d.diagnostico, { semanas_efectivas_pension: 0, cotizo_antes_julio_1997: false });
    expect(faltantesF1(d)).toEqual([]);
  });
});

describe('plano', () => {
  it('convierte Decimal a número y Date a AAAA-MM-DD sin tocar lo demás', () => {
    expect(plano({ a: new Prisma.Decimal('12.50'), b: new Date('2026-12-04T00:00:00.000Z'), c: 'x', d: null, e: 3, f: true })).toEqual({ a: 12.5, b: '2026-12-04', c: 'x', d: null, e: 3, f: true });
  });
});

describe('nombreArchivoF1', () => {
  it('quita acentos y símbolos', () => {
    expect(nombreArchivoF1('José Ángel', "O'Brien/Ñ")).toBe('Diagnostico-especializado-F1-Jose-Angel-O-Brien-N.pdf');
    expect(nombreArchivoF1('!!!', '???')).toBe('Diagnostico-especializado-F1-cliente.pdf');
  });
});

describe('dibujarF1', () => {
  it('dibuja las 14 secciones, las firmas, la fórmula y los datos capturados', async () => {
    const pdf = await dibujarF1(completos());
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const texto = await textoDePdf(pdf);
    for (const s of ['1. Objetivo del cliente', '2. Documentos requeridos', '3. Determinación del régimen', '5. Recuperación o aclaración', '9. Análisis de Modalidad 40 con pago retroactivo', '11. Análisis financiero', '13. Plan de acción', '14. Aviso de alcance']) expect(texto).toContain(s);
    expect(texto).toContain('Firma del cliente');
    expect(texto).toContain('Firma del asesor');
    expect(texto).toContain('Inversión total ÷ incremento mensual de pensión');
    expect(texto).toContain('Rosa Pérez Gómez');
    expect(texto).toContain('Otro: viajar');
    expect(texto).toContain('Pedir constancia');
    expect(texto).toContain('$9,000.00');
    expect(texto).toContain('10, 4'); // edad de cada hijo
    expect(texto).toMatch(/Hijos con discapacidad\s*1/);
    expect(texto).toContain('Cotizar como persona trabajadora independiente por 12 meses.');
  });
  describe('ajustes de diseño del PDF', () => {
    const AVISOS = ['El presente formato es una herramienta de diagnóstico y planeación.', 'Documento diseñado para control interno y seguimiento de clientes.', 'Protección De Datos Personales (Aviso De Privacidad)'];
    const norm = (t: string) => t.replace(/\s+/g, ' ');
    const mas = (i: number) => {
      const d = completos();
      d.periodos = Array.from({ length: i }, (_v, k) => ({ id: `p${k}`, periodo_reclamado: `${2000 + k}`, nombre_patron: 'Patrón SA', semanas_esperadas: 10, semanas_reconocidas: 5, evidencia_disponible: 'Recibos', accion_sugerida: 'Aclarar', estatus: 'pendiente' })) as unknown as DatosF1['periodos'];
      d.plan = Array.from({ length: (i * 7) % 40 }, (_v, k) => ({ id: `a${k}`, accion: `Acción ${k}`, fecha_objetivo: '2027-03-15', estatus: 'hecho', observaciones: null })) as unknown as DatosF1['plan'];
      return d;
    };

    it('la sección 14 son tres párrafos y dos firmas, sin tabla ni recuadros', async () => {
      tablasDibujadas.length = 0;
      const texto = norm(await textoDePdf(await dibujarF1(completos())));
      const cola = texto.slice(texto.indexOf('14. Aviso de alcance del análisis'));
      const posiciones = AVISOS.map((a) => cola.indexOf(a));
      expect(posiciones.every((p) => p > 0)).toBe(true);
      expect([...posiciones].sort((a, b) => a - b)).toEqual(posiciones); // el orden de siempre
      expect(cola).toContain('https://h3ga.vercel.app/.');
      expect(cola.indexOf('Firma del cliente')).toBeGreaterThan(posiciones[2]);
      expect(cola.indexOf('Firma del asesor')).toBeGreaterThan(cola.indexOf('Firma del cliente')); // cliente a la izquierda, asesor a la derecha
      const enTabla = tablasDibujadas.flat(2).map((c) => c.texto ?? '').filter((t) => /Firma del|Documento diseñado|Aviso De Privacidad|herramienta de diagnóstico/.test(t));
      expect(enTabla).toEqual([]);
    });

    it('los encabezados «Esperadas» y «Reconocidas» no se parten', async () => {
      const texto = await textoDePdf(await dibujarF1(completos()));
      expect(texto).toMatch(/Esperadas\s*Reconocidas/);
    });

    it('en cualquier posición: el aviso de privacidad y las firmas van en la misma página y el comparativo no se parte', async () => {
      const pdfs: Buffer[] = [];
      for (let i = 0; i <= 44; i++) {
        const pdf = await dibujarF1(mas(i));
        expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
        pdfs.push(pdf);
      }
      const documentos = await textosPorPaginaEnLote(pdfs);
      expect(documentos).toHaveLength(pdfs.length);
      for (const paginas of documentos) {
        const de = (s: string) => paginas.findIndex((p) => norm(p).includes(s));
        const firmas = de('Firma del cliente');
        const comparativo = de('Comparativo de escenarios');
        expect(firmas).toBeGreaterThanOrEqual(0);
        expect(comparativo).toBeGreaterThanOrEqual(0);
        expect(de('Firma del asesor')).toBe(firmas);
        expect(de('LFPDPPP')).toBe(firmas);
        expect(norm(paginas[firmas])).not.toMatch(/^\s*Firma/);
        expect(de('Beneficio acumulado a 15 años')).toBe(comparativo);
        expect(de('Inversión total ÷ incremento')).toBe(comparativo);
        expect(de('Conclusión financiera')).toBe(comparativo);
      }
    });
  });

  describe('sección 2 con los 15 tipos de documento del F1 (los 9 de siempre y los 6 de la matriz)', () => {
    const TIPOS_F1 = [
      'Constancia de semanas cotizadas IMSS', 'Reporte de semanas cotizadas', 'Historial laboral IMSS', 'Estado de cuenta AFORE', 'Comprobantes de pagos Modalidad 10',
      'Resoluciones, negativas o trámites previos', 'Recibos de nómina / pruebas laborales', 'Semanas ISSSTE o portabilidad', 'Comprobantes de pagos Modalidad 40 / 40 retroactivo',
      'Acta de nacimiento certificada', 'CURP actualizada', 'Identificación oficial vigente (INE)', 'RFC / constancia de situación fiscal', 'Comprobante de domicilio reciente',
      'Número de Seguridad Social (NSS) / constancia (uno por cada número que tenga)',
    ];
    const con15 = (): DatosF1 => {
      const d = completos();
      d.catalogos.documentos = TIPOS_F1.map((nombre, i) => ({ id: i + 1, nombre }));
      d.documentos = new Map([[1, { recibido: true, observaciones: 'ok' }], [10, { recibido: false, observaciones: 'falta' }], [15, { recibido: true, observaciones: null }]]);
      return d;
    };
    const norm = (t: string) => t.replace(/\s+/g, ' ');
    const mas = (i: number) => {
      const d = completos();
      d.periodos = Array.from({ length: i }, (_v, k) => ({ id: `p${k}`, periodo_reclamado: `${2000 + k}`, nombre_patron: 'Patrón SA', semanas_esperadas: 10, semanas_reconocidas: 5, evidencia_disponible: 'Recibos', accion_sugerida: 'Aclarar', estatus: 'pendiente' })) as unknown as DatosF1['periodos'];
      d.plan = Array.from({ length: (i * 7) % 40 }, (_v, k) => ({ id: `a${k}`, accion: `Acción ${k}`, fecha_objetivo: '2027-03-15', estatus: 'hecho', observaciones: null })) as unknown as DatosF1['plan'];
      return d;
    };
    const seccion2 = (texto: string) => texto.slice(texto.indexOf('2. Documentos requeridos'), texto.indexOf('3. Determinación del régimen'));

    it('lista los 15 en orden, completos (el NSS largo se parte en líneas sin perder texto) y con su estado', async () => {
      const texto = norm(seccion2(await textoDePdf(await dibujarF1(con15()))));
      let desde = 0;
      for (const nombre of TIPOS_F1) {
        const clave = norm(nombre).replace(/\s+/g, ' ');
        const donde = texto.replace(/\s+/g, ' ').indexOf(clave, desde);
        expect({ nombre, encontrado: donde >= 0 }).toEqual({ nombre, encontrado: true });
        desde = donde + clave.length;
      }
      expect(texto).toContain('falta');
    });

    it('el diseño no se rompe: con 15 filas en cualquier posición las firmas, el aviso y el comparativo siguen juntos y no hay filas partidas', async () => {
      for (let i = 0; i <= 44; i += 3) {
        const base = mas(i);
        base.catalogos.documentos = con15().catalogos.documentos;
        const paginas = await textosPorPagina(await dibujarF1(base));
        const de = (s: string) => paginas.findIndex((p) => norm(p).includes(s));
        const firmas = de('Firma del cliente');
        expect(de('Firma del asesor')).toBe(firmas);
        expect(de('LFPDPPP')).toBe(firmas);
        expect(norm(paginas[firmas])).not.toMatch(/^\s*Firma/);
        expect(de('Comparativo de escenarios')).toBe(de('Beneficio acumulado a 15 años'));
        // El último tipo (el más largo) nunca queda huérfano de su fila: su nombre completo cabe en una misma página.
        const pagNss = paginas.findIndex((p) => norm(p).replace(/\s+/g, ' ').includes('uno por cada número que tenga'));
        expect(pagNss).toBeGreaterThanOrEqual(0);
        expect(norm(paginas[pagNss]).replace(/\s+/g, ' ')).toContain('Número de Seguridad Social (NSS) / constancia');
      }
    });

    it('con 15 tipos el PDF crece a lo sumo una página respecto de 9', async () => {
      const con9 = completos();
      con9.catalogos.documentos = TIPOS_F1.slice(0, 9).map((nombre, i) => ({ id: i + 1, nombre }));
      const p9 = (await textosPorPagina(await dibujarF1(con9))).length;
      const p15 = (await textosPorPagina(await dibujarF1(con15()))).length;
      expect(p15 - p9).toBeGreaterThanOrEqual(0);
      expect(p15 - p9).toBeLessThanOrEqual(1);
    });
  });

  it('con datos vacíos imprime guiones y «Sin registros» en vez de «null» o «undefined»', async () => {
    const d = completos();
    d.periodos = [{ periodo_reclamado: null, nombre_patron: null, semanas_esperadas: null, semanas_reconocidas: null, evidencia_disponible: null, accion_sugerida: null, estatus: 'pendiente' }] as unknown as DatosF1['periodos'];
    d.plan = [];
    d.escenarios = [];
    d.criteriosM10 = [];
    const texto = await textoDePdf(await dibujarF1(d));
    expect(texto).toContain('Sin registros');
    expect(texto).not.toMatch(/\bnull\b|\bundefined\b|NaN/);
  });
});

jest.mock('./f1-datos', () => ({ ...jest.requireActual('./f1-datos'), cargarDatosF1: jest.fn() }));

describe('F1PdfService', () => {
  const cargar = cargarDatosF1 as jest.MockedFunction<typeof cargarDatosF1>;
  const montar = (acceso: { id: string; pausado: boolean } | null = { id: CLIENTE, pausado: false }) => {
    const prisma = { clientes: { findFirst: jest.fn().mockResolvedValue(acceso) } };
    return { prisma, service: new F1PdfService(prisma as never) };
  };
  beforeEach(() => cargar.mockReset());

  it.each(['auxiliar administrativo', 'administrador', 'administrador financiero', 'supervisor'])('el rol "%s" recibe 403 sin leer nada', async (rol) => {
    const { service, prisma } = montar();
    await expect(service.generarParaUsuario(usuario(rol), CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
    expect(cargar).not.toHaveBeenCalled();
  });
  it('cliente ajeno o inexistente 404; un cliente pausado sí se descarga', async () => {
    await expect(montar(null).service.generarParaUsuario(usuario('asesor'), CLIENTE)).rejects.toBeInstanceOf(NotFoundException);
    cargar.mockResolvedValueOnce({ cliente: completos().cliente, datos: completos() });
    await expect(montar({ id: CLIENTE, pausado: true }).service.generarParaUsuario(usuario('asesor'), CLIENTE)).resolves.toMatchObject({ nombreArchivo: 'Diagnostico-especializado-F1-Rosa-Perez.pdf' });
  });
  it('sin diagnóstico 409; incompleto 409 con { message, faltantes } y singular o plural; completo devuelve el PDF', async () => {
    const { service } = montar();
    cargar.mockResolvedValueOnce({ cliente: completos().cliente, datos: null });
    await expect(service.generarParaUsuario(usuario('asesor'), CLIENTE)).rejects.toMatchObject({ message: SIN_DIAGNOSTICO });
    const uno = completos();
    Object.assign(uno.diagnostico, { tipo_pension_probable: null });
    cargar.mockResolvedValueOnce({ cliente: uno.cliente, datos: uno });
    const error = await service.generarParaUsuario(usuario('asesor'), CLIENTE).catch((e) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toEqual({ message: 'El diagnóstico F1 está incompleto: faltan 1 campo.', faltantes: [{ seccion: 'diagnostico', campo: 'tipo_pension_probable', etiqueta: expect.any(String) }] });
    const dos = completos();
    Object.assign(dos.diagnostico, { tipo_pension_probable: null, edad_objetivo_pension: null });
    cargar.mockResolvedValueOnce({ cliente: dos.cliente, datos: dos });
    expect((await service.generarParaUsuario(usuario('asesor'), CLIENTE).catch((e) => e)).getResponse().message).toBe('El diagnóstico F1 está incompleto: faltan 2 campos.');
    cargar.mockResolvedValueOnce({ cliente: completos().cliente, datos: completos() });
    const { pdf } = await service.generarParaUsuario(usuario('asesor'), CLIENTE);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });
  it('si el cliente desaparece entre el acceso y la carga responde 404', async () => {
    cargar.mockResolvedValueOnce(null);
    await expect(montar().service.generarParaUsuario(usuario('asesor'), CLIENTE)).rejects.toBeInstanceOf(NotFoundException);
  });
});
